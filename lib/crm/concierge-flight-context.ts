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

/** « Re propose moi les vols », « Propose moi d’autres vols », « renvoie-moi les vols ». */
export function asksFlightReoffer(message: string) {
  const text = fold(message).replace(/\s+/g, " ").trim();
  if (/\b(mon vol|prochain vol|votre vol)\b/.test(text) && !/\b(re\s*-?\s*propose|autres vols|propositions?)\b/.test(text)) {
    return false;
  }
  if (/\b(re\s*-?\s*propose[rz]?|repropose[rz]?)\b/.test(text) && /\b(vol|vols|horaire|horaires|itineraire)\b/.test(text)) {
    return true;
  }
  if (
    /\b(propose[rz]?|renvoie|renvoyez|renvoyer|envoie|envoyer|fait|fais|faire)\b/.test(text) &&
    /\b((d'|des )?autres vols|propositions? (des |de |d')?vols|les vols)\b/.test(text)
  ) {
    return true;
  }
  return /\b((d'|des )?autres vols)\b/.test(text);
}

export function asksFlightShop(message: string) {
  return asksBareFlightTrip(message) || asksFlightReoffer(message);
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

function stayMatchesCorpus(stay: ConciergeStay, corpus: string) {
  const places = extractPlaces(corpus).map(fold);
  const folded = fold(corpus);
  return stayCities(stay).some((city) => places.includes(fold(city)) || folded.includes(fold(city)));
}

function discussedStay(message: string, history: ConciergeHistoryTurn[], dossier: ConciergeDossier, now: Date) {
  const ordered = orderStays(dossier.stays, now);
  const recent = [...history.slice(-10).map((row) => row.body), message].join("\n");
  const recentHit = ordered.find((stay) => stayMatchesCorpus(stay, recent));
  if (recentHit) return recentHit;
  const corpus = [...history.map((row) => row.body), message].join("\n");
  const hit = ordered.find((stay) => stayMatchesCorpus(stay, corpus));
  if (hit) return hit;
  if (ordered.length === 1) return ordered[0];
  const current = ordered.find((stay) => stay.startDate && stay.endDate && stay.startDate <= now.toISOString().slice(0, 10) && now.toISOString().slice(0, 10) <= stay.endDate);
  return current || ordered.find((stay) => stay.startDate && stay.startDate >= now.toISOString().slice(0, 10)) || ordered[0] || null;
}

function sameTripCity(left: ConciergeStay, right: ConciergeStay) {
  const a = stayCities(left).map(fold);
  const b = stayCities(right).map(fold);
  return a.some((city) => b.some((other) => city === other || city.includes(other) || other.includes(city)));
}

function staysTouch(left: ConciergeStay, right: ConciergeStay) {
  if (!left.startDate || !right.startDate) return false;
  const leftEnd = left.endDate || left.startDate;
  const rightEnd = right.endDate || right.startDate;
  return left.startDate <= rightEnd && right.startDate <= leftEnd;
}

/** Nuits consécutives dans la même ville : le séjour réel, pas un seul dossier. */
export function mergedStaySpan(seed: ConciergeStay, dossier: ConciergeDossier) {
  const pool = dossier.stays.filter((stay) => sameTripCity(seed, stay));
  const cluster = [seed];
  let grew = true;
  while (grew) {
    grew = false;
    for (const stay of pool) {
      if (cluster.some((row) => row.id === stay.id)) continue;
      if (cluster.some((row) => staysTouch(row, stay))) {
        cluster.push(stay);
        grew = true;
      }
    }
  }
  const starts = cluster.map((stay) => stay.startDate).filter((row): row is string => Boolean(row)).sort();
  const ends = cluster.map((stay) => stay.endDate || stay.startDate).filter((row): row is string => Boolean(row)).sort();
  return {
    start: starts[0] || seed.startDate,
    end: ends[ends.length - 1] || seed.endDate,
    stayIds: cluster.map((stay) => stay.id),
  };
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

function historyDates(history: ConciergeHistoryTurn[], now: Date) {
  let start: string | null = null;
  let end: string | null = null;
  for (const row of history.filter((item) => item.direction === "inbound")) {
    const dates = parseNaturalDates(row.body, now);
    if (dates?.start && !dates.monthOnly) {
      start = dates.start;
      end = dates.end || end;
    }
  }
  return { start, end };
}

/** Séjour discuté, y compris après un choix d’horaire. Les dates confirmées priment sur un ancien message. */
export function inferFlightTrip(input: {
  message: string;
  history?: ConciergeHistoryTurn[];
  dossier: ConciergeDossier;
  now?: Date;
}): InferredFlightAsk | null {
  const now = input.now || new Date();
  const history = input.history || [];
  const stay = discussedStay(input.message, history, input.dossier, now);
  const span = stay ? mergedStaySpan(stay, input.dossier) : null;
  const destination = extractPlaces(input.message)[0] || (stay ? stayCities(stay)[0] : "") || stay?.destination || stay?.title || "";
  if (!destination) return null;
  let start = span?.start || stay?.startDate || null;
  let end = span?.end || stay?.endDate || null;
  if (!start) {
    const prior = historyDates(history, now);
    start = prior.start;
    end = prior.end || end;
  }
  const asked = parseNaturalDates(input.message, now);
  if (asked?.start && !asked.monthOnly) {
    start = asked.start;
    end = asked.end || end;
  } else if (asked?.end && !asked.monthOnly) {
    end = asked.end;
  }
  if (!start) return null;
  const origin = homeOrigin(input.dossier, stay);
  if (!origin || fold(origin) === fold(destination)) return null;
  const roundTrip = /\b(aller et retour|aller-retour|aller retour|retour)\b/.test(fold(input.message)) || Boolean(end && end !== start);
  const stayIds = new Set(span?.stayIds || (stay ? [stay.id] : []));
  const passengers = Math.max(
    1,
    (input.dossier.travelers || []).filter((row) => !stayIds.size || stayIds.has(row.bookingId)).length || 1
  );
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

/** Rattache « j’ai besoin d’un vol aller et retour » ou « repropose les vols » au séjour déjà en discussion. */
export function inferFlightAsk(input: {
  message: string;
  history?: ConciergeHistoryTurn[];
  dossier: ConciergeDossier;
  now?: Date;
}): InferredFlightAsk | null {
  if (!asksFlightShop(input.message)) return null;
  return inferFlightTrip(input);
}

export function flightAskHint(ask: InferredFlightAsk, reoffer = false) {
  const retour = ask.roundTrip && ask.end && ask.end !== ask.start ? `, retour ${ask.end}` : "";
  const lead = reoffer
    ? "Le client demande de reproposer les vols. Un itinéraire déjà retenu ou un chiffrage en cours ne bloque pas : appelle recherche_vols tout de suite pour l’aller, sans filtre d’horaire, et renvoie les options. Ne dis pas que l’équipe vérifie ni que tu reproposeras plus tard."
    : "Appelle recherche_vols tout de suite pour l’aller, sans filtre d’horaire.";
  return `Demande de vol rattachée au voyage en cours : ${ask.origin} → ${ask.destination}, aller ${ask.start}${retour}, ${ask.passengers} voyageur(s). ${lead} Ne demande pas le trajet, les dates ni le nombre de voyageurs.`;
}

export function lastFlightOfferSens(history: ConciergeHistoryTurn[]): "aller" | "retour" | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const row = history[index];
    if (row.direction !== "outbound") continue;
    const body = fold(row.body);
    if (/horaire preferez-vous pour le retour|aller retenu|cet horaire vous convient-il pour le retour/.test(body)) return "retour";
    if (/vols? directs?|horaire preferez-vous pour l'aller|horaire preferez-vous pour l’aller/.test(body)) return "aller";
  }
  return null;
}

export function choosingShownFlight(message: string, history: ConciergeHistoryTurn[]) {
  if (!lastFlightOfferSens(history)) return false;
  const text = fold(message);
  if (/\b(plus tot|plus tard|plus que tard|apres|depart|matin|apres-midi|soir)\b/.test(text)) return false;
  if (/\b(ok|oui|celui|celle-la|celle la|option)\b/.test(text) && /\d{1,2}\s*h/.test(text)) return true;
  if (/^\s*\d{1,2}\s*h\s*\d{0,2}\s*$/.test(text)) return true;
  if (/\b(?:af|to)\s*\d{3,4}\b/.test(text)) return true;
  return false;
}

export function clocksFromLastFlightOffer(history: ConciergeHistoryTurn[]) {
  const last = [...history].reverse().find((row) => row.direction === "outbound" && /vols? directs?/i.test(row.body));
  if (!last) return [];
  return [...last.body.matchAll(/\b(\d{2})h(\d{2})\b/g)].map((row) => ({
    departLocal: `T${row[1]}:${row[2]}`,
  }));
}

export function retainedOutboundLead(message: string, history: ConciergeHistoryTurn[]) {
  const last = [...history].reverse().find((row) => row.direction === "outbound" && /vols? directs?/i.test(row.body));
  if (!last) return "L’aller est retenu.";
  const clock = fold(message).match(/\b(\d{1,2})\s*h\s*(\d{2})?\b/);
  const stamp = clock ? `${clock[1].padStart(2, "0")}h${clock[2] || ""}` : "";
  const line = last.body
    .split("\n")
    .map((row) => row.trim())
    .find((row) => stamp && fold(row).includes(stamp.replace(/h$/, "h")));
  const day = last.body.split("\n").map((row) => row.trim()).find((row) => /^(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/i.test(row));
  if (line) {
    const clean = line.replace(/^•\s*/, "");
    const when = day ? day.charAt(0).toLowerCase() + day.slice(1) : "";
    return when ? `L’aller du ${when} · ${clean} est retenu.` : `L’aller ${clean} est retenu.`;
  }
  return "L’aller est retenu.";
}
