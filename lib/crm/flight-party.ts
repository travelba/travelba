import type { SupabaseClient } from "@supabase/supabase-js";
import { shownPersonName } from "./identity";
import { flightNumberParts, flightNumbersAlign, type MatchableItem } from "./item-match";
import { isPlaceholderTraveler, namesReferToSamePerson, type PersonName } from "./person-match";
import { passengerIsInvented, ticketNumberDigits } from "./ticket-party";

/**
 * Un e-ticket Air France (et d’autres) nomme le passager sur l’e-mail,
 * pas sur la carte vol. Plusieurs billets du même trajet doivent apparaître ensemble.
 * Le passeport n’entre pas dans cette lecture.
 */

export type FlightPartyPerson = {
  first_name?: string | null;
  last_name?: string | null;
  cabin?: string | null;
  seat?: string | null;
  ticket_number?: string | null;
};

export type FlightPartySource = {
  passengers: FlightPartyPerson[];
  pnr?: string | null;
  flightNumber?: string | null;
  from?: string | null;
  to?: string | null;
  day?: string | null;
  cabin?: string | null;
  seat?: string | null;
  ticketNumber?: string | null;
};

type StoredPerson = {
  first_name: string;
  last_name: string;
  cabin: string;
  seat: string;
  ticket_number: string;
};

const PNR_TOKEN = /^[A-Z0-9]{5,8}$/;
const NOT_A_PERSON = new Set([
  "flt",
  "end",
  "cancellation",
  "reroute",
  "cancel",
  "refund",
  "tarif",
  "class",
  "classe",
  "economy",
  "economique",
  "monsieur",
  "madame",
  "mme",
  "mr",
  "mrs",
  "miss",
]);

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function dayOf(value: string | null | undefined) {
  const raw = text(value);
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : "";
}

function foldCode(value: string) {
  return value.trim().toUpperCase();
}

function pnrTokens(raw: string) {
  const out = new Set<string>();
  for (const part of raw.split(/[^A-Za-z0-9]+/)) {
    const token = foldCode(part);
    if (PNR_TOKEN.test(token) && !/^\d{8}$/.test(token)) out.add(token);
  }
  return out;
}

function asPerson(row: FlightPartyPerson): PersonName {
  return { first_name: text(row.first_name) || null, last_name: text(row.last_name) || null };
}

function readPeople(value: unknown): FlightPartyPerson[] {
  if (!Array.isArray(value)) return [];
  const people: FlightPartyPerson[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const record = row as FlightPartyPerson & { classe?: unknown; siege?: unknown; place?: unknown };
    const first = text(record.first_name);
    const last = text(record.last_name);
    if (!first && !last) continue;
    if (isPlaceholderTraveler(first, last)) continue;
    const ticket = ticketNumberDigits(record.ticket_number);
    people.push({
      first_name: first || null,
      last_name: last || null,
      cabin: text(record.cabin) || text(record.classe) || null,
      seat: text(record.seat) || text(record.siege) || text(record.place) || null,
      ticket_number: ticket || null,
    });
  }
  return people;
}

function cardCabin(details: Record<string, unknown>) {
  return text(details.cabin) || text(details.classe) || text(details.travel_class);
}

function cardSeat(details: Record<string, unknown>) {
  return text(details.seat) || text(details.siege) || text(details.place);
}

/**
 * Le billet couvre ce vol : même date, et même numéro de vol.
 * Sans numéro, le même trajet et le même PNR quand les deux l’ont.
 * L’ordre d’arrivée des mails ne change rien : deux PNR du même vol le même jour se rejoignent.
 */
export function flightPartyCovers(flight: MatchableItem, source: FlightPartySource) {
  const details = flight.details || {};
  const flightDay = dayOf(flight.start_at);
  if (!source.day || !flightDay || source.day !== flightDay) return false;
  if (flightNumbersAlign(text(details.flight_number), source.flightNumber)) return true;
  const from = foldCode(text(details.from));
  const to = foldCode(text(details.to));
  const routeHit = Boolean(
    source.from && source.to && from && to && foldCode(source.from) === from && foldCode(source.to) === to
  );
  if (!routeHit) return false;
  const flightPnrs = pnrTokens(`${flight.confirmation_ref || ""} ${text(details.pnr)}`);
  const sourcePnrs = pnrTokens(source.pnr || "");
  if (flightPnrs.size && sourcePnrs.size) {
    for (const token of sourcePnrs) {
      if (flightPnrs.has(token)) return true;
    }
    return false;
  }
  return true;
}

function fillBlank(current: StoredPerson, incoming: StoredPerson) {
  if (!current.cabin && incoming.cabin) current.cabin = incoming.cabin;
  if (!current.seat && incoming.seat) current.seat = incoming.seat;
  if (!current.ticket_number && incoming.ticket_number) current.ticket_number = incoming.ticket_number;
  const currentTokens = `${current.first_name} ${current.last_name}`.trim().split(/\s+/).filter(Boolean).length;
  const nextTokens = `${incoming.first_name} ${incoming.last_name}`.trim().split(/\s+/).filter(Boolean).length;
  if (nextTokens > currentTokens) {
    current.first_name = incoming.first_name;
    current.last_name = incoming.last_name;
  }
}

function personToken(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

/** Un code compagnie, un titre ou un mot de mail n’est pas un passager à ajouter. */
function rejectIncomingPassenger(person: FlightPartyPerson, source: FlightPartySource) {
  const first = text(person.first_name);
  const last = text(person.last_name);
  if (!first || !last) return true;
  const firstToken = personToken(first);
  const lastToken = personToken(last);
  if (!firstToken || !lastToken) return true;
  if (NOT_A_PERSON.has(firstToken) || NOT_A_PERSON.has(lastToken)) return true;
  if (/(mr|mme|mrs)$/.test(firstToken) && firstToken.length > 3) return true;
  const airlines = new Set<string>();
  const prefix = flightNumberParts(source.flightNumber)?.prefix || "";
  if (prefix.length === 2) airlines.add(prefix);
  return passengerIsInvented({ first_name: first, last_name: last }, pnrTokens(source.pnr || ""), airlines);
}

function addPerson(rows: StoredPerson[], person: FlightPartyPerson, cabin: string, seat: string, ticket: string, alone: boolean) {
  const name = asPerson(person);
  if (!name.first_name && !name.last_name) return;
  if (isPlaceholderTraveler(name.first_name, name.last_name)) return;
  const incoming: StoredPerson = {
    first_name: name.first_name || "",
    last_name: name.last_name || "",
    cabin: text(person.cabin) || cabin,
    seat: text(person.seat) || (alone ? seat : ""),
    ticket_number: ticketNumberDigits(person.ticket_number) || (alone ? ticketNumberDigits(ticket) : ""),
  };
  const hit = rows.find((row) => namesReferToSamePerson(row, incoming));
  if (!hit) {
    rows.push(incoming);
    return;
  }
  fillBlank(hit, incoming);
}

function partyRevised(details: Record<string, unknown>) {
  return details.passengers_revised === true;
}

/**
 * Passagers à montrer sur cette carte.
 * Ceux déjà écrits sur la carte, puis chaque billet du dossier qui couvre ce vol.
 * Une liste révisée par une confirmation plus récente n’est pas réouverte.
 */
export function flightPassengerRows(flight: MatchableItem, sources: FlightPartySource[]): StoredPerson[] {
  const details = flight.details || {};
  const onCard = readPeople(details.passengers);
  const cabin = cardCabin(details);
  const seat = cardSeat(details);
  const ticket = ticketNumberDigits(details.ticket_number);
  const rows: StoredPerson[] = [];
  for (const person of onCard) addPerson(rows, person, cabin, seat, ticket, onCard.length === 1);
  if (partyRevised(details)) return rows;
  for (const source of sources) {
    if (!source.passengers.length || !flightPartyCovers(flight, source)) continue;
    const alone = source.passengers.filter((person) => !rejectIncomingPassenger(person, source)).length === 1;
    for (const person of source.passengers) {
      if (rejectIncomingPassenger(person, source)) continue;
      addPerson(rows, person, text(source.cabin), text(source.seat), text(source.ticketNumber), alone);
    }
  }
  return rows;
}

export function flightPassengerDetails(flight: MatchableItem, sources: FlightPartySource[]) {
  const details = { ...(flight.details || {}) };
  const rows = flightPassengerRows(flight, sources);
  if (!rows.length) return details;
  details.passengers = rows.map((person) => {
    const row: Record<string, string> = { first_name: person.first_name, last_name: person.last_name };
    if (person.cabin) row.cabin = person.cabin;
    if (person.seat) row.seat = person.seat;
    if (person.ticket_number) row.ticket_number = person.ticket_number;
    return row;
  });
  return details;
}

export function withFlightPartyPassengers<T extends MatchableItem>(items: T[], sources: FlightPartySource[] | null): T[] {
  if (!sources) return items;
  return items.map((item) => {
    if ((item.kind || "") !== "flight") return item;
    return { ...item, details: flightPassengerDetails(item, sources) };
  });
}

/** Voyageurs du dossier absents de tout billet de ce vol. Ils ne sont pas montrés comme présents. */
export function missingFlightTicketNames(
  travelers: { first_name?: string | null; last_name?: string | null }[],
  passengers: { first_name?: string | null; last_name?: string | null }[]
) {
  const names: string[] = [];
  for (const traveler of travelers) {
    const person = { first_name: text(traveler.first_name) || null, last_name: text(traveler.last_name) || null };
    if (!person.first_name && !person.last_name) continue;
    if (isPlaceholderTraveler(person.first_name, person.last_name)) continue;
    const present = passengers.some((row) =>
      namesReferToSamePerson(person, { first_name: text(row.first_name) || null, last_name: text(row.last_name) || null })
    );
    if (present) continue;
    const name = shownPersonName(person);
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/** Un e-mail déjà rattaché : un passage par trajet, le voyageur du mail si le trajet ne le nomme pas. */
export function flightPartySourcesFromExtract(extract: unknown): FlightPartySource[] {
  if (!extract || typeof extract !== "object" || Array.isArray(extract)) return [];
  const raw = extract as { travelers?: unknown; items?: unknown };
  const travelers = readPeople(raw.travelers);
  const items = Array.isArray(raw.items) ? raw.items : [];
  const sources: FlightPartySource[] = [];
  for (const value of items) {
    if (!value || typeof value !== "object") continue;
    const item = value as MatchableItem;
    if ((item.kind || "") !== "flight") continue;
    const details = item.details || {};
    const revisedEmpty =
      details.passengers_revised === true && Array.isArray(details.passengers) && details.passengers.length === 0;
    const onItem = revisedEmpty ? [] : readPeople(details.passengers);
    const passengers = onItem.length ? onItem : revisedEmpty ? [] : travelers;
    if (!passengers.length) continue;
    sources.push({
      passengers,
      pnr: text(item.confirmation_ref) || text(details.pnr) || null,
      flightNumber: text(details.flight_number) || null,
      from: text(details.from) || null,
      to: text(details.to) || null,
      day: dayOf(item.start_at) || null,
      cabin: cardCabin(details) || null,
      seat: cardSeat(details) || null,
      ticketNumber: ticketNumberDigits(details.ticket_number) || null,
    });
  }
  return sources;
}

export function flightPartySourcesFromExtracts(extracts: unknown[]) {
  return extracts.flatMap((extract) => flightPartySourcesFromExtract(extract));
}

export type FlightPartyRepair = {
  id: string;
  details: Record<string, unknown>;
  added: number;
};

/**
 * Passagers à écrire sur les cartes. Seulement les personnes qui manquent.
 * Le prix, le nombre de billets vendus et la visibilité ne sont pas dans ce plan.
 * Une liste déjà révisée par une confirmation n’est pas rouverte.
 */
export function planFlightPartyRepair(
  flights: (MatchableItem & { id?: string | null; lifecycle?: string | null })[],
  sources: FlightPartySource[]
): FlightPartyRepair[] {
  const plan: FlightPartyRepair[] = [];
  for (const flight of flights) {
    if ((flight.kind || "") !== "flight" || !flight.id) continue;
    if (flight.lifecycle === "cancelled" || flight.lifecycle === "superseded") continue;
    const before = readPeople(flight.details?.passengers);
    const after = flightPassengerRows(flight, sources);
    const added = after.filter((person) => !before.some((row) => namesReferToSamePerson(asPerson(row), asPerson(person)))).length;
    if (!added) continue;
    plan.push({ id: flight.id, details: flightPassengerDetails(flight, sources), added });
  }
  return plan;
}

export type FlightPartyShortfall = {
  stored: number;
  ticketed: number;
  missing: string[];
  reason: string;
};

/**
 * La carte a moins de passagers que de voyageurs du dossier qui ont un billet pour ce vol.
 * La raison nomme l’écart. Elle ne contient pas de numéro de billet.
 */
export function flightPartyShortfall(
  flight: MatchableItem,
  sources: FlightPartySource[],
  travelers: { first_name?: string | null; last_name?: string | null }[]
): FlightPartyShortfall | null {
  const covering = sources.filter((source) => source.passengers.length && flightPartyCovers(flight, source));
  const ticketed: string[] = [];
  for (const traveler of travelers) {
    const person = { first_name: text(traveler.first_name) || null, last_name: text(traveler.last_name) || null };
    if (!person.first_name && !person.last_name) continue;
    if (isPlaceholderTraveler(person.first_name, person.last_name)) continue;
    const onTicket = covering.some((source) =>
      source.passengers.some((row) => namesReferToSamePerson(person, asPerson(row)))
    );
    if (!onTicket) continue;
    const name = shownPersonName(person);
    if (name && !ticketed.includes(name)) ticketed.push(name);
  }
  if (!ticketed.length) return null;
  const stored = readPeople(flight.details?.passengers);
  const missing = ticketed.filter(
    (name) => !stored.some((row) => namesReferToSamePerson(asPerson(row), { first_name: name.split(" ")[0] || null, last_name: name.split(" ").slice(1).join(" ") || null }) || shownPersonName(asPerson(row)) === name)
  );
  const present = ticketed.length - missing.length;
  if (present >= ticketed.length) return null;
  const cardCount = stored.length;
  const reason = `La carte liste ${cardCount} passager${cardCount > 1 ? "s" : ""}, mais ${ticketed.length} voyageur${ticketed.length > 1 ? "s" : ""} du dossier ${ticketed.length > 1 ? "ont" : "a"} un billet pour ce vol${missing.length ? ` : ${missing.join(", ")}` : ""}.`;
  return { stored: cardCount, ticketed: ticketed.length, missing, reason };
}

/**
 * Recopie sur chaque vol les passagers des mails déjà rattachés.
 * Même vol, même date. Aucun doublon. Le prix et la visibilité ne bougent pas.
 */
export async function syncAttachedFlightParty(db: SupabaseClient, bookingId: string) {
  const [{ data, error }, sources] = await Promise.all([
    db
      .from("crm_booking_items")
      .select("id, kind, confirmation_ref, start_at, details, lifecycle")
      .eq("booking_id", bookingId),
    loadFlightPartySources(db, bookingId),
  ]);
  if (error || !sources) return { updated: 0, added: 0 };
  const plan = planFlightPartyRepair((data || []) as (MatchableItem & { id: string; lifecycle?: string | null })[], sources);
  let added = 0;
  for (const row of plan) {
    const { error: writeError } = await db.from("crm_booking_items").update({ details: row.details }).eq("id", row.id);
    if (writeError) throw new Error("Passagers du vol non enregistrés.");
    added += row.added;
  }
  return { updated: plan.length, added };
}

/** Extraits des mails déjà déposés sur le dossier. Null si la lecture échoue : on n’invente pas un billet manquant. */
export async function loadFlightPartySources(db: SupabaseClient, bookingId: string): Promise<FlightPartySource[] | null> {
  const { data, error } = await db
    .from("crm_email_ingest")
    .select("extract")
    .eq("created_booking_id", bookingId)
    .eq("status", "attached")
    .limit(400);
  if (error) return null;
  return flightPartySourcesFromExtracts((data || []).map((row) => (row as { extract?: unknown }).extract));
}
