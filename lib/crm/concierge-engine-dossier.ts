import { countriesForSelect, resolveCountryCode } from "@/lib/crm/countries";
import { addIsoDays } from "@/lib/crm/dates";
import { frenchLongDate } from "@/lib/crm/concierge-when";
import { ONLINE_CHECKIN_LABELS, type OnlineCheckinStatus } from "@/lib/crm/online-checkin";
import {
  destinationCountryName,
  entryForFrenchPassport,
  frenchEntryNeedsFormality,
  officialVisaApplyUrl,
  VISA_RULES_AS_OF,
} from "@/lib/crm/visa-fr";
import type { ConciergeHistoryTurn } from "@/lib/crm/whatsapp-conversation";
import type { ConciergeDossier, ConciergeItem, ConciergeStay } from "@/lib/crm/whatsapp-concierge";

export type EnginePhase = "en_cours" | "a_venir" | "passe";

export type EngineFlight = {
  sens: "aller" | "retour" | "autre";
  numero: string;
  de: string;
  vers: string;
  deCode: string;
  versCode: string;
  date: string | null;
  arriveeDate: string | null;
  heureLocale: string;
  heureParis: string;
  arriveeLocale: string;
  terminal: string;
  enregistrement: string;
  cartes: boolean;
  fuseau: string;
  etat: "a_venir" | "passe";
  acteur: string;
  bagages: string;
};

export type EngineStayView = {
  id: string;
  reference: string;
  phase: EnginePhase;
  titre: string;
  destination: string;
  debut: string | null;
  fin: string | null;
  hotel: string | null;
  hotels: EngineHotelStay[];
  passagers: string[];
  alias: string | null;
  vols: EngineFlight[];
};

export type EngineHotelStay = {
  nom: string;
  ville: string;
  categorie_chambre: string;
  pension: string;
  petit_dejeuner: string;
  check_in: string;
  check_out: string;
  arrivee: string | null;
  depart: string | null;
  nombre_chambres: number;
  occupation: string;
  reference: string;
  prix_client: number | null;
  devise: string;
};

export type EngineTraveler = {
  bookingId: string;
  firstName: string | null;
  lastName: string | null;
};

export type EngineCheckin = {
  flightNumber: string;
  status: string;
  actor?: string;
};

const SCHENGEN = new Set([
  "CDG", "ORY", "NCE", "LYS", "MRS", "TLS", "BOD", "NTE", "FCO", "MXP", "LIN", "BCN", "MAD", "AGP",
  "AMS", "BRU", "LIS", "OPO", "VIE", "ZRH", "GVA", "MUC", "FRA", "BER", "CPH", "ARN", "OSL", "HEL",
  "ATH", "PRG", "BUD", "WAW", "VCE", "NAP", "BLQ",
]);

const ALIAS_GROUPS = [
  ["cancun", "cancún", "riviera maya", "mayakoba", "playa del carmen", "tulum", "mexique"],
  ["rome", "roma", "italie"],
  ["paris"],
  ["nice", "côte d'azur", "cote d'azur"],
];

export function foldEngine(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase();
}

function parisDay(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return parts;
}

function phaseOf(stay: ConciergeStay, now: Date): EnginePhase {
  const today = parisDay(now);
  if (stay.startDate && stay.endDate && stay.startDate <= today && today <= stay.endDate) return "en_cours";
  if (stay.startDate && stay.startDate > today) return "a_venir";
  return "passe";
}

const PHASE_RANK: Record<EnginePhase, number> = { en_cours: 0, a_venir: 1, passe: 2 };

/** Heure murale d’un fuseau, exprimée à Paris. */
export function clockInParis(date: string | null, clock: string, timeZone: string) {
  const match = /^(\d{2})h(\d{2})$/.exec(clock || "");
  if (!date || !match) return clock || "";
  const zone = timeZone || "Europe/Paris";
  const [year, month, day] = date.split("-").map(Number);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!year || !month || !day) return clock;
  const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(utcGuess);
  const part = (type: string) => Number(formatted.find((row) => row.type === type)?.value || "0");
  const asUtc = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour") % 24, part("minute"), part("second"));
  const instant = new Date(utcGuess.getTime() - (asUtc - utcGuess.getTime()));
  const paris = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(instant);
  const h = paris.find((row) => row.type === "hour")?.value || "00";
  const m = paris.find((row) => row.type === "minute")?.value || "00";
  return `${h === "24" ? "00" : h}h${m}`;
}

/** Instant du départ, heure murale du fuseau. Null sans date ou sans heure. */
export function wallInstant(date: string | null, clock: string, timeZone: string): Date | null {
  const match = /^(\d{2})h(\d{2})$/.exec(clock || "");
  if (!date || !match) return null;
  const zone = timeZone || "Europe/Paris";
  const [year, month, day] = date.split("-").map(Number);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!year || !month || !day || hour > 23 || minute > 59) return null;
  const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  let formatted: Intl.DateTimeFormatPart[];
  try {
    formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(utcGuess);
  } catch {
    return utcGuess;
  }
  const part = (type: string) => Number(formatted.find((row) => row.type === type)?.value || "0");
  const asUtc = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour") % 24, part("minute"), part("second"));
  return new Date(utcGuess.getTime() - (asUtc - utcGuess.getTime()));
}

/** Passé dès que l’instant de départ est atteint. Sans heure, le jour civil de Paris décide. */
export function segmentEtat(date: string | null, clock: string, timeZone: string, now: Date): "a_venir" | "passe" {
  const instant = wallInstant(date, clock, timeZone);
  if (instant) return instant.getTime() <= now.getTime() ? "passe" : "a_venir";
  if (!date) return "a_venir";
  return date < parisDay(now) ? "passe" : "a_venir";
}

/** « Aujourd’hui » et « demain » se lisent à Paris, et seulement s’ils tombent juste. */
export function parisDayWord(date: string | null, now: Date): "aujourd'hui" | "demain" | null {
  if (!date) return null;
  const today = parisDay(now);
  if (date === today) return "aujourd'hui";
  if (date === addIsoDays(today, 1)) return "demain";
  return null;
}

export function sortFlights(rows: EngineFlight[]) {
  return [...rows].sort((a, b) =>
    `${a.date || "9999"}T${a.heureLocale || "99h99"}`.localeCompare(`${b.date || "9999"}T${b.heureLocale || "99h99"}`)
  );
}

export function nextSegment(rows: EngineFlight[]) {
  return sortFlights(rows.filter((row) => row.etat === "a_venir"))[0] || null;
}

export function describeSegment(row: EngineFlight, now: Date) {
  const absolute = row.date ? frenchLongDate(row.date) : "date inconnue";
  const word = parisDayWord(row.date, now);
  const when = word ? `le ${absolute} (${word})` : `le ${absolute}`;
  const zone = row.fuseau || "Europe/Paris";
  const heure = !row.heureLocale
    ? ""
    : zone === "Europe/Paris"
      ? ` à ${row.heureLocale}, heure locale (Europe/Paris)`
      : ` à ${row.heureLocale}, heure locale (${row.de || "aéroport de départ"})`;
  const route = [row.de, row.vers].filter(Boolean).join(" → ");
  const num = row.numero ? `${row.numero} ` : "";
  const place = route ? `${num}${route}` : num.trim() || "vol";
  const arrivee = row.arriveeLocale
    ? row.arriveeDate && row.date && row.arriveeDate !== row.date
      ? `, arrivée le ${frenchLongDate(row.arriveeDate)} à ${row.arriveeLocale}`
      : `, arrivée ${row.arriveeLocale}`
    : "";
  return `${place}, ${when}${heure}${arrivee}`.replace(/\s+/g, " ").trim();
}

export function itinerarySentence(rows: EngineFlight[], now: Date) {
  const upcoming = sortFlights(rows.filter((row) => row.etat === "a_venir"));
  if (!upcoming.length) return "";
  return upcoming.map((row) => describeSegment(row, now)).join("\n");
}

/** Le retour est daté avant l’aller. On le dit, on ne le réinterprète pas. */
export function flightAnomaly(flights: EngineFlight[]) {
  const aller = flights.find((row) => row.sens === "aller");
  const retour = flights.find((row) => row.sens === "retour");
  if (!aller?.date || !retour?.date) return null;
  const left = `${aller.date}T${aller.heureLocale || "00h00"}`;
  const right = `${retour.date}T${retour.heureLocale || "00h00"}`;
  if (right >= left) return null;
  const outbound = frenchLongDate(aller.date);
  const inbound = frenchLongDate(retour.date);
  return `Le retour${retour.numero ? ` ${retour.numero}` : ""} du ${inbound} est daté avant l’aller${aller.numero ? ` ${aller.numero}` : ""} du ${outbound}.`;
}

export function upcomingFlightSentence(row: EngineFlight, now: Date) {
  return `Votre prochain vol ${describeSegment(row, now)}.`;
}

export function pastFlightsSentence(rows: EngineFlight[], now: Date) {
  const last = sortFlights(rows.filter((row) => row.etat === "passe")).at(-1);
  if (!last) return "Je n’ai pas de vol dans votre dossier.";
  return `Tous les vols de votre dossier sont déjà passés. Le dernier était ${describeSegment(last, now)}.`;
}

export function terminalSentence(rows: EngineFlight[], now: Date) {
  const next = nextSegment(rows);
  if (!next) return "Tous les vols sont déjà passés. Je ne donne pas le terminal d’un segment passé.";
  const airport = next.de || next.deCode || "l’aéroport de départ";
  if (!next.terminal) {
    return `Pour le vol${next.numero ? ` ${next.numero}` : ""} au départ de ${airport}, le terminal n’est pas encore indiqué dans votre dossier. La porte s’affichera à l’aéroport.`;
  }
  const absolute = next.date ? frenchLongDate(next.date) : "date inconnue";
  const word = parisDayWord(next.date, now);
  const when = word ? `le ${absolute} (${word})` : `le ${absolute}`;
  return `Pour le vol${next.numero ? ` ${next.numero}` : ""} au départ de ${airport}, ${when}, le terminal est ${next.terminal}. La porte s’affichera à l’aéroport.`;
}

function zoneStamp(instant: Date, timeZone: string) {
  const zone = timeZone || "Europe/Paris";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((row) => row.type === type)?.value || "";
  const iso = get("year") && get("month") && get("day") ? `${get("year")}-${get("month")}-${get("day")}` : "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  if (!iso || !hour || !get("minute")) return "";
  return `${frenchLongDate(iso)} à ${hour}h${get("minute")}`;
}

export function checkinWindowPhrase(row: Pick<EngineFlight, "date" | "heureLocale" | "fuseau" | "de">, now: Date) {
  const instant = wallInstant(row.date, row.heureLocale, row.fuseau);
  if (!instant) return "";
  const opens = new Date(instant.getTime() - 24 * 60 * 60 * 1000);
  const label = zoneStamp(opens, row.fuseau || "Europe/Paris");
  if (!label) return "";
  const state = opens.getTime() <= now.getTime() ? "elle est ouverte" : "elle n’est pas encore ouverte";
  const place = row.de || "l’aéroport de départ";
  return `Fenêtre, règle générale, 24 h avant : ${label}, heure locale (${place}), ${state}.`;
}

function lowerFirst(value: string) {
  if (!value) return value;
  return value.charAt(0).toLocaleLowerCase("fr") + value.slice(1);
}

function cardsForFlight(stay: ConciergeStay, flightNumber: string) {
  const compact = flightNumber.replace(/\s+/g, "").toUpperCase();
  if (!compact) return false;
  return stay.documents.some((label) => /embarquement|boarding/i.test(label) && label.replace(/\s+/g, "").toUpperCase().includes(compact));
}

/** Phrase client : enregistrement Travel BA, cartes de ce vol seulement, heure locale. */
export function checkinClientLine(row: EngineFlight, now: Date) {
  const vol = row.numero || "Le vol";
  const cards = row.cartes
    ? "Les cartes d’embarquement de ce vol sont déposées."
    : "Les cartes d’embarquement de ce vol ne sont pas encore déposées.";
  const window = checkinWindowPhrase(row, now);
  const label = row.enregistrement || "Non renseigné";
  const service =
    "L’équipe Travel BA s’occupe de l’enregistrement en ligne dès l’ouverture, puis les cartes arrivent sur WhatsApp et dans l’espace client.";
  if (/fait|reçues|envoyées/i.test(label)) {
    return `${vol} : ${lowerFirst(label)}. ${cards}`.replace(/\s+/g, " ").trim();
  }
  return `${vol} : ${lowerFirst(label === "Non renseigné" ? "à faire" : label)}. ${window} ${service} ${cards}`
    .replace(/\s+/g, " ")
    .trim();
}

export function checkinReply(rows: EngineFlight[], now: Date) {
  const next = nextSegment(rows);
  if (!next) {
    const last = sortFlights(rows.filter((row) => row.etat === "passe")).at(-1);
    if (!last) return "Aucun vol dans le dossier. Je peux transmettre la demande à l’agence, sans engagement.";
    return `Les vols sont déjà passés. ${checkinClientLine(last, now)}`;
  }
  return checkinClientLine(next, now);
}

/** Numéro, date, heures locale et de Paris, terminal. Le correcteur s’en sert pour les heures du dossier. */
export function flightFactText(dossier: { stays: { items: ConciergeItem[] }[] }) {
  const lines: string[] = [];
  for (const stay of dossier.stays) {
    for (const item of stay.items) {
      if (item.kind !== "flight" && !item.flightNumber) continue;
      const zone = item.timezone || "Europe/Paris";
      const paris = clockInParis(item.date, item.clock, zone);
      const arrivalParis = item.arrival ? clockInParis(item.endDate || item.date, item.arrival, zone) : "";
      lines.push(
        [
          item.flightNumber,
          item.date ? frenchLongDate(item.date) : "",
          item.clock,
          paris && paris !== item.clock ? paris : "",
          item.arrival,
          arrivalParis && arrivalParis !== item.arrival ? arrivalParis : "",
          item.terminal ? `terminal ${item.terminal}` : "",
          zone,
          item.fromPlace,
          item.toPlace,
        ]
          .filter(Boolean)
          .join(" ")
      );
    }
  }
  return lines.join("\n");
}

function hotelName(item: ConciergeItem) {
  const line = item.lines[0] || "";
  const name = line.split(",")[0]?.trim() || "";
  return name || null;
}

function hotelCity(item: ConciergeItem) {
  const line = item.lines[0] || "";
  const city = line.split(",").slice(1).join(",").trim();
  return city || item.toPlace || "";
}

export function engineHotelStay(stay: ConciergeStay, item: ConciergeItem): EngineHotelStay {
  const breakfast = item.included.find((line) => /petit[-\s]?d[ée]jeuner|breakfast/i.test(line)) || "";
  return {
    nom: hotelName(item) || item.label,
    ville: hotelCity(item),
    categorie_chambre: item.room || "",
    pension: item.hotelBoard || item.included.join(", "),
    petit_dejeuner: breakfast,
    check_in: item.hotelCheckIn || "",
    check_out: item.hotelCheckOut || "",
    arrivee: item.date,
    depart: item.endDate || stay.endDate,
    nombre_chambres: item.hotelRooms || 1,
    occupation: item.hotelGuests || "",
    reference: item.reference || stay.reference,
    prix_client: item.amount,
    devise: stay.currency || "EUR",
  };
}

export function formatEngineHotel(hotel: EngineHotelStay, reference: string) {
  return [
    `${reference} · ${hotel.nom}${hotel.ville ? `, ${hotel.ville}` : ""}`,
    hotel.arrivee || hotel.depart ? `du ${hotel.arrivee || "?"} au ${hotel.depart || "?"}` : "",
    hotel.categorie_chambre ? `catégorie ${hotel.categorie_chambre}` : "",
    hotel.pension ? `pension ${hotel.pension}` : "",
    hotel.petit_dejeuner ? hotel.petit_dejeuner : "",
    hotel.check_in ? `arrivée ${hotel.check_in}` : "",
    hotel.check_out ? `départ ${hotel.check_out}` : "",
    `${hotel.nombre_chambres} chambre${hotel.nombre_chambres > 1 ? "s" : ""}`,
    hotel.occupation ? `${hotel.occupation} voyageur${hotel.occupation === "1" ? "" : "s"}` : "",
    hotel.reference ? `réf. ${hotel.reference}` : "",
    hotel.prix_client != null ? `${hotel.prix_client} ${hotel.devise}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function passengerNames(stayId: string, travelers: EngineTraveler[]) {
  const names = travelers
    .filter((row) => row.bookingId === stayId)
    .map((row) => [row.firstName, row.lastName].filter(Boolean).join(" ").trim())
    .filter((name) => name && !/\d{6,}/.test(name));
  return [...new Set(names)];
}

function checkinLabel(status: string) {
  if (status in ONLINE_CHECKIN_LABELS) return ONLINE_CHECKIN_LABELS[status as OnlineCheckinStatus];
  return "Non renseigné";
}

function flightsOf(stay: ConciergeStay, checkins: EngineCheckin[], now: Date): EngineFlight[] {
  const seen = new Set<string>();
  const rows = stay.items.filter((item) => item.kind === "flight" || item.flightNumber).filter((item) => {
    const key = `${item.flightNumber}|${item.date || ""}|${item.fromCode}|${item.toCode}|${item.clock}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const mapped: EngineFlight[] = rows.map((item) => {
    const compact = (item.flightNumber || "").replace(/\s+/g, "");
    const check = checkins.find((row) => row.flightNumber && row.flightNumber.replace(/\s+/g, "") === compact);
    const zone = item.timezone || "Europe/Paris";
    return {
      sens: "autre" as const,
      numero: item.flightNumber,
      de: item.fromPlace,
      vers: item.toPlace,
      deCode: item.fromCode,
      versCode: item.toCode,
      date: item.date,
      arriveeDate: item.endDate,
      heureLocale: item.clock,
      heureParis: clockInParis(item.date, item.clock, zone),
      arriveeLocale: item.arrival,
      terminal: item.terminal,
      enregistrement: checkinLabel(check?.status || "a_faire"),
      cartes: cardsForFlight(stay, item.flightNumber),
      fuseau: zone,
      etat: segmentEtat(item.date, item.clock, zone, now),
      acteur: check?.actor === "agence" || check?.actor === "bot" ? check.actor : "",
      bagages: item.baggage || "",
    };
  });
  if (mapped.length >= 2) {
    mapped[0].sens = "aller";
    mapped[mapped.length - 1].sens = "retour";
  } else if (mapped.length === 1) {
    mapped[0].sens = "aller";
  }
  return mapped;
}

function aliasFor(message: string, stay: ConciergeStay) {
  const asked = foldEngine(message);
  const place = foldEngine(`${stay.destination || ""} ${stay.title}`);
  for (const group of ALIAS_GROUPS) {
    const folded = group.map((token) => foldEngine(token));
    const askedHit = folded.find((token) => asked.includes(token));
    const stayHit = folded.find((token) => place.includes(token));
    if (!askedHit || !stayHit || askedHit === stayHit) continue;
    const label = group.find((token) => foldEngine(token) === askedHit) || askedHit;
    return `${label} désigne le séjour ${stay.destination || stay.title}`;
  }
  return null;
}

export function orderStays(stays: ConciergeStay[], now: Date) {
  return [...stays].sort((a, b) => {
    const rank = PHASE_RANK[phaseOf(a, now)] - PHASE_RANK[phaseOf(b, now)];
    if (rank) return rank;
    if (phaseOf(a, now) === "passe") return (b.endDate || "").localeCompare(a.endDate || "");
    return (a.startDate || "").localeCompare(b.startDate || "");
  });
}

/** Dossier lisible par le modèle. Pas de passeport, pas de naissance, pas de MRZ. */
export function normalizeDossier(input: {
  dossier: ConciergeDossier;
  message: string;
  now: Date;
  travelers?: EngineTraveler[];
  checkins?: EngineCheckin[];
}) {
  const travelers = input.travelers || [];
  const checkins = input.checkins || [];
  const stays = orderStays(input.dossier.stays, input.now).map((stay) => {
    const hotelItems = stay.items.filter((item) => item.kind === "hotel");
    const hotel = hotelItems[0];
    return {
      id: stay.id,
      reference: stay.reference,
      phase: phaseOf(stay, input.now),
      titre: stay.title,
      destination: stay.destination || stay.title,
      debut: stay.startDate,
      fin: stay.endDate,
      hotel: hotel ? hotelName(hotel) : null,
      hotels: hotelItems.map((item) => engineHotelStay(stay, item)),
      passagers: passengerNames(stay.id, travelers),
      alias: aliasFor(input.message, stay),
      vols: flightsOf(stay, checkins, input.now),
    } satisfies EngineStayView;
  });
  const balance = input.dossier.balances[0] || null;
  const companions = (input.dossier.companions || [])
    .map((row) => `${[row.firstName, row.lastName].filter(Boolean).join(" ")}${row.relationship ? ` (${row.relationship})` : ""}`.trim())
    .filter(Boolean);
  const party = (input.dossier.travelers || travelers)
    .map((row) => [row.firstName, row.lastName].filter(Boolean).join(" ").trim())
    .filter(Boolean);
  const voyageur = [
    input.dossier.firstName || "Client",
    input.dossier.company ? `société ${input.dossier.company}` : "",
    input.dossier.homeCity ? `ville de départ habituelle ${input.dossier.homeCity}` : "",
    input.dossier.preferences.length ? `préférences ${input.dossier.preferences.join(", ")}` : "",
    companions.length ? `accompagnants ${companions.join(", ")}` : "",
    party.length ? `voyageurs ${[...new Set(party)].join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    prenom: input.dossier.firstName,
    sejours: stays,
    solde: balance ? { devise: balance.currency, montant: balance.balance } : null,
    voyageur,
  };
}

/** Au-delà des derniers tours, on garde l’ouverture et les questions plus anciennes, raccourcies. */
export function truncateHistory(turns: ConciergeHistoryTurn[], full = 40) {
  if (turns.length <= full) return turns;
  const tail = turns.slice(-full);
  const head = turns.slice(0, -full);
  const inbound = head.filter((row) => row.direction === "inbound" && row.body.trim());
  const opener = inbound.slice(0, 2);
  const recent = inbound.slice(-12);
  const picked = [...opener];
  for (const row of recent) {
    if (!picked.includes(row)) picked.push(row);
  }
  const digest = picked.map((row) => ({
    direction: "inbound" as const,
    body: row.body.replace(/\s+/g, " ").trim().slice(0, 160),
    at: row.at,
  }));
  return [...digest, ...tail];
}

export function namesToHide(dossier: ConciergeDossier, travelers: EngineTraveler[]) {
  const names = new Set<string>();
  if (dossier.firstName.trim()) names.add(dossier.firstName.trim());
  for (const row of travelers) {
    const full = [row.firstName, row.lastName].filter(Boolean).join(" ").trim();
    if (full) names.add(full);
    if (row.lastName?.trim()) names.add(row.lastName.trim());
  }
  return [...names].filter((name) => name.length > 2);
}

/** Destination, dates et numéro de vol public seulement. */
export function sanitizeWebQuery(query: string, hidden: string[]) {
  let text = query;
  const sorted = [...hidden].sort((a, b) => b.length - a.length);
  for (const name of sorted) {
    text = text.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
  }
  text = text
    .replace(/\bTB-\d{4}-\d+\b/gi, " ")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " ")
    .replace(/(?:\+\d{1,3}|0[1-9])(?:[\s.\u00a0-]?\d){8,14}/g, " ")
    .replace(/\b\d{6,}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, 240);
}

export function schengenPair(fromCode: string, toCode: string) {
  if (!fromCode || !toCode) return null;
  if (SCHENGEN.has(fromCode) && SCHENGEN.has(toCode)) return true;
  if (!SCHENGEN.has(fromCode) || !SCHENGEN.has(toCode)) return false;
  return null;
}

export function airportRule(fromCode: string, toCode: string) {
  const schengen = schengenPair(fromCode, toCode);
  if (schengen === true) {
    return "Règle générale : comptez deux heures avant un vol intérieur ou Schengen. Ce n’est pas un horaire de la compagnie.";
  }
  if (schengen === false) {
    return "Règle générale : comptez trois heures avant un vol international hors Schengen. Ce n’est pas un horaire de la compagnie.";
  }
  return "Règle générale : comptez trois heures avant le décollage quand le régime du vol n’est pas connu. Ce n’est pas un horaire de la compagnie.";
}

export function countryFromPlace(value: string) {
  const folded = foldEngine(value);
  if (/cancun|mayakoba|riviera maya|playa del carmen|tulum/.test(folded)) return "MX";
  const direct = resolveCountryCode(value);
  if (direct) return direct;
  for (const country of countriesForSelect(false)) {
    if (folded.includes(foldEngine(country.name))) return country.iso2;
  }
  return null;
}

export function formalityForCountry(iso: string) {
  const rule = entryForFrenchPassport(iso);
  const name = destinationCountryName(iso);
  const url = officialVisaApplyUrl(iso);
  let dit = `Règle générale, tableau au ${VISA_RULES_AS_OF} : `;
  if (rule.status === "none") dit += `un passeport français n’a pas de visa pour ${name}.`;
  else if (rule.status === "authorization") dit += `${rule.formality || "une autorisation"} est demandée pour ${name}.`;
  else if (rule.status === "visa") dit += `un visa est demandé pour ${name}.`;
  else dit += `la règle d’entrée pour ${name} n’est pas dans le tableau.`;
  dit += " L’agence vous confirme.";
  return {
    pays: name,
    iso,
    statut: rule.status,
    formalite: rule.formality,
    action: frenchEntryNeedsFormality(rule),
    url,
    dit,
  };
}

export function focusFlight(message: string, stays: EngineStayView[]) {
  const folded = foldEngine(message);
  const number = message.toUpperCase().match(/\b[A-Z]{1,3}\d{2,4}\b/);
  const flights = stays.flatMap((stay) => stay.vols);
  if (number && !flights.some((row) => row.numero.toUpperCase() === number[0])) return true;
  const places = ["paris", "nice", "rome", "cancun", "mayakoba"];
  const asked = places.filter((place) => folded.includes(place));
  if (asked.length >= 2) {
    const hit = flights.some((row) => {
      const blob = foldEngine(`${row.de} ${row.vers} ${row.deCode} ${row.versCode}`);
      return asked.every((place) => blob.includes(place));
    });
    if (!hit) return true;
  }
  return false;
}
