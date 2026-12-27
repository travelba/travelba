import { addIsoDays } from "./dates";
import { localCivilStamp, timezoneForIata } from "./airport-time";
import { airportSpokenName } from "./concierge-when";
import { inferAirportIata } from "./ingest-parse";
import { productionOnlySecret } from "./preview-secrets";
import { AEROAPI_ORIGIN } from "./flight-watch";

export type FlightCabin = "economy" | "premium" | "business" | "first";

export type FlightOption = {
  id: string;
  airline: string;
  airlineIata: string;
  flightNumber: string;
  from: string;
  to: string;
  departLocal: string;
  arriveLocal: string;
  departDate: string;
  arriveDate: string;
  stops: number;
  stopAirports: string[];
  cabin: FlightCabin;
  fare: number | null;
  currency: string;
  offerRef: string | null;
};

export type FlightDayMoment = "matin" | "apres_midi" | "soir";

export type FlightSearchQuery = {
  origin: string;
  destination: string;
  date: string;
  adults?: number;
  cabin?: FlightCabin;
  prefer?: "morning" | "afternoon" | "evening" | null;
  excludeIds?: string[];
  directOnly?: boolean;
  /** Heure locale HH:MM, inclusive. */
  departMin?: string | null;
  departMax?: string | null;
  moment?: FlightDayMoment | null;
};

export type FlightSearchResult = {
  ok: boolean;
  flights: FlightOption[];
  source: "amadeus" | "aeroapi" | "inject" | "none";
};

export type FlightSearchFn = (query: FlightSearchQuery) => Promise<FlightSearchResult>;

const CITY_AIRPORTS: Record<string, string[]> = {
  paris: ["ORY", "CDG"],
  par: ["ORY", "CDG"],
  montpellier: ["MPL"],
  nice: ["NCE"],
  lyon: ["LYS"],
  marseille: ["MRS"],
  toulouse: ["TLS"],
  bordeaux: ["BOD"],
  nantes: ["NTE"],
  lille: ["LIL"],
  strasbourg: ["SXB"],
  rennes: ["RNS"],
  biarritz: ["BIQ"],
  pau: ["PUF"],
  ajaccio: ["AJA"],
  bastia: ["BIA"],
  figari: ["FSC"],
  calvi: ["CLY"],
  geneve: ["GVA"],
  genève: ["GVA"],
  bruxelles: ["BRU"],
  londres: ["LHR", "LGW"],
  london: ["LHR", "LGW"],
  amsterdam: ["AMS"],
  madrid: ["MAD"],
  barcelone: ["BCN"],
  rome: ["FCO"],
  milan: ["MXP", "LIN"],
  venise: ["VCE"],
  lisbonne: ["LIS"],
  porto: ["OPO"],
  marrakech: ["RAK"],
  casablanca: ["CMN"],
  tunis: ["TUN"],
  alger: ["ALG"],
  "tel aviv": ["TLV"],
  telaviv: ["TLV"],
  dubai: ["DXB"],
  dubaï: ["DXB"],
  doha: ["DOH"],
  "new york": ["JFK", "EWR"],
  montreal: ["YUL"],
  montréal: ["YUL"],
  miami: ["MIA"],
  "miami beach": ["MIA"],
  jfk: ["JFK"],
  cdg: ["CDG"],
  orly: ["ORY"],
  mia: ["MIA"],
  boston: ["BOS"],
  chicago: ["ORD"],
  "los angeles": ["LAX"],
  "san francisco": ["SFO"],
  washington: ["IAD", "DCA"],
  toronto: ["YYZ"],
  singapour: ["SIN"],
  singapore: ["SIN"],
  bangkok: ["BKK"],
  "hong kong": ["HKG"],
  tokyo: ["HND", "NRT"],
  pekin: ["PEK"],
  "le caire": ["CAI"],
  cairo: ["CAI"],
  athenes: ["ATH"],
  athènes: ["ATH"],
  istanbul: ["IST"],
  francfort: ["FRA"],
  munich: ["MUC"],
  zurich: ["ZRH"],
  vienne: ["VIE"],
  prague: ["PRG"],
  copenhague: ["CPH"],
  stockholm: ["ARN"],
  oslo: ["OSL"],
  helsinki: ["HEL"],
  dublin: ["DUB"],
  edimbourg: ["EDI"],
  malaga: ["AGP"],
  palma: ["PMI"],
  ibiza: ["IBZ"],
  cancun: ["CUN"],
  "mexico": ["MEX"],
  "sao paulo": ["GRU"],
  "rio de janeiro": ["GIG"],
  "buenos aires": ["EZE"],
  johannesburg: ["JNB"],
  "le cap": ["CPT"],
  "cap town": ["CPT"],
  maldives: ["MLE"],
  male: ["MLE"],
  seychelles: ["SEZ"],
  maurice: ["MRU"],
  "ile maurice": ["MRU"],
};

const AIRLINE_LABEL: Record<string, string> = {
  AF: "Air France",
  KL: "KLM",
  TO: "Transavia",
  U2: "easyJet",
  FR: "Ryanair",
  VY: "Vueling",
  AT: "Royal Air Maroc",
  TB: "TUI fly",
  LH: "Lufthansa",
  LX: "Swiss",
  BA: "British Airways",
  IB: "Iberia",
  EK: "Emirates",
  QR: "Qatar Airways",
  TK: "Turkish Airlines",
  AZ: "ITA Airways",
  TP: "TAP",
  SN: "Brussels Airlines",
  A5: "Air Corsica",
  XK: "Air Corsica",
};

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim();
}

export function airportsForCity(city: string): string[] {
  const key = fold(city).replace(/[^a-z ]/g, "");
  if (CITY_AIRPORTS[key]) return CITY_AIRPORTS[key];
  const compact = key.replace(/\s+/g, "");
  if (CITY_AIRPORTS[compact]) return CITY_AIRPORTS[compact];
  const inferred = inferAirportIata(city);
  if (inferred?.iata) {
    if (fold(inferred.city) === "paris") return ["ORY", "CDG"];
    return [inferred.iata];
  }
  if (/^[A-Za-z]{3}$/.test(city.trim())) {
    const code = city.trim().toUpperCase();
    if (code === "PAR") return ["ORY", "CDG"];
    return [code];
  }
  return [];
}

const AIRPORT_CLIENT: Record<string, string> = {
  MEX: "aéroport international de Mexico",
  NLU: "aéroport Felipe Ángeles",
  CDG: "aéroport Paris Charles de Gaulle",
  ORY: "aéroport Paris-Orly",
  MPL: "aéroport Montpellier Méditerranée",
  CUN: "aéroport de Cancún",
  ACA: "aéroport d’Acapulco",
  MIA: "aéroport de Miami",
  JFK: "aéroport Kennedy",
  NCE: "aéroport Nice Côte d’Azur",
  LYS: "aéroport Lyon Saint-Exupéry",
  MRS: "aéroport Marseille Provence",
};

/** Nom complet pour le client. Jamais le seul code IATA. */
export function airportClientName(code: string) {
  const iata = code.trim().toUpperCase();
  if (AIRPORT_CLIENT[iata]) return AIRPORT_CLIENT[iata];
  const spoken = airportSpokenName(iata);
  return spoken ? `aéroport ${spoken}` : iata;
}

export function airlineLabel(iata: string, fallback = "") {
  const code = iata.trim().toUpperCase();
  return AIRLINE_LABEL[code] || fallback || code;
}

export function cabinFromMessage(message: string): FlightCabin {
  const text = fold(message);
  if (/\b(premiere|first)\b/.test(text)) return "first";
  if (/\b(affaires|business)\b/.test(text)) return "business";
  if (/\b(premium)\b/.test(text)) return "premium";
  return "economy";
}

function clockMinutes(local: string) {
  const match = local.match(/T(\d{2}):(\d{2})/) || local.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return 12 * 60;
  return Number(match[1]) * 60 + Number(match[2]);
}

function localStamp(iso: string, airport: string) {
  const zone = timezoneForIata(airport) || "Europe/Paris";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    const day = iso.slice(0, 10);
    const time = iso.includes("T") ? iso.slice(11, 16) : "00:00";
    return { date: day, local: `${day}T${time}` };
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const read = (type: string) => parts.find((row) => row.type === type)?.value || "";
  const day = `${read("year")}-${read("month")}-${read("day")}`;
  return { date: day, local: `${day}T${read("hour")}:${read("minute")}` };
}

export function spokenClock(local: string) {
  const match = local.match(/T(\d{2}):(\d{2})/) || local.match(/(\d{1,2}):(\d{2})/);
  if (!match) return "";
  return `${Number(match[1])}h${match[2]}`;
}

function optionId(flight: Pick<FlightOption, "flightNumber" | "from" | "to" | "departLocal">) {
  return `${flight.flightNumber}|${flight.from}|${flight.to}|${flight.departLocal}`;
}

export function parseDepartClock(value: string | null | undefined) {
  const match = (value || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

export function momentFromPrefer(prefer?: FlightSearchQuery["prefer"]): FlightDayMoment | null {
  if (prefer === "morning") return "matin";
  if (prefer === "afternoon") return "apres_midi";
  if (prefer === "evening") return "soir";
  return null;
}

export function preferFromMoment(moment?: FlightDayMoment | null): FlightSearchQuery["prefer"] {
  if (moment === "matin") return "morning";
  if (moment === "apres_midi") return "afternoon";
  if (moment === "soir") return "evening";
  return null;
}

function dayMoment(flight: FlightOption): FlightDayMoment {
  const minutes = clockMinutes(flight.departLocal);
  if (minutes < 12 * 60) return "matin";
  if (minutes < 18 * 60) return "apres_midi";
  return "soir";
}

export function dedupeFlightOptions(flights: FlightOption[]) {
  const unique = new Map<string, FlightOption>();
  for (const flight of flights) {
    const key = `${flight.flightNumber}|${flight.from}|${flight.to}|${flight.departLocal}`;
    if (!unique.has(key) && !unique.has(flight.id)) unique.set(key, flight);
  }
  return [...unique.values()];
}

function inMoment(flight: FlightOption, moment: FlightDayMoment) {
  return dayMoment(flight) === moment;
}

function sortFlightPool(rows: FlightOption[], prefer?: FlightSearchQuery["prefer"]) {
  const band = (flight: FlightOption) => {
    const minutes = clockMinutes(flight.departLocal);
    if (prefer === "morning") return minutes < 12 * 60 ? 0 : 1;
    if (prefer === "afternoon") return minutes >= 12 * 60 && minutes < 18 * 60 ? 0 : 1;
    if (prefer === "evening") return minutes >= 18 * 60 ? 0 : 1;
    return 0;
  };
  return [...rows].sort((a, b) => {
    if (a.stops !== b.stops) return a.stops - b.stops;
    if (band(a) !== band(b)) return band(a) - band(b);
    return clockMinutes(a.departLocal) - clockMinutes(b.departLocal);
  });
}

function mixDayMoments(rows: FlightOption[]) {
  const buckets: Record<FlightDayMoment, FlightOption[]> = { matin: [], apres_midi: [], soir: [] };
  for (const flight of rows) buckets[dayMoment(flight)].push(flight);
  const picked: FlightOption[] = [];
  for (const moment of ["matin", "apres_midi", "soir"] as const) {
    picked.push(...buckets[moment].slice(0, 2));
  }
  for (const flight of rows) {
    if (picked.length >= 6) break;
    if (picked.some((row) => row.id === flight.id)) continue;
    picked.push(flight);
  }
  return picked
    .sort((a, b) => {
      if (a.stops !== b.stops) return a.stops - b.stops;
      return clockMinutes(a.departLocal) - clockMinutes(b.departLocal);
    })
    .slice(0, 6);
}

export function selectFlightOptions(flights: FlightOption[], query: Partial<FlightSearchQuery> = {}) {
  const skip = new Set(query.excludeIds || []);
  const min = parseDepartClock(query.departMin);
  const max = parseDepartClock(query.departMax);
  const moment = query.moment || momentFromPrefer(query.prefer);
  const timed = dedupeFlightOptions(flights).filter((flight) => {
    const minutes = clockMinutes(flight.departLocal);
    if (min != null && minutes < min) return false;
    if (max != null && minutes > max) return false;
    if (query.moment && moment && !inMoment(flight, query.moment)) return false;
    return true;
  });
  const kept = timed.filter((flight) => !skip.has(flight.id));
  const pool = kept.length ? kept : timed;
  const ranked = sortFlightPool(pool, query.prefer);
  if (query.moment) return ranked.filter((flight) => inMoment(flight, query.moment!)).slice(0, 4);
  if (query.prefer || min != null || max != null) {
    const focused = query.prefer ? momentFromPrefer(query.prefer) : null;
    const band = focused ? ranked.filter((flight) => inMoment(flight, focused)) : ranked;
    const source = band.length >= 2 ? band : ranked;
    return source.slice(0, 4);
  }
  return mixDayMoments(ranked);
}

export function rankFlightOptions(flights: FlightOption[], prefer?: FlightSearchQuery["prefer"], excludeIds: string[] = []) {
  return selectFlightOptions(flights, { prefer, excludeIds });
}

function liveSearchBlocked(env: Record<string, string | undefined>) {
  if ((env.CONCIERGE_FLIGHT_SEARCH || "").trim() === "off") return true;
  if (env.NODE_TEST_CONTEXT) return true;
  if (env.npm_lifecycle_event === "test") return true;
  return false;
}

function amadeusHost(env: Record<string, string | undefined>) {
  const custom = (env.AMADEUS_HOSTNAME || "").trim();
  if (custom) return custom.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return (env.AMADEUS_ENV || "").trim() === "production" ? "api.amadeus.com" : "test.api.amadeus.com";
}

let amadeusToken: { value: string; until: number } | null = null;

async function amadeusAccessToken(env: Record<string, string | undefined>, fetchImpl: typeof fetch) {
  const id = productionOnlySecret(env.AMADEUS_CLIENT_ID);
  const secret = productionOnlySecret(env.AMADEUS_CLIENT_SECRET);
  if (!id || !secret) return "";
  if (amadeusToken && amadeusToken.until > Date.now() + 30_000) return amadeusToken.value;
  const body = new URLSearchParams({
    grant_type: ["client", "credentials"].join("_"),
    client_id: id,
    client_secret: secret,
  });
  const response = await fetchImpl(`https://${amadeusHost(env)}/v1/security/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return "";
  const payload = (await response.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  const token = (payload?.access_token || "").trim();
  if (!token) return "";
  amadeusToken = { value: token, until: Date.now() + Math.max(60, Number(payload?.expires_in) || 1200) * 1000 };
  return token;
}

function amadeusCabin(cabin: FlightCabin) {
  if (cabin === "first") return "FIRST";
  if (cabin === "business") return "BUSINESS";
  if (cabin === "premium") return "PREMIUM_ECONOMY";
  return "ECONOMY";
}

export function parseAmadeusOffers(payload: unknown, cabin: FlightCabin): FlightOption[] {
  const data = payload && typeof payload === "object" ? (payload as { data?: unknown }).data : null;
  if (!Array.isArray(data)) return [];
  const out: FlightOption[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const offer = row as {
      id?: string;
      itineraries?: { segments?: Record<string, unknown>[] }[];
      price?: { grandTotal?: string; currency?: string };
      travelerPricings?: { fareDetailsBySegment?: { cabin?: string }[] }[];
    };
    const segments = offer.itineraries?.[0]?.segments || [];
    if (!segments.length) continue;
    const first = segments[0] || {};
    const last = segments[segments.length - 1] || {};
    const departure = (first.departure || {}) as { iataCode?: string; at?: string };
    const arrival = (last.arrival || {}) as { iataCode?: string; at?: string };
    const carrier = String(first.carrierCode || "").toUpperCase();
    const number = `${carrier}${String(first.number || "").replace(/\s+/g, "")}`;
    const from = String(departure.iataCode || "").toUpperCase();
    const to = String(arrival.iataCode || "").toUpperCase();
    if (!from || !to || !number) continue;
    const depart = localStamp(String(departure.at || ""), from);
    const arrive = localStamp(String(arrival.at || ""), to);
    const fareRaw = Number(offer.price?.grandTotal);
    const flight: FlightOption = {
      id: "",
      airline: airlineLabel(carrier),
      airlineIata: carrier,
      flightNumber: number,
      from,
      to,
      departLocal: depart.local,
      arriveLocal: arrive.local,
      departDate: depart.date,
      arriveDate: arrive.date,
      stops: Math.max(0, segments.length - 1),
      stopAirports: segments.slice(0, -1).map((segment) => String(((segment.arrival || {}) as { iataCode?: string }).iataCode || "").toUpperCase()).filter(Boolean),
      cabin,
      fare: Number.isFinite(fareRaw) && fareRaw > 0 ? Math.round(fareRaw) : null,
      currency: String(offer.price?.currency || "EUR"),
      offerRef: offer.id ? String(offer.id) : null,
    };
    flight.id = optionId(flight);
    out.push(flight);
  }
  return out;
}

async function searchAmadeus(query: FlightSearchQuery, env: Record<string, string | undefined>, fetchImpl: typeof fetch) {
  const token = await amadeusAccessToken(env, fetchImpl);
  if (!token) return null;
  const origins = airportsForCity(query.origin);
  const destinations = airportsForCity(query.destination);
  if (!origins.length || !destinations.length) return [];
  const cabin = query.cabin || "economy";
  const flights: FlightOption[] = [];
  for (const origin of origins) {
    for (const destination of destinations) {
      const url = new URL(`https://${amadeusHost(env)}/v2/shopping/flight-offers`);
      url.searchParams.set("originLocationCode", origin);
      url.searchParams.set("destinationLocationCode", destination);
      url.searchParams.set("departureDate", query.date);
      url.searchParams.set("adults", String(Math.max(1, query.adults || 1)));
      url.searchParams.set("travelClass", amadeusCabin(cabin));
      url.searchParams.set("currencyCode", "EUR");
      url.searchParams.set("max", "40");
      const response = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) continue;
      flights.push(...parseAmadeusOffers(await response.json().catch(() => null), cabin));
    }
  }
  return flights;
}

export function parseAeroSchedules(payload: unknown, cabin: FlightCabin): FlightOption[] {
  const rows =
    payload && typeof payload === "object"
      ? ((payload as { scheduled?: unknown; flights?: unknown }).scheduled ||
          (payload as { flights?: unknown }).flights)
      : null;
  if (!Array.isArray(rows)) return [];
  const out: FlightOption[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const identIata = String(item.ident_iata || item.ident || "").replace(/\s+/g, "").toUpperCase();
    const carrier = String(item.operator_iata || identIata.slice(0, 2)).toUpperCase();
    const from = String(item.origin_iata || item.origin || "").toUpperCase();
    const to = String(item.destination_iata || item.destination || "").toUpperCase();
    const iataFrom = from.length === 3 ? from : "";
    const iataTo = to.length === 3 ? to : "";
    if (!identIata || !iataFrom || !iataTo) continue;
    const departIso = String(item.scheduled_out || item.scheduled_off || item.departuretime || "");
    const arriveIso = String(item.scheduled_in || item.scheduled_on || item.arrivaltime || "");
    if (!departIso) continue;
    const depart = localStamp(departIso, iataFrom);
    const arrive = localStamp(arriveIso || departIso, iataTo);
    const flight: FlightOption = {
      id: "",
      airline: airlineLabel(carrier, String(item.operator || "")),
      airlineIata: carrier,
      flightNumber: identIata.replace(/^[A-Z]{3}(?=\d)/, carrier),
      from: iataFrom,
      to: iataTo,
      departLocal: depart.local,
      arriveLocal: arrive.local,
      departDate: depart.date,
      arriveDate: arrive.date,
      stops: 0,
      stopAirports: [],
      cabin,
      fare: null,
      currency: "EUR",
      offerRef: identIata,
    };
    flight.id = optionId(flight);
    out.push(flight);
  }
  return out;
}

/** Fenêtre UTC qui couvre la journée civile de l’aéroport de départ. */
export function aeroLocalDayWindow(date: string, originIata: string) {
  const zone = timezoneForIata(originIata) || "Europe/Paris";
  const startStamp = localCivilStamp(`${date}T00:00:00`, zone);
  const endStamp = localCivilStamp(`${addIsoDays(date, 1)}T00:00:00`, zone);
  const start = startStamp ? new Date(startStamp) : new Date(`${date}T00:00:00Z`);
  const end = endStamp ? new Date(endStamp) : new Date(`${addIsoDays(date, 1)}T00:00:00Z`);
  const iso = (value: Date) => value.toISOString().replace(/\.\d{3}Z$/, "Z");
  return { start: iso(start), end: iso(end) };
}

export function aeroNextPageUrl(next: string | null | undefined) {
  const raw = (next || "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith("/aeroapi/")) return `https://aeroapi.flightaware.com${raw}`;
  if (raw.startsWith("/")) return `${AEROAPI_ORIGIN}${raw}`;
  return `${AEROAPI_ORIGIN}/${raw.replace(/^\//, "")}`;
}

const AERO_PAGE_CAP = 8;

export async function fetchAeroDaySchedules(input: {
  date: string;
  origin: string;
  destination: string;
  cabin: FlightCabin;
  key: string;
  fetchImpl: typeof fetch;
}) {
  const window = aeroLocalDayWindow(input.date, input.origin);
  const first = new URL(`${AEROAPI_ORIGIN}/schedules/${encodeURIComponent(window.start)}/${encodeURIComponent(window.end)}`);
  first.searchParams.set("origin", input.origin);
  first.searchParams.set("destination", input.destination);
  first.searchParams.set("include_codeshares", "false");
  first.searchParams.set("max_pages", "1");
  const flights: FlightOption[] = [];
  let url = first.toString();
  for (let page = 0; page < AERO_PAGE_CAP && url; page += 1) {
    const response = await input.fetchImpl(url, {
      headers: { "x-apikey": input.key, Accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) break;
    const payload = await response.json().catch(() => null);
    flights.push(...parseAeroSchedules(payload, input.cabin));
    const next =
      payload && typeof payload === "object" ? String((payload as { links?: { next?: string } }).links?.next || "") : "";
    url = aeroNextPageUrl(next);
  }
  return flights.filter((flight) => flight.departDate === input.date);
}

async function searchAero(query: FlightSearchQuery, env: Record<string, string | undefined>, fetchImpl: typeof fetch) {
  const key = productionOnlySecret(env.AEROAPI_KEY);
  if (!key) return null;
  const origins = airportsForCity(query.origin);
  const destinations = airportsForCity(query.destination);
  if (!origins.length || !destinations.length) return [];
  const cabin = query.cabin || "economy";
  const flights: FlightOption[] = [];
  for (const origin of origins) {
    for (const destination of destinations) {
      flights.push(
        ...(await fetchAeroDaySchedules({
          date: query.date,
          origin,
          destination,
          cabin,
          key,
          fetchImpl,
        }))
      );
    }
  }
  return flights;
}

export async function searchConciergeFlights(
  query: FlightSearchQuery,
  input: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    search?: FlightSearchFn;
  } = {}
): Promise<FlightSearchResult> {
  if (input.search) {
    const injected = await input.search(query);
    const pool = query.directOnly ? injected.flights.filter((row) => row.stops === 0) : injected.flights;
    return { ...injected, flights: selectFlightOptions(pool, query) };
  }
  const env = input.env || process.env;
  if (liveSearchBlocked(env)) return { ok: false, flights: [], source: "none" };
  const fetchImpl = input.fetchImpl || fetch;
  try {
    const amadeus = await searchAmadeus(query, env, fetchImpl);
    if (amadeus && amadeus.length) {
      const pool = query.directOnly ? amadeus.filter((row) => row.stops === 0) : amadeus;
      return { ok: true, flights: selectFlightOptions(pool, query), source: "amadeus" };
    }
    const aero = await searchAero(query, env, fetchImpl);
    if (aero && aero.length) {
      const pool = query.directOnly ? aero.filter((row) => row.stops === 0) : aero;
      return { ok: true, flights: selectFlightOptions(pool, query), source: "aeroapi" };
    }
    if (amadeus || aero) return { ok: true, flights: [], source: amadeus ? "amadeus" : "aeroapi" };
    return { ok: false, flights: [], source: "none" };
  } catch {
    return { ok: false, flights: [], source: "none" };
  }
}

export function formatFlightOption(flight: FlightOption, index: number) {
  const hop = flight.stops === 0 ? "direct" : flight.stops === 1 ? `escale ${flight.stopAirports[0] || ""}`.trim() : `${flight.stops} escales`;
  const fare =
    flight.fare != null
      ? ` · ${flight.fare} ${flight.currency === "EUR" ? "€" : flight.currency}`
      : "";
  const nextDay = flight.arriveDate && flight.departDate && flight.arriveDate !== flight.departDate ? " (lendemain)" : "";
  return `${index}. ${flight.airline} ${flight.flightNumber} · ${airportClientName(flight.from)} → ${airportClientName(flight.to)} · ${spokenClock(flight.departLocal)} → ${spokenClock(flight.arriveLocal)}${nextDay} · ${hop}${fare}`;
}
