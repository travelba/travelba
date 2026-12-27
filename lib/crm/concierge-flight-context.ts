import { orderStays } from "./concierge-engine-dossier";
import { extractPlaces, parseNaturalDates } from "./concierge-travel-ask";
import type { ConciergeDossier, ConciergeStay } from "./whatsapp-concierge";
import type { ConciergeHistoryTurn } from "./whatsapp-conversation";

export type InferredFlightAsk = {
  origin: string;
  destination: string;
  start: string;
  end: string | null;
  roundTrip: boolean;
  passengers: number;
  stayId: string | null;
};

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase();
}

export function asksBareFlightTrip(message: string) {
  const text = fold(message);
  if (!/\b(vol|vols|avion)\b/.test(text)) return false;
  if (/\b(mon vol|prochain vol|votre vol)\b/.test(text) && !/\b(besoin|faut|voudrais|aller)\b/.test(text)) return false;
  return /\b(j'ai besoin|il me faut|il nous faut|voudrais|aller et retour|aller-retour|aller retour)\b/.test(text);
}

function stayCities(stay: ConciergeStay) {
  const found: string[] = [];
  const add = (value: string | null | undefined) => {
    const clean = (value || "").trim();
    if (clean && !found.some((row) => fold(row) === fold(clean))) found.push(clean);
  };
  add(stay.destination);
  add(stay.title);
  for (const item of stay.items) {
    if (item.kind === "hotel") add(item.toPlace || item.lines[0]);
    add(item.toPlace);
  }
  return found;
}

function discussedStay(message: string, history: ConciergeHistoryTurn[], dossier: ConciergeDossier, now: Date) {
  const corpus = [...history.map((row) => row.body), message].join("\n");
  const places = extractPlaces(corpus).map(fold);
  const ordered = orderStays(dossier.stays, now);
  const hit = ordered.find((stay) => stayCities(stay).some((city) => places.includes(fold(city)) || fold(corpus).includes(fold(city))));
  if (hit) return hit;
  if (ordered.length === 1) return ordered[0];
  const current = ordered.find((stay) => stay.startDate && stay.endDate && stay.startDate <= now.toISOString().slice(0, 10) && now.toISOString().slice(0, 10) <= stay.endDate);
  return current || ordered.find((stay) => stay.startDate && stay.startDate >= now.toISOString().slice(0, 10)) || ordered[0] || null;
}

function homeOrigin(dossier: ConciergeDossier, stay: ConciergeStay | null) {
  const home = (dossier.homeCity || "").trim();
  if (home) return home;
  const fromFlight = stay?.items.find((item) => item.kind === "flight" && item.fromPlace)?.fromPlace;
  if (fromFlight) return fromFlight;
  for (const other of dossier.stays) {
    const city = other.items.find((item) => item.kind === "flight" && item.fromPlace)?.fromPlace;
    if (city) return city;
  }
  return "";
}

/** Rattache « j’ai besoin d’un vol aller et retour » au séjour déjà en discussion. */
export function inferFlightAsk(input: {
  message: string;
  history?: ConciergeHistoryTurn[];
  dossier: ConciergeDossier;
  now?: Date;
}): InferredFlightAsk | null {
  if (!asksBareFlightTrip(input.message)) return null;
  const now = input.now || new Date();
  const history = input.history || [];
  const stay = discussedStay(input.message, history, input.dossier, now);
  const destination = extractPlaces(input.message)[0] || (stay ? stayCities(stay)[0] : "") || stay?.destination || stay?.title || "";
  if (!destination) return null;
  let start = stay?.startDate || null;
  let end = stay?.endDate || null;
  for (const row of history.filter((item) => item.direction === "inbound")) {
    const dates = parseNaturalDates(row.body, now);
    if (dates?.start && !dates.monthOnly) {
      start = dates.start;
      end = dates.end || end;
    }
  }
  const asked = parseNaturalDates(input.message, now);
  if (asked?.start && !asked.monthOnly) {
    start = asked.start;
    end = asked.end || end;
  }
  if (!start) return null;
  const origin = homeOrigin(input.dossier, stay);
  if (!origin || fold(origin) === fold(destination)) return null;
  const roundTrip = /\b(aller et retour|aller-retour|aller retour|retour)\b/.test(fold(input.message)) || Boolean(end && end !== start);
  const passengers = Math.max(1, (input.dossier.travelers || []).filter((row) => !stay || row.bookingId === stay.id).length || 1);
  return {
    origin,
    destination,
    start,
    end: roundTrip ? end || start : null,
    roundTrip,
    passengers,
    stayId: stay?.id || null,
  };
}

export function flightAskHint(ask: InferredFlightAsk) {
  const retour = ask.roundTrip && ask.end && ask.end !== ask.start ? `, retour ${ask.end}` : "";
  return `Demande de vol rattachée au voyage en cours : ${ask.origin} → ${ask.destination}, aller ${ask.start}${retour}, ${ask.passengers} voyageur(s). Appelle recherche_vols tout de suite pour l’aller. Ne demande pas le trajet, les dates ni le nombre de voyageurs.`;
}
