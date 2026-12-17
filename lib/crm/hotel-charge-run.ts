/**
 * Un paiement hôtel à la fois, sur Vercel ou en local.
 * Le numéro de carte n’est pas écrit. 3DS, montant ou devise : arrêt.
 * Le reste reprend tout seul.
 */

import { noteHotelChain } from "./hotel-activity-run";
import { chargeJobPaused, leReservationUnitsPerEur, parseMoneyToCents } from "./hotel-arrival";
import { listOpenChargeDebits, reconcileHotelCharges } from "./hotel-auto-run";
import {
  CHARGE_3DS_EXPIRED,
  chargeResultHasPan,
  chargeWorkerAllowed,
  isBufferCeiling,
  matchHotelChargeDebit,
  nextChargeStep,
  staleChargeClaim,
  type ChargeSessionResult,
  type PliantChargeDebit,
} from "./hotel-auto";
import { chargeHolderName } from "./hotel-charge-accor";
import { isAccorPaymentHost, isHeraAdvisorLoginUrl, isPaymentUrl, unwrapTrackingUrl } from "./payment-url";
import { chargeStayInBrowser } from "./hotel-charge-browser";
import { uploadCrmFile } from "./files";
import { lockPliantCard, readPliantCardSecrets, setPliantCardLimit } from "./pliant";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (table: string) => any };

type Job = {
  id: string;
  booking_id: string | null;
  booking_item_id?: string | null;
  arrival_id: string | null;
  payment_url: string;
  amount_cents: number;
  card_limit_cents: number | null;
  pliant_card_id: string | null;
  attempts: number;
  status: string;
  claimed_at: string | null;
  client_name?: string | null;
};

export async function runDueHotelCharge(
  admin: Admin,
  deps: {
    now?: Date;
    workerEnabled?: boolean;
    charge?: (input: {
      url: string;
      secrets: { pan: string; expiry: string; cvc: string; holder?: string };
      stayCents: number;
      ceilingCents: number;
      unitsPerEur?: number | null;
      stayLocalCents?: number | null;
      on3ds?: (note: string) => Promise<void>;
      waitMs?: number;
      pollMs?: number;
    }) => Promise<ChargeSessionResult>;
    readCard?: (cardId: string) => Promise<{ pan: string; expiry: string; cvc: string }>;
    setLimit?: (cardId: string, cents: number) => Promise<void>;
    lock?: (cardId: string) => Promise<void>;
    debits?: (cardIds: string[]) => Promise<PliantChargeDebit[]>;
    storeProof?: (bookingId: string, jobId: string, bytes: Uint8Array) => Promise<string | null>;
  } = {}
) {
  if (deps.workerEnabled !== true && !chargeWorkerAllowed(process.env.HOTEL_CHARGE_WORKER)) {
    return { skipped: true as const, reason: "worker" };
  }
  const now = deps.now || new Date();
  await releaseStaleClaims(admin, now);
  const job = await nextJob(admin, now);
  if (!job) return { skipped: true as const, reason: "vide" };
  const claimed = await admin
    .from("crm_hotel_charge_jobs")
    .update({ status: "running", claimed_at: now.toISOString(), attempts: (job.attempts || 0) + 1 })
    .eq("id", job.id)
    .eq("status", "queued")
    .select("id");
  const rows = claimed.data as { id: string }[] | null;
  if (!Array.isArray(rows) || rows.length === 0) return { skipped: true as const, reason: "verrou" };
  const attempts = (job.attempts || 0) + 1;
  const debits = deps.debits || ((ids) => listOpenChargeDebits(admin as never, ids));
  if (job.pliant_card_id) {
    const seen = await debits([job.pliant_card_id]);
    const match = matchHotelChargeDebit(
      { pliantCardId: job.pliant_card_id, amountCents: job.amount_cents, status: "submitted" },
      seen
    );
    if (match === "paid") {
      await reconcileHotelCharges(admin, seen, deps.lock || lockPliantCard);
      return { skipped: false as const, status: "paid" as const, id: job.id };
    }
  }
  let ceiling = job.card_limit_cents;
  if (job.pliant_card_id && ceiling != null && isBufferCeiling(job.amount_cents, ceiling)) {
    const setLimit = deps.setLimit || ((cardId: string, cents: number) => setPliantCardLimit(cardId, { value: cents, currency: "EUR" }, null));
    await setLimit(job.pliant_card_id, job.amount_cents);
    ceiling = job.amount_cents;
    await admin.from("crm_hotel_charge_jobs").update({ card_limit_cents: ceiling }).eq("id", job.id);
    if (job.arrival_id) {
      await admin.from("crm_hotel_arrivals").update({ card_limit_cents: ceiling }).eq("id", job.arrival_id);
    }
  }
  if (!job.pliant_card_id || ceiling == null) {
    return finish(admin, job, attempts, now, { status: "needs_agent", reason: "carte", note: "La carte d’arrivée n’est pas prête.", screenshot: null });
  }
  const readCard = deps.readCard || readPliantCardSecrets;
  const secrets = await readCard(job.pliant_card_id);
  const charge = deps.charge || chargeStayInBrowser;
  let result: ChargeSessionResult;
  try {
    const fx = await loadChargeRate(admin, job);
    const url = await resolveChargeUrl(admin, job);
    result = await charge({
      url,
      secrets: { ...secrets, holder: chargeHolderName(job.client_name) },
      stayCents: job.amount_cents,
      ceilingCents: ceiling,
      unitsPerEur: fx.unitsPerEur,
      stayLocalCents: fx.localCents,
      on3ds: async (note) => {
        const safe = safeChargeNote(note);
        await admin.from("crm_hotel_charge_jobs").update({ status: "3ds_pending", reason: safe }).eq("id", job.id);
        if (job.arrival_id) {
          await admin
            .from("crm_hotel_arrivals")
            .update({ status: "paying", task_note: safe, task_open: true, blocked_reason: null })
            .eq("id", job.arrival_id);
        }
      },
    });
  } catch {
    result = { status: "needs_agent", reason: "erreur", note: "Le navigateur n’a pas ouvert la page.", screenshot: null };
  }
  if (chargeResultHasPan(result, secrets.pan)) {
    result = { status: "needs_agent", reason: "erreur", note: "Preuve refusée.", screenshot: null };
  }
  return finish(admin, job, attempts, now, result, deps.storeProof);
}

async function finish(
  admin: Admin,
  job: Job,
  attempts: number,
  now: Date,
  result: ChargeSessionResult,
  storeProof?: (bookingId: string, jobId: string, bytes: Uint8Array) => Promise<string | null>
) {
  const note = safeChargeNote(result.note);
  const step = nextChargeStep({
    submitted: result.status === "submitted" || result.status === "succeeded",
    terminal: result.status === "succeeded" ? "succeeded" : result.status === "failed" ? "failed" : null,
    reason: result.reason,
    attempts,
    nowMs: now.getTime(),
  });
  let screenshotPath: string | null = null;
  if (result.screenshot && job.booking_id && (step.status === "submitted" || step.status === "succeeded")) {
    const store =
      storeProof ||
      (async (bookingId: string, jobId: string, bytes: Uint8Array) =>
        uploadCrmFile(`bookings/${bookingId}/hotel-charge/${jobId}.jpg`, Buffer.from(bytes), "image/jpeg", { upsert: true }).catch(
          () => null
        ));
    screenshotPath = await store(job.booking_id, job.id, result.screenshot);
    if (screenshotPath) {
      await noteHotelChain(admin, job.booking_id, { kind: "chain", step: "justificatif" });
      await admin.from("crm_booking_documents").insert({
        booking_id: job.booking_id,
        booking_item_id: job.booking_item_id || null,
        kind: "justificatif",
        file_name: "Paiement hôtel.jpg",
        mime_type: "image/jpeg",
        storage_path: screenshotPath,
        visible_to_client: false,
      });
    }
  }
  await admin
    .from("crm_hotel_charge_jobs")
    .update({
      status: step.status,
      reason: note,
      attempts,
      screenshot_path: screenshotPath,
      next_attempt_at: step.nextAttemptMs ? new Date(step.nextAttemptMs).toISOString() : null,
      alerted_at: step.alert ? now.toISOString() : null,
    })
    .eq("id", job.id);
  if ((step.status === "submitted" || step.status === "succeeded") && job.arrival_id) {
    await admin.from("crm_hotel_arrivals").update({ status: "paying", task_note: note, task_open: false }).eq("id", job.arrival_id);
  }
  if (step.status === "queued" && job.arrival_id) {
    await admin.from("crm_hotel_arrivals").update({ status: "paying", task_note: note }).eq("id", job.arrival_id);
  }
  if (step.status === "needs_agent" || step.status === "failed") {
    await noteHotelChain(admin, job.booking_id, { kind: "chain", step: "arrete", note });
  }
  if ((step.status === "needs_agent" || step.status === "failed") && job.arrival_id) {
    await admin
      .from("crm_hotel_arrivals")
      .update({ status: "blocked", blocked_reason: "payment", task_open: true, task_note: note })
      .eq("id", job.arrival_id);
  }
  if (step.alert) {
    await admin.from("crm_agency_alerts").insert({
      kind: "hotel_booking",
      summary: (step.status === "failed"
        ? `Paiement hôtel échoué. ${note}`
        : step.status === "needs_agent"
          ? `Paiement hôtel à la main. ${note}`
          : `Paiement hôtel repris après plusieurs essais. ${note}`
      ).slice(0, 240),
      staff_id: null,
      entity_type: "dossier",
      entity_id: job.booking_id,
    });
  }
  await admin.from("crm_agency_journal").insert({
    staff_id: null,
    action: "update",
    entity_type: "dossier",
    entity_id: job.booking_id,
    summary: `Paiement hôtel · ${step.status}`.slice(0, 240),
    canonical: `hotel-charge|${job.id}|${attempts}|${step.status}`,
    row_hash: "pending",
  });
  return { skipped: false as const, status: step.status, id: job.id };
}

function safeChargeNote(note: string) {
  return note.replace(/https?:\/\/\S+/gi, "lien").replace(/(?:\d[ -]?){13,19}/g, "••••").slice(0, 240);
}

async function releaseStaleClaims(admin: Admin, now: Date) {
  await releaseClaim(admin, now, "running", "queued", "Reprise après un passage interrompu.");
  await releaseClaim(admin, now, "3ds_pending", "failed", CHARGE_3DS_EXPIRED);
}

async function releaseClaim(admin: Admin, now: Date, from: string, to: "queued" | "failed", reason: string) {
  const { data } = await admin
    .from("crm_hotel_charge_jobs")
    .select("id, claimed_at, status, arrival_id")
    .eq("status", from)
    .limit(5);
  for (const row of (data || []) as { id: string; claimed_at: string | null; arrival_id?: string | null }[]) {
    if (!staleChargeClaim(row.claimed_at, now.getTime())) continue;
    await admin
      .from("crm_hotel_charge_jobs")
      .update({
        status: to,
        next_attempt_at: to === "queued" ? now.toISOString() : null,
        reason,
      })
      .eq("id", row.id)
      .eq("status", from);
    if (to === "failed" && row.arrival_id) {
      await admin
        .from("crm_hotel_arrivals")
        .update({ status: "blocked", blocked_reason: "payment", task_open: true, task_note: reason })
        .eq("id", row.arrival_id);
    }
  }
}

/** Écrit le nouveau lien et remet le paiement en file. apercu n’écrit pas. */
export async function applyPaymentLinkReplacement(
  admin: Admin,
  input: { bookingId: string; reference: string; carteId?: string | null; link: string; apercu: boolean }
) {
  const { data: arrivals } = await admin.from("crm_hotel_arrivals").select("id, booking_item_id, payment_url").eq("booking_id", input.bookingId);
  let rows = (arrivals || []) as { id: string; booking_item_id: string; payment_url: string | null }[];
  if (input.carteId) rows = rows.filter((row) => row.booking_item_id === input.carteId);
  if (input.carteId && !rows.length) return { ok: false as const, message: "Ligne introuvable." };
  const same = rows.length > 0 && rows.every((row) => (row.payment_url || "") === input.link);
  if (input.apercu || same) {
    return { ok: true as const, ecrit: 0, reprise: !same, statut: same ? "déjà enregistré" : "serait remplacé" };
  }
  const note = "Lien de paiement remplacé. Paiement en file.";
  for (const row of rows) {
    await admin
      .from("crm_hotel_arrivals")
      .update({ payment_url: input.link, status: "paying", blocked_reason: null, task_open: false, task_note: note })
      .eq("id", row.id);
    await admin.from("crm_hotel_charge_jobs").update({ payment_url: input.link }).eq("booking_item_id", row.booking_item_id);
  }
  if (!rows.length) await admin.from("crm_hotel_charge_jobs").update({ payment_url: input.link }).eq("booking_id", input.bookingId);
  const replay = await requeueHotelCharge(admin, {
    bookingId: input.bookingId,
    reference: input.reference,
    carteId: input.carteId,
    confirmer: true,
  });
  return { ok: true as const, ecrit: 1, reprise: replay.reprise, statut: "remplacé" };
}

/** Remet un paiement dû pour le prochain cron. N’ouvre pas la page et ne renvoie pas le lien. */
export async function requeueHotelCharge(
  admin: Admin,
  input: { bookingId: string; reference: string; carteId?: string | null; confirmer: boolean }
) {
  const { data } = await admin
    .from("crm_hotel_charge_jobs")
    .select("id, booking_item_id, status, claimed_at, arrival_id")
    .eq("booking_id", input.bookingId);
  let rows = (data || []) as {
    id: string;
    booking_item_id?: string | null;
    status: string;
    claimed_at?: string | null;
    arrival_id?: string | null;
  }[];
  if (input.carteId) rows = rows.filter((row) => row.booking_item_id === input.carteId);
  const now = Date.now();
  const waiting = rows.some((row) => row.status === "3ds_pending" && !staleChargeClaim(row.claimed_at || null, now));
  const eligible = rows.filter((row) => {
    if (row.status === "queued" || row.status === "failed" || row.status === "needs_agent") return true;
    return row.status === "3ds_pending" && staleChargeClaim(row.claimed_at || null, now);
  });
  const effet = waiting && eligible.length === 0
    ? "Une validation 3DS est encore ouverte. Pas de second envoi."
    : eligible.length
      ? "Le paiement repart au prochain passage du cron. Aucune page n’est ouverte ici."
      : "Aucun paiement à reprendre.";
  if (!input.confirmer || eligible.length === 0) {
    return { ok: true as const, reference: input.reference, effet, reprise: false, confirmer: input.confirmer };
  }
  const note = "Reprise demandée. Le cron ouvre la page.";
  for (const row of eligible) {
    await admin
      .from("crm_hotel_charge_jobs")
      .update({ status: "queued", next_attempt_at: new Date(now).toISOString(), reason: note })
      .eq("id", row.id);
    if (row.arrival_id) {
      await admin
        .from("crm_hotel_arrivals")
        .update({ status: "paying", task_note: note, task_open: false, blocked_reason: null })
        .eq("id", row.arrival_id);
    }
  }
  return { ok: true as const, reference: input.reference, effet, reprise: true, confirmer: true, relances: eligible.length };
}

/** La connexion HERA n’est pas le lien du mail. On ouvre le lien Accor enveloppé, sans le journaliser. */
async function resolveChargeUrl(admin: Admin, job: Job) {
  const stored = unwrapTrackingUrl(job.payment_url);
  if (!isHeraAdvisorLoginUrl(job.payment_url) && !isHeraAdvisorLoginUrl(stored)) return stored;
  if (!job.booking_id) return stored;
  const { data } = await admin
    .from("crm_hotel_thread_messages")
    .select("link")
    .eq("booking_id", job.booking_id)
    .order("received_at", { ascending: false })
    .limit(20);
  for (const row of (data || []) as { link?: string | null }[]) {
    const link = unwrapTrackingUrl(row.link || "");
    if (!link || isHeraAdvisorLoginUrl(link)) continue;
    if (isAccorPaymentHost(link) || isPaymentUrl(link)) return link;
  }
  return stored;
}

async function loadChargeRate(admin: Admin, job: Job): Promise<{ unitsPerEur: number | null; localCents: number | null }> {
  if (!job.booking_id || !(job.amount_cents > 0)) return { unitsPerEur: null, localCents: null };
  const { data } = await admin
    .from("crm_le_bookings")
    .select("total_cost, currency")
    .eq("crm_booking_id", job.booking_id)
    .limit(8);
  for (const row of (data || []) as { total_cost?: string | null; currency?: string | null }[]) {
    const code = (row.currency || "EUR").toUpperCase();
    if (code === "EUR") continue;
    const local = parseMoneyToCents(row.total_cost);
    if (local == null) continue;
    return { unitsPerEur: leReservationUnitsPerEur(local, job.amount_cents), localCents: local };
  }
  return { unitsPerEur: null, localCents: null };
}

async function nextJob(admin: Admin, now: Date): Promise<Job | null> {
  const { data, error } = await admin
    .from("crm_hotel_charge_jobs")
    .select("id, booking_id, booking_item_id, arrival_id, payment_url, amount_cents, card_limit_cents, pliant_card_id, attempts, status, claimed_at, next_attempt_at, client_name")
    .eq("status", "queued")
    .order("created_at", { ascending: true })
    .limit(8);
  if (error || !data) return null;
  const queued = data as (Job & { next_attempt_at?: string | null; arrival_id?: string | null })[];
  const paused = await pausedArrivalIds(
    admin,
    queued.map((row) => row.arrival_id || "")
  );
  const due = queued.find((row) => {
    if (chargeJobPaused(row.arrival_id, paused)) return false;
    if (!row.next_attempt_at) return true;
    const at = Date.parse(row.next_attempt_at);
    return !Number.isFinite(at) || at <= now.getTime();
  });
  return due || null;
}

async function pausedArrivalIds(admin: Admin, ids: string[]) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Set<string>();
  const { data, error } = await admin.from("crm_hotel_arrivals").select("id, chain_paused, blocked_reason").in("id", wanted);
  if (error || !data) return new Set<string>();
  return new Set(
    (data as { id?: string; chain_paused?: boolean | null; blocked_reason?: string | null }[])
      .filter((row) => row.id && (row.chain_paused === true || row.blocked_reason === "pause"))
      .map((row) => row.id as string)
  );
}
