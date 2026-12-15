import { hotelReplyHref, meaningfulMailExcerpt, noticeHotelName } from "./hotel-reply-notice";
import { HOTEL_DESK_LABELS, hotelReplyForDesk, hotelReplyLink } from "./hotel-desk";
import { PAYMENT_LINK_MISSING } from "./hotel-payment-link";
import { followUpCountLabel, followUpHref, isUnanswered } from "./mail-followup";
import { formatMoney } from "./money";
import { pliantSpendCopy } from "./pliant-booking";
import type { HotelDeskKind } from "./types";

/** Trois courriers visibles, le reste derrière Voir plus. */
export const DASHBOARD_MAIL_PREVIEW = 3;

/** Un achat réellement passé : réservé ou confirmé, comme le grand livre Pliant. */
const POSTED_PAYMENT = new Set(["BOOKED", "CONFIRMED"]);

export type HotelCourrierReply = {
  id: string;
  body: string;
  receivedAt: string;
};

/** Un tour du fil Gmail : nous, ou l’hôtel. */
export type HotelCourrierTurn = {
  id: string;
  at: string;
  direction: "out" | "in";
  body: string;
  countsAsReply: boolean;
};

/** Courrier déjà parti (envoyé, relancé ou répondu). */
export type HotelCourrierSource = {
  id: string;
  bookingId: string;
  itemId: string;
  kind: string;
  status: string;
  sentAt: string | null;
  lastFollowUpAt: string | null;
  repliedAt: string | null;
  replyBody: string;
  hotelName: string;
  itemTitle: string;
  reference: string;
  replies: HotelCourrierReply[];
  followUpCount?: number;
  /** Tours du fil, nous compris. Absent : on les reconstruit depuis l’envoi et les réponses. */
  turns?: HotelCourrierTurn[];
  bookingStatus?: string;
  bookingArchived?: boolean;
  bookingEnd?: string | null;
  itemEnd?: string | null;
  itemLifecycle?: string | null;
  /** Classement manuel. Il prime tant qu’aucun message entrant n’est plus récent. */
  classifiedAt?: string | null;
  /** Lien ou mots de paiement lus sur le fil. Le type de demande ne suffit pas. */
  paymentAsked?: boolean;
};

/** Efface le classement. Aucun e-mail. */
export const HOTEL_COURRIER_CLASS_CLEAR = {
  classified_at: null,
  classified_by: null,
  classified_by_name: null,
  classified_note: null,
} as const;

/** Dépense Pliant déjà rattachée à l’hôtel ou au courrier. Sans numéro de carte. */
export type HotelPliantSpend = {
  bookingItemId: string | null;
  hotelRequestId: string | null;
  transactionId: string;
  status: string | null;
  type: string | null;
  billingCents: number | string | null;
  billingCurrency: string | null;
  bookedAt: string | null;
};

export type HotelPliantPayment = {
  amount: number;
  currency: string;
  bookedAt: string;
};

export type DashboardCourrier = {
  id: string;
  title: string;
  reference: string;
  excerpt: string;
  detail: string;
  receivedAt: string;
  href: string;
  mark: string;
  /** L’hôtel a écrit en dernier, ou nous attendons encore sa réponse. */
  replyState: "treat" | "waiting" | "silent";
  replyLabel: string;
  /** Qui a écrit le dernier message du fil. */
  lastWriter: "L'hôtel" | "L'agence";
  followUpLabel: string | null;
  paymentState: "paid" | "unpaid" | "hidden";
  paymentLabel: string | null;
};

const SENT = new Set(["sent", "follow_up", "replied"]);

/** Jour calendaire Europe/Paris. Une date seule (10 caractères) n'est pas décalée. */
export function parisStayDay(value: string | null | undefined) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return "";
  return parisDay(ms);
}

/**
 * Départ de la carte hôtel, puis repli sur la fin du dossier.
 * Le jour est celui de Paris pour un horodatage.
 */
export function stayDepartureDay(itemEnd: string | null | undefined, bookingEnd: string | null | undefined) {
  return parisStayDay(itemEnd) || parisStayDay(bookingEnd);
}

/** Vrai le lendemain du départ. Le jour du départ reste visible. */
export function stayEndedBeforeToday(itemEnd: string | null | undefined, bookingEnd: string | null | undefined, nowMs: number) {
  const end = stayDepartureDay(itemEnd, bookingEnd);
  if (!end) return false;
  return end < parisDay(nowMs);
}

function deskKindLabel(kind: string) {
  if (!(kind in HOTEL_DESK_LABELS)) return "";
  return HOTEL_DESK_LABELS[kind as HotelDeskKind];
}

function time(value: string | null | undefined) {
  if (!value) return Number.NaN;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function latestMoment(values: (string | null | undefined)[]) {
  let best = "";
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    const ms = time(value);
    if (!Number.isFinite(ms) || ms < bestMs) continue;
    bestMs = ms;
    best = value || "";
  }
  return best;
}

function centsOf(value: number | string | null | undefined) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Vrai si l’hôtel a répondu au courrier (statut du bureau, ou un message qui compte). */
export function courrierReplyReceived(row: Pick<HotelCourrierSource, "status" | "replies">) {
  if (row.status === "replied") return true;
  return row.replies.some((reply) => Boolean(reply.receivedAt));
}

/** Dernier achat Pliant qui compte. Refus, attente, remboursement et montant nul : non. */
export function latestHotelPliantPayment(spends: HotelPliantSpend[]): HotelPliantPayment | null {
  const hits: { payment: HotelPliantPayment; id: string }[] = [];
  for (const spend of spends) {
    const status = (spend.status || "").trim().toUpperCase();
    if (!POSTED_PAYMENT.has(status)) continue;
    const cents = centsOf(spend.billingCents);
    const copy = pliantSpendCopy({
      type: spend.type,
      status: spend.status,
      billingCents: cents,
      currency: spend.billingCurrency,
    });
    if (!copy) continue;
    hits.push({
      id: spend.transactionId,
      payment: {
        amount: copy.amount,
        currency: copy.currency,
        bookedAt: spend.bookedAt || "",
      },
    });
  }
  hits.sort((a, b) => time(b.payment.bookedAt) - time(a.payment.bookedAt) || a.id.localeCompare(b.id));
  return hits[0]?.payment || null;
}

function spendsForCourrier(row: HotelCourrierSource, spends: HotelPliantSpend[]) {
  if (row.kind !== "payment_link" && !row.paymentAsked) return [];
  const seen = new Set<string>();
  const hits: HotelPliantSpend[] = [];
  for (const spend of spends) {
    const linked =
      (spend.bookingItemId != null && spend.bookingItemId === row.itemId) ||
      (spend.hotelRequestId != null && spend.hotelRequestId === row.id);
    if (!linked || seen.has(spend.transactionId)) continue;
    seen.add(spend.transactionId);
    hits.push(spend);
  }
  return hits;
}

export function pliantPaymentCaption(payment: HotelPliantPayment | null) {
  if (!payment) return "Pas de paiement Pliant";
  const amount = formatMoney(payment.amount, payment.currency);
  const when = payment.bookedAt && Number.isFinite(time(payment.bookedAt)) ? formatPaymentDate(payment.bookedAt) : "";
  return when ? `Paiement Pliant effectué · ${amount} · ${when}` : `Paiement Pliant effectué · ${amount}`;
}

function formatPaymentDate(value: string) {
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("fr-FR", { dateStyle: "medium", timeZone: "Europe/Paris" });
}

function parisDay(ms: number) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

function stayEndOf(row: HotelCourrierSource) {
  return stayDepartureDay(row.itemEnd, row.bookingEnd);
}

function turnsOf(row: HotelCourrierSource): HotelCourrierTurn[] {
  if (row.turns?.length) return row.turns;
  const turns: HotelCourrierTurn[] = [];
  if (row.sentAt) {
    turns.push({ id: `out:${row.id}`, at: row.sentAt, direction: "out", body: "", countsAsReply: false });
  }
  if (row.lastFollowUpAt) {
    turns.push({ id: `follow:${row.id}`, at: row.lastFollowUpAt, direction: "out", body: "", countsAsReply: false });
  }
  for (const reply of row.replies) {
    if (!reply.receivedAt) continue;
    turns.push({ id: reply.id, at: reply.receivedAt, direction: "in", body: reply.body, countsAsReply: true });
  }
  if (!row.replies.length && row.repliedAt) {
    turns.push({
      id: `reply:${row.id}`,
      at: row.repliedAt,
      direction: "in",
      body: row.replyBody,
      countsAsReply: true,
    });
  }
  return turns;
}

/** Tours qui comptent : nos envois, et les vraies réponses. Une absence ne décide pas. */
function realTurns(turns: HotelCourrierTurn[]) {
  return turns
    .filter((turn) => turn.direction === "out" || turn.countsAsReply)
    .filter((turn) => Number.isFinite(time(turn.at)))
    .sort((a, b) => time(a.at) - time(b.at) || a.id.localeCompare(b.id));
}

function asksSomething(text: string) {
  return /\?/.test(text) || /\b(?:please|kindly|could you|can you|merci de|pouvez-vous|veuillez)\b/i.test(text);
}

/** L’hôtel confirme la demande. Une question, ou un refus, ne ferme pas le courrier. */
export function hotelConfirmedText(text: string) {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat || asksSomething(flat)) return false;
  if (/(?:^|[^\p{L}])(?:not|no longer|pas encore|n['’]est pas|non)(?![\p{L}]).{0,24}confirm/iu.test(flat)) return false;
  return /(?:^|[^\p{L}])(?:pleased to confirm|we confirm|nous confirmons|confirmed|confirmée|confirmé)(?![\p{L}])/iu.test(flat);
}

/**
 * Le classement manuel tient tant qu’aucun message entrant de l’hôtel n’est plus récent.
 * Un message à la même seconde ne rouvre pas : il faut qu’il arrive après.
 */
export function classificationStillHolds(
  classifiedAt: string | null | undefined,
  turns: { at: string; direction: string }[]
) {
  if (!classifiedAt) return false;
  const mark = time(classifiedAt);
  if (!Number.isFinite(mark)) return false;
  return !turns.some((turn) => turn.direction === "in" && Number.isFinite(time(turn.at)) && time(turn.at) > mark);
}

/** Vrai si un message entrant est arrivé après le classement : le fil est rouvert. */
export function classificationSuperseded(
  classifiedAt: string | null | undefined,
  turns: { at: string; direction: string }[]
) {
  return Boolean(classifiedAt) && !classificationStillHolds(classifiedAt, turns);
}

const PAYMENT_SETTLED =
  /(?:^|[^\p{L}])(?:(?:full\s+)?payment(?:\s+[\p{L}\p{N}.,']+){0,14}\s+(?:has been\s+)?(?:successfully\s+)?(?:received|successful|completed|confirmed)|paiement(?:\s+[\p{L}\p{N}.,']+){0,14}\s+(?:a été\s+)?(?:reçu|effectué|effectue|confirmé)|paid in full)(?![\p{L}])/iu;

function sentenceDeniesPayment(sentence: string) {
  return /(?:^|[^\p{L}])(?:not|no longer|pas encore|n['’]est pas|hasn't|has not|n['’]a pas)(?![\p{L}]).{0,48}(?:receiv|reçu|received|confirm|payment|paiement)/iu.test(
    sentence
  );
}

/**
 * Le lien est payé, dit par l’hôtel. « Le lien est prêt » ne compte pas.
 * Le texte utile seulement : une citation, ou une demande avant l’arrivée, n’annule pas l’accusé.
 */
export function paymentSettledText(text: string) {
  const useful = hotelReplyForDesk(text);
  const flat = useful.replace(/\s+/g, " ").trim();
  if (!flat) return false;
  const sentences = flat.split(/(?<=[.!])\s+/);
  return sentences.some((sentence) => {
    if (sentence.includes("?")) return false;
    if (sentenceDeniesPayment(sentence)) return false;
    return PAYMENT_SETTLED.test(sentence);
  });
}

export type CourrierCloseReason = "payment" | "confirmed" | "cancelled" | "past";

/**
 * Le besoin est réglé : on retire le courrier de la liste d’action.
 * Paiement Pliant ou lien payé, confirmation de l’hôtel, dossier annulé,
 * ou départ de la carte hôtel déjà passé (visible le jour du départ).
 * Un lien déjà payé reste ouvert seulement si l’hôtel a posé une question après le paiement.
 */
export function courrierCloseReason(input: {
  kind: string;
  bookingStatus: string;
  bookingArchived: boolean;
  itemLifecycle: string | null;
  stayEnd: string;
  payment: HotelPliantPayment | null;
  paymentsKnown: boolean;
  hotelWroteLast: boolean;
  latestHotelText: string;
  /** Heure du dernier message de l’hôtel. Vide si l’hôtel n’a pas écrit. */
  latestHotelAt: string;
  lastActivityMs: number;
  nowMs: number;
  /** Vrai si le fil porte un lien ou des mots de paiement, même hors demande « lien ». */
  paymentAsked?: boolean;
}): CourrierCloseReason | null {
  if (input.bookingStatus === "cancelled" || input.bookingArchived || input.itemLifecycle === "cancelled") {
    return "cancelled";
  }
  const asked = input.kind === "payment_link" || Boolean(input.paymentAsked);
  if (asked && input.paymentsKnown && input.payment) {
    const paymentAt = time(input.payment.bookedAt);
    const hotelAt = time(input.latestHotelAt);
    const askedAfterPayment =
      input.hotelWroteLast &&
      asksSomething(input.latestHotelText) &&
      !paymentSettledText(input.latestHotelText) &&
      (!Number.isFinite(paymentAt) || (Number.isFinite(hotelAt) && hotelAt > paymentAt));
    if (!askedAfterPayment) return "payment";
  }
  if (asked && paymentSettledText(input.latestHotelText)) return "payment";
  if (!asked && input.hotelWroteLast && hotelConfirmedText(input.latestHotelText)) {
    return "confirmed";
  }
  const today = parisDay(input.nowMs);
  if (input.stayEnd && input.stayEnd < today) return "past";
  return null;
}

const ACTION_RANK = { treat: 0, silent: 1, waiting: 2 } as const;

/**
 * Courriers qui attendent une action, le plus urgent d’abord.
 * L’agence a répondu en dernier : le courrier sort. L’hôtel a écrit en dernier : « Réponse à traiter ».
 * `paymentsKnown` faux : on ne conclut pas qu’un lien est payé, et on n’écrit pas « Pas de paiement ».
 */
export function dashboardCourriers(
  rows: HotelCourrierSource[],
  spends: HotelPliantSpend[],
  paymentsKnown: boolean,
  nowMs = Date.now()
): DashboardCourrier[] {
  const lines: DashboardCourrier[] = [];
  for (const row of rows) {
    if (!SENT.has(row.status)) continue;
    const mark = deskKindLabel(row.kind);
    if (!mark) continue;
    const openedTurns = turnsOf(row);
    if (classificationStillHolds(row.classifiedAt, openedTurns)) continue;
    const ordered = realTurns(openedTurns);
    const last = ordered[ordered.length - 1] || null;
    const hotelWroteLast = last?.direction === "in";
    const agencyAfterHotel =
      last?.direction === "out" && ordered.some((turn) => turn.direction === "in" && time(turn.at) <= time(last.at));
    const latestHotel = [...ordered].reverse().find((turn) => turn.direction === "in");
    const latestHotelText = hotelReplyForDesk(latestHotel?.body || "");
    const moment = last?.at || latestMoment([row.repliedAt, row.lastFollowUpAt, row.sentAt]);
    if (!moment) continue;
    const asked = row.kind === "payment_link" || Boolean(row.paymentAsked);
    const payment = asked && paymentsKnown ? latestHotelPliantPayment(spendsForCourrier(row, spends)) : null;
    const closed = courrierCloseReason({
      kind: row.kind,
      bookingStatus: row.bookingStatus || "",
      bookingArchived: Boolean(row.bookingArchived),
      itemLifecycle: row.itemLifecycle || null,
      stayEnd: stayEndOf(row),
      payment,
      paymentsKnown,
      hotelWroteLast,
      latestHotelText,
      latestHotelAt: latestHotel?.at || "",
      lastActivityMs: time(moment),
      nowMs,
      paymentAsked: asked,
    });
    if (closed || agencyAfterHotel) continue;
    const showPayment = asked && paymentsKnown;
    const silent = !hotelWroteLast && isUnanswered({
      status: row.status === "replied" ? "sent" : row.status,
      sentAt: row.sentAt,
      lastFollowUpAt: row.lastFollowUpAt,
      hasReply: false,
      nowMs,
    });
    const replyState = hotelWroteLast ? "treat" : silent ? "silent" : "waiting";
    const payLink = hotelReplyLink(latestHotel?.body || "") || hotelReplyLink(row.replyBody || "");
    const linkMissing = row.kind === "payment_link" && hotelWroteLast && !payLink && !payment;
    const excerpt = hotelWroteLast ? meaningfulMailExcerpt(latestHotel?.body || row.replyBody || "") : "";
    const reference = (row.reference || "").trim();
    const followUps = row.followUpCount || 0;
    lines.push({
      id: row.id,
      title: noticeHotelName({ hotelName: row.hotelName, title: row.itemTitle }),
      reference,
      excerpt,
      detail: [reference, excerpt].filter(Boolean).join(" · "),
      receivedAt: moment,
      href: hotelWroteLast ? hotelReplyHref(row.bookingId, row.itemId) : followUpHref(row.bookingId, row.itemId, row.id),
      mark,
      replyState,
      replyLabel: linkMissing ? PAYMENT_LINK_MISSING : hotelWroteLast ? "Réponse à traiter" : silent ? "Sans réponse" : "En attente de réponse",
      lastWriter: hotelWroteLast ? "L'hôtel" : "L'agence",
      followUpLabel: followUpCountLabel(followUps),
      paymentState: !showPayment ? "hidden" : payment ? "paid" : "unpaid",
      paymentLabel: showPayment ? pliantPaymentCaption(payment) : null,
    });
  }
  return lines.sort(
    (a, b) => ACTION_RANK[a.replyState] - ACTION_RANK[b.replyState] || time(b.receivedAt) - time(a.receivedAt) || a.id.localeCompare(b.id)
  );
}
