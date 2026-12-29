import { timezoneForIata } from "./airport-time";
import { pickObviousStay } from "./concierge-autonomy";
import { frenchLongDate } from "./concierge-when";
import { wallInstant } from "./concierge-engine-dossier";
import type { ConciergeDossier, ConciergeItem, ConciergeStay } from "./whatsapp-concierge";
import { displayRoomLabel, stayDatesSpoken } from "./concierge-hotel-search";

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
    .replace(/\blheure\b/g, "l'heure")
    .replace(/\bbjr\b/g, "bonjour")
    .replace(/\bstp\b/g, "s'il vous plait")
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

function stayOf(dossier: ConciergeDossier, message = "", now = new Date()) {
  const obvious = pickObviousStay(message, dossier.stays, now);
  if (obvious) return obvious;
  if (dossier.stays.length === 1) return dossier.stays[0];
  const today = now.toISOString().slice(0, 10);
  const current = dossier.stays.filter((stay) => stay.startDate && stay.endDate && stay.startDate <= today && today <= stay.endDate);
  if (current.length === 1) return current[0];
  const upcoming = dossier.stays.filter((stay) => stay.startDate && stay.startDate >= today);
  if (upcoming.length === 1) return upcoming[0];
  return null;
}

function flightsOf(stay: ConciergeStay) {
  const seen = new Set<string>();
  return stay.items
    .filter((item) => item.kind === "flight" || item.flightNumber)
    .filter((item) => {
      const key = `${item.flightNumber}|${item.date || ""}|${item.fromCode}|${item.toCode}|${item.clock}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice()
    .sort((a, b) => `${a.date || ""}T${a.clock || ""}`.localeCompare(`${b.date || ""}T${b.clock || ""}`));
}

function hotelsOf(stay: ConciergeStay) {
  const seen = new Set<string>();
  return stay.items.filter((item) => item.kind === "hotel").filter((item) => {
    const key = `${foldAsk(item.lines[0] || "")}|${item.date || ""}|${item.endDate || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function currentHotel(stay: ConciergeStay, now: Date, prefer: "in" | "out" | "stay" = "stay") {
  const hotels = hotelsOf(stay);
  const today = now.toISOString().slice(0, 10);
  if (prefer === "in") {
    const arriving = hotels.find((hotel) => hotel.date === today);
    if (arriving) return arriving;
  }
  if (prefer === "out") {
    const leaving = hotels.find((hotel) => hotel.endDate === today);
    if (leaving) return leaving;
  }
  return (
    hotels.find((hotel) => hotel.date && hotel.endDate && hotel.date <= today && today < hotel.endDate) ||
    hotels.find((hotel) => hotel.date && hotel.endDate && hotel.date <= today && today <= hotel.endDate) ||
    hotels.find((hotel) => hotel.date && hotel.date >= today) ||
    hotels.at(-1) ||
    null
  );
}

function hotelName(hotel: ConciergeItem | null) {
  return hotel?.lines[0]?.split(",")[0]?.trim() || hotel?.label || "l’hôtel";
}

function spokenClock(value: string | undefined) {
  const match = /^(\d{2})h(\d{2})$/.exec(value || "");
  if (!match) return "";
  return `${Number(match[1])}h${match[2]}`;
}

function dePlace(place: string) {
  if (!place) return "l’aéroport";
  return /^[aeiouyàâéèêëîïôùû]/i.test(place) ? `d’${place}` : `de ${place}`;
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
  if (!flight) {
    const rail = stay.items.find((item) => item.kind === "rail" && item.date && item.date >= now.toISOString().slice(0, 10));
    if (rail) {
      return `Ce séjour n’a pas de vol à venir. Le billet de train est déjà au dossier${rail.lines[0] ? ` : ${rail.lines[0]}` : ""}. Une carte d’embarquement de train n’est pas une carte de vol.`;
    }
    return "Tous les vols de votre dossier sont déjà passés.";
  }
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
    ? `le terminal est ${flight.terminal}.`
    : "le terminal n’est pas encore indiqué dans votre dossier.";
  return `Pour le vol ${flight.flightNumber} au départ ${dePlace(airport)}, ${terminal} La porte s’affichera à l’aéroport.`;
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

function itineraryReply(stay: ConciergeStay, now: Date) {
  const rows = upcomingFlights(stay, now);
  if (rows.length) {
    return [
      "Votre prochain itinéraire enregistré :",
      ...rows.map(
        (item) =>
          `${item.flightNumber} : ${item.fromPlace} → ${item.toPlace}, ${item.date ? frenchLongDate(item.date) : "date à confirmer"} à ${item.clock || "heure non indiquée"}, heure locale${item.arrival ? `, arrivée ${item.endDate && item.endDate !== item.date ? `${frenchLongDate(item.endDate)} ` : ""}${item.arrival}` : ""}.`
      ),
    ].join("\n");
  }
  const rails = stay.items.filter((item) => item.kind === "rail");
  const nextRail = rails.find((item) => item.date && item.date >= now.toISOString().slice(0, 10));
  if (nextRail) {
    return `Je n’ai pas de vol à venir. Le prochain train enregistré est ${nextRail.lines[0] || nextRail.label}${nextRail.date ? `, le ${frenchLongDate(nextRail.date)}` : ""}${nextRail.clock ? ` à ${nextRail.clock}` : ""}.`;
  }
  const past = flightsOf(stay).filter((item) => item.date && item.date < now.toISOString().slice(0, 10));
  if (past.length) {
    const last = past.at(-1)!;
    return `Tous les vols de ce séjour sont déjà passés. Le dernier était ${last.flightNumber} ${last.fromPlace} → ${last.toPlace}${last.date ? `, le ${frenchLongDate(last.date)}` : ""}.`;
  }
  return null;
}

function baggageReply(message: string, stay: ConciergeStay, now: Date) {
  const text = foldAsk(message);
  const upcoming = upcomingFlights(stay, now);
  const named = upcoming.find((item) => text.includes(foldAsk(item.fromPlace)) && text.includes(foldAsk(item.toPlace)));
  const flight = named || upcoming.find((item) => item.baggage) || upcoming[0] || null;
  if (!flight) return "Je n’ai pas de vol à venir pour indiquer la franchise bagages.";
  if (!flight.baggage) {
    return `Pour le vol ${flight.flightNumber} ${flight.fromPlace} → ${flight.toPlace}, le nombre de bagages et le poids ne sont pas indiqués dans votre dossier.`;
  }
  const weight = /\bkg\b/.test(foldAsk(flight.baggage)) ? "" : " Le poids par valise n’y est pas précisé.";
  return `Pour le vol ${flight.flightNumber} ${flight.fromPlace} → ${flight.toPlace}, le dossier indique ${flight.baggage}.${weight}`;
}

const MONTHS_ASK: Record<string, string> = {
  janvier: "01",
  fevrier: "02",
  mars: "03",
  avril: "04",
  mai: "05",
  juin: "06",
  juillet: "07",
  aout: "08",
  septembre: "09",
  octobre: "10",
  novembre: "11",
  decembre: "12",
};

function askedStayDay(message: string, now: Date) {
  const text = foldAsk(message);
  const named = text.match(
    /\b(\d{1,2})\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?:\s+(\d{4}))?\b/
  );
  if (!named) return "";
  const year = named[3] || String(now.getUTCFullYear() + (Number(MONTHS_ASK[named[2]]) < now.getUTCMonth() + 1 ? 1 : 0));
  return `${year}-${MONTHS_ASK[named[2]]}-${named[1].padStart(2, "0")}`;
}

function hotelForAskedNight(dossier: ConciergeDossier, message: string, now: Date) {
  const day = askedStayDay(message, now);
  const hotels = dossier.stays.flatMap((stay) => hotelsOf(stay).map((hotel) => ({ stay, hotel })));
  if (day) {
    const hit = hotels.find(({ hotel }) => hotel.date && hotel.endDate && hotel.date <= day && day < hotel.endDate);
    if (hit) return hit.hotel;
    const sameDay = hotels.find(({ hotel }) => hotel.date === day);
    if (sameDay) return sameDay.hotel;
  }
  const stay = stayOf(dossier, message, now);
  return stay ? currentHotel(stay, now, "stay") : hotels[0]?.hotel || null;
}

function hotelRoomFactReply(message: string, dossier: ConciergeDossier, now: Date) {
  const hotel = hotelForAskedNight(dossier, message, now);
  if (!hotel) return "Je n’ai pas d’hôtel enregistré dans votre dossier.";
  const name = hotelName(hotel);
  const spoken = /^h[ôo]tel\b/i.test(name) ? `l’${name}` : name;
  const room = displayRoomLabel(hotel.room || "");
  if (!room) return `La catégorie de chambre à ${spoken} n’est pas indiquée dans votre dossier.`;
  const when = hotel.date && hotel.endDate ? stayDatesSpoken(hotel.date, hotel.endDate, "fr") : "";
  if (when.startsWith("du ") && hotel.date && hotel.endDate && hotel.endDate > hotel.date) {
    const start = hotel.date;
    const next = hotel.endDate;
    const oneNight =
      Date.parse(`${next}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`) === 86_400_000;
    if (oneNight) {
      return `Pour la nuit ${when} à ${spoken}, vous avez une ${room}.`;
    }
  }
  return `Pour ${when || "votre séjour"} à ${spoken}, vous avez une ${room}.`;
}

function hotelTimeReply(message: string, stay: ConciergeStay, now: Date) {
  const text = foldAsk(message);
  const wantsOut = /\b(check[- ]?out|depart de l'hotel|quitter l'hotel)\b/.test(text) && !/\b(aeroport|vol)\b/.test(text);
  const hotel = currentHotel(stay, now, wantsOut ? "out" : "in");
  if (!hotel) return "Je n’ai pas d’hôtel enregistré dans votre dossier.";
  const name = hotelName(hotel);
  const clock = wantsOut ? hotel.hotelCheckOut : hotel.hotelCheckIn;
  const label = wantsOut ? "check-out" : "l’arrivée";
  if (!clock) {
    return `L’heure de ${label} à ${name} n’est pas indiquée dans votre dossier. Je peux la faire confirmer auprès de l’hôtel, sans rien envoyer avant l’accord de l’agence.`;
  }
  const day = wantsOut ? hotel.endDate : hotel.date;
  return `À ${name}, l’heure de ${label} indiquée est ${spokenClock(clock)}${day ? `, le ${frenchLongDate(day)}` : ""}.`;
}

function carReply(stay: ConciergeStay) {
  const cars = stay.items.filter((item) => item.kind === "car");
  if (!cars.length) return "Je n’ai pas de location de voiture dans votre dossier.";
  const pending = cars.filter((item) => /option|devis|proposition/i.test(`${item.lines.join(" ")} ${item.label}`) || !item.date);
  if (pending.length === cars.length) {
    const names = pending.map((item) => (item.lines[0] || item.label).split("–").slice(0, 2).join("–").trim()).slice(0, 3);
    return `Aucune voiture n’est confirmée. ${pending.length} proposition${pending.length > 1 ? "s" : ""} ${pending.length > 1 ? "sont" : "est"} encore en cours de validation : ${names.join(" ; ")}.`;
  }
  const confirmed = cars.find((item) => item.date) || cars[0];
  return `La location enregistrée est ${confirmed.lines[0] || confirmed.label}${confirmed.date ? `, à partir du ${frenchLongDate(confirmed.date)}` : ""}.`;
}

function destinationReply(message: string, stay: ConciergeStay) {
  const place = stay.destination || stay.title;
  const asked = foldAsk(message);
  const wrong = ["nice", "tel aviv", "paris"].find((city) => asked.includes(city) && !foldAsk(place).includes(city) && !foldAsk(stay.title).includes(city));
  if (wrong) {
    return `Votre séjour enregistré est ${place}, pas ${wrong === "nice" ? "Nice" : wrong === "tel aviv" ? "Tel Aviv" : "Paris"}.`;
  }
  return `Votre séjour se passe à ${place}.`;
}

function hotelServiceReply(message: string) {
  const text = foldAsk(message);
  const what = /\blit\b/.test(text)
    ? "lit bébé"
    : /late check|check-out tardif|depart tardif/.test(text)
      ? "un départ tardif"
      : /early|plus tot|arrivee tot/.test(text)
        ? "une arrivée plus tôt"
        : /surclass|upgrade/.test(text)
          ? "un surclassement"
          : /restaurant/.test(text)
            ? "une table"
            : /chauffeur|transfert/.test(text)
              ? "un chauffeur"
              : "cette demande";
  return `La demande de ${what} est transmise à l’équipe Travel BA. L’équipe contactera l’hôtel et vous confirmera ce qui pourra être accordé, ainsi que les éventuels frais.`;
}

function invoiceReply() {
  return "La facture du séjour peut vous être adressée par l’agence. Je ne communique aucun tarif interne. Souhaitez-vous que je transmette cette demande ?";
}

export function answerStayQuestion(message: string, dossier: ConciergeDossier, now: Date) {
  if (!dossier.stays.length) return null;
  const stay = stayOf(dossier, message, now);
  if (!stay) {
    const asked = foldAsk(message);
    if (/\b(devis|tarif|nouveau sejour|chiffrage)\b/.test(asked)) return null;
    if (dossier.stays.length > 1 && /\b(vol|sejour|hotel|lagos|retour)\b/.test(asked)) {
      const labels = dossier.stays.map((row) => row.destination || row.title).filter(Boolean);
      return `Vous avez plusieurs séjours enregistrés (${[...new Set(labels)].join(", ")}). Lequel vous intéresse ?`;
    }
    return null;
  }
  if (/\b(what|when|where|how|flight|please)\b/i.test(message) && !/[àâéèêëîïôùûç]/i.test(message)) {
    return null;
  }
  const text = foldAsk(message);
  const parts: string[] = [];
  const wantsLayover = /\b(escale|correspondance)\b/.test(text) || (/\bcombien de temps\b/.test(text) && /\b(amsterdam|mexico|escale)\b/.test(text));
  const wantsFlight = (/\b(prochain|quand)\b/.test(text) && /\bvol\b/.test(text)) || /\bl'heure du vol\b|\bheure du vol\b|\blheure du vol\b/.test(text);
  const wantsBags = /\b(bagages?|soute|valises?|kg)\b/.test(text);
  const wantsLeave = /\b(partir|quitter)\b/.test(text) && /\b(hotel|quelle heure|quel h)\b/.test(text);
  const wantsHotelClock = /\b(check[- ]?in|check[- ]?out|arriver a l'hotel|arrivee a l'hotel)\b/.test(text) && !/\benregistrement\b/.test(text);
  const wantsRoom =
    /\b(quelle|quel)\s+(est\s+)?(la\s+|ma\s+)?chambre\b/.test(text) ||
    /\bc'?est quelle chambre\b/.test(text) ||
    /\bcategorie de chambre\b/.test(text) ||
    (/\breservation\b/.test(text) && /\bchambre\b/.test(text) && !/\b(tarif|prix|disponib|photo)\b/.test(text));
  const wantsCheckin = /\b(enregistrement|billets?)\b/.test(text) && /\b(enregistr|billet|recevoir|occupe|check)\b/.test(text);
  const wantsTerminal = /\b(terminal|porte d'embarquement|gate)\b/.test(text);
  const wantsCar = /\b(voiture|location)\b/.test(text) && /(reserv|confirm|loue)/.test(text);
  const wantsPlace =
    /\b(ou se passe|sejour est bien|bien a|rappelle[zr]?[- ]moi la destination)\b/.test(text) &&
    !/\b(vol|destination.?s des vols|les destinations)\b/.test(text);
  const wantsService = /\b(lit bebe|late check|early check|surclass)\b/.test(text);
  const wantsInvoice = /\bfacture\b/.test(text) && !/fournisseur/.test(text);

  if (wantsLayover) {
    const layover = layoverFactReply(message, stay, now);
    if (layover) parts.push(layover);
  }
  if (wantsFlight) {
    const itinerary = itineraryReply(stay, now);
    if (itinerary) parts.push(itinerary);
  }
  if (wantsBags) parts.push(baggageReply(message, stay, now));
  if (wantsLeave) {
    const leave = hotelDepartureAdvice(stay, now)?.text;
    if (leave) parts.push(leave);
  }
  if (wantsRoom) parts.push(hotelRoomFactReply(message, dossier, now));
  if (wantsHotelClock && !wantsLeave) parts.push(hotelTimeReply(message, stay, now));
  if (wantsCheckin) parts.push(checkinFactReply(stay, now));
  if (wantsTerminal) parts.push(terminalFactReply(stay, now, message));
  if (wantsCar) parts.push(carReply(stay));
  if (wantsPlace) parts.push(destinationReply(message, stay));
  if (wantsService) parts.push(hotelServiceReply(message));
  if (wantsInvoice) parts.push(invoiceReply());
  if (parts.length) return parts.join("\n");
  return null;
}
