import { readCardPriceMode } from "./card-price";
import {
  findFlightCard,
  findHotelExactStay,
  findMatchingItem,
  flightPnrsConflict,
  hotelRefsShareBooking,
  itemMatchKey,
  joinConfirmationRefs,
  type MatchableItem,
} from "./item-match";
import { namesReferToSamePerson } from "./person-match";
import { isActiveItem, isExtraItemKind, isLedgerExpenseKind } from "./types";

export const FORCE_BILLED_DUPLICATE = "force_billed_duplicate";

export type DuplicateCard = Omit<MatchableItem, "kind"> & {
  id: string;
  kind?: string | null;
  amount?: number | string | null;
  lifecycle?: string | null;
  visible_to_client?: boolean | null;
  price_mode?: string | null;
};

export type DuplicateHit =
  | { reason: "same_ref"; card: DuplicateCard }
  | { reason: "same_hotel_dates"; card: DuplicateCard };

const FILL_DETAIL_KEYS = [
  "hotel_name",
  "city",
  "room",
  "board",
  "pension",
  "address",
  "phone",
  "included",
  "cancellation_policy",
  "annulation",
  "notes",
  "notes_client",
  "supplier_net",
  "supplier_net_eur",
  "supplier_currency",
  "document_amount",
  "document_currency",
  "check_in",
  "check_out",
  "heure_arrivee",
  "heure_depart",
  "flight_number",
  "pnr",
  "airline",
  "from",
  "to",
  "city_from",
  "city_to",
  "cabin",
  "train_number",
  "pickup",
  "dropoff",
] as const;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function day(value: string | null | undefined) {
  const raw = (value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

function money(value: unknown) {
  if (value == null || value === "") return null;
  const amount = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100) / 100;
}

function empty(value: unknown) {
  if (value == null || value === "") return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

export function stayCardKind(kind: string | null | undefined) {
  const value = kind || "";
  if (!value || value === "fee" || isLedgerExpenseKind(value) || isExtraItemKind(value)) return false;
  return true;
}

export function cardIsBilled(item: {
  amount?: number | string | null;
  price_mode?: string | null;
  details?: Record<string, unknown> | null;
}) {
  if (readCardPriceMode(item) !== "avec") return false;
  const amount = money(item.amount);
  return amount != null && amount > 0;
}

const GENERIC_REFS = new Set(["CONFIRMATION", "BOOKING", "RESERVATION", "REFERENCE", "CONFIRME", "CONFIRMED"]);

function normRef(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/** Référence entière, découpée seulement sur `; , / |`. Les espaces ne séparent pas. */
export function reservationRefTokens(ref: string | null | undefined) {
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const part of String(ref || "").split(/[;,/|]+/)) {
    const token = normRef(part);
    if (token.length < 5 || GENERIC_REFS.has(token) || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
}

function cardRefTokens(item: MatchableItem) {
  const tokens = new Set(reservationRefTokens(item.confirmation_ref));
  const pnr = item.details && typeof item.details.pnr === "string" ? item.details.pnr : "";
  for (const token of reservationRefTokens(pnr)) tokens.add(token);
  return [...tokens];
}

function passengerRows(item: MatchableItem) {
  const rows = item.details?.passengers;
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const person = row as { first_name?: unknown; last_name?: unknown; ticket_number?: unknown };
      const first_name = typeof person.first_name === "string" ? person.first_name.trim() : "";
      const last_name = typeof person.last_name === "string" ? person.last_name.trim() : "";
      const ticket = String(person.ticket_number || "").replace(/\D/g, "");
      if (!first_name && !last_name && ticket.length !== 13) return null;
      return { first_name, last_name, ticket_number: ticket.length === 13 ? ticket : "" };
    })
    .filter((row): row is { first_name: string; last_name: string; ticket_number: string } => Boolean(row));
}

/** Passagers et billets tous disjoints : ce n’est pas la même carte, même PNR. */
export function passengersDisjoint(left: MatchableItem, right: MatchableItem) {
  const a = passengerRows(left);
  const b = passengerRows(right);
  if (!a.length || !b.length) return false;
  const ticketsA = a.map((row) => row.ticket_number).filter(Boolean);
  const ticketsB = b.map((row) => row.ticket_number).filter(Boolean);
  if (ticketsA.length && ticketsB.length && ticketsA.some((ticket) => ticketsB.includes(ticket))) return false;
  return !a.some((person) =>
    b.some((other) =>
      namesReferToSamePerson(
        { first_name: person.first_name, last_name: person.last_name },
        { first_name: other.first_name, last_name: other.last_name }
      )
    )
  );
}

export function cardsShareNormalizedRef(left: MatchableItem, right: MatchableItem) {
  const a = cardRefTokens(left);
  const b = cardRefTokens(right);
  if (a.some((token) => b.includes(token))) return true;
  if ((left.kind || "") === "hotel" && (right.kind || "") === "hotel") {
    const leftTokens = reservationRefTokens(left.confirmation_ref);
    const rightTokens = reservationRefTokens(right.confirmation_ref);
    if (!leftTokens.length || !rightTokens.length) return false;
    return hotelRefsShareBooking(left.confirmation_ref, right.confirmation_ref);
  }
  return false;
}

function hotelStayAligns(left: MatchableItem, right: MatchableItem) {
  const leftStart = day(left.start_at);
  const rightStart = day(right.start_at);
  const leftEnd = day(left.end_at);
  const rightEnd = day(right.end_at);
  if (!leftStart || !rightStart || !leftEnd || !rightEnd) return false;
  return leftStart === rightStart && leftEnd === rightEnd;
}

function railStayAligns(left: MatchableItem, right: MatchableItem) {
  const leftDay = day(left.start_at);
  const rightDay = day(right.start_at);
  if (!leftDay || !rightDay) return true;
  return leftDay === rightDay;
}

/** Même séjour ou même segment. Un autre jour, ou un autre vol du même PNR, reste une autre carte. */
export function sameStayOrSegment(left: MatchableItem, right: MatchableItem) {
  if ((left.kind || "") !== (right.kind || "")) return false;
  const kind = left.kind || "";
  if (kind === "hotel") return hotelStayAligns(left, right);
  if (kind === "flight") {
    if (flightPnrsConflict(left, right)) return false;
    return Boolean(findFlightCard([left], right) || findFlightCard([right], left));
  }
  if (kind === "rail") return railStayAligns(left, right);
  const leftKey = itemMatchKey(left);
  const rightKey = itemMatchKey(right);
  if (leftKey && rightKey) return leftKey === rightKey;
  const leftDay = day(left.start_at);
  const rightDay = day(right.start_at);
  if (leftDay && rightDay) return leftDay === rightDay;
  return true;
}

function hotelDatesNeedConfirm(existing: Array<DuplicateCard & { kind: string }>, incoming: MatchableItem) {
  if ((incoming.kind || "") !== "hotel") return null;
  return findHotelExactStay(existing, incoming);
}

export function findStayDuplicate(existing: DuplicateCard[], incoming: MatchableItem): DuplicateHit | null {
  if ((incoming.kind || "") !== "hotel") return null;
  const probe: MatchableItem = { ...incoming, kind: incoming.kind || "" };
  const active = existing
    .filter((row) => isActiveItem(row) && (row.kind || "") === (incoming.kind || ""))
    .map((row) => ({ ...row, kind: row.kind || "" }));
  const sameParty = (row: MatchableItem) =>
    (probe.kind || "") !== "flight" && (probe.kind || "") !== "rail" ? true : !passengersDisjoint(row, probe);
  const sameRef = active.find(
    (row) => cardsShareNormalizedRef(row, probe) && sameStayOrSegment(row, probe) && sameParty(row)
  );
  if (sameRef) return { reason: "same_ref", card: sameRef };
  if ((probe.kind || "") === "flight") {
    const flight = findFlightCard(active, probe);
    if (flight && !passengersDisjoint(flight, probe) && cardsShareNormalizedRef(flight, probe)) {
      return { reason: "same_ref", card: flight };
    }
    if (flight && !passengersDisjoint(flight, probe) && !cardRefTokens(probe).length) {
      return { reason: "same_ref", card: flight };
    }
  }
  const keyed = findMatchingItem(active, probe);
  if (keyed && !passengersDisjoint(keyed, probe) && cardsShareNormalizedRef(keyed, probe) && sameStayOrSegment(keyed, probe)) {
    return { reason: "same_ref", card: keyed };
  }
  if ((probe.kind || "") === "hotel") {
    const stay = hotelDatesNeedConfirm(active, probe);
    if (stay && !cardsShareNormalizedRef(stay, probe)) return { reason: "same_hotel_dates", card: stay };
  }
  return null;
}

export function sellingPriceConflict(
  current: { amount?: number | string | null; details?: Record<string, unknown> | null; price_mode?: string | null },
  incoming: { amount?: number | string | null; details?: Record<string, unknown> | null; price_mode?: string | null }
) {
  if (!cardIsBilled(current) || !cardIsBilled(incoming)) return false;
  const left = money(current.amount);
  const right = money(incoming.amount);
  if (left == null || right == null) return false;
  return Math.abs(left - right) >= 0.01;
}

export function fillMissingCardFields(
  current: DuplicateCard,
  incoming: {
    title?: string | null;
    supplier?: string | null;
    confirmation_ref?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    amount?: number | string | null;
    details?: Record<string, unknown> | null;
  }
) {
  const details: Record<string, unknown> = { ...(current.details || {}) };
  const incomingDetails = incoming.details || {};
  for (const key of FILL_DETAIL_KEYS) {
    if (!empty(details[key]) || empty(incomingDetails[key])) continue;
    details[key] = incomingDetails[key];
  }
  const currentAmount = money(current.amount);
  const incomingAmount = money(incoming.amount);
  const nextAmount =
    (currentAmount == null || currentAmount === 0) && incomingAmount != null && incomingAmount > 0
      ? incomingAmount
      : current.amount ?? null;
  if ((currentAmount == null || currentAmount === 0) && incomingAmount != null && incomingAmount > 0) {
    details.price_mode = "avec";
  }
  return {
    title: text(current.title) || text(incoming.title) || current.title || null,
    supplier: text(current.supplier) || text(incoming.supplier) || null,
    confirmation_ref:
      (current.kind || "") === "hotel"
        ? joinConfirmationRefs(current.confirmation_ref, incoming.confirmation_ref)
        : text(current.confirmation_ref) || text(incoming.confirmation_ref) || null,
    start_at: text(current.start_at) || text(incoming.start_at) || null,
    end_at: text(current.end_at) || text(incoming.end_at) || null,
    amount: nextAmount,
    details,
  };
}

export function duplicateCompleteMessage(cardId: string) {
  return `La carte existante a été complétée (${cardId}). Aucune seconde carte n’a été créée.`;
}

export function duplicateConfirmMessage(cardId: string, title: string) {
  const name = title.trim() || "cette étape";
  return `Même hôtel et mêmes dates que « ${name} » (${cardId}). Confirmez s’il s’agit d’une autre réservation.`;
}

export function duplicatePriceMessage(cardId: string) {
  return `Le prix de vente diffère de la carte déjà au dossier (${cardId}). Le prix existant n’a pas été modifié.`;
}

export function duplicateForceStamp(details: Record<string, unknown> | null | undefined) {
  return { ...(details || {}), [FORCE_BILLED_DUPLICATE]: true };
}

export function wantsForceDuplicate(body: Record<string, unknown>) {
  return body.forcer_doublon === true || body.force_duplicate === true;
}

export function wantsConfirmDuplicate(body: Record<string, unknown>) {
  return body.confirmer_doublon === true || body.confirm_duplicate === true || wantsForceDuplicate(body);
}

export type DuplicateDecision =
  | { action: "create"; force: boolean }
  | { action: "complete"; card: DuplicateCard; message: string }
  | { action: "refuse"; error: string; status: number; carte_id: string; confirmation_requise?: boolean };

export function decideCardWrite(
  existing: DuplicateCard[],
  incoming: DuplicateCard,
  body: Record<string, unknown>,
  ignoreId?: string
): DuplicateDecision {
  if (!stayCardKind(incoming.kind)) return { action: "create", force: false };
  const pool = ignoreId ? existing.filter((row) => row.id !== ignoreId) : existing;
  const hit = findStayDuplicate(pool, { ...incoming, kind: incoming.kind || "" });
  if (!hit) return { action: "create", force: false };
  if (wantsForceDuplicate(body)) return { action: "create", force: true };
  if (hit.reason === "same_hotel_dates" && !wantsConfirmDuplicate(body)) {
    return {
      action: "refuse",
      error: duplicateConfirmMessage(hit.card.id, String(hit.card.title || "")),
      status: 409,
      carte_id: hit.card.id,
      confirmation_requise: true,
    };
  }
  if (sellingPriceConflict(hit.card, incoming)) {
    return {
      action: "refuse",
      error: duplicatePriceMessage(hit.card.id),
      status: 409,
      carte_id: hit.card.id,
    };
  }
  return { action: "complete", card: hit.card, message: duplicateCompleteMessage(hit.card.id) };
}

function hotelDuplicateKey(card: DuplicateCard) {
  if ((card.kind || "") !== "hotel") return "";
  const refs = reservationRefTokens(card.confirmation_ref).sort().join(",");
  const start = day(card.start_at);
  const end = day(card.end_at);
  if (!refs || !start || !end) return "";
  return `${refs}|${start}|${end}`;
}

/** Une modification ne bloque que si elle crée un doublon hôtel qui n’existait pas déjà. */
export function decideCardUpdate(
  existing: DuplicateCard[],
  current: DuplicateCard,
  next: DuplicateCard,
  body: Record<string, unknown>
): DuplicateDecision {
  if ((next.kind || "") !== "hotel") return { action: "create", force: false };
  const pool = existing.filter((row) => row.id !== current.id);
  const before = findStayDuplicate(pool, { ...current, kind: current.kind || "" });
  const after = findStayDuplicate(pool, { ...next, kind: next.kind || "" });
  if (!after) return { action: "create", force: false };
  if (before && before.card.id === after.card.id) return { action: "create", force: false };
  if (hotelDuplicateKey(current) && hotelDuplicateKey(current) === hotelDuplicateKey(next) && before) {
    return { action: "create", force: false };
  }
  const decision = decideCardWrite(pool, next, body);
  if (decision.action === "complete" && cardIsBilled(after.card) && cardIsBilled(next)) {
    return {
      action: "refuse",
      error: `Cette réservation est déjà sur la carte ${decision.card.id}.`,
      status: 409,
      carte_id: decision.card.id,
    };
  }
  if (decision.action === "complete") return { action: "create", force: false };
  return decision;
}
