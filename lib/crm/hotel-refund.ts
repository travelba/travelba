/**
 * Remboursement d’un hôtel déjà payé, quand l’annulation est sans frais ou partielle.
 * Aucun PAN, aucun lien de paiement, aucun jeton. Quatre derniers chiffres seulement.
 * Aucun crédit au grand livre client.
 */

import { addIsoDays } from "./dates";
import { formatArrivalAmount, formatStayDate, hotelLetterSubject, hotelMailFrame, isBusinessDay } from "./hotel-arrival";
import { redactPaymentUrlsInText } from "./payment-url";
import { textContainsCardNumber } from "./pan";
import { scrubPliantLog } from "./pliant-tx";

/** Mêmes adresses que `MYLER_COPY_ADDRESSES`. Pas d’import de `mail-reply` : il ramène le bureau hôtel. */
const REFUND_COPY = ["myler.bookings@littleemperors.com", "myler.reservations@littleemperors.com"] as const;

export const REFUND_FOLLOW_UP_CAP = 6;

export const REFUND_MYLER_PS =
  "PS: We are a myLER, the booking was made through Little Emperors platform (in copy). Please refund this booking to the same card and send us the refund confirmation.";

/** Virement : aucun numéro, aucun « same card ». L’IBAN n’est pas dans le texte. */
export const REFUND_WIRE_MYLER_PS =
  "PS: We are a myLER, the booking was made through Little Emperors platform (in copy). Please refund this booking by bank transfer to the agency account and send us the refund confirmation.";

export type RefundChannel = "carte" | "virement";

export const REFUND_ALERT = "Remboursement reçu, à traiter";

export const REFUND_HOLD_STATUSES = ["a_demander", "demande", "relance", "partiel"] as const;

export type HotelRefundStatus = "a_demander" | "demande" | "relance" | "partiel" | "rembourse" | "refuse" | "note";

export type PaymentSource = "pliant_link" | "manual" | "stay_paid" | "pliant_spend";

export type HotelPaymentFact = {
  source: PaymentSource;
  cents: number;
  currency: string;
  paidAt: string | null;
  cardLast4: string | null;
  pliantCardId: string | null;
  transactionRef: string | null;
  merchant: string | null;
};

export type HotelCancelTerms = {
  cancelledAt: string;
  deadline: string | null;
  policy: string | null;
  isCancellable: boolean | null;
  /** Annulation Little Emperors ou fournisseur déjà confirmée. */
  supplierConfirmed: boolean;
  feeCents: number | null;
  feeCurrency: string | null;
  cancellationRef: string | null;
};

export type HotelRefundDecision =
  | { action: "note"; reason: "impaye" | "non_remboursable" | "inconnu"; note: string }
  | {
      action: "request";
      refundability: "free" | "partial";
      paid: HotelPaymentFact;
      expectedCents: number;
      feeCents: number;
      currency: string;
    };

const STATUS_LABEL: Record<HotelRefundStatus, string> = {
  a_demander: "À demander",
  demande: "Demandé",
  relance: "Relancé",
  partiel: "Remboursé partiellement",
  rembourse: "Remboursé",
  refuse: "Refusé",
  note: "Note interne",
};

export function refundStatusLabel(status: HotelRefundStatus) {
  return STATUS_LABEL[status];
}

export function refundHoldsCard(status: HotelRefundStatus) {
  return (REFUND_HOLD_STATUSES as readonly string[]).includes(status);
}

export function refundCopyAddresses(littleEmperors: boolean) {
  return littleEmperors ? [...REFUND_COPY] : [];
}

/** `carte` ou `virement`. Toute autre valeur est ignorée. */
export function parseRefundMode(value: unknown): RefundChannel | null {
  if (value === "carte" || value === "virement") return value;
  if (typeof value !== "string") return null;
  const mode = value.trim().toLowerCase();
  if (mode === "carte" || mode === "card") return "carte";
  if (mode === "virement" || mode === "wire") return "virement";
  return null;
}

/**
 * Montant saisi, en unité majeure (1 200,50 € → 120050 centimes).
 * Absent, nul ou illisible : null. Rien n’est inventé.
 */
export function parseRefundAmount(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    return Math.round(value * 100);
  }
  const text = String(value).trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const major = Number(text);
  if (!Number.isFinite(major) || major <= 0) return null;
  return Math.round(major * 100);
}

export function parseRefundCurrency(value: unknown, fallback = "EUR") {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (/^[A-Z]{3}$/.test(code)) return code;
  const base = (fallback || "EUR").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(base) ? base : "EUR";
}

export type RefundMailChoice = {
  channel: RefundChannel;
  /** null : le courrier ne cite pas de somme. */
  amountCents: number | null;
  currency: string;
  paidCents: number;
  expectedCents: number;
  feeCents: number;
  cardLast4: string | null;
  paidAt: string | null;
  transactionRef: string | null;
  cancelledAt: string;
  cancellationRef: string | null;
};

/**
 * Carte seulement si un paiement Pliant est connu (montant et quatre derniers chiffres).
 * `virement` l’emporte. Sans montant saisi, le virement ne reprend pas une somme.
 */
export function chooseRefundMail(input: {
  mode?: unknown;
  amount?: unknown;
  currency?: unknown;
  paidCents?: number | null;
  cardLast4?: string | null;
  paidAt?: string | null;
  expectedCents?: number | null;
  feeCents?: number | null;
  transactionRef?: string | null;
  cancelledAt?: string | null;
  cancellationRef?: string | null;
  paymentCurrency?: string | null;
}): RefundMailChoice {
  const mode = parseRefundMode(input.mode);
  const last4 = safeCardLast4(input.cardLast4);
  const paid = Number.isFinite(input.paidCents) && (input.paidCents || 0) > 0 ? Math.round(input.paidCents || 0) : 0;
  const cardKnown = paid > 0 && Boolean(last4);
  const channel: RefundChannel = mode === "virement" ? "virement" : mode === "carte" && cardKnown ? "carte" : mode === "carte" ? "virement" : cardKnown ? "carte" : "virement";
  const explicit = parseRefundAmount(input.amount);
  const currency = parseRefundCurrency(input.currency, input.paymentCurrency || "EUR");
  const expected = Number.isFinite(input.expectedCents) && (input.expectedCents || 0) > 0 ? Math.round(input.expectedCents || 0) : paid;
  const fee = Number.isFinite(input.feeCents) && (input.feeCents || 0) > 0 ? Math.round(input.feeCents || 0) : 0;
  if (channel === "carte") {
    return {
      channel,
      amountCents: explicit ?? expected,
      currency: parseRefundCurrency(input.paymentCurrency, currency),
      paidCents: paid,
      expectedCents: explicit ?? expected,
      feeCents: explicit != null ? 0 : fee,
      cardLast4: last4,
      paidAt: input.paidAt || null,
      transactionRef: safeTransactionRef(input.transactionRef),
      cancelledAt: input.cancelledAt || "",
      cancellationRef: input.cancellationRef || null,
    };
  }
  return {
    channel,
    amountCents: explicit,
    currency,
    paidCents: 0,
    expectedCents: explicit ?? 0,
    feeCents: 0,
    cardLast4: null,
    paidAt: null,
    transactionRef: null,
    cancelledAt: "",
    cancellationRef: null,
  };
}

/** Référence courte. Une URL, un jeton ou un numéro de carte ne passe pas. */
export function safeTransactionRef(value: string | null | undefined) {
  const ref = (value || "").replace(/\s+/g, " ").trim();
  if (!ref || ref.length > 40) return null;
  if (/https?:|token|bearer|\bpan\b|\bcvc\b|\bcvv\b/i.test(ref)) return null;
  if (/(?:\d[ -]?){12,}/.test(ref)) return null;
  return ref;
}

export function safeCardLast4(value: string | null | undefined) {
  const digits = (value || "").replace(/\D/g, "");
  if (digits.length !== 4) return null;
  return digits;
}

function money(cents: number, currency: string) {
  return formatArrivalAmount(Math.max(0, Math.round(cents)), (currency || "EUR").toUpperCase().slice(0, 3) || "EUR");
}

function day(value: string | null | undefined) {
  const iso = (value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : "";
}

function atMs(value: string) {
  const iso = value.trim();
  if (!iso) return Number.NaN;
  return Date.parse(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
}

function deadlineMs(value: string) {
  const iso = value.trim();
  if (iso.length === 10) return Date.parse(`${iso}T23:59:59Z`);
  return Date.parse(iso);
}

export function cancellationStillFree(cancelledAt: string, deadline: string | null) {
  if (!deadline?.trim()) return false;
  const cancel = atMs(cancelledAt);
  const end = deadlineMs(deadline);
  if (!Number.isFinite(cancel) || !Number.isFinite(end)) return false;
  return cancel <= end;
}

function policyText(policy: string | null | undefined) {
  return (policy || "").replace(/\s+/g, " ").trim();
}

function nonRefundablePolicy(policy: string) {
  return /non[-\s]?refundable|not refundable|no refund|non remboursable|aucun remboursement/i.test(policy);
}

function freePolicy(policy: string) {
  return /free cancellation|annulation gratuite|full refund|sans frais|without (?:a )?charge|no charge/i.test(policy);
}

/** Frais écrits dans la condition. Une autre devise n’est pas convertie. */
export function cancellationFeeFromPolicy(policy: string | null, currency: string) {
  const text = policyText(policy);
  if (!text) return null;
  const wanted = (currency || "EUR").toUpperCase().slice(0, 3) || "EUR";
  const match = text.match(
    /(?:charge|penalty|fee|frais|p[eé]nalit[eé])\D{0,24}(?:(EUR|USD|GBP|AED|CHF)|€|\$)?\s*([0-9]+(?:[.,][0-9]{1,2})?)\s*(EUR|USD|GBP|AED|CHF)?/i
  );
  if (!match) return null;
  const code = (match[3] || match[1] || (match[0].includes("€") ? "EUR" : match[0].includes("$") ? "USD" : wanted)).toUpperCase();
  if (code !== wanted) return { cents: null as number | null, currency: code, foreign: true as const };
  const major = Number(match[2].replace(",", "."));
  if (!Number.isFinite(major) || major < 0) return null;
  return { cents: Math.round(major * 100), currency: code, foreign: false as const };
}

function paymentScore(fact: HotelPaymentFact) {
  return (
    (safeCardLast4(fact.cardLast4) ? 4 : 0) +
    (safeTransactionRef(fact.transactionRef) ? 2 : 0) +
    (fact.source === "pliant_link" || fact.source === "pliant_spend" ? 1 : 0)
  );
}

/** Un seul paiement : le plus précis, à montant égal le plus élevé. Pas de somme. */
export function chooseHotelPayment(facts: HotelPaymentFact[], currency?: string | null) {
  const wanted = (currency || "").toUpperCase().slice(0, 3);
  const paid = facts.filter((fact) => Number.isFinite(fact.cents) && fact.cents > 0);
  const pool = wanted ? paid.filter((fact) => fact.currency.toUpperCase() === wanted) : paid;
  const rows = pool.length ? pool : paid;
  if (!rows.length) return null;
  return [...rows].sort((a, b) => paymentScore(b) - paymentScore(a) || b.cents - a.cents)[0];
}

export function assessHotelRefund(input: {
  payments: HotelPaymentFact[];
  terms: HotelCancelTerms;
  currency?: string | null;
}): HotelRefundDecision {
  const paid = chooseHotelPayment(input.payments, input.currency);
  if (!paid) {
    return { action: "note", reason: "impaye", note: "Rien n’a été payé à l’hôtel. Pas de demande de remboursement." };
  }
  const policy = policyText(input.terms.policy);
  const inside = cancellationStillFree(input.terms.cancelledAt, input.terms.deadline);
  const blocked = nonRefundablePolicy(policy);
  const freeWords = freePolicy(policy);
  const parsed = input.terms.feeCents == null ? cancellationFeeFromPolicy(policy, paid.currency) : null;
  if (parsed?.foreign) {
    return {
      action: "note",
      reason: "inconnu",
      note: "Les frais d’annulation sont dans une autre devise. Pas de demande.",
    };
  }
  const explicitFee =
    input.terms.feeCents != null &&
    (!input.terms.feeCurrency || input.terms.feeCurrency.toUpperCase() === paid.currency.toUpperCase())
      ? Math.max(0, Math.round(input.terms.feeCents))
      : null;
  const fee = explicitFee != null ? explicitFee : parsed && !parsed.foreign ? parsed.cents : null;
  const supplierFree = input.terms.supplierConfirmed && !blocked && (fee == null || fee === 0);

  if (blocked && !(inside && freeWords && (fee == null || fee === 0))) {
    return {
      action: "note",
      reason: "non_remboursable",
      note: "Annulation non remboursable. Pas de demande à l’hôtel.",
    };
  }
  if (inside && (freeWords || input.terms.isCancellable === true || fee === 0 || supplierFree)) {
    return { action: "request", refundability: "free", paid, expectedCents: paid.cents, feeCents: 0, currency: paid.currency };
  }
  if (fee != null && fee > 0 && fee < paid.cents && (input.terms.supplierConfirmed || !inside)) {
    return {
      action: "request",
      refundability: "partial",
      paid,
      expectedCents: paid.cents - fee,
      feeCents: fee,
      currency: paid.currency,
    };
  }
  if (fee != null && fee >= paid.cents && !inside) {
    return {
      action: "note",
      reason: "non_remboursable",
      note: "Les frais d’annulation couvrent le montant payé. Pas de demande.",
    };
  }
  if (supplierFree) {
    return { action: "request", refundability: "free", paid, expectedCents: paid.cents, feeCents: 0, currency: paid.currency };
  }
  return {
    action: "note",
    reason: "inconnu",
    note: "Les conditions ne disent pas que l’annulation est sans frais. Pas de demande.",
  };
}

export type RefundLetterInput = {
  lang: "fr" | "en";
  guest: string;
  hotel: string;
  confirmation: string;
  checkIn: string;
  checkOut: string;
  cancelledAt: string;
  cancellationRef: string | null;
  paidCents: number;
  paidAt: string | null;
  currency: string;
  cardLast4: string | null;
  transactionRef: string | null;
  expectedCents: number;
  feeCents: number;
  littleEmperors: boolean;
  addressee?: string;
  signatory?: string;
  relance?: boolean;
};

function showGuest(guest: string) {
  const value = guest.replace(/\s+/g, " ").trim();
  if (!value || /^(notre client|our guest)$/i.test(value)) return "";
  return value;
}

export function refundRequestLetter(input: RefundLetterInput) {
  const lang = input.lang;
  const guest = showGuest(input.guest);
  const hotel = input.hotel.trim() || (lang === "fr" ? "l’hôtel" : "the hotel");
  const ref = (input.confirmation || "").trim() || "—";
  const from = formatStayDate(day(input.checkIn), lang);
  const to = formatStayDate(day(input.checkOut) || day(input.checkIn), lang);
  const cancelled = formatStayDate(day(input.cancelledAt), lang);
  const paidOn = formatStayDate(day(input.paidAt), lang);
  const last4 = safeCardLast4(input.cardLast4);
  const tx = safeTransactionRef(input.transactionRef);
  const paid = money(input.paidCents, input.currency);
  const expected = money(input.expectedCents, input.currency);
  const fee = input.feeCents > 0 ? money(input.feeCents, input.currency) : "";
  const frame = hotelMailFrame(lang, input.relance, input.addressee, input.signatory);
  const who =
    lang === "fr"
      ? guest
        ? `${guest}, qui compte parmi nos clients VIP,`
        : "Notre invité, qui compte parmi nos clients VIP,"
      : guest
        ? `${guest}, one of our VIP clients,`
        : "Our guest, one of our VIP clients,";
  const stay =
    lang === "fr"
      ? `${who} avait une réservation à ${hotel}${from && to ? `, du ${from} au ${to}` : ""} (confirmation ${ref}).`
      : `${who} had a reservation at ${hotel}${from && to ? `, from ${from} to ${to}` : ""} (confirmation ${ref}).`;
  const cancelRef = (input.cancellationRef || "").replace(/\s+/g, " ").trim().slice(0, 40);
  const cancel =
    cancelled || cancelRef
      ? lang === "fr"
        ? `La réservation a été annulée${cancelled ? ` le ${cancelled}` : ""}${cancelRef ? ` (référence d’annulation ${cancelRef})` : ""}.`
        : `The reservation was cancelled${cancelled ? ` on ${cancelled}` : ""}${cancelRef ? ` (cancellation reference ${cancelRef})` : ""}.`
      : "";
  const card = last4 ? (lang === "fr" ? `, carte se terminant par ${last4}` : `, card ending ${last4}`) : "";
  const proof = tx ? (lang === "fr" ? `, référence ${tx}` : `, reference ${tx}`) : "";
  const settlement =
    lang === "fr"
      ? `Le séjour a été payé${paidOn ? ` le ${paidOn}` : ""} : ${paid}${card}${proof}.`
      : `The stay was paid${paidOn ? ` on ${paidOn}` : ""}: ${paid}${card}${proof}.`;
  const ask =
    lang === "fr"
      ? fee
        ? `Pourriez-vous rembourser ${expected} sur la même carte (${paid} avaient été payés, déduction faite des frais d’annulation de ${fee}) et nous adresser la confirmation du remboursement ou la facture d’avoir ? Nous vous en serions très reconnaissants.`
        : `Pourriez-vous rembourser ${expected} sur la même carte et nous adresser la confirmation du remboursement ou la facture d’avoir ? Nous vous en serions très reconnaissants.`
      : fee
        ? `Could you please refund ${expected} to the same card (${paid} was paid, less the cancellation fee of ${fee}) and send us the refund confirmation or the credit note? We would be most grateful.`
        : `Could you please refund ${expected} to the same card and send us the refund confirmation or the credit note? We would be most grateful.`;
  const lines = [...frame.open, "", stay, "", ...(cancel ? [cancel, ""] : []), settlement, "", ask, "", ...frame.close];
  const text = input.littleEmperors ? withRefundMylerPs(lines.join("\n")) : lines.join("\n");
  return {
    subject: hotelLetterSubject({
      lang,
      label: lang === "fr" ? "Demande de remboursement" : "Refund request",
      guest,
      hotel: input.hotel.trim(),
      when: from,
      ref,
      relance: input.relance,
    }),
    text,
    copie: refundCopyAddresses(input.littleEmperors),
  };
}

export function withRefundMylerPs(text: string, channel: RefundChannel = "carte") {
  const ps = channel === "virement" ? REFUND_WIRE_MYLER_PS : REFUND_MYLER_PS;
  const stripped = stripRefundMylerPs(text);
  if (stripped.includes(ps)) return stripped.trim();
  return `${stripped.replace(/\s+$/, "")}\n\n${ps}`;
}

export function stripRefundMylerPs(text: string) {
  return stripGrossPaymentLinkPs(text)
    .replaceAll(REFUND_MYLER_PS, "")
    .replaceAll(REFUND_WIRE_MYLER_PS, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripGrossPaymentLinkPs(text: string) {
  if (!text.includes("gross payment link")) return text.trim();
  return text
    .split("\n")
    .filter((line) => !line.includes("gross payment link"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Le PS myLER seulement pour une réservation Little Emperors. Le PS de lien de paiement n’est pas recopié. */
export function finishRefundLetter(input: { body: string; littleEmperors: boolean; channel?: RefundChannel }) {
  const channel = input.channel === "virement" || input.channel === "carte" ? input.channel : "carte";
  const body = input.littleEmperors ? withRefundMylerPs(input.body, channel) : stripRefundMylerPs(input.body);
  if (textContainsCardNumber(body)) return stripRefundMylerPs(input.body).replace(/\b(?:\d[ -]?){12,19}\b/g, "").trim();
  return body;
}

export type RefundLetterFrame = {
  lang: "fr" | "en";
  guest: string;
  hotel: string;
  confirmation: string;
  checkIn: string;
  checkOut: string;
  littleEmperors: boolean;
  addressee?: string;
  signatory?: string;
  relance?: boolean;
};

/** Sans paiement carte : virement sur le compte de l’agence. Pas d’IBAN, pas de numéro. */
export function refundWireLetter(
  input: RefundLetterFrame & {
    amountCents: number | null;
    currency: string;
  }
) {
  const lang = input.lang;
  const guest = showGuest(input.guest);
  const hotel = input.hotel.trim() || (lang === "fr" ? "l’hôtel" : "the hotel");
  const ref = (input.confirmation || "").trim() || "—";
  const from = formatStayDate(day(input.checkIn), lang);
  const to = formatStayDate(day(input.checkOut) || day(input.checkIn), lang);
  const frame = hotelMailFrame(lang, input.relance, input.addressee, input.signatory);
  const who =
    lang === "fr"
      ? guest
        ? `${guest}, qui compte parmi nos clients VIP,`
        : "Notre invité, qui compte parmi nos clients VIP,"
      : guest
        ? `${guest}, one of our VIP clients,`
        : "Our guest, one of our VIP clients,";
  const stay =
    lang === "fr"
      ? `${who} avait une réservation à ${hotel}${from && to ? `, du ${from} au ${to}` : ""} (confirmation ${ref}).`
      : `${who} had a reservation at ${hotel}${from && to ? `, from ${from} to ${to}` : ""} (confirmation ${ref}).`;
  const amount =
    input.amountCents != null && input.amountCents > 0 ? money(input.amountCents, input.currency) : "";
  const ask =
    lang === "fr"
      ? amount
        ? `Pourriez-vous rembourser ${amount} par virement sur le compte de l’agence et nous adresser la confirmation du remboursement ou la facture d’avoir ? Nous vous en serions très reconnaissants.`
        : "Pourriez-vous rembourser ce séjour par virement sur le compte de l’agence et nous adresser la confirmation du remboursement ou la facture d’avoir ? Le montant vous sera précisé si besoin. Nous vous en serions très reconnaissants."
      : amount
        ? `Could you please refund ${amount} by bank transfer to the agency account and send us the refund confirmation or the credit note? We would be most grateful.`
        : "Could you please refund this stay by bank transfer to the agency account and send us the refund confirmation or the credit note? We will confirm the amount if needed. We would be most grateful.";
  const lines = [...frame.open, "", stay, "", ask, "", ...frame.close];
  const text = input.littleEmperors ? withRefundMylerPs(lines.join("\n"), "virement") : lines.join("\n");
  return {
    subject: hotelLetterSubject({
      lang,
      label: lang === "fr" ? "Demande de remboursement" : "Refund request",
      guest,
      hotel: input.hotel.trim(),
      when: from,
      ref,
      relance: input.relance,
    }),
    text,
    copie: refundCopyAddresses(input.littleEmperors),
  };
}

export function refundLetterFromChoice(choice: RefundMailChoice, frame: RefundLetterFrame) {
  if (choice.channel === "carte" && choice.paidCents > 0) {
    return refundRequestLetter({
      ...frame,
      cancelledAt: choice.cancelledAt,
      cancellationRef: choice.cancellationRef,
      paidCents: choice.paidCents,
      paidAt: choice.paidAt,
      currency: choice.currency,
      cardLast4: choice.cardLast4,
      transactionRef: choice.transactionRef,
      expectedCents: choice.expectedCents,
      feeCents: choice.feeCents,
    });
  }
  return refundWireLetter({
    ...frame,
    amountCents: choice.amountCents,
    currency: choice.currency,
  });
}

export function addBusinessDays(iso: string, count: number, holidays: ReadonlySet<string>) {
  let cursor = iso.slice(0, 10);
  let left = count;
  for (let guard = 0; guard < 40 && left > 0; guard += 1) {
    cursor = addIsoDays(cursor, 1);
    if (isBusinessDay(cursor, holidays)) left -= 1;
  }
  return cursor;
}

/** J+3 ouvrés, puis chaque semaine, six relances au plus. */
export function nextRefundFollowUpOn(input: {
  sentOn: string;
  followUpCount: number;
  lastFollowUpOn: string | null;
  holidays: ReadonlySet<string>;
}) {
  if (input.followUpCount >= REFUND_FOLLOW_UP_CAP) return null;
  if (input.followUpCount <= 0) return addBusinessDays(input.sentOn, 3, input.holidays);
  const from = (input.lastFollowUpOn || input.sentOn).slice(0, 10);
  const week = addIsoDays(from, 7);
  if (isBusinessDay(week, input.holidays)) return week;
  let cursor = week;
  for (let guard = 0; guard < 10 && !isBusinessDay(cursor, input.holidays); guard += 1) {
    cursor = addIsoDays(cursor, 1);
  }
  return cursor;
}

export function refundFollowUpDue(input: { status: HotelRefundStatus; nextOn: string | null; today: string }) {
  if (!input.nextOn) return false;
  if (input.status !== "demande" && input.status !== "relance" && input.status !== "partiel") return false;
  return input.today >= input.nextOn;
}

const OPEN_REFUND = new Set(["a_demander", "demande", "relance", "partiel"]);

export function planRefundDispatch(input: {
  enabled: boolean;
  decision: HotelRefundDecision;
  status: HotelRefundStatus | null;
  today: string;
  nextOn: string | null;
  live: boolean;
  testInbox: string | null;
  hotelEmail: string | null;
}) {
  if (input.decision.action === "note") return { action: "note" as const };
  if (input.status === "rembourse" || input.status === "refuse" || input.status === "note") {
    return { action: "wait" as const, reason: "clos" };
  }
  const email = (input.hotelEmail || "").trim().toLowerCase();
  const test = (input.testInbox || "").trim().toLowerCase();
  const canSend = input.live ? email.includes("@") : Boolean(test.includes("@"));
  const first = !input.status || input.status === "a_demander";
  if (first) {
    if (!input.enabled) return { action: "wait" as const, reason: "interrupteur" };
    if (!canSend) return { action: "wait" as const, reason: input.live ? "contact" : "test_inbox" };
    return { action: "send" as const };
  }
  if (!input.enabled) return { action: "wait" as const, reason: "interrupteur" };
  if (!OPEN_REFUND.has(input.status || "")) return { action: "wait" as const, reason: "clos" };
  if (!refundFollowUpDue({ status: input.status || "demande", nextOn: input.nextOn, today: input.today })) {
    return { action: "wait" as const, reason: "date" };
  }
  if (!canSend) return { action: "wait" as const, reason: input.live ? "contact" : "test_inbox" };
  return { action: "follow" as const };
}

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function merchantAgrees(hotel: string, merchant: string | null) {
  const house = fold(hotel)
    .split(" ")
    .filter((token) => token.length >= 4 && token !== "hotel" && token !== "resort");
  if (!house.length) return false;
  const shop = fold(merchant || "");
  if (!shop) return true;
  return house.some((token) => shop.includes(token));
}

export type PliantRefundCredit = {
  id: string;
  cardId: string;
  type: string;
  status: string;
  billingCents: number;
  currency: string;
  merchant: string | null;
};

/** Crédit Pliant de la même carte, du même montant ou d’une partie, même marchand. Pas d’écriture au grand livre. */
export function matchPliantRefundCredit(input: {
  cardId: string;
  hotel: string;
  currency: string;
  expectedCents: number;
  alreadyRefundedCents: number;
  tx: PliantRefundCredit;
}) {
  if (!input.cardId || input.tx.cardId !== input.cardId) return null;
  const type = input.tx.type.toUpperCase();
  const status = input.tx.status.toUpperCase();
  if (type !== "REFUND" && type !== "CHARGEBACK") return null;
  if (status !== "BOOKED" && status !== "CONFIRMED") return null;
  if (input.tx.currency.toUpperCase() !== input.currency.toUpperCase()) return null;
  if (!merchantAgrees(input.hotel, input.tx.merchant)) return null;
  const cents = Math.abs(Math.round(input.tx.billingCents));
  if (cents <= 0 || input.expectedCents <= 0) return null;
  const total = input.alreadyRefundedCents + cents;
  const close = (value: number, target: number) => Math.abs(value - target) <= Math.max(50, Math.round(target * 0.02));
  if (close(cents, input.expectedCents) || close(total, input.expectedCents) || total >= input.expectedCents) {
    return { status: "rembourse" as const, cents, proofId: input.tx.id, ledger: false as const, alert: REFUND_ALERT };
  }
  if (cents >= Math.round(input.expectedCents * 0.2)) {
    return { status: "partiel" as const, cents, proofId: input.tx.id, ledger: false as const, alert: REFUND_ALERT };
  }
  return null;
}

export function readRefundReply(text: string): "rembourse" | "partiel" | "refuse" | null {
  const value = text.replace(/\s+/g, " ").trim();
  if (!value) return null;
  if (/partial refund|refunded in part|partiellement rembours|remboursement partiel/i.test(value)) return "partiel";
  if (
    /non[-\s]?refundable|not refundable|cannot be refunded|unable to refund|refund (?:is |was )?declined|no refund will|aucun remboursement|non remboursable|we cannot refund|we are unable to refund/i.test(
      value
    )
  ) {
    return "refuse";
  }
  if (
    /has been refunded|have refunded|refund (?:has been |was )?(?:processed|issued)|reimbursement (?:has been |was )?(?:issued|processed)|credit note (?:attached|issued|enclosed)|facture d[’']avoir|remboursement effectu[eé]|nous avons rembours[eé]/i.test(
      value
    )
  ) {
    return "rembourse";
  }
  return null;
}

/** Corps déjà relu, plus le texte d’un .eml ou d’un .msg joint. */
export function readRefundReplyParts(parts: string[]) {
  for (const part of parts) {
    const read = readRefundReply(part);
    if (read) return read;
  }
  return readRefundReply(parts.join("\n"));
}

export function refundJournalSummary(text: string) {
  const scrubbed = scrubPliantLog(redactPaymentUrlsInText(text), 240);
  if (!scrubbed || textContainsCardNumber(scrubbed) || /https?:\/\//i.test(scrubbed)) {
    return "Demande de remboursement hôtel.";
  }
  return scrubbed;
}
