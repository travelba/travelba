import { foldName } from "./person-match";
import { parseRailTicketText } from "./rail-ticket";
import { parseTicketMail } from "./ticket-mail";

export type TicketPerson = {
  firstName: string;
  lastName: string;
};

function cleanName(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

export function ticketPersonLabel(person: TicketPerson) {
  return [cleanName(person.firstName), cleanName(person.lastName)].filter(Boolean).join(" ");
}

function personKey(person: TicketPerson) {
  return `${foldName(person.firstName)}|${foldName(person.lastName)}`;
}

function asPerson(row: unknown): TicketPerson | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const record = row as { first_name?: unknown; last_name?: unknown; firstName?: unknown; lastName?: unknown };
  const firstName = cleanName(String(record.first_name || record.firstName || ""));
  const lastName = cleanName(String(record.last_name || record.lastName || ""));
  if (!firstName && !lastName) return null;
  return { firstName, lastName };
}

function uniquePeople(rows: TicketPerson[]) {
  const seen = new Map<string, TicketPerson>();
  for (const row of rows) {
    const key = personKey(row);
    if (!key || key === "|") continue;
    if (!seen.has(key)) seen.set(key, row);
  }
  return [...seen.values()];
}

function peopleFromUnknown(value: unknown): TicketPerson[] {
  if (!Array.isArray(value)) return [];
  return uniquePeople(value.map(asPerson).filter((row): row is TicketPerson => Boolean(row)));
}

function extractedPeople(extracted: unknown): TicketPerson[] {
  if (!extracted || typeof extracted !== "object" || Array.isArray(extracted)) return [];
  const record = extracted as { passengers?: unknown; passenger?: unknown; billet?: unknown };
  const fromList = peopleFromUnknown(record.passengers);
  if (fromList.length) return fromList;
  const one = asPerson(record.passenger);
  if (one) return [one];
  if (record.billet && typeof record.billet === "object" && !Array.isArray(record.billet)) {
    return extractedPeople(record.billet);
  }
  return [];
}

function textPeople(text: string | null | undefined): TicketPerson[] {
  const value = text || "";
  if (!value.trim()) return [];
  const rail = parseRailTicketText(value).flatMap((leg) =>
    leg.passengers.map((row) => ({ firstName: row.firstName, lastName: row.lastName }))
  );
  if (rail.length) return uniquePeople(rail);
  const mail = parseTicketMail(value);
  const named = (mail.passengers?.length ? mail.passengers : mail.passenger ? [mail.passenger] : []).map((row) => ({
    firstName: row.firstName,
    lastName: row.lastName,
  }));
  return uniquePeople(named);
}

function compact(value: string) {
  return foldName(value).replace(/\s+/g, "");
}

function filenameHits(fileName: string, person: TicketPerson) {
  const folded = foldName(fileName);
  const packed = compact(fileName);
  const first = foldName(person.firstName);
  const last = foldName(person.lastName);
  if (!first && !last) return false;
  if (first && last) {
    if (packed.includes(`${last}${first}`) || packed.includes(`${first}${last}`)) return true;
    const tokens = new Set(folded.split(" ").filter(Boolean));
    return tokens.has(first) && tokens.has(last);
  }
  const only = first || last;
  return only.length >= 3 && (folded.split(" ").includes(only) || packed.includes(only));
}

function matchFilename(fileName: string | null | undefined, people: TicketPerson[]) {
  const name = (fileName || "").trim();
  if (!name || !people.length) return null;
  const hits = people.filter((person) => filenameHits(name, person));
  const complete = hits.filter((person) => foldName(person.firstName) && foldName(person.lastName));
  if (complete.length === 1) return complete[0];
  if (complete.length > 1) return null;
  return hits.length === 1 ? hits[0] : null;
}

/**
 * Passager d’un PDF de billet. Une seule personne, jamais inventée.
 * Ordre : lecture du fichier, nom de fichier rapproché d’un voyageur, unique passager de la carte.
 */
export function ticketPassengerName(input: {
  fileName?: string | null;
  text?: string | null;
  extracted?: unknown;
  cardPassengers?: unknown;
  travelers?: TicketPerson[];
}) {
  const fromExtract = extractedPeople(input.extracted);
  if (fromExtract.length === 1) return ticketPersonLabel(fromExtract[0]!);
  const fromText = textPeople(input.text);
  if (fromText.length === 1) return ticketPersonLabel(fromText[0]!);
  const known = uniquePeople([
    ...(input.travelers || []),
    ...peopleFromUnknown(input.cardPassengers),
    ...fromExtract,
    ...fromText,
  ]);
  const named = matchFilename(input.fileName, known);
  if (named) return ticketPersonLabel(named);
  const card = peopleFromUnknown(input.cardPassengers);
  if (card.length === 1) return ticketPersonLabel(card[0]!);
  return "";
}

/** Place de repli du modèle train_billet. Jamais « billet ». */
export function ticketFallbackPlace(input: {
  passenger?: string | null;
  seat?: string | null;
  pnr?: string | null;
  place?: string | null;
}) {
  const passenger = cleanName(input.passenger || "");
  const seat = cleanName(input.seat || "");
  const pnr = cleanName(input.pnr || "");
  const place = cleanName(input.place || "");
  const usablePlace = place && !/^billet$/i.test(place) ? place : "";
  if (passenger && usablePlace && `${passenger}, ${usablePlace}`.length <= 60) return `${passenger}, ${usablePlace}`;
  if (passenger) return passenger.slice(0, 60);
  if (usablePlace) return usablePlace.slice(0, 60);
  if (seat) return seat.slice(0, 60);
  if (pnr && /^[A-Z0-9]{5,8}$/i.test(pnr)) return pnr.toUpperCase();
  return "indiqué sur le billet";
}

export function flightTicketLabel(input: { flight?: string | null; airline?: string | null; title?: string | null }) {
  const number = cleanName(input.flight || "");
  const airline = cleanName(input.airline || "");
  if (number && /^vol\b/i.test(number)) return number.slice(0, 40);
  if (number && airline && !number.toLowerCase().includes(airline.toLowerCase())) {
    const labeled = `vol ${number}`;
    return labeled.slice(0, 40);
  }
  if (number) return (/^\d/.test(number) ? `vol ${number}` : number).slice(0, 40);
  return cleanName(input.title || "vol").slice(0, 40);
}
