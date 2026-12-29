import { catalogNameAgrees } from "@/lib/crm/hotel-gallery";
import { snapshotReview } from "@/lib/crm/review-doubt";
import { namesReferToSamePerson } from "@/lib/crm/person-match";
import { passengerIsFareMention, passengerIsTariffNoise, realTicketList } from "@/lib/crm/ticket-party";
import type { BookingItemKind } from "@/lib/crm/types";

export type MatchableItem = {
  kind: string;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  title?: string | null;
  supplier?: string | null;
  details?: Record<string, unknown> | null;
};

function detail(item: MatchableItem, key: string) {
  const value = item.details?.[key];
  return typeof value === "string" ? value : "";
}

function norm(value: string | null | undefined) {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function day(value: string | null | undefined) {
  if (!value) return "";
  return value.slice(0, 10);
}

/** Code OACI marketing ramené au code IATA, pour U2 / EJU. */
const FLIGHT_PREFIX_ALIAS: Record<string, string> = {
  EJU: "U2",
  EZY: "U2",
  AFR: "AF",
  BAW: "BA",
  UAE: "EK",
  TVF: "TO",
  TRA: "HV",
};

export function flightNumberParts(raw: string | null | undefined): { prefix: string; digits: string } | null {
  const compact = norm(raw);
  const match = compact.match(/^([A-Z]{3}|[A-Z][A-Z0-9]|[A-Z0-9][A-Z])?(\d{1,4})$/);
  if (!match?.[2]) return null;
  const digits = match[2].replace(/^0+/, "") || match[2];
  let prefix = match[1] || "";
  if (prefix.length === 3) prefix = FLIGHT_PREFIX_ALIAS[prefix] || prefix;
  return { prefix, digits };
}

/** `U2 4692`, `4692` et `EJU4692` sont le même vol. Deux compagnies différentes ne le sont pas. */
export function flightNumbersAlign(a: string | null | undefined, b: string | null | undefined) {
  const left = flightNumberParts(a);
  const right = flightNumberParts(b);
  if (!left || !right || left.digits !== right.digits) return false;
  if (!left.prefix || !right.prefix) return true;
  return left.prefix === right.prefix;
}

function flightPnrTokens(item: MatchableItem) {
  const raw = `${item.confirmation_ref || ""} ${detail(item, "pnr")}`;
  return new Set(
    raw
      .split(/[^A-Za-z0-9]+/)
      .map(norm)
      .filter((token) => token.length >= 5)
  );
}

function sameFlightDay(a: MatchableItem, b: MatchableItem) {
  const left = day(a.start_at);
  const right = day(b.start_at);
  return Boolean(left && right && left === right);
}

function pnrsCompatible(left: MatchableItem, right: MatchableItem) {
  const wanted = flightPnrTokens(left);
  const have = flightPnrTokens(right);
  if (!wanted.size || !have.size) return true;
  for (const token of wanted) if (have.has(token)) return true;
  return false;
}

/** Deux PNR non vides et distincts : jamais la même carte, jamais les mêmes passagers. */
export function flightPnrsConflict(left: MatchableItem, right: MatchableItem) {
  const wanted = flightPnrTokens(left);
  const have = flightPnrTokens(right);
  if (!wanted.size || !have.size) return false;
  for (const token of wanted) if (have.has(token)) return false;
  return true;
}

function flightPnrKey(item: MatchableItem) {
  return [...flightPnrTokens(item)].sort()[0] || "";
}

function pnrsOverlap(left: MatchableItem, right: MatchableItem) {
  const wanted = flightPnrTokens(left);
  if (!wanted.size) return false;
  const have = flightPnrTokens(right);
  for (const token of wanted) if (have.has(token)) return true;
  return false;
}

function flightPeople(item: MatchableItem) {
  const rows = item.details?.passengers;
  if (!Array.isArray(rows)) return [];
  const people: { first_name: string; last_name: string }[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const person = row as { first_name?: unknown; last_name?: unknown };
    const first_name = typeof person.first_name === "string" ? person.first_name.trim() : "";
    const last_name = typeof person.last_name === "string" ? person.last_name.trim() : "";
    if (!first_name && !last_name) continue;
    people.push({ first_name, last_name });
  }
  return people;
}

function flightPartiesOverlap(left: MatchableItem, right: MatchableItem) {
  const incoming = flightPeople(left);
  const current = flightPeople(right);
  if (!incoming.length || !current.length) return false;
  return incoming.some((person) =>
    current.some((other) =>
      namesReferToSamePerson(
        { first_name: person.first_name, last_name: person.last_name },
        { first_name: other.first_name, last_name: other.last_name }
      )
    )
  );
}

/**
 * Même jour : le numéro de vol d’abord (`U2 4692` = `EJU4692`).
 * Le PNR ne réunit pas deux segments différents (EK 706 puis EK 75).
 * Deux PNR non vides et différents restent deux cartes, même vol et même jour.
 * Un PNR manquant d’un côté peut encore rejoindre la carte du même vol.
 */
export function findFlightCard<T extends MatchableItem>(existing: T[], incoming: MatchableItem): T | null {
  if ((incoming.kind || "") !== "flight" || !day(incoming.start_at)) return null;
  const sameDay = existing.filter(
    (row) => (row.kind || "") === "flight" && sameFlightDay(row, incoming) && !flightPnrsConflict(row, incoming)
  );
  const number = detail(incoming, "flight_number");
  if (number) {
    const aligned = sameDay.filter((row) => flightNumbersAlign(number, detail(row, "flight_number")));
    const compatible = aligned.find((row) => pnrsCompatible(incoming, row));
    if (compatible) return compatible;
    const incomingPeople = flightPeople(incoming);
    const sameParty = aligned.find((row) => {
      const current = flightPeople(row);
      if (!incomingPeople.length || !current.length) return true;
      return flightPartiesOverlap(incoming, row);
    });
    if (sameParty) return sameParty;
    return sameDay.find((row) => !detail(row, "flight_number") && pnrsOverlap(incoming, row)) || null;
  }
  return sameDay.find((row) => pnrsOverlap(incoming, row)) || null;
}

/**
 * Même vol, même jour, passager en commun, PNR différents.
 * Sert l’alerte « Possible doublon de billets », sans fusionner les cartes.
 */
export function findFlightPnrConflict<T extends MatchableItem>(existing: T[], incoming: MatchableItem): T | null {
  if ((incoming.kind || "") !== "flight" || !day(incoming.start_at)) return null;
  const number = detail(incoming, "flight_number");
  if (!number) return null;
  return (
    existing.find((row) => {
      if ((row.kind || "") !== "flight" || !sameFlightDay(row, incoming)) return false;
      if (!flightNumbersAlign(number, detail(row, "flight_number"))) return false;
      if (!flightPnrsConflict(row, incoming)) return false;
      return flightPartiesOverlap(incoming, row);
    }) || null
  );
}

export function hotelRefTokens(ref: string | null | undefined) {
  return (ref || "")
    .split(/[;,\s/]+/)
    .map(norm)
    .filter((token) => token.length >= 5);
}

const LE_ROOM_REF = /^(\d{4,})SH\d+$/;
const LE_BOOKING_REF = /^(\d{4,})$/;

/** Réservation Little Emperors : `64570`, ou chambre `64570SH046795`. Le préfixe avant `SH` est le code hôtel. */
export function hotelBookingStem(ref: string | null | undefined): string | null {
  for (const token of hotelRefTokens(ref)) {
    const room = token.match(LE_ROOM_REF);
    if (room) return room[1];
    const booking = token.match(LE_BOOKING_REF);
    if (booking) return booking[1];
  }
  return null;
}

function leRoomTokens(ref: string | null | undefined) {
  return hotelRefTokens(ref).filter((token) => LE_ROOM_REF.test(token));
}

/** Préfixe court d’un seul numéro `…SH…`. Absent si la référence n’est pas une chambre. */
export function confirmationShortStem(value: string | null | undefined): string | null {
  const rooms = leRoomTokens(value);
  if (rooms.length !== 1) return null;
  return hotelBookingStem(rooms[0]);
}

/** La carte ne porte que le numéro court, pas une autre chambre `…SH…`. */
export function cardStoresShortStem(stored: string | null | undefined, stem: string | null | undefined) {
  const key = (stem || "").toUpperCase();
  if (!key) return false;
  const tokens = hotelRefTokens(stored);
  if (!tokens.includes(key)) return false;
  return !tokens.some((token) => LE_ROOM_REF.test(token));
}

/**
 * Même numéro exact, ou numéro court face à une seule chambre `…SH…`.
 * Deux numéros `…SH…` distincts ne sont jamais la même réservation : les chiffres avant `SH` sont le code hôtel.
 */
export function hotelRefsShareBooking(a: string | null | undefined, b: string | null | undefined) {
  const leftRooms = leRoomTokens(a);
  const rightRooms = leRoomTokens(b);
  if (leftRooms.length && rightRooms.length) {
    return leftRooms.some((token) => rightRooms.includes(token));
  }
  const stemA = hotelBookingStem(a);
  const stemB = hotelBookingStem(b);
  if (!stemA || stemA !== stemB) return false;
  return [...hotelRefTokens(a), ...hotelRefTokens(b)].some((token) => LE_ROOM_REF.test(token));
}

function hotelNamesAlign(a: string | null | undefined, b: string | null | undefined) {
  const left = norm(a);
  const right = norm(b);
  if (!left || !right) return false;
  if (left === right) return true;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  return shorter.length >= 12 && longer.includes(shorter);
}

function hotelLabels(item: MatchableItem) {
  return [detail(item, "hotel_name"), item.title || ""].map((value) => value.trim()).filter(Boolean);
}

function hotelsShareName(a: MatchableItem, b: MatchableItem) {
  const left = hotelLabels(a);
  const right = hotelLabels(b);
  return left.some((name) => right.some((other) => hotelNamesAlign(name, other)));
}

/** Les deux côtés ont un numéro, et ce n’est pas le même. */
function hotelRefsConflict(a: string | null | undefined, b: string | null | undefined) {
  const left = hotelRefTokens(a);
  const right = hotelRefTokens(b);
  if (!left.length || !right.length) return false;
  if (left.some((token) => right.includes(token))) return false;
  if (hotelRefsShareBooking(a, b)) return false;
  return true;
}

function stayNightsOverlap(a: MatchableItem, b: MatchableItem) {
  const aStart = day(a.start_at);
  const bStart = day(b.start_at);
  if (!aStart || !bStart) return false;
  const aEnd = day(a.end_at) || aStart;
  const bEnd = day(b.end_at) || bStart;
  return aStart <= bEnd && bStart <= aEnd;
}

function addDays(iso: string, days: number) {
  const [year, month, date] = iso.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, date));
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

type StayDates = {
  start_at?: string | null;
  end_at?: string | null;
};

/** Dernier jour exclu. Sans date de départ, la nuit d’arrivée compte. */
function checkoutDay(item: StayDates) {
  const start = day(item.start_at);
  if (!start) return "";
  const end = day(item.end_at);
  if (!end || end <= start) return addDays(start, 1);
  return end;
}

/** Une nuit en commun. Le jour de départ est libre : arrivée le 19 après un départ le 19. */
function hotelNightsShare(a: StayDates, b: StayDates) {
  const aStart = day(a.start_at);
  const bStart = day(b.start_at);
  if (!aStart || !bStart) return false;
  return aStart < checkoutDay(b) && bStart < checkoutDay(a);
}

export function hotelStaysOverlapNights(a: StayDates, b: StayDates) {
  return hotelNightsShare(a, b);
}

const HOTEL_NOISE = new Set(["hotel", "the", "and", "resort", "spa", "collection", "by", "ihg", "les", "des"]);

function hotelBrandWords(value: string | null | undefined) {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((token) => token.length > 3 && !HOTEL_NOISE.has(token));
}

/** « NoMad London » et « The NoMad Hotel, London » : les mots du plus court sont dans l’autre. */
export function hotelBrandsAlign(a: string | null | undefined, b: string | null | undefined) {
  const left = hotelBrandWords(a);
  const right = hotelBrandWords(b);
  if (!left.length || !right.length) return false;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  return shorter.every((token) => longer.some((other) => other === token || other.includes(token) || token.includes(other)));
}

/**
 * L’annulation porte un autre numéro que la carte active, au même hôtel, sur des nuits qui se croisent.
 * Ce n’est pas cette carte.
 */
export function confirmationSupersededByActiveStay(active: MatchableItem, incoming: MatchableItem) {
  if ((active.kind || "") !== "hotel" || (incoming.kind || "") !== "hotel") return false;
  if (!hotelRefTokens(incoming.confirmation_ref).length) return false;
  if (!hotelRefsConflict(active.confirmation_ref, incoming.confirmation_ref)) return false;
  const leftId = leHotelId(active);
  const rightId = leHotelId(incoming);
  if (leftId != null && rightId != null && leftId !== rightId) return false;
  const sameId = leftId != null && rightId != null;
  const sameName =
    hotelsShareName(active, incoming) ||
    hotelBrandsAlign(detail(active, "hotel_name") || active.title, detail(incoming, "hotel_name") || incoming.title);
  if (!sameId && !sameName) return false;
  return hotelNightsShare(active, incoming);
}

/**
 * Même séjour : même réservation, même hôtel, ou une nuit en commun.
 * Deux hôtels à la suite ne se remplacent pas.
 */
export function hotelSameStay(
  current: MatchableItem,
  incoming: {
    kind?: string | null;
    confirmation_ref?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    title?: string | null;
    details?: Record<string, unknown> | null;
  }
) {
  const card: MatchableItem = { ...incoming, kind: incoming.kind || "" };
  if (current.kind !== "hotel" || card.kind !== "hotel") return false;
  if (hotelRefsConflict(current.confirmation_ref, card.confirmation_ref)) return false;
  if (hotelRefsShareBooking(current.confirmation_ref, card.confirmation_ref)) return true;
  if (hotelsShareName(current, card)) return true;
  return hotelNightsShare(current, card);
}

function hollowHotelMention(item: MatchableItem) {
  return (item.kind || "") === "hotel" && !(item.confirmation_ref || "").trim() && !day(item.start_at);
}

/** Mention sans date ni numéro : la carte du même nom qui a déjà des dates, s’il n’y en a qu’une. */
function foldHollowHotel<T extends MatchableItem>(existing: T[], incoming: T): T | null {
  if ((incoming.kind || "") !== "hotel") return null;
  if (hollowHotelMention(incoming)) {
    const dated = existing.filter(
      (row) => (row.kind || "") === "hotel" && hotelsShareName(row, incoming) && Boolean(day(row.start_at))
    );
    return dated.length === 1 ? dated[0] : null;
  }
  const hollows = existing.filter((row) => hollowHotelMention(row) && hotelsShareName(row, incoming));
  return hollows.length === 1 ? hollows[0] : null;
}

/**
 * Même hôtel, nuits qui se croisent, et pas deux numéros différents.
 * « Mondrian Bordeaux » et « Mondrian Bordeaux Les Carmes » sont le même hôtel.
 * Deux cartes du même nom : aucun choix automatique.
 */
export function findHotelSameStay<T extends MatchableItem>(
  existing: T[],
  incoming: MatchableItem
): T | null {
  if ((incoming.kind || "") !== "hotel") return null;
  const hits = existing.filter((row) => {
    if ((row.kind || "") !== "hotel") return false;
    if (hotelRefsConflict(row.confirmation_ref, incoming.confirmation_ref)) return false;
    if (!hotelsShareName(row, incoming)) return false;
    return stayNightsOverlap(row, incoming);
  });
  return hits.length === 1 ? hits[0] : null;
}

function leHotelId(item: MatchableItem): number | null {
  const value = item.details?.le_hotel_id;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function hotelNamesAgree(a: MatchableItem, b: MatchableItem) {
  const left = hotelLabels(a);
  const right = hotelLabels(b);
  return left.some((name) =>
    right.some((other) => Boolean(name.trim() && other.trim() && catalogNameAgrees(name, other)))
  );
}

/**
 * Même hôtel (nom ou `le_hotel_id`) et dates exactes, sans deux confirmations distinctes.
 * Deux numéros différents restent deux cartes. Deux identifiants d’hôtel différents ne se rejoignent pas.
 */
export function hotelExactStay(current: MatchableItem, incoming: MatchableItem) {
  if ((current.kind || "") !== "hotel" || (incoming.kind || "") !== "hotel") return false;
  const leftStart = day(current.start_at);
  const rightStart = day(incoming.start_at);
  const leftEnd = day(current.end_at);
  const rightEnd = day(incoming.end_at);
  if (!leftStart || !rightStart || !leftEnd || !rightEnd) return false;
  if (leftStart !== rightStart || leftEnd !== rightEnd) return false;
  if (hotelRefsConflict(current.confirmation_ref, incoming.confirmation_ref)) return false;
  const leftId = leHotelId(current);
  const rightId = leHotelId(incoming);
  if (leftId != null && rightId != null && leftId !== rightId) return false;
  if (leftId != null && rightId != null) return true;
  return hotelNamesAgree(current, incoming);
}

/** Une seule carte a cet hôtel et ces dates. Deux cartes : aucun choix. */
export function findHotelExactStay<T extends MatchableItem>(
  existing: T[],
  incoming: MatchableItem
): T | null {
  if ((incoming.kind || "") !== "hotel") return null;
  const hits = existing.filter((row) => hotelExactStay(row, incoming));
  return hits.length === 1 ? hits[0] : null;
}

/** Compléter la carte déjà là : garder le nom, écrire la référence manquante. */
export function hotelMatchKeepsStay(current: MatchableItem, incoming: MatchableItem) {
  if ((current.kind || "") !== "hotel") return false;
  if (hotelRefsConflict(current.confirmation_ref, incoming.confirmation_ref)) return false;
  const shared = hotelRefTokens(current.confirmation_ref).some((token) =>
    hotelRefTokens(incoming.confirmation_ref).includes(token)
  );
  if (shared || hotelRefsShareBooking(current.confirmation_ref, incoming.confirmation_ref)) return false;
  return Boolean(findHotelSameStay([current], incoming));
}

/**
 * Une seule carte active porte cette réservation. Deux chambres actives : aucun choix,
 * l’agence désigne la carte.
 */
function stayDaysMatch(current: MatchableItem, incoming: MatchableItem) {
  const leftStart = day(current.start_at);
  const rightStart = day(incoming.start_at);
  if (!leftStart || !rightStart) return true;
  if (leftStart !== rightStart) return false;
  const leftEnd = day(current.end_at);
  const rightEnd = day(incoming.end_at);
  if (leftEnd && rightEnd && leftEnd !== rightEnd) return false;
  return true;
}

export function findHotelBookingCard<T extends MatchableItem>(
  existing: T[],
  incoming: MatchableItem
): T | null {
  if ((incoming.kind || "") !== "hotel") return null;
  if (!hotelBookingStem(incoming.confirmation_ref)) return null;
  const hits = existing.filter((row) => {
    if ((row.kind || "") !== "hotel") return false;
    if (!hotelRefsShareBooking(incoming.confirmation_ref, row.confirmation_ref)) return false;
    const exact = hotelRefTokens(incoming.confirmation_ref).some((token) =>
      hotelRefTokens(row.confirmation_ref).includes(token)
    );
    return exact || stayDaysMatch(row, incoming);
  });
  return hits.length === 1 ? hits[0] : null;
}

function filled(value: string | null | undefined) {
  return (value || "").trim();
}

/**
 * Les deux numéros restent, dans leur casse d’origine.
 * `64570` disparaît si `64570SH046795` est déjà là : c’est la même réservation.
 */
export function joinConfirmationRefs(a?: string | null, b?: string | null): string | null {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const raw of [a, b]) {
    for (const token of String(raw || "").split(/[;,\s/|]+/)) {
      const trimmed = token.trim();
      const key = norm(trimmed);
      if (key.length < 5 || seen.has(key)) continue;
      seen.add(key);
      parts.push(trimmed);
    }
  }
  const roomStems = new Set<string>();
  for (const token of parts) {
    const room = norm(token).match(LE_ROOM_REF);
    if (room) roomStems.add(room[1]);
  }
  const kept = parts.filter((token) => {
    const key = norm(token);
    return !(roomStems.has(key) && LE_BOOKING_REF.test(key));
  });
  if (kept.length) return kept.join(";");
  return filled(a) || filled(b) || null;
}

/**
 * Le mail complète la carte déjà là. Le nom, la référence complète et les dates restent.
 * Les avantages nouveaux s’ajoutent.
 */
export function keptHotelStayFields(
  current: {
    title?: string | null;
    confirmation_ref?: string | null;
    supplier?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    details?: Record<string, unknown> | null;
  },
  incoming: {
    title?: string | null;
    confirmation_ref?: string | null;
    supplier?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    details?: Record<string, unknown> | null;
  }
) {
  const details: Record<string, unknown> = { ...(current.details || {}) };
  const included = [
    ...(Array.isArray(details.included) ? details.included : []),
    ...(Array.isArray(incoming.details?.included) ? incoming.details.included : []),
  ]
    .map((row) => String(row).trim())
    .filter(Boolean);
  if (included.length) details.included = [...new Set(included)];
  return {
    title: filled(current.title) || filled(incoming.title),
    confirmation_ref: joinConfirmationRefs(current.confirmation_ref, incoming.confirmation_ref),
    supplier: filled(current.supplier) || filled(incoming.supplier) || null,
    start_at: filled(current.start_at) || filled(incoming.start_at) || null,
    end_at: filled(current.end_at) || filled(incoming.end_at) || null,
    details,
  };
}

/** Clé de fusion à l’import. `null` = toujours insérer (pas de replace). */
export function itemMatchKey(item: MatchableItem): string | null {
  const kind = (item.kind || "fee") as BookingItemKind | string;
  const ref = norm(item.confirmation_ref);
  const start = day(item.start_at);

  if (kind === "flight") {
    const pnr = flightPnrKey(item);
    const parts = flightNumberParts(detail(item, "flight_number"));
    if (parts && start) return pnr ? `flight:${parts.prefix}:${parts.digits}:${start}:${pnr}` : `flight:${parts.prefix}:${parts.digits}:${start}`;
    const num = norm(detail(item, "flight_number"));
    if (num && start) return pnr ? `flight:${num}:${start}:${pnr}` : `flight:${num}:${start}`;
    if (ref && start) return `flight:${ref}:${start}`;
    if (ref) return `flight:${ref}`;
    return null;
  }

  if (kind === "hotel") {
    const refs = hotelRefTokens(item.confirmation_ref).sort();
    if (refs.length) return `hotel:${refs[0]}`;
    const name = norm(detail(item, "hotel_name") || item.title);
    if (name && start) return `hotel:${name}:${start}`;
    return null;
  }

  if (kind === "rail") {
    const train = norm(detail(item, "train_number"));
    if (train && start) return `rail:${train}:${start}`;
    if (ref && start) return `rail:${ref}:${start}`;
    if (ref) return `rail:${ref}`;
    const title = norm(item.title);
    if (title && start) return `rail:${title}:${start}`;
    return null;
  }

  if (kind === "transfer" || kind === "car" || kind === "cruise" || kind === "activity" || kind === "insurance") {
    if (ref) return `${kind}:${ref}`;
    const title = norm(item.title);
    if (title && start) return `${kind}:${title}:${start}`;
    return null;
  }

  if (ref) return `${kind}:${ref}`;
  return null;
}

export function findMatchingItem<T extends MatchableItem>(
  existing: T[],
  incoming: MatchableItem
): T | null {
  if ((incoming.kind || "") === "hotel") {
    const incomingRefs = hotelRefTokens(incoming.confirmation_ref);
    if (incomingRefs.length) {
      const hit = existing.find((row) => {
        if ((row.kind || "") !== "hotel") return false;
        const have = hotelRefTokens(row.confirmation_ref);
        return have.some((token) => incomingRefs.includes(token));
      });
      if (hit) return hit;
    }
    const stay = findHotelSameStay(existing, incoming);
    if (stay) return stay;
  }
  const flight = findFlightCard(existing, incoming);
  if (flight) return flight;
  const key = itemMatchKey(incoming);
  const keyed = key ? existing.find((row) => itemMatchKey(row) === key) || null : null;
  if (keyed && (incoming.kind || "") === "flight" && flightPnrsConflict(keyed, incoming)) return null;
  if (keyed) return keyed;
  return findServiceStay(existing, incoming);
}

const SERVICE_KINDS = new Set(["transfer", "car", "cruise", "activity", "insurance"]);

const GENERIC_SERVICE_TITLE = new Set([
  "LOCATION",
  "VOITURE",
  "TRANSFERT",
  "ACTIVITE",
  "PRESTATION",
  "TRAIN",
  "ASSURANCE",
  "BATEAU",
]);

function serviceTitlesAgree(current: string | null | undefined, incoming: string | null | undefined) {
  const left = norm(current);
  const right = norm(incoming);
  if (!left || !right || GENERIC_SERVICE_TITLE.has(left) || GENERIC_SERVICE_TITLE.has(right)) return true;
  return left === right || left.includes(right) || right.includes(left);
}

export function isServiceKind(kind: string | null | undefined) {
  return SERVICE_KINDS.has(kind || "");
}

/**
 * Même prestation : même confirmation, ou mêmes dates et même fournisseur
 * quand le numéro manque d’un côté. Deux confirmations différentes restent deux cartes.
 */
export function findServiceStay<T extends MatchableItem>(existing: T[], incoming: MatchableItem): T | null {
  const kind = incoming.kind || "";
  if (!SERVICE_KINDS.has(kind)) return null;
  const inRef = norm(incoming.confirmation_ref);
  const inStart = day(incoming.start_at);
  const inEnd = day(incoming.end_at);
  const inSupplier = norm(incoming.supplier);
  return (
    existing.find((row) => {
      if ((row.kind || "") !== kind) return false;
      const exRef = norm(row.confirmation_ref);
      if (inRef && exRef && inRef !== exRef) return false;
      if (inRef && exRef && inRef === exRef) return true;
      if (!inSupplier || norm(row.supplier) !== inSupplier) return false;
      if (!serviceTitlesAgree(row.title, incoming.title)) return false;
      const exStart = day(row.start_at);
      if (!inStart || !exStart || inStart !== exStart) return false;
      const exEnd = day(row.end_at);
      if (inEnd && exEnd && inEnd !== exEnd) return false;
      return true;
    }) || null
  );
}

/** Complète les champs vides. Un champ déjà rempli du mail remplace le vide, pas l’inverse. */
export function mergeFilledDetails(
  current: Record<string, unknown> | null | undefined,
  incoming: Record<string, unknown>
) {
  const merged: Record<string, unknown> = { ...(current || {}) };
  for (const [key, value] of Object.entries(incoming)) {
    if (key === "client_hidden") continue;
    if (value == null || value === "") continue;
    if (Array.isArray(value) && value.length === 0) continue;
    merged[key] = value;
  }
  return merged;
}

function fillEmpty<T>(current: T, incoming: T): T {
  if (current == null || current === "") return incoming;
  return current;
}

function routeComplete(title: string) {
  const parts = title.split("→").map((part) => part.trim());
  return parts.length >= 2 && Boolean(parts[0]) && Boolean(parts[1]);
}

/** Un titre « → Paris » cède la place à « Singapour → Paris ». */
function preferFlightTitle(current: string | null | undefined, incoming: string | null | undefined) {
  const left = (current || "").trim();
  const right = (incoming || "").trim();
  if (routeComplete(right) && !routeComplete(left)) return right;
  if (/^\s*→/.test(left) && right && !/^\s*→/.test(right)) return right;
  return fillEmpty(left, right);
}

function baggageTokens(value: unknown) {
  return String(value || "")
    .split("·")
    .map((part) => {
      const raw = part.trim();
      const compact = raw.replace(/\s+/g, "").toUpperCase();
      return /^\d+(?:PC|K)$/.test(compact) ? compact : raw;
    })
    .filter(Boolean);
}

function preferBaggage(current: unknown, incoming: unknown) {
  const tokens = [...baggageTokens(current)];
  for (const token of baggageTokens(incoming)) {
    if (!tokens.includes(token)) tokens.push(token);
  }
  return tokens.length ? tokens.join(" · ") : "";
}

function mergeHotelConfirmation(a?: string | null, b?: string | null) {
  const tokens = [...new Set([...hotelRefTokens(a), ...hotelRefTokens(b)])].sort();
  return tokens.join(";") || a || b || null;
}

/**
 * Nombre de billets saisi. Vide, absent ou invalide : pas de nombre.
 * Le prix de la carte est alors le total, sans division ni prix unitaire.
 */
export function statedTicketCount(item: {
  kind?: string | null;
  details?: Record<string, unknown> | null;
}): number | null {
  if ((item.kind || "") !== "flight") return null;
  const raw = item.details?.ticket_count;
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(99, Math.round(n));
}

/** Saisie du champ. Vide ou illisible : aucun nombre, pas de repli à 1. */
export function parseTicketCountInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(99, Math.round(n));
}

/** Vols fusionnés : 1 e-ticket = 1 billet. Un vol sans nombre compte 1 seulement à la fusion. */
export function itemTicketCount(item: {
  kind?: string | null;
  details?: Record<string, unknown> | null;
}): number {
  return statedTicketCount(item) ?? 1;
}

/**
 * Import et fusion : on n’invente pas le nombre de billets.
 * Celui déjà saisi à la main sur la carte reste. Un extract n’en pose pas.
 */
export function preserveManualTicketCount(
  details: Record<string, unknown>,
  existing?: Record<string, unknown> | null
) {
  const kept = existing?.ticket_count;
  if (kept == null || kept === "") delete details.ticket_count;
  else details.ticket_count = kept;
  return details;
}

/** Prix d’import ou de fusion : total du groupe, sauf saisie manuelle unitaire × billets. */
export function markImportedSellingTotal(
  kind: string | null | undefined,
  details: Record<string, unknown>,
  amount: number | null | undefined
) {
  if (kind !== "flight" && kind !== "rail") return details;
  const n = amount == null ? null : Number(amount);
  if (n == null || !Number.isFinite(n) || n <= 0) return details;
  const manualUnit =
    kind === "flight" && statedTicketCount({ kind, details }) != null && details.amount_is_total !== true;
  if (!manualUnit) details.amount_is_total = true;
  return details;
}

/** L’extract ne porte pas de nombre de billets : l’agence le saisit si elle veut un unitaire. */
export function stripExtractedTicketCount<T extends { kind?: string | null; details?: Record<string, unknown> | null }>(
  item: T
): T {
  if ((item.kind || "") !== "flight" && (item.kind || "") !== "rail") return item;
  if (!item.details || !("ticket_count" in item.details)) return item;
  const details = { ...item.details };
  delete details.ticket_count;
  return { ...item, details };
}

function mergeDetails(
  target: Record<string, unknown> | null | undefined,
  incoming: Record<string, unknown> | null | undefined
) {
  const out: Record<string, unknown> = { ...(incoming || {}), ...(target || {}) };
  const roomsA = Array.isArray(target?.rooms) ? target.rooms : [];
  const roomsB = Array.isArray(incoming?.rooms) ? incoming.rooms : [];
  if (roomsA.length || roomsB.length) {
    const seen = new Set<string>();
    const rooms: unknown[] = [];
    for (const room of [...roomsA, ...roomsB]) {
      const key = JSON.stringify(room);
      if (seen.has(key)) continue;
      seen.add(key);
      rooms.push(room);
    }
    out.rooms = rooms;
  }
  const includedA = Array.isArray(target?.included) ? target.included : [];
  const includedB = Array.isArray(incoming?.included) ? incoming.included : [];
  if (includedA.length || includedB.length) {
    out.included = [...new Set([...includedA, ...includedB].map(String).filter(Boolean))];
  }
  return out;
}

export type FlightPassengerRow = {
  first_name: string;
  last_name: string;
  ticket_last4?: string;
  ticket_number?: string;
  seat?: string;
  voiture?: string;
  cabin?: string;
  baggage?: string;
};

function passengerTokens(person: { first_name?: string; last_name?: string }) {
  return `${person.first_name || ""} ${person.last_name || ""}`.trim().split(/\s+/).filter(Boolean).length;
}

function readPassenger(value: unknown): FlightPassengerRow | null {
  if (!value || typeof value !== "object") return null;
  const record = value as {
    first_name?: unknown;
    last_name?: unknown;
    ticket_last4?: unknown;
    ticket_number?: unknown;
    seat?: unknown;
    voiture?: unknown;
    cabin?: unknown;
    classe?: unknown;
    travel_class?: unknown;
    baggage?: unknown;
  };
  const first_name = String(record.first_name || "").trim();
  const last_name = String(record.last_name || "").trim();
  if (!first_name && !last_name) return null;
  const ticket = String(record.ticket_number || "").replace(/\D/g, "");
  const ticket_number = ticket.length === 13 ? ticket : "";
  const seat = String(record.seat || "").trim();
  const voiture = String(record.voiture || "").trim();
  const cabin = String(record.cabin || record.classe || record.travel_class || "").trim();
  const baggage = String(record.baggage || "").replace(/\s+/g, "").toUpperCase();
  const ticket_last4 = ticket_number ? ticket_number.slice(-4) : String(record.ticket_last4 || "").trim();
  return {
    first_name,
    last_name,
    ...(ticket_number ? { ticket_number } : {}),
    ...(ticket_last4 ? { ticket_last4 } : {}),
    ...(seat ? { seat } : {}),
    ...(voiture ? { voiture } : {}),
    ...(cabin ? { cabin } : {}),
    ...(baggage ? { baggage } : {}),
  };
}

function absorbPassenger(current: FlightPassengerRow, incoming: FlightPassengerRow, writeTicket: boolean) {
  const keepIncomingName = passengerTokens(incoming) > passengerTokens(current);
  if (keepIncomingName) {
    current.first_name = incoming.first_name;
    current.last_name = incoming.last_name;
  }
  if (writeTicket && !current.ticket_number && incoming.ticket_number) {
    current.ticket_number = incoming.ticket_number;
    current.ticket_last4 = incoming.ticket_number.slice(-4);
  }
  if (writeTicket && !current.seat && incoming.seat) current.seat = incoming.seat;
  if (!current.voiture && incoming.voiture) current.voiture = incoming.voiture;
  if (!current.cabin && incoming.cabin) current.cabin = incoming.cabin;
  if (!current.baggage && incoming.baggage) current.baggage = incoming.baggage;
}

/**
 * Même personne : le nom le plus complet reste (un reçu ne raccourcit pas un passeport).
 * Le numéro de billet et la place se complètent seulement s’ils manquent.
 */
export function mergeFlightPassengers(
  target: Record<string, unknown> | null | undefined,
  incoming: Record<string, unknown> | null | undefined,
  writeTicket = true
) {
  const targetCard = { kind: "flight", details: target || null, confirmation_ref: typeof target?.pnr === "string" ? target.pnr : null };
  const incomingCard = {
    kind: "flight",
    details: incoming || null,
    confirmation_ref: typeof incoming?.pnr === "string" ? incoming.pnr : null,
  };
  if (flightPnrsConflict(targetCard, incomingCard)) {
    const kept: FlightPassengerRow[] = [];
    const list = Array.isArray(target?.passengers) ? target.passengers : [];
    for (const person of list) {
      const read = readPassenger(person);
      if (!read || passengerIsFareMention(read) || passengerIsTariffNoise(read)) continue;
      kept.push(read);
    }
    return kept;
  }
  const rows: FlightPassengerRow[] = [];
  for (const list of [target?.passengers, incoming?.passengers]) {
    if (!Array.isArray(list)) continue;
    for (const person of list) {
      const read = readPassenger(person);
      if (!read || passengerIsFareMention(read) || passengerIsTariffNoise(read)) continue;
      const hit = rows.find((row) =>
        namesReferToSamePerson(
          { first_name: row.first_name, last_name: row.last_name },
          { first_name: read.first_name, last_name: read.last_name }
        )
      );
      if (!hit) {
        rows.push(read);
        continue;
      }
      absorbPassenger(hit, read, writeTicket);
    }
  }
  return rows;
}

function listedSourceFiles(details?: Record<string, unknown> | null) {
  const names: string[] = [];
  const raw = details?.source_file_name;
  const one = typeof raw === "string" ? raw.trim() : "";
  if (one) names.push(one);
  const many = details?.source_files;
  if (Array.isArray(many)) {
    for (const name of many) {
      if (typeof name === "string" && name.trim()) names.push(name.trim());
    }
  }
  return names;
}

function unionSourceFiles(...groups: (Record<string, unknown> | null | undefined)[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const details of groups) {
    for (const name of listedSourceFiles(details)) {
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

function withFlightSourceFiles<T extends MatchableItem>(item: T): T {
  if ((item.kind || "") !== "flight" || !item.details) return item;
  const files = unionSourceFiles(item.details);
  if (!files.length) return item;
  return { ...item, details: { ...item.details, source_files: files } };
}

type RoomRow = Record<string, unknown>;

function listedTokens(ref: string | null | undefined) {
  const seen = new Set<string>();
  const out: { key: string; raw: string }[] = [];
  for (const raw of String(ref || "").split(/[;,\s/|]+/)) {
    const trimmed = raw.trim();
    const key = norm(trimmed);
    if (key.length < 5 || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, raw: trimmed });
  }
  return out;
}

function roomRows(item: MatchableItem): RoomRow[] {
  const rooms = item.details?.rooms;
  if (!Array.isArray(rooms)) return [];
  return rooms.filter((room): room is RoomRow => Boolean(room) && typeof room === "object");
}

function roomRef(room: RoomRow) {
  return typeof room.confirmation_ref === "string" ? room.confirmation_ref : "";
}

/**
 * Une carte par numéro `…SH…` distinct. Le numéro Little Emperors et la confirmation hôtel
 * de la même chambre restent ensemble. Deux numéros `…SH…` ne se rejoignent jamais.
 */
export function hotelConfirmationGroups(item: MatchableItem): { refs: string[]; rooms: RoomRow[] }[] {
  const rooms = roomRows(item);
  const bookingTokens = listedTokens(item.confirmation_ref);
  const sh = new Map<string, { raw: string; rooms: RoomRow[]; plains: string[] }>();
  const remember = (key: string, raw: string, room?: RoomRow, plain?: string) => {
    const row = sh.get(key) || { raw, rooms: [], plains: [] };
    if (room && !row.rooms.includes(room)) row.rooms.push(room);
    if (plain && !row.plains.includes(plain)) row.plains.push(plain);
    sh.set(key, row);
  };
  for (const token of bookingTokens) {
    if (LE_ROOM_REF.test(token.key)) remember(token.key, token.raw);
  }
  for (const room of rooms) {
    const tokens = listedTokens(roomRef(room));
    const roomSh = tokens.filter((token) => LE_ROOM_REF.test(token.key));
    const plains = tokens.filter((token) => !LE_ROOM_REF.test(token.key));
    for (const token of roomSh) {
      remember(token.key, token.raw, room);
      for (const plain of plains) remember(token.key, token.raw, room, plain.raw);
    }
  }
  const stemOfRoom = (key: string) => [...sh.keys()].some((roomKey) => roomKey.startsWith(key));
  const bookingPlains = bookingTokens.filter((token) => !LE_ROOM_REF.test(token.key) && !stemOfRoom(token.key));
  if (sh.size === 0) {
    const plains = new Map<string, string>();
    for (const token of [...bookingTokens, ...rooms.flatMap((room) => listedTokens(roomRef(room)))]) {
      if (!LE_ROOM_REF.test(token.key)) plains.set(token.key, token.raw);
    }
    if (plains.size <= 1 || rooms.length === 1) return [{ refs: [...plains.values()], rooms }];
    if (!rooms.length) {
      return [...plains.entries()].map(([, raw]) => ({ refs: [raw], rooms: [] }));
    }
    return rooms
      .map((room) => {
        const tokens = listedTokens(roomRef(room)).filter((token) => !LE_ROOM_REF.test(token.key));
        return { room, tokens };
      })
      .filter((row) => row.tokens.length)
      .map((row) => ({ refs: row.tokens.map((token) => token.raw), rooms: [row.room] }));
  }
  if (sh.size === 1) {
    const only = [...sh.values()][0];
    return [{
      refs: [only.raw, ...only.plains, ...bookingPlains.map((token) => token.raw)],
      rooms: only.rooms.length ? only.rooms : rooms,
    }];
  }
  return [...sh.values()].map((row) => ({
    refs: [row.raw, ...row.plains],
    rooms: row.rooms,
  }));
}

/** Une réservation dont les numéros diffèrent devient une carte par numéro. */
export function expandDistinctHotelCards<T extends MatchableItem>(items: T[]): T[] {
  const out: T[] = [];
  for (const item of items) {
    if ((item.kind || "") !== "hotel") {
      out.push(item);
      continue;
    }
    const groups = hotelConfirmationGroups(item);
    if (groups.length <= 1) {
      out.push(item);
      continue;
    }
    groups.forEach((group, index) => {
      const details = { ...(item.details || {}) };
      if (group.rooms.length) details.rooms = group.rooms;
      if (index > 0) {
        delete details.supplier_net;
        delete details.supplier_net_eur;
        delete details.document_amount;
      }
      const clone = {
        ...item,
        confirmation_ref: group.refs.filter(Boolean).join(";") || item.confirmation_ref,
        details,
      };
      if (index > 0 && "amount" in clone) (clone as { amount?: number | null }).amount = null;
      out.push(clone);
    });
  }
  return out;
}

export const HOTEL_CONFIRMATION_GAP =
  "Le document cite plusieurs confirmations d’hôtel distinctes, et il manque des cartes. À vérifier avant de montrer au client.";

/** Cartes attendues : un numéro `…SH…` par carte, une confirmation hôtel liée à ce numéro ne compte pas en plus. */
export function distinctHotelBookingCount(items: MatchableItem[]) {
  const hotels = expandDistinctHotelCards(items).filter((item) => (item.kind || "") === "hotel");
  const roomIndexes = hotels
    .map((item, index) => (leRoomTokens(item.confirmation_ref).length ? index : -1))
    .filter((index) => index >= 0);
  const paired = new Set<number>();
  let count = 0;
  for (const index of roomIndexes) {
    count += 1;
    const plain = hotels.findIndex(
      (item, other) => other !== index && !paired.has(other) && hotelLinkedRoom(hotels[index], item)
    );
    if (plain >= 0) paired.add(plain);
  }
  hotels.forEach((item, index) => {
    if (roomIndexes.includes(index) || paired.has(index)) return;
    if (hotelRefTokens(item.confirmation_ref).length || day(item.start_at)) count += 1;
  });
  return count;
}

/** Moins de cartes que de confirmations distinctes : l’écart reste visible. */
export function flagMissingHotelCards<T extends MatchableItem>(source: T[], produced: T[]): T[] {
  const expected = distinctHotelBookingCount(source);
  const cards = produced.filter((item) => (item.kind || "") === "hotel").length;
  if (expected < 2 || cards >= expected) return produced;
  return produced.map((item) => {
    if ((item.kind || "") !== "hotel") return item;
    const details = { ...(item.details || {}) };
    const current = typeof details.review_reason === "string" ? details.review_reason.trim() : "";
    return snapshotReview({
      ...item,
      details: {
        ...details,
        needs_review: true,
        review_reason: current || HOTEL_CONFIRMATION_GAP,
      },
    });
  });
}

/**
 * Numéro Little Emperors et confirmation hôtel de la même chambre, dans la même source.
 * Deux numéros `…SH…` ne passent jamais ici.
 */
function hotelLinkedRoom(current: MatchableItem, incoming: MatchableItem) {
  if ((current.kind || "") !== "hotel" || (incoming.kind || "") !== "hotel") return false;
  const leftStart = day(current.start_at);
  const rightStart = day(incoming.start_at);
  if (!leftStart || !rightStart || leftStart !== rightStart) return false;
  const leftEnd = day(current.end_at) || leftStart;
  const rightEnd = day(incoming.end_at) || rightStart;
  if (leftEnd !== rightEnd) return false;
  const left = hotelRefTokens(current.confirmation_ref);
  const right = hotelRefTokens(incoming.confirmation_ref);
  if (!left.length || !right.length) return false;
  const leftRooms = left.filter((token) => LE_ROOM_REF.test(token));
  const rightRooms = right.filter((token) => LE_ROOM_REF.test(token));
  if (leftRooms.length && rightRooms.length) return false;
  const leftPlain = left.filter((token) => !LE_ROOM_REF.test(token) && !leftRooms.some((room) => room.startsWith(token)));
  const rightPlain = right.filter((token) => !LE_ROOM_REF.test(token) && !rightRooms.some((room) => room.startsWith(token)));
  const leftIsRoom = leftRooms.length === 1 && leftPlain.length === 0;
  const rightIsRoom = rightRooms.length === 1 && rightPlain.length === 0;
  const leftIsPlain = leftRooms.length === 0 && leftPlain.length === 1;
  const rightIsPlain = rightRooms.length === 0 && rightPlain.length === 1;
  if (!((leftIsRoom && rightIsPlain) || (rightIsRoom && leftIsPlain))) return false;
  const leftNames = hotelLabels(current);
  const rightNames = hotelLabels(incoming);
  if (leftNames.length && rightNames.length && !hotelsShareName(current, incoming) && !hotelNamesAgree(current, incoming)) {
    return false;
  }
  return true;
}

/** Un e-ticket par passager → une carte vol. Une confirmation d’hôtel exacte → une carte. */
export function mergeExtractItems<T extends MatchableItem>(items: T[]): T[] {
  const source = expandDistinctHotelCards(items);
  const out: T[] = [];
  for (const item of source) {
    const linked = out.find((row) => hotelLinkedRoom(row, item)) || null;
    const hit = findMatchingItem(out, item) || linked || foldHollowHotel(out, item);
    if (!hit || ((item.kind || "") === "flight" && flightPnrsConflict(hit, item))) {
      out.push(withFlightSourceFiles({
        ...item,
        details: item.details ? { ...item.details } : item.details,
      }));
      continue;
    }
    hit.supplier = fillEmpty(hit.supplier, item.supplier);
    hit.start_at = fillEmpty(hit.start_at, item.start_at);
    hit.end_at = fillEmpty(hit.end_at, item.end_at);
    hit.title = (hit.kind || "") === "flight" ? preferFlightTitle(hit.title, item.title) : fillEmpty(hit.title, item.title);
    if ((hit.kind || "") === "hotel") {
      hit.confirmation_ref = mergeHotelConfirmation(
        hit.confirmation_ref,
        item.confirmation_ref
      );
    } else {
      hit.confirmation_ref = fillEmpty(hit.confirmation_ref, item.confirmation_ref);
    }
    const sourceFiles = (hit.kind || "") === "flight" ? unionSourceFiles(hit.details, item.details) : [];
    const keptTicketCount = hit.details?.ticket_count;
    hit.details = mergeDetails(hit.details, item.details);
    if ((hit.kind || "") === "flight" && hit.details) {
      const tax = hit.details.tax_currency || item.details?.tax_currency;
      if (tax === "EUR") hit.details.document_currency = "EUR";
      if (!hit.details.duration && item.details?.duration) hit.details.duration = item.details.duration;
      const baggage = preferBaggage(hit.details.baggage, item.details?.baggage);
      if (baggage) hit.details.baggage = baggage;
    }
    if ((hit.kind || "") === "flight" || (hit.kind || "") === "rail") {
      const passengers = mergeFlightPassengers(hit.details, item.details);
      const rail = (hit.kind || "") === "rail";
      const numbers = rail ? [] : realTicketList(passengers);
      hit.details = {
        ...(hit.details || {}),
        ...(passengers.length
          ? {
              passengers,
              ...(rail ? {} : numbers.length ? { ticket_numbers: numbers } : {}),
            }
          : {}),
        ...(sourceFiles.length ? { source_files: sourceFiles } : {}),
      };
      preserveManualTicketCount(hit.details, { ticket_count: keptTicketCount });
    }
  }
  return flagMissingHotelCards(items, dropUndatedFlightDuplicates(out));
}

/** Un vol sans date qui répète un segment daté du même numéro est retiré. */
function dropUndatedFlightDuplicates<T extends MatchableItem>(items: T[]): T[] {
  return items.filter((item, index) => {
    if ((item.kind || "") !== "flight" || day(item.start_at)) return true;
    const number = detail(item, "flight_number");
    if (!number) return true;
    return !items.some(
      (other, otherIndex) =>
        otherIndex !== index &&
        (other.kind || "") === "flight" &&
        Boolean(day(other.start_at)) &&
        flightNumbersAlign(number, detail(other, "flight_number"))
    );
  });
}

function positiveDocumentAmount(details?: Record<string, unknown> | null): number | null {
  const raw = details?.document_amount;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === "string") {
    const parsed = Number(raw.replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/**
 * Même référence, même total imprimé sur chaque segment : c’est le total du billet, une seule fois.
 * Deux montants différents restent, chacun sur son segment.
 */
export function collapseSharedTicketPrice<T extends MatchableItem>(items: T[]): T[] {
  const groups = new Map<string, number[]>();
  items.forEach((item, index) => {
    const kind = item.kind || "";
    if (kind !== "flight" && kind !== "rail") return;
    const ref = norm(item.confirmation_ref);
    if (!ref) return;
    const list = groups.get(ref) || [];
    list.push(index);
    groups.set(ref, list);
  });
  const next = items.map((item) => ({
    ...item,
    details: item.details ? { ...item.details } : item.details,
  }));
  for (const indexes of groups.values()) {
    if (indexes.length < 2) continue;
    const amounts = indexes.map((index) => positiveDocumentAmount(next[index].details));
    const present = amounts.filter((amount): amount is number => amount != null);
    if (present.length < 2) continue;
    const first = present[0];
    if (!present.every((amount) => Math.abs(amount - first) < 0.01)) continue;
    const ordered = [...indexes].sort((a, b) =>
      String(next[a].start_at || "").localeCompare(String(next[b].start_at || ""))
    );
    for (const index of ordered.slice(1)) {
      const details = next[index].details;
      if (!details || positiveDocumentAmount(details) == null) continue;
      const rest = { ...details };
      delete rest.document_amount;
      next[index].details = rest;
    }
  }
  return next;
}

function hasReservationNumber(item: MatchableItem) {
  return Boolean((item.confirmation_ref || "").trim() || detail(item, "pnr").trim());
}

/** Étape du bon type, sans PNR ni numéro de vol : le mail peut la remplir. */
export function isBlankStep(item: MatchableItem) {
  if (hasReservationNumber(item)) return false;
  if ((item.kind || "") === "flight" && detail(item, "flight_number").trim()) return false;
  return true;
}

function datesOverlap(current: MatchableItem, incoming: MatchableItem) {
  const start = day(current.start_at);
  const end = day(current.end_at) || start;
  const otherStart = day(incoming.start_at);
  const otherEnd = day(incoming.end_at) || otherStart;
  if (!start || !otherStart) return false;
  return start <= otherEnd && otherStart <= end;
}

function destinationToken(item: MatchableItem) {
  if ((item.kind || "") === "flight") {
    return norm(detail(item, "to") || detail(item, "city_to"));
  }
  return norm(detail(item, "city") || detail(item, "hotel_name") || item.title);
}

function sameDestination(current: MatchableItem, incoming: MatchableItem) {
  const left = destinationToken(current);
  const right = destinationToken(incoming);
  if (left.length < 3 || right.length < 3) return false;
  return left === right || left.includes(right) || right.includes(left);
}

/**
 * Une étape vide du même type : dates qui se croisent, ou la même destination.
 * Plusieurs candidats : la plus tôt dont les dates se croisent, sinon la plus tôt.
 */
export function findBlankStep<T extends MatchableItem>(existing: T[], incoming: MatchableItem): T | null {
  const kind = incoming.kind || "";
  if (!kind) return null;
  const hits = existing.filter((row) => {
    if ((row.kind || "") !== kind || !isBlankStep(row)) return false;
    return datesOverlap(row, incoming) || sameDestination(row, incoming);
  });
  if (!hits.length) return null;
  const overlapping = hits.filter((row) => datesOverlap(row, incoming));
  const pool = overlapping.length ? overlapping : hits;
  return [...pool].sort((a, b) => String(a.start_at || "").localeCompare(String(b.start_at || "")))[0];
}
