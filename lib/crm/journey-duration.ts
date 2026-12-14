import { civilClock, localCivilStamp, timezoneForIata } from "@/lib/crm/airport-time";

/**
 * Durée d’un vol, d’un train ou d’un transfert.
 * La durée écrite sur la carte gagne. Sinon on soustrait les instants :
 * les chiffres de départ et d’arrivée sont l’heure locale, même si la base
 * les renvoie en +00. Fuseau inconnu, ou arrivée avant le départ : rien.
 */

const MAX_MINUTES = 36 * 60;
const CHAIN_MAX_MINUTES = 48 * 60;
const LAYOVER_MS = 24 * 60 * 60 * 1000;

const TIMED_KINDS = new Set(["flight", "rail", "transfer"]);

const TEXT_DURATION_KEYS = [
  "duration",
  "duree",
  "durée",
  "elapsed",
  "elapsed_time",
  "flight_duration",
  "block_time",
  "air_time",
  "temps_vol",
  "duree_vol",
];

/** Gares et villes dont le fuseau est unique. Les pays à plusieurs fuseaux n’y sont pas. */
const PLACE_ZONE: Record<string, string> = {
  paris: "Europe/Paris",
  strasbourg: "Europe/Paris",
  "saint pierre des corps": "Europe/Paris",
  moutiers: "Europe/Paris",
  lyon: "Europe/Paris",
  marseille: "Europe/Paris",
  nice: "Europe/Paris",
  bordeaux: "Europe/Paris",
  lille: "Europe/Paris",
  nantes: "Europe/Paris",
  rennes: "Europe/Paris",
  toulouse: "Europe/Paris",
  montpellier: "Europe/Paris",
  tours: "Europe/Paris",
  cannes: "Europe/Paris",
  milan: "Europe/Rome",
  milano: "Europe/Rome",
  rome: "Europe/Rome",
  roma: "Europe/Rome",
  florence: "Europe/Rome",
  firenze: "Europe/Rome",
  venise: "Europe/Rome",
  venezia: "Europe/Rome",
  naples: "Europe/Rome",
  napoli: "Europe/Rome",
  lausanne: "Europe/Zurich",
  geneve: "Europe/Zurich",
  geneva: "Europe/Zurich",
  zurich: "Europe/Zurich",
  berne: "Europe/Zurich",
  bern: "Europe/Zurich",
  bruxelles: "Europe/Brussels",
  brussels: "Europe/Brussels",
  amsterdam: "Europe/Amsterdam",
  londres: "Europe/London",
  london: "Europe/London",
  barcelone: "Europe/Madrid",
  barcelona: "Europe/Madrid",
  madrid: "Europe/Madrid",
  malaga: "Europe/Madrid",
  munich: "Europe/Berlin",
  munchen: "Europe/Berlin",
  berlin: "Europe/Berlin",
  francfort: "Europe/Berlin",
  frankfurt: "Europe/Berlin",
  lisbonne: "Europe/Lisbon",
  lisbon: "Europe/Lisbon",
  "tel aviv": "Asia/Jerusalem",
  "tel aviv yafo": "Asia/Jerusalem",
  cancun: "America/Cancun",
  agadir: "Africa/Casablanca",
  marrakech: "Africa/Casablanca",
  casablanca: "Africa/Casablanca",
};

const PLACE_NAMES = Object.keys(PLACE_ZONE).sort((a, b) => b.length - a.length);

export type DurationLeg = {
  id?: string;
  kind?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  lifecycle?: string | null;
  details?: Record<string, unknown> | null;
};

type SegmentClock = {
  minutes: number | null;
  start: string | null;
  end: string | null;
  fromZone: string | null;
  toZone: string | null;
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function textOf(row: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = text(row[key]);
    if (value) return value;
  }
  return "";
}

function validZone(value: unknown) {
  if (typeof value !== "string" || !value.includes("/")) return null;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

function foldPlace(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function placeKey(label: string) {
  let key = foldPlace(label);
  if (!key) return "";
  key = key.replace(/^(gare|aeroport|airport) de /, "");
  key = key.replace(/^(gare|aeroport|airport) /, "");
  key = key.replace(/ (airport|aeroport)$/, "");
  if (key.startsWith("paris")) return "paris";
  return key;
}

/** Fuseau d’un libellé : code connu, ville entre parenthèses, puis gare. */
export function zoneForPlaceLabel(label: string | null | undefined) {
  const raw = (label || "").trim();
  if (!raw) return null;
  const paren = raw.toUpperCase().match(/\(([A-Z]{3})\)/);
  if (paren) {
    const zone = timezoneForIata(paren[1]);
    if (zone) return zone;
  }
  if (/^[A-Za-z]{3}$/.test(raw)) {
    const zone = timezoneForIata(raw);
    if (zone) return zone;
  }
  const key = placeKey(raw);
  if (!key) return null;
  if (PLACE_ZONE[key]) return PLACE_ZONE[key];
  for (const name of PLACE_NAMES) {
    if (key.startsWith(`${name} `)) return PLACE_ZONE[name];
  }
  return null;
}

function departureZone(details: Record<string, unknown>) {
  const stored = validZone(details.departure_timezone);
  if (stored) return stored;
  const from = text(details.from);
  if (/^[A-Za-z]{3}$/.test(from)) {
    const zone = timezoneForIata(from);
    if (zone) return zone;
  }
  return (
    zoneForPlaceLabel(text(details.city_from)) ||
    zoneForPlaceLabel(text(details.gare_depart)) ||
    zoneForPlaceLabel(text(details.ville_depart)) ||
    zoneForPlaceLabel(text(details.pickup)) ||
    zoneForPlaceLabel(from)
  );
}

function arrivalZone(details: Record<string, unknown>) {
  const stored = validZone(details.arrival_timezone);
  if (stored) return stored;
  const to = text(details.to);
  if (/^[A-Za-z]{3}$/.test(to)) {
    const zone = timezoneForIata(to);
    if (zone) return zone;
  }
  return (
    zoneForPlaceLabel(text(details.city_to)) ||
    zoneForPlaceLabel(text(details.gare_arrivee)) ||
    zoneForPlaceLabel(text(details.ville_arrivee)) ||
    zoneForPlaceLabel(text(details.dropoff)) ||
    zoneForPlaceLabel(to)
  );
}

function endpointCode(iata: string, label: string) {
  const code = iata.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(code) && timezoneForIata(code)) return code;
  return placeKey(label || (/^[A-Z]{3}$/.test(code) ? "" : iata));
}

/** « 8h25 », « 03:45h », « 5h 40m », « 52 minutes », « PT2H35M ». */
export function parseDurationMinutes(value: unknown): number | null {
  if (typeof value !== "string") return null;
  let raw = value.trim().replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  raw = raw.replace(/^dur[eé]e\s*:?\s*/i, "");
  if (!raw) return null;
  const iso = raw.match(/^PT(?:(\d+)H)?(?:(\d+)M)?$/i);
  if (iso && (iso[1] || iso[2])) return accept(Number(iso[1] || 0) * 60 + Number(iso[2] || 0));
  const hm = raw.match(/^(\d{1,2})\s*h\s*(\d{1,2})(?:\s*m(?:in(?:utes?)?)?)?$/i);
  if (hm) {
    const minutes = Number(hm[2]);
    if (minutes >= 60) return null;
    return accept(Number(hm[1]) * 60 + minutes);
  }
  const clock = raw.match(/^(\d{1,2}):(\d{2})\s*h?$/i);
  if (clock) {
    const minutes = Number(clock[2]);
    if (minutes >= 60) return null;
    return accept(Number(clock[1]) * 60 + minutes);
  }
  const hours = raw.match(/^(\d{1,2})\s*h$/i);
  if (hours) return accept(Number(hours[1]) * 60);
  const mins = raw.match(/^(\d{1,3})\s*min(?:utes?)?$/i);
  if (mins) return accept(Number(mins[1]));
  return null;
}

function accept(minutes: number) {
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_MINUTES) return null;
  return Math.round(minutes);
}

export function formatDurationMinutes(minutes: number) {
  if (!Number.isFinite(minutes)) return null;
  const accepted = Math.round(minutes);
  if (accepted < 1 || accepted > CHAIN_MAX_MINUTES) return null;
  const hours = Math.floor(accepted / 60);
  const rest = accepted % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} h`;
  return `${hours} h ${String(rest).padStart(2, "0")}`;
}

function storedMinutes(details: Record<string, unknown> | null | undefined) {
  if (!details) return null;
  for (const key of ["duration_minutes", "elapsed_minutes"]) {
    const value = details[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      const minutes = accept(value);
      if (minutes) return minutes;
    }
  }
  for (const key of TEXT_DURATION_KEYS) {
    const minutes = parseDurationMinutes(details[key]);
    if (minutes) return minutes;
  }
  return null;
}

/** Heure locale dans son fuseau. Minuit sans minute n’est pas une heure de trajet. */
function instantMs(iso: string | null | undefined, zone: string | null) {
  if (!iso || !zone) return null;
  const clock = civilClock(iso);
  if (!clock || /T00:00:00$/.test(clock)) return null;
  const stamped = localCivilStamp(iso, zone);
  if (!stamped || !/[+-]\d{2}:\d{2}$/.test(stamped)) return null;
  const ms = Date.parse(stamped);
  return Number.isFinite(ms) ? ms : null;
}

function minutesBetween(
  start: string | null | undefined,
  end: string | null | undefined,
  fromZone: string | null,
  toZone: string | null
) {
  const depart = instantMs(start, fromZone);
  const arrive = instantMs(end, toZone);
  if (depart == null || arrive == null) return null;
  return accept(Math.round((arrive - depart) / 60000));
}

function singleMinutes(item: DurationLeg) {
  const details = item.details || {};
  const stored = storedMinutes(details);
  if (stored) return stored;
  return minutesBetween(item.start_at, item.end_at, departureZone(details), arrivalZone(details));
}

function readSegments(details: Record<string, unknown> | null | undefined): SegmentClock[] {
  const raw = details?.segments;
  if (!Array.isArray(raw) || raw.length < 2) return [];
  const segments: SegmentClock[] = [];
  for (const value of raw) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const row = value as Record<string, unknown>;
    const start = textOf(row, ["start_at", "departure_at", "departureAt", "depart", "departure"]) || null;
    const end = textOf(row, ["end_at", "arrival_at", "arrivalAt", "arrive", "arrival"]) || null;
    const from = textOf(row, ["from", "origin", "depart_iata"]);
    const to = textOf(row, ["to", "destination", "arrivee_iata"]);
    const fromLabel = textOf(row, ["city_from", "from_city", "gare_depart"]);
    const toLabel = textOf(row, ["city_to", "to_city", "gare_arrivee"]);
    const fromZone = validZone(row.departure_timezone) || zoneForPlaceLabel(from) || zoneForPlaceLabel(fromLabel);
    const toZone = validZone(row.arrival_timezone) || zoneForPlaceLabel(to) || zoneForPlaceLabel(toLabel);
    const stored = storedMinutes(row);
    segments.push({
      minutes: stored ?? minutesBetween(start, end, fromZone, toZone),
      start,
      end,
      fromZone,
      toZone,
    });
  }
  return segments;
}

function embeddedLine(item: DurationLeg) {
  const segments = readSegments(item.details);
  if (segments.length < 2) return null;
  if (segments.some((segment) => segment.minutes == null)) return null;
  const parts = segments.map((segment) => segment.minutes as number);
  const labels = parts.map((minutes) => formatDurationMinutes(minutes));
  if (labels.some((label) => !label)) return null;
  const span = minutesBetween(
    segments[0]?.start,
    segments[segments.length - 1]?.end,
    segments[0]?.fromZone ?? null,
    segments[segments.length - 1]?.toZone ?? null
  );
  const sum = parts.reduce((total, minutes) => total + minutes, 0);
  let total: number | null = null;
  if (span != null && span >= sum) total = span;
  else if (span == null) {
    const stored = storedMinutes(item.details);
    if (stored != null && stored > Math.max(...parts)) total = stored;
  }
  const body = labels.join(" · ");
  if (total != null && total > Math.max(...parts)) {
    const totalLabel = formatDurationMinutes(total);
    if (totalLabel) return `Durée ${body} · total ${totalLabel}`;
  }
  return `Durée ${body}`;
}

type TimedFlight = {
  id: string;
  startMs: number;
  endMs: number;
  fromCode: string;
  toCode: string;
};

function timedFlight(item: DurationLeg): TimedFlight | null {
  if (item.kind !== "flight" || !item.id) return null;
  if (item.lifecycle === "cancelled" || item.lifecycle === "superseded") return null;
  const details = item.details || {};
  const fromZone = departureZone(details);
  const toZone = arrivalZone(details);
  const startMs = instantMs(item.start_at, fromZone);
  const endMs = instantMs(item.end_at, toZone);
  const fromCode = endpointCode(text(details.from), text(details.city_from) || text(details.gare_depart));
  const toCode = endpointCode(text(details.to), text(details.city_to) || text(details.gare_arrivee));
  if (startMs == null || endMs == null || !fromCode || !toCode || endMs <= startMs) return null;
  return { id: item.id, startMs, endMs, fromCode, toCode };
}

function chainsOf(flights: TimedFlight[]) {
  const ordered = [...flights].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const chains: TimedFlight[][] = [];
  for (const flight of ordered) {
    let best: { chain: TimedFlight[]; gap: number } | null = null;
    for (const chain of chains) {
      const last = chain[chain.length - 1];
      const origin = chain[0];
      if (!last || !origin) continue;
      if (last.toCode !== flight.fromCode) continue;
      if (flight.toCode === origin.fromCode) continue;
      const gap = flight.startMs - last.endMs;
      if (gap < 0 || gap >= LAYOVER_MS) continue;
      if (!best || gap < best.gap) best = { chain, gap };
    }
    if (best) best.chain.push(flight);
    else chains.push([flight]);
  }
  return chains;
}

function chainTotalMinutes(item: DurationLeg, peers: DurationLeg[]) {
  if (item.kind !== "flight" || !item.id) return null;
  const list = peers.some((peer) => peer.id === item.id) ? peers : [item, ...peers];
  const seen = new Set<string>();
  const flights: TimedFlight[] = [];
  for (const peer of list) {
    if (!peer.id || seen.has(peer.id)) continue;
    const timed = timedFlight(peer);
    if (!timed) continue;
    seen.add(peer.id);
    flights.push(timed);
  }
  const chain = chainsOf(flights).find((group) => group.some((flight) => flight.id === item.id));
  if (!chain || chain.length < 2) return null;
  const first = chain[0];
  const last = chain[chain.length - 1];
  if (!first || !last) return null;
  const total = Math.round((last.endMs - first.startMs) / 60000);
  if (total < 1 || total > CHAIN_MAX_MINUTES) return null;
  return total;
}

/** Ligne discrète. Null si la durée manque ou si elle serait fausse. */
export function journeyDurationLine(item: DurationLeg | null | undefined, peers?: DurationLeg[] | null) {
  if (!item || !TIMED_KINDS.has(item.kind || "")) return null;
  if (item.kind === "flight" || item.kind === "rail") {
    const embedded = embeddedLine(item);
    if (embedded) return embedded;
  }
  const own = singleMinutes(item);
  if (own == null) return null;
  const ownLabel = formatDurationMinutes(own);
  if (!ownLabel) return null;
  if (item.kind === "flight") {
    const total = chainTotalMinutes(item, peers || []);
    if (total != null && total > own) {
      const totalLabel = formatDurationMinutes(total);
      if (totalLabel) return `Durée ${ownLabel} · total ${totalLabel}`;
    }
  }
  return `Durée ${ownLabel}`;
}
