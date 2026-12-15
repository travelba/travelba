/**
 * Détection, envoi et suivi d’une demande de remboursement hôtel.
 * Même garde d’envoi que la demande de lien : HOTEL_AUTO_PAY_LIVE, sinon HOTEL_DIRECT_TEST_TO.
 * Aucun crédit, aucun lettrage, aucun rapprochement au grand livre client.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Db } from "@/lib/supabase/db";
import { recordAgencyJournal } from "./agency-log";
import { hotelDisplayName } from "./carnet";
import { hotelPayRequestTarget } from "./hotel-auto";
import { bookedViaLittleEmperors, hotelLanguage, parisIsoDate } from "./hotel-arrival";
import { hotelContact } from "./hotel-contact";
import { hotelDeskRecipients, hotelLetterParty } from "./hotel-desk";
import { sendHotelFollowUp, sendHotelRequest } from "./hotel-desk-run";
import {
  assessHotelRefund,
  chooseRefundMail,
  nextRefundFollowUpOn,
  planRefundDispatch,
  readRefundReplyParts,
  refundCopyAddresses,
  refundHoldsCard,
  refundJournalSummary,
  refundLetterFromChoice,
  refundRequestLetter,
  refundStatusLabel,
  safeCardLast4,
  safeTransactionRef,
  REFUND_ALERT,
  matchPliantRefundCredit,
  type HotelCancelTerms,
  type HotelPaymentFact,
  type HotelRefundDecision,
  type HotelRefundStatus,
  type PliantRefundCredit,
} from "./hotel-refund";
import { McpWriteError } from "./mcp-write";
import { lockPliantCard } from "./pliant";
import type { CrmBookingItem } from "./types";

const OPEN = ["a_demander", "demande", "relance", "partiel"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RefundRow = {
  id: string;
  booking_id: string;
  booking_item_id: string;
  request_id: string | null;
  status: HotelRefundStatus;
  paid_cents: number | null;
  paid_currency: string | null;
  paid_at: string | null;
  card_last4: string | null;
  pliant_card_id: string | null;
  transaction_ref: string | null;
  expected_cents: number | null;
  fee_cents: number | null;
  currency: string | null;
  cancellation_ref: string | null;
  cancelled_at: string | null;
  internal_note: string | null;
  follow_up_count: number | null;
  last_follow_up_at: string | null;
  next_follow_up_on: string | null;
  refunded_cents: number | null;
  pliant_credit_id: string | null;
  alert_open: boolean | null;
};

function schemaMissing(error: { code?: string | null; message?: string | null } | null) {
  if (!error) return false;
  const code = error.code || "";
  const message = (error.message || "").toLowerCase();
  if (code === "42P01" || code === "PGRST205" || code === "PGRST204") return true;
  return message.includes("crm_hotel_refunds") || message.includes("auto_hotel_refund_enabled");
}

export async function readHotelRefundEnabled(admin: SupabaseClient) {
  const { data, error } = await admin.from("crm_hotel_auto_settings").select("auto_hotel_refund_enabled").eq("id", 1).maybeSingle();
  if (error) return schemaMissing(error) ? null : false;
  return (data as { auto_hotel_refund_enabled?: boolean } | null)?.auto_hotel_refund_enabled === true;
}

export async function saveHotelRefundEnabled(admin: SupabaseClient, enabled: boolean) {
  const { error } = await admin.from("crm_hotel_auto_settings").update({ auto_hotel_refund_enabled: enabled }).eq("id", 1);
  if (error && schemaMissing(error)) return { ok: false as const, migration: true };
  if (error) return { ok: false as const, migration: false };
  return { ok: true as const, migration: false };
}

export async function cardHeldForHotelRefund(admin: Db, itemId: string, pliantCardId?: string | null) {
  const own = await admin.from("crm_hotel_refunds").select("status").eq("booking_item_id", itemId).in("status", [...OPEN]).limit(1);
  if (!own.error && (own.data || []).length) return true;
  if (own.error && schemaMissing(own.error)) return false;
  if (!pliantCardId) return false;
  const shared = await admin.from("crm_hotel_refunds").select("status").eq("pliant_card_id", pliantCardId).in("status", [...OPEN]).limit(1);
  if (shared.error) return false;
  return ((shared.data || []) as { status: HotelRefundStatus }[]).some((row) => refundHoldsCard(row.status));
}

export async function listHotelRefunds(admin: SupabaseClient, bookingId: string) {
  const { data, error } = await admin
    .from("crm_hotel_refunds")
    .select("booking_item_id, status, internal_note, expected_cents, currency, card_last4")
    .eq("booking_id", bookingId);
  if (error) return [];
  return ((data || []) as Pick<RefundRow, "booking_item_id" | "status" | "internal_note" | "expected_cents" | "currency" | "card_last4">[]).map(
    (row) => ({
      carte_id: row.booking_item_id,
      statut: row.status,
      libelle: refundStatusLabel(row.status),
      note: row.internal_note,
      montant_attendu: row.expected_cents,
      devise: row.currency,
      carte_terminant: safeCardLast4(row.card_last4),
    })
  );
}

function detailString(details: Record<string, unknown> | null | undefined, key: string) {
  const value = details?.[key];
  return typeof value === "string" ? value.trim() : "";
}

function policyOf(item: CrmBookingItem, lePolicies: string[]) {
  const own = detailString(item.details, "cancellation_policy");
  return [own, ...lePolicies].filter(Boolean).join(" ");
}

export async function scanHotelRefunds(admin: SupabaseClient, input: { bookingId?: string; now?: Date } = {}) {
  const enabled = await readHotelRefundEnabled(admin);
  if (enabled == null) return { migration: true, vus: 0, envoyes: 0, relances: 0 };
  const ids = await refundBookingIds(admin, input.bookingId);
  const now = input.now || new Date();
  let envoyes = 0;
  let relances = 0;
  for (const bookingId of ids) {
    const result = await processBooking(admin, bookingId, enabled, now).catch(() => ({ envoyes: 0, relances: 0 }));
    envoyes += result.envoyes;
    relances += result.relances;
  }
  return { migration: false, vus: ids.length, envoyes, relances };
}

async function refundBookingIds(admin: SupabaseClient, bookingId?: string) {
  if (bookingId) return [bookingId];
  const since = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
  const [items, stays, open] = await Promise.all([
    admin.from("crm_booking_items").select("booking_id").eq("kind", "hotel").eq("lifecycle", "cancelled").gte("updated_at", since).limit(40),
    admin.from("crm_bookings").select("id").eq("status", "cancelled").gte("updated_at", since).limit(20),
    admin.from("crm_hotel_refunds").select("booking_id").in("status", OPEN).limit(40),
  ]);
  if (schemaMissing(open.error)) return [];
  const ids = new Set<string>();
  for (const row of (items.data || []) as { booking_id?: string }[]) if (row.booking_id) ids.add(row.booking_id);
  for (const row of (stays.data || []) as { id?: string }[]) if (row.id) ids.add(row.id);
  for (const row of (open.data || []) as { booking_id?: string }[]) if (row.booking_id) ids.add(row.booking_id);
  return [...ids];
}

async function processBooking(admin: SupabaseClient, bookingId: string, enabled: boolean, now: Date) {
  const { data: booking } = await admin
    .from("crm_bookings")
    .select("id, reference, currency, status, customer_id, updated_at")
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) return { envoyes: 0, relances: 0 };
  const stay = booking as {
    id: string;
    reference: string | null;
    currency: string | null;
    status: string;
    customer_id: string | null;
    updated_at: string | null;
  };
  const [{ data: items }, { data: travelers }, { data: arrivals }, { data: jobs }, { data: le }, { data: refunds }, customer] =
    await Promise.all([
      admin.from("crm_booking_items").select("*").eq("booking_id", bookingId),
      admin.from("crm_booking_travelers").select("first_name, last_name, is_account_holder, companion_id").eq("booking_id", bookingId),
      admin.from("crm_hotel_arrivals").select("*").eq("booking_id", bookingId),
      admin.from("crm_hotel_charge_jobs").select("booking_item_id, status, amount_cents, currency, paid_at, card_last4, pliant_card_id").eq("booking_id", bookingId),
      admin
        .from("crm_le_bookings")
        .select("confirmation_number, state, is_cancellable, cancellation_deadline, cancellation_policies")
        .eq("crm_booking_id", bookingId),
      admin.from("crm_hotel_refunds").select("*").eq("booking_id", bookingId),
      stay.customer_id
        ? admin.from("crm_customers").select("first_name, last_name").eq("id", stay.customer_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
  if (!items) return { envoyes: 0, relances: 0 };
  const hotels = (items as CrmBookingItem[]).filter((item) => item.kind === "hotel");
  const holder = customer.data as { first_name: string | null; last_name: string | null } | null;
  let envoyes = 0;
  let relances = 0;
  for (const item of hotels) {
    const cancelled = item.lifecycle === "cancelled" || stay.status === "cancelled";
    const existing = ((refunds || []) as RefundRow[]).find((row) => row.booking_item_id === item.id) || null;
    if (!cancelled && !existing) continue;
    if (existing && (existing.status === "rembourse" || existing.status === "refuse")) continue;
    const outcome = await settleItem(admin, {
      stay,
      item,
      items: items as CrmBookingItem[],
      travelers: (travelers || []) as { first_name: string | null; last_name: string | null; is_account_holder: boolean | null }[],
      holder,
      arrivals: (arrivals || []) as ArrivalRow[],
      jobs: (jobs || []) as JobRow[],
      le: (le || []) as LeRow[],
      existing,
      enabled,
      now,
    });
    if (outcome === "send") envoyes += 1;
    if (outcome === "follow") relances += 1;
  }
  await readOpenReplies(admin, bookingId).catch(() => undefined);
  await attachBookingCredits(admin, bookingId).catch(() => undefined);
  return { envoyes, relances };
}

type ArrivalRow = {
  booking_item_id: string | null;
  status: string | null;
  paid_at: string | null;
  amount_cents: number | null;
  currency: string | null;
  card_last4: string | null;
  pliant_card_id: string | null;
};

type JobRow = {
  booking_item_id: string | null;
  status: string | null;
  amount_cents: number | null;
  currency: string | null;
  paid_at: string | null;
  card_last4: string | null;
  pliant_card_id: string | null;
};

type LeRow = {
  confirmation_number: string | null;
  state: string | null;
  is_cancellable: boolean | null;
  cancellation_deadline: string | null;
  cancellation_policies: string[] | null;
};

async function settleItem(
  admin: SupabaseClient,
  input: {
    stay: { id: string; reference: string | null; currency: string | null; status: string; updated_at: string | null };
    item: CrmBookingItem;
    items: CrmBookingItem[];
    travelers: { first_name: string | null; last_name: string | null; is_account_holder: boolean | null }[];
    holder: { first_name: string | null; last_name: string | null } | null;
    arrivals: ArrivalRow[];
    jobs: JobRow[];
    le: LeRow[];
    existing: RefundRow | null;
    enabled: boolean;
    now: Date;
  }
) {
  const arrival = input.arrivals.find((row) => row.booking_item_id === input.item.id) || null;
  const job = input.jobs.find((row) => row.booking_item_id === input.item.id && row.status === "paid") || null;
  const cardId = job?.pliant_card_id || arrival?.pliant_card_id || null;
  const payments = await paymentFacts(admin, input.item, arrival, job, cardId);
  const leHit = input.le.find((row) => shares(input.item.confirmation_ref, row.confirmation_number));
  const terms = cancelTerms(input.item, input.stay, leHit || null);
  const decision = assessHotelRefund({ payments, terms, currency: input.stay.currency });
  const today = parisIsoDate(input.now);
  const { data: letterRow } = await admin
    .from("crm_hotel_requests")
    .select("id, sent_at")
    .eq("booking_item_id", input.item.id)
    .eq("kind", "refund")
    .maybeSingle();
  const sentAlready = Boolean((letterRow as { sent_at?: string | null } | null)?.sent_at);
  const knownStatus: HotelRefundStatus | null =
    sentAlready && (!input.existing || input.existing.status === "a_demander" || input.existing.status === "note")
      ? "demande"
      : input.existing?.status || null;
  const contact = hotelContact(input.item);
  const hotelEmail = hotelDeskRecipients(contact, "refund")[0] || contact.email || null;
  const live = process.env.HOTEL_AUTO_PAY_LIVE === "1";
  const testInbox = process.env.HOTEL_DIRECT_TEST_TO || null;
  const plan = planRefundDispatch({
    enabled: input.enabled,
    decision,
    status: knownStatus,
    today,
    nextOn: input.existing?.next_follow_up_on || null,
    live,
    testInbox,
    hotelEmail,
  });
  const party = hotelLetterParty({
    item: input.item,
    travelers: input.travelers,
    holder: input.holder ? { first_name: input.holder.first_name || "", last_name: input.holder.last_name || "" } : null,
  });
  const guest = party.fromCard ? party.guest : "";
  const viaLe = bookedViaLittleEmperors(input.item, input.le.map((row) => row.confirmation_number));
  const letter =
    decision.action === "request"
      ? refundRequestLetter({
          lang: hotelLanguage(contact.country),
          guest,
          hotel: hotelDisplayName(input.item) || input.item.title,
          confirmation: input.item.confirmation_ref || input.stay.reference || "—",
          checkIn: (input.item.start_at || "").slice(0, 10),
          checkOut: (input.item.end_at || "").slice(0, 10),
          cancelledAt: terms.cancelledAt,
          cancellationRef: terms.cancellationRef,
          paidCents: decision.paid.cents,
          paidAt: decision.paid.paidAt,
          currency: decision.currency,
          cardLast4: decision.paid.cardLast4,
          transactionRef: decision.paid.transactionRef,
          expectedCents: decision.expectedCents,
          feeCents: decision.feeCents,
          littleEmperors: viaLe,
        })
      : null;
  const target = hotelPayRequestTarget({ live, hotelEmail, testInbox });
  const to = target.to ? [target.to] : [];
  const copie = viaLe && live && !target.redirected ? refundCopyAddresses(true) : [];
  let requestId = input.existing?.request_id || null;
  if (letter && (plan.action === "send" || plan.action === "wait" || plan.action === "follow")) {
    requestId = await rememberLetter(admin, input.stay.id, input.item.id, letter, hotelDeskRecipients(contact, "refund"), requestId);
  }
  if (plan.action === "send" && letter && requestId && to.length) {
    await freezeCard(admin, cardId);
    await sendHotelRequest(admin, {
      bookingId: input.stay.id,
      itemId: input.item.id,
      kind: "refund",
      subject: letter.subject,
      body: letter.text,
      recipients: to,
      cc: copie,
      cardChoice: null,
      origin: process.env.NEXT_PUBLIC_SITE_URL || "https://travelba.fr",
    });
    const next = nextRefundFollowUpOn({
      sentOn: today,
      followUpCount: 0,
      lastFollowUpOn: null,
      holidays: new Set(),
    });
    await writeRefund(admin, input, decision, {
      status: "demande",
      requestId,
      followUpCount: 0,
      nextOn: next,
      lastAt: null,
      cardId,
    });
    await journal(input.stay.id, hotelDisplayName(input.item), decision.action === "request" ? decision.paid.cardLast4 : null);
    return "send" as const;
  }
  if (plan.action === "follow" && letter && requestId && to.length) {
    await sendHotelFollowUp(admin, {
      bookingId: input.stay.id,
      itemId: input.item.id,
      requestId,
      subject: letter.subject,
      body: refundRequestLetter({ ...letterInput(input, decision, terms, guest, viaLe, contact.country), relance: true }).text,
      recipients: to,
      cc: copie,
      poursuivreApresReponse: true,
    });
    const count = (input.existing?.follow_up_count || 0) + 1;
    const next = nextRefundFollowUpOn({
      sentOn: (input.existing?.cancelled_at || input.now.toISOString()).slice(0, 10),
      followUpCount: count,
      lastFollowUpOn: today,
      holidays: new Set(),
    });
    await writeRefund(admin, input, decision, {
      status: "relance",
      requestId,
      followUpCount: count,
      nextOn: next,
      lastAt: input.now.toISOString(),
      cardId,
    });
    await journal(input.stay.id, hotelDisplayName(input.item), decision.action === "request" ? decision.paid.cardLast4 : null);
    return "follow" as const;
  }
  const status: HotelRefundStatus =
    decision.action === "note" && !sentAlready
      ? "note"
      : knownStatus && knownStatus !== "note"
        ? knownStatus
        : input.existing?.status && input.existing.status !== "note"
          ? input.existing.status
          : "a_demander";
  const nextOn =
    (status === "demande" || status === "relance") && !input.existing?.next_follow_up_on
      ? nextRefundFollowUpOn({
          sentOn: today,
          followUpCount: input.existing?.follow_up_count || 0,
          lastFollowUpOn: null,
          holidays: new Set(),
        })
      : input.existing?.next_follow_up_on || null;
  await writeRefund(admin, input, decision, {
    status,
    requestId: requestId || (letterRow as { id?: string } | null)?.id || null,
    followUpCount: input.existing?.follow_up_count || 0,
    nextOn,
    lastAt: input.existing?.last_follow_up_at || null,
    cardId,
  });
  if (decision.action === "request" && status === "a_demander") await freezeCard(admin, cardId);
  return "wait" as const;
}

function letterInput(
  input: {
    stay: { reference: string | null };
    item: CrmBookingItem;
    now: Date;
  },
  decision: HotelRefundDecision,
  terms: HotelCancelTerms,
  guest: string,
  viaLe: boolean,
  country: string
) {
  if (decision.action !== "request") {
    return {
      lang: "en" as const,
      guest,
      hotel: "",
      confirmation: "",
      checkIn: "",
      checkOut: "",
      cancelledAt: terms.cancelledAt,
      cancellationRef: terms.cancellationRef,
      paidCents: 0,
      paidAt: null,
      currency: "EUR",
      cardLast4: null,
      transactionRef: null,
      expectedCents: 0,
      feeCents: 0,
      littleEmperors: viaLe,
    };
  }
  return {
    lang: hotelLanguage(country),
    guest,
    hotel: hotelDisplayName(input.item) || input.item.title,
    confirmation: input.item.confirmation_ref || input.stay.reference || "—",
    checkIn: (input.item.start_at || "").slice(0, 10),
    checkOut: (input.item.end_at || "").slice(0, 10),
    cancelledAt: terms.cancelledAt,
    cancellationRef: terms.cancellationRef,
    paidCents: decision.paid.cents,
    paidAt: decision.paid.paidAt,
    currency: decision.currency,
    cardLast4: decision.paid.cardLast4,
    transactionRef: decision.paid.transactionRef,
    expectedCents: decision.expectedCents,
    feeCents: decision.feeCents,
    littleEmperors: viaLe,
  };
}

function shares(left: string | null | undefined, right: string | null | undefined) {
  const a = (left || "").toLowerCase();
  const b = (right || "").toLowerCase();
  if (!a || !b) return false;
  return a.includes(b) || b.includes(a);
}

function cancelTerms(
  item: CrmBookingItem,
  stay: { status: string; updated_at: string | null },
  le: LeRow | null
): HotelCancelTerms {
  const details = (item.details || {}) as Record<string, unknown>;
  const policies = Array.isArray(le?.cancellation_policies) ? le.cancellation_policies.filter((row) => typeof row === "string") : [];
  const supplier = le?.state === "cancelled" || le?.state === "canceled" || detailString(details, "document_status") === "cancelled";
  return {
    cancelledAt: item.updated_at || stay.updated_at || new Date().toISOString(),
    deadline: detailString(details, "cancellation_deadline") || le?.cancellation_deadline || null,
    policy: policyOf(item, policies),
    isCancellable: typeof details.is_cancellable === "boolean" ? details.is_cancellable : le?.is_cancellable ?? null,
    supplierConfirmed: supplier,
    feeCents: typeof details.cancellation_fee_cents === "number" ? details.cancellation_fee_cents : null,
    feeCurrency: detailString(details, "cancellation_fee_currency") || null,
    cancellationRef: detailString(details, "cancellation_ref") || detailString(details, "cancellation_number") || null,
  };
}

async function paymentFacts(
  admin: SupabaseClient,
  item: CrmBookingItem,
  arrival: ArrivalRow | null,
  job: JobRow | null,
  cardId: string | null
) {
  const facts: HotelPaymentFact[] = [];
  if (job && (job.amount_cents || 0) > 0) {
    facts.push({
      source: "pliant_link",
      cents: job.amount_cents || 0,
      currency: job.currency || "EUR",
      paidAt: job.paid_at,
      cardLast4: job.card_last4,
      pliantCardId: job.pliant_card_id,
      transactionRef: null,
      merchant: hotelDisplayName(item),
    });
  }
  if (arrival && (arrival.status === "paid" || arrival.paid_at) && (arrival.amount_cents || 0) > 0) {
    facts.push({
      source: job ? "stay_paid" : "manual",
      cents: arrival.amount_cents || 0,
      currency: arrival.currency || "EUR",
      paidAt: arrival.paid_at,
      cardLast4: arrival.card_last4,
      pliantCardId: arrival.pliant_card_id,
      transactionRef: null,
      merchant: hotelDisplayName(item),
    });
  }
  if (!cardId) return facts;
  const { data } = await admin
    .from("crm_pliant_transactions")
    .select("pliant_transaction_id, type, status, billing_cents, billing_currency, merchant, booked_at, card_last4")
    .eq("card_id", cardId)
    .limit(20);
  const spends = ((data || []) as {
    pliant_transaction_id: string;
    type: string | null;
    status: string | null;
    billing_cents: number | null;
    billing_currency: string | null;
    merchant: string | null;
    booked_at: string | null;
    card_last4: string | null;
  }[])
    .filter((row) => (row.type || "").toUpperCase() === "PURCHASE" && /BOOKED|CONFIRMED/.test((row.status || "").toUpperCase()))
    .sort((a, b) => Math.abs(b.billing_cents || 0) - Math.abs(a.billing_cents || 0));
  const spend = spends[0];
  if (spend && Math.abs(spend.billing_cents || 0) > 0) {
    facts.push({
      source: "pliant_spend",
      cents: Math.abs(spend.billing_cents || 0),
      currency: spend.billing_currency || "EUR",
      paidAt: spend.booked_at,
      cardLast4: spend.card_last4,
      pliantCardId: cardId,
      transactionRef: safeTransactionRef(spend.pliant_transaction_id),
      merchant: spend.merchant,
    });
  }
  return facts;
}

async function rememberLetter(
  admin: SupabaseClient,
  bookingId: string,
  itemId: string,
  letter: { subject: string; text: string },
  recipients: string[],
  requestId: string | null
) {
  if (requestId) {
    await admin
      .from("crm_hotel_requests")
      .update({ subject: letter.subject, body: letter.text, edited: true, due_on: null })
      .eq("id", requestId);
    return requestId;
  }
  const { data, error } = await admin
    .from("crm_hotel_requests")
    .insert({
      booking_id: bookingId,
      booking_item_id: itemId,
      kind: "refund",
      status: "waiting",
      recipients,
      subject: letter.subject,
      body: letter.text,
      edited: true,
      due_on: null,
    })
    .select("id")
    .maybeSingle();
  if (error?.code === "23505") {
    const { data: found } = await admin
      .from("crm_hotel_requests")
      .select("id")
      .eq("booking_item_id", itemId)
      .eq("kind", "refund")
      .maybeSingle();
    return (found as { id?: string } | null)?.id || null;
  }
  if (error) return null;
  return (data as { id?: string } | null)?.id || null;
}

async function writeRefund(
  admin: SupabaseClient,
  input: {
    stay: { id: string };
    item: CrmBookingItem;
    existing: RefundRow | null;
    now: Date;
  },
  decision: HotelRefundDecision,
  patch: {
    status: HotelRefundStatus;
    requestId: string | null;
    followUpCount: number;
    nextOn: string | null;
    lastAt: string | null;
    cardId: string | null;
  }
) {
  const paid = decision.action === "request" ? decision.paid : null;
  const row = {
    booking_id: input.stay.id,
    booking_item_id: input.item.id,
    request_id: patch.requestId,
    status: patch.status,
    paid_cents: paid?.cents ?? input.existing?.paid_cents ?? null,
    paid_currency: paid?.currency ?? input.existing?.paid_currency ?? null,
    paid_at: paid?.paidAt ?? input.existing?.paid_at ?? null,
    card_last4: safeCardLast4(paid?.cardLast4 || input.existing?.card_last4),
    pliant_card_id: paid?.pliantCardId || patch.cardId || input.existing?.pliant_card_id || null,
    transaction_ref: safeTransactionRef(paid?.transactionRef || input.existing?.transaction_ref),
    expected_cents: decision.action === "request" ? decision.expectedCents : input.existing?.expected_cents ?? null,
    fee_cents: decision.action === "request" ? decision.feeCents : input.existing?.fee_cents ?? 0,
    currency: decision.action === "request" ? decision.currency : input.existing?.currency ?? null,
    cancellation_ref: null as string | null,
    cancelled_at: input.item.updated_at || input.now.toISOString(),
    refundability: decision.action === "request" ? decision.refundability : "none",
    internal_note: decision.action === "note" ? decision.note : input.existing?.internal_note || null,
    follow_up_count: patch.followUpCount,
    last_follow_up_at: patch.lastAt,
    next_follow_up_on: patch.nextOn,
  };
  if (input.existing) {
    if (input.existing.status === "rembourse" || input.existing.status === "refuse") return;
    await admin.from("crm_hotel_refunds").update(row).eq("id", input.existing.id);
    return;
  }
  const { error } = await admin.from("crm_hotel_refunds").insert(row);
  if (error && !schemaMissing(error)) console.error("[hotel-refund] écriture", "refusée");
}

async function freezeCard(admin: SupabaseClient, cardId: string | null) {
  if (!cardId) return;
  try {
    await lockPliantCard(cardId);
  } catch {
    console.error("[hotel-refund] carte", "gel");
  }
  await admin.from("crm_booking_cards").update({ status: "locked" }).eq("pliant_card_id", cardId).neq("status", "terminated");
  await admin.from("crm_pliant_cards").update({ status: "locked" }).eq("pliant_card_id", cardId).neq("status", "terminated");
}

async function journal(bookingId: string, hotel: string, last4: string | null) {
  const tail = safeCardLast4(last4);
  await recordAgencyJournal({
    staffId: null,
    action: "send",
    entityType: "dossier",
    entityId: bookingId,
    summary: refundJournalSummary(`Demande de remboursement hôtel · ${hotel}${tail ? ` · carte ${tail}` : ""}`),
    path: "/api/cron/hotel-refund",
  });
}

async function readOpenReplies(admin: SupabaseClient, bookingId: string) {
  const { data: rows } = await admin.from("crm_hotel_refunds").select("*").eq("booking_id", bookingId).in("status", OPEN);
  for (const row of (rows || []) as RefundRow[]) {
    const { data: turns } = await admin
      .from("crm_hotel_thread_messages")
      .select("body, direction")
      .eq("booking_item_id", row.booking_item_id)
      .eq("direction", "in")
      .limit(12);
    const read = readRefundReplyParts(((turns || []) as { body?: string | null }[]).map((turn) => turn.body || ""));
    if (!read) continue;
    if (read === "refuse") {
      await admin.from("crm_hotel_refunds").update({ status: "refuse", next_follow_up_on: null, internal_note: "L’hôtel refuse le remboursement." }).eq("id", row.id);
    } else if (read === "partiel" && row.status !== "partiel") {
      await admin.from("crm_hotel_refunds").update({ status: "partiel", internal_note: "L’hôtel annonce un remboursement partiel." }).eq("id", row.id);
    } else if (read === "rembourse") {
      await admin
        .from("crm_hotel_refunds")
        .update({ next_follow_up_on: null, internal_note: "L’hôtel confirme le remboursement. En attente du crédit." })
        .eq("id", row.id);
    }
  }
}

async function attachBookingCredits(admin: SupabaseClient, bookingId: string) {
  const { data } = await admin.from("crm_hotel_refunds").select("*").eq("booking_id", bookingId).in("status", ["demande", "relance", "partiel", "a_demander"]);
  const rows = (data || []) as RefundRow[];
  if (!rows.length) return;
  const { data: items } = await admin.from("crm_booking_items").select("id, title, details").in(
    "id",
    rows.map((row) => row.booking_item_id)
  );
  const names = new Map(
    ((items || []) as { id: string; title: string | null; details: { hotel_name?: string } | null }[]).map((item) => [
      item.id,
      (item.details && item.details.hotel_name) || item.title || "",
    ])
  );
  for (const row of rows) {
    if (!row.pliant_card_id) continue;
    const { data: txs } = await admin
      .from("crm_pliant_transactions")
      .select("pliant_transaction_id, card_id, type, status, billing_cents, billing_currency, merchant")
      .eq("card_id", row.pliant_card_id)
      .limit(20);
    for (const tx of (txs || []) as {
      pliant_transaction_id: string;
      card_id: string | null;
      type: string | null;
      status: string | null;
      billing_cents: number | null;
      billing_currency: string | null;
      merchant: string | null;
    }[]) {
      await applyCredit(admin, row, names.get(row.booking_item_id) || "", {
        id: tx.pliant_transaction_id,
        cardId: tx.card_id || "",
        type: tx.type || "",
        status: tx.status || "",
        billingCents: tx.billing_cents || 0,
        currency: tx.billing_currency || "",
        merchant: tx.merchant,
      });
    }
  }
}

async function applyCredit(admin: SupabaseClient, row: RefundRow, hotel: string, tx: PliantRefundCredit) {
  if (row.pliant_credit_id === tx.id) return;
  const match = matchPliantRefundCredit({
    cardId: row.pliant_card_id || "",
    hotel,
    currency: row.currency || row.paid_currency || "EUR",
    expectedCents: row.expected_cents || row.paid_cents || 0,
    alreadyRefundedCents: row.refunded_cents || 0,
    tx,
  });
  if (!match || match.ledger) return;
  const refunded = (row.refunded_cents || 0) + match.cents;
  await admin
    .from("crm_hotel_refunds")
    .update({
      status: match.status,
      refunded_cents: refunded,
      pliant_credit_id: match.proofId,
      next_follow_up_on: match.status === "rembourse" ? null : row.next_follow_up_on,
      alert_open: true,
    })
    .eq("id", row.id);
  if (!row.alert_open) {
    await admin.from("crm_agency_alerts").insert({
      kind: "refund",
      summary: REFUND_ALERT,
      staff_id: null,
      entity_type: "dossier",
      entity_id: row.booking_id,
    });
  }
  row.refunded_cents = refunded;
  row.pliant_credit_id = match.proofId;
  row.status = match.status;
  row.alert_open = true;
}

export async function noticePliantRefundCredits(admin: SupabaseClient, txs: PliantRefundCredit[]) {
  const credits = txs.filter((tx) => /REFUND|CHARGEBACK/i.test(tx.type));
  if (!credits.length) return 0;
  const cards = [...new Set(credits.map((tx) => tx.cardId).filter(Boolean))];
  if (!cards.length) return 0;
  const { data, error } = await admin.from("crm_hotel_refunds").select("*").in("pliant_card_id", cards).in("status", ["demande", "relance", "partiel", "a_demander"]);
  if (error) return 0;
  const rows = (data || []) as RefundRow[];
  if (!rows.length) return 0;
  const { data: items } = await admin.from("crm_booking_items").select("id, title, details").in(
    "id",
    rows.map((row) => row.booking_item_id)
  );
  const names = new Map(
    ((items || []) as { id: string; title: string | null; details: { hotel_name?: string } | null }[]).map((item) => [
      item.id,
      (item.details && item.details.hotel_name) || item.title || "",
    ])
  );
  let noted = 0;
  for (const row of rows) {
    for (const tx of credits) {
      if (tx.cardId !== row.pliant_card_id) continue;
      const before = row.status;
      await applyCredit(admin, row, names.get(row.booking_item_id) || "", tx);
      if (row.status !== before) noted += 1;
    }
  }
  return noted;
}

type RefundLetterSend = (letter: {
  bookingId: string;
  itemId: string;
  subject: string;
  body: string;
  recipients: string[];
  cc: string[];
}) => Promise<void>;

export async function runHotelRefundTool(
  admin: SupabaseClient,
  input: Record<string, unknown>,
  send: RefundLetterSend = async (letter) => {
    await sendHotelRequest(admin, {
      ...letter,
      kind: "refund",
      cardChoice: null,
      origin: process.env.NEXT_PUBLIC_SITE_URL || "https://travelba.fr",
      staffId: null,
    });
  }
) {
  const bookingId = await resolveBooking(admin, input);
  const itemId = typeof input.carte_id === "string" ? input.carte_id.trim() : "";
  const { data: items } = await admin.from("crm_booking_items").select("*").eq("booking_id", bookingId).eq("kind", "hotel");
  const hotels = (items || []) as CrmBookingItem[];
  const hotel = itemId ? hotels.filter((row) => row.id === itemId) : hotels;
  if (!hotel.length) throw new McpWriteError("Cet hôtel n’est pas sur le dossier.");
  if (hotel.length > 1) throw new McpWriteError("Plusieurs hôtels. Indiquez la carte.");
  const row = hotel[0];
  const { data } = await admin.from("crm_hotel_refunds").select("*").eq("booking_item_id", row.id).maybeSingle();
  const stored = data as RefundRow | null;
  const { data: booking } = await admin.from("crm_bookings").select("reference, currency, customer_id").eq("id", bookingId).maybeSingle();
  const stay = (booking && !Array.isArray(booking) ? booking : null) as {
    reference?: string | null;
    currency?: string | null;
    customer_id?: string | null;
  } | null;
  const { data: travelerData } = await admin
    .from("crm_booking_travelers")
    .select("first_name, last_name, is_account_holder")
    .eq("booking_id", bookingId);
  const travelers = (Array.isArray(travelerData) ? travelerData : []) as {
    first_name: string | null;
    last_name: string | null;
    is_account_holder: boolean | null;
  }[];
  let holder: { first_name: string; last_name: string } | null = null;
  if (stay?.customer_id) {
    const { data: customer } = await admin.from("crm_customers").select("first_name, last_name").eq("id", stay.customer_id).maybeSingle();
    const person = (customer && !Array.isArray(customer) ? customer : null) as { first_name?: string | null; last_name?: string | null } | null;
    if (person) holder = { first_name: person.first_name || "", last_name: person.last_name || "" };
  }
  const paidCents = stored?.paid_cents && stored.paid_cents > 0 ? stored.paid_cents : stored?.expected_cents || null;
  const choice = chooseRefundMail({
    mode: input.mode,
    amount: input.montant,
    currency: input.devise || stay?.currency,
    paidCents,
    cardLast4: stored?.card_last4,
    paidAt: stored?.paid_at,
    expectedCents: stored?.expected_cents,
    feeCents: stored?.fee_cents,
    transactionRef: stored?.transaction_ref,
    cancelledAt: stored?.cancelled_at,
    cancellationRef: stored?.cancellation_ref,
    paymentCurrency: stored?.paid_currency || stored?.currency,
  });
  const contact = hotelContact(row);
  const party = hotelLetterParty({ item: row, travelers, holder });
  const letter = refundLetterFromChoice(choice, {
    lang: hotelLanguage(contact.country),
    guest: party.guest,
    hotel: hotelDisplayName(row) || row.title,
    confirmation: row.confirmation_ref || stay?.reference || "—",
    checkIn: (row.start_at || "").slice(0, 10),
    checkOut: (row.end_at || "").slice(0, 10),
    littleEmperors: bookedViaLittleEmperors(row),
  });
  const preview = {
    apercu: true,
    envoye: false,
    ecrit: false,
    dossier_id: bookingId,
    carte_id: row.id,
    hotel: (row.details && typeof row.details.hotel_name === "string" && row.details.hotel_name) || row.title || "Hôtel",
    statut: stored?.status || null,
    libelle: stored ? refundStatusLabel(stored.status) : "Aucune demande",
    note: stored?.internal_note || null,
    montant_attendu: choice.channel === "carte" ? choice.expectedCents : choice.amountCents,
    devise: choice.currency,
    mode: choice.channel,
    objet: letter.subject,
    corps: letter.text,
    carte_terminant: choice.channel === "carte" ? safeCardLast4(stored?.card_last4) : null,
    relances: stored?.follow_up_count || 0,
  };
  const confirm = input.confirmer === true && input.apercu !== true;
  if (!confirm) return preview;
  if (stored?.status === "rembourse" || stored?.status === "refuse") {
    throw new McpWriteError(stored.status === "rembourse" ? "Le remboursement est déjà constaté." : "L’hôtel a refusé le remboursement.");
  }
  const recipients = hotelDeskRecipients(contact, "refund");
  if (!recipients.length) throw new McpWriteError("Cet hôtel n’a pas d’adresse. Ajoutez un destinataire.");
  await send({
    bookingId,
    itemId: row.id,
    subject: letter.subject,
    body: letter.text,
    recipients,
    cc: letter.copie,
  });
  return { ...preview, apercu: false, envoye: true, ecrit: true };
}

async function resolveBooking(admin: SupabaseClient, input: Record<string, unknown>) {
  const dossier = typeof input.dossier_id === "string" ? input.dossier_id.trim() : "";
  const reference = typeof input.reference === "string" ? input.reference.trim() : "";
  if (dossier && !UUID.test(dossier)) throw new McpWriteError("Dossier invalide.");
  if (!dossier && !reference) throw new McpWriteError("Indiquez le dossier.");
  let query = admin.from("crm_bookings").select("id");
  query = dossier ? query.eq("id", dossier) : query.eq("reference", reference);
  const { data, error } = await query.limit(2);
  if (error) throw new McpWriteError("Dossier introuvable.");
  const rows = (data || []) as { id: string }[];
  if (!rows.length) throw new McpWriteError("Dossier introuvable.");
  if (rows.length > 1) throw new McpWriteError("Plusieurs dossiers portent cette référence. Indiquez l’identifiant.");
  return rows[0].id;
}
