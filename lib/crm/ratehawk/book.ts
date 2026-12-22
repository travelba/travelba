import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "@/lib/crm/audit-events";
import type { SandboxOrderSuffix } from "./catalog";
import type { RatehawkConfig } from "./config";
import { RATEHAWK_BOOKING_CLOSED, ratehawkBookingEnabled, requireBookingConfig, requireConfig } from "./config";
import { etgPost, newPartnerOrderId, type EtgCall } from "./client";
import { initPartnerCard } from "./payota";
import { cardItemId, prepareCard, ratehawkThreeDsReturnUrl, readThreeDs, type AgencyCard, type ThreeDsChallenge } from "./three-ds";
import {
  decideBookingFinish,
  decideBookingForm,
  decideBookingStatus,
  decideCancel,
  pollPlan,
  type EtgHttp,
} from "./machine";
import { formPriceNeedsAcceptance, moneyNumber, priceDelta, sellFromNet } from "./pricing";
import { quoteHashPrefix, readQuote, signQuote, type RateQuote } from "./quote";
import { normalizeHotels, type ShownRate } from "./search";
import { ratehawkDb } from "./store";
import {
  assertSandboxScenario,
  bookingUser,
  bookingUserIp,
  guestsPayload,
  scenarioOrNull,
  validateBookingGuests,
  validateUserPhone,
  type FinishGuest,
  type RoomGuests,
} from "./limits";

function httpOf(call: { httpStatus: number; status: string | null; error: string | null; detail?: string | null }): EtgHttp {
  return { httpStatus: call.httpStatus, status: call.status, error: call.error, detail: call.detail ?? null };
}

export async function prebookRate(
  hash: string,
  hid: number,
  baselineShow: number,
  config?: RatehawkConfig,
  baselineCharge: number | null = null,
  extra?: {
    commission_cents?: number | null;
    commission_percent?: number | null;
    room_name?: string | null;
    hotel_name?: string | null;
    checkin?: string;
    checkout?: string;
    residency?: string;
    guests?: { adults: number; children: number[] }[];
  }
) {
  if (!ratehawkBookingEnabled()) return { ok: false as const, error: RATEHAWK_BOOKING_CLOSED };
  const resolved = config ?? requireBookingConfig();
  if (quoteHashPrefix(hash) !== "h") return { ok: false as const, error: "Le pré-réservation attend un book_hash d’hôtel (h-)." };
  const call = await etgPost(
    "/api/b2b/v3/hotel/prebook/",
    { hash, price_increase_percent: resolved.priceIncreasePercent },
    resolved.prebookTimeoutMs,
    null,
    resolved
  );
  const hotels = normalizeHotels(call.data, resolved, [], 50, true);
  const rate = hotels.flatMap((hotel) => hotel.rates).find((item) => quoteHashPrefix(item.book_hash) === "p") || null;
  if (!rate) return { ok: false as const, error: call.error || "no_available_rates", call, rate: null as ShownRate | null };
  const showNext = moneyNumber(rate.show_amount) ?? baselineShow;
  const chargeNext = moneyNumber(rate.amount) ?? baselineCharge ?? 0;
  const showDelta = priceDelta(baselineShow, showNext);
  const chargeDelta = baselineCharge == null ? null : priceDelta(baselineCharge, chargeNext);
  const increased = showDelta.increased || Boolean(chargeDelta?.increased);
  const quote = {
    book_hash: rate.book_hash,
    hid,
    amount: rate.amount,
    currency_code: rate.currency_code,
    show_amount: rate.show_amount,
    show_currency_code: rate.show_currency_code,
    payment_type: rate.payment_type,
    price_increased: increased,
    commission_cents: extra?.commission_cents ?? null,
    commission_percent: extra?.commission_percent ?? null,
    room_name: extra?.room_name ?? null,
    hotel_name: extra?.hotel_name ?? null,
    checkin: extra?.checkin,
    checkout: extra?.checkout,
    residency: extra?.residency,
    guests: extra?.guests,
  };
  return {
    ok: true as const,
    call,
    rate,
    quote: signQuote(quote, resolved),
    price: {
      ...showDelta,
      increased,
      before: baselineShow,
      after: showNext,
      charge_before: baselineCharge,
      charge_after: chargeNext,
      charge_currency: rate.currency_code,
    },
  };
}

type BookInput = {
  quoteToken: string;
  hid: number;
  hotelName: string;
  checkin: string;
  checkout: string;
  residency: string;
  searched: RoomGuests[];
  rooms: { guests: FinishGuest[] }[];
  priceAccepted: boolean;
  acceptFormPrice: boolean;
  scenario: string | null;
  dossier: string | null;
  userIp: string;
  phone: string;
  partnerOrderId?: string | null;
  /** `now` : paiement carte. Absent : dépôt, comme avant. */
  paiement?: "deposit" | "now";
  carte?: AgencyCard | null;
};

type BookRuntime = {
  post?: typeof etgPost;
  pay?: typeof initPartnerCard;
  sleep?: (ms: number) => Promise<void>;
  uuids?: () => { init: string; pay: string };
  returnUrl?: string;
};

const CARD_STATUS_POLLS = 4;

type FormPayment = {
  type: string;
  amount: string;
  currency_code: string;
  needsCard: boolean;
  orderId: number | null;
  itemId: string | null;
};

function paymentFromForm(data: unknown, mode: "deposit" | "now"): FormPayment | null {
  const row =
    data && typeof data === "object"
      ? (data as { payment_types?: Record<string, unknown>[]; order_id?: unknown; item_id?: unknown })
      : null;
  const types = row?.payment_types || [];
  const chosen = types.find((type) => type.type === mode);
  if (!chosen) return null;
  return {
    type: String(chosen.type || ""),
    amount: String(chosen.amount || ""),
    currency_code: String(chosen.currency_code || ""),
    needsCard: Boolean(chosen.is_need_credit_card_data || chosen.is_need_cvc),
    orderId: typeof row?.order_id === "number" ? row.order_id : null,
    itemId: cardItemId(row?.item_id),
  };
}

function bookingRow(
  config: RatehawkConfig,
  input: BookInput,
  quote: RateQuote,
  partnerOrderId: string,
  deadline: string,
  status: string,
  payment: FormPayment | null
) {
  const net = moneyNumber(quote.show_amount);
  return {
    partner_order_id: partnerOrderId,
    environment: config.environment,
    status,
    hid: input.hid,
    hotel_name: input.hotelName,
    checkin: input.checkin,
    checkout: input.checkout,
    residency: input.residency,
    guests: input.searched,
    rooms: guestsPayload(input.rooms),
    currency: quote.show_currency_code,
    net_amount: net,
    sell_amount: net == null ? null : sellFromNet(net, config.marginPercent),
    margin_percent: config.marginPercent,
    payment_type: payment?.type || quote.payment_type,
    book_hash: quote.book_hash,
    price_increased: quote.price_increased,
    etg_order_id: payment?.orderId ?? null,
    form_payment: payment
      ? {
          ...payment,
          commission_cents: quote.commission_cents ?? null,
          commission_percent: quote.commission_percent ?? null,
          room_name: quote.room_name ?? null,
        }
      : null,
    booking_started_at: new Date().toISOString(),
    deadline_at: deadline,
    dossier_ref: input.dossier,
  };
}

function finishBody(
  config: RatehawkConfig,
  input: BookInput,
  quote: RateQuote,
  partnerOrderId: string,
  payment: FormPayment,
  card?: { init: string; pay: string; returnUrl: string } | null
) {
  const net = moneyNumber(quote.show_amount);
  const sell = net == null ? null : sellFromNet(net, config.marginPercent);
  const user = bookingUser(config.agencyEmail, input.phone);
  const partner: Record<string, string> = { partner_order_id: partnerOrderId };
  if (sell != null && quote.show_currency_code === payment.currency_code) partner.amount_sell_b2b2c = sell.toFixed(2);
  const paymentType: Record<string, string> = { type: payment.type, amount: payment.amount, currency_code: payment.currency_code };
  if (payment.type === "now" && card) {
    paymentType.init_uuid = card.init;
    paymentType.pay_uuid = card.pay;
  }
  const body: Record<string, unknown> = {
    user,
    partner,
    language: config.language,
    rooms: guestsPayload(input.rooms),
    payment_type: paymentType,
  };
  if (payment.type === "now" && card) body.return_path = card.returnUrl;
  return body;
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function finishSaved(
  supabase: SupabaseClient,
  config: RatehawkConfig,
  input: BookInput,
  quote: RateQuote,
  row: { id: string; partner_order_id: string },
  payment: FormPayment,
  runtime: BookRuntime = {}
) {
  const post = runtime.post ?? etgPost;
  if (payment.type === "now") return finishCard(supabase, config, input, quote, row, payment, runtime);
  if (payment.needsCard || payment.type !== "deposit") {
    await supabase.from("crm_ratehawk_bookings").update({ status: "failed", status_reason: "credit_card_required" }).eq("id", row.id);
    return { ok: false as const, status: "failed" as const, error: "Ce tarif demande une carte. L’agence réserve en deposit, sans numéro de carte.", partner_order_id: row.partner_order_id };
  }
  const finish = await post(
    "/api/b2b/v3/hotel/order/booking/finish/",
    finishBody(config, input, quote, row.partner_order_id, payment),
    60_000,
    row.partner_order_id,
    config
  );
  return afterFinish(supabase, config, row, payment, finish);
}

async function afterFinish(
  supabase: SupabaseClient,
  config: RatehawkConfig,
  row: { id: string; partner_order_id: string },
  payment: FormPayment,
  finish: EtgCall
) {
  const finished = decideBookingFinish(httpOf(finish));
  if (finished.action === "fail") {
    await supabase.from("crm_ratehawk_bookings").update({ status: "failed", status_reason: finished.reason }).eq("id", row.id);
    return { ok: false as const, status: "failed" as const, error: finished.reason, partner_order_id: row.partner_order_id, frontend: "failed" as const };
  }
  const deadline = new Date(Date.now() + config.bookingCutoffSeconds * 1000).toISOString();
  await supabase
    .from("crm_ratehawk_bookings")
    .update({ status: "in_progress", booking_started_at: new Date().toISOString(), deadline_at: deadline, status_reason: null })
    .eq("id", row.id);
  return {
    ok: true as const,
    status: "in_progress" as const,
    partner_order_id: row.partner_order_id,
    frontend: "in_progress" as const,
    id: row.id,
    amount: payment.amount,
    currency_code: payment.currency_code,
    three_ds: null as ThreeDsChallenge | null,
  };
}

async function finishCard(
  supabase: SupabaseClient,
  config: RatehawkConfig,
  input: BookInput,
  quote: RateQuote,
  row: { id: string; partner_order_id: string },
  payment: FormPayment,
  runtime: BookRuntime
) {
  const fail = async (reason: string, error: string) => {
    await supabase.from("crm_ratehawk_bookings").update({ status: "failed", status_reason: reason }).eq("id", row.id);
    return { ok: false as const, status: "failed" as const, error, partner_order_id: row.partner_order_id, frontend: "failed" as const };
  };
  if (config.environment !== "production") return fail("sandbox_card", "Le paiement par carte RateHawk ne fonctionne pas dans le bac à sable.");
  if ((payment.currency_code || "").toUpperCase() !== "EUR") {
    return fail("currency", "Ce tarif n’est pas en euros. La réservation RateHawk se fait en euros.");
  }
  if (!payment.itemId) return fail("item_id", "Le formulaire RateHawk n’a pas renvoyé d’identifiant de paiement.");
  const guest = input.rooms[0]?.guests?.[0];
  const prepared = prepareCard(input.carte, guest);
  if (!prepared.ok) return fail("card_invalid", prepared.error);
  const ids = runtime.uuids?.() ?? { init: randomUUID(), pay: randomUUID() };
  const pay = runtime.pay ?? initPartnerCard;
  const token = await pay({
    config,
    objectId: payment.itemId,
    initUuid: ids.init,
    payUuid: ids.pay,
    card: prepared.card,
  });
  if (!token.ok) return fail("card_token", token.error);
  const post = runtime.post ?? etgPost;
  const finish = await post(
    "/api/b2b/v3/hotel/order/booking/finish/",
    finishBody(config, input, quote, row.partner_order_id, payment, {
      init: ids.init,
      pay: ids.pay,
      returnUrl: runtime.returnUrl || ratehawkThreeDsReturnUrl(),
    }),
    60_000,
    row.partner_order_id,
    config
  );
  const started = await afterFinish(supabase, config, row, payment, finish);
  if (!started.ok || started.status !== "in_progress") return started;
  const pause = runtime.sleep ?? sleep;
  let latest: Awaited<ReturnType<typeof pollBooking>> | null = null;
  for (let attempt = 0; attempt < CARD_STATUS_POLLS; attempt += 1) {
    latest = await pollBooking(row.partner_order_id, supabase, config, { force: true, post });
    if (!latest.ok || latest.status !== "in_progress") break;
    if (attempt < CARD_STATUS_POLLS - 1) await pause(5_000);
  }
  const challenge = latest && latest.ok && latest.status === "3ds" && "three_ds" in latest ? latest.three_ds : null;
  if (challenge) {
    return {
      ok: true as const,
      status: "3ds" as const,
      partner_order_id: row.partner_order_id,
      frontend: "in_progress" as const,
      id: row.id,
      amount: payment.amount,
      currency_code: payment.currency_code,
      three_ds: challenge,
    };
  }
  if (latest?.ok && latest.status === "success") {
    return { ...started, status: "success" as const, frontend: "success" as const, three_ds: null };
  }
  if (latest?.ok && latest.status === "failed") {
    return {
      ok: false as const,
      status: "failed" as const,
      error: ("reason" in latest && latest.reason) || "Le paiement n’a pas abouti.",
      partner_order_id: row.partner_order_id,
      frontend: "failed" as const,
    };
  }
  return started;
}

export async function startBooking(input: BookInput, supabase?: SupabaseClient, given?: RatehawkConfig, runtime: BookRuntime = {}) {
  if (!ratehawkBookingEnabled()) return { ok: false as const, status: "failed" as const, error: RATEHAWK_BOOKING_CLOSED };
  const db = supabase ?? ratehawkDb();
  const config = given ?? requireBookingConfig();
  const scenarioError = assertSandboxScenario(config.environment, input.scenario);
  if (scenarioError) return { ok: false as const, status: "failed" as const, error: scenarioError };
  const names = validateBookingGuests(input.rooms, input.searched);
  if (names) return { ok: false as const, status: "failed" as const, error: names };
  const phoneError = validateUserPhone(input.phone);
  if (phoneError) return { ok: false as const, status: "failed" as const, error: phoneError };
  const userIp = bookingUserIp(input.userIp);
  if (!userIp) return { ok: false as const, status: "failed" as const, error: "L’adresse IP envoyée à Ratehawk doit être une IPv4 ou une IPv6." };
  const quote = readQuote(input.quoteToken, config);
  if (!quote || quote.kind !== "prereservation" || quote.hid !== input.hid) {
    return { ok: false as const, status: "failed" as const, error: "Le tarif pré-réservé a expiré. Reprenez la fiche hôtel." };
  }
  if ((quote.show_currency_code || "").toUpperCase() !== "EUR") {
    return { ok: false as const, status: "failed" as const, error: "Ce tarif n’est pas en euros. La réservation RateHawk se fait en euros." };
  }
  if (input.dossier) {
    const { data: prior } = await db
      .from("crm_ratehawk_bookings")
      .select("partner_order_id, status")
      .eq("environment", config.environment)
      .eq("book_hash", quote.book_hash)
      .eq("dossier_ref", input.dossier)
      .in("status", ["price_review", "in_progress", "success"])
      .limit(1);
    const again = (prior as { partner_order_id: string; status: string }[] | null)?.[0];
    if (again) {
      return {
        ok: true as const,
        status: again.status === "success" ? ("success" as const) : again.status === "price_review" ? ("price_increase" as const) : ("in_progress" as const),
        partner_order_id: again.partner_order_id,
        idempotent: true as const,
      };
    }
  }
  if (quote.price_increased && !input.priceAccepted) {
    return { ok: false as const, status: "failed" as const, error: "Le prix a augmenté. Confirmez-le avant de réserver." };
  }
  const mode = input.paiement === "now" ? "now" : "deposit";
  if (mode === "now" && config.environment !== "production") {
    return { ok: false as const, status: "failed" as const, error: "Le paiement par carte RateHawk ne fonctionne pas dans le bac à sable." };
  }
  if (mode === "now") {
    const ready = prepareCard(input.carte, input.rooms[0]?.guests?.[0]);
    if (!ready.ok) return { ok: false as const, status: "failed" as const, error: ready.error };
  }
  if (mode !== "now" && quote.payment_type !== "deposit") {
    return { ok: false as const, status: "failed" as const, error: "Le paiement à l’hôtel n’est pas ouvert sur ce contrat. Le type deposit est celui de l’agence." };
  }

  if (input.partnerOrderId && input.acceptFormPrice) {
    const { data } = await db.from("crm_ratehawk_bookings").select("id, partner_order_id, form_payment, status, environment").eq("partner_order_id", input.partnerOrderId).maybeSingle();
    const existing = data as { id: string; partner_order_id: string; form_payment: FormPayment | null; status: string; environment: string } | null;
    if (!existing || existing.environment !== config.environment || existing.status !== "price_review" || !existing.form_payment) {
      return { ok: false as const, status: "failed" as const, error: "Aucune hausse de prix en attente pour cette réservation." };
    }
    return finishSaved(db, config, input, quote, existing, existing.form_payment, runtime);
  }

  const post = runtime.post ?? etgPost;
  let partnerOrderId = newPartnerOrderId(scenarioOrNull(input.scenario));
  const deadline = new Date(Date.now() + config.bookingCutoffSeconds * 1000).toISOString();

  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const call = await post(
      "/api/b2b/v3/hotel/order/booking/form/",
      { partner_order_id: partnerOrderId, book_hash: quote.book_hash, language: config.language, user_ip: userIp },
      20_000,
      partnerOrderId,
      config
    );
    const decision = decideBookingForm(httpOf(call), attempt);
    if (decision.action === "retry_new_partner_order_id") {
      partnerOrderId = newPartnerOrderId(null, partnerOrderId);
      continue;
    }
    if (decision.action !== "proceed") {
      return { ok: false as const, status: "failed" as const, error: decision.reason, frontend: decision.frontend };
    }
    const payment = paymentFromForm(call.data, mode);
    if (!payment) {
      return {
        ok: false as const,
        status: "failed" as const,
        error:
          mode === "now"
            ? "Ce tarif ne se paie pas par carte."
            : "Ce tarif ne se paie pas sur le dépôt. Le paiement à l’hôtel n’est pas ouvert sur ce contrat.",
      };
    }
    if (mode === "deposit" && payment.type !== "deposit") {
      return { ok: false as const, status: "failed" as const, error: "Le paiement à l’hôtel n’est pas ouvert sur ce contrat." };
    }
    if (mode === "now" && (payment.currency_code || "").toUpperCase() !== "EUR") {
      return { ok: false as const, status: "failed" as const, error: "Ce tarif n’est pas en euros. La réservation RateHawk se fait en euros." };
    }
    const quoted = moneyNumber(quote.amount) ?? 0;
    const formAmount = moneyNumber(payment.amount) ?? quoted;
    const { data, error } = await db
      .from("crm_ratehawk_bookings")
      .insert(bookingRow(config, input, quote, partnerOrderId, deadline, formPriceNeedsAcceptance(quoted, formAmount, input.acceptFormPrice) ? "price_review" : "in_progress", payment))
      .select("id, partner_order_id")
      .single();
    if (error || !data) return { ok: false as const, status: "failed" as const, error: error?.message || "Enregistrement impossible." };
    const saved = data as { id: string; partner_order_id: string };
    if (formPriceNeedsAcceptance(quoted, formAmount, input.acceptFormPrice)) {
      return {
        ok: false as const,
        status: "price_increase" as const,
        partner_order_id: saved.partner_order_id,
        amount: payment.amount,
        currency_code: payment.currency_code,
        error: "Le formulaire Ratehawk indique un prix plus élevé. Confirmez-le pour lancer la réservation.",
      };
    }
    return finishSaved(db, config, input, quote, saved, payment, runtime);
  }
  return { ok: false as const, status: "failed" as const, error: "restart_search", frontend: "failed" as const };
}

type BookingRow = {
  id: string;
  partner_order_id: string;
  status: "in_progress" | "price_review" | "success" | "failed" | "cancelled";
  status_reason: string | null;
  deadline_at: string | null;
  last_polled_at: string | null;
  confirmed_at: string | null;
  order_info: unknown;
  order_info_at: string | null;
  crm_booking_id: string | null;
  dossier_ref: string | null;
  hid: number | null;
  hotel_name: string | null;
  checkin: string | null;
  checkout: string | null;
  sell_amount: number | null;
  currency: string | null;
  net_amount: number | null;
  environment: string;
  form_payment?: {
    commission_cents?: number | null;
    commission_percent?: number | null;
    room_name?: string | null;
    three_ds_at?: string | null;
    itemId?: string | null;
  } | null;
};

export async function pollBooking(
  partnerOrderId: string,
  supabase = ratehawkDb(),
  config = requireConfig(),
  options: { linkCrm?: boolean; force?: boolean; post?: typeof etgPost } = {}
) {
  const { data, error } = await supabase.from("crm_ratehawk_bookings").select("*").eq("partner_order_id", partnerOrderId).maybeSingle();
  if (error) return { ok: false as const, error: error.message };
  const row = data as BookingRow | null;
  if (!row) return { ok: false as const, error: "Réservation introuvable." };
  if (row.environment !== config.environment) return { ok: false as const, error: "Cette réservation appartient à un autre environnement Ratehawk." };
  if (row.status === "price_review") {
    return { ok: true as const, status: "price_increase" as const, partner_order_id: row.partner_order_id, frontend: "in_progress" as const };
  }
  if (row.status !== "in_progress") {
    return { ok: true as const, status: row.status, reason: row.status_reason, partner_order_id: row.partner_order_id };
  }

  const now = Date.now();
  const deadline = row.deadline_at ? new Date(row.deadline_at).getTime() : now;
  const last = row.last_polled_at ? new Date(row.last_polled_at).getTime() : null;
  const plan = pollPlan(now, last, deadline);
  if (plan === "wait" && !options.force) return { ok: true as const, status: "in_progress" as const, partner_order_id: row.partner_order_id, frontend: "in_progress" as const };
  if (plan === "fail_cutoff" && !options.force) {
    await supabase.from("crm_ratehawk_bookings").update({ status: "failed", status_reason: "booking_cutoff" }).eq("id", row.id);
    return { ok: true as const, status: "failed" as const, reason: "booking_cutoff", partner_order_id: row.partner_order_id, frontend: "failed" as const };
  }
  const post = options.post ?? etgPost;
  const call = await post("/api/b2b/v3/hotel/order/booking/finish/status/", { partner_order_id: partnerOrderId }, 30_000, partnerOrderId, config);
  let decision = decideBookingStatus(httpOf(call));
  const challenge = readThreeDs(call.data);
  if (challenge && decision.action !== "fail" && decision.action !== "success") {
    const current = row.form_payment && typeof row.form_payment === "object" ? row.form_payment : {};
    const stamp = new Date().toISOString();
    const patch: Record<string, unknown> = { last_polled_at: stamp, status_reason: "3ds" };
    if (!current.three_ds_at) {
      patch.deadline_at = new Date(Date.now() + config.bookingCutoffSeconds * 1000).toISOString();
      patch.form_payment = { ...current, three_ds_at: stamp };
    }
    await supabase.from("crm_ratehawk_bookings").update(patch).eq("id", row.id);
    return {
      ok: true as const,
      status: "3ds" as const,
      three_ds: challenge,
      reason: null,
      partner_order_id: row.partner_order_id,
      frontend: "in_progress" as const,
      percent: typeof (call.data as { percent?: unknown } | null)?.percent === "number" ? (call.data as { percent: number }).percent : null,
    };
  }
  if (decision.action === "challenge") decision = { action: "fail", frontend: "failed", reason: "3ds" };
  if (Date.now() >= deadline && decision.action === "pending") {
    decision = { action: "fail", frontend: "failed", reason: "booking_cutoff" };
  }
  const patch: Record<string, unknown> = { last_polled_at: new Date().toISOString() };
  if (decision.action === "success") {
    patch.status = "success";
    patch.status_reason = null;
    patch.confirmed_at = new Date().toISOString();
  } else if (decision.action === "fail") {
    patch.status = "failed";
    patch.status_reason = decision.reason;
  }
  await supabase.from("crm_ratehawk_bookings").update(patch).eq("id", row.id);
  if (decision.action === "success" && options.linkCrm !== false) await linkDossier(supabase, { ...row, status: "success" });
  return {
    ok: true as const,
    status: decision.action === "pending" ? ("in_progress" as const) : decision.action === "success" ? ("success" as const) : ("failed" as const),
    reason: decision.action === "success" ? null : "reason" in decision ? decision.reason : null,
    partner_order_id: row.partner_order_id,
    frontend: decision.frontend,
    percent: typeof (call.data as { percent?: unknown } | null)?.percent === "number" ? (call.data as { percent: number }).percent : null,
  };
}

export async function fetchOrderInfoIfDue(partnerOrderId: string, supabase = ratehawkDb(), config = requireConfig()) {
  const { data } = await supabase.from("crm_ratehawk_bookings").select("*").eq("partner_order_id", partnerOrderId).maybeSingle();
  const row = data as BookingRow | null;
  if (!row || row.status !== "success" || row.order_info || !row.confirmed_at) return { skipped: true as const };
  const due = new Date(row.confirmed_at).getTime() + config.orderInfoDelaySeconds * 1000;
  if (Date.now() < due) return { skipped: true as const, wait_until: new Date(due).toISOString() };
  const call = await etgPost(
    "/api/b2b/v3/hotel/order/info/",
    {
      ordering: { ordering_type: "desc", ordering_by: "created_at" },
      pagination: { page_size: 1, page_number: 1 },
      search: { partner_order_ids: [partnerOrderId] },
      language: config.language,
    },
    30_000,
    partnerOrderId,
    config
  );
  await supabase.from("crm_ratehawk_bookings").update({ order_info: call.data, order_info_at: new Date().toISOString() }).eq("id", row.id);
  return { skipped: false as const, error: call.error };
}

export async function cancelBooking(
  partnerOrderId: string,
  supabase = ratehawkDb(),
  config = requireConfig(),
  options: { touchCrm?: boolean } = {}
) {
  const { data } = await supabase.from("crm_ratehawk_bookings").select("id, status, environment, crm_booking_item_id").eq("partner_order_id", partnerOrderId).maybeSingle();
  const row = data as { id: string; status: string; environment: string; crm_booking_item_id: string | null } | null;
  if (!row) return { ok: false as const, error: "Réservation introuvable." };
  if (row.environment !== config.environment) return { ok: false as const, error: "Cette réservation appartient à un autre environnement Ratehawk." };
  if (row.status !== "success") return { ok: false as const, error: "Seule une réservation confirmée s’annule." };
  let lastError = "timeout";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const call = await etgPost("/api/b2b/v3/hotel/order/cancel/", { partner_order_id: partnerOrderId }, 30_000, partnerOrderId, config);
    const decision = decideCancel(httpOf(call), attempt);
    if (decision === "ok") {
      await supabase.from("crm_ratehawk_bookings").update({ status: "cancelled", status_reason: null }).eq("id", row.id);
      if (row.crm_booking_item_id && options.touchCrm !== false) {
        await supabase.from("crm_booking_items").update({ lifecycle: "cancelled" }).eq("id", row.crm_booking_item_id);
      }
      return { ok: true as const, status: "cancelled" as const, partner_order_id: partnerOrderId };
    }
    lastError = call.error || `http_${call.httpStatus}`;
    if (decision === "fail") break;
  }
  return { ok: false as const, error: lastError, partner_order_id: partnerOrderId };
}

async function linkDossier(supabase: SupabaseClient, row: BookingRow) {
  if (!row.dossier_ref || row.crm_booking_id) return;
  const ref = row.dossier_ref.trim();
  const byId = /^[0-9a-f-]{36}$/i.test(ref);
  const found = await supabase.from("crm_bookings").select("id").eq(byId ? "id" : "reference", ref).maybeSingle();
  const bookingId = (found.data as { id?: string } | null)?.id;
  if (!bookingId) {
    await supabase.from("crm_ratehawk_bookings").update({ link_error: "Dossier introuvable." }).eq("id", row.id);
    return;
  }
  const inserted = await supabase
    .from("crm_booking_items")
    .insert({
      booking_id: bookingId,
      kind: "hotel",
      title: row.hotel_name || "Hôtel",
      supplier: "Ratehawk",
      confirmation_ref: row.partner_order_id,
      start_at: row.checkin,
      end_at: row.checkout,
      amount: null,
      visible_to_client: false,
      include_in_ledger: false,
      details: {
        source: "ratehawk",
        partner_order_id: row.partner_order_id,
        hid: row.hid,
        net_amount: row.net_amount,
        currency: row.currency,
        commission_cents: row.form_payment?.commission_cents ?? null,
        commission_percent: row.form_payment?.commission_percent ?? null,
        room_name: row.form_payment?.room_name ?? null,
        prix_vente: null,
        environment: row.environment,
      },
    })
    .select("id")
    .single();
  if (inserted.error) {
    await supabase.from("crm_ratehawk_bookings").update({ crm_booking_id: bookingId, link_error: inserted.error.message }).eq("id", row.id);
    return;
  }
  try {
    const { scheduleHotelWebEnrichment } = await import("@/lib/crm/hotel-web-schedule");
    scheduleHotelWebEnrichment(String((inserted.data as { id: string }).id));
  } catch (scheduleError) {
    console.warn("[hotel-web]", scheduleError instanceof Error ? scheduleError.message : "planification");
  }
  await supabase
    .from("crm_ratehawk_bookings")
    .update({ crm_booking_id: bookingId, crm_booking_item_id: (inserted.data as { id: string }).id, link_error: null })
    .eq("id", row.id);
  await supabase.from("crm_audit_events").insert(
    toAuditRow({
      actorKind: "auto",
      action: "ratehawk_reserver",
      bookingId,
      summary: `Réservation RateHawk : ${row.hotel_name || "Hôtel"}. Commande ${row.partner_order_id}. Prix de vente à saisir.`,
      detail: {
        partner_order_id: row.partner_order_id,
        hid: row.hid,
        net_amount: row.net_amount,
        currency: row.currency,
        environment: row.environment,
      },
    })
  );
}

export type { SandboxOrderSuffix };
