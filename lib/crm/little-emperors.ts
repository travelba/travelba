import "server-only";
import { hotelRefsShareBooking } from "./item-match";
import { leBookedAtFromPayload } from "./le-made-at";
import { secretEquals } from "./secret-equals";

/** Preview, développement, et toute revue hors Vercel Production. */
export const LITTLE_EMPERORS_STAGING_ORIGIN = "https://api-staging.littleemperors.com";

/** Vercel Production, sauf si LITTLE_EMPERORS_API_BASE désigne un autre hôte littleemperors.com. */
export const LITTLE_EMPERORS_PRODUCTION_ORIGIN = "https://api.littleemperors.com";

const PRODUCTION_HOST = "api.littleemperors.com";
const STAGING_HOST = "api-staging.littleemperors.com";

export class LittleEmperorsError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string
  ) {
    super(message);
    this.name = "LittleEmperorsError";
  }
}

export type LeRoom = {
  guest_name: string | null;
  room_type: string | null;
  board: string | null;
  hotel_confirmation: string | null;
  cancellation_policy: string | null;
};

export type LeBooking = {
  id: number;
  hotel_id: number | null;
  hotel_name: string | null;
  city: string | null;
  address: string | null;
  website: string | null;
  check_in: string | null;
  check_out: string | null;
  state: string | null;
  confirmation_number: string | null;
  total_cost: string | null;
  currency: string | null;
  /** Prix public, seulement s’il est distinct du net. */
  public_price?: string | null;
  public_currency?: string | null;
  /** Régime, s’il est écrit. */
  board?: string | null;
  /** Confirmations de l’hôtel, distinctes de la référence Little Emperors. */
  hotel_confirmations?: string[];
  is_cancellable: boolean | null;
  cancellation_deadline: string | null;
  guest_names: string[];
  cancellation_policies: string[];
  room_types: string[];
  benefits: string[];
  rooms?: LeRoom[];
  /** Date de la réservation chez Little Emperors, si l’API l’écrit. Pas la date d’arrivée. */
  booked_at?: string | null;
};

export type LeHotelPublic = {
  name: string | null;
  address: string | null;
  location: string | null;
  website: string | null;
};

/**
 * Le blocage de production est levé : Little Emperors a émis la clé le 15 octobre 2026.
 * L’écran reste interne. La création part du parcours client déjà autorisé.
 */
export function littleEmperorsProductionBlocked() {
  return false;
}

export function littleEmperorsOnProduction() {
  return process.env.VERCEL_ENV === "production";
}

/** Clé de l’environnement courant. Production : clé de production. Ailleurs : clé de test. */
export function littleEmperorsApiKey() {
  if (littleEmperorsProductionBlocked()) return "";
  return (process.env.LITTLE_EMPERORS_API_KEY || "").trim();
}

export function littleEmperorsConfigured() {
  return Boolean(littleEmperorsApiKey());
}

function littleEmperorsHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return host === "littleemperors.com" || host.endsWith(".littleemperors.com");
}

export function littleEmperorsOrigin() {
  if (littleEmperorsProductionBlocked()) {
    throw new LittleEmperorsError(
      "La production appelle l’API de production Little Emperors. La clé de test reste sur la revue.",
      403,
      "vercel_production"
    );
  }
  const onProduction = littleEmperorsOnProduction();
  const fallback = onProduction ? LITTLE_EMPERORS_PRODUCTION_ORIGIN : LITTLE_EMPERORS_STAGING_ORIGIN;
  const configured = (process.env.LITTLE_EMPERORS_API_BASE || "").trim();
  const raw = (configured || fallback).replace(/\/$/, "");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LittleEmperorsError(
      "L’adresse de l’API Little Emperors est invalide.",
      500,
      "bad_base"
    );
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new LittleEmperorsError(
      "L’adresse de l’API Little Emperors est invalide.",
      500,
      "bad_base"
    );
  }
  if (!onProduction && url.hostname === PRODUCTION_HOST) {
    if (process.env.VERCEL_ENV === "preview") return url.origin;
    throw new LittleEmperorsError(
      "La clé de test reste sur l’API de staging. La production appelle l’API de production.",
      403,
      "production_refused"
    );
  }
  if (!onProduction && url.hostname !== STAGING_HOST) {
    throw new LittleEmperorsError(
      "Cette revue appelle l’API de staging Little Emperors.",
      403,
      "staging_only"
    );
  }
  if (onProduction && !littleEmperorsHost(url.hostname)) {
    throw new LittleEmperorsError(
      "La production n’appelle qu’un hôte littleemperors.com.",
      403,
      "host_refused"
    );
  }
  return url.origin;
}

export function webhookKeyMatches(given: string, expected: string) {
  if (!given || !expected) return false;
  return secretEquals(given, expected);
}

/** Présent ou absent. Ne renvoie jamais la valeur. */
export function littleEmperorsWebhookConfigured() {
  return Boolean((process.env.LITTLE_EMPERORS_WEBHOOK_KEY || "").trim());
}

/** Message montré au partenaire. Le texte français de l’agence ne part pas tel quel. */
export function littleEmperorsPartnerMessage(code: string) {
  const production = littleEmperorsOnProduction();
  switch (code) {
    case "vercel_production":
      return "Production calls the Little Emperors production API. The test key stays on the staging review.";
    case "not_configured":
      return production
        ? "The Little Emperors production key is not on this environment yet."
        : "The Little Emperors key is not on this environment yet.";
    case "bookings_null":
      return production
        ? "Little Emperors has not attached an account to the production key. No reservation was created."
        : "Little Emperors has not attached an account to the test key. No reservation was created.";
    case "unauthorized":
      return production ? "The production API refused the key." : "The staging API refused the key.";
    case "host_refused":
      return "Production calls a Little Emperors host only.";
    case "staging_only":
    case "production_refused":
    case "bad_base":
      return production
        ? "Production calls the Little Emperors production API."
        : "This staging deployment calls the Little Emperors staging API.";
    default:
      return production ? "The production API could not be read." : "The staging API could not be read.";
  }
}

export function littleEmperorsWebhookAuthorized(headers: Headers) {
  const expected = (process.env.LITTLE_EMPERORS_WEBHOOK_KEY || "").trim();
  if (!expected) return false;
  const access = headers.get("x-access-key")?.trim() || "";
  const auth = headers.get("authorization")?.trim() || "";
  const bearer = /^bearer\s+/i.test(auth) ? auth.replace(/^bearer\s+/i, "").trim() : "";
  const given = access || bearer;
  return webhookKeyMatches(given, expected);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function integer(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const line = text(entry);
    if (line) out.push(line);
  }
  return out;
}

/** Date calendaire telle que renvoyée, sans heure inventée. */
export function leDateOnly(value: string | null | undefined): string | null {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] || null;
}

export function isLeCancelled(state: string | null | undefined, event?: string | null) {
  if (event === "hotel_booking_cancel") return true;
  const normalized = String(state || "")
    .trim()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  return normalized === "cancelled" || normalized === "canceled" || normalized === "annulee" || normalized === "annule";
}

/** Réservation en échec chez Little Emperors : pas d’import sans forcer. */
export function isLeFailed(state: string | null | undefined) {
  const value = String(state || "")
    .trim()
    .toLowerCase();
  return value === "failed" || value === "failure" || value === "booking_failed";
}

/**
 * Un dossier créé depuis Little Emperors naît Non visible, même si la réservation
 * est déjà réservée ou confirmée. Montrer au client, ou publier_carnet, le passe
 * en Visible et prévient le client. Les dossiers déjà Visible ne sont pas recachés.
 */
export function leCreatedDossierStatus(state: string | null | undefined): "draft" {
  void state;
  return "draft";
}

export function canRemoteCancel(booking: { is_cancellable: boolean | null }) {
  return booking.is_cancellable === true;
}

export function splitGuestName(value: string): { first_name: string; last_name: string } | null {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return { first_name: parts.slice(0, -1).join(" "), last_name: parts[parts.length - 1] };
}

function redact(message: string) {
  const key = littleEmperorsApiKey();
  const stripped = key ? message.split(key).join("[redacted]") : message;
  return stripped.replace(/\b(?:\d[ -]?){12,18}\d\b/g, "••••");
}

function upstreamText(body: string): string {
  try {
    const json = JSON.parse(body) as { message?: unknown; error?: unknown; errors?: unknown };
    const bits: string[] = [];
    if (typeof json.message === "string") bits.push(json.message);
    else if (typeof json.error === "string") bits.push(json.error);
    if (json.errors && typeof json.errors === "object" && !Array.isArray(json.errors)) {
      for (const [key, value] of Object.entries(json.errors as Record<string, unknown>)) {
        const lines = Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
        if (lines.length) bits.push(`${key}: ${lines.join(" ")}`);
      }
    }
    if (bits.length) return bits.join(" · ");
  } catch {
    /* corps brut */
  }
  return body.slice(0, 500);
}

function mapUpstream(status: number, message: string) {
  const clean = redact(message).slice(0, 400);
  if (clean.includes("bookings() on null")) {
    const keyLabel = littleEmperorsOnProduction() ? "la clé de production" : "la clé de test";
    return new LittleEmperorsError(
      `Little Emperors n’a pas rattaché de compte à ${keyLabel}. Leur API répond : bookings() on null. Aucune réservation n’a été créée.`,
      status,
      "bookings_null"
    );
  }
  return new LittleEmperorsError(
    clean || "Little Emperors a refusé l’appel.",
    status,
    status === 401 ? "unauthorized" : "upstream"
  );
}

const LE_TIMEOUT_MS = 10_000;

async function leJson(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch) {
  const key = littleEmperorsApiKey();
  if (!key) {
    throw new LittleEmperorsError("Little Emperors n’est pas configuré.", 503, "not_configured");
  }
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  headers.set("Authorization", `Bearer ${key}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetchImpl(`${littleEmperorsOrigin()}${path}`, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(LE_TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) {
    throw mapUpstream(response.status, upstreamText(body));
  }
  if (!body.trim()) return null;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new LittleEmperorsError("Réponse Little Emperors illisible.", 502, "invalid_json");
  }
}

/** Lecture JSON déjà authentifiée. Le chemin commence par `/v2`. */
export function littleEmperorsJson(path: string, init?: RequestInit, fetchImpl?: typeof fetch) {
  return leJson(path, init, fetchImpl);
}

/** Fiche hôtel : nom, adresse, lieu, site. Téléphone et e-mail ignorés, même s’ils apparaissaient. */
export function hotelPublicFields(payload: unknown): LeHotelPublic {
  const row = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  return {
    name: text(row.name),
    address: text(row.address),
    location: text(row.location),
    website: text(row.website),
  };
}

export function benefitsFromLeRaw(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") return [];
  const row = raw as { benefits?: unknown; rooms?: unknown };
  const lines = [...stringList(row.benefits)];
  if (Array.isArray(row.rooms)) {
    for (const room of row.rooms) {
      if (!room || typeof room !== "object") continue;
      lines.push(...stringList((room as { benefits?: unknown }).benefits));
    }
  }
  return [...new Set(lines)];
}

const BOARD_KEYS = ["board", "board_type", "meal_plan", "meal_basis", "rate_plan", "pension"];
const PUBLIC_PRICE_KEYS = ["public_price", "total_price", "selling_price", "public_rate", "rack_rate"];
const HOTEL_CONFIRMATION_KEYS = ["hotel_confirmation", "hotel_confirmation_number", "hotel_reference", "confirmation"];

function firstText(row: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const line = text(row[key]);
    if (line) return line;
  }
  return null;
}

function moneyText(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return text(value);
}

function publicPriceOf(row: Record<string, unknown>) {
  for (const key of PUBLIC_PRICE_KEYS) {
    const value = row[key];
    const direct = moneyText(value);
    if (direct) {
      const nestedCurrency =
        value && typeof value === "object"
          ? text((value as { currency?: unknown }).currency)
          : null;
      return { amount: direct, currency: nestedCurrency };
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const amount = moneyText((value as { amount?: unknown }).amount ?? (value as { value?: unknown }).value);
      if (amount) return { amount, currency: text((value as { currency?: unknown }).currency) };
    }
  }
  return { amount: null, currency: null };
}

function sameBookingRef(value: string, bookingRef: string | null) {
  if (!bookingRef) return false;
  const fold = (raw: string) => raw.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return fold(value) === fold(bookingRef) || hotelRefsShareBooking(value, bookingRef);
}

function hotelConfirmationOf(row: Record<string, unknown>, bookingRef: string | null) {
  const value = firstText(row, HOTEL_CONFIRMATION_KEYS);
  if (!value || value.includes("@") || value.startsWith("+")) return null;
  if (sameBookingRef(value, bookingRef)) return null;
  return value;
}

export function parseLeBooking(payload: unknown): LeBooking | null {
  if (!payload || typeof payload !== "object") return null;
  const row = payload as Record<string, unknown>;
  const id = integer(row.id);
  if (id == null) return null;
  const rooms = Array.isArray(row.rooms) ? row.rooms : [];
  const confirmation = text(row.confirmation_number);
  const guestNames: string[] = [];
  const policies: string[] = [];
  const roomTypes: string[] = [];
  const benefits: string[] = [...stringList(row.benefits)];
  const boards: string[] = [];
  const hotelConfirmations: string[] = [];
  const parsedRooms: LeRoom[] = [];
  const bookingBoard = firstText(row, BOARD_KEYS);
  if (bookingBoard) boards.push(bookingBoard);
  const bookingHotelConfirmation = hotelConfirmationOf(row, confirmation);
  if (bookingHotelConfirmation) hotelConfirmations.push(bookingHotelConfirmation);
  for (const room of rooms) {
    if (!room || typeof room !== "object") continue;
    const item = room as Record<string, unknown>;
    const guest = text(item.guest_name);
    if (guest) guestNames.push(guest);
    const policy = text(item.cancellation_policy);
    if (policy) policies.push(policy);
    const roomType = text(item.room_type);
    if (roomType) roomTypes.push(roomType);
    for (const benefit of stringList(item.benefits)) benefits.push(benefit);
    const board = firstText(item, BOARD_KEYS);
    if (board) boards.push(board);
    const hotelConfirmation = hotelConfirmationOf(item, confirmation);
    if (hotelConfirmation) hotelConfirmations.push(hotelConfirmation);
    parsedRooms.push({
      guest_name: guest,
      room_type: roomType,
      board,
      hotel_confirmation: hotelConfirmation,
      cancellation_policy: policy,
    });
  }
  const cost = row.total_cost;
  const listed = publicPriceOf(row);
  const unique = (values: string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  return {
    id,
    hotel_id: integer(row.hotel_id),
    hotel_name: text(row.hotel_name),
    city: text(row.city),
    address: text(row.address),
    website: null,
    check_in: leDateOnly(text(row.check_in)),
    check_out: leDateOnly(text(row.check_out)),
    state: text(row.state),
    confirmation_number: confirmation,
    total_cost: typeof cost === "number" && Number.isFinite(cost) ? String(cost) : text(cost),
    currency: text(row.currency),
    public_price: listed.amount,
    public_currency: listed.currency || (listed.amount ? text(row.currency) : null),
    board: unique(boards)[0] || null,
    hotel_confirmations: unique(hotelConfirmations),
    is_cancellable: typeof row.is_cancellable === "boolean" ? row.is_cancellable : null,
    cancellation_deadline: text(row.cancellation_deadline),
    guest_names: guestNames,
    cancellation_policies: policies,
    room_types: roomTypes,
    benefits: unique(benefits),
    rooms: parsedRooms,
    booked_at: leBookedAtFromPayload(row),
  };
}

export function applyHotelPublicFields(booking: LeBooking, hotel: LeHotelPublic): LeBooking {
  return {
    ...booking,
    hotel_name: booking.hotel_name || hotel.name,
    address: booking.address || hotel.address,
    website: hotel.website,
  };
}

export async function listLittleEmperorsBookings(fetchImpl?: typeof fetch) {
  const payload = await leJson("/v2/hotels/bookings", { method: "GET" }, fetchImpl);
  if (!Array.isArray(payload)) {
    throw new LittleEmperorsError(
      "Little Emperors n’a pas renvoyé une liste de réservations.",
      502,
      "unexpected_shape"
    );
  }
  const bookings: LeBooking[] = [];
  for (const row of payload) {
    const parsed = parseLeBooking(row);
    if (parsed) bookings.push(parsed);
  }
  return bookings;
}

export async function fetchLittleEmperorsBooking(bookingId: number, fetchImpl?: typeof fetch) {
  const payload = await leJson(`/v2/hotels/bookings/${bookingId}`, { method: "GET" }, fetchImpl);
  const parsed = parseLeBooking(payload);
  if (!parsed) {
    throw new LittleEmperorsError("Little Emperors n’a pas renvoyé la réservation.", 502, "unexpected_shape");
  }
  return parsed;
}

export async function fetchLittleEmperorsHotel(hotelId: number, fetchImpl?: typeof fetch) {
  const payload = await leJson(`/v2/hotels/${hotelId}`, { method: "GET" }, fetchImpl);
  return hotelPublicFields(payload);
}

export async function cancelLittleEmperorsBooking(bookingId: number, fetchImpl?: typeof fetch) {
  await leJson(`/v2/hotels/bookings/${bookingId}`, { method: "DELETE" }, fetchImpl);
}

/** Crée la réservation. Le corps peut contenir une carte : il n’est pas journalisé. */
export async function createLittleEmperorsBooking(body: unknown, fetchImpl?: typeof fetch) {
  const payload = await leJson(
    "/v2/hotels/bookings",
    { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(25_000) },
    fetchImpl
  );
  const parsed = parseLeBooking(payload);
  if (!parsed) {
    throw new LittleEmperorsError("Little Emperors n’a pas renvoyé la réservation.", 502, "unexpected_shape");
  }
  return parsed;
}

/** Actualiser : agence et partenaire. Rattacher et annuler : agence seulement. */
export function littleEmperorsActionAllowed(role: string, action: string) {
  if (role === "ratehawk_cert") return false;
  if (action === "sync") return true;
  if (role === "partner" || role === "lecture" || role === "comptable") return false;
  return action === "attach" || action === "import" || action === "cancel" || action === "reattach";
}

export function parseLeWebhook(body: unknown): { event: string; booking: LeBooking | null } | null {
  if (!body || typeof body !== "object") return null;
  const event = text((body as { event?: unknown }).event);
  if (!event) return null;
  const data = (body as { data?: unknown }).data;
  return { event, booking: parseLeBooking(data) };
}
