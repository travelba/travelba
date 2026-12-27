import { addIsoDays } from "./dates";
import { timezoneForIata } from "./airport-time";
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

export type FlightSearchQuery = {
  origin: string;
  destination: string;
  date: string;
  adults?: number;
  cabin?: FlightCabin;
  prefer?: "morning" | "afternoon" | "evening" | null;
  excludeIds?: string[];
  directOnly?: boolean;
};

export type FlightSearchResult = {
  ok: boolean;
  flights: FlightOption[];
  source: "amadeus" | "aeroapi" | "inject" | "none";
};

export type FlightSearchFn = (query: FlightSearchQuery) => Promise<FlightSearchResult>;

const CITY_AIRPORTS: Record<string, string[]> = {
  paris: ["ORY", "CDG"],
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
  if (/^[A-Za-z]{3}$/.test(city.trim())) return [city.trim().toUpperCase()];
  return [];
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

export function rankFlightOptions(flights: FlightOption[], prefer?: FlightSearchQuery["prefer"], excludeIds: string[] = []) {
  const skip = new Set(excludeIds);
  const unique = new Map<string, FlightOption>();
  for (const flight of flights) {
    if (skip.has(flight.id)) continue;
    if (!unique.has(flight.id)) unique.set(flight.id, flight);
  }
  const rows = [...unique.values()];
  const band = (flight: FlightOption) => {
    const minutes = clockMinutes(flight.departLocal);
    if (prefer === "morning") return minutes < 12 * 60 ? 0 : 1;
    if (prefer === "afternoon") return minutes >= 12 * 60 && minutes < 18 * 60 ? 0 : 1;
    if (prefer === "evening") return minutes >= 17 * 60 ? 0 : 1;
    return 0;
  };
  rows.sort((a, b) => {
    if (a.stops !== b.stops) return a.stops - b.stops;
    if (band(a) !== band(b)) return band(a) - band(b);
    return clockMinutes(a.departLocal) - clockMinutes(b.departLocal);
  });
  const picked: FlightOption[] = [];
  const usedHours = new Set<number>();
  for (const flight of rows) {
    const hour = Math.floor(clockMinutes(flight.departLocal) / 60);
    if (picked.length >= 2 && usedHours.has(hour) && picked.length < 4) continue;
    picked.push(flight);
    usedHours.add(hour);
    if (picked.length >= 4) break;
  }
  if (picked.length < 2) {
    for (const flight of rows) {
      if (picked.some((row) => row.id === flight.id)) continue;
      picked.push(flight);
      if (picked.length >= 4) break;
    }
  }
  return picked.slice(0, 4);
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
      url.searchParams.set("max", "8");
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

async function searchAero(query: FlightSearchQuery, env: Record<string, string | undefined>, fetchImpl: typeof fetch) {
  const key = productionOnlySecret(env.AEROAPI_KEY);
  if (!key) return null;
  const origins = airportsForCity(query.origin);
  const destinations = airportsForCity(query.destination);
  if (!origins.length || !destinations.length) return [];
  const end = addIsoDays(query.date, 1);
  const cabin = query.cabin || "economy";
  const flights: FlightOption[] = [];
  for (const origin of origins) {
    for (const destination of destinations) {
      const url = new URL(`${AEROAPI_ORIGIN}/schedules/${query.date}/${end}`);
      url.searchParams.set("origin", origin);
      url.searchParams.set("destination", destination);
      url.searchParams.set("include_codeshares", "false");
      url.searchParams.set("max_pages", "1");
      const response = await fetchImpl(url, {
        headers: { "x-apikey": key, Accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) continue;
      flights.push(...parseAeroSchedules(await response.json().catch(() => null), cabin));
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
  if (input.search) return input.search(query);
  const env = input.env || process.env;
  if (liveSearchBlocked(env)) return { ok: false, flights: [], source: "none" };
  const fetchImpl = input.fetchImpl || fetch;
  try {
    const amadeus = await searchAmadeus(query, env, fetchImpl);
    if (amadeus && amadeus.length) {
      const pool = query.directOnly ? amadeus.filter((row) => row.stops === 0) : amadeus;
      return { ok: true, flights: rankFlightOptions(pool, query.prefer, query.excludeIds), source: "amadeus" };
    }
    const aero = await searchAero(query, env, fetchImpl);
    if (aero && aero.length) {
      const pool = query.directOnly ? aero.filter((row) => row.stops === 0) : aero;
      return { ok: true, flights: rankFlightOptions(pool, query.prefer, query.excludeIds), source: "aeroapi" };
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
  return `${index}. ${flight.airline} ${flight.flightNumber} · ${flight.from} → ${flight.to} · ${spokenClock(flight.departLocal)} → ${spokenClock(flight.arriveLocal)}${nextDay} · ${hop}${fare}`;
}
