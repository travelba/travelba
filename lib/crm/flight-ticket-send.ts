import { civilClock, flightDepartureInstant } from "./airport-time";
import { formatDateFr } from "./dates";
import { greetingGivenName } from "./identity";
import { RAIL_TICKET_LEAD_MS } from "./rail-ticket";

export const FLIGHT_TICKET_LEAD_MS = RAIL_TICKET_LEAD_MS;

export type FlightCardFace = {
  id: string;
  title: string;
  supplier: string | null;
  startAt: string | null;
  visible: boolean;
  hidden: boolean;
  cancelled: boolean;
  details: Record<string, unknown>;
};

export type FlightDocumentFace = {
  id: string;
  itemId: string | null;
  kind: string | null;
  fileName: string | null;
  mime: string | null;
  retired: boolean;
};

export type FlightTicketSend = {
  itemId: string;
  documentId: string;
  dedupeKey: string;
  flight: string;
  route: string;
  when: string;
  filename: string;
  instant: number;
};

function clean(value: string, max: number) {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function isPdf(doc: FlightDocumentFace) {
  const mime = (doc.mime || "").toLowerCase();
  const name = (doc.fileName || "").toLowerCase();
  return mime.includes("pdf") || name.endsWith(".pdf");
}

function flightLabel(card: FlightCardFace) {
  const number = typeof card.details.flight_number === "string" ? card.details.flight_number : "";
  return clean(number || card.title || card.supplier || "vol", 40);
}

function routeOf(card: FlightCardFace) {
  const from = typeof card.details.from === "string" ? card.details.from : "";
  const to = typeof card.details.to === "string" ? card.details.to : "";
  if (from && to) return `${from} → ${to}`;
  return clean(card.title, 80);
}

function whenOf(startAt: string | null) {
  const clock = civilClock(startAt);
  if (!clock) return "";
  const day = formatDateFr(clock.slice(0, 10));
  if (!day || day === "—") return "";
  return `${day} à ${clock.slice(11, 13)}h${clock.slice(14, 16)}`;
}

export function flightTicketDue(instant: number, now: number) {
  const delta = instant - now;
  return delta > 0 && delta <= FLIGHT_TICKET_LEAD_MS;
}

export function flightTicketDedupeKey(itemId: string, documentId: string, startAt: string | null | undefined) {
  const clock = civilClock(startAt)?.slice(0, 16) || "heure";
  return `billet-avion:${itemId}:${documentId}:${clock}`.slice(0, 180);
}

function coversFlight(doc: FlightDocumentFace, card: FlightCardFace) {
  if (doc.itemId && doc.itemId === card.id) return true;
  const kind = (doc.kind || "").replace(/’/g, "'").toLowerCase();
  if (kind === "carte d'embarquement" || kind === "billet") return !doc.itemId || doc.itemId === card.id;
  const name = doc.fileName || "";
  return /billet|e-?ticket|boarding|embarquement/i.test(name) && (!doc.itemId || doc.itemId === card.id);
}

export function planFlightTicketSends(input: {
  now: number;
  bookingVisible: boolean;
  customerReady: boolean;
  cards: FlightCardFace[];
  documents: FlightDocumentFace[];
}): FlightTicketSend[] {
  if (!input.bookingVisible || !input.customerReady) return [];
  const sends: FlightTicketSend[] = [];
  const seen = new Set<string>();
  for (const card of input.cards) {
    if (!card.visible || card.hidden || card.cancelled) continue;
    const instantDate = flightDepartureInstant(card.startAt, card.details);
    if (!instantDate) continue;
    const instant = instantDate.getTime();
    if (!flightTicketDue(instant, input.now)) continue;
    const flight = flightLabel(card);
    const route = routeOf(card);
    const when = whenOf(card.startAt);
    if (!flight || !route || !when) continue;
    for (const doc of input.documents) {
      if (doc.retired || !isPdf(doc) || !coversFlight(doc, card)) continue;
      const dedupeKey = flightTicketDedupeKey(card.id, doc.id, card.startAt);
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      sends.push({
        itemId: card.id,
        documentId: doc.id,
        dedupeKey,
        flight,
        route,
        when,
        filename: "Billet-avion.pdf",
        instant,
      });
    }
  }
  return sends;
}

export function flightTicketNoticeText(fields: { flight: string; route: string; when: string }) {
  return clean(
    `Votre billet d’avion ${fields.flight}, trajet ${fields.route}, départ le ${fields.when}, est joint à ce message.`,
    500
  );
}

export function flightTicketFields(input: { firstName: string; flight: string; route: string; when: string }) {
  const firstName = clean(greetingGivenName(input.firstName) || "voyageur", 40);
  const flight = clean(input.flight, 40);
  const route = clean(input.route, 80);
  const when = clean(input.when, 60);
  if (!firstName || !flight || !route || !when) return null;
  return { firstName, flight, route, when };
}
