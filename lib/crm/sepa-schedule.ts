import "server-only";
import type Stripe from "stripe";
import { recordClientPayAlert } from "@/lib/crm/agency-log";
import { sepaFailureMessage, stripeFailureCode } from "@/lib/crm/client-pay";
import { pendingSepaLabel, sepaFailureLabel, type SepaReading } from "@/lib/crm/sepa-hold";
import { syncSepaIntent } from "@/lib/crm/sepa-ledger";
import {
  dueTrancheIndexes,
  isSepaLimitCode,
  parisToday,
  planSepaTranches,
  rescheduleAfterLimit,
  roundSepaTranche,
  scheduledSepaLabel,
  scheduleTotals,
  sepaCents,
  sepaCoveredMessage,
  sepaPlanMessage,
  sepaScheduleStoppedAlert,
  sepaTrancheExternalId,
  sepaTrancheLockId,
  sepaTrancheMaxEur,
  sepaWeeklyMaxEur,
  shouldCancelSepaIntent,
  stopAfterFailure,
  type SepaScheduleView,
  type SepaTrancheStatus,
  type SepaTrancheView,
} from "@/lib/crm/sepa-tranches";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (table: string) => any };

const LOCK_TTL_MS = 2 * 60 * 1000;

type ScheduleRow = {
  id: string;
  customer_id: string;
  company_id: string | null;
  billing_company_id: string | null;
  payer_kind: "company" | "personal";
  mention: string;
  currency: string;
  total_amount: number | string;
  iban_last4: string | null;
  payment_method_id: string | null;
  accept_ip: string | null;
  accept_user_agent: string | null;
  status: "active" | "stopped" | "done";
  stopped_reason: string | null;
};

type TrancheRow = {
  id: string;
  schedule_id: string;
  position: number;
  total_count: number;
  amount: number | string;
  planned_on: string;
  status: SepaTrancheStatus;
  reference: string;
  payment_intent_id: string | null;
  transaction_id: string | null;
  failure_code: string | null;
  launched_at?: string | null;
};

type Engaged = {
  ready: true;
  waiting: number;
  inflight: number;
  total: number;
  next: { index: number; count: number; amount: number; plannedOn: string } | null;
};

export function missingSepaScheduleTable(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /crm_sepa_schedules|crm_sepa_tranches/i.test(error.message || "");
}

function num(value: number | string | null | undefined) {
  const amount = Number(value);
  return Number.isFinite(amount) ? roundSepaTranche(amount) : 0;
}

function viewOf(schedule: ScheduleRow, tranches: TrancheRow[]): SepaScheduleView {
  const rows: SepaTrancheView[] = tranches
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((tranche) => ({
      index: tranche.position,
      count: tranche.total_count,
      amount: num(tranche.amount),
      plannedOn: tranche.planned_on.slice(0, 10),
      reference: tranche.reference,
      status: tranche.status,
    }));
  const totals = scheduleTotals(rows);
  return {
    id: schedule.id,
    customerId: schedule.customer_id,
    companyId: schedule.company_id,
    payer: schedule.payer_kind,
    mention: schedule.mention,
    currency: schedule.currency || "EUR",
    total: num(schedule.total_amount),
    collected: totals.collected,
    remaining: totals.remaining,
    status: schedule.status,
    stoppedReason: schedule.stopped_reason,
    tranches: rows,
  };
}

async function schedulesFor(
  admin: Admin,
  filter: { customerId?: string; companyId?: string; payer?: string; billingCompanyId?: string }
) {
  let query = admin.from("crm_sepa_schedules").select("*").eq("status", "active");
  if (filter.companyId) query = query.eq("company_id", filter.companyId);
  if (filter.customerId) query = query.eq("customer_id", filter.customerId);
  if (!filter.companyId && filter.payer) query = query.eq("payer_kind", filter.payer);
  const { data, error } = await query;
  if (error) {
    if (missingSepaScheduleTable(error)) return { missing: true as const, rows: [] as ScheduleRow[] };
    console.error("[sepa] échéancier", error.code || "lecture");
    return { missing: false as const, rows: [] as ScheduleRow[] };
  }
  let rows = (data || []) as ScheduleRow[];
  if (!filter.companyId) rows = rows.filter((row) => !row.company_id);
  if (filter.billingCompanyId) {
    rows = rows.filter((row) => (row.billing_company_id || "") === filter.billingCompanyId);
  }
  return { missing: false as const, rows };
}

async function tranchesOf(admin: Admin, scheduleIds: string[]) {
  if (!scheduleIds.length) return [] as TrancheRow[];
  const { data, error } = await admin.from("crm_sepa_tranches").select("*").in("schedule_id", scheduleIds);
  if (error) {
    if (!missingSepaScheduleTable(error)) console.error("[sepa] tranches", error.code || "lecture");
    return [] as TrancheRow[];
  }
  return (data || []) as TrancheRow[];
}

/** Part déjà planifiée ou à la banque. `ready` faux tant que la table n’est pas en place. */
export async function loadSepaEngaged(
  admin: Admin,
  filter: { customerId?: string; companyId?: string; payer?: string; billingCompanyId?: string }
): Promise<Engaged | { ready: false }> {
  const found = await schedulesFor(admin, filter);
  if (found.missing) return { ready: false };
  const tranches = await tranchesOf(admin, found.rows.map((row) => row.id));
  const open = tranches.filter((tranche) => tranche.status === "attente" || tranche.status === "en_cours");
  const waiting = roundSepaTranche(
    open.filter((tranche) => tranche.status === "attente").reduce((sum, tranche) => sum + num(tranche.amount), 0)
  );
  const inflight = roundSepaTranche(
    open.filter((tranche) => tranche.status === "en_cours").reduce((sum, tranche) => sum + num(tranche.amount), 0)
  );
  const nextRow = open
    .filter((tranche) => tranche.status === "attente")
    .sort((a, b) => a.planned_on.localeCompare(b.planned_on) || a.position - b.position)[0];
  return {
    ready: true,
    waiting,
    inflight,
    total: roundSepaTranche(waiting + inflight),
    next: nextRow
      ? {
          index: nextRow.position,
          count: nextRow.total_count,
          amount: num(nextRow.amount),
          plannedOn: nextRow.planned_on.slice(0, 10),
        }
      : null,
  };
}

export async function loadSepaScheduleViews(
  admin: Admin,
  filter: { customerId?: string; companyId?: string } = {}
): Promise<SepaScheduleView[]> {
  let query = admin.from("crm_sepa_schedules").select("*").in("status", ["active", "stopped"]);
  if (filter.customerId) query = query.eq("customer_id", filter.customerId);
  if (filter.companyId) query = query.eq("company_id", filter.companyId);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(40);
  if (error) {
    if (!missingSepaScheduleTable(error)) console.error("[sepa] échéancier", error.code || "lecture");
    return [];
  }
  const schedules = (data || []) as ScheduleRow[];
  const tranches = await tranchesOf(admin, schedules.map((row) => row.id));
  return schedules.map((schedule) =>
    viewOf(
      schedule,
      tranches.filter((tranche) => tranche.schedule_id === schedule.id)
    )
  );
}

export function sepaEngagedSentence(engaged: Engaged, currency = "EUR") {
  return sepaCoveredMessage({ waiting: engaged.next, inflightAmount: engaged.inflight, currency });
}

async function insertLedger(
  admin: Admin,
  row: Record<string, unknown>
) {
  const inserted = await admin.from("crm_transactions").insert(row).select("id").maybeSingle();
  if (!inserted.error) return { id: (inserted.data?.id as string) || null, error: null as string | null };
  if (inserted.error.code === "42703" || inserted.error.code === "PGRST204") {
    const { company_id: _company, ...without } = row;
    void _company;
    const again = await admin.from("crm_transactions").insert(without).select("id").maybeSingle();
    if (!again.error) return { id: (again.data?.id as string) || null, error: null };
    return { id: null, error: String(again.error.message || "insert") };
  }
  return { id: null, error: String(inserted.error.message || "insert") };
}

async function claimTrancheLock(admin: Admin, tranche: TrancheRow, schedule: ScheduleRow) {
  const row = {
    customer_id: schedule.customer_id,
    booking_id: null,
    payer_kind: schedule.payer_kind,
    billing_company_id: schedule.billing_company_id,
    company_id: schedule.company_id,
    direction: "credit",
    kind: "transfer",
    amount: num(tranche.amount),
    currency: schedule.currency || "EUR",
    occurred_on: parisToday(),
    label: "Verrou tranche",
    source: "stripe",
    external_id: sepaTrancheLockId(tranche.id),
    status: "pending",
  };
  const inserted = await insertLedger(admin, row);
  if (inserted.id) return true;
  if (inserted.error && !/duplicate|unique/i.test(inserted.error)) return false;
  const { data } = await admin
    .from("crm_transactions")
    .select("id, created_at, status")
    .eq("external_id", sepaTrancheLockId(tranche.id))
    .maybeSingle();
  const created = Date.parse((data as { created_at?: string } | null)?.created_at || "");
  const fresh =
    (data as { status?: string } | null)?.status === "pending" && Number.isFinite(created) && Date.now() - created < LOCK_TTL_MS;
  if (fresh) return false;
  if ((data as { id?: string } | null)?.id) {
    await admin.from("crm_transactions").delete().eq("id", (data as { id: string }).id).eq("status", "pending");
  }
  const again = await insertLedger(admin, row);
  return Boolean(again.id);
}

async function releaseTrancheLock(admin: Admin, trancheId: string) {
  await admin
    .from("crm_transactions")
    .delete()
    .eq("source", "stripe")
    .eq("external_id", sepaTrancheLockId(trancheId))
    .eq("status", "pending");
}

function attemptCode(intent: Stripe.PaymentIntent) {
  return intent.last_payment_error?.code || intent.last_payment_error?.decline_code || "";
}

function intentOnError(err: unknown) {
  if (!err || typeof err !== "object") return null;
  const direct = "payment_intent" in err ? (err as { payment_intent?: Stripe.PaymentIntent }).payment_intent : undefined;
  if (direct?.id) return direct;
  const raw = "raw" in err ? (err as { raw?: { payment_intent?: Stripe.PaymentIntent } }).raw : undefined;
  return raw?.payment_intent?.id ? raw.payment_intent : null;
}

async function cancelOpenIntent(stripe: Stripe, intent: { id?: string; status?: string | null } | null) {
  if (!intent?.id || !shouldCancelSepaIntent(intent.status)) return;
  try {
    await stripe.paymentIntents.cancel(intent.id);
  } catch (err) {
    console.error("[sepa] annulation", stripeFailureCode(err));
  }
}

async function pointLedger(admin: Admin, transactionId: string | null, externalId: string, patch: Record<string, unknown>) {
  if (!transactionId) return;
  await admin.from("crm_transactions").update({ ...patch, external_id: externalId }).eq("id", transactionId);
}

type LaunchContext = {
  admin: Admin;
  stripe: Stripe;
  stripeCustomerId: string;
  returnUrl: string;
  iban?: string;
  holder?: string;
  email?: string;
};

async function savePaymentMethod(admin: Admin, scheduleId: string, paymentMethodId: string) {
  await admin.from("crm_sepa_schedules").update({ payment_method_id: paymentMethodId }).eq("id", scheduleId);
}

function mandateReady(tranches: TrancheRow[]) {
  return tranches.some((tranche) => tranche.status === "en_cours" || tranche.status === "encaissee");
}

async function launchOne(
  ctx: LaunchContext,
  schedule: ScheduleRow,
  tranche: TrancheRow,
  tranches: TrancheRow[]
) {
  const fresh = await ctx.admin.from("crm_sepa_tranches").select("status, payment_intent_id").eq("id", tranche.id).maybeSingle();
  const status = (fresh.data as { status?: string } | null)?.status;
  if (status && status !== "attente") return { kind: "skip" as const };
  const locked = await claimTrancheLock(ctx.admin, tranche, schedule);
  if (!locked) return { kind: "skip" as const };
  try {
    let paymentMethodId = schedule.payment_method_id;
    if (!paymentMethodId) {
      if (!ctx.iban || !ctx.holder || !ctx.email) return { kind: "skip" as const };
      const method = await ctx.stripe.paymentMethods.create({
        type: "sepa_debit",
        sepa_debit: { iban: ctx.iban },
        billing_details: { name: ctx.holder.slice(0, 200), email: ctx.email },
      });
      paymentMethodId = method.id;
      schedule.payment_method_id = paymentMethodId;
      await savePaymentMethod(ctx.admin, schedule.id, paymentMethodId);
    }
    const ready = mandateReady(tranches);
    if (!ready && !schedule.accept_ip) return { kind: "skip" as const };
    const cents = sepaCents(num(tranche.amount));
    const metadata: Stripe.MetadataParam = {
      crm_customer_id: schedule.customer_id,
      payer_kind: schedule.payer_kind,
      billing_company_id: schedule.billing_company_id || "",
      shared_company_id: schedule.company_id || "",
      pay_method: "sepa_debit",
      pay_mention: tranche.reference.slice(0, 500),
      iban_last4: schedule.iban_last4 || "",
      sepa_schedule_id: schedule.id,
      sepa_tranche_id: tranche.id,
      sepa_tranche_index: String(tranche.position),
      sepa_tranche_count: String(tranche.total_count),
    };
    const createParams: Stripe.PaymentIntentCreateParams = {
      amount: cents,
      currency: "eur",
      customer: ctx.stripeCustomerId,
      payment_method: paymentMethodId,
      payment_method_types: ["sepa_debit"],
      description: tranche.reference.slice(0, 500),
      setup_future_usage: ready ? undefined : "off_session",
      metadata,
    };
    const idempotencyKey = `sepa-tranche-${tranche.id}-${tranche.planned_on.slice(0, 10)}`;
    let created = await ctx.stripe.paymentIntents.create(createParams, { idempotencyKey });
    if (created.status === "canceled") {
      created = await ctx.stripe.paymentIntents.create(createParams, { idempotencyKey: `${idempotencyKey}-reprise` });
    }
    await pointLedger(ctx.admin, tranche.transaction_id, created.id, {});
    const confirmParams: Stripe.PaymentIntentConfirmParams = ready
      ? { off_session: true }
      : {
          return_url: ctx.returnUrl,
          mandate_data: {
            customer_acceptance: {
              type: "online",
              online: {
                ip_address: schedule.accept_ip || "",
                user_agent: (schedule.accept_user_agent || "Travelba").slice(0, 200),
              },
            },
          },
        };
    let confirmed: Stripe.PaymentIntent;
    try {
      confirmed = await ctx.stripe.paymentIntents.confirm(created.id, confirmParams);
    } catch (err) {
      const failed = intentOnError(err);
      const code = stripeFailureCode(err);
      const current = failed || (await ctx.stripe.paymentIntents.retrieve(created.id));
      await cancelOpenIntent(ctx.stripe, current);
      await pointLedger(ctx.admin, tranche.transaction_id, sepaTrancheExternalId(tranche.id), {});
      if (isSepaLimitCode(code)) return { kind: "limit" as const, code };
      return { kind: "hard" as const, code, message: code };
    }
    const code = attemptCode(confirmed);
    if (confirmed.status === "processing" || confirmed.status === "succeeded" || confirmed.status === "requires_action") {
      tranche.status = confirmed.status === "succeeded" ? "encaissee" : "en_cours";
      tranche.payment_intent_id = confirmed.id;
      await ctx.admin
        .from("crm_sepa_tranches")
        .update({
          status: tranche.status,
          payment_intent_id: confirmed.id,
          launched_at: new Date().toISOString(),
          failure_code: null,
        })
        .eq("id", tranche.id);
      try {
        await syncSepaIntent(ctx.admin, confirmed, { customerId: schedule.customer_id });
      } catch (err) {
        console.error("[sepa] réserve", stripeFailureCode(err));
      }
      return {
        kind: confirmed.status === "requires_action" ? ("action" as const) : ("launched" as const),
        clientSecret: confirmed.status === "requires_action" ? confirmed.client_secret : null,
        paymentMethodId,
      };
    }
    await cancelOpenIntent(ctx.stripe, confirmed);
    await pointLedger(ctx.admin, tranche.transaction_id, sepaTrancheExternalId(tranche.id), {});
    if (isSepaLimitCode(code)) return { kind: "limit" as const, code };
    return { kind: "hard" as const, code, message: code || confirmed.status };
  } finally {
    await releaseTrancheLock(ctx.admin, tranche.id);
  }
}

async function shiftLimit(admin: Admin, schedule: ScheduleRow, tranches: TrancheRow[], failedIndex: number, code: string) {
  const today = parisToday();
  const moved = rescheduleAfterLimit(
    tranches.map((tranche) => ({
      ...tranche,
      index: tranche.position,
      plannedOn: tranche.planned_on.slice(0, 10),
    })),
    failedIndex,
    today
  );
  for (const tranche of moved) {
    const previous = tranches.find((row) => row.position === tranche.index);
    if (!previous || previous.planned_on.slice(0, 10) === tranche.plannedOn) continue;
    await admin
      .from("crm_sepa_tranches")
      .update({ planned_on: tranche.plannedOn, status: "attente", failure_code: code, payment_intent_id: null })
      .eq("id", previous.id);
    if (previous.transaction_id) {
      await admin
        .from("crm_transactions")
        .update({
          status: "pending",
          occurred_on: tranche.plannedOn,
          label: scheduledSepaLabel(tranche.index, tranche.total_count, tranche.plannedOn),
          external_id: sepaTrancheExternalId(previous.id),
        })
        .eq("id", previous.transaction_id)
        .eq("status", "pending");
    }
    previous.planned_on = tranche.plannedOn;
    previous.status = "attente";
  }
}

async function stopSchedule(admin: Admin, schedule: ScheduleRow, tranches: TrancheRow[], failedIndex: number, message: string) {
  const stopped = stopAfterFailure(
    tranches.map((tranche) => ({ index: tranche.position, status: tranche.status })),
    failedIndex
  );
  for (const tranche of stopped) {
    const row = tranches.find((item) => item.position === tranche.index);
    if (!row || row.status === tranche.status) continue;
    await admin
      .from("crm_sepa_tranches")
      .update({
        status: tranche.status,
        failure_code: tranche.index === failedIndex ? message.slice(0, 80) : null,
      })
      .eq("id", row.id);
    if (row.transaction_id && (tranche.status === "echouee" || tranche.status === "annulee")) {
      const label =
        tranche.status === "echouee"
          ? sepaFailureLabel({ needsNewIban: /iban|refus|mandat/i.test(message), last4: schedule.iban_last4, message })
          : "Tranche annulée : l’échéancier de prélèvement est arrêté.";
      await admin.from("crm_transactions").update({ status: "void", label }).eq("id", row.transaction_id).eq("status", "pending");
    }
    row.status = tranche.status;
  }
  await admin
    .from("crm_sepa_schedules")
    .update({ status: "stopped", stopped_reason: message.slice(0, 240) })
    .eq("id", schedule.id)
    .eq("status", "active");
  const failed = tranches.find((tranche) => tranche.position === failedIndex);
  await recordClientPayAlert({
    customerId: schedule.customer_id,
    summary: sepaScheduleStoppedAlert({
      mention: schedule.mention,
      index: failedIndex,
      count: failed?.total_count || tranches.length,
      message,
    }),
  });
}

async function runSchedule(ctx: LaunchContext, schedule: ScheduleRow, tranches: TrancheRow[]) {
  const today = parisToday();
  const weeklyMax = sepaWeeklyMaxEur();
  const decision = dueTrancheIndexes({
    tranches: tranches.map((tranche) => ({
      index: tranche.position,
      status: tranche.status,
      plannedOn: tranche.planned_on.slice(0, 10),
      amount: num(tranche.amount),
    })),
    today,
    weeklyMax,
  });
  if (decision.defer) await shiftLimit(ctx.admin, schedule, tranches, decision.defer, "charge_exceeds_weekly_limit");
  const launched: { index: number; count: number; amount: number }[] = [];
  let clientSecret: string | null = null;
  let paymentMethodId: string | null = schedule.payment_method_id;
  for (const index of decision.launch) {
    const tranche = tranches.find((row) => row.position === index);
    if (!tranche) continue;
    const result = await launchOne(ctx, schedule, tranche, tranches);
    if (result.kind === "launched" || result.kind === "action") {
      launched.push({ index: tranche.position, count: tranche.total_count, amount: num(tranche.amount) });
      if (result.kind === "action" && result.clientSecret) clientSecret = result.clientSecret;
      if (result.paymentMethodId) paymentMethodId = result.paymentMethodId;
      continue;
    }
    if (result.kind === "limit") {
      await shiftLimit(ctx.admin, schedule, tranches, tranche.position, result.code);
      break;
    }
    if (result.kind === "hard") {
      const message = sepaFailureMessage(result.code || result.message || "stripe");
      await stopSchedule(ctx.admin, schedule, tranches, tranche.position, message);
      return { ok: false as const, status: 502, error: message, clientSecret: null, paymentMethodId };
    }
  }
  return { ok: true as const, launched, clientSecret, paymentMethodId };
}

export type SepaCollectionInput = {
  customerId: string;
  payer: "company" | "personal";
  companyId: string | null;
  billingCompanyId: string | null;
  mention: string;
  amount: number;
  currency: string;
  iban: string;
  last4: string;
  holder: string;
  email: string;
  ip: string;
  userAgent: string;
  returnUrl: string;
  stripeCustomerId: string;
};

/** Après le clic : enregistre toutes les tranches, lance celles du jour, laisse les autres au cron. */
export async function startSepaCollection(admin: Admin, stripe: Stripe, input: SepaCollectionInput) {
  const today = parisToday();
  const planned = planSepaTranches({
    amount: input.amount,
    mention: input.mention,
    startOn: today,
    trancheMax: sepaTrancheMaxEur(),
    weeklyMax: sepaWeeklyMaxEur(),
  });
  if (!planned.length) return { ok: false as const, status: 400, error: "Il n’y a pas de montant à régler." };
  const scheduleId = crypto.randomUUID();
  const scheduleInsert = await admin
    .from("crm_sepa_schedules")
    .insert({
      id: scheduleId,
      customer_id: input.customerId,
      company_id: input.companyId,
      billing_company_id: input.billingCompanyId,
      payer_kind: input.payer,
      mention: input.mention.slice(0, 180),
      currency: input.currency.toUpperCase(),
      total_amount: input.amount,
      iban_last4: input.last4,
      accept_ip: input.ip,
      accept_user_agent: input.userAgent.slice(0, 200),
      status: "active",
    })
    .select("*")
    .maybeSingle();
  if (scheduleInsert.error) {
    if (missingSepaScheduleTable(scheduleInsert.error)) {
      return { ok: false as const, status: 503, error: "table", missingTable: true as const, single: planned.length === 1 };
    }
    console.error("[sepa] échéancier", scheduleInsert.error.code || "insert");
    return { ok: false as const, status: 502, error: "Le prélèvement n’a pas pu être planifié. Réessayez, ou payez par carte ou par virement." };
  }
  const schedule = scheduleInsert.data as ScheduleRow;
  const tranches: TrancheRow[] = [];
  const ledgerIds: string[] = [];
  const abandon = async () => {
    if (ledgerIds.length) await admin.from("crm_transactions").delete().in("id", ledgerIds).eq("status", "pending");
    await admin.from("crm_sepa_schedules").delete().eq("id", scheduleId);
  };
  for (const piece of planned) {
    const trancheId = crypto.randomUUID();
    const ledger = await insertLedger(admin, {
      customer_id: input.customerId,
      booking_id: null,
      payer_kind: input.payer,
      billing_company_id: input.billingCompanyId,
      company_id: input.companyId,
      direction: "credit",
      kind: "transfer",
      amount: piece.amount,
      currency: input.currency.toUpperCase(),
      occurred_on: piece.plannedOn,
      label: scheduledSepaLabel(piece.index, piece.count, piece.plannedOn),
      source: "stripe",
      external_id: sepaTrancheExternalId(trancheId),
      status: "pending",
    });
    if (!ledger.id) {
      await abandon();
      return { ok: false as const, status: 502, error: "Le prélèvement n’a pas pu être planifié. Réessayez, ou payez par carte ou par virement." };
    }
    ledgerIds.push(ledger.id);
    const trancheInsert = await admin
      .from("crm_sepa_tranches")
      .insert({
        id: trancheId,
        schedule_id: scheduleId,
        position: piece.index,
        total_count: piece.count,
        amount: piece.amount,
        planned_on: piece.plannedOn,
        status: "attente",
        reference: piece.reference,
        transaction_id: ledger.id,
      })
      .select("*")
      .maybeSingle();
    if (trancheInsert.error || !trancheInsert.data) {
      await abandon();
      return { ok: false as const, status: 502, error: "Le prélèvement n’a pas pu être planifié. Réessayez, ou payez par carte ou par virement." };
    }
    tranches.push(trancheInsert.data as TrancheRow);
  }
  let ran: Awaited<ReturnType<typeof runSchedule>>;
  try {
    ran = await runSchedule(
      {
        admin,
        stripe,
        stripeCustomerId: input.stripeCustomerId,
        returnUrl: input.returnUrl,
        iban: input.iban,
        holder: input.holder,
        email: input.email,
      },
      schedule,
      tranches
    );
  } catch (err) {
    if (!tranches.some((tranche) => tranche.status === "en_cours" || tranche.status === "encaissee")) await abandon();
    return { ok: false as const, status: 502, error: sepaFailureMessage(stripeFailureCode(err)) };
  }
  if (!ran.ok) return { ok: false as const, status: ran.status, error: ran.error };
  const waiting = tranches
    .filter((tranche) => tranche.status === "attente")
    .map((tranche) => ({
      index: tranche.position,
      count: tranche.total_count,
      amount: num(tranche.amount),
      plannedOn: tranche.planned_on.slice(0, 10),
    }));
  return {
    ok: true as const,
    message: sepaPlanMessage({ launched: ran.launched, waiting, currency: input.currency }),
    clientSecret: ran.clientSecret,
    paymentMethodId: ran.paymentMethodId,
  };
}

/** Relance les tranches dues. Idempotent : une tranche déjà partie n’est pas recréée. */
export async function runDueSepaTranches(
  admin: Admin,
  stripe: Stripe | null,
  scope?: { customerId?: string; companyId?: string }
) {
  if (!stripe) return { ok: true as const, launched: 0, deferred: 0, skipped: "not_configured" as const };
  const today = parisToday();
  const { data, error } = await admin
    .from("crm_sepa_tranches")
    .select("schedule_id")
    .eq("status", "attente")
    .lte("planned_on", today);
  if (error) {
    if (missingSepaScheduleTable(error)) return { ok: true as const, launched: 0, deferred: 0, skipped: "migration" as const };
    return { ok: false as const, error: "lecture" };
  }
  const ids = [...new Set(((data || []) as { schedule_id: string }[]).map((row) => row.schedule_id))];
  let launched = 0;
  let deferred = 0;
  for (const id of ids) {
    const { data: scheduleRow } = await admin.from("crm_sepa_schedules").select("*").eq("id", id).eq("status", "active").maybeSingle();
    const schedule = scheduleRow as ScheduleRow | null;
    if (!schedule) continue;
    if (scope?.customerId && schedule.customer_id !== scope.customerId) continue;
    if (scope?.companyId && schedule.company_id !== scope.companyId) continue;
    if (!schedule.payment_method_id || !schedule.accept_ip) continue;
    const tranches = await tranchesOf(admin, [schedule.id]);
    const before = tranches.filter((tranche) => tranche.status === "attente" && tranche.planned_on.slice(0, 10) <= today).length;
    const customer = schedule.customer_id;
    const { data: person } = await admin.from("crm_customers").select("stripe_customer_id").eq("id", customer).maybeSingle();
    const stripeCustomerId = (person as { stripe_customer_id?: string | null } | null)?.stripe_customer_id || "";
    if (!stripeCustomerId) continue;
    const ran = await runSchedule(
      {
        admin,
        stripe,
        stripeCustomerId,
        returnUrl: `${(process.env.NEXT_PUBLIC_SITE_URL || "https://travelba.fr").replace(/\/$/, "")}/mon-compte/transactions`,
      },
      schedule,
      tranches
    );
    if (!ran.ok) continue;
    launched += ran.launched.length;
    const after = tranches.filter((tranche) => tranche.status === "attente" && tranche.planned_on.slice(0, 10) <= today).length;
    if (after < before && !ran.launched.length) deferred += before - after;
  }
  return { ok: true as const, launched, deferred, skipped: null };
}

/**
 * Webhook : un refus de plafond reporte, un autre refus arrête l’échéancier.
 * Le grand livre de la tranche en cours reste à `syncSepaIntent`.
 */
export async function applySepaTrancheReading(
  admin: Admin,
  input: { trancheId: string; scheduleId: string; reading: SepaReading; code?: string }
) {
  const { data } = await admin.from("crm_sepa_tranches").select("*").eq("id", input.trancheId).maybeSingle();
  const tranche = data as TrancheRow | null;
  if (!tranche) return { handled: false, continueLedger: true };
  const { data: scheduleRow } = await admin.from("crm_sepa_schedules").select("*").eq("id", tranche.schedule_id).maybeSingle();
  const schedule = scheduleRow as ScheduleRow | null;
  if (!schedule) return { handled: false, continueLedger: true };
  const tranches = await tranchesOf(admin, [schedule.id]);
  if (input.reading.kind === "failed" && isSepaLimitCode(input.code || input.reading.code)) {
    if (tranche.status === "attente" && tranche.planned_on.slice(0, 10) > parisToday()) {
      return { handled: true, continueLedger: false };
    }
    await shiftLimit(admin, schedule, tranches, tranche.position, input.code || input.reading.code);
    return { handled: true, continueLedger: false };
  }
  if (input.reading.kind === "failed") {
    if (tranche.status === "echouee" || tranche.status === "annulee" || schedule.status === "stopped") {
      return { handled: true, continueLedger: false };
    }
    await stopSchedule(admin, schedule, tranches, tranche.position, input.reading.message);
    return { handled: true, continueLedger: false };
  }
  if (input.reading.kind === "canceled") {
    if (tranche.status === "attente" || tranche.status === "annulee" || tranche.status === "echouee") {
      return { handled: true, continueLedger: false };
    }
    return { handled: true, continueLedger: true };
  }
  if (input.reading.kind === "flight" || input.reading.kind === "succeeded") {
    const status: SepaTrancheStatus = input.reading.kind === "succeeded" ? "encaissee" : "en_cours";
    await admin
      .from("crm_sepa_tranches")
      .update({
        status,
        payment_intent_id: input.reading.flight.paymentIntentId,
        launched_at: tranche.launched_at || new Date().toISOString(),
      })
      .eq("id", tranche.id);
    const next = tranches.map((row) => (row.id === tranche.id ? { ...row, status } : row));
    const open = next.some((row) => row.status === "attente" || row.status === "en_cours");
    if (!open) {
      await admin.from("crm_sepa_schedules").update({ status: "done" }).eq("id", schedule.id).eq("status", "active");
    }
    if (input.reading.kind === "flight" && tranche.transaction_id) {
      await admin
        .from("crm_transactions")
        .update({ label: pendingSepaLabel(input.reading.flight.last4), status: "pending" })
        .eq("id", tranche.transaction_id)
        .eq("status", "pending");
    }
    return { handled: true, continueLedger: true };
  }
  return { handled: false, continueLedger: true };
}
