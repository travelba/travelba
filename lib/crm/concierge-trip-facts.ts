import { timezoneForIata } from "./airport-time";
import { frenchLongDate } from "./concierge-when";
import { wallInstant } from "./concierge-engine-dossier";
import type { ConciergeDossier, ConciergeItem, ConciergeStay } from "./whatsapp-concierge";

const AIRPORT_LABEL: Record<string, string> = {
  ACA: "Acapulco",
  NLU: "Mexico Felipe Ángeles (NLU)",
  MEX: "Mexico Benito Juárez (MEX)",
  AMS: "Amsterdam Schiphol",
  CDG: "Paris Charles de Gaulle",
  CUN: "Cancún",
};

export function foldAsk(message: string) {
  return message
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase()
    .replace(/\bombien\b/g, "combien")
    .replace(/\bcnest\b/g, "c'est")
    .replace(/\bcest\b/g, "c'est")
    .replace(/\bescal[' ]?a\b/g, "escale")
    .replace(/\bquel h\b/g, "quelle heure")
    .replace(/\bt occupe\b/g, "vous occupez");
}

function flightZone(item: ConciergeItem) {
  return item.timezone || timezoneForIata(item.fromCode) || "Europe/Paris";
}

function arrivalZone(item: ConciergeItem) {
  return timezoneForIata(item.toCode) || flightZone(item);
}

function compactFlight(value: string) {
  return value.replace(/\s+/g, "").toUpperCase();
}

function clockMinutes(clock: string) {
  const match = /^(\d{2})h(\d{2})$/.exec(clock || "");
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function clockFromMinutes(total: number) {
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return `${String(hour).padStart(2, "0")}h${String(minute).padStart(2, "0")}`;
}

function roundDownQuarter(clock: string) {
  const minutes = clockMinutes(clock);
  if (minutes == null) return clock;
  return clockFromMinutes(Math.floor(minutes / 15) * 15);
}

export function durationLabel(minutes: number) {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;
  if (hours && rest) return `${hours}h${String(rest).padStart(2, "0")}`;
  if (hours) return `${hours}h`;
  return `${rest} min`;
}

function airportLabel(code: string, place: string) {
  return AIRPORT_LABEL[code] || place || code || "l’aéroport";
}

function stayOf(dossier: ConciergeDossier) {
  return dossier.stays.length === 1 ? dossier.stays[0] : dossier.stays[0] || null;
}

function flightsOf(stay: ConciergeStay) {
  return stay.items
    .filter((item) => item.kind === "flight" || item.flightNumber)
    .slice()
    .sort((a, b) => `${a.date || ""}T${a.clock || ""}`.localeCompare(`${b.date || ""}T${b.clock || ""}`));
}

function upcomingFlights(stay: ConciergeStay, now: Date) {
  return flightsOf(stay).filter((item) => {
    const instant = wallInstant(item.date, item.clock, flightZone(item));
    if (instant) return instant.getTime() > now.getTime();
    return Boolean(item.date && item.date >= now.toISOString().slice(0, 10));
  });
}

export function boardingMatchesFlight(label: string, flightNumber: string) {
  if (!/embarquement|boarding/i.test(label)) return false;
  const compact = compactFlight(flightNumber);
  if (!compact) return false;
  return compactFlight(label).includes(compact);
}

export function flightHasBoarding(stay: ConciergeStay, flightNumber: string) {
  return stay.documents.some((label) => boardingMatchesFlight(label, flightNumber));
}

export type ConnectionFact = {
  city: string;
  arriveFlight: string;
  departFlight: string;
  arriveClock: string;
  departClock: string;
  arriveDate: string | null;
  departDate: string | null;
  minutes: number;
  duration: string;
  airportChange: boolean;
  arriveAirport: string;
  departAirport: string;
  sentence: string;
};

export function connectionFacts(stay: ConciergeStay, now: Date): ConnectionFact[] {
  const flights = upcomingFlights(stay, now);
  const rows: ConnectionFact[] = [];
  for (let index = 0; index < flights.length - 1; index += 1) {
    const current = flights[index];
    const next = flights[index + 1];
    const arriveAt = wallInstant(current.endDate || current.date, current.arrival, arrivalZone(current));
    const departAt = wallInstant(next.date, next.clock, flightZone(next));
    if (!arriveAt || !departAt) continue;
    const minutes = Math.round((departAt.getTime() - arriveAt.getTime()) / 60000);
    if (minutes <= 0 || minutes > 24 * 60) continue;
    const airportChange = Boolean(current.toCode && next.fromCode && current.toCode !== next.fromCode);
    const city = current.toPlace || next.fromPlace || current.toCode || next.fromCode;
    const arriveAirport = airportLabel(current.toCode, current.toPlace);
    const departAirport = airportLabel(next.fromCode, next.fromPlace);
    const duration = durationLabel(minutes);
    const change = airportChange
      ? ` Attention : l’arrivée est à ${arriveAirport} et le départ suivant à ${departAirport}, il faut changer d’aéroport.`
      : "";
    const schengen =
      current.toCode === "AMS" || next.fromCode === "AMS"
        ? " À Schiphol, la correspondance est courte mais faisable, avec le passage des contrôles."
        : "";
    rows.push({
      city,
      arriveFlight: current.flightNumber,
      departFlight: next.flightNumber,
      arriveClock: current.arrival,
      departClock: next.clock,
      arriveDate: current.endDate || current.date,
      departDate: next.date,
      minutes,
      duration,
      airportChange,
      arriveAirport,
      departAirport,
      sentence: `Escale à ${city} : ${duration}, arrivée ${current.flightNumber} à ${current.arrival} → départ ${next.flightNumber} à ${next.clock}.${change}${schengen}`,
    });
  }
  return rows;
}

function hotelForDeparture(stay: ConciergeStay, flight: ConciergeItem, now: Date) {
  const hotels = stay.items.filter((item) => item.kind === "hotel");
  const day = flight.date || "";
  const current = hotels.find((hotel) => hotel.date && hotel.endDate && hotel.date <= day && day <= hotel.endDate);
  if (current) return current;
  const today = now.toISOString().slice(0, 10);
  return hotels.find((hotel) => hotel.date && hotel.endDate && hotel.date <= today && today <= hotel.endDate) || hotels.at(-1) || null;
}

function transferOnDay(stay: ConciergeStay, day: string | null) {
  if (!day) return null;
  return stay.items.find((item) => item.kind === "transfer" && item.date === day) || null;
}

function sameCountry(fromCode: string, toCode: string) {
  const left = timezoneForIata(fromCode);
  const right = timezoneForIata(toCode);
  if (fromCode === "ACA" || fromCode === "NLU" || fromCode === "MEX" || fromCode === "CUN") {
    return toCode === "ACA" || toCode === "NLU" || toCode === "MEX" || toCode === "CUN" || toCode === "GDL" || toCode === "PVR";
  }
  return Boolean(left && right && left === right && !["CDG", "ORY"].includes(fromCode));
}

export function hotelDepartureAdvice(stay: ConciergeStay, now: Date) {
  const flight = upcomingFlights(stay, now)[0];
  if (!flight) return null;
  const hotel = hotelForDeparture(stay, flight, now);
  const transfer = transferOnDay(stay, flight.date);
  const domestic = sameCountry(flight.fromCode, flight.toCode);
  const buffer = domestic ? 90 : 180;
  const leaveEarly = clockFromMinutes((clockMinutes(flight.clock) || 0) - buffer - 60);
  const leaveLate = clockFromMinutes((clockMinutes(flight.clock) || 0) - buffer - 30);
  const window = `${roundDownQuarter(leaveEarly)} et ${roundDownQuarter(leaveLate)}`;
  const hotelName = hotel?.lines[0]?.split(",")[0] || hotel?.label || "l’hôtel";
  const airport = airportLabel(flight.fromCode, flight.fromPlace);
  const when = flight.date ? frenchLongDate(flight.date) : "le jour du vol";
  if (transfer?.clock) {
    return {
      text: `Un transfert est enregistré le ${when} à ${transfer.clock}, heure locale, pour le vol ${flight.flightNumber} ${flight.fromPlace} → ${flight.toPlace}, départ ${flight.clock}.`,
      clocks: [transfer.clock, flight.clock],
    };
  }
  const kind = domestic ? "vol intérieur" : "vol international";
  const present = domestic ? "environ une heure et demie à deux heures" : "environ trois heures";
  return {
    text: `Aucun transfert n’est enregistré pour votre départ de ${hotelName}. Le vol ${flight.flightNumber} ${flight.fromPlace} → ${flight.toPlace} décolle le ${when} à ${flight.clock}, heure locale. Pour un ${kind}, on vise ${airport} ${present} avant le décollage, plus le trajet depuis l’hôtel. Je vous conseille de quitter l’hôtel entre ${window}, heure locale. Je peux faire organiser un transfert privé si vous le souhaitez.`,
    clocks: [flight.clock, roundDownQuarter(leaveEarly), roundDownQuarter(leaveLate)],
  };
}

function localWindow(flight: ConciergeItem, now: Date) {
  const instant = wallInstant(flight.date, flight.clock, flightZone(flight));
  if (!instant) return "";
  const opens = new Date(instant.getTime() - 24 * 60 * 60 * 1000);
  const zone = flightZone(flight);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(opens);
  const get = (type: string) => parts.find((row) => row.type === type)?.value || "";
  const iso = `${get("year")}-${get("month")}-${get("day")}`;
  const hour = get("hour") === "24" ? "00" : get("hour");
  const label = `${frenchLongDate(iso)} à ${hour}h${get("minute")}`;
  const state = opens.getTime() <= now.getTime() ? "elle est ouverte" : "elle n’est pas encore ouverte";
  const place = flight.fromPlace || flight.fromCode || "l’aéroport de départ";
  return `La fenêtre ouvre en règle générale le ${label}, heure locale (${place}) : ${state}.`;
}

export function checkinFactReply(stay: ConciergeStay, now: Date, status = "à faire") {
  const flight = upcomingFlights(stay, now)[0];
  if (!flight) return "Tous les vols de votre dossier sont déjà passés.";
  const cards = flightHasBoarding(stay, flight.flightNumber);
  const when = flight.date ? frenchLongDate(flight.date) : "";
  const cardsLine = cards
    ? "Les cartes d’embarquement de ce vol sont déjà déposées dans votre espace client."
    : "Les cartes d’embarquement de ce vol ne sont pas encore déposées.";
  const done = /fait|reçues|envoyées/i.test(status);
  const service = done
    ? "L’enregistrement de ce vol est fait."
    : "L’équipe Travel BA s’occupe de l’enregistrement en ligne dès l’ouverture de la fenêtre, en général 24 h avant le départ, puis les cartes d’embarquement arrivent sur WhatsApp et dans votre espace client.";
  return `Pour le vol ${flight.flightNumber} ${flight.fromPlace} → ${flight.toPlace}, départ le ${when} à ${flight.clock}, heure locale. ${localWindow(flight, now)} ${service} ${cardsLine}`
    .replace(/\s+/g, " ")
    .trim();
}

export function terminalFactReply(stay: ConciergeStay, now: Date, message = "") {
  const upcoming = upcomingFlights(stay, now);
  const flight = /\b(retour|return)\b/.test(foldAsk(message)) ? upcoming.at(-1) : upcoming[0];
  if (!flight) return "Tous les vols de votre dossier sont déjà passés.";
  const airport = airportLabel(flight.fromCode, flight.fromPlace);
  const terminal = flight.terminal
    ? `Le terminal est ${flight.terminal}.`
    : "Le terminal n’est pas encore indiqué dans votre dossier.";
  return `Pour le vol ${flight.flightNumber} au départ de ${airport}, ${terminal} La porte s’affichera à l’aéroport.`;
}

export function layoverFactReply(message: string, stay: ConciergeStay, now: Date) {
  const asked = foldAsk(message);
  const rows = connectionFacts(stay, now);
  if (!rows.length) return null;
  const named = rows.find((row) => {
    const city = foldAsk(row.city);
    return city && asked.includes(city);
  });
  const mexico = /\bmexico\b|\bnlu\b|\bmex\b/.test(asked) ? rows.find((row) => /mexico/i.test(row.city) || row.airportChange) : null;
  const row = named || mexico || (rows.length === 1 ? rows[0] : null);
  if (!row) {
    return rows.map((item) => item.sentence).join(" ");
  }
  return row.sentence;
}

export function tripFactCorpus(dossier: ConciergeDossier, now: Date) {
  const lines: string[] = [];
  for (const stay of dossier.stays) {
    for (const row of connectionFacts(stay, now)) lines.push(row.sentence);
    const leave = hotelDepartureAdvice(stay, now);
    if (leave) lines.push(leave.text);
    lines.push(checkinFactReply(stay, now));
    lines.push(terminalFactReply(stay, now));
    for (const flight of flightsOf(stay)) {
      lines.push(
        `${flight.flightNumber} ${flight.fromPlace} ${flight.toPlace} ${flight.clock} ${flight.arrival} ${flightHasBoarding(stay, flight.flightNumber) ? "carte de ce vol déposée" : "pas de carte pour ce vol"}`
      );
    }
  }
  return lines.join("\n");
}

export function answerStayQuestion(message: string, dossier: ConciergeDossier, now: Date) {
  const stay = stayOf(dossier);
  if (!stay) return null;
  if (/\b(what|when|where|how|flight|please)\b/i.test(message) && !/[àâéèêëîïôùûç]/i.test(message)) return null;
  const text = foldAsk(message);
  if (/\b(escale|correspondance)\b/.test(text) || (/\bcombien de temps\b/.test(text) && /\b(amsterdam|mexico|escale)\b/.test(text))) {
    return layoverFactReply(message, stay, now);
  }
  if (/\b(prochain|quand)\b/.test(text) && /\bvol\b/.test(text)) {
    const rows = upcomingFlights(stay, now);
    if (!rows.length) return null;
    return [
      "Votre prochain itinéraire enregistré :",
      ...rows.map(
        (item) =>
          `${item.flightNumber} : ${item.fromPlace} → ${item.toPlace}, ${item.date ? frenchLongDate(item.date) : ""} à ${item.clock}, heure locale${item.arrival ? `, arrivée ${item.endDate && item.endDate !== item.date ? `${frenchLongDate(item.endDate)} ` : ""}${item.arrival}` : ""}.`
      ),
    ].join("\n");
  }
  if (/\b(bagage|soute|valise)\b/.test(text)) {
    const upcoming = upcomingFlights(stay, now);
    const named = upcoming.find((item) => {
      const route = foldAsk(`${item.fromPlace} ${item.toPlace} ${item.flightNumber}`);
      return text.includes(foldAsk(item.fromPlace)) && text.includes(foldAsk(item.toPlace)) && route;
    });
    const flight = named || upcoming.find((item) => item.baggage) || null;
    if (flight?.baggage) {
      const weight = /\bkg\b/.test(foldAsk(flight.baggage)) ? "" : " Le poids par valise n’y est pas précisé.";
      return `Pour le vol ${flight.flightNumber} ${flight.fromPlace} → ${flight.toPlace}, le dossier indique ${flight.baggage}.${weight}`;
    }
  }
  if (/\b(partir|quitter|depart)\b/.test(text) && /\b(hotel|banyan|quelle heure)\b/.test(text)) {
    return hotelDepartureAdvice(stay, now)?.text || null;
  }
  if (/\b(enregistrement|check-?in|billets?)\b/.test(text) && /\b(enregistr|billet|recevoir|occupe|check)\b/.test(text)) {
    return checkinFactReply(stay, now);
  }
  if (/\b(terminal|porte d'embarquement)\b/.test(text)) {
    return terminalFactReply(stay, now, message);
  }
  return null;
}
