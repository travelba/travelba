import { addIsoDays } from "./dates";
import { civilDate, frenchLongDate, frenchWeekday } from "./concierge-when";
import type { ProposalDraft, TripBrief } from "./concierge-journey";
import { withConciergeSignature } from "./whatsapp";
import type { ConciergeDossier, ConciergeStay, ConciergeTurn, ReplyLang } from "./whatsapp-concierge";
import { messageLanguage } from "./whatsapp-concierge";
import type { ConciergeHistoryTurn } from "./whatsapp-conversation";
import {
  cabinFromMessage,
  searchConciergeFlights,
  type FlightSearchFn,
} from "./concierge-flight-search";
import {
  asksDirectFlights,
  asksOtherFlights,
  chosenTripText,
  fallbackFlightText,
  flightCommercialProposal,
  matchFlightChoice,
  outboundOfferText,
  preferFromMessage,
  laterDepartMin,
  momentFromClientMessage,
  returnOfferText,
  unpackFlightWishes,
  type FlightPickState,
} from "./concierge-flight-pick";
import { flightChoiceInteractive } from "./concierge-whatsapp-interactive";
import {
  chosenHotelText,
  fallbackHotelText,
  hotelOfferText,
  searchConciergeHotels,
  type HotelStayOption,
  type HotelStaySearchFn,
} from "./concierge-hotel-search";
import type { HotelRoomOccupancy } from "./hotel-search";
import { asksFlightReoffer, inferFlightAsk } from "./concierge-flight-context";

export type HeldStay = {
  id: string;
  reference: string;
  title: string;
  destination: string | null;
  startDate: string | null;
  endDate: string | null;
  cities: string[];
};

export type TravelDates = {
  start: string | null;
  end: string | null;
  monthOnly: boolean;
};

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
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const WEEKDAYS: Record<string, number> = {
  dimanche: 0,
  lundi: 1,
  mardi: 2,
  mercredi: 3,
  jeudi: 4,
  vendredi: 5,
  samedi: 6,
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const MONTH_ALT = Object.keys(MONTHS).join("|");
const WEEKDAY_ALT = Object.keys(WEEKDAYS).join("|");

const PLACE_STOP = new Set(
  [
    "bonjour",
    "hello",
    "salut",
    "merci",
    "oui",
    "non",
    "vol",
    "vols",
    "hotel",
    "hôtel",
    "train",
    "voiture",
    "quelle",
    "quel",
    "heure",
    "puis",
    "arriver",
    "arrivee",
    "bien",
    "aller",
    "vip",
    "sejour",
    "voyage",
    "reservation",
    "dossier",
    "agence",
    "concierge",
    "dates",
    "date",
    "depart",
    "retour",
    "mars",
    "avril",
    "mai",
    "juin",
    "juillet",
    "aout",
    "parisien",
    "client",
    "madame",
    "monsieur",
    "lendemain",
    "lendamin",
    "meme",
    "jour",
    "base",
    "toi",
    "moi",
    "vous",
    "nous",
    "elle",
    "ils",
    "fait",
    "fais",
    "peux",
    "peut",
    "avec",
    "pour",
    "dans",
    "sans",
    "cette",
    "votre",
    "notre",
    "mon",
    "mes",
    "une",
    "des",
    "les",
    "the",
    "and",
    "from",
  ].map((word) => word)
);

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’ʼ']/g, "'")
    .toLowerCase();
}

function iso(year: number, month: number, day: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const stamp = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const check = new Date(`${stamp}T12:00:00Z`);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) return null;
  return stamp;
}

function upcomingYear(month: number, day: number, now: Date, yearRaw?: string) {
  if (yearRaw) return Number(yearRaw);
  const today = civilDate(now, "Europe/Paris");
  const year = Number(today.slice(0, 4));
  const candidate = iso(year, month, day);
  if (candidate && candidate < today) return year + 1;
  return year;
}

function weekdayIndex(isoDate: string) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function nextWeekdayAfter(start: string, weekday: number) {
  let cursor = addIsoDays(start, 1);
  for (let i = 0; i < 7; i += 1) {
    if (weekdayIndex(cursor) === weekday) return cursor;
    cursor = addIsoDays(cursor, 1);
  }
  return addIsoDays(start, 1);
}

function titlePlace(value: string) {
  return value
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function cleanPlace(raw: string) {
  const cut = raw
    .replace(/[?.!,;:].*$/, "")
    .replace(/\b(?:du|au|de|des|from|for|en|le|la|les|un|une|qui|que|et|il|je|nous)\b.*$/i, "")
    .trim();
  const words = cut.split(/\s+/).filter(Boolean);
  const kept: string[] = [];
  for (const word of words) {
    const key = fold(word)
      .replace(/^(l|d)'/, "")
      .replace(/[^a-z-]/g, "");
    if (!key || PLACE_STOP.has(key) || MONTHS[key] || WEEKDAYS[key] || /^\d+$/.test(key)) break;
    if (key.length < 3) break;
    kept.push(word.replace(/^(l|d)['’]/i, ""));
    if (kept.length >= 3) break;
  }
  if (!kept.length) return null;
  return titlePlace(kept.join(" "));
}

export type TravelRoute = { origin: string | null; destination: string | null; places: string[] };

function pushPlace(found: string[], value: string | null) {
  if (!value) return;
  if (found.some((row) => fold(row) === fold(value))) return;
  found.push(value);
}

/** Origine et destination déjà nommées : « à Montpellier », « Paris Montpellier ». */
export function extractRoute(message: string): TravelRoute {
  const lines = message.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (lines.length > 1) {
    let origin: string | null = null;
    let destination: string | null = null;
    const places: string[] = [];
    for (const line of lines) {
      const route = extractRoute(line);
      for (const city of route.places) pushPlace(places, city);
      if (route.origin) origin = route.origin;
      if (route.destination) destination = route.destination;
    }
    return { origin, destination, places };
  }
  const text = message.replace(/\s+/g, " ").trim();
  const marked: string[] = [];
  const markedHits = text.matchAll(/(?:^|[^A-Za-zÀ-ÿ])(?:à|to|in|vers)\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’ -]{1,40})/gi);
  for (const hit of markedHits) pushPlace(marked, cleanPlace(hit[1] || ""));
  const folded = fold(text);
  const loose = folded.matchAll(/(?:^|[^a-z])(?:a|vers)\s+([a-z][a-z' -]{2,40})/g);
  for (const hit of loose) pushPlace(marked, cleanPlace(hit[1] || ""));

  const dashed = text.replace(/[–—−]/g, "-");
  const iataPair = dashed.match(/\b([A-Za-z]{3})\s*[-/]\s*([A-Za-z]{3})\b/);
  const pair =
    dashed.match(/\b([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{2,})\s*[-/]\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{2,})\b/) ||
    dashed.match(/\b([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’-]{2,})\s+([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’-]{2,})\b/);
  const pairOrigin = pair ? cleanPlace(pair[1] || "") : null;
  const pairDest = pair ? cleanPlace(pair[2] || "") : null;

  const places: string[] = [];
  for (const city of marked) pushPlace(places, city);
  if (iataPair) {
    pushPlace(places, iataPair[1].toUpperCase());
    pushPlace(places, iataPair[2].toUpperCase());
  }
  pushPlace(places, pairOrigin);
  pushPlace(places, pairDest);
  if (!places.length && text.split(/\s+/).length <= 3 && !/[?]/.test(text)) {
    for (const token of text.split(/\s+/)) {
      if (!/^[A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’-]{2,}$/.test(token)) continue;
      pushPlace(places, cleanPlace(token));
    }
  }

  const destination = (iataPair ? iataPair[2].toUpperCase() : null) || marked[0] || pairDest || places[places.length - 1] || null;
  const origin =
    (iataPair ? iataPair[1].toUpperCase() : null) ||
    (pairOrigin && destination && fold(pairOrigin) !== fold(destination)
      ? pairOrigin
      : places.find((city) => destination && fold(city) !== fold(destination)) || null);
  return { origin, destination, places };
}

/** Villes déjà nommées : « à Montpellier », « Paris Montpellier », « voyage à Nice ». */
export function extractPlaces(message: string) {
  return extractRoute(message).places;
}

export function parseNaturalDates(message: string, now = new Date()): TravelDates | null {
  const text = fold(message);
  const today = civilDate(now, "Europe/Paris");

  if (
    /\b(depart|aller)\b/.test(text) &&
    /\bdemain\b/.test(text) &&
    /\b(retour|apres-demain|apres demain)\b/.test(text) &&
    !/\bretour(?:\s+le)?\s+\d{1,2}\b/.test(text)
  ) {
    return { start: addIsoDays(today, 1), end: addIsoDays(today, 2), monthOnly: false };
  }
  if (/\bdemain\b/.test(text) && /\b(apres-demain|apres demain)\b/.test(text)) {
    return { start: addIsoDays(today, 1), end: addIsoDays(today, 2), monthOnly: false };
  }

  const range = text.match(
    new RegExp(
      `\\b(?:du\\s+)?(?:(?:${WEEKDAY_ALT})\\s+)?(\\d{1,2})(?:er)?\\s+au\\s+(?:(?:${WEEKDAY_ALT})\\s+)?(\\d{1,2})(?:er)?\\s+(${MONTH_ALT})(?:\\s+(\\d{4}))?`
    )
  );
  if (range) {
    const month = MONTHS[range[3]];
    const year = upcomingYear(month, Number(range[1]), now, range[4]);
    const start = iso(year, month, Number(range[1]));
    const end = iso(year, month, Number(range[2]));
    if (start && end && end >= start) return { start, end, monthOnly: false };
  }

  const outbound = text.match(
    new RegExp(
      `\\b(?:(?:depart|aller)\\s+)?(?:(${WEEKDAY_ALT})\\s+)?(\\d{1,2})(?:er)?\\s+(${MONTH_ALT})(?:\\s+(\\d{4}))?`
    )
  );
  const numberedReturn = text.match(
    new RegExp(`\\bretour(?:\\s+le)?\\s+(?:(${WEEKDAY_ALT})\\s+)?(\\d{1,2})(?:er)?(?:\\s+(${MONTH_ALT}))?(?:\\s+(\\d{4}))?`)
  );
  const weekdayReturn = text.match(new RegExp(`\\bretour\\s+(?:le\\s+)?(${WEEKDAY_ALT})\\b`));

  if (/\bdemain\b/.test(text) && numberedReturn?.[3]) {
    const month = MONTHS[numberedReturn[3]];
    const year = upcomingYear(month, Number(numberedReturn[2]), now, numberedReturn[4]);
    const end = iso(year, month, Number(numberedReturn[2]));
    const start = addIsoDays(today, 1);
    if (end && end >= start) return { start, end, monthOnly: false };
  }

  if (outbound) {
    const month = MONTHS[outbound[3]];
    const year = upcomingYear(month, Number(outbound[2]), now, outbound[4]);
    const start = iso(year, month, Number(outbound[2]));
    if (start) {
      let end: string | null = null;
      if (numberedReturn) {
        const endMonth = numberedReturn[3] ? MONTHS[numberedReturn[3]] : month;
        const endYear = numberedReturn[4] ? Number(numberedReturn[4]) : year;
        end = iso(endYear, endMonth, Number(numberedReturn[2]));
        if (end && end < start) end = iso(endYear + 1, endMonth, Number(numberedReturn[2]));
      } else if (weekdayReturn) {
        end = nextWeekdayAfter(start, WEEKDAYS[weekdayReturn[1]]);
      } else if (/\b(lendemain|lendamin)\b/.test(text)) {
        end = addIsoDays(start, 1);
      }
      return { start, end, monthOnly: false };
    }
  }

  if (numberedReturn && !outbound) {
    const monthName = numberedReturn[3];
    if (monthName) {
      const month = MONTHS[monthName];
      const year = upcomingYear(month, Number(numberedReturn[2]), now, numberedReturn[4]);
      const end = iso(year, month, Number(numberedReturn[2]));
      if (end) {
        const start = /\bdemain\b/.test(text) ? addIsoDays(today, 1) : null;
        return { start, end, monthOnly: false };
      }
    }
  }

  const travelWhen = /\b(vol|vols|avion|hotel|hôtel|depart|retour|rentrer|horaires?|nuit|nuits|sejour|séjour)\b/.test(text);
  if (travelWhen && /\bapres[- ]demain\b/.test(text) && !/\bdemain\b/.test(text.replace(/apres[- ]demain/g, ""))) {
    return { start: addIsoDays(today, 2), end: null, monthOnly: false };
  }
  if (travelWhen && /\bdemain\b/.test(text)) {
    return { start: addIsoDays(today, 1), end: null, monthOnly: false };
  }
  const weekdayOnly = travelWhen ? text.match(new RegExp(`\\b(?:(?:ce|le)\\s+)?(${WEEKDAY_ALT})\\b`)) : null;
  if (weekdayOnly && !/\b\d{1,2}\b/.test(text)) {
    const want = WEEKDAYS[weekdayOnly[1]];
    const todayDay = weekdayIndex(today);
    const delta = (want - todayDay + 7) % 7;
    return { start: addIsoDays(today, delta === 0 ? 7 : delta), end: null, monthOnly: false };
  }

  const monthOnly = text.match(new RegExp(`\\b(?:en|pour|courant)\\s+(${MONTH_ALT})(?:\\s+(\\d{4}))?\\b`));
  if (monthOnly) {
    const month = MONTHS[monthOnly[1]];
    const year = monthOnly[2] ? Number(monthOnly[2]) : upcomingYear(month, 1, now);
    const start = iso(year, month, 1);
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const end = iso(year, month, last);
    if (start && end) return { start, end, monthOnly: true };
  }

  return null;
}

function stayCities(stay: { destination: string | null; title: string; cities?: string[]; items?: ConciergeStay["items"] }) {
  const found = new Set<string>();
  const add = (value: string | null | undefined) => {
    const key = fold(value || "").trim();
    if (key.length >= 3) found.add(key);
  };
  add(stay.destination);
  add(stay.title);
  for (const city of stay.cities || []) add(city);
  for (const item of stay.items || []) {
    add(item.toPlace);
    add(item.fromPlace);
    for (const line of item.lines) add(line);
  }
  return [...found];
}

function mentionsCity(haystack: string[], city: string) {
  const key = fold(city);
  return haystack.some((row) => row === key || row.includes(key) || key.includes(row));
}

export function findStaysForCity(
  city: string,
  dossier: ConciergeDossier,
  held: HeldStay[] = []
): { stay: ConciergeStay | HeldStay; published: boolean }[] {
  const hits: { stay: ConciergeStay | HeldStay; published: boolean }[] = [];
  for (const stay of dossier.stays) {
    if (mentionsCity(stayCities(stay), city)) hits.push({ stay, published: true });
  }
  for (const stay of held) {
    if (dossier.stays.some((row) => row.id === stay.id)) continue;
    if (mentionsCity(stayCities(stay), city)) hits.push({ stay, published: false });
  }
  return hits;
}

export function heldStaysFromRaw(input: {
  bookings?: {
    id: string;
    reference: string;
    title: string | null;
    destination: string | null;
    start_date: string | null;
    end_date: string | null;
    visible_to_client?: boolean | null;
  }[] | null;
  items?: {
    booking_id: string;
    kind: string;
    title: string | null;
    details?: Record<string, unknown> | null;
  }[] | null;
}): HeldStay[] {
  const items = input.items || [];
  return (input.bookings || [])
    .filter((booking) => booking.visible_to_client !== true)
    .map((booking) => {
      const cities = new Set<string>();
      if (booking.destination) cities.add(booking.destination);
      if (booking.title) cities.add(booking.title);
      for (const item of items.filter((row) => row.booking_id === booking.id)) {
        const details = item.details || {};
        for (const key of ["city", "city_to", "city_from", "hotel_name"]) {
          const value = details[key];
          if (typeof value === "string" && value.trim()) cities.add(value.trim());
        }
        if (item.title) cities.add(item.title);
      }
      return {
        id: booking.id,
        reference: booking.reference,
        title: booking.title || booking.destination || "",
        destination: booking.destination,
        startDate: booking.start_date,
        endDate: booking.end_date,
        cities: [...cities],
      };
    });
}

function asksNewBookingVerb(message: string) {
  return /\b(il me faut|il nous faut|j'ai besoin|besoin d'|voudrais|veux|souhaite|reserver|reserve|fait moi|fais moi|faire un|nouveau|devis|tarif)\b/.test(
    fold(message)
  );
}

export function asksFlightShopping(message: string) {
  const text = fold(message);
  if (/\b(mon vol|prochain vol|votre vol|vol de retour)\b/.test(text) && !/\b(quels|quelles|options?|directs?|autres? horaires)\b/.test(text)) {
    return false;
  }
  const flightish = /\b(vol|vols|avion|horaires?)\b/.test(text);
  if (!flightish) return false;
  if (/\b(quels?|quelles?|directs?|options?|disponib|rentrer|horaires?)\b/.test(text)) return true;
  if (/\b(j'ai besoin|il me faut|il nous faut|voudrais|aller et retour|aller-retour)\b/.test(text)) return true;
  if (extractRoute(message).origin && extractRoute(message).destination) return true;
  return false;
}

export function asksHotelShopping(message: string) {
  const text = fold(message);
  if (/\b(mon hotel|mon hôtel|quel est mon hotel|quel est mon hôtel)\b/.test(text)) return false;
  if (
    /\b(quelle|quel)\s+(est\s+)?(la\s+|ma\s+)?chambre\b/.test(text) ||
    /\bc'?est quelle chambre\b/.test(text) ||
    (/\b(check[- ]?in|check[- ]?out)\b/.test(text) && /\b(heure|quand|quelle)\b/.test(text) && !/\b(late|early)\b/.test(text)) ||
    (/\breservation\b/.test(text) && /\b(quelle|chambre|check)\b/.test(text) && !/\b(tarif|prix|disponib|photo)\b/.test(text))
  ) {
    return false;
  }
  if (/\b(prend[s]?[- ]moi|je prends|je choisis|celle[- ]ci)\b/.test(text) && /\b(chambre|suite|classique)\b/.test(text)) {
    return false;
  }
  const hotelish = /\b(hotel|hôtel|hotels|hôtels|chambre|palace|bristol|ritz)\b/.test(text);
  const priced = /\b(tarif|tarifs|prix|disponib|combien|nuit|nuits|proposition|sejour|séjour)\b/.test(text);
  return hotelish && (priced || Boolean(parseNaturalDates(message)));
}

export function asksExistingFlightFact(message: string) {
  const text = fold(message);
  if (asksFlightShopping(message) || asksHotelShopping(message)) return false;
  if (asksNewBookingVerb(message) || asksReservationLookup(message)) return false;
  if (/\b(quel|quelle|quels|quelles|quand|heure|comment)\b/.test(text)) return true;
  return /\b(prochain vol|mon vol|vol retour|l'escale|escale|check-?out|enregistrement|carte d'embarquement|terminal|lit bebe|lit bébé|plan de cabine|cabine|siege|siège|bagage|salon|lounge|distance|meteo|météo|boeing|airbus)\b/.test(
    text
  );
}

export function asksReservationLookup(message: string) {
  const text = fold(message);
  return (
    /\b(ma|mon|mes|notre)\s+reservation/.test(text) ||
    /\b(trouve|trouves|trouver|voyez|vois|avez)\b.{0,40}\breservation/.test(text) ||
    /\bbase[- ]?toi sur ma reservation\b/.test(text) ||
    /\bsur ma reservation\b/.test(text)
  );
}

export function asksNewTravelService(message: string) {
  const text = fold(message);
  if (asksExistingFlightFact(message)) return false;
  const service = /\b(vol|vols|avion|hotel|hôtel|voiture|train|sejour|voyage|transfert|location)\b/.test(text);
  const want =
    /\b(il me faut|il nous faut|j'ai besoin|besoin d'|voudrais|veux|souhaite|reserver|reserve|fait moi|fais moi|faire un|nouveau|devis|tarif|disponib)\b/.test(
      text
    );
  if (service && want) return true;
  if (asksFlightShopping(message) || asksFlightReoffer(message) || asksHotelShopping(message)) return true;
  if (asksReservationLookup(message)) return true;
  if (/\bnouveau (sejour|voyage)\b|\bnew trip\b|\bdevis\b/.test(text)) return true;
  if (extractPlaces(message).length && /\b(pars|partir|vol|hotel|train|voiture)\b/.test(text)) return true;
  if (/\b(fait moi|fais moi|depart|retour)\b/.test(text) && parseNaturalDates(message)) return true;
  return false;
}

function conversationCorpus(message: string, history: ConciergeHistoryTurn[]) {
  const inbound = history.filter((row) => row.direction === "inbound").map((row) => row.body);
  return [...inbound, message].join("\n");
}

function lastOutbound(history: ConciergeHistoryTurn[]) {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]?.direction === "outbound") return history[i].body;
  }
  return "";
}

function spokenDay(isoDate: string) {
  return `${frenchWeekday(isoDate)} ${frenchLongDate(isoDate)}`;
}

function pickStay(hits: { stay: ConciergeStay | HeldStay; published: boolean }[]) {
  if (!hits.length) return null;
  const upcoming = hits.find((hit) => hit.stay.startDate);
  return upcoming || hits[0];
}

function mergeDates(current: TravelDates | null, incoming: TravelDates | null): TravelDates | null {
  if (!incoming) return current;
  if (!current) return incoming;
  if (incoming.monthOnly && !current.monthOnly && current.start) return current;
  return {
    start: incoming.start || current.start,
    end: incoming.end || current.end,
    monthOnly: incoming.monthOnly && current.monthOnly,
  };
}

function signedTurn(text: string, bookingId: string | null, handoff: ConciergeTurn["handoff"]): ConciergeTurn {
  const body = withConciergeSignature(text);
  return {
    handoff,
    bookingId,
    text: body,
    messages: [body],
    cover: null,
    optOut: false,
    access: false,
    tools: ["demande_voyage"],
  };
}

function commercialProposal(input: {
  kind: string;
  origin: string | null;
  destination: string | null;
  start: string | null;
  end: string | null;
  bookingId: string | null;
  message: string;
}): ProposalDraft {
  const route = [input.origin, input.destination].filter(Boolean).join(" → ");
  const dates = input.start && input.end ? `${input.start} → ${input.end}` : input.start || "";
  return {
    kind: "commercial",
    draftBody: [
      `Demande ${input.kind}`,
      route,
      dates,
      input.message.replace(/\s+/g, " ").trim().slice(0, 280),
      "Aucun paiement. Cotation et engagement à l’agence.",
    ]
      .filter(Boolean)
      .join(" · "),
    amounts: { currency: "EUR", net: null, sell: null, lines: [] },
    simulated: false,
    payload: {
      kind: input.kind,
      origin: input.origin,
      destination: input.destination,
      startDate: input.start,
      endDate: input.end,
      bookingId: input.bookingId,
      paiement: false,
      reservation: false,
    },
  };
}

function serviceKind(corpus: string) {
  const text = fold(corpus);
  if (/\b(voiture|location)\b/.test(text)) return "car";
  if (/\btrain\b/.test(text)) return "train";
  if (/\b(hotel|hôtel|chambre)\b/.test(text)) return "hotel";
  if (/\b(vol|vols|avion)\b/.test(text)) return "flight";
  return "stay";
}

function avoidRepeat(reply: string, previous: string, fallback: string) {
  const strip = (value: string) =>
    value
      .replace(/\n+Le Concierge(?:\s*-\s*Travel BA)?\.?\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
  if (strip(reply) && strip(reply) === strip(previous)) return fallback;
  return reply;
}

function passengerHint(message: string, brief: TripBrief) {
  if (brief.travellers && brief.travellers > 0) return brief.travellers;
  const text = fold(message);
  if (/\b(epouse|épouse|femme|mari|conjoint)\b/.test(text)) return 2;
  const numbered = text.match(/(\d{1,2})\s*(voyageurs|personnes|adultes|passagers)/);
  if (numbered) return Math.max(1, Number(numbered[1]));
  return 1;
}

async function shopFlights(input: {
  brief: TripBrief;
  message: string;
  origin: string;
  destination: string;
  start: string;
  end: string | null;
  bookingId: string | null;
  lang: ReplyLang;
  previous: string;
  searchFlights?: FlightSearchFn;
  flightEnv?: Record<string, string | undefined>;
}): Promise<{ turn: ConciergeTurn; brief: TripBrief; proposal: ProposalDraft | null }> {
  const lang = input.lang === "en" ? "en" : "fr";
  const roundTrip = Boolean(input.end && input.end !== input.start);
  const passengers = passengerHint(input.message, input.brief);
  const cabin = cabinFromMessage(input.message);
  const stored = input.brief.flightPick;
  const datesChanged =
    Boolean(stored) && (stored!.outboundDate !== input.start || (stored!.returnDate || null) !== (roundTrip ? input.end : null));
  const routeChanged =
    Boolean(stored) && (fold(stored!.origin) !== fold(input.origin) || fold(stored!.destination) !== fold(input.destination));
  const reoffer = asksFlightReoffer(input.message);
  let pick: FlightPickState =
    stored && !datesChanged && !routeChanged && !reoffer
      ? { ...stored }
      : {
          step: "outbound",
          roundTrip,
          origin: input.origin,
          destination: input.destination,
          outboundDate: input.start,
          returnDate: roundTrip ? input.end : null,
          outbound: [],
          inbound: [],
          chosenOutbound: null,
          chosenReturn: null,
          passengers,
          cabin,
          fallback: false,
        };

  const search = (query: Parameters<typeof searchConciergeFlights>[0]) =>
    searchConciergeFlights(query, { search: input.searchFlights, env: input.flightEnv });

  const finish = (text: string, proposal: ProposalDraft | null, next: FlightPickState) => {
    const brief: TripBrief = {
      ...input.brief,
      origin: input.origin,
      destination: input.destination,
      start: input.start,
      end: input.end,
      travellers: passengers,
      flightPick: next,
      stage: next.step === "done" || next.fallback ? "ready" : "ready",
    };
    const spoken = avoidRepeat(text, input.previous, text);
    const turn = signedTurn(spoken, input.bookingId, "quote");
    const choosing = next.step === "outbound" ? next.outbound : next.step === "return" ? next.inbound : [];
    if (choosing.length) {
      turn.interactive = flightChoiceInteractive({
        body: turn.text,
        flights: choosing,
        leg: next.step === "return" ? "retour" : "aller",
        lang,
      });
    }
    return { turn, brief, proposal };
  };

  const fallback = () => {
    pick = { ...pick, fallback: true, step: "done" };
    return finish(
      fallbackFlightText({
        origin: input.origin,
        destination: input.destination,
        start: input.start,
        end: roundTrip ? input.end : null,
        lang,
      }),
      flightCommercialProposal({
        origin: input.origin,
        destination: input.destination,
        start: input.start,
        end: roundTrip ? input.end : null,
        outbound: pick.chosenOutbound,
        inbound: pick.chosenReturn,
        passengers,
        bookingId: input.bookingId,
        fallback: true,
      }),
      pick
    );
  };

  if (pick.step === "done" && pick.chosenOutbound && (!roundTrip || pick.chosenReturn) && !asksOtherFlights(input.message) && !parseNaturalDates(input.message)) {
    return finish(
      chosenTripText({
        origin: input.origin,
        destination: input.destination,
        outboundDate: input.start,
        returnDate: pick.returnDate,
        outbound: pick.chosenOutbound,
        inbound: pick.chosenReturn,
        lang,
      }),
      null,
      pick
    );
  }

  if (pick.step === "outbound" && pick.outbound.length && !asksOtherFlights(input.message)) {
    const choice = matchFlightChoice(input.message, pick.outbound);
    if (choice === "ambiguous") {
      return finish(
        lang === "en"
          ? "Several outbound flights match. Please reply with the option number."
          : "Plusieurs vols aller correspondent. Indiquez le numéro de l’option.",
        null,
        pick
      );
    }
    if (choice) {
      pick = { ...pick, chosenOutbound: choice };
      if (!roundTrip) {
        pick = { ...pick, step: "done" };
        return finish(
          chosenTripText({
            origin: input.origin,
            destination: input.destination,
            outboundDate: input.start,
            returnDate: null,
            outbound: choice,
            inbound: null,
            lang,
          }),
          flightCommercialProposal({
            origin: input.origin,
            destination: input.destination,
            start: input.start,
            end: null,
            outbound: choice,
            inbound: null,
            passengers,
            bookingId: input.bookingId,
            fallback: false,
          }),
          pick
        );
      }
      const found = await search({
        origin: input.destination,
        destination: input.origin,
        date: input.end || input.start,
        adults: passengers,
        cabin,
        directOnly: asksDirectFlights(input.message),
      });
      if (!found.ok || !found.flights.length) return fallback();
      pick = { ...pick, inbound: found.flights, step: "return" };
      return finish(
        returnOfferText({
          origin: input.origin,
          destination: input.destination,
          date: input.end || input.start,
          chosen: choice,
          flights: found.flights,
          lang,
        }),
        null,
        pick
      );
    }
    if (!parseNaturalDates(input.message) && !asksOtherFlights(input.message)) {
      return finish(
        outboundOfferText({
          origin: input.origin,
          destination: input.destination,
          date: input.start,
          flights: pick.outbound,
          lang,
          returnDate: input.end,
        }),
        null,
        pick
      );
    }
  }

  if (pick.step === "return" && pick.inbound.length && pick.chosenOutbound && !asksOtherFlights(input.message)) {
    const choice = matchFlightChoice(input.message, pick.inbound);
    if (choice === "ambiguous") {
      return finish(
        lang === "en"
          ? "Several return flights match. Please reply with the option number."
          : "Plusieurs vols retour correspondent. Indiquez le numéro de l’option.",
        null,
        pick
      );
    }
    if (choice && pick.chosenOutbound) {
      const outbound = pick.chosenOutbound;
      pick = { ...pick, chosenReturn: choice, step: "done" };
      return finish(
        chosenTripText({
          origin: input.origin,
          destination: input.destination,
          outboundDate: input.start,
          returnDate: pick.returnDate,
          outbound,
          inbound: choice,
          lang,
        }),
        flightCommercialProposal({
          origin: input.origin,
          destination: input.destination,
          start: input.start,
          end: pick.returnDate,
          outbound,
          inbound: choice,
          passengers,
          bookingId: input.bookingId,
          fallback: false,
        }),
        pick
      );
    }
    if (!parseNaturalDates(input.message) && !asksOtherFlights(input.message) && pick.chosenOutbound) {
      return finish(
        returnOfferText({
          origin: input.origin,
          destination: input.destination,
          date: input.end || input.start,
          chosen: pick.chosenOutbound,
          flights: pick.inbound,
          lang,
        }),
        null,
        pick
      );
    }
  }

  const prefer = preferFromMessage(input.message) || (asksOtherFlights(input.message) ? "evening" : null);
  const departMin = laterDepartMin(input.message, pick.step === "return" ? pick.inbound : pick.outbound);
  const moment = momentFromClientMessage(input.message);
  if (pick.step === "return" && pick.chosenOutbound) {
    const found = await search({
      origin: input.destination,
      destination: input.origin,
      date: input.end || input.start,
      adults: passengers,
      cabin,
      prefer: departMin ? null : prefer,
      departMin,
      moment: departMin ? null : moment,
      excludeIds: asksOtherFlights(input.message) ? pick.inbound.map((row) => row.id) : [],
      directOnly: asksDirectFlights(input.message),
    });
    if (!found.ok || !found.flights.length) return fallback();
    pick = { ...pick, inbound: found.flights, step: "return" };
    if (!pick.chosenOutbound) return fallback();
    return finish(
      returnOfferText({
        origin: input.origin,
        destination: input.destination,
        date: input.end || input.start,
        chosen: pick.chosenOutbound,
        flights: found.flights,
        lang,
      }),
      null,
      pick
    );
  }

  const found = await search({
    origin: input.origin,
    destination: input.destination,
    date: input.start,
    adults: passengers,
    cabin,
    prefer: departMin ? null : prefer,
    departMin,
    moment: departMin ? null : moment,
    excludeIds: asksOtherFlights(input.message) ? pick.outbound.map((row) => row.id) : [],
    directOnly: asksDirectFlights(input.message),
  });
  if (!found.ok || !found.flights.length) return fallback();
  pick = {
    ...pick,
    outbound: found.flights,
    inbound: [],
    chosenOutbound: null,
    chosenReturn: null,
    step: "outbound",
    fallback: false,
  };
  return finish(
    outboundOfferText({
      origin: input.origin,
      destination: input.destination,
      date: input.start,
      flights: found.flights,
      lang,
      returnDate: input.end,
    }),
    null,
    pick
  );
}

function hotelRooms(message: string): { rooms: HotelRoomOccupancy[]; needAges: boolean } {
  const text = fold(message);
  const adultsHit = text.match(/(\d{1,2})\s*adultes?/);
  const childrenHit = text.match(/(\d{1,2})\s*enfants?/);
  const roomsHit = text.match(/(\d{1,2})\s*chambres?/);
  const adults = Math.max(1, Math.min(6, adultsHit ? Number(adultsHit[1]) : 2));
  const childrenCount = Math.max(0, Math.min(4, childrenHit ? Number(childrenHit[1]) : 0));
  const roomCount = Math.max(1, Math.min(4, roomsHit ? Number(roomsHit[1]) : 1));
  const ages = [...text.matchAll(/\b(\d{1,2})\s*ans\b/g)].map((hit) => Number(hit[1])).filter((age) => age >= 0 && age <= 17);
  if (childrenCount > 0 && ages.length < childrenCount) return { rooms: [], needAges: true };
  const children = ages.slice(0, childrenCount).map((age) => ({ age }));
  const rooms: HotelRoomOccupancy[] = Array.from({ length: roomCount }, (_, index) => ({
    adults: index === 0 ? adults : adults,
    children: index === 0 ? children : [],
  }));
  if (children.length && roomCount > 1) return { rooms: [{ adults, children }], needAges: false };
  return { rooms, needAges: false };
}

function hotelSearchLabel(message: string, destination: string) {
  const named = message.match(/\b(?:h[ôo]tel|palace)\s+((?:Le |La |Les )?[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’ -]{1,40}?)(?=\s+(?:à|a|du|de|pour|,)|$)/i);
  const hotel = (named?.[1] || "").replace(/\s+/g, " ").trim();
  if (hotel && fold(hotel) !== fold(destination) && !/^(paris|miami|nice|londres|rome)$/i.test(hotel)) {
    return `${hotel} ${destination}`.trim();
  }
  return destination;
}

function hotelCommercialProposal(input: {
  destination: string;
  start: string;
  end: string;
  hotel: HotelStayOption | null;
  bookingId: string | null;
  fallback: boolean;
}): ProposalDraft {
  return {
    kind: "commercial",
    draftBody: [
      "Demande hôtel",
      input.destination,
      `${input.start} → ${input.end}`,
      input.hotel ? `${input.hotel.hotelName} · ${input.hotel.total} ${input.hotel.currency}` : "Disponibilité à confirmer",
      input.fallback ? "Recherche indisponible. Critères transmis." : "",
      "Aucun paiement. Aucune réservation sans validation agence.",
    ]
      .filter(Boolean)
      .join(" · "),
    amounts: {
      currency: input.hotel?.currency || "EUR",
      net: null,
      sell: input.hotel?.total ?? null,
      lines: [],
    },
    simulated: false,
    payload: {
      kind: "hotel",
      destination: input.destination,
      startDate: input.start,
      endDate: input.end,
      hotel: input.hotel,
      bookingId: input.bookingId,
      fallback: input.fallback,
      paiement: false,
      reservation: false,
      emission: false,
    },
  };
}

async function shopHotels(input: {
  brief: TripBrief;
  message: string;
  destination: string;
  start: string;
  end: string;
  bookingId: string | null;
  lang: ReplyLang;
  previous: string;
  searchHotels?: HotelStaySearchFn;
  hotelEnv?: Record<string, string | undefined>;
}): Promise<{ turn: ConciergeTurn; brief: TripBrief; proposal: ProposalDraft | null }> {
  const lang = input.lang === "en" ? "en" : "fr";
  const stored = input.brief.hotelPick || [];
  const choosing = stored.length > 0 && !asksHotelShopping(input.message);
  if (choosing) {
    const numbered = fold(input.message).match(/\b(?:la |l'|option |le |numero |n°\s*)?([1-4])\b/);
    const choice = numbered ? stored[Number(numbered[1]) - 1] : stored.find((row) => fold(input.message).includes(fold(row.hotelName)));
    if (choice) {
      const brief: TripBrief = {
        ...input.brief,
        destination: input.destination,
        start: input.start,
        end: input.end,
        hotelPick: stored,
        hotelChosen: choice,
        stage: "ready",
      };
      return {
        turn: signedTurn(chosenHotelText({ hotel: choice, lang }), input.bookingId, "quote"),
        brief,
        proposal: hotelCommercialProposal({
          destination: input.destination,
          start: input.start,
          end: input.end,
          hotel: choice,
          bookingId: input.bookingId,
          fallback: false,
        }),
      };
    }
  }
  const partySource = `${input.message}\n${input.brief.wishes || ""}`;
  const party = hotelRooms(partySource);
  const defaultOccupancy = !/(\d{1,2})\s*(adultes?|personnes|voyageurs|chambres?)/.test(partySource.toLowerCase());
  if (party.needAges) {
    const text = lang === "en" ? "Please tell me the age of each child." : "Indiquez l’âge de chaque enfant.";
    return { turn: signedTurn(text, null, "quote"), brief: { ...input.brief, stage: "dates" }, proposal: null };
  }
  const found = await searchConciergeHotels(
    {
      destination: hotelSearchLabel(input.message, input.destination),
      city: input.destination,
      checkIn: input.start,
      checkOut: input.end,
      rooms: party.rooms,
    },
    { search: input.searchHotels, env: input.hotelEnv }
  );
  if (!found.ok || !found.hotels.length) {
    const brief: TripBrief = {
      ...input.brief,
      destination: input.destination,
      start: input.start,
      end: input.end,
      hotelPick: [],
      hotelChosen: null,
      stage: "ready",
    };
    return {
      turn: signedTurn(
        fallbackHotelText({ destination: input.destination, checkIn: input.start, checkOut: input.end, lang }),
        input.bookingId,
        "quote"
      ),
      brief,
      proposal: hotelCommercialProposal({
        destination: input.destination,
        start: input.start,
        end: input.end,
        hotel: null,
        bookingId: input.bookingId,
        fallback: true,
      }),
    };
  }
  const brief: TripBrief = {
    ...input.brief,
    destination: input.destination,
    start: input.start,
    end: input.end,
    hotelPick: found.hotels,
    hotelChosen: null,
    stage: "ready",
  };
  return {
    turn: signedTurn(
      avoidRepeat(
        hotelOfferText({
          destination: input.destination,
          checkIn: input.start,
          checkOut: input.end,
          hotels: found.hotels,
          lang,
          rooms: party.rooms.length || 1,
          adults: party.rooms[0]?.adults || 2,
          defaultOccupancy,
        }),
        input.previous,
        hotelOfferText({
          destination: input.destination,
          checkIn: input.start,
          checkOut: input.end,
          hotels: found.hotels,
          lang,
          rooms: party.rooms.length || 1,
          adults: party.rooms[0]?.adults || 2,
          defaultOccupancy,
        })
      ),
      input.bookingId,
      "quote"
    ),
    brief,
    proposal: null,
  };
}

export async function planTravelAsk(input: {
  phone: string;
  message: string;
  dossier: ConciergeDossier;
  history?: ConciergeHistoryTurn[];
  brief?: TripBrief | null;
  heldStays?: HeldStay[];
  now?: Date;
  searchFlights?: FlightSearchFn;
  flightEnv?: Record<string, string | undefined>;
  searchHotels?: HotelStaySearchFn;
  hotelEnv?: Record<string, string | undefined>;
}): Promise<{ turn: ConciergeTurn; brief: TripBrief; proposal: ProposalDraft | null } | null> {
  const history = input.history || [];
  const now = input.now || new Date();
  const unpacked = unpackFlightWishes(input.brief?.wishes);
  const briefIn: TripBrief | null = input.brief
    ? {
        ...input.brief,
        origin: input.brief.origin || unpacked.origin,
        flightPick: input.brief.flightPick || unpacked.flightPick,
        hotelPick: input.brief.hotelPick || unpacked.hotelPick,
        hotelChosen: input.brief.hotelChosen || unpacked.hotelChosen,
        hotelBook: input.brief.hotelBook || unpacked.hotelBook,
        wishes: unpacked.flightPick || unpacked.hotelPick ? unpacked.wishes : input.brief.wishes,
      }
    : null;
  const picking = Boolean(briefIn?.flightPick && briefIn.flightPick.step !== "done");
  const hotelPicking = Boolean(briefIn?.hotelPick?.length && !briefIn.hotelChosen);
  const briefOpen = Boolean(briefIn && briefIn.stage !== "ready");
  const relevant =
    picking ||
    hotelPicking ||
    asksNewTravelService(input.message) ||
    asksReservationLookup(input.message) ||
    (briefOpen &&
      !asksExistingFlightFact(input.message) &&
      (Boolean(parseNaturalDates(input.message, now)) ||
        asksReservationLookup(input.message) ||
        extractPlaces(input.message).length > 0 ||
        asksOtherFlights(input.message) ||
        asksFlightReoffer(input.message) ||
        /\b(depart|retour|dates?|reservation|vol|hotel|train|voiture)\b/.test(fold(input.message))));
  if (!relevant) return null;
  if (asksExistingFlightFact(input.message)) return null;

  const lang: ReplyLang = messageLanguage(input.message);
  const corpus = conversationCorpus(input.message, history);
  const brief: TripBrief = {
    ...(briefIn || {
      phone: input.phone,
      destination: null,
      start: null,
      end: null,
      travellers: null,
      budget: null,
      wishes: null,
      stage: "destination" as const,
    }),
  };
  const routeNow = extractRoute(input.message);
  const routeAll = extractRoute(corpus);
  const storedDest = (brief.destination || "").trim();
  const keptDest =
    storedDest && storedDest.split(/\s+/).length <= 3 && !/\b(je|pars|reservation|dates)\b/i.test(storedDest)
      ? storedDest
      : null;
  const pickingNow = Boolean(brief.flightPick && brief.flightPick.step !== "done");
  const inferred = inferFlightAsk({
    message: input.message,
    history,
    dossier: input.dossier,
    now,
  });
  const destination = pickingNow
    ? brief.flightPick?.destination || inferred?.destination || keptDest || routeAll.destination || null
    : routeNow.destination || inferred?.destination || keptDest || routeAll.destination || null;
  const origin = pickingNow
    ? brief.flightPick?.origin || brief.origin || inferred?.origin || routeAll.origin || null
    : routeNow.origin || inferred?.origin || brief.origin || brief.flightPick?.origin || routeAll.origin || null;
  const placesNow = routeNow.places;

  let dates: TravelDates | null = brief.start
    ? { start: brief.start, end: brief.end, monthOnly: Boolean(brief.start && brief.end && brief.start.endsWith("-01") && brief.wishes === "month") }
    : null;
  for (const row of history.filter((item) => item.direction === "inbound")) {
    dates = mergeDates(dates, parseNaturalDates(row.body, now));
  }
  dates = mergeDates(dates, parseNaturalDates(input.message, now));
  const askedNow = parseNaturalDates(input.message, now);
  if (inferred?.start && (!askedNow?.start || askedNow.monthOnly)) {
    dates = { start: inferred.start, end: inferred.end, monthOnly: false };
  }

  const city = destination || origin || null;
  const hits = city ? findStaysForCity(city, input.dossier, input.heldStays || []) : [];
  if (hits.length > 1 && !asksNewBookingVerb(input.message) && !asksReservationLookup(input.message)) return null;
  const matched = hits.length === 1 ? hits[0] : pickStay(hits);
  if (matched?.stay.startDate && (!dates?.start || dates.monthOnly || asksReservationLookup(input.message) || /\bma reservation\b/.test(fold(corpus)))) {
    dates = {
      start: matched.stay.startDate,
      end: matched.stay.endDate || matched.stay.startDate,
      monthOnly: false,
    };
  }

  brief.destination = destination;
  brief.origin = origin;
  brief.start = dates?.start || null;
  brief.end = dates?.end || null;
  brief.wishes = dates?.monthOnly ? "month" : dates?.start && dates.end && !dates.monthOnly ? null : brief.wishes;
  brief.stage = !brief.destination ? "destination" : !brief.start || dates?.monthOnly ? "dates" : "ready";

  const previous = lastOutbound(history);
  const lookup = asksReservationLookup(input.message);
  const kindNow = serviceKind(input.message);
  const kind = kindNow !== "stay" ? kindNow : serviceKind(corpus);

  if (lookup && city && !matched) {
    const text = avoidRepeat(
      lang === "en"
        ? `I do not yet see a booking for ${city} in your file.`
        : `Je ne vois pas encore de réservation pour ${city} dans votre dossier.`,
      previous,
      lang === "en"
        ? `No ${city} booking is on file. I can prepare a request for the agency, nothing is booked.`
        : `Aucune réservation ${city} n’est au dossier. Je peux préparer la demande pour l’agence, rien n’est réservé.`
    );
    return { turn: signedTurn(text, null, "quote"), brief, proposal: null };
  }

  if (lookup && matched) {
    const start = matched.stay.startDate;
    const end = matched.stay.endDate;
    const when =
      start && end
        ? lang === "en"
          ? `from ${start} to ${end}`
          : `du ${frenchLongDate(start)} au ${frenchLongDate(end)}`
        : "";
    const text =
      lang === "en"
        ? `I see your ${city} stay${when ? ` ${when}` : ""}. I am using those dates.`
        : `Je vois votre séjour à ${city}${when ? ` ${when}` : ""}. Je m’appuie sur ces dates.`;
    brief.stage = start ? "ready" : brief.stage;
    const ready = Boolean(start && (origin || destination) && kind !== "stay");
    return {
      turn: signedTurn(text, matched.stay.id, ready ? "quote" : null),
      brief,
      proposal: ready
        ? commercialProposal({
            kind,
            origin,
            destination: city,
            start,
            end: end || start,
            bookingId: matched.stay.id,
            message: input.message,
          })
        : null,
    };
  }

  if (!destination) {
    const text = avoidRepeat(
      lang === "en" ? "Which destination should I prepare?" : "Pour quelle destination dois-je préparer cela ?",
      previous,
      lang === "en" ? "Tell me the city, and I will check your file." : "Indiquez-moi la ville, je vérifie votre dossier."
    );
    return { turn: signedTurn(text, null, "quote"), brief, proposal: null };
  }

  if (city && !matched && (asksReservationLookup(corpus) || /\bmon voyage a\b/.test(fold(corpus)))) {
    // Keep going: the client named a trip city, we already know there is no booking if they asked.
  }

  if (!dates?.start || dates.monthOnly) {
    if (city && !matched && (placesNow.includes(city) || asksNewTravelService(input.message))) {
      const missing =
        lang === "en"
          ? `I do not yet see a booking for ${city} in your file.`
          : `Je ne vois pas encore de réservation pour ${city} dans votre dossier.`;
      const month =
        dates?.monthOnly && dates.start
          ? lang === "en"
            ? ` I have noted ${frenchLongDate(dates.start).replace(/^\d+\s/, "")}.`
            : ` Je retiens ${frenchLongDate(dates.start).replace(/^\d+\s/, "")}.`
          : "";
      const ask =
        dates?.monthOnly
          ? lang === "en"
            ? " Which day should I use?"
            : " Quel jour dois-je retenir ?"
          : lang === "en"
            ? " Which dates should I use?"
            : " Quelles dates dois-je retenir ?";
      const text = avoidRepeat(`${missing}${month}${ask}`.trim(), previous, `${missing} Je transmets dès que le jour est clair.`.trim());
      return { turn: signedTurn(text, null, "quote"), brief, proposal: null };
    }
    const text = avoidRepeat(
      dates?.monthOnly
        ? lang === "en"
          ? "Which day should I use?"
          : "Quel jour dois-je retenir ?"
        : lang === "en"
          ? "Which dates should I use?"
          : "Quelles dates dois-je retenir ?",
      previous,
      lang === "en" ? "I still need the day of departure." : "Il me manque encore le jour du départ."
    );
    return { turn: signedTurn(text, null, "quote"), brief, proposal: null };
  }

  const start = dates.start;
  const end = dates.end;
  if ((kind === "hotel" || asksHotelShopping(input.message) || hotelPicking) && !lookup) {
    const hotelDest = destination || city || brief.destination;
    if (!hotelDest) {
      const text = lang === "en" ? "Which hotel or city should I check?" : "Quel hôtel ou quelle ville dois-je vérifier ?";
      return { turn: signedTurn(text, null, "quote"), brief, proposal: null };
    }
    if (!end || end === start) {
      const text =
        lang === "en"
          ? `${hotelDest}, ${spokenDay(start)}. Which departure date should I use?`
          : `${hotelDest}, ${spokenDay(start)}. Quelle date de départ dois-je retenir ?`;
      brief.stage = "dates";
      brief.destination = hotelDest;
      return { turn: signedTurn(text, null, "quote"), brief, proposal: null };
    }
    return shopHotels({
      brief,
      message: input.message,
      destination: hotelDest,
      start,
      end,
      bookingId: matched?.stay.id || null,
      lang,
      previous,
      searchHotels: input.searchHotels,
      hotelEnv: input.hotelEnv || input.flightEnv,
    });
  }
  if (kind === "flight" && origin && destination && fold(origin) !== fold(destination) && !lookup) {
    return shopFlights({
      brief,
      message: input.message,
      origin,
      destination,
      start,
      end,
      bookingId: matched?.stay.id || null,
      lang,
      previous,
      searchFlights: input.searchFlights,
      flightEnv: input.flightEnv,
    });
  }
  if (kind === "flight" && destination && !origin && !lookup) {
    const when =
      dates?.start && dates.end && dates.end !== dates.start
        ? lang === "en"
          ? `, ${spokenDay(dates.start)} to ${spokenDay(dates.end)}`
          : `, du ${spokenDay(dates.start)} au ${spokenDay(dates.end)}`
        : dates?.start
          ? `, ${spokenDay(dates.start)}`
          : "";
    const text = avoidRepeat(
      lang === "en"
        ? `${destination}${when}. Which city are you departing from?`
        : `${destination}${when}. De quelle ville partez-vous ?`,
      previous,
      lang === "en" ? "I still need the departure city." : "Il me manque encore la ville de départ."
    );
    brief.stage = "dates";
    return { turn: signedTurn(text, null, "quote"), brief, proposal: null };
  }
  const tripEnd = end || start;
  const route = origin && destination && fold(origin) !== fold(destination) ? `${origin} → ${destination}` : destination;
  const stayBit = matched
    ? lang === "en"
      ? ` I am using your ${city} booking.`
      : ` Je m’appuie sur votre réservation à ${city}.`
    : city
      ? lang === "en"
        ? ` I do not yet see a booking for ${city} in your file.`
        : ` Je ne vois pas encore de réservation pour ${city} dans votre dossier.`
      : "";
  const text =
    lang === "en"
      ? `${route}, ${spokenDay(start)} to ${spokenDay(tripEnd)}. I am passing this request to the agency. Nothing is booked.${stayBit}`
      : `${route}, du ${spokenDay(start)} au ${spokenDay(tripEnd)}. Je transmets cette demande à l’agence. Rien n’est réservé.${stayBit}`;
  brief.stage = "ready";
  brief.start = start;
  brief.end = tripEnd;
  return {
    turn: signedTurn(text, matched?.stay.id || null, "quote"),
    brief,
    proposal: commercialProposal({
      kind,
      origin,
      destination,
      start,
      end: tripEnd,
      bookingId: matched?.stay.id || null,
      message: corpus.slice(0, 280),
    }),
  };
}
