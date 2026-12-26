const SENT = new Set(["sent", "delivered", "read"]);
const TEMPLATES = new Set(["carte_embarquement", "cartes_embarquement"]);
const WINDOW_MS = 24 * 60 * 60 * 1000;

export type BoardingPassSentRow = {
  status?: string | null;
  twilio_sid?: string | null;
  template_key?: string | null;
  body?: string | null;
  phone?: string | null;
  created_at?: string | null;
  dedupe_key?: string | null;
  payload?: {
    document_id?: string;
    page?: number;
    flight?: string;
    prenom?: string;
    passenger?: string;
    siege?: string;
    seat?: string;
  } | null;
};

export function normalizeFlightNumber(value: string | null | undefined) {
  return String(value || "")
    .replace(/\s+/g, "")
    .toUpperCase();
}

export function foldPassengerName(value: string | null | undefined) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

function digits(value: string | null | undefined) {
  return String(value || "").replace(/\D/g, "");
}

function rowSent(row: BoardingPassSentRow) {
  if (row.twilio_sid) return true;
  return SENT.has(String(row.status || ""));
}

function payloadOf(row: BoardingPassSentRow) {
  return row.payload && typeof row.payload === "object" ? row.payload : null;
}

function flightOf(row: BoardingPassSentRow) {
  const payload = payloadOf(row);
  if (payload?.flight) return normalizeFlightNumber(payload.flight);
  const match = String(row.body || "").match(/vol\s+([A-Z0-9]{1,3}\s*\d{1,4}[A-Z]?)/i);
  return match ? normalizeFlightNumber(match[1]) : "";
}

function seatOf(row: BoardingPassSentRow) {
  const payload = payloadOf(row);
  const stored = payload?.siege || payload?.seat;
  if (stored) return String(stored).replace(/\s+/g, "").toUpperCase();
  const match = String(row.body || "").match(/si[eè]ge(?:\s+indiqu[ée]\s+est)?\s+(\d{1,2}[A-Z])/i);
  return match ? (match[1] || "").toUpperCase() : "";
}

function nameOf(row: BoardingPassSentRow) {
  const payload = payloadOf(row);
  const stored = payload?.prenom || payload?.passenger;
  if (stored) return foldPassengerName(stored);
  const named = String(row.body || "").match(/carte d['’]embarquement de ([^\s,.]+)/i);
  if (named) return foldPassengerName(named[1]);
  const hello = String(row.body || "").match(/^Bonjour ([^,]+),/i);
  return hello ? foldPassengerName(hello[1]) : "";
}

function inWindow(row: BoardingPassSentRow, now: number, windowMs: number) {
  if (!row.created_at) return true;
  const at = new Date(row.created_at).getTime();
  if (!Number.isFinite(at)) return true;
  return now - at <= windowMs;
}

function samePhone(row: BoardingPassSentRow, phone: string | null | undefined) {
  const left = digits(row.phone);
  const right = digits(phone);
  if (!left || !right) return true;
  return left.slice(-12) === right.slice(-12);
}

/**
 * Une carte déjà partie pour ce passager et ce vol ne repart pas,
 * même si le PDF a un autre identifiant ou un libellé d’aéroport différent.
 */
export function boardingPassAlreadyDelivered(input: {
  rows: BoardingPassSentRow[];
  documentId: string;
  flight: string;
  firstName: string;
  seat: string;
  phone?: string | null;
  now?: number;
  windowMs?: number;
}) {
  const flight = normalizeFlightNumber(input.flight);
  const firstName = foldPassengerName(input.firstName);
  const seat = String(input.seat || "")
    .replace(/\s+/g, "")
    .toUpperCase();
  const now = input.now ?? Date.now();
  const windowMs = input.windowMs ?? WINDOW_MS;
  return input.rows.some((row) => {
    if (!rowSent(row)) return false;
    const template = row.template_key || "";
    if (template && !TEMPLATES.has(template)) return false;
    if (!inWindow(row, now, windowMs)) return false;
    if (!samePhone(row, input.phone)) return false;
    const payload = payloadOf(row);
    const sameDocument = Boolean(payload?.document_id && payload.document_id === input.documentId);
    const sameFlight = Boolean(flight) && flightOf(row) === flight;
    const sameSeat = Boolean(seat) && seatOf(row) === seat;
    const sameName = Boolean(firstName) && nameOf(row) === firstName;
    if (sameDocument && payload?.page == null && !seatOf(row) && !nameOf(row)) return true;
    if (sameDocument && (sameSeat || sameName)) return true;
    if (!sameFlight) return false;
    return sameSeat || sameName;
  });
}
