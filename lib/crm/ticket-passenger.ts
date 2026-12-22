import { greetingGivenName } from "./identity";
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

/** Prénom d’usage et nom, sans les autres prénoms du passeport. */
export function ticketPersonShortLabel(person: TicketPerson) {
  const first = greetingGivenName(person.firstName) || cleanName(person.firstName);
  return [first, cleanName(person.lastName)].filter(Boolean).join(" ");
}

const ROUTE_NOISE =
  /\b(cancun|acapulco|cun|aca|paris|marrakech|lyon|london|nice| vol | train )\b/i;

/** Un nom de passager, jamais un titre de fichier, une ville ou un code aéroport. */
export function plausiblePassengerLabel(label: string, known: TicketPerson[] = []) {
  const value = cleanName(label);
  if (!value) return false;
  if (/^le passager\b/i.test(value) || /^vos voyageurs$/i.test(value)) return false;
  const tokens = foldName(value).split(" ").filter(Boolean);
  if (!tokens.length || tokens.length > 4) return false;
  if (tokens.some((token) => token.length === 3 && /^[a-z]{3}$/.test(token) && ROUTE_NOISE.test(token))) return false;
  if (ROUTE_NOISE.test(foldName(value)) && tokens.length > 2) return false;
  if (!known.length) return tokens.length <= 3;
  return known.some((person) => {
    const first = foldName(greetingGivenName(person.firstName) || person.firstName);
    const last = foldName(person.lastName);
    if (first && last) return tokens.includes(first) && tokens.includes(last);
    if (!last && first) return tokens.length === 1 && tokens[0] === first;
    return Boolean(last && tokens.length === 1 && tokens[0] === last);
  });
}

function joinFrench(names: string[]) {
  if (names.length <= 1) return names[0] || "";
  if (names.length === 2) return `${names[0]} et ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} et ${names[names.length - 1]}`;
}

/**
 * Champ {{2}} de billet_voyage : « Voici le billet de {{2}} ».
 * Jamais « le passager… », qui donnerait « de le ».
 */
export function ticketPassengerPhrase(input: {
  fileName?: string | null;
  text?: string | null;
  extracted?: unknown;
  cardPassengers?: unknown;
  travelers?: TicketPerson[];
}) {
  const known = uniquePeople([...(input.travelers || []), ...peopleFromUnknown(input.cardPassengers)]);
  const named = ticketPassengerName(input);
  if (named && plausiblePassengerLabel(named, known)) {
    const hit = known.find((person) => plausiblePassengerLabel(named, [person]));
    return (hit ? ticketPersonShortLabel(hit) : named).slice(0, 60);
  }
  const card = peopleFromUnknown(input.cardPassengers);
  const pool = card.length ? card : known;
  if (pool.length === 1) return ticketPersonShortLabel(pool[0]!).slice(0, 60);
  if (pool.length > 1) {
    const joined = joinFrench(pool.map(ticketPersonShortLabel).filter(Boolean));
    if (joined && joined.length <= 60) return joined;
    return "vos voyageurs";
  }
  return "vos voyageurs";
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
  const knownHint = uniquePeople([...(input.travelers || []), ...peopleFromUnknown(input.cardPassengers)]);
  const fromExtract = extractedPeople(input.extracted);
  if (fromExtract.length === 1) {
    const label = acceptExtracted(ticketPersonLabel(fromExtract[0]!), knownHint);
    if (label) return label;
  }
  const fromText = textPeople(input.text);
  if (fromText.length === 1) {
    const label = acceptExtracted(ticketPersonLabel(fromText[0]!), knownHint);
    if (label) return label;
  }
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

function acceptExtracted(label: string, known: TicketPerson[]) {
  return plausiblePassengerLabel(label, known) ? label : "";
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

function withArticle(kind: "vol" | "train", raw: string) {
  let value = cleanName(raw);
  value = value.replace(/^(le|la)\s+/i, "");
  if (kind === "vol") value = value.replace(/^vol\s+/i, "");
  if (kind === "train") value = value.replace(/^train\s+/i, "");
  if (!value) value = kind;
  return `le ${kind} ${value}`.replace(/\s+/g, " ").trim().slice(0, 40);
}

export function flightTicketLabel(input: { flight?: string | null; airline?: string | null; title?: string | null }) {
  const number = cleanName(input.flight || "");
  const airline = cleanName(input.airline || "");
  if (number) return withArticle("vol", number);
  if (airline) return withArticle("vol", airline);
  return withArticle("vol", cleanName(input.title || "vol"));
}

export function railTicketLabel(train: string | null | undefined) {
  return withArticle("train", train || "train");
}
