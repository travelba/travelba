import { inferAirlineIata } from "./brand-marks";
import { extractHotelEmail, extractHotelPhone, extractHotelWebsite } from "./hotel-contact";
import { redactIngestText } from "./ingest-redact";
import { detectCancellationDocument, detectRemovedPassengers, joinAgencyNotes, parseRefundAmount, type BookingExtract } from "./ingest-types";
import { isPlaceholderTraveler } from "./person-match";
import { findMatchingItem, mergeExtractItems, mergeFlightPassengers } from "./item-match";
import { railCardsFromTicketText } from "./rail-ticket";
import {
  collectTicketTokens,
  countRealTickets,
  isAirlinePnrPair,
  passengerIsTariffNoise,
  passengerIsInvented,
  preferFullPassengerNames,
  realTicketList,
} from "./ticket-party";
import { tripCityPlan } from "./layover";
import {
  flightBaggageView,
  passengerBaggageFromConfirmation,
  writeFlightBaggage,
} from "./flight-baggage";
import { TENTATIVE_REVIEW_REASON, snapshotReview } from "./review-doubt";

export type ParsedAirport = { iata: string; city: string };

const AIRPORTS: { re: RegExp; iata: string; city: string }[] = [
  { re: /GELABERT|ALBROOK/i, iata: "PAC", city: "Panama" },
  { re: /ISLA COLON|BOCAS DEL TORO/i, iata: "BOC", city: "Bocas del Toro" },
  { re: /ENRIQUE MALEK/i, iata: "DAV", city: "David" },
  { re: /TOCUMEN/i, iata: "PTY", city: "Panama" },
  { re: /CHARLES-DE-GAULLE|CHARLES DE GAULLE/i, iata: "CDG", city: "Paris" },
  { re: /TAN SON NHAT|HO CHI MINH|SAIGON|SAÏGON|\bSGN\b/i, iata: "SGN", city: "Hô Chi Minh" },
  { re: /CON DAO|CON SON|CO ONG|\bVCS\b/i, iata: "VCS", city: "Con Dao" },
  { re: /PHU QUOC|DUONG DONG|\bPQC\b/i, iata: "PQC", city: "Phu Quoc" },
  { re: /\bORLY\b/i, iata: "ORY", city: "Paris" },
  { re: /\bIBIZA\b|\bIBZ\b/i, iata: "IBZ", city: "Ibiza" },
  { re: /TEL AVIV|BEN GOURION|BEN GURION/i, iata: "TLV", city: "Tel Aviv" },
  { re: /MAKTOUM|WORLD CENTRAL/i, iata: "DWC", city: "Dubaï" },
  { re: /DUBA[IÏ]|DUBAYY/i, iata: "DXB", city: "Dubaï" },
  { re: /SEYCHELLES|(?:^|[^A-Za-z])MAH[EeÉé](?![A-Za-z])/i, iata: "SEZ", city: "Seychelles" },
  { re: /A[ÉE]ROPORT DE GEN[ÈE]VE|GEN[ÈE]VE GEN[ÈE]VE/i, iata: "GVA", city: "Genève" },
  { re: /HEATHROW/i, iata: "LHR", city: "Londres" },
  { re: /MARSEILLE PROVENCE/i, iata: "MRS", city: "Marseille" },
  { re: /HURGHADA|\bHRG\b/i, iata: "HRG", city: "Hurghada" },
  { re: /LE CAIRE|\bCAIRO\b|\bCAI\b/i, iata: "CAI", city: "Le Caire" },
  { re: /NICE|C[OÔ]TE D'AZUR|\bNCE\b/i, iata: "NCE", city: "Nice" },
  { re: /ATH[EÈ]NES|ATHENS|ATHINA|\bATH\b/i, iata: "ATH", city: "Athènes" },
  { re: /\bDXB\b/i, iata: "DXB", city: "Dubaï" },
  { re: /CHANGI|SINGAPOUR/i, iata: "SIN", city: "Singapour" },
  { re: /M[ÉE]NARA|MARRAKECH|\bRAK\b/i, iata: "RAK", city: "Marrakech" },
];

const MONTHS: Record<string, string> = {
  jan: "01",
  january: "01",
  janvier: "01",
  feb: "02",
  february: "02",
  fevrier: "02",
  févr: "02",
  mar: "03",
  march: "03",
  mars: "03",
  apr: "04",
  avril: "04",
  avr: "04",
  april: "04",
  may: "05",
  mai: "05",
  jun: "06",
  june: "06",
  juin: "06",
  jul: "07",
  july: "07",
  juillet: "07",
  aug: "08",
  august: "08",
  aout: "08",
  août: "08",
  sep: "09",
  september: "09",
  septembre: "09",
  oct: "10",
  october: "10",
  octobre: "10",
  nov: "11",
  november: "11",
  novembre: "11",
  dec: "12",
  december: "12",
  decembre: "12",
  décembre: "12",
};

export function inferAirportIata(label: string): ParsedAirport | null {
  const explicit = label.toUpperCase().match(/\(([A-Z]{3})\)/);
  if (explicit) {
    const known = AIRPORTS.find((row) => row.iata === explicit[1]);
    return { iata: explicit[1], city: known?.city || explicit[1] };
  }
  const bare = label.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(bare)) {
    const known = AIRPORTS.find((row) => row.iata === bare);
    return { iata: bare, city: known?.city || bare };
  }
  for (const row of AIRPORTS) {
    if (row.re.test(label)) return { iata: row.iata, city: row.city };
  }
  return null;
}

const CURRENCY_CODE: Record<string, string> = {
  "€": "EUR",
  eur: "EUR",
  $: "USD",
  usd: "USD",
  "£": "GBP",
  gbp: "GBP",
  chf: "CHF",
};

function parsePrintedAmount(raw: string): number | null {
  const compact = raw.replace(/[\s\u00a0]/g, "");
  if (!compact) return null;
  const normalized = /,\d{1,2}$/.test(compact)
    ? compact.replace(/\./g, "").replace(",", ".")
    : compact.replace(/,/g, "");
  const n = Number(normalized);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

/** Montant visible sur un PDF/photo (total imprimé). Ignore les lignes NET fournisseur. */
export function parseDocumentMoney(text: string): { amount: number; currency: string } | null {
  const lines = text.split(/\n+/);
  const scored: { amount: number; currency: string; score: number }[] = [];
  const pattern =
    /(?:(total|tarif|montant|fare|amount|prix)[^\n]{0,80}?)?([€$£]|USD|EUR|CHF|GBP)?\s*\b([0-9]{1,3}(?:,[0-9]{3})+\.[0-9]{2}|[0-9]{1,3}(?:[.\s\u00a0][0-9]{3})+[.,][0-9]{2}|[0-9]{2,}[.,][0-9]{2})\s*(USD|EUR|CHF|GBP|€|\$|£)?/gi;

  for (const line of lines) {
    if (/\b(km|kg|co2)\b|distances?|[eé]missions/i.test(line)) continue;
    if (/\bNET\b/i.test(line) && !/\btotal\b/i.test(line)) continue;
    if (/total forfaits|total mat[eé]riel|total prestations|total assurances/i.test(line)) {
      continue;
    }
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(line))) {
      const amount = parsePrintedAmount(match[3] || "");
      if (!amount) continue;
      const code = (match[4] || match[2] || "").trim();
      const currency = CURRENCY_CODE[code.toLowerCase()] || CURRENCY_CODE[code] || "EUR";
      const labeled = Boolean(match[1]);
      scored.push({ amount, currency, score: labeled ? 2 : 1 });
    }
  }

  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score || b.amount - a.amount);
  return { amount: scored[0].amount, currency: scored[0].currency };
}

function withDocumentPrice<T extends { details?: Record<string, unknown> | null }>(
  item: T,
  money: { amount: number; currency: string } | null
): T {
  if (!money) return item;
  return {
    ...item,
    details: {
      ...(item.details || {}),
      document_amount: money.amount,
      document_currency: money.currency,
    },
  };
}

function monthNum(token: string) {
  const key = token
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\./g, "");
  return MONTHS[key] || MONTHS[key.slice(0, 3)] || null;
}

function itineraryYear(text: string): string | null {
  const weekday = text.match(
    /(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+\d{1,2}\s+[a-zàâéèêëïîôùûüç.]+\s+(20\d{2})/i
  );
  if (weekday?.[1]) return weekday[1];
  const compact = text.match(/\b\d{1,2}(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(20\d{2})\b/i);
  return compact?.[1] || null;
}

/** `10 August 2026`, `18 août 2026`, `Pickup on 18 Septembre 2026 at 16:00`, ou `03 August 09:45` + année. */
export function parseFrEnDate(chunk: string, yearHint?: string | null): string | null {
  const named = chunk.match(/(\d{1,2})\s+([A-Za-zàâéèêëïîôùûüç.]+)\s+(20\d{2})/i);
  if (named) {
    const mm = monthNum(named[2]);
    if (!mm) return null;
    const day = named[1].padStart(2, "0");
    const iso = `${named[3]}-${mm}-${day}`;
    const rest = chunk.slice((named.index || 0) + named[0].length);
    const time = rest.match(/^(?:\s+(?:at|à))?\s*(\d{1,2})[h:](\d{2})/i);
    return time ? `${iso}T${time[1].padStart(2, "0")}:${time[2]}:00` : iso;
  }
  const clock = chunk.match(
    /(\d{1,2})\s+([A-Za-zàâéèêëïîôùûüç.]+)\s+(\d{1,2})[h:](\d{2})/i
  );
  if (clock && yearHint) {
    const mm = monthNum(clock[2]);
    if (!mm) return null;
    return `${yearHint}-${mm}-${clock[1].padStart(2, "0")}T${clock[3].padStart(2, "0")}:${clock[4]}:00`;
  }
  const fr = chunk.match(/(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/);
  if (fr) {
    return `${fr[3]}-${fr[2].padStart(2, "0")}-${fr[1].padStart(2, "0")}`;
  }
  return null;
}

/** Nantipa / vouchers CR : `08/02/2026` = 2 août (MM/DD). */
export function parseUsMonthDayYear(chunk: string): string | null {
  const m = chunk.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

/** Confirmation Leela : `14-SEP-26`. */
export function parseDdMonYy(chunk: string): string | null {
  const m = chunk.match(/(\d{1,2})-([A-Za-z]{3})-(\d{2})\b/);
  if (!m) return null;
  const mm = monthNum(m[2]);
  if (!mm) return null;
  const yy = Number(m[3]);
  const year = yy >= 70 ? 1900 + yy : 2000 + yy;
  return `${year}-${mm}-${m[1].padStart(2, "0")}`;
}

export type ParsedAmadeusFlight = {
  confirmation_ref: string;
  pnr: string | null;
  supplier: string | null;
  airline: string | null;
  flight_number: string | null;
  from: string | null;
  to: string | null;
  city_from: string | null;
  city_to: string | null;
  start_at: string | null;
  end_at: string | null;
  cabin: string | null;
  baggage: string | null;
  terminal: string | null;
  /** Terminal d’arrivée, distinct du terminal de départ. */
  arrival_terminal?: string | null;
  seat: string | null;
  duration?: string | null;
  aircraft?: string | null;
  nonstop?: boolean;
};

function knownAirport(code: string): ParsedAirport | null {
  const row = AIRPORTS.find((entry) => entry.iata === code.toUpperCase());
  return row ? { iata: row.iata, city: row.city } : null;
}

/** « SIN SQ PAR » ou « PAR AT RAK667 », même si le libellé et la valeur sont sur deux lignes. */
function fareAirports(text: string): { from: string; to: string } | null {
  const at = text.search(/(?:calcul(?:\s+du)?\s+tarif|fare calculation|fare calc)/i);
  if (at < 0) return null;
  const window = text.slice(at, at + 500);
  const match = window.match(/\b([A-Z]{3})\s+([A-Z][A-Z0-9])\s+(?:[A-Z]\/)?([A-Z]{3})(?![A-Z])/);
  if (!match) return null;
  return { from: match[1], to: match[3] };
}

function flightDuration(block: string): string | null {
  const labeled = block.match(
    /(?:dur[ée]e(?:\s+du\s+vol)?|temps de vol|flight time|flying time)\s*:?\s*(\d{1,2})\s*(?:h\s*(\d{2})|:(\d{2})\s*h)/i
  );
  const hours = labeled?.[1];
  const minutes = labeled?.[2] || labeled?.[3];
  if (hours && minutes) return `${Number(hours)}h${minutes}`;
  const fallback = block.match(/\b(\d{1,2})\s*h\s*(\d{2})\b/);
  if (!fallback) return null;
  return `${Number(fallback[1])}h${fallback[2]}`;
}

function taxesInEur(text: string) {
  return /\b(?:YR|YQ|XT)\b[^\n]{0,40}\bEUR\b/i.test(text) || /\bEUR\b[^\n]{0,24}\b(?:YR|YQ)\b/i.test(text);
}

/** Les taxes en euros l’emportent sur un dollar lu à côté d’un tarif bébé. */
function moneyForAmadeus(text: string, money: { amount: number; currency: string } | null) {
  if (!taxesInEur(text)) return { money, taxCurrency: null as string | null };
  if (money?.currency === "EUR") return { money, taxCurrency: "EUR" };
  const eur = text.match(/(?:total|montant|taxes?)\s*:?\s*([0-9][0-9 .,]*)\s*(?:€|EUR)\b/i);
  const amount = eur ? parsePrintedAmount(eur[1]) : null;
  if (amount) return { money: { amount, currency: "EUR" }, taxCurrency: "EUR" as const };
  return { money: null, taxCurrency: "EUR" as const };
}

function contentLines(block: string) {
  return block
    .split(/\n/)
    .map((line) => line.replace(/\r/g, "").trim())
    .filter(Boolean);
}

/** Le libellé est suivi d’une date seule puis de l’heure, pas l’inverse. */
function labelLeadsSplitClock(block: string, label: RegExp) {
  const match = block.match(label);
  if (!match || match.index == null) return false;
  const lines = contentLines(block.slice(match.index + match[0].length)).slice(0, 4);
  return /^\d{1,2}\s+[A-Za-zàâéèêëïîôùûüç.]+$/.test(lines[0] || "") && /^\d{1,2}:\d{2}$/.test(lines[1] || "");
}

function legLines(block: string, label: RegExp, stop: RegExp) {
  const match = block.match(label);
  if (!match || match.index == null) return [];
  const after = block.slice(match.index + match[0].length);
  const stopAt = after.search(stop);
  return contentLines(stopAt >= 0 ? after.slice(0, stopAt) : after).slice(0, 8);
}

function terminalCode(line: string) {
  const match = line.match(/^Terminal\s*:\s*([A-Z0-9]+)/i);
  return match?.[1] || null;
}

/** Départ ou arrivée : date, heure, aéroport et terminal, libellé puis valeur. */
function readSplitLeg(block: string, label: RegExp, stop: RegExp, year: string | null) {
  const lines = legLines(block, label, stop);
  if (!lines.length) return null;
  const date = lines.find((line) => /^\d{1,2}\s+[A-Za-zàâéèêëïîôùûüç.]+$/.test(line)) || "";
  const time = lines.find((line) => /^\d{1,2}:\d{2}$/.test(line)) || "";
  const terminal = lines.map(terminalCode).find(Boolean) || null;
  const place =
    lines.find(
      (line) =>
        line !== date &&
        line !== time &&
        !terminalCode(line) &&
        !/^(check-in|d[eé]part|arriv[eé]e)$/i.test(line)
    ) || "";
  const when = date ? parseFrEnDate(`${date}${time ? ` ${time}` : ""}`, year) : null;
  return { when, airport: place ? inferAirportIata(place) : null, terminal };
}

function cabinLabel(block: string) {
  const after = block.match(/classe\s*:?\s*([A-Za-zÀ-ÿ]+)\s*\(([A-Z0-9])\)/i);
  if (after) return `${after[1]} (${after[2]})`;
  const before = block.match(/([A-Za-zÀ-ÿ]+)\s*\(([A-Z0-9])\)\s*classe/i);
  return before ? `${before[1]} (${before[2]})` : null;
}

function aircraftLabel(block: string) {
  const match = block.match(/[eé]quipement\s*:?\s*([A-Za-z0-9][^\n]{2,80})/i);
  const value = match?.[1]?.replace(/\s+/g, " ").trim() || "";
  if (!value || /^(si[eè]ge|bagage|classe|dur[ée]e)$/i.test(value)) return null;
  return value;
}

function parseAmadeusSegment(
  block: string,
  gds: string,
  companyPnr: string | null,
  issuer: string | null,
  yearHint: string | null,
  operated: RegExpMatchArray,
  fare: { from: string; to: string } | null
): ParsedAmadeusFlight {
  const year = itineraryYear(block) || yearHint;
  const clock = /(\d{1,2}\s+[A-Za-zàâéèêëïîôùûüç.]+\s+\d{1,2}:\d{2})/i;
  const dep = block.match(new RegExp(clock.source + "([\\s\\S]{0,160}?)D[eé]part", "i"));
  const afterDep = dep?.index != null ? block.slice(dep.index + dep[0].length) : block;
  const arr = afterDep.match(new RegExp(clock.source + "([\\s\\S]{0,160}?)Arriv[eé]e", "i"));
  const bags = block.match(/Bagages autoris[eé]s\s*:?\s*(\d+\s*(?:PC|K))/i);
  const terminal = (dep?.[2] || "").match(/Terminal\s*:\s*([A-Z0-9]+)/i);
  const flightAt = block.search(new RegExp(`\\b${operated[2]}\\s+${operated[3]}\\b`));
  const afterFlight = flightAt >= 0 ? block.slice(flightAt) : block;
  const seat = afterFlight.match(/Si[eè]ge\s*:?\s*(\d{1,2}[A-Z])\b/i);
  const depText = `${dep?.[1] || ""} ${dep?.[2] || ""}`;
  const arrText = `${arr?.[1] || ""} ${arr?.[2] || ""}`;
  const splitDeparture = labelLeadsSplitClock(block, /D[eé]part/i);
  const splitArrival = labelLeadsSplitClock(block, /Arriv[eé]e/i);
  const departure = splitDeparture ? readSplitLeg(block, /D[eé]part/i, /Arriv[eé]e/i, year) : null;
  const arrival = splitArrival ? readSplitLeg(block, /Arriv[eé]e/i, /Dur[ée]e|Distance|Classe/i, year) : null;
  let fromApt = splitDeparture ? departure?.airport || null : inferAirportIata(depText);
  let toApt = splitArrival ? arrival?.airport || null : inferAirportIata(arrText);
  if (!fromApt && fare?.from) fromApt = knownAirport(fare.from);
  if (!toApt && fare?.to) toApt = knownAirport(fare.to);
  const operating = operated[4]?.trim() || null;
  const marketing = operated[1]?.trim() || null;
  const duration = flightDuration(block);
  return {
    confirmation_ref: gds,
    pnr: companyPnr,
    supplier: (issuer || marketing || "").replace(/\s+/g, " ").trim() || null,
    airline: operating,
    flight_number: `${operated[2]} ${operated[3]}`,
    from: fromApt?.iata || null,
    to: toApt?.iata || null,
    city_from: fromApt?.city || null,
    city_to: toApt?.city || null,
    start_at: splitDeparture ? departure?.when || null : parseFrEnDate(dep?.[1] || depText, year),
    end_at: splitArrival ? arrival?.when || null : parseFrEnDate(arr?.[1] || arrText, year),
    cabin: cabinLabel(block),
    baggage: bags?.[1]?.replace(/\s+/g, "").toUpperCase() || null,
    terminal: (splitDeparture ? departure?.terminal : null) || terminal?.[1] || null,
    arrival_terminal: splitArrival ? arrival?.terminal || null : null,
    seat: seat?.[1] || null,
    duration,
    aircraft: aircraftLabel(block),
    ...(duration && /sans escale/i.test(block) ? { nonstop: true } : {}),
  };
}

/** Tous les segments d’un e-ticket (aller + retour dans le même PDF). */
export function parseAmadeusFlights(text: string): ParsedAmadeusFlight[] {
  if (!/Reçu de Billet Electronique/i.test(text)) return [];
  const gds = text.match(
    /R[eé]f[eé]rence du dossier(?!\s+compagnie)\s+([A-Z0-9]{6})\b/i
  );
  if (!gds) return [];
  const company = text.match(
    /R[eé]f[eé]rence du dossier compagnie\s+([A-Z0-9]{2})\/([A-Z0-9]{5,8})\b/i
  );
  const issuer = text.match(/Compagnie [eé]mettrice\s*:\s*([A-Z][A-Z ]+)/i);
  const opRe =
    /([A-Z][A-Za-z0-9 .]+?)\s+([A-Z0-9]{1,3})\s+(\d{1,4})\s+\(Op[eé]r[eé] Par\s+([^,]+),/gi;
  const ops = [...text.matchAll(opRe)];
  if (!ops.length) return [];
  const companyAt = text.search(/R[eé]f[eé]rence du dossier compagnie/i);
  const yearHint = itineraryYear(text);
  const fare = fareAirports(text);
  return ops.map((op, i) => {
    const from = Math.max(0, (op.index || 0) - 120);
    const next = ops[i + 1]?.index;
    const to =
      next != null
        ? next
        : companyAt > (op.index || 0)
          ? companyAt
          : (op.index || 0) + 900;
    return parseAmadeusSegment(
      text.slice(from, to),
      gds[1].toUpperCase(),
      company?.[2]?.toUpperCase() || null,
      issuer?.[1]?.trim() || null,
      yearHint,
      op,
      fare
    );
  });
}

export function parseAmadeusReceipt(text: string): ParsedAmadeusFlight | null {
  return parseAmadeusFlights(text)[0] || null;
}

function stripCourtesy(value: string) {
  const spaced = value
    .replace(/\b(MR|MRS|MS|MISS|MSTR|CHD|INF|MME|MLLE)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return spaced
    .split(" ")
    .map((token) => {
      const glued = token.match(/^(.*?)(MISS|MSTR|MME|MLLE|MRS|CHD|INF|MR)$/i);
      if (glued?.[1] && glued[1].length >= 2) return glued[1];
      return token;
    })
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export type TicketPassenger = {
  first_name: string;
  last_name: string;
  /** Treize chiffres du billet électronique. Pas un numéro de fidélité. */
  ticket_number?: string;
  /** Quatre derniers chiffres, en plus du numéro complet. */
  ticket_last4?: string;
  /** Franchise imprimée pour ce passager : 25K, 10K, 1PC. */
  baggage?: string;
};

function rememberPassenger(
  out: TicketPassenger[],
  seen: Set<string>,
  lastRaw: string,
  firstRaw: string,
  ticket?: string,
  baggage?: string
) {
  const last = titleCasePerson(stripCourtesy(lastRaw));
  const first = titleCasePerson(stripCourtesy(firstRaw));
  if (!first || !last) return;
  if (/^(mr|mrs|ms|miss|mstr|mme|mlle|chd|inf)$/i.test(first) || /^(mr|mrs|ms|miss|mstr|mme|mlle|chd|inf)$/i.test(last)) {
    return;
  }
  const key = `${first.toLowerCase()}|${last.toLowerCase()}`;
  const previous = out.find((row) => `${row.first_name.toLowerCase()}|${row.last_name.toLowerCase()}` === key);
  const allowance = baggage?.replace(/\s+/g, "").toUpperCase();
  if (previous) {
    if (!previous.ticket_number && ticket) {
      previous.ticket_number = ticket;
      previous.ticket_last4 = ticket.slice(-4);
    }
    if (!previous.baggage && allowance) previous.baggage = allowance;
    return;
  }
  if (seen.has(key)) return;
  seen.add(key);
  out.push({
    first_name: first,
    last_name: last,
    ...(ticket ? { ticket_number: ticket, ticket_last4: ticket.slice(-4) } : {}),
    ...(allowance ? { baggage: allowance } : {}),
  });
}

/** Numéro de billet électronique : 3 + 10 chiffres. Un code agence ou une carte fidélité ne comptent pas. */
function ticketNumber(line: string) {
  const match = line.match(/\b(\d{3})[-\s]?(\d{10})\b/);
  if (!match) return undefined;
  const full = `${match[1]}${match[2]}`;
  return full.length === 13 ? full : undefined;
}

/** Tableau « Passager / Numéro De Billet » : nom, et seulement les 4 derniers chiffres. */
function parsePassengerTicketTable(text: string, out: TicketPassenger[], seen: Set<string>) {
  const lines = text.split(/\n/);
  const start = lines.findIndex((line) => /passager\s*\/\s*num[eé]ro\s+de\s+billet/i.test(line));
  if (start < 0) return;
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) {
      if (out.length) break;
      continue;
    }
    const match = line.match(/([A-Z][A-Z' -]{1,40})\/([A-Z][A-Z' -]{1,40})/);
    if (!match) {
      if (out.length) break;
      continue;
    }
    if (isAirlinePnrPair(match[1] || "", match[2] || "")) continue;
    rememberPassenger(out, seen, match[1] || "", match[2] || "", ticketNumber(line));
  }
}

const TITLED_NAME =
  /(?:^|[\s-])(MR|MRS|MS|MISS|MSTR|MME|MLLE)\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{1,40})\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{1,40})\s+(\d{3})[-\s]?(\d{10})\b/gi;

/** « Mr Lea Martin 057-2123456789 » ou « Numéro de billet : 057-… Mr Lea Martin ». */
function parseTitledPassengers(text: string, out: TicketPassenger[], seen: Set<string>) {
  for (const match of text.matchAll(TITLED_NAME)) {
    rememberPassenger(out, seen, match[3] || "", match[2] || "", `${match[4]}${match[5]}`);
  }
  const afterTicket =
    /num[eé]ro de billet\s*:\s*(\d{3})[-\s]?(\d{10})\s+(MR|MRS|MS|MISS|MSTR|MME|MLLE)\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{1,40})\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{1,40})/gi;
  for (const match of text.matchAll(afterTicket)) {
    rememberPassenger(out, seen, match[5] || "", match[4] || "", `${match[1]}${match[2]}`);
  }
}

/** « MARTIN/LEA MRS », « MARTIN/LEAMRS », ou « Passager : MARTIN/LEA ». */
function parseSlashPassengers(text: string, out: TicketPassenger[], seen: Set<string>) {
  const re =
    /\b([A-Z]{2,}(?:[ '\-][A-Z]{2,}){0,3})\/([A-Z]{2,}(?:[ '\-][A-Z]{2,}){0,3})(?![A-Z0-9])(?:\s*\((?:INF|CHD|ADT|INS)\))?(?:\s+(?:MISS|MSTR|MME|MLLE|MRS|CHD|INF|MR|MS))?(?:\s+(?:NS|Ns|OK|HK|RQ))?(?:\s+(\d{3})[-\s]?(\d{10}))?(?:\s+(?:NS|Ns|OK|HK|RQ))?(?:\s+(\d+\s*(?:PC|K)))?/g;
  for (const match of text.matchAll(re)) {
    if (isAirlinePnrPair(match[1] || "", match[2] || "")) continue;
    const ticket = match[3] && match[4] ? `${match[3]}${match[4]}` : ticketNumber(match[0]);
    rememberPassenger(out, seen, match[1] || "", match[2] || "", ticket, match[5]);
  }
}

const NAME_LABEL =
  /^(?:passager|numero|compagnie|itineraire|depart|arrivee|duree|classe|bagages|reference|recu|calcul|tarif|statut|equipement|siege|distance|terminal|check|mode|paiement|pour)$/i;

function westernName(raw: string) {
  const cleaned = raw
    .replace(/\s*\((?:INF|CHD|ADT|INS)\)\s*/gi, " ")
    .replace(/^(?:MR|MRS|MS|MISS|MSTR|MME|MLLE)\.?\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = cleaned.split(" ").filter((token) => /^[A-Za-zÀ-ÿ'’-]+$/.test(token));
  if (tokens.length < 2) return null;
  const folded = tokens.map((token) => token.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
  if (folded.some((token) => NAME_LABEL.test(token))) return null;
  return { first: tokens.slice(0, -1).join(" "), last: tokens[tokens.length - 1] };
}

/** « Mr Gregory Jules Baraban » : le dernier mot est le nom, les autres sont les prénoms. */
function parseHonorificPassengers(text: string, out: TicketPassenger[], seen: Set<string>) {
  const lines = text.split(/\n/).map((line) => line.replace(/\r/g, "").trim());
  const filled = lines.filter(Boolean);
  for (let index = 0; index < filled.length; index += 1) {
    const line = filled[index];
    if (!/^(?:MR|MRS|MS|MISS|MSTR|MME|MLLE)\b/i.test(line)) continue;
    const person = westernName(line);
    if (!person) continue;
    const nearby = filled.slice(index, index + 4).join("\n");
    rememberPassenger(out, seen, person.last, person.first, ticketNumber(nearby));
  }
}

/**
 * Tableau à trois colonnes : les libellés, puis le nom, le billet et la compagnie,
 * chacun sur sa ligne.
 */
function parseStackedPassengerTable(text: string, out: TicketPassenger[], seen: Set<string>) {
  const lines = text.split(/\n/).map((line) => line.replace(/\r/g, "").trim());
  for (let index = 0; index < lines.length - 2; index += 1) {
    if (!/^passager$/i.test(lines[index])) continue;
    const rest = lines.slice(index + 1).filter(Boolean);
    if (!/^num[eé]ro de billet$/i.test(rest[0] || "") || !/^compagnie [eé]mettrice$/i.test(rest[1] || "")) continue;
    const cells = rest.slice(2);
    if (!cells.length || /^itin[eé]raire$/i.test(cells[0])) continue;
    const person = westernName(cells[0]);
    if (!person) continue;
    rememberPassenger(out, seen, person.last, person.first, ticketNumber(cells[1] || ""));
  }
}

/** « Reçu de paiement / Numéro de billet / : 618-… / Lea Dupont(INF) ». */
function parsePaymentPassengers(text: string, out: TicketPassenger[], seen: Set<string>) {
  const at = text.search(/re[cç]u de paiement/i);
  if (at < 0) return;
  const lines = text
    .slice(at)
    .split(/\n/)
    .map((line) => line.replace(/\r/g, "").trim());
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^num[eé]ro de billet$/i.test(lines[index])) continue;
    const rest = lines.slice(index + 1).filter(Boolean).slice(0, 6);
    const ticketLine = rest.find((line) => ticketNumber(line));
    const nameLine = rest.find(
      (line) => /^(?:MR|MRS|MS|MISS|MSTR|MME|MLLE)\b/i.test(line) || /\((?:INF|CHD|ADT|INS)\)/i.test(line)
    );
    if (!ticketLine || !nameLine) continue;
    const person = westernName(nameLine);
    if (!person) continue;
    rememberPassenger(out, seen, person.last, person.first, ticketNumber(ticketLine));
  }
}

function attachPrintedBaggage(text: string, out: TicketPassenger[]) {
  for (const match of text.matchAll(/(\d+\s*(?:PC|K))\s+pour\s+([^\n]+)/gi)) {
    const allowance = match[1].replace(/\s+/g, "").toUpperCase();
    const person = westernName(match[2]);
    if (!person) continue;
    const key = `${titleCasePerson(person.first).toLowerCase()}|${titleCasePerson(person.last).toLowerCase()}`;
    const row = out.find((entry) => `${entry.first_name.toLowerCase()}|${entry.last_name.toLowerCase()}` === key);
    if (row && !row.baggage) row.baggage = allowance;
  }
}

/** Passager d’un e-ticket : « MARTIN/LEA MRS », « Mr Lea Martin 057-… », ou le tableau du billet. */
export function parseTicketPassengers(text: string): TicketPassenger[] {
  const out: TicketPassenger[] = [];
  const seen = new Set<string>();
  parsePassengerTicketTable(text, out, seen);
  parseTitledPassengers(text, out, seen);
  parseSlashPassengers(text, out, seen);
  parseHonorificPassengers(text, out, seen);
  parseStackedPassengerTable(text, out, seen);
  parsePaymentPassengers(text, out, seen);
  attachPrintedBaggage(text, out);
  const { locators, airlines } = collectTicketTokens(text);
  return preferFullPassengerNames(out).filter(
    (row) =>
      !passengerIsTariffNoise(row) &&
      !isPlaceholderTraveler(row.first_name, row.last_name) &&
      !passengerIsInvented(row, locators, airlines)
  );
}

function titleCasePerson(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/(^|[\s'-])([a-zà-ÿ])/g, (_match, sep: string, ch: string) => sep + ch.toUpperCase());
}

function splitPersonName(raw: string) {
  const parts = titleCasePerson(raw).split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return {
    first_name: parts.slice(0, -1).join(" "),
    last_name: parts[parts.length - 1],
  };
}

function parseDmyClock(date: string, time: string) {
  const day = date.match(/^(\d{2})-(\d{2})-(20\d{2})$/);
  const clock = time.match(/^(\d{1,2}):(\d{2})$/);
  if (!day || !clock) return null;
  return `${day[3]}-${day[2]}-${day[1]}T${clock[1].padStart(2, "0")}:${clock[2]}:00`;
}

export type ParsedTransavia = {
  confirmation_ref: string;
  flights: ParsedAmadeusFlight[];
  travelers: { first_name: string; last_name: string }[];
  title: string | null;
  destination: string | null;
  /** Total du billet. Jamais le prix de vente. */
  ticket_total: { amount: number; currency: "EUR" } | null;
};

const TRANSAVIA_REF =
  /(?:num[eé]ro de r[eé]servation|booking number|code de r[eé]servation)\s*[:\s]+([A-Z0-9]{5,6})\b/i;

function transaviaFlightCode(raw: string) {
  const compact = raw.toUpperCase().replace(/\s+/g, "");
  const match = compact.match(/^(TO|HV)(\d{2,4})$/);
  return match ? `${match[1]} ${match[2]}` : raw.toUpperCase().trim();
}

function transaviaPlace(raw: string) {
  const label = raw.replace(/\s+/g, " ").trim();
  const explicit = [...label.matchAll(/\(([A-Z]{3})\)/g)].at(-1)?.[1] || null;
  const known = inferAirportIata(label);
  return {
    iata: explicit || known?.iata || null,
    city: known?.city || label.replace(/\s*\([^)]*\)/g, " ").replace(/\s+/g, " ").trim(),
  };
}

function transaviaClocks(date: string, depart: string, arrive: string) {
  const start = parseDmyClock(date, depart);
  let end = parseDmyClock(date, arrive);
  if (start && end && end <= start) {
    const day = new Date(`${end.slice(0, 10)}T12:00:00Z`);
    day.setUTCDate(day.getUTCDate() + 1);
    end = `${day.toISOString().slice(0, 10)}T${end.slice(11)}`;
  }
  return { start, end };
}

/** « 15-04-2027 TO 3458 12:10 Paris (Orly) (ORY) 17:45 Tel Aviv ». */
function compactTransaviaFlights(text: string, confirmation_ref: string): ParsedAmadeusFlight[] {
  const flat = text.replace(/\s+/g, " ");
  const re =
    /(\d{2}-\d{2}-20\d{2})\s+((?:TO|HV)\s*\d{2,4})\s+(\d{1,2}:\d{2})\s+(.+?)\s+(\d{1,2}:\d{2})\s+(.+?)(?=\s+\d{2}-\d{2}-20\d{2}\s+(?:TO|HV)\b|\s+Les heures|\s+Informations|\s+Passagers|\s+\bTotal\b|$)/gi;
  return [...flat.matchAll(re)].map((match) => {
    const from = transaviaPlace(match[4]);
    const to = transaviaPlace(match[6]);
    const clocks = transaviaClocks(match[1], match[3], match[5]);
    return {
      confirmation_ref,
      pnr: confirmation_ref,
      supplier: "Transavia",
      airline: "Transavia",
      flight_number: transaviaFlightCode(match[2]),
      from: from.iata,
      to: to.iata,
      city_from: from.city || null,
      city_to: to.city || null,
      start_at: clocks.start,
      end_at: clocks.end,
      cabin: null,
      baggage: null,
      terminal: null,
      seat: null,
    };
  });
}

function transaviaTravelers(text: string) {
  const travelers: ParsedTransavia["travelers"] = [];
  const seen = new Set<string>();
  const push = (person: { first_name: string; last_name: string } | null) => {
    if (!person) return;
    const key = `${person.first_name}|${person.last_name}`.toLocaleLowerCase("fr");
    if (seen.has(key)) return;
    seen.add(key);
    travelers.push(person);
  };
  const flat = text.replace(/\s+/g, " ");
  for (const match of flat.matchAll(/\b([A-Z][A-Z'’]+(?:\s+[A-Z][A-Z'’]+)+)\s*\|\s*Basic\b/g)) {
    const person = splitPersonName(match[1]);
    if (person && !isPlaceholderTraveler(person.first_name, person.last_name) && !passengerIsTariffNoise(person)) {
      push(person);
    }
  }
  for (const match of text.matchAll(
    /\b(?:MR|MRS|MS|MISS|CHD|INF|MSTR)\s*\.\s*([A-Z][A-Z'’ -]{2,}?)\s*\(\s*\d{2}\/\d{2}\/\d{4}\s*\)/gi
  )) {
    const person = splitPersonName(match[1]);
    if (person && !isPlaceholderTraveler(person.first_name, person.last_name) && !passengerIsTariffNoise(person)) {
      push(person);
    }
  }
  return travelers;
}

/** Le total imprimé, sauf s’il ne fait que répéter les services additionnels. */
function transaviaTicketTotal(text: string): { amount: number; currency: "EUR" } | null {
  const flat = text.replace(/\s+/g, " ");
  const services = flat.match(/Total des services additionnels\s+([0-9][0-9 .]{0,12}[.,][0-9]{2})/i);
  const total = flat.match(/\bTotal\s+([0-9][0-9 .]{0,12}[.,][0-9]{2})\s*(?:€|EUR)(?!\w)/i);
  if (!total) return null;
  const amount = parsePrintedAmount(total[1]);
  const extras = services ? parsePrintedAmount(services[1]) : null;
  if (amount == null || (extras != null && extras === amount)) return null;
  return { amount, currency: "EUR" };
}

/** Confirmation Transavia : vols aller/retour + passagers imprimés, une fois chacun. */
export function parseTransaviaConfirmation(text: string): ParsedTransavia | null {
  if (!/transavia/i.test(text) || !TRANSAVIA_REF.test(text)) return null;
  const ref = text.match(TRANSAVIA_REF);
  if (!ref || /^\d{8}$/.test(ref[1])) return null;
  const confirmation_ref = ref[1].toUpperCase();
  const flightRe =
    /Num[eé]ro de vol\s+([A-Z0-9]{2})\s*(\d{2,4})\s+Date\s+(\d{2}-\d{2}-20\d{2})\s+Heure de d[eé]part\s+(\d{1,2}:\d{2})\s+Heure d['’]arriv[eé]e\s+(\d{1,2}:\d{2})/gi;
  const specs = [...text.matchAll(flightRe)];
  const compact = specs.length ? [] : compactTransaviaFlights(text, confirmation_ref);
  if (!specs.length && !compact.length) return null;
  const routes = [...text.matchAll(/Vol\s+[A-Za-zÀ-ÿ]+\s*:\s*([^\n]+?)\s[-–]\s*([^\n]+)/gi)].map(
    (match) => ({
      from: match[1].replace(/\s+/g, " ").trim(),
      to: match[2].replace(/\s+/g, " ").trim(),
    })
  );
  const baggage =
    /bagage à main/i.test(text) && /40\s*x\s*30\s*x\s*20/i.test(text)
      ? "1 bagage à main 40 × 30 × 20 cm"
      : null;
  const cabin = /tarif\s+Basic|\|\s*Basic\b/i.test(text) ? "Basic" : null;
  const flights: ParsedAmadeusFlight[] = compact.length
    ? compact
    : specs.map((spec, index) => {
    const route =
      routes[index] ||
      (index > 0 && routes[0] ? { from: routes[0].to, to: routes[0].from } : null);
    const fromApt = route ? inferAirportIata(route.from) : null;
    const toApt = route ? inferAirportIata(route.to) : null;
    return {
      confirmation_ref,
      pnr: confirmation_ref,
      supplier: "Transavia",
      airline: "Transavia",
      flight_number: `${spec[1].toUpperCase()} ${spec[2]}`,
      from: fromApt?.iata || null,
      to: toApt?.iata || null,
      city_from: fromApt?.city || route?.from || null,
      city_to: toApt?.city || route?.to || null,
      start_at: parseDmyClock(spec[3], spec[4]),
      end_at: parseDmyClock(spec[3], spec[5]),
      cabin,
      baggage,
      terminal: null,
      seat: null,
    };
  });
  for (const flight of flights) {
    flight.cabin = flight.cabin || cabin;
    flight.baggage = flight.baggage || baggage;
  }
  const travelers = transaviaTravelers(text);
  const plan = tripCityPlan(
    flights.map((flight) => ({
      kind: "flight",
      start_at: flight.start_at,
      end_at: flight.end_at,
      details: {
        city_from: flight.city_from,
        city_to: flight.city_to,
        from: flight.from,
        to: flight.to,
      },
    }))
  );
  const destination =
    plan.destinations.join(" · ") ||
    flights.map((flight) => flight.city_to).find((city) => city && !/^paris$/i.test(city)) ||
    flights[0]?.city_to ||
    null;
  return {
    confirmation_ref,
    flights,
    travelers,
    title: destination,
    destination,
    ticket_total: transaviaTicketTotal(text),
  };
}

function frenchDay(text: string) {
  const named = [...text.matchAll(/(\d{1,2})\s+(janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\s+(20\d{2})/gi)];
  const last = named[named.length - 1];
  if (!last) return null;
  const mm = monthNum(last[2]);
  if (!mm) return null;
  return `${last[3]}-${mm}-${last[1].padStart(2, "0")}`;
}

/** Confirmation Vueling : un vol par trajet, bagages lus ensuite sur les lignes passagers. */
export function parseVuelingConfirmation(text: string): ParsedTransavia | null {
  if (!/vueling/i.test(text)) return null;
  const ref = text.match(/(?:code de r[ée]servation|booking reference|c[oó]digo de reserva)\s*[:\s]+([A-Z0-9]{6})/i);
  if (!ref || /^\d{6}$/.test(ref[1])) return null;
  const confirmation_ref = ref[1].toUpperCase();
  const flights: ParsedAmadeusFlight[] = [];
  const legRe =
    /([A-Z]{3})\s+(\d{1,2}:\d{2})\s*(?:→|->)\s*([A-Z]{3})\s+(\d{1,2}:\d{2})[\s\S]{0,120}?Vol\s+(VY)\s*(\d{2,4})/gi;
  for (const match of text.matchAll(legRe)) {
    const before = text.slice(0, match.index || 0);
    const day = frenchDay(before);
    if (!day) continue;
    const from = inferAirportIata(match[1]);
    const to = inferAirportIata(match[3]);
    const start = `${day}T${match[2].padStart(5, "0")}:00`;
    const end = `${day}T${match[4].padStart(5, "0")}:00`;
    flights.push({
      confirmation_ref,
      pnr: confirmation_ref,
      supplier: "Vueling",
      airline: "Vueling",
      flight_number: `${match[5].toUpperCase()}${match[6]}`,
      from: from?.iata || match[1],
      to: to?.iata || match[3],
      city_from: from?.city || match[1],
      city_to: to?.city || match[3],
      start_at: start,
      end_at: end < start ? end : end,
      cabin: null,
      baggage: null,
      terminal: null,
      seat: null,
    });
  }
  if (!flights.length) return null;
  const bags = passengerBaggageFromConfirmation(text);
  const travelers = bags.map((row) => {
    const [first_name, ...rest] = row.nom.split(" ");
    return { first_name, last_name: rest.join(" ") };
  });
  const destination =
    flights.map((flight) => flight.city_to).find((city) => city && !/^paris$/i.test(city)) || flights[0]?.city_to || null;
  return { confirmation_ref, flights, travelers, title: destination, destination, ticket_total: null };
}

export type ParsedHotel = {
  hotel_name: string | null;
  confirmation_ref: string | null;
  city: string | null;
  address: string | null;
  start_at: string | null;
  end_at: string | null;
  included: string[];
  rooms: { room: string | null; guests: string | null }[];
  needs_review?: boolean;
  supplier?: string | null;
  occupancy?: string | null;
  board?: string | null;
  website?: string | null;
  phone?: string | null;
  email?: string | null;
  source_family?: string | null;
};

const LE_NIGHT_FREE =
  /^(second|third|fourth|fifth|sixth|seventh|2nd|3rd|4th|5th|6th|7th)\s+night free$/i;

const LE_NIGHT_ORDINAL: Record<string, string> = {
  second: "Deuxième",
  third: "Troisième",
  fourth: "Quatrième",
  fifth: "Cinquième",
  sixth: "Sixième",
  seventh: "Septième",
  "2nd": "Deuxième",
  "3rd": "Troisième",
  "4th": "Quatrième",
  "5th": "Cinquième",
  "6th": "Sixième",
  "7th": "Septième",
};

function leBenefitLines(text: string) {
  return text
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function isLeBenefitHeading(line: string) {
  return /^(?:little emperors benefits|le benefits)$/i.test(line);
}

function isLeBenefitStop(line: string) {
  return /^(?:payment details(?:\s+terms and conditions)?|payment|total(?: price)?|deposit(?: policy)?|cancellation(?: policy)?|terms(?: and conditions)?|reservation details|booking reference|address|check in|check out|booking name|adults)$/i.test(
    line
  );
}

function leClock(hourRaw: string, minutes: string | undefined, ampm: string | undefined) {
  let hour = Number(hourRaw);
  const min = minutes ? Number(minutes) : 0;
  const mark = (ampm || "").toLowerCase();
  if (mark === "pm" && hour < 12) hour += 12;
  if (mark === "am" && hour === 12) hour = 0;
  return `${hour}h${String(min).padStart(2, "0")}`;
}

function leMoney(symbol: string, amount: string) {
  const value = amount.replace(".", ",");
  if (symbol === "USD" || symbol === "$") return `${value} $`;
  if (symbol === "GBP" || symbol === "£") return `${value} £`;
  if (symbol === "EUR" || symbol === "€") return `${value} €`;
  return `${value} ${symbol}`;
}

function leBenefitBody(raw: string) {
  return raw.replace(/^(?:[-•]|\*\s+)\s*/, "").replace(/\*+$/, "").replace(/\s+/g, " ").trim();
}

/** Libellé imprimé → français. Une phrase inconnue reste telle quelle. */
export function frenchLeBenefitLine(raw: string): string {
  const line = leBenefitBody(raw);
  const night = line.match(LE_NIGHT_FREE);
  if (night) {
    const word = LE_NIGHT_ORDINAL[night[1].toLowerCase()];
    return word ? `${word} nuit offerte` : line;
  }
  if (/^priority upgrade at check-?in$/i.test(line)) {
    return "Surclassement prioritaire à l'enregistrement";
  }
  if (/^daily breakfast for two guests$/i.test(line)) {
    return "Petit-déjeuner quotidien pour deux personnes";
  }
  if (/^daily breakfast$/i.test(line)) return "Petit-déjeuner quotidien";
  if (/^complimentary breakfast$/i.test(line)) return "Petit-déjeuner offert";
  if (/^early check-?in,? subject to availability$/i.test(line)) {
    return "Enregistrement anticipé, sous réserve de disponibilité";
  }
  if (/^early check[-\s]?in\s*\/\s*late check[-\s]?out$/i.test(line)) {
    return "Enregistrement anticipé et départ tardif";
  }
  if (/^daily \(for 2 people\) breakfast credit$/i.test(line)) {
    return "Crédit petit-déjeuner quotidien pour 2 personnes";
  }
  if (/^hotel credit per stay$/i.test(line)) return "Crédit hôtel par séjour";
  const late = line.match(/^guaranteed\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s+late check-?out$/i);
  if (late) return `Départ tardif garanti à ${leClock(late[1], late[2], late[3])}`;
  const credit =
    line.match(/^([$£€])\s*(\d+(?:[.,]\d+)?)\s+hotel credit(?: per stay)?$/i) ||
    line.match(/^(USD|GBP|EUR)\s+(\d+(?:[.,]\d+)?)\s+hotel credit(?: per stay)?$/i);
  if (credit) return `Crédit hôtel de ${leMoney(credit[1], credit[2])} par séjour`;
  if (/^petit[- ]d[eé]jeuner$/i.test(line)) return "Petit-déjeuner";
  if (/^upgrade at time of check[-\s]?in(?: \(subject to availability\))?$/i.test(line)) {
    return "Surclassement à l'enregistrement, sous réserve de disponibilité";
  }
  const breakfastCredit = line.match(
    /^([$£€]|USD|GBP|EUR)\s*(\d+(?:[.,]\d+)?)\s+daily \(for 2 people\) breakfast credit$/i
  );
  if (breakfastCredit) {
    return `Crédit petit-déjeuner de ${leMoney(breakfastCredit[1], breakfastCredit[2])} par jour pour 2 personnes`;
  }
  return line;
}

function leFootnote(raw: string) {
  const line = raw.replace(/^\*\s*/, "").replace(/\s+/g, " ").trim();
  if (/^subject to availability and black out dates \(excluding speciality suites\)$/i.test(line)) {
    return "sous réserve de disponibilité et hors dates d'exclusion (hors suites spéciales)";
  }
  return line;
}

function looksLikeLeBenefit(line: string) {
  const flat = leBenefitBody(line);
  return (
    LE_NIGHT_FREE.test(flat) ||
    /^daily breakfast(?: for two guests)?$/i.test(flat) ||
    /^daily \(for 2 people\) breakfast credit$/i.test(flat) ||
    /^complimentary breakfast$/i.test(flat) ||
    /^priority upgrade at check-?in$/i.test(flat) ||
    /^upgrade at time of check[-\s]?in(?: \(subject to availability\))?$/i.test(flat) ||
    /^(?:[$£€]|USD|GBP|EUR)\s*\d+(?:[.,]\d+)?\s+daily \(for 2 people\) breakfast credit$/i.test(flat) ||
    /^early check-?in,? subject to availability$/i.test(flat) ||
    /^early check[-\s]?in\s*\/\s*late check[-\s]?out$/i.test(flat) ||
    /^guaranteed\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s+late check-?out$/i.test(flat) ||
    /^(?:[$£€]\s*)?(?:USD|GBP|EUR)?\s*\d+(?:[.,]\d+)?\s+hotel credit(?: per stay)?$/i.test(flat) ||
    /^hotel credit per stay$/i.test(flat) ||
    /^petit[- ]d[eé]jeuner$/i.test(flat)
  );
}

function rememberLeBenefitLine(collected: string[], line: string) {
  const prev = collected[collected.length - 1];
  if (
    prev &&
    /^\*\s*subject to availability/i.test(prev) &&
    !/\)$/.test(prev) &&
    !/^[-•*]/.test(line) &&
    line.length < 40
  ) {
    collected[collected.length - 1] = `${prev} ${line}`;
    return;
  }
  collected.push(line);
}

/** Toutes les lignes du bloc Benefits, pas seulement le petit-déjeuner. */
export function parseLittleEmperorsIncluded(text: string): string[] {
  const lines = leBenefitLines(text);
  const heading = lines.findIndex(isLeBenefitHeading);
  const collected: string[] = [];
  if (heading >= 0) {
    const before = lines[heading - 1];
    if (before && LE_NIGHT_FREE.test(before.replace(/\s+/g, " "))) collected.push(before);
    for (let i = heading + 1; i < lines.length; i++) {
      if (/^iata\b/i.test(lines[i])) continue;
      if (isLeBenefitStop(lines[i])) break;
      rememberLeBenefitLine(collected, lines[i]);
    }
  } else {
    for (const line of lines) {
      if (looksLikeLeBenefit(line)) collected.push(line);
    }
  }
  const out: string[] = [];
  const starred: number[] = [];
  for (const raw of collected) {
    const flat = raw.replace(/\s+/g, " ").trim();
    const bullet = /^(?:[-•]|\*\s+)/.test(flat);
    if (/^\*/.test(flat) && !bullet) {
      const note = leFootnote(flat);
      for (const index of starred) out[index] = `${out[index]} — ${note}`;
      starred.length = 0;
      continue;
    }
    const textLine = frenchLeBenefitLine(flat);
    if (!textLine || isLeBenefitStop(textLine)) continue;
    if (
      /^petit-déjeuner$/i.test(textLine) &&
      out.some((row) => row.toLocaleLowerCase("fr").startsWith("petit-déjeuner ") )
    ) {
      continue;
    }
    const shortBreakfast = out.findIndex(
      (row) =>
        /^petit-d[eé]jeuner$/i.test(row) &&
        textLine.toLocaleLowerCase("fr").startsWith("petit-déjeuner") &&
        textLine.length > row.length
    );
    if (shortBreakfast >= 0) {
      out[shortBreakfast] = textLine;
      continue;
    }
    if (out.some((row) => row.localeCompare(textLine, "fr", { sensitivity: "accent" }) === 0)) {
      continue;
    }
    const starredLine = /\*$/.test(flat.replace(/^(?:[-•]|\*\s+)\s*/, ""));
    out.push(textLine);
    if (starredLine) starred.push(out.length - 1);
  }
  return out;
}

export function parseLittleEmperorsHotel(text: string): ParsedHotel | null {
  if (!/Reservation Details/i.test(text) || !/Booking Reference/i.test(text)) return null;
  const refs = text.match(/Booking Reference\s+([0-9]{5,}(?:\s*;\s*[0-9]{5,})*)/i);
  const checkIn = text.match(/Check in\s+([0-9]{1,2}\s+[A-Za-z]+\s+[0-9]{4})/i);
  const checkOut = text.match(/Check out\s+([0-9]{1,2}\s+[A-Za-z]+\s+[0-9]{4})/i);
  const head = text.split(/Reservation Details/i)[0];
  const lines = head
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const city = lines[lines.length - 1] || null;
  const hotel_name = lines.slice(0, -1).join(" ").replace(/\s+/g, " ").trim() || null;
  const address = text.match(/Address\s+([^\n]+(?:\n[^\n]+)?)/i);
  const included = parseLittleEmperorsIncluded(text);
  const rooms: ParsedHotel["rooms"] = [];
  const roomBlocks = text.split(/Booking name/i);
  for (const block of roomBlocks.slice(0, -1)) {
    const room = block.match(/(Guest Room[^\n]+|Deluxe[^\n]+|Suite[^\n]+|Villa[^\n]+)/i);
    const adults = block.match(/Adults\s+(\d+)/i);
    rooms.push({
      room: room?.[1]?.trim() || null,
      guests: adults ? `${adults[1]} adultes` : null,
    });
  }
  return {
    hotel_name,
    confirmation_ref: refs?.[1]?.replace(/\s+/g, "") || null,
    city,
    address: address?.[1]?.replace(/\s+/g, " ").trim() || null,
    start_at: checkIn ? parseFrEnDate(checkIn[1]) : null,
    end_at: checkOut ? parseFrEnDate(checkOut[1]) : null,
    included,
    rooms: rooms.length ? rooms : [],
    website: extractHotelWebsite(text),
    phone: null,
    email: null,
    source_family: "little_emperors",
  };
}

/** « Booking name » puis le nom, une ligne. Pas un libellé de chambre. */
export function parseLittleEmperorsGuests(text: string): BookingExtract["travelers"] {
  const travelers: BookingExtract["travelers"] = [];
  const seen = new Set<string>();
  const re = /Booking name\s*\n+\s*([^\n]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const raw = match[1].replace(/\s+/g, " ").trim();
    if (!raw || /^(adults?|guest room|check )/i.test(raw)) continue;
    const person = splitPersonName(raw);
    if (!person) continue;
    if (isPlaceholderTraveler(person.first_name, person.last_name)) continue;
    const key = `${person.first_name}|${person.last_name}`.toLocaleLowerCase("fr");
    if (seen.has(key)) continue;
    seen.add(key);
    travelers.push(person);
  }
  return travelers;
}

const STAY_LABEL =
  /^(n[°ºo]?\s*de voyage|itinerary(?:\s*(?:number|#|id))?|voyageurs?|guest(?:\s*names?)?|travell?ers?|h[oô]tel|hotel|property|h[eé]bergement|adresse|address|ville|city|arriv[eé]e|check[- ]?in|d[eé]part|check[- ]?out|chambre|room(?:\s*type)?|prix total|montant total|total|politique d['’]annulation|cancellation policy|conditions d['’]annulation|inclus|inclusions?)\s*[:：]?\s*(.*)$/i;

function stayLabelKey(label: string) {
  const key = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (/^n/.test(key) && /voyage|itinerary/.test(key)) return "ref";
  if (/^voyageur|^guest|^travell?er/.test(key)) return "guest";
  if (/hotel|hebergement|property/.test(key)) return "hotel";
  if (/adresse|address/.test(key)) return "address";
  if (/^ville|^city/.test(key)) return "city";
  if (/arrivee|check-?in/.test(key)) return "in";
  if (/depart|check-?out/.test(key)) return "out";
  if (/chambre|room/.test(key)) return "room";
  if (/prix|montant|^total/.test(key)) return "total";
  if (/annulation|cancellation|conditions/.test(key)) return "cancel";
  if (/inclus/.test(key)) return "included";
  return "";
}

function isGuestCountLine(value: string) {
  return /^\d+\s+(adultes?|adults?|guests?|voyageurs?|personnes?|children|enfants?|pax)\b/i.test(
    value.trim()
  );
}

function parseLooseStayDate(chunk: string): string | null {
  const fr = parseFrEnDate(chunk);
  if (fr) return fr.slice(0, 10);
  const us = chunk.match(/([A-Za-z.]+)\s+(\d{1,2}),?\s+(20\d{2})/);
  if (!us) return null;
  const mm = monthNum(us[1]);
  if (!mm) return null;
  return `${us[3]}-${mm}-${us[2].padStart(2, "0")}`;
}

type StayBlocks = Record<string, string[]>;

function readStayBlocks(text: string): StayBlocks {
  const blocks: StayBlocks = {};
  let current = "";
  for (const line of text.split(/\n/)) {
    const trimmed = line.trim();
    const labeled = trimmed.match(STAY_LABEL);
    if (labeled) {
      current = stayLabelKey(labeled[1]);
      const rest = (labeled[2] || "").trim();
      if (current && rest) {
        blocks[current] = blocks[current] || [];
        blocks[current].push(rest);
      }
      continue;
    }
    if (!current || !trimmed) {
      if (!trimmed) current = "";
      continue;
    }
    blocks[current] = blocks[current] || [];
    blocks[current].push(trimmed);
  }
  return blocks;
}

function firstBlock(blocks: StayBlocks, key: string) {
  return (blocks[key] || []).map((line) => line.trim()).find(Boolean) || null;
}

/** Confirmation Expedia TAAP : seulement les champs imprimés. */
export function parseExpediaTaap(text: string): {
  hotel: ParsedHotel;
  travelers: BookingExtract["travelers"];
  printed_cancellation: string | null;
  amount: number | null;
  currency: string | null;
} | null {
  if (!/(\btaap\b|\bexpedia\b)/i.test(text)) return null;
  if (isExpediaTaapCar(text)) return null;
  if (/Reservation Details/i.test(text) && /Booking Reference/i.test(text)) return null;
  const blocks = readStayBlocks(text);
  const ref =
    (blocks.ref || []).join(" ").match(/\d{6,}/)?.[0] ||
    text.match(/n[°ºo]?\s*de voyage[^\d]{0,20}(\d{6,})/i)?.[1] ||
    null;
  const guestLines = (blocks.guest || []).filter(
    (line) => !isGuestCountLine(line) && !/[0-9:：]/.test(line) && line.length <= 80
  );
  const travelers: BookingExtract["travelers"] = [];
  const seen = new Set<string>();
  for (const line of guestLines) {
    const person = splitPersonName(line.replace(/\s+/g, " "));
    if (!person || isPlaceholderTraveler(person.first_name, person.last_name)) continue;
    const key = `${person.first_name}|${person.last_name}`.toLocaleLowerCase("fr");
    if (seen.has(key)) continue;
    seen.add(key);
    travelers.push(person);
  }
  const hotel_name = firstBlock(blocks, "hotel");
  const start_at = parseLooseStayDate((blocks.in || []).join(" "));
  const end_at = parseLooseStayDate((blocks.out || []).join(" "));
  if (!ref && !hotel_name && !travelers.length) return null;
  const room = firstBlock(blocks, "room");
  const guests =
    (blocks.room || []).find((line) => isGuestCountLine(line)) ||
    (blocks.guest || []).find((line) => isGuestCountLine(line)) ||
    text.match(/\b(\d+\s+adultes?)\b/i)?.[1] ||
    null;
  const totalLine = (blocks.total || []).join(" ");
  const money = totalLine ? parseDocumentMoney(totalLine) : null;
  const included = (blocks.included || [])
    .map((line) => line.replace(/^[-•*]\s*/, "").trim())
    .filter((line) => line && !isGuestCountLine(line))
    .slice(0, 8);
  const printed_cancellation = (blocks.cancel || []).join(" ").replace(/\s+/g, " ").trim().slice(0, 400) || null;
  return {
    hotel: {
      hotel_name,
      confirmation_ref: ref,
      city: firstBlock(blocks, "city"),
      address: (blocks.address || []).join(", ") || null,
      start_at,
      end_at,
      included,
      rooms: room || guests ? [{ room, guests }] : [],
      supplier: "Expedia TAAP",
      occupancy: guests,
      source_family: "expedia_taap",
    },
    travelers,
    printed_cancellation,
    amount: money?.amount ?? null,
    currency: money?.currency ?? null,
  };
}

/** Location de voiture Expedia TAAP : pas un hôtel. */
export function isExpediaTaapCar(text: string) {
  if (!/(\btaap\b|\bexpedia\b)/i.test(text)) return false;
  return /location de voiture|car rental|prise en charge et restitution/i.test(text);
}

function parseTaapMoment(chunk: string): string | null {
  const numeric = chunk.match(
    /(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})(?:\s*(?:à|a|,)?\s*(\d{1,2})[:h](\d{2}))?/i
  );
  if (numeric) {
    const iso = `${numeric[3]}-${numeric[2].padStart(2, "0")}-${numeric[1].padStart(2, "0")}`;
    if (!numeric[4]) return iso;
    return `${iso}T${numeric[4].padStart(2, "0")}:${numeric[5]}:00`;
  }
  const named = parseFrEnDate(chunk);
  if (!named) return null;
  if (named.includes("T")) return named;
  const clock = chunk.match(/(\d{1,2})[:h](\d{2})\s*$/);
  if (!clock) return named;
  return `${named.slice(0, 10)}T${clock[1].padStart(2, "0")}:${clock[2]}:00`;
}

function taapMoneyLine(text: string): { amount: number; currency: string } | null {
  for (const line of text.split(/\n/)) {
    if (!/pay[eé]|prix|total/i.test(line)) continue;
    if (/annul/i.test(line)) continue;
    const hit = line.match(/(\d{1,3}(?:[\s\u00a0.]\d{3})*,\d{2}|\d+[.,]\d{2})/);
    if (!hit) continue;
    const amount = parsePrintedAmount(hit[1]);
    if (!amount) continue;
    const currency = /£|\bGBP\b/.test(line) ? "GBP" : /\$|\bUSD\b/.test(line) ? "USD" : "EUR";
    return { amount, currency };
  }
  return null;
}

const TAAP_SECTION_STOP =
  /^(loueur|t[eé]l[eé]phone|prix|total|pay[eé]|conditions|politique|conducteur|location de voiture|n[°ºo]?\s*de)\b/i;

function taapMoments(block: string) {
  const moments: { place: string | null; at: string }[] = [];
  let place: string | null = null;
  for (const raw of block.split(/\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (TAAP_SECTION_STOP.test(line) && moments.length) break;
    const inline = line.match(/^([^:：]{0,40})[:：]\s*(.+)$/);
    const candidate = inline && /prise|restitution|retour|d[eé]part/i.test(inline[1]) ? inline[2] : line;
    const at = parseTaapMoment(candidate);
    if (at) {
      const placePart = candidate
        .replace(/(\d{1,2}[\/.]\d{1,2}[\/.]\d{4}.*|\d{1,2}\s+[A-Za-zàâéèêëïîôùûüç.]+\s+20\d{2}.*)/, "")
        .replace(/[,;]\s*$/, "")
        .trim();
      moments.push({ place: placePart || place, at });
      place = null;
      continue;
    }
    if (/^prise en charge\b|^restitution\b|^retour\b/i.test(line)) continue;
    place = place ? `${place}, ${line}` : line;
  }
  return moments;
}

export type ParsedTaapCar = ParsedCar & {
  driver: string | null;
  phone: string | null;
  cancellation: string | null;
  amount: number | null;
  currency: string | null;
  travelers: BookingExtract["travelers"];
};

/** Location Expedia TAAP : véhicule, conducteur, prise et restitution. Jamais un hôtel. */
export function parseExpediaTaapCar(text: string): ParsedTaapCar | null {
  if (!isExpediaTaapCar(text)) return null;
  const similar = text.match(/([A-Za-z0-9ÉÈÀÂÊÎÔÛéèàùâêîôû][^\n]{0,80}ou similaire)/i);
  const afterHeading = text.match(/location de voiture\s*\n+\s*([^\n]+)/i);
  let vehicle = (similar?.[1] || afterHeading?.[1] || "").replace(/\s+/g, " ").trim();
  if (/prise en charge|conducteur|confirmation|loueur|itin[eé]raire/i.test(vehicle)) vehicle = "";
  const driver = text.match(/conducteur\s*[:：]\s*([^\n]+)/i)?.[1]?.replace(/\s+/g, " ").trim() || null;
  const ref =
    text.match(/(?:confirmation|itin[eé]raire)\s*[:：n°º\s]*(\d{6,12})/i)?.[1] ||
    text.match(/n[°ºo]?\s*de voyage\s*[:：]\s*(\d{6,12})/i)?.[1] ||
    null;
  const combined = text.split(/prise en charge et restitution/i)[1] || "";
  let moments = combined ? taapMoments(combined) : [];
  if (moments.length < 2) {
    const pickupBlock = text.split(/prise en charge(?!\s+et\s+restitution)/i)[1] || "";
    const returnBlock = text.split(/restitution|drop[\s-]?off/i)[1] || "";
    const pickup = taapMoments(pickupBlock).slice(0, 1);
    const back = taapMoments(returnBlock).slice(0, 1);
    if (pickup.length || back.length) moments = [...pickup, ...back];
  }
  const loueur = text.match(/loueur\s*[:：]\s*([^\n]+)/i)?.[1]?.replace(/\s+/g, " ").trim() || null;
  const phone =
    text.match(/t[eé]l[eé]phone(?:\s+du\s+loueur)?\s*[:：]\s*([+\d][\d\s().-]{5,})/i)?.[1]?.replace(/\s+/g, " ").trim() ||
    null;
  const money = taapMoneyLine(text);
  const cancellation =
    text
      .match(/(?:conditions|politique)\s+d['’]annulation\s*[:：]?\s*([\s\S]{0,400})/i)?.[1]
      ?.split(/\n{2,}/)[0]
      ?.replace(/\s+/g, " ")
      .trim()
      .slice(0, 400) || null;
  const start_at = moments[0]?.at || null;
  const end_at = moments[1]?.at || null;
  if (!ref && !vehicle && !start_at) return null;
  const person = driver ? splitPersonName(driver) : null;
  return {
    confirmation_ref: ref,
    supplier: loueur || "Expedia TAAP",
    vehicle: vehicle || null,
    pickup: moments[0]?.place || null,
    dropoff: moments[1]?.place || moments[0]?.place || null,
    start_at,
    end_at,
    driver,
    phone,
    cancellation,
    amount: money?.amount ?? null,
    currency: money?.currency ?? null,
    travelers: person ? [person] : [],
  };
}

export const SUPPLIER_CANCELLATION_NOTE =
  "Annulation fournisseur — à rattacher au dossier existant, sans créer de voyage.";

export const QUOTE_CAVEAT_NOTE = "Devis — tarifs non bloqués, à confirmer.";

/** Le nom imprimé du voyageur devient le titulaire si le mail ne l’a pas recopié. */
export function applyPrintedGuestNames(extract: BookingExtract): BookingExtract {
  const first = (extract.customer_first_name || "").trim();
  const last = (extract.customer_last_name || "").trim();
  if (first && last) return extract;
  const person = (extract.travelers || []).find(
    (row) =>
      (row.first_name || "").trim() &&
      (row.last_name || "").trim() &&
      !isPlaceholderTraveler(row.first_name, row.last_name)
  );
  if (!person) return extract;
  return {
    ...extract,
    customer_first_name: first || person.first_name,
    customer_last_name: last || person.last_name,
  };
}

function dayOf(value: string | null | undefined) {
  const day = (value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : "";
}

/** Dates et ville du séjour, seulement si un item les porte déjà. */
export function fillStayFromItems(extract: BookingExtract): BookingExtract {
  const items = extract.items || [];
  const starts = items.map((item) => dayOf(item.start_at)).filter(Boolean).sort();
  const ends = items
    .map((item) => dayOf(item.end_at) || dayOf(item.start_at))
    .filter(Boolean)
    .sort();
  const hotel = items.find((item) => item.kind === "hotel");
  const city = typeof hotel?.details?.city === "string" ? hotel.details.city.trim() : "";
  return {
    ...extract,
    start_date: (extract.start_date || "").trim() || starts[0] || extract.start_date,
    end_date: (extract.end_date || "").trim() || ends[ends.length - 1] || extract.end_date,
    destination: (extract.destination || "").trim() || city || extract.destination,
    title: (extract.title || "").trim() || city || extract.title,
  };
}

/**
 * Une confirmation classée annulée seulement à cause de la note automatique
 * (politique d’annulation dans le mail) redevient une confirmation.
 */
export function reopenFalseSupplierCancellation(
  extract: BookingExtract,
  subject: string
): BookingExtract {
  const stamped = applyPrintedGuestNames(extract);
  const notes = [stamped.notes_client, stamped.notes_internal]
    .flatMap((value) => (value || "").split("\n"))
    .map((line) => line.trim())
    .filter(Boolean);
  const onlyAutoNote = notes.length > 0 && notes.every((line) => line === SUPPLIER_CANCELLATION_NOTE);
  const confirmation = CONFIRMATION_SUBJECT.test(subject || "");
  if (
    stamped.document_status === "cancelled" &&
    onlyAutoNote &&
    confirmation &&
    !detectCancellationDocument(subject || "")
  ) {
    return { ...stamped, document_status: "confirmed", notes_client: null, notes_internal: null };
  }
  return stamped;
}

const CONFIRMATION_SUBJECT =
  /confirmation de voyage|booking confirmation|reservation confirmation/i;

export function parseNantipaConfirmation(text: string): ParsedHotel | null {
  if (!/NANTIPA/i.test(text) || !/Reservation Number/i.test(text)) return null;
  const ref =
    text.match(/(\d{4,})\s*Reservation Number/i)?.[1] ||
    text.match(/Reservation Number:\s*(\d{4,})/i)?.[1] ||
    null;
  const dates = text.match(/(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d{1,2}\/\d{1,2}\/\d{4})/);
  const villa = text.match(/\b(VILLA[^\n$]{0,40}?5PAX|\bVilla[^\n]{0,40})/i);
  const city = /Santa Teresa/i.test(text) ? "Santa Teresa" : null;
  return {
    hotel_name: "Nantipa",
    confirmation_ref: ref,
    city,
    address: null,
    start_at: dates ? parseUsMonthDayYear(dates[1]) : null,
    end_at: dates ? parseUsMonthDayYear(dates[2]) : null,
    included: [],
    rooms: villa ? [{ room: villa[1].replace(/\s+/g, " ").trim(), guests: null }] : [],
    website: extractHotelWebsite(text),
    phone: extractHotelPhone(text),
    email: extractHotelEmail(text),
  };
}

/** The Leela / confirmation anglaise `14-SEP-26`. Pas les 14:00/12:00 de politique. */
export function parseHotelConfirmationLetter(text: string): ParsedHotel | null {
  if (parseLittleEmperorsHotel(text) || parseNantipaConfirmation(text)) return null;
  if (!/RESERVATION CONFIRMATION/i.test(text) && !/Reservation Status/i.test(text)) {
    return null;
  }
  const checkIn = text.match(/Check In\s+(\d{1,2}-[A-Z]{3}-\d{2})/i);
  const checkOut = text.match(/Check Out\s+(\d{1,2}-[A-Z]{3}-\d{2})/i);
  if (!checkIn) return null;
  const ref =
    text.match(/Reservation Number\s+(\d{5,})/i)?.[1] ||
    text.match(/CRS Reference Number\s+(\d{5,})/i)?.[1] ||
    null;
  const hotel_name =
    text.match(/The Leela [A-Za-z]+/i)?.[0]?.trim() ||
    text.match(/stay at ([^\n.]+)/i)?.[1]?.trim() ||
    null;
  const room = text.match(/Room Type\s+([^\n]+)/i);
  const adults = text.match(/Adults Per Room\s+(\d+)/i);
  const address = text.match(
    /((?:Sahar|[A-Z][a-z]+,)[^.\n]*Mumbai[^.\n]*)/i
  );
  const city = /Mumbai/i.test(text) ? "Mumbai" : null;
  return {
    hotel_name,
    confirmation_ref: ref,
    city,
    address: address?.[1]?.replace(/\s+/g, " ").trim() || null,
    start_at: parseDdMonYy(checkIn[1]),
    end_at: checkOut ? parseDdMonYy(checkOut[1]) : null,
    included: [],
    rooms: [
      {
        room: room?.[1]?.trim() || null,
        guests: adults ? `${adults[1]} adulte${adults[1] === "1" ? "" : "s"}` : null,
      },
    ],
    needs_review: /TENTATIVE/i.test(text),
    website: extractHotelWebsite(text),
    phone: extractHotelPhone(text),
    email: extractHotelEmail(text),
  };
}

export type ParsedCar = {
  confirmation_ref: string | null;
  supplier: string;
  vehicle: string | null;
  pickup: string | null;
  dropoff: string | null;
  start_at: string | null;
  end_at: string | null;
};

function joinLocation(block: string) {
  return block
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .trim();
}

export function parseSixtCar(text: string): ParsedCar | null {
  if (!/\bSIXT\b/i.test(text)) return null;
  const pickupOn = text.match(/Pickup on\s+([^\n]+)/i);
  const returnOn = text.match(/Return on\s+([^\n]+)/i);
  if (!pickupOn) return null;
  const pickupLoc = text.match(
    /Pickup on[^\n]+\n([\s\S]{0,160}?)(?:Voir l[’']itin[eé]raire|See map|Return on)/i
  );
  const dropLoc = text.match(
    /Return on[^\n]+\n([\s\S]{0,160}?)(?:See map|Afficher|Ajoutez|Ce que vous)/i
  );
  const category = text.match(/cat[eé]gorie r[eé]serv[eé]e est\s+([^\n]+)/i);
  const model = text.match(/cat[eé]gorie r[eé]serv[eé]e est[^\n]+\n([^\n]+ou similaire)/i);
  const vehicle = [category?.[1], model?.[1]]
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(" · ");
  const ref =
    text.match(/Num[eé]ro de r[eé]servation\s*:\s*(\d{8,})/i)?.[1] ||
    text.match(/confirm[eé]e\s*:\s*#(\d{8,})/i)?.[1] ||
    null;
  return {
    confirmation_ref: ref,
    supplier: "SIXT",
    vehicle: vehicle || null,
    pickup: pickupLoc ? joinLocation(pickupLoc[1]) : null,
    dropoff: dropLoc ? joinLocation(dropLoc[1]) : null,
    start_at: parseFrEnDate(pickupOn[1]),
    end_at: returnOn ? parseFrEnDate(returnOn[1]) : null,
  };
}

export type ParsedTransfer = {
  pickup: string | null;
  dropoff: string | null;
  vehicle: string | null;
  start_at: string | null;
};

export function parseTransferConfirmation(text: string): ParsedTransfer | null {
  if (!/TRANSFER CONFIRMATION/i.test(text) && !/DROPOFF/i.test(text)) return null;
  if (!/Itin[eé]raire/i.test(text)) return null;
  const route = text.match(/Itin[eé]raire\s*:\s*([^\n]+)/i);
  const [pickup, dropoff] = (route?.[1] || "").split(/\s*→\s*|\s*->\s*/);
  const vehicle = text.match(/Type de v[eé]hicule\s*:\s*([^\n]+)/i);
  const date = text.match(/Date\s*:\s*([^\n]+)/i);
  const time = text.match(/Heure de prise en charge\s*:\s*([^\n]+)/i);
  let start: string | null = date ? parseFrEnDate(date[1]) : null;
  const hm = time?.[1]?.match(/(\d{1,2})h(\d{2})/i);
  if (start && hm && !start.includes("T")) {
    start = `${start}T${hm[1].padStart(2, "0")}:${hm[2]}:00`;
  }
  return {
    pickup: pickup?.trim() || null,
    dropoff: dropoff?.trim() || null,
    vehicle: vehicle?.[1]?.trim() || null,
    start_at: start,
  };
}

export function isQuoteDocument(text: string) {
  return (
    /^Devis/im.test(text) ||
    /Passion Collection/i.test(text) ||
    /none are on hold/i.test(text)
  );
}

export function isToucanActivities(text: string) {
  return /TOUCAN DISCOVERY/i.test(text);
}

export function isMaevaStay(text: string) {
  if (!/maeva\.com/i.test(text)) return false;
  return (
    /N[°ºo]?\s*DE DOSSIER/i.test(text) ||
    /VOS OPTIONS/i.test(text) ||
    /Forfaits Remont[ée]es M[ée]caniques/i.test(text) ||
    /Pierre\s*&\s*Vacances/i.test(text)
  );
}

const MAEVA_MONEY = /([0-9]{1,3}(?:[\s\u00a0.][0-9]{3})*,[0-9]{2}|[0-9]+,[0-9]{2})\s*€/;

function tidyMaevaLabel(label: string) {
  return label
    .replace(/\(Forfaits?\s+\d+\s+[Jj]ours cons[eé]cutifs\)/gi, "")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s+/g, " ")
    .trim();
}

function parseMaevaDateOnly(chunk: string, yearHint?: string | null): string | null {
  const full = parseFrEnDate(chunk, yearHint);
  if (full) return full.slice(0, 10);
  const named = chunk.match(/(\d{1,2})\s+([A-Za-zàâéèêëïîôùûüç.]+)/i);
  if (!named || !yearHint) return null;
  const mm = monthNum(named[2]);
  if (!mm) return null;
  return `${yearHint}-${mm}-${named[1].padStart(2, "0")}`;
}

function isMaevaNoise(line: string) {
  return /cagnotte|r[eé]seaux sociaux|instagram|bon d['’][eé]change|compte voyageur|je t[eé]l[eé]charge|suivez-nous|vacances d['’][eé]t[eé]|#maeva|je fonce|c['’]est parti|modifier ma r[eé]servation|annuler ma r[eé]servation/i.test(
    line
  );
}

function maevaIncludedLine(label: string, qty: number) {
  const clean = tidyMaevaLabel(label);
  const adulte = clean.match(/Adulte de (\d+)\s+[àa]\s+(\d+)/i);
  if (adulte) return `${qty} × Adulte ${adulte[1]}–${adulte[2]} ans`;
  const enfant = clean.match(/Enfant de (\d+)\s+[àa]\s+(\d+)/i);
  if (enfant) return `${qty} × Enfant ${enfant[1]}–${enfant[2]} ans`;
  if (/casque enfant/i.test(clean)) return `${qty} × Casque enfant`;
  if (/cours collectifs/i.test(clean) || /ski journ[eé]e/i.test(clean)) {
    return `${qty} × Cours collectifs journée`;
  }
  return `${qty} × ${clean}`;
}

function parseMaevaOptionRows(block: string) {
  const raw = block
    .split(/\n/)
    .map((line) => line.replace(/[\t\u00a0]+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const rows: { label: string; qty: number; amount: number }[] = [];
  let i = 0;
  while (i < raw.length) {
    if (isMaevaNoise(raw[i])) {
      i += 1;
      continue;
    }
    let end = i;
    let joined = raw[i];
    while (end < raw.length && !MAEVA_MONEY.test(joined)) {
      end += 1;
      if (end - i > 3 || end >= raw.length) break;
      if (isMaevaNoise(raw[end])) break;
      joined = `${joined} ${raw[end]}`;
    }
    if (!MAEVA_MONEY.test(joined)) {
      i += 1;
      continue;
    }
    const withQty = joined.match(
      new RegExp(String.raw`^(.*?)\s+(\d+)\s+${MAEVA_MONEY.source}\s*$`, "i")
    );
    const withoutQty = joined.match(
      new RegExp(String.raw`^(.*?)\s+${MAEVA_MONEY.source}\s*$`, "i")
    );
    const label = (withQty?.[1] || withoutQty?.[1] || "").replace(/\s+/g, " ").trim();
    const amount = parsePrintedAmount(withQty?.[3] || withoutQty?.[2] || "");
    const qty = withQty ? Number(withQty[2]) : 1;
    if (label && amount) rows.push({ label, qty: Number.isFinite(qty) ? qty : 1, amount });
    i = MAEVA_MONEY.test(raw[i]) ? i + 1 : end + 1;
  }
  return rows;
}

export type ParsedMaevaExtra = {
  kind: "activity" | "insurance";
  title: string;
  start_at: string | null;
  end_at: string | null;
  duration: string | null;
  included: string[];
  city: string | null;
};

export type ParsedMaevaStay = {
  hotel: ParsedHotel;
  extras: ParsedMaevaExtra[];
  destination: string | null;
  confirmed: boolean;
};

function parseMaevaHotelName(text: string): string | null {
  const skipNext =
    /^(arriv[eé]e|retour|d[eé]part|avoriaz|appartement|r[eé]sidences de prestige|n[°ºo]|votre|maeva)/i;
  const oneLine = text.match(
    /R[ée]sidence\s+Pierre\s*&\s*Vacances(?:\s+Premium)?\s+L['’]Amara(?:\s*\*{2,})?/i
  );
  if (oneLine) {
    return oneLine[0].replace(/\s*\*{2,}/g, "").replace(/\s+/g, " ").trim();
  }
  const head = text.match(/((?:R[ée]sidence(?:s)?\s+)?Pierre\s*&\s*Vacances[^\n]*)/i);
  if (!head || head.index == null) return null;
  let name = head[1].replace(/\s*\*{2,}/g, "").replace(/\s+/g, " ").trim();
  const after = text.slice(head.index + head[0].length);
  const next = after.match(/^\s*\n\s*([^\n]+)/);
  const nextLine = (next?.[1] || "").replace(/\s*\*{2,}/g, "").trim();
  if (nextLine && !skipNext.test(nextLine) && nextLine.length < 80) {
    name = `${name} ${nextLine}`.replace(/\s+/g, " ").trim();
  }
  return name || null;
}

function parseMaevaExtras(
  text: string,
  startAt: string | null,
  endAt: string | null,
  city: string | null
): ParsedMaevaExtra[] {
  const section = text.split(/VOS OPTIONS/i)[1] || "";
  const totalAt = section.search(/\n\s*TOTAL\s+[0-9]/i);
  const block = totalAt >= 0 ? section.slice(0, totalAt) : section;
  const rows = parseMaevaOptionRows(block);
  type Group = ParsedMaevaExtra & { key: "forfaits" | "gear" | "lessons" | "insurance" };
  const groups: Group[] = [];
  let current: Group | null = null;

  function ensure(key: Group["key"], title: string, kind: Group["kind"]): Group {
    const hit = groups.find((row) => row.key === key);
    if (hit) return hit;
    const created: Group = {
      key,
      kind,
      title,
      start_at: startAt,
      end_at: endAt,
      duration: null,
      included: [],
      city,
    };
    groups.push(created);
    return created;
  }

  for (const row of rows) {
    if (row.amount <= 0) {
      current = null;
      continue;
    }
    if (/frais de dossier/i.test(row.label)) continue;
    if (
      /^TOTAL$/i.test(row.label) ||
      /^D[ée]j[àa] r[ée]gl[ée]/i.test(row.label) ||
      /^Reste [àa] r[ée]gler/i.test(row.label)
    ) {
      break;
    }
    const durationHit = row.label.match(/(\d+)\s*[Jj]ours cons[eé]cutifs/i);
    const duration = durationHit ? `${durationHit[1]} jours consécutifs` : null;

    if (/^Total\s+Forfaits/i.test(row.label) || /remont[eé]es m[eé]caniques/i.test(row.label)) {
      current = ensure("forfaits", "Forfaits Remontées Mécaniques", "activity");
      if (duration) current.duration = current.duration || duration;
      continue;
    }
    if (/^Total\s+Mat[eé]riel/i.test(row.label) || /mat[eé]riel de glisse/i.test(row.label)) {
      current = ensure("gear", "Location matériel de ski", "activity");
      continue;
    }
    if (/^Total\s+/i.test(row.label)) {
      current = null;
      continue;
    }
    if (/casque/i.test(row.label)) {
      const gear = ensure("gear", "Location matériel de ski", "activity");
      gear.included.push(maevaIncludedLine(row.label, row.qty));
      continue;
    }
    if (/assurance/i.test(row.label)) {
      const ins = ensure("insurance", tidyMaevaLabel(row.label) || "Assurance", "insurance");
      if (!ins.included.length) ins.title = tidyMaevaLabel(row.label) || ins.title;
      continue;
    }
    if (/cours collectifs/i.test(row.label) || /ski journ[eé]e/i.test(row.label)) {
      const lessons = ensure("lessons", "Cours collectifs journée", "activity");
      lessons.included.push(maevaIncludedLine(row.label, row.qty));
      current = lessons;
      continue;
    }
    if (/forfait/i.test(row.label) || /portes du soleil/i.test(row.label)) {
      const forfaits = ensure("forfaits", "Forfaits Les Portes du Soleil", "activity");
      if (/portes du soleil/i.test(row.label)) {
        forfaits.title = "Forfaits Les Portes du Soleil";
      }
      if (duration) forfaits.duration = forfaits.duration || duration;
      forfaits.included.push(maevaIncludedLine(row.label, row.qty));
      current = forfaits;
      continue;
    }
    if (current) {
      current.included.push(maevaIncludedLine(row.label, row.qty));
    }
  }

  return groups.filter((group) => group.kind === "insurance" || group.included.length);
}

export function parseMaevaStay(text: string): ParsedMaevaStay | null {
  if (!isMaevaStay(text)) return null;
  const year =
    text.match(/arriv[eé]e le\s*:\s*\d{1,2}\s+[A-Za-zàâéèêëïîôùûüç.]+\s+(20\d{2})/i)?.[1] ||
    text.match(/\b(20\d{2})\b/)?.[1] ||
    null;
  const arrival =
    text.match(/arriv[eé]e le\s*:?\s*(\d{1,2}\s+[A-Za-zàâéèêëïîôùûüç.]+(?:\s+20\d{2})?)/i)?.[1] ||
    "";
  const departure =
    text.match(
      /(?:d[eé]part|retour) le\s*:?\s*(\d{1,2}\s+[A-Za-zàâéèêëïîôùûüç.]+(?:\s+20\d{2})?)/i
    )?.[1] || "";
  const start_at = parseMaevaDateOnly(arrival, year);
  const end_at = parseMaevaDateOnly(departure, year);
  const destination =
    text.match(/Votre r[eé]servation [àa]\s+([A-Za-zàâéèêëïîôùûüç -]+?)\s+est/i)?.[1]?.trim() ||
    text.match(/^([A-Za-zàâéèêëïîôùûüç -]+)\s+-\s+Haute[-\s]Savoie/im)?.[1]?.trim() ||
    null;
  const city = destination || (text.match(/\bAvoriaz\b/i)?.[0] ?? null);
  const room = text.match(
    /Appartement\s+\d+\s+personnes(?:\s*-\s*\d+\s+chambres?)?(?:\s*-\s*Balcon)?/i
  );
  const occupancy =
    room?.[0]?.match(/(\d+)\s+personnes/i)?.[0] ||
    text.match(/(\d+)\s+pers\.?/i)?.[0]?.replace(/pers\.?/i, "personnes") ||
    null;
  const board = /Logement seul/i.test(text) ? "Logement seul" : null;
  const ref = text.match(/N[°ºo]?\s*DE DOSSIER\s*:?\s*(\d{5,})/i)?.[1] || null;
  const hotel_name = parseMaevaHotelName(text);
  const extras = parseMaevaExtras(text, start_at, end_at, city);
  return {
    hotel: {
      hotel_name,
      confirmation_ref: ref,
      city,
      address: null,
      start_at,
      end_at,
      included: [],
      rooms: room
        ? [{ room: room[0].replace(/\s+/g, " ").trim(), guests: occupancy }]
        : [],
      supplier: "maeva.com",
      occupancy,
      board,
    },
    extras,
    destination: city,
    confirmed: /est confirm[ée]e|est valid[ée]e/i.test(text),
  };
}

export const INGEST_FAMILIES = [
  "amadeus",
  "little_emperors",
  "nantipa",
  "hotel_letter",
  "sixt",
  "transfer",
  "quote",
  "toucan",
  "maeva",
  "transavia",
  "vueling",
  "expedia_taap_car",
  "expedia_taap",
  "identity",
  "unknown",
] as const;

export type IngestFamily = (typeof INGEST_FAMILIES)[number];

export const DENSE_VISION_THRESHOLD = 800;

export function classifyIngestFamily(text: string, filename = ""): IngestFamily {
  const name = filename.toLowerCase();
  if (/\bP<[A-Z]{3}/.test(text) || /\bP<[A-Z]{3}/.test(name)) return "identity";
  if (/passeport|passport/i.test(name) && /MRZ|TD[13]|IDFRA/i.test(text)) {
    return "identity";
  }
  if (isToucanActivities(text)) return "toucan";
  if (isMaevaStay(text)) return "maeva";
  if (/Reçu de Billet Electronique/i.test(text)) return "amadeus";
  if (
    /transavia/i.test(text) &&
    /num[eé]ro de r[eé]servation/i.test(text) &&
    /passagers/i.test(text)
  ) {
    return "transavia";
  }
  if (/vueling/i.test(text) && /\bVY\s*\d{2,4}\b/i.test(text) && /code de r[ée]servation|booking reference|c[oó]digo/i.test(text)) {
    return "vueling";
  }
  if (/\bSIXT\b/i.test(text) && /Pickup on/i.test(text)) return "sixt";
  if (isExpediaTaapCar(text)) return "expedia_taap_car";
  if (
    (/TRANSFER CONFIRMATION/i.test(text) || /DROPOFF/i.test(text)) &&
    /Itin[eé]raire/i.test(text)
  ) {
    return "transfer";
  }
  if (/(\btaap\b|\bexpedia\b)/i.test(text) && /voyageur|guest name|n[°ºo]?\s*de voyage|itinerary/i.test(text)) {
    return "expedia_taap";
  }
  if (/NANTIPA/i.test(text) && /Reservation Number/i.test(text)) return "nantipa";
  if (/Reservation Details/i.test(text) && /Booking Reference/i.test(text)) {
    return isQuoteDocument(text) ? "quote" : "little_emperors";
  }
  if (isQuoteDocument(text)) return "quote";
  if (/RESERVATION CONFIRMATION/i.test(text) || /Reservation Status/i.test(text)) {
    return "hotel_letter";
  }
  return "unknown";
}

function isIata(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z]{3}$/.test(value);
}

function flightItemComplete(item: BookingExtract["items"][number]) {
  return (
    item.kind === "flight" &&
    Boolean(item.details?.flight_number) &&
    Boolean(item.start_at) &&
    Boolean(item.confirmation_ref || item.details?.pnr) &&
    (isIata(item.details?.from) || Boolean(item.details?.city_from))
  );
}

export function parserItemsComplete(
  family: IngestFamily,
  items: BookingExtract["items"],
  travelers: BookingExtract["travelers"] = []
): boolean {
  if (!items.length) return false;
  if (family === "amadeus") {
    return items.every(
      (item) => flightItemComplete(item) && (isIata(item.details?.to) || Boolean(item.details?.city_to))
    );
  }
  if (family === "transavia" || family === "vueling") {
    return items.every(flightItemComplete) && travelers.some((row) => row.first_name || row.last_name);
  }
  if (
    family === "little_emperors" ||
    family === "nantipa" ||
    family === "hotel_letter"
  ) {
    return items.some(
      (item) =>
        item.kind === "hotel" &&
        Boolean(item.details?.hotel_name || item.title) &&
        Boolean(item.start_at)
    );
  }
  if (family === "sixt" || family === "expedia_taap_car") {
    return items.some(
      (item) =>
        item.kind === "car" &&
        Boolean(item.confirmation_ref) &&
        Boolean(item.start_at) &&
        Boolean(item.details?.vehicle || item.details?.pickup || item.title)
    );
  }
  if (family === "transfer") {
    return items.some(
      (item) =>
        item.kind === "transfer" &&
        Boolean(item.details?.pickup || item.details?.dropoff)
    );
  }
  if (family === "maeva") {
    const hotelOk = items.some(
      (item) =>
        item.kind === "hotel" &&
        Boolean(item.details?.hotel_name || item.title) &&
        Boolean(item.start_at)
    );
    if (!hotelOk) return false;
    return items
      .filter((item) => item.kind === "activity" || item.kind === "insurance")
      .every((item) => Boolean(item.title) && Boolean(item.start_at));
  }
  if (
    items.length > 0 &&
    items.every((item) => item.kind === "rail" && Boolean(item.start_at) && Boolean(item.details?.train_number))
  ) {
    return true;
  }
  return false;
}

export function shouldUseVision(opts: {
  denseChars: number;
  itemCount: number;
  family: IngestFamily;
  isImage: boolean;
  parserComplete: boolean;
}) {
  if (opts.parserComplete) return false;
  if (opts.family === "identity") return false;
  if (opts.isImage) return true;
  if (opts.denseChars < DENSE_VISION_THRESHOLD) return true;
  if (opts.itemCount === 0 && opts.family === "unknown") return true;
  return false;
}

export function structuredHintFromPdfText(text: string): string {
  const clean = redactIngestText(text);
  const bits: string[] = [];
  const flights = parseAmadeusFlights(clean);
  for (const flight of flights) bits.push(`VOL ${JSON.stringify(flight)}`);
  if (flights.length) {
    bits.push(
      "Plusieurs e-tickets du même vol (même n°, même jour) = UN item, details.ticket_count = nombre de vrais numéros de billet (13 chiffres). Prix saisi par l’agent = aller-retour (aller simple : ce vol). Aller-retour dans UN PDF = DEUX items. IATA 8 chiffres = code agence, pas un PNR. « AF/ZLFJIN » (code compagnie / PNR) n’est pas un passager. Un prénom ou un nom égal au PNR, ou un nom qui est un code compagnie, n’est pas un voyageur. « Scan for check-in » n’est pas un hôtel. Ne pas extraire la carte fidélité."
    );
  }
  const taapCar = parseExpediaTaapCar(clean);
  if (taapCar) {
    bits.push(
      `VOITURE ${JSON.stringify({
        vehicle: taapCar.vehicle,
        driver: taapCar.driver,
        pickup: taapCar.pickup,
        dropoff: taapCar.dropoff,
        start_at: taapCar.start_at,
        end_at: taapCar.end_at,
        confirmation_ref: taapCar.confirmation_ref,
        supplier: taapCar.supplier,
        phone: taapCar.phone,
        total: taapCar.amount,
        currency: taapCar.currency,
      })}`
    );
    bits.push(
      "Expedia TAAP location de voiture = UN item kind=car. Pas d’hôtel. amount = null. details.document_amount = prix payé. details.driver, details.phone, details.notes = conditions d’annulation imprimées, sinon null."
    );
  }
  const expedia = taapCar ? null : parseExpediaTaap(clean);
  const hotel =
    expedia?.hotel ||
    parseLittleEmperorsHotel(clean) ||
    parseNantipaConfirmation(clean) ||
    parseHotelConfirmationLetter(clean);
  if (expedia) {
    bits.push(
      `EXPEDIA ${JSON.stringify({
        hotel: expedia.hotel,
        travelers: expedia.travelers,
        total: expedia.amount,
        currency: expedia.currency,
      })}`
    );
    bits.push(
      "Expedia TAAP : le voyageur imprimé va dans travelers ET customer_first_name / customer_last_name. confirmation_ref = n° de voyage. Politique d’annulation ≠ cancelled. Phrase d’annulation imprimée → details.notes, sinon null."
    );
  }
  if (hotel) bits.push(`HOTEL ${JSON.stringify(hotel)}`);
  const transfer = parseTransferConfirmation(clean);
  if (transfer) bits.push(`TRANSFERT ${JSON.stringify(transfer)}`);
  const car = parseSixtCar(clean);
  if (car) {
    bits.push(`VOITURE ${JSON.stringify(car)}`);
    bits.push("SIXT = kind car. Pas de franchise, caution, TTC ni protection.");
  }
  if (isQuoteDocument(clean)) {
    bits.push("STATUT quote — ne pas extraire les montants NET ni les conditions d’annulation.");
  }
  if (isToucanActivities(clean)) {
    bits.push(
      "Toucan Discovery = activités. Les étapes hôtel du cadre ne sont pas des réservations."
    );
  }
  const transavia = parseTransaviaConfirmation(clean);
  if (transavia) {
    bits.push(
      `TRANSAVIA ${JSON.stringify({
        ref: transavia.confirmation_ref,
        flights: transavia.flights,
        travelers: transavia.travelers,
      })}`
    );
    bits.push(
      "Transavia : un item par vol, un aller-retour au même numéro reste deux lignes d’une carte. Les passagers imprimés vont dans travelers, une fois chacun. « Début de l’enregistrement » n’est pas l’heure du vol. Le total du billet est le prix fournisseur, jamais le prix de vente. Le total des services additionnels n’est pas le prix des billets."
    );
  }
  const maeva = parseMaevaStay(clean);
  if (maeva) {
    bits.push(`MAEVA ${JSON.stringify({ hotel: maeva.hotel, extras: maeva.extras })}`);
    bits.push(
      "maeva.com = résidence + prestations (forfaits, matériel, cours, assurance). confirmation_ref = n° de dossier sur l’hôtel seulement. Dates sans heure. Pas de frais de dossier ni de PAN."
    );
  }
  return bits.join("\n");
}

type ExtractItem = BookingExtract["items"][number];

function flightTitle(from: string | null, to: string | null, flightNumber: string | null) {
  const left = (from || "").trim();
  const right = (to || "").trim();
  if (left && right) return `${left} → ${right}`;
  return left || right || flightNumber || "Vol";
}

function allowanceLabel(value?: string | null) {
  const raw = (value || "").trim();
  if (!raw) return "";
  const compact = raw.replace(/\s+/g, "").toUpperCase();
  return /^\d+(?:PC|K)$/.test(compact) ? compact : raw;
}

function baggageSummary(segment: string | null, people: { baggage?: string | null }[]) {
  const tokens: string[] = [];
  const push = (value?: string | null) => {
    const token = allowanceLabel(value);
    if (!token || tokens.includes(token)) return;
    tokens.push(token);
  };
  push(segment);
  for (const person of people) push(person.baggage);
  return tokens.length ? tokens.join(" · ") : null;
}

function flightToItem(flight: ParsedAmadeusFlight): ExtractItem {
  const title = flightTitle(flight.city_from, flight.city_to, flight.flight_number);
  return {
    kind: "flight",
    title,
    supplier: flight.supplier,
    confirmation_ref: flight.confirmation_ref,
    start_at: flight.start_at,
    end_at: flight.end_at,
    amount: null,
    details: {
      airline: flight.airline,
      airline_iata: inferAirlineIata({
        airline: flight.airline,
        flight_number: flight.flight_number,
      }),
      flight_number: flight.flight_number,
      pnr: flight.pnr,
      from: flight.from,
      to: flight.to,
      city_from: flight.city_from,
      city_to: flight.city_to,
      cabin: flight.cabin,
      baggage: flight.baggage,
      terminal: flight.terminal,
      ...(flight.arrival_terminal ? { arrival_terminal: flight.arrival_terminal } : {}),
      seat: flight.seat,
      ...(flight.duration ? { duration: flight.duration } : {}),
      ...(flight.aircraft ? { aircraft: flight.aircraft } : {}),
      ...(flight.nonstop ? { nonstop: true } : {}),
    },
  };
}

function hotelToItem(hotel: ParsedHotel): ExtractItem {
  const item: ExtractItem = {
    kind: "hotel",
    title: hotel.hotel_name || "Hôtel",
    supplier:
      hotel.source_family === "little_emperors"
        ? hotel.supplier || "Little Emperors"
        : hotel.supplier || null,
    confirmation_ref: hotel.confirmation_ref,
    start_at: hotel.start_at,
    end_at: hotel.end_at,
    amount: null,
    details: {
      hotel_name: hotel.hotel_name,
      city: hotel.city,
      address: hotel.address,
      website: hotel.website || undefined,
      phone: hotel.phone || undefined,
      email: hotel.email || undefined,
      source_family: hotel.source_family || undefined,
      board: hotel.board || undefined,
      occupancy: hotel.occupancy || undefined,
      included: hotel.included,
      rooms: hotel.rooms,
      needs_review: hotel.needs_review || undefined,
      review_reason: hotel.needs_review ? TENTATIVE_REVIEW_REASON : undefined,
    },
  };
  if (!hotel.needs_review) return item;
  const snapped = snapshotReview(item);
  return { ...item, details: snapped.details as ExtractItem["details"] };
}

function maevaExtraToItem(extra: ParsedMaevaExtra): ExtractItem {
  return {
    kind: extra.kind,
    title: extra.title,
    supplier: "maeva.com",
    confirmation_ref: null,
    start_at: extra.start_at,
    end_at: extra.end_at,
    amount: null,
    details: {
      city: extra.city,
      duration: extra.duration,
      included: extra.included,
      meeting_point: extra.city,
    },
  };
}

function transferToItem(transfer: ParsedTransfer): ExtractItem {
  const title =
    [transfer.pickup, transfer.dropoff].filter(Boolean).join(" → ") || "Transfert";
  return {
    kind: "transfer",
    title,
    supplier: null,
    confirmation_ref: null,
    start_at: transfer.start_at,
    end_at: null,
    amount: null,
    details: {
      pickup: transfer.pickup,
      dropoff: transfer.dropoff,
      vehicle: transfer.vehicle,
    },
  };
}

function taapCarToItem(car: ParsedTaapCar): ExtractItem {
  const item = carToItem(car);
  return {
    ...item,
    title: car.vehicle || item.title,
    amount: null,
    details: {
      ...(item.details || {}),
      driver: car.driver || undefined,
      phone: car.phone || undefined,
      notes: car.cancellation || undefined,
      document_amount: car.amount ?? undefined,
      document_currency: car.currency || undefined,
      source_family: "expedia_taap_car",
    },
  };
}

function carToItem(car: ParsedCar): ExtractItem {
  const title = [car.supplier, car.vehicle].filter(Boolean).join(" · ") || "Location";
  return {
    kind: "car",
    title,
    supplier: car.supplier,
    confirmation_ref: car.confirmation_ref,
    start_at: car.start_at,
    end_at: car.end_at,
    amount: null,
    details: {
      pickup: car.pickup,
      dropoff: car.dropoff,
      vehicle: car.vehicle,
    },
  };
}

function preferIata(
  current: unknown,
  parsed: string | null | undefined
): string | null | undefined {
  if (parsed && /^[A-Z]{3}$/.test(parsed)) {
    if (typeof current !== "string" || !/^[A-Z]{3}$/.test(current)) return parsed;
  }
  if (typeof current === "string" && current) return current;
  return parsed ?? null;
}

function overlayItem(target: ExtractItem, incoming: ExtractItem) {
  target.supplier = target.supplier || incoming.supplier;
  target.confirmation_ref = target.confirmation_ref || incoming.confirmation_ref;
  target.start_at = target.start_at || incoming.start_at;
  target.end_at = target.end_at || incoming.end_at;
  if (!target.title || target.title === "Vol" || target.title === "Hôtel") {
    target.title = incoming.title;
  }
  const current = { ...(incoming.details || {}), ...(target.details || {}) };
  current.from = preferIata(current.from, incoming.details?.from);
  current.to = preferIata(current.to, incoming.details?.to);
  if (incoming.details?.flight_number && !current.flight_number) {
    current.flight_number = incoming.details.flight_number;
  }
  if (incoming.details?.airline && !current.airline) {
    current.airline = incoming.details.airline;
  }
  if (incoming.details?.airline_iata && !current.airline_iata) {
    current.airline_iata = incoming.details.airline_iata;
  }
  if (incoming.details?.pnr && !current.pnr) current.pnr = incoming.details.pnr;
  if (incoming.details?.city_from && !current.city_from) {
    current.city_from = incoming.details.city_from;
  }
  if (incoming.details?.city_to && !current.city_to) {
    current.city_to = incoming.details.city_to;
  }
  if (incoming.details?.cabin && !current.cabin) current.cabin = incoming.details.cabin;
  if (incoming.details?.terminal && !current.terminal) {
    current.terminal = incoming.details.terminal;
  }
  if (incoming.details?.seat && !current.seat) current.seat = incoming.details.seat;
  if ((target.kind || "") === "rail") {
    if (incoming.details?.train_number && !current.train_number) current.train_number = incoming.details.train_number;
    if (incoming.details?.voiture && !current.voiture) current.voiture = incoming.details.voiture;
    const passengers = mergeFlightPassengers(target.details, incoming.details);
    if (passengers.length) current.passengers = passengers;
  }
  if (incoming.details?.document_amount != null && current.document_amount == null) {
    current.document_amount = incoming.details.document_amount;
    current.document_currency =
      incoming.details.document_currency || current.document_currency;
  }
  if (incoming.kind === "hotel") {
    const roomsA = Array.isArray(current.rooms) ? current.rooms : [];
    const roomsB = Array.isArray(incoming.details?.rooms) ? incoming.details.rooms : [];
    if (roomsB.length && roomsA.length < roomsB.length) current.rooms = roomsB;
    const includedA = Array.isArray(current.included) ? current.included : [];
    const includedB = Array.isArray(incoming.details?.included) ? incoming.details.included : [];
    current.included = [...new Set([...includedA, ...includedB].filter(Boolean))];
    if (incoming.details?.hotel_name && !current.hotel_name) {
      current.hotel_name = incoming.details.hotel_name;
    }
    if (incoming.details?.city && !current.city) current.city = incoming.details.city;
    if (incoming.details?.address && !current.address) current.address = incoming.details.address;
    if (incoming.details?.website && !current.website) current.website = incoming.details.website;
    if (current.source_family === "little_emperors") {
      current.phone = null;
      current.email = null;
    } else if (
      incoming.details?.source_family === "little_emperors" &&
      !current.phone &&
      !current.email
    ) {
      current.source_family = "little_emperors";
      current.phone = null;
      current.email = null;
    } else {
      if (incoming.details?.phone && !current.phone) current.phone = incoming.details.phone;
      if (incoming.details?.email && !current.email) current.email = incoming.details.email;
    }
    if (incoming.details?.board && !current.board) current.board = incoming.details.board;
    if (incoming.details?.occupancy && !current.occupancy) {
      current.occupancy = incoming.details.occupancy;
    }
    if (incoming.details?.notes && !current.notes) current.notes = incoming.details.notes;
    if (incoming.supplier && !target.supplier) target.supplier = incoming.supplier;
    const hotelName =
      typeof current.hotel_name === "string" ? current.hotel_name.trim() : "";
    if (hotelName) target.title = hotelName;
  }
  if (incoming.kind === "activity" || incoming.kind === "insurance") {
    const includedA = Array.isArray(current.included) ? current.included : [];
    const includedB = Array.isArray(incoming.details?.included) ? incoming.details.included : [];
    current.included = [...new Set([...includedA, ...includedB].filter(Boolean))];
    if (incoming.details?.duration && !current.duration) {
      current.duration = incoming.details.duration;
    }
  }
  target.details = current;
}

function upsertHint(items: ExtractItem[], incoming: ExtractItem) {
  const hit = findMatchingItem(items, incoming);
  if (hit) overlayItem(hit, incoming);
  else items.push(incoming);
}

export function parsedItemsFromText(text: string, filename = ""): {
  items: ExtractItem[];
  status: BookingExtract["document_status"];
  notes: string[];
  travelers: BookingExtract["travelers"];
  title: string | null;
  destination: string | null;
} {
  const items: ExtractItem[] = [];
  const notes: string[] = [];
  let travelers: BookingExtract["travelers"] = [];
  let title: string | null = null;
  let destination: string | null = null;
  let status: BookingExtract["document_status"] = null;
  const clean = redactIngestText(text);
  const money = parseDocumentMoney(clean);
  const transavia = parseTransaviaConfirmation(clean);
  if (transavia) {
    transavia.flights.forEach((flight, index) => {
      const item = flightToItem(flight);
      if (index === 0 && transavia.ticket_total) {
        item.details = {
          ...(item.details || {}),
          document_amount: transavia.ticket_total.amount,
          document_currency: "EUR",
        };
      }
      items.push(item);
    });
    travelers = transavia.travelers;
    title = transavia.title;
    destination = transavia.destination;
    status = "confirmed";
  }
  const vueling = parseVuelingConfirmation(clean);
  if (vueling && !items.length) {
    for (const flight of vueling.flights) items.push(flightToItem(flight));
    if (!travelers.length) travelers = vueling.travelers;
    title = vueling.title;
    destination = vueling.destination;
    status = "confirmed";
  }
  const amadeus = parseAmadeusFlights(clean);
  const amadeusPrice = amadeus.length ? moneyForAmadeus(clean, money) : null;
  for (const flight of amadeus) {
    const item = withDocumentPrice(flightToItem(flight), amadeusPrice ? amadeusPrice.money : money);
    if (amadeusPrice?.taxCurrency && item.details) {
      item.details.tax_currency = amadeusPrice.taxCurrency;
      if (amadeusPrice.taxCurrency === "EUR" && item.details.document_currency === "USD") {
        delete item.details.document_amount;
        delete item.details.document_currency;
      }
      if (amadeusPrice.taxCurrency === "EUR" && !item.details.document_currency) {
        item.details.document_currency = "EUR";
      }
    }
    items.push(item);
  }
  if (amadeus.length && !travelers.length) {
    travelers = parseTicketPassengers(clean);
  }
  const taapCar = parseExpediaTaapCar(clean);
  if (taapCar) {
    items.push(taapCarToItem(taapCar));
    if (!travelers.length && taapCar.travelers.length) travelers = taapCar.travelers;
    status = status || "confirmed";
  }
  const maeva = parseMaevaStay(clean);
  if (maeva) {
    items.push(withDocumentPrice(hotelToItem(maeva.hotel), money));
    for (const extra of maeva.extras) items.push(maevaExtraToItem(extra));
    if (maeva.confirmed) status = status || "confirmed";
  } else if (!taapCar) {
    const expedia = parseExpediaTaap(clean);
    const hotel =
      expedia?.hotel ||
      parseLittleEmperorsHotel(clean) ||
      parseNantipaConfirmation(clean) ||
      parseHotelConfirmationLetter(clean);
    if (hotel) {
      const item = withDocumentPrice(hotelToItem(hotel), money);
      if (expedia?.amount) {
        item.details = {
          ...(item.details || {}),
          document_amount: expedia.amount,
          document_currency: expedia.currency || item.details?.document_currency || "EUR",
        };
      }
      if (expedia?.printed_cancellation) {
        item.details = { ...(item.details || {}), notes: expedia.printed_cancellation };
      }
      items.push(item);
      if (hotel.needs_review) {
        notes.push("Hôtel : réservation provisoire (tentative), à confirmer.");
      }
      if (!travelers.length && expedia?.travelers.length) travelers = expedia.travelers;
      if (!travelers.length && hotel.source_family === "little_emperors") {
        const named = parseLittleEmperorsGuests(clean);
        if (named.length) travelers = named;
      }
    }
  }
  for (const card of railCardsFromTicketText(clean, filename)) {
    items.push({
      kind: "rail",
      title: card.title,
      supplier: card.supplier,
      confirmation_ref: card.confirmation_ref,
      start_at: card.start_at,
      end_at: card.end_at,
      amount: null,
      details: card.details as BookingExtract["items"][number]["details"],
    });
  }
  const transfer = parseTransferConfirmation(clean);
  if (transfer) items.push(withDocumentPrice(transferToItem(transfer), money));
  const car = parseSixtCar(clean);
  if (car) items.push(withDocumentPrice(carToItem(car), money));
  if (isQuoteDocument(clean)) {
    status = "quote";
    notes.push(QUOTE_CAVEAT_NOTE);
  }
  if (detectCancellationDocument(clean)) {
    status = "cancelled";
    notes.push(SUPPLIER_CANCELLATION_NOTE);
  }
  const removedPassengers = detectRemovedPassengers(clean);
  const refund = parseRefundAmount(clean);
  if (isToucanActivities(clean)) {
    notes.push(
      "Toucan Discovery : activités uniquement ; les étapes du cadre ne sont pas des hôtels."
    );
  }
  if (travelers.length) {
    for (const item of items) {
      if (item.kind !== "flight") continue;
      const seat = typeof item.details?.seat === "string" ? item.details.seat.trim() : "";
      const passengers = travelers.map((row) => {
        const ticket = (row as { ticket_number?: unknown }).ticket_number;
        const last4 = (row as { ticket_last4?: unknown }).ticket_last4;
        const allowance = (row as { baggage?: unknown }).baggage;
        const number = typeof ticket === "string" && /^\d{13}$/.test(ticket) ? ticket : "";
        return {
          first_name: row.first_name,
          last_name: row.last_name,
          ...(number ? { ticket_number: number, ticket_last4: number.slice(-4) } : {}),
          ...(!number && typeof last4 === "string" && last4 ? { ticket_last4: last4 } : {}),
          ...(typeof allowance === "string" && allowance ? { baggage: allowance } : {}),
          ...(seat ? { seat } : {}),
        };
      });
      const numbers = realTicketList(passengers);
      const ticketCount = countRealTickets(passengers);
      const summary = baggageSummary(
        typeof item.details?.baggage === "string" ? item.details.baggage : null,
        passengers
      );
      const from = typeof item.details?.from === "string" ? item.details.from : "";
      const to = typeof item.details?.to === "string" ? item.details.to : "";
      const reason = typeof item.details?.review_reason === "string" ? item.details.review_reason : "";
      const falseIata = /^[A-Z]{3}$/.test(from) && /^[A-Z]{3}$/.test(to) && /iata/i.test(reason) && /imprim/i.test(reason);
      if (falseIata && item.details) {
        delete item.details.needs_review;
        delete item.details.review_reason;
        delete item.details.review_findings;
      }
      item.details = {
        ...(item.details || {}),
        passengers,
        ...(summary ? { baggage: summary } : {}),
        ...(numbers.length ? { ticket_numbers: numbers } : {}),
        ...(ticketCount != null ? { ticket_count: ticketCount } : {}),
        ...(removedPassengers.length ? { removed_passengers: removedPassengers } : {}),
        ...(refund != null ? { refund_amount: refund } : {}),
      };
    }
  } else if (removedPassengers.length || refund != null) {
    for (const item of items) {
      if (item.kind !== "flight") continue;
      item.details = {
        ...(item.details || {}),
        ...(removedPassengers.length ? { removed_passengers: removedPassengers } : {}),
        ...(refund != null ? { refund_amount: refund } : {}),
      };
    }
  }
  const confirmedBags = passengerBaggageFromConfirmation(clean);
  if (confirmedBags.length) {
    for (const item of items) {
      if (item.kind !== "flight") continue;
      const details = writeFlightBaggage({ ...(item.details || {}) }, { passengers: confirmedBags });
      const resume = flightBaggageView(details)?.resume;
      item.details = { ...details, ...(resume ? { baggage: resume } : {}) };
    }
    if (!travelers.length) {
      travelers = confirmedBags
        .map((row) => {
          const [first_name, ...rest] = row.nom.split(" ");
          return { first_name, last_name: rest.join(" ") };
        })
        .filter(
          (row) =>
            !isPlaceholderTraveler(row.first_name, row.last_name) && !passengerIsTariffNoise(row)
        );
    }
  }
  return { items: mergeExtractItems(items), status, notes, travelers, title, destination };
}

export function tagSourceFileName(items: ExtractItem[], name: string): ExtractItem[] {
  return items.map((item) => ({
    ...item,
    details: {
      ...(item.details || {}),
      source_file_name: item.details?.source_file_name || name,
    },
  }));
}

/** Complète / déduplique l’extract LLM avec les parseurs déterministes. */
export function applyStructuredHints(
  extract: BookingExtract,
  texts: string[]
): BookingExtract {
  const items: ExtractItem[] = [...(extract.items || [])];
  const extraNotes: string[] = [];
  let status = extract.document_status;
  let travelers = [...(extract.travelers || [])];
  let title = extract.title || "";
  let destination = extract.destination || "";

  for (const raw of texts) {
    const parsed = parsedItemsFromText(raw);
    for (const item of parsed.items) upsertHint(items, item);
    if (parsed.status === "cancelled") status = "cancelled";
    else if (parsed.status) status = status || parsed.status;
    extraNotes.push(...parsed.notes);
    if (!travelers.length && parsed.travelers.length) travelers = parsed.travelers;
    if (!title && parsed.title) title = parsed.title;
    if (!destination && parsed.destination) destination = parsed.destination;
  }

  const blob = texts.join("\n");
  if (blob.trim() && status === "cancelled" && !detectCancellationDocument(blob)) {
    status = "confirmed";
  }

  const rawNotes = joinAgencyNotes(extract.notes_internal, extract.notes_client, ...extraNotes);
  const notes_internal =
    status === "cancelled" || !rawNotes
      ? rawNotes
      : joinAgencyNotes(
          ...rawNotes.split("\n").filter((row) => row.trim() !== SUPPLIER_CANCELLATION_NOTE)
        );

  return applyPrintedGuestNames(
    fillStayFromItems({
      ...extract,
      document_status: status,
      title: title || extract.title,
      destination: destination || extract.destination,
      notes_client: null,
      notes_internal,
      travelers,
      items: mergeExtractItems(items),
    })
  );
}
