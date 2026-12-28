import { airlineIataFromName } from "./brand-marks";
import { frenchLongDate, frenchWeekday } from "./concierge-when";
import {
  formatFlightOption,
  spokenClock,
  type FlightOption,
  type FlightSearchQuery,
} from "./concierge-flight-search";
import type { ProposalDraft, TripBrief } from "./concierge-journey";
import type { FlightDayMoment } from "./concierge-flight-search";

export type FlightPickStep = "outbound" | "return" | "done";

export type FlightPickState = {
  step: FlightPickStep;
  roundTrip: boolean;
  origin: string;
  destination: string;
  outboundDate: string;
  returnDate: string | null;
  outbound: FlightOption[];
  inbound: FlightOption[];
  chosenOutbound: FlightOption | null;
  chosenReturn: FlightOption | null;
  passengers: number;
  cabin: FlightSearchQuery["cabin"];
  fallback: boolean;
};

const PACK = "fp:";

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase();
}

function spokenDay(isoDate: string) {
  return `${frenchWeekday(isoDate)} ${frenchLongDate(isoDate)}`;
}

export function packFlightWishes(brief: TripBrief) {
  if (!brief.flightPick && !brief.hotelPick?.length && !brief.hotelChosen && !brief.hotelBook) return brief.wishes;
  return `${PACK}${JSON.stringify({
    origin: brief.origin || brief.flightPick?.origin || null,
    flightPick: brief.flightPick || null,
    hotelPick: brief.hotelPick || null,
    hotelChosen: brief.hotelChosen || null,
    hotelBook: brief.hotelBook || null,
    month: brief.wishes === "month",
  })}`;
}

export function unpackFlightWishes(wishes: string | null | undefined): {
  wishes: string | null;
  origin: string | null;
  flightPick: FlightPickState | null;
  hotelPick: TripBrief["hotelPick"];
  hotelChosen: TripBrief["hotelChosen"];
  hotelBook: TripBrief["hotelBook"];
} {
  const raw = (wishes || "").trim();
  if (!raw.startsWith(PACK)) {
    return { wishes: wishes || null, origin: null, flightPick: null, hotelPick: null, hotelChosen: null, hotelBook: null };
  }
  try {
    const parsed = JSON.parse(raw.slice(PACK.length)) as {
      origin?: string;
      flightPick?: FlightPickState;
      hotelPick?: TripBrief["hotelPick"];
      hotelChosen?: TripBrief["hotelChosen"];
      hotelBook?: TripBrief["hotelBook"];
      month?: boolean;
    };
    return {
      wishes: parsed.month ? "month" : null,
      origin: parsed.origin || parsed.flightPick?.origin || null,
      flightPick: parsed.flightPick || null,
      hotelPick: parsed.hotelPick || null,
      hotelChosen: parsed.hotelChosen || null,
      hotelBook: parsed.hotelBook || null,
    };
  } catch {
    return { wishes: wishes || null, origin: null, flightPick: null, hotelPick: null, hotelChosen: null, hotelBook: null };
  }
}

export function asksOtherFlights(message: string) {
  const text = fold(message);
  return /\b(autre[s]? (horaire|vol|creneau|option)|plus tot|plus tard|un autre creneau|d'autres horaires|autres horaires|vols? apres)\b/.test(
    text
  ) || /\bapres\s*\??$/.test(text.trim());
}

export function clientDepartClock(message: string) {
  const text = fold(message);
  const clock = text.match(/\b(?:depart|a partir(?: de)?|apres|des)\s*(\d{1,2})\s*h(?:\s*(\d{2}))?\b/);
  if (!clock) return null;
  const hour = Number(clock[1]);
  const minute = clock[2] ? Number(clock[2]) : 0;
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function clientAskedFlightWindow(message: string) {
  const text = fold(message);
  if (/\b(plus tot|plus tard|plus que tard|apres|l'apres-midi|apres-midi|apres midi|le soir|ce soir|ce matin|matin|matinee)\b/.test(text)) {
    return true;
  }
  return Boolean(clientDepartClock(message));
}

export function laterDepartMin(message: string, shown: { departLocal: string }[]) {
  const asked = clientDepartClock(message);
  if (asked) return asked;
  const text = fold(message);
  if (!/\b(apres|plus tard|plus que tard|l'apres-midi|apres-midi|apres midi|le soir|ce soir)\b/.test(text)) return null;
  const clocks = shown
    .map((row) => row.departLocal.match(/T(\d{2}):(\d{2})/))
    .filter((row): row is RegExpMatchArray => Boolean(row))
    .map((row) => Number(row[1]) * 60 + Number(row[2]));
  if (!clocks.length) {
    if (/\b(soir|soiree)\b/.test(text)) return "18:00";
    if (/\b(apres-midi|apres midi)\b/.test(text)) return "12:00";
    return "12:00";
  }
  const next = Math.max(...clocks) + 1;
  const hour = Math.floor(next / 60);
  const minute = next % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function momentFromClientMessage(message: string): FlightDayMoment | null {
  const prefer = preferFromMessage(message);
  if (prefer === "morning") return "matin";
  if (prefer === "afternoon") return "apres_midi";
  if (prefer === "evening") return "soir";
  return null;
}

export function asksDirectFlights(message: string) {
  return /\b(directs?|sans escale|non[- ]?stop)\b/.test(fold(message));
}

export function preferFromMessage(message: string): FlightSearchQuery["prefer"] {
  const text = fold(message);
  if (/\b(matin|matinee)\b/.test(text)) return "morning";
  if (/\b(soir|soiree|fin de journee)\b/.test(text)) return "evening";
  if (/\b(apres-midi|apres midi|midi)\b/.test(text)) return "afternoon";
  return null;
}

/** « départ 13h » pose 13:00. Sans heure ni créneau, aucun filtre. */
export function flightDepartMinFromMessage(message: string) {
  const text = fold(message);
  const clock = text.match(/\b(?:depart|partir|apres|vers)?\s*(\d{1,2})\s*[h:]\s*(\d{2})?\b/);
  if (clock && /\b(depart|partir|plus tard|plus que tard|apres|vers|genre)\b/.test(text)) {
    const hour = Number(clock[1]);
    const minute = clock[2] ? Number(clock[2]) : 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    }
  }
  return null;
}

export function asksFlightTimeFilter(message: string) {
  return Boolean(preferFromMessage(message) || flightDepartMinFromMessage(message) || laterDepartMin(message, []) || asksOtherFlights(message));
}

function hourOf(flight: FlightOption) {
  const match = flight.departLocal.match(/T(\d{2}):/);
  return match ? Number(match[1]) : 12;
}

export function matchFlightChoice(message: string, options: FlightOption[]): FlightOption | "ambiguous" | null {
  if (!options.length) return null;
  const text = fold(message);
  const numbered = text.match(/\b(?:la |l'|option |le |numero |n°\s*)?([1-6])\b/);
  if (numbered && !/\d{1,2}\s*[h:]\s*\d{0,2}/.test(text)) {
    const index = Number(numbered[1]) - 1;
    if (options[index]) return options[index];
  }
  const clock = text.match(/\b(\d{1,2})\s*[h:]\s*(\d{2})?\b/);
  if (clock) {
    const hour = Number(clock[1]);
    const minute = clock[2] ? Number(clock[2]) : null;
    const hits = options.filter((flight) => {
      const stamp = flight.departLocal.match(/T(\d{2}):(\d{2})/);
      if (!stamp) return false;
      if (Number(stamp[1]) !== hour) return false;
      return minute == null || Number(stamp[2]) === minute;
    });
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return "ambiguous";
  }
  const airline = airlineIataFromName(message);
  const prefer = preferFromMessage(message);
  let pool = options;
  if (airline) pool = pool.filter((flight) => flight.airlineIata === airline || fold(flight.airline).includes(fold(airline)));
  if (prefer === "morning") pool = pool.filter((flight) => hourOf(flight) < 12);
  if (prefer === "afternoon") pool = pool.filter((flight) => hourOf(flight) >= 12 && hourOf(flight) < 18);
  if (prefer === "evening") pool = pool.filter((flight) => hourOf(flight) >= 17);
  if ((airline || prefer) && pool.length === 1) return pool[0];
  if ((airline || prefer) && pool.length > 1) return "ambiguous";
  const byNumber = options.find((flight) => text.includes(fold(flight.flightNumber)));
  if (byNumber) return byNumber;
  return null;
}

function clockPad(local: string) {
  const match = local.match(/T(\d{2}):(\d{2})/) || local.match(/(\d{1,2}):(\d{2})/);
  if (!match) return spokenClock(local);
  return `${match[1].padStart(2, "0")}h${match[2]}`;
}

function flightDaypart(flight: FlightOption): "Matin" | "Après-midi" | "Soir" {
  const hour = hourOf(flight);
  if (hour < 12) return "Matin";
  if (hour < 18) return "Après-midi";
  return "Soir";
}

function flightOfferLine(flight: FlightOption) {
  const hop = flight.stops === 0 ? "" : flight.stops === 1 ? " · escale" : ` · ${flight.stops} escales`;
  const fare = flight.fare != null ? ` · ${flight.fare} €` : "";
  return `• ${clockPad(flight.departLocal)} → ${clockPad(flight.arriveLocal)} · ${flight.airline} ${flight.flightNumber} (${flight.from})${hop}${fare}`;
}

export function formatFlightOfferText(input: {
  origin: string;
  destination: string;
  date: string;
  flights: FlightOption[];
  sens: "aller" | "retour";
  returnDate?: string | null;
  lang: "fr" | "en";
}) {
  const direct = input.flights.length > 0 && input.flights.every((flight) => flight.stops === 0);
  const title =
    input.lang === "en"
      ? `*${direct ? "Direct flights" : "Flights"} ${input.origin} → ${input.destination}*`
      : `*${direct ? "Vols directs" : "Vols"} ${input.origin} → ${input.destination}*`;
  const day = spokenDay(input.date);
  const groups = (["Matin", "Après-midi", "Soir"] as const)
    .map((label) => ({ label, rows: input.flights.filter((flight) => flightDaypart(flight) === label) }))
    .filter((group) => group.rows.length);
  const body =
    groups.length > 0
      ? groups.map((group) => `*${group.label}*\n${group.rows.map(flightOfferLine).join("\n")}`).join("\n\n")
      : input.flights.map(flightOfferLine).join("\n");
  const question =
    input.lang === "en"
      ? input.sens === "aller"
        ? `Which departure time do you prefer?${input.returnDate ? ` I will then propose the return on ${spokenDay(input.returnDate)}.` : ""}`
        : "Which return time do you prefer?"
      : input.sens === "aller"
        ? `Quel horaire préférez-vous pour l’aller ?${input.returnDate ? ` Je vous propose ensuite le retour du ${spokenDay(input.returnDate)}.` : ""}`
        : "Quel horaire préférez-vous pour le retour ?";
  return [title, day, "", body, "", question].join("\n");
}

export function outboundOfferText(input: {
  origin: string;
  destination: string;
  date: string;
  flights: FlightOption[];
  lang: "fr" | "en";
  returnDate?: string | null;
}) {
  return formatFlightOfferText({ ...input, sens: "aller" });
}

export function returnOfferText(input: {
  origin: string;
  destination: string;
  date: string;
  chosen: FlightOption;
  flights: FlightOption[];
  lang: "fr" | "en";
}) {
  const kept = `${input.chosen.airline} ${input.chosen.flightNumber} · ${spokenClock(input.chosen.departLocal)}`;
  const offer = formatFlightOfferText({
    origin: input.destination,
    destination: input.origin,
    date: input.date,
    flights: input.flights,
    sens: "retour",
    lang: input.lang,
  });
  if (input.lang === "en") return `Outbound kept: ${kept}.\n\n${offer}`;
  return `Aller retenu : ${kept}.\n\n${offer}`;
}

export function chosenTripText(input: {
  origin: string;
  destination: string;
  outboundDate: string;
  returnDate: string | null;
  outbound: FlightOption;
  inbound: FlightOption | null;
  lang: "fr" | "en";
}) {
  const out = formatFlightOption(input.outbound, 1).replace(/^\d+\.\s*/, "");
  const back = input.inbound ? formatFlightOption(input.inbound, 1).replace(/^\d+\.\s*/, "") : "";
  if (input.lang === "en") {
    const lines = [
      `${input.origin} → ${input.destination}, ${spokenDay(input.outboundDate)}.`,
      `Outbound: ${out}`,
      back && input.returnDate ? `Return: ${back}` : "",
      "The Travel BA team will finalise and confirm the booking shortly. Nothing is issued yet.",
    ];
    return lines.filter(Boolean).join("\n");
  }
  const lines = [
    `${input.origin} → ${input.destination}, ${spokenDay(input.outboundDate)}${input.returnDate ? ` · retour ${spokenDay(input.returnDate)}` : ""}.`,
    `Aller : ${out}`,
    back ? `Retour : ${back}` : "",
    "L’équipe Travel BA finalise et confirme la réservation au plus vite. Rien n’est encore émis.",
  ];
  return lines.filter(Boolean).join("\n");
}

export function fallbackFlightText(input: {
  origin: string;
  destination: string;
  start: string;
  end: string | null;
  lang: "fr" | "en";
}) {
  const when =
    input.end && input.end !== input.start
      ? input.lang === "en"
        ? `${spokenDay(input.start)} to ${spokenDay(input.end)}`
        : `du ${spokenDay(input.start)} au ${spokenDay(input.end)}`
      : spokenDay(input.start);
  if (input.lang === "en") {
    return `${input.origin} → ${input.destination}, ${when}. The team is checking the best availability. Nothing is booked.`;
  }
  return `${input.origin} → ${input.destination}, ${when}. L’équipe vérifie les meilleures disponibilités. Rien n’est réservé.`;
}

function flightBits(flight: FlightOption | null) {
  if (!flight) return "";
  const fare = flight.fare != null ? `${flight.fare} ${flight.currency}` : "tarif à confirmer";
  const hop = flight.stops === 0 ? "direct" : "escale";
  return `${flight.airline} ${flight.flightNumber} ${flight.from}→${flight.to} ${spokenClock(flight.departLocal)}→${spokenClock(flight.arriveLocal)} ${hop} ${fare}${flight.offerRef ? ` réf. ${flight.offerRef}` : ""}`;
}

export function flightCommercialProposal(input: {
  origin: string;
  destination: string;
  start: string;
  end: string | null;
  outbound: FlightOption | null;
  inbound: FlightOption | null;
  passengers: number;
  bookingId: string | null;
  fallback: boolean;
}): ProposalDraft {
  const ready = Boolean(input.outbound) && (!input.end || Boolean(input.inbound) || input.fallback);
  return {
    kind: "commercial",
    draftBody: [
      "Demande vol",
      `${input.origin} → ${input.destination}`,
      input.end && input.end !== input.start ? `${input.start} → ${input.end}` : input.start,
      input.outbound ? `Aller ${flightBits(input.outbound)}` : "Aller à confirmer",
      input.end && input.end !== input.start ? (input.inbound ? `Retour ${flightBits(input.inbound)}` : "Retour à confirmer") : "Aller simple",
      `${input.passengers} voyageur(s)`,
      input.fallback ? "Recherche indisponible. Critères transmis." : "",
      ready ? "Prêt à confirmer / émettre par l’agence." : "",
      "Aucun paiement. Aucune émission sans validation agence.",
    ]
      .filter(Boolean)
      .join(" · "),
    amounts: {
      currency: "EUR",
      net: null,
      sell: input.outbound?.fare != null ? input.outbound.fare + (input.inbound?.fare || 0) : null,
      lines: [],
    },
    simulated: false,
    payload: {
      kind: "flight",
      origin: input.origin,
      destination: input.destination,
      startDate: input.start,
      endDate: input.end,
      outbound: input.outbound,
      inbound: input.inbound,
      passengers: input.passengers,
      bookingId: input.bookingId,
      fallback: input.fallback,
      paiement: false,
      reservation: false,
      emission: false,
    },
  };
}
