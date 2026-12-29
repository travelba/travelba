import { extractPlaces, parseNaturalDates } from "./concierge-travel-ask";
import { frenchLongDate } from "./concierge-when";
import { asksCancelIntent } from "./concierge-cancel-intent";
import { isShortAck } from "./concierge-whatsapp-format";
import { withConciergeSignature } from "./whatsapp";
import type { ConciergeDossier, ConciergeTurn } from "./whatsapp-concierge";
import type { ConciergeHistoryTurn } from "./whatsapp-conversation";

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase();
}

const MONTHS: Record<string, number> = {
  janvier: 1,
  fevrier: 2,
  mars: 3,
  avril: 4,
  mai: 5,
  juin: 6,
  juillet: 7,
  aout: 8,
  septembre: 9,
  octobre: 10,
  novembre: 11,
  decembre: 12,
};

const WEEKDAY = "lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche";

export type NewTripFacts = {
  destination: string | null;
  start: string | null;
  end: string | null;
  adults: number | null;
  hotel: string | null;
  services: string[];
  equipment: string[];
};

function iso(year: number, month: number, day: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** « du jeudi 7 au dimanche 10 janvier 2027 », avec ou sans jour de semaine. */
export function parseStayRange(message: string, now = new Date()) {
  const text = fold(message);
  const range = text.match(
    new RegExp(
      `\\b(?:du\\s+)?(?:(?:${WEEKDAY})\\s+)?(\\d{1,2})(?:er)?\\s+au\\s+(?:(?:${WEEKDAY})\\s+)?(\\d{1,2})(?:er)?\\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?:\\s+(\\d{4}))?`
    )
  );
  if (range) {
    const month = MONTHS[range[3] || ""] || 0;
    const year = range[4] ? Number(range[4]) : now.getUTCFullYear() + (month < now.getUTCMonth() + 1 ? 1 : 0);
    const start = iso(year, month, Number(range[1]));
    const end = iso(year, month, Number(range[2]));
    if (start && end && end >= start) return { start, end };
  }
  const parsed = parseNaturalDates(message, now);
  if (parsed?.start && parsed.end && !parsed.monthOnly) return { start: parsed.start, end: parsed.end };
  return null;
}

function destinationOf(message: string) {
  const named = message.match(
    /\b(?:s[ée]jour|voyage|trip)\s+(?:à|a|in|to)\s+([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’-]+)/i
  );
  if (named?.[1]) return named[1].replace(/\s+/g, " ").trim();
  const places = extractPlaces(message).filter((place) => !/^(paris|lyon|transport|suissa)$/i.test(place));
  return places[0] || null;
}

function hotelOf(message: string) {
  const named = message.match(/\b((?:[A-ZÀ-Ÿ][\wÀ-ÿ'’-]*\s+)?H[ôo]tel(?:\s*&\s*Spa)?(?:\s+[A-ZÀ-Ÿ][\wÀ-ÿ'’-]*){0,3})/);
  if (!named?.[1]) return null;
  return named[1].replace(/\s+/g, " ").replace(/\s+carte$/i, "").trim();
}

function adultsOf(message: string) {
  const text = fold(message);
  if (/\bdeux adultes\b|\b2 adultes\b|\bpour deux\b|\b2 personnes\b|\bdeux personnes\b/.test(text)) return 2;
  const numbered = text.match(/\b(\d+)\s+(?:adultes?|personnes?|voyageurs?)\b/);
  if (numbered) return Number(numbered[1]);
  return null;
}

function equipmentOf(message: string) {
  const text = fold(message);
  const found: string[] = [];
  if (/\bskis?\b/.test(text)) found.push("skis");
  if (/\bchaussures?\b/.test(text)) found.push("chaussures");
  if (/\bbatons?\b/.test(text)) found.push("bâtons");
  if (/\bcasques?\b/.test(text)) found.push("casques");
  return found;
}

function servicesOf(message: string) {
  const text = fold(message);
  const found: string[] = [];
  if (/\btrains?\b/.test(text)) found.push("train");
  if (/\btransferts?\b/.test(text)) found.push("transferts");
  if (/\b(hotel|hebergement|nuits?)\b/.test(text)) found.push("hôtel");
  if (/\b(forfaits?|ski)\b/.test(text)) found.push("forfaits de ski");
  if (equipmentOf(message).length || /\blocation\b.{0,40}\b(ski|equipement)/.test(text)) found.push("matériel de ski");
  return found;
}

export function readNewTripFacts(message: string, now = new Date()): NewTripFacts {
  const dates = parseStayRange(message, now);
  return {
    destination: destinationOf(message),
    start: dates?.start || null,
    end: dates?.end || null,
    adults: adultsOf(message),
    hotel: hotelOf(message),
    services: servicesOf(message),
    equipment: equipmentOf(message),
  };
}

function corpusOf(message: string, history: ConciergeHistoryTurn[]) {
  const inbound = history.filter((row) => row.direction === "inbound").map((row) => row.body);
  return [...inbound, message].join("\n");
}

/** Devis ou nouveau séjour : dates, destination, liste de prestations. Pas une annulation. */
export function asksNewStayQuote(message: string) {
  if (asksCancelIntent(message)) return false;
  const text = fold(message);
  const quote =
    /\b(devis|meilleur tarif|meilleur prix|demande de reservation|demande devis)\b/.test(text) ||
    (/\b(tarif|tarifs)\b/.test(text) && /\b(prestations?|ensemble|poste|detaill)/.test(text));
  if (!quote) return false;
  return (
    Boolean(destinationOf(message)) ||
    Boolean(parseStayRange(message)) ||
    /\b(hotel|train|nuits?|ski|transferts?|adultes?)\b/.test(text)
  );
}

export function isNewStayFollowUp(message: string, history: ConciergeHistoryTurn[]) {
  const text = fold(message).replace(/[.!?]+$/g, "").trim();
  if (!/^(demande de reservation|je confirme la demande|suite a ma demande)$/.test(text)) return false;
  return history.some((row) => row.direction === "inbound" && asksNewStayQuote(row.body));
}

export function stayIdForNewTrip(message: string, history: ConciergeHistoryTurn[], dossier: ConciergeDossier, now = new Date()) {
  const facts = readNewTripFacts(corpusOf(message, history), now);
  const dest = fold(facts.destination || "");
  if (!dest) return null;
  const hits = dossier.stays.filter((stay) => {
    const hay = fold([stay.destination, stay.title, ...(stay.items || []).map((item) => item.lines.join(" "))].join(" "));
    return hay.includes(dest);
  });
  return hits.length === 1 ? hits[0]!.id : null;
}

export function isNewTripTurn(message: string, history: ConciergeHistoryTurn[] = []) {
  return asksNewStayQuote(message) || isNewStayFollowUp(message, history);
}

function spokenRange(start: string | null, end: string | null) {
  if (!start) return "";
  if (!end || end === start) return frenchLongDate(start);
  const startDay = String(Number(start.slice(8, 10)));
  return `du ${startDay} au ${frenchLongDate(end)}`;
}

function recapBits(facts: NewTripFacts) {
  const bits: string[] = [];
  if (facts.destination) bits.push(facts.destination);
  if (facts.adults === 2) bits.push("deux adultes");
  else if (facts.adults) bits.push(`${facts.adults} personnes`);
  const when = spokenRange(facts.start, facts.end);
  if (when) bits.push(when);
  if (facts.services.includes("train")) bits.push("train");
  if (facts.services.includes("transferts")) bits.push("transferts");
  if (facts.hotel) bits.push(facts.hotel);
  else if (facts.services.includes("hôtel")) bits.push("hôtel");
  if (facts.services.includes("forfaits de ski") || facts.services.includes("matériel de ski")) {
    bits.push("forfaits et matériel de ski");
  }
  return bits;
}

export function newStayQuoteReply(message: string, history: ConciergeHistoryTurn[], now = new Date()) {
  const facts = readNewTripFacts(corpusOf(message, history), now);
  const recap = recapBits(facts);
  const lead = recap.length
    ? `J’ai bien reçu votre demande pour ${recap.join(", ")}.`
    : "J’ai bien reçu votre demande de devis.";
  return withConciergeSignature(
    `${lead} Je prépare la proposition détaillée, poste par poste, avec les conditions d’annulation.`
  );
}

export function equipmentConfirmReply(message: string, history: ConciergeHistoryTurn[], now = new Date()) {
  const facts = readNewTripFacts(corpusOf(message, history), now);
  const gear = facts.equipment.length ? facts.equipment.join(", ").replace(/, ([^,]*)$/, " et $1") : "skis, chaussures, bâtons et casques";
  const people = facts.adults === 2 || !facts.adults ? "deux personnes" : `${facts.adults} personnes`;
  return withConciergeSignature(
    `C’est noté : la location comprend ${gear} pour ${people}. Je prépare la proposition détaillée, poste par poste.`
  );
}

function lastOutbound(history: ConciergeHistoryTurn[]) {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]?.direction === "outbound") return history[i]!.body;
  }
  return "";
}

export function lastOutboundAskedEquipment(history: ConciergeHistoryTurn[]) {
  return /[ée]quipement|skis?|chaussures|b[aâ]tons|casques?/i.test(lastOutbound(history)) && /\?/.test(lastOutbound(history));
}

export function lastOutboundClosedQuote(history: ConciergeHistoryTurn[]) {
  const body = lastOutbound(history);
  return /proposition d[ée]taill[ée]e|location comprend|j[’']ai bien re[çc]u votre demande/i.test(body) && !/\?/.test(body);
}

export function planNewStayTurn(input: {
  message: string;
  history: ConciergeHistoryTurn[];
  dossier: ConciergeDossier;
  now?: Date;
}): ConciergeTurn | null {
  const now = input.now || new Date();
  const history = input.history || [];
  if (isShortAck(input.message) && lastOutboundClosedQuote(history)) {
    return {
      handoff: null,
      bookingId: stayIdForNewTrip(input.message, history, input.dossier, now),
      text: "",
      messages: [],
      cover: null,
      optOut: false,
      access: false,
      tools: [],
    };
  }
  if (isShortAck(input.message) && lastOutboundAskedEquipment(history)) {
    const text = equipmentConfirmReply(input.message, history, now);
    return {
      handoff: "quote",
      bookingId: stayIdForNewTrip(input.message, history, input.dossier, now),
      text,
      messages: [text],
      cover: null,
      optOut: false,
      access: false,
      tools: ["ouvrir_demande"],
    };
  }
  if (!isNewTripTurn(input.message, history)) return null;
  const text = newStayQuoteReply(input.message, history, now);
  return {
    handoff: "quote",
    bookingId: stayIdForNewTrip(input.message, history, input.dossier, now),
    text,
    messages: [text],
    cover: null,
    optOut: false,
    access: false,
    tools: ["ouvrir_demande"],
  };
}
