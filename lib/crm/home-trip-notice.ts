import { civilClock, departureTimezone, flightDepartureInstant, localCivilStamp, timezoneForIata } from "@/lib/crm/airport-time";
import { addIsoDays } from "@/lib/crm/dates";
import { flightClockLabel, flightRouteLabel } from "@/lib/crm/flight-watch";

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

export type DepartureLead = "today" | "tomorrow" | "later" | "past" | "unknown";

export type HomeFlight = {
  bookingId: string;
  reference: string;
  startAt: string | null;
  endAt: string | null;
  details: Record<string, unknown>;
  /** Date de fin du dossier, si le dernier vol n’a pas d’arrivée. */
  endsOn?: string | null;
};

export type HomeTransfer = {
  bookingId: string;
  title: string;
  startAt: string | null;
};

export type HomeTripNotice = {
  bookingId: string;
  title: string;
  body: string;
  url: string;
};

type FlightFacts = {
  instant: number | null;
  localDay: string;
  zone: string;
  today: string;
  tomorrow: string;
  lead: DepartureLead;
};

function clean(value: string, max = 180) {
  return value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function civilToday(now: Date, timeZone: string) {
  const zone = timeZone.includes("/") ? timeZone : "Europe/Paris";
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Paris",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  }
}

function mergedDetails(
  details: Record<string, unknown> | null | undefined,
  fallback?: { origin?: string; zone?: string | null }
) {
  const source = details || {};
  const from = typeof source.from === "string" && source.from.trim() ? source.from : fallback?.origin || "";
  const stored = typeof source.departure_timezone === "string" ? source.departure_timezone : "";
  const zone = stored.includes("/") ? stored : fallback?.zone || "";
  return {
    ...source,
    ...(from ? { from } : {}),
    ...(zone ? { departure_timezone: zone } : {}),
  };
}

/** Jour civil et instant réel du départ, dans le fuseau de l’aéroport. */
export function departureFacts(
  startAt: string | null,
  details: Record<string, unknown> | null | undefined,
  now: Date,
  fallback?: { origin?: string; zone?: string | null }
): FlightFacts {
  const row = mergedDetails(details, fallback);
  const instantDate = flightDepartureInstant(startAt, row);
  const instant = instantDate ? instantDate.getTime() : null;
  const localDay = civilClock(startAt)?.slice(0, 10) || "";
  const zone = departureTimezone(row) || "Europe/Paris";
  const today = civilToday(now, zone);
  const tomorrow = addIsoDays(today, 1);
  let lead: DepartureLead = "unknown";
  if (instant == null || !localDay) lead = "unknown";
  else if (instant <= now.getTime()) lead = "past";
  else if (localDay === today) lead = "today";
  else if (localDay === tomorrow) lead = "tomorrow";
  else if (localDay > tomorrow) lead = "later";
  else lead = "today";
  return { instant, localDay, zone, today, tomorrow, lead };
}

export function departureLead(
  startAt: string | null,
  details: Record<string, unknown> | null | undefined,
  now: Date,
  fallback?: { origin?: string; zone?: string | null }
): DepartureLead {
  return departureFacts(startAt, details, now, fallback).lead;
}

function longDay(day: string) {
  const match = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return "";
  return `${Number(match[3])} ${month}`;
}

function whenClause(day: string, today: string, tomorrow: string) {
  if (day === today) return "aujourd’hui";
  if (day === tomorrow) return "demain";
  const label = longDay(day);
  return label ? `le ${label}` : "";
}

function stayUrl(reference: string) {
  return /^[A-Za-z0-9-]{4,40}$/.test(reference) ? `/mon-compte/reservations/${reference}` : "/mon-compte";
}

function iata(details: Record<string, unknown>, key: string) {
  const value = details[key];
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function arrivalInstant(endAt: string | null, details: Record<string, unknown>) {
  if (!endAt) return null;
  const stored = typeof details.arrival_timezone === "string" ? details.arrival_timezone : "";
  const zone = (stored.includes("/") ? stored : null) || timezoneForIata(iata(details, "to"));
  const stamped = zone ? localCivilStamp(endAt, zone) : civilClock(endAt);
  if (stamped && /[+-]\d{2}:\d{2}$/.test(stamped)) {
    const parsed = Date.parse(stamped);
    if (Number.isFinite(parsed)) return parsed;
  }
  const parsed = Date.parse(endAt);
  return Number.isFinite(parsed) ? parsed : null;
}

function endOfCivilDay(day: string | null | undefined) {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const stamped = localCivilStamp(`${day}T23:59:59`, "Europe/Paris");
  if (!stamped) return null;
  const parsed = Date.parse(stamped);
  return Number.isFinite(parsed) ? parsed : null;
}

function transferSentence(transfers: HomeTransfer[] | undefined, bookingId: string, day: string) {
  if (!transfers?.length || !day) return "";
  const previous = addIsoDays(day, -1);
  const row = transfers.find((item) => {
    if (item.bookingId !== bookingId) return false;
    const when = civilClock(item.startAt)?.slice(0, 10) || (item.startAt || "").slice(0, 10);
    return when === day || when === previous;
  });
  if (!row) return "";
  const title = clean(row.title, 60);
  if (!title) return "";
  const clock = flightClockLabel(row.startAt);
  return clock ? `Le transfert ${title} est à ${clock}.` : `Un transfert est prévu : ${title}.`;
}

type Prepared = {
  bookingId: string;
  reference: string;
  details: Record<string, unknown>;
  startAt: string | null;
  endAt: string | null;
  endsOn: string | null;
  departMs: number;
  arriveMs: number | null;
  facts: FlightFacts;
};

function prepare(flight: HomeFlight, now: Date): Prepared | null {
  const facts = departureFacts(flight.startAt, flight.details, now);
  if (facts.instant == null) return null;
  return {
    bookingId: flight.bookingId,
    reference: flight.reference,
    details: flight.details || {},
    startAt: flight.startAt,
    endAt: flight.endAt,
    endsOn: flight.endsOn || null,
    departMs: facts.instant,
    arriveMs: arrivalInstant(flight.endAt, flight.details || {}),
    facts,
  };
}

function tripEnd(flights: Prepared[]) {
  const last = flights[flights.length - 1];
  if (!last) return null;
  return last.arriveMs ?? endOfCivilDay(last.endsOn);
}

/**
 * Carte « Pour votre voyage ».
 * Demain et aujourd’hui comparent le jour civil de l’aéroport de départ à l’instant réel.
 * Un vol déjà parti ne dit jamais « Départ demain ».
 * Entre le premier départ et la dernière arrivée : « Voyage en cours ».
 */
export function homeTripNotice(input: {
  now: Date;
  flights: HomeFlight[];
  transfers?: HomeTransfer[];
}): HomeTripNotice | null {
  const groups = new Map<string, Prepared[]>();
  for (const flight of input.flights) {
    const row = prepare(flight, input.now);
    if (!row) continue;
    const list = groups.get(row.bookingId) || [];
    list.push(row);
    groups.set(row.bookingId, list);
  }

  let ongoing: Prepared[] | null = null;
  let upcoming: Prepared[] | null = null;
  for (const list of groups.values()) {
    list.sort((a, b) => a.departMs - b.departMs || (a.startAt || "").localeCompare(b.startAt || ""));
    const first = list[0];
    if (!first) continue;
    const end = tripEnd(list);
    const nowMs = input.now.getTime();
    if (first.departMs <= nowMs && (end == null || end > nowMs)) {
      if (!ongoing || first.departMs > ongoing[0].departMs) ongoing = list;
      continue;
    }
    if (first.departMs > nowMs) {
      const lead = first.facts.lead;
      if (lead !== "today" && lead !== "tomorrow") continue;
      if (!upcoming || first.departMs < upcoming[0].departMs) upcoming = list;
    }
  }

  if (ongoing) return ongoingCard(ongoing, input.now);
  if (upcoming) return upcomingCard(upcoming[0], input.transfers);
  return null;
}

function upcomingCard(flight: Prepared, transfers: HomeTransfer[] | undefined): HomeTripNotice | null {
  const route = flightRouteLabel(flight.details);
  const today = flight.facts.lead === "today";
  const lead = route
    ? `Votre départ ${route} est ${today ? "aujourd’hui" : "demain"}.`
    : `Votre départ est ${today ? "aujourd’hui" : "demain"}.`;
  const transfer = transferSentence(transfers, flight.bookingId, flight.facts.localDay);
  return {
    bookingId: flight.bookingId,
    title: today ? "Départ aujourd’hui" : "Départ demain",
    body: clean(transfer ? `${lead} ${transfer}` : lead),
    url: stayUrl(flight.reference),
  };
}

function ongoingCard(flights: Prepared[], now: Date): HomeTripNotice | null {
  const first = flights[0];
  if (!first) return null;
  const nowMs = now.getTime();
  const next = flights.find((flight) => flight.departMs > nowMs) || null;
  const home = iata(first.details, "from");
  let body = "Votre séjour est en cours.";
  if (next) {
    const clause = whenClause(next.facts.localDay, next.facts.today, next.facts.tomorrow);
    const route = flightRouteLabel(next.details);
    const retour = Boolean(home) && iata(next.details, "to") === home && next !== first;
    const label = retour ? "Votre retour" : "Votre prochain vol";
    if (clause) body = route ? `${label} ${route} est ${clause}.` : `${label} est ${clause}.`;
  } else {
    const last = flights[flights.length - 1];
    const arrivalDay = civilClock(last?.endAt)?.slice(0, 10) || "";
    const zone = timezoneForIata(iata(last?.details || {}, "to")) || "Europe/Paris";
    const today = civilToday(now, zone);
    const clause = whenClause(arrivalDay, today, addIsoDays(today, 1));
    const route = flightRouteLabel(last?.details || {});
    if (clause && route) body = `Votre vol ${route} atterrit ${clause}.`;
    else if (clause) body = `Votre arrivée est ${clause}.`;
  }
  return {
    bookingId: first.bookingId,
    title: "Voyage en cours",
    body: clean(body),
    url: stayUrl(first.reference),
  };
}

function isDepartureNotice(notice: { title: string; idempotencyKey?: string | null }) {
  const title = notice.title.replace(/’/g, "'");
  if (title === "Départ demain" || title === "Départ aujourd'hui") return true;
  if (/^Départ dans \d+ jours?$/.test(title)) return true;
  return (notice.idempotencyKey || "").startsWith("travel:depart:");
}

/** Retire un rappel de départ périmé et pose la carte du moment. */
export function mergeHomeTripNotice<
  T extends {
    id: string;
    title: string;
    message: string;
    url: string;
    createdAt?: string;
    idempotencyKey?: string | null;
    bookingId?: string | null;
  },
>(notices: T[], card: HomeTripNotice | null, now: Date): T[] {
  const rest = notices.filter((notice) => !isDepartureNotice(notice));
  if (!card) return rest;
  const live = {
    id: `voyage:${card.bookingId}`,
    title: card.title,
    message: card.body,
    url: card.url,
    createdAt: now.toISOString(),
    idempotencyKey: null,
    bookingId: card.bookingId,
  } as T;
  return [live, ...rest].slice(0, 8);
}
