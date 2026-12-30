import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "@/lib/crm/audit-events";
import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import { redactCardText } from "@/lib/crm/le-self-book";
import { refreshLeOfferQuote, submitLeBooking } from "@/lib/crm/le-direct-book";
import { littleEmperorsApiKey, littleEmperorsOrigin } from "@/lib/crm/little-emperors";
import type { NormalizedRate } from "@/lib/crm/hotel-providers/types";

/** Jeton de recherche et de disponibilité. Un quart d’heure. */
export const LE_AGENCY_QUOTE_TTL_MS = 15 * 60 * 1000;

export const LE_AGENCY_BOOKING_CLOSED = "La réservation Little Emperors est coupée.";

const EUR_ONLY = "Ce tarif n’est pas en euros.";
const UNBOOKABLE = "Ce tarif ne peut pas être réservé.";
const CARD_REFUSED = "Ce tarif demande une carte. Aucune carte n’est transmise.";
const NOT_CONFIGURED = "Little Emperors n’est pas configuré.";
const EXPIRED = "Ce tarif a expiré. Relancez la recherche.";
const CHECK_FIRST = "Vérifiez d’abord la disponibilité.";
const UNAVAILABLE = "Ce tarif n’est plus disponible.";
const PRICE_MOVED = "Le prix net a changé. Confirmez-le pour réserver.";
const DOSSIER_MISSING = "Dossier introuvable.";

const CARD_KEY = /^(carte|card|credit_card|cvc|cvv|csc|pan|numero|number|cryptogramme)$/i;
const BOOKING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LeAgencyQuoteKind = "recherche" | "disponibilite";

export type LeAgencyQuote = {
  kind: LeAgencyQuoteKind;
  hotelId: number;
  sessionId: string;
  rateIndex: string;
  rateKey: string;
  roomName: string;
  hotelName: string;
  city: string;
  netCents: number;
  currency: "EUR";
  checkIn: string;
  checkOut: string;
  rooms: { adults: number; children: number[] }[];
  cancellation: string;
  board: string;
  requiresCvc: boolean;
  priceIncreased: boolean;
  exp: number;
  origin: string;
};

export type LeAgencyReservation = { jeton: string | null; reservable: boolean; motif: string | null };

/** Coupé tant que LE_AGENCY_BOOKING_ENABLED n’est pas 1, true ou on. */
export function leAgencyBookingEnabled(env: Record<string, string | undefined> = process.env) {
  const flag = (env.LE_AGENCY_BOOKING_ENABLED || "").trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "on";
}

/**
 * Sans session : 401. Interrupteur fermé : 404.
 * La route appelle `requireStaff` avant cette décision.
 */
export function leAgencyRequestDecision(input: { session: boolean; enabled: boolean }) {
  if (!input.session) return { status: 401 as const, error: "Non authentifié" };
  if (!input.enabled) return { status: 404 as const, error: "Introuvable" };
  return null;
}

/** Retire toute carte, à toute profondeur. Rien n’est journalisé. */
export function withoutCard(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => withoutCard(entry));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (CARD_KEY.test(key)) continue;
    out[key] = withoutCard(entry);
  }
  return out;
}

/** Prix de vente saisi. Vide, nul ou à plus de deux décimales : refus. */
export function parseAgencySellPrice(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const cents = Math.round(value * 100);
    if (cents <= 0 || Math.abs(value * 100 - cents) > 0.001) return null;
    return cents / 100;
  }
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const amount = Number(text);
  if (!(amount > 0)) return null;
  return amount;
}

function signingMaterial() {
  const key = littleEmperorsApiKey();
  if (!key) return null;
  try {
    return { key, origin: littleEmperorsOrigin() };
  } catch {
    return null;
  }
}

function signQuote(quote: LeAgencyQuote, secret: string) {
  const body = JSON.stringify(quote);
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `${Buffer.from(body).toString("base64url")}.${mac}`;
}

export function readLeAgencyQuote(token: string, now = Date.now()): LeAgencyQuote | null {
  const material = signingMaterial();
  if (!material) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac || token.split(".").length !== 2) return null;
  let json: string;
  try {
    json = Buffer.from(body, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const expected = createHmac("sha256", material.key).update(json).digest("base64url");
  const left = Buffer.from(mac);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const parsed = JSON.parse(json) as Partial<LeAgencyQuote>;
    if (parsed.origin !== material.origin) return null;
    if (parsed.kind !== "recherche" && parsed.kind !== "disponibilite") return null;
    if (!Number.isFinite(parsed.exp) || (parsed.exp as number) <= now) return null;
    if (parsed.currency !== "EUR") return null;
    const hotelId = Number(parsed.hotelId);
    if (!Number.isInteger(hotelId) || hotelId < 1) return null;
    if (!parsed.sessionId || !parsed.rateIndex || !parsed.checkIn || !parsed.checkOut) return null;
    if (!Array.isArray(parsed.rooms) || !parsed.rooms.length) return null;
    return {
      kind: parsed.kind,
      hotelId,
      sessionId: String(parsed.sessionId),
      rateIndex: String(parsed.rateIndex),
      rateKey: String(parsed.rateKey || parsed.rateIndex),
      roomName: String(parsed.roomName || "Chambre"),
      hotelName: String(parsed.hotelName || "Hôtel"),
      city: String(parsed.city || ""),
      netCents: Number(parsed.netCents),
      currency: "EUR",
      checkIn: String(parsed.checkIn),
      checkOut: String(parsed.checkOut),
      rooms: parsed.rooms.map((room) => ({
        adults: Number(room.adults),
        children: Array.isArray(room.children) ? room.children.map((age) => Number(age)).filter((age) => Number.isInteger(age)) : [],
      })),
      cancellation: String(parsed.cancellation || ""),
      board: String(parsed.board || ""),
      requiresCvc: parsed.requiresCvc === true,
      priceIncreased: parsed.priceIncreased === true,
      exp: parsed.exp as number,
      origin: material.origin,
    };
  } catch {
    return null;
  }
}

function rateHandle(rate: NormalizedRate) {
  const token = rate.providerRateToken;
  if (!token || typeof token !== "object") return null;
  const row = token as { sessionId?: unknown; rateIndex?: unknown; rateKey?: unknown; hotelId?: unknown };
  const sessionId = typeof row.sessionId === "string" ? row.sessionId.trim() : "";
  const rateIndex = typeof row.rateIndex === "string" ? row.rateIndex.trim() : "";
  const rateKey = typeof row.rateKey === "string" ? row.rateKey.trim() : "";
  const hotelId = Number(row.hotelId ?? rate.providerHotelId);
  if (!sessionId || !rateIndex || !Number.isInteger(hotelId) || hotelId < 1) return null;
  return { sessionId, rateIndex, rateKey: rateKey || rateIndex, hotelId };
}

function stayRooms(rooms: HotelRoomOccupancy[]) {
  if (!rooms.length) return null;
  const out: LeAgencyQuote["rooms"] = [];
  for (const room of rooms) {
    if (!Number.isInteger(room.adults) || room.adults < 1 || room.adults > 6) return null;
    const children = (room.children || []).map((child) => child.age);
    if (children.some((age) => !Number.isInteger(age) || age < 0 || age > 17)) return null;
    out.push({ adults: room.adults, children });
  }
  return out;
}

function euros(cents: number) {
  return (cents / 100).toFixed(2);
}

/** Jeton signé sur un tarif Little Emperors, ou le motif qui éteint le bouton. */
export function leAgencySearchReservation(
  rate: NormalizedRate,
  stay: { checkIn: string; checkOut: string; rooms: HotelRoomOccupancy[] },
  env: Record<string, string | undefined> = process.env,
  now = Date.now()
): LeAgencyReservation {
  if (rate.provider !== "little_emperors") return { jeton: null, reservable: false, motif: null };
  if (!leAgencyBookingEnabled(env)) return { jeton: null, reservable: false, motif: LE_AGENCY_BOOKING_CLOSED };
  if ((rate.currency || "EUR").trim().toUpperCase() !== "EUR") return { jeton: null, reservable: false, motif: EUR_ONLY };
  if (rate.payment?.needsCard === true) return { jeton: null, reservable: false, motif: CARD_REFUSED };
  const handle = rateHandle(rate);
  const rooms = stayRooms(stay.rooms);
  if (!handle || !rooms) return { jeton: null, reservable: false, motif: UNBOOKABLE };
  const material = signingMaterial();
  if (!material) return { jeton: null, reservable: false, motif: NOT_CONFIGURED };
  const quote: LeAgencyQuote = {
    kind: "recherche",
    hotelId: handle.hotelId,
    sessionId: handle.sessionId,
    rateIndex: handle.rateIndex,
    rateKey: handle.rateKey,
    roomName: rate.roomName || "Chambre",
    hotelName: rate.hotel.name || "Hôtel",
    city: rate.hotel.city || "",
    netCents: rate.netCents,
    currency: "EUR",
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    rooms,
    cancellation: rate.cancellation.text || "",
    board: rate.board.label || "",
    requiresCvc: false,
    priceIncreased: false,
    exp: now + LE_AGENCY_QUOTE_TTL_MS,
    origin: material.origin,
  };
  return { jeton: signQuote(quote, material.key), reservable: true, motif: null };
}

function fail(status: number, error: string) {
  return { ok: false as const, status, body: { error: redactCardText(error) } };
}

function occupancy(quote: LeAgencyQuote): HotelRoomOccupancy[] {
  return quote.rooms.map((room) => ({
    adults: room.adults,
    children: room.children.map((age) => ({ age })),
  }));
}

/** Relit la disponibilité et signe le tarif encore ouvert. Aucune carte. */
export async function verifyLeAgencyRate(token: string, fetchImpl?: typeof fetch, now = Date.now()) {
  if (!leAgencyBookingEnabled()) return fail(404, "Introuvable");
  const search = readLeAgencyQuote(token, now);
  if (!search || search.kind !== "recherche") return fail(409, EXPIRED);
  if (search.requiresCvc) return fail(409, CARD_REFUSED);
  const fresh = await refreshLeOfferQuote({
    hotelId: search.hotelId,
    checkIn: search.checkIn,
    checkOut: search.checkOut,
    rooms: occupancy(search),
    rateKey: search.rateKey,
    rateIndex: search.rateIndex,
    roomKey: "",
    fetchImpl,
  }).catch(() => null);
  if (!fresh || fresh.currency !== "EUR" || !fresh.sessionId || !fresh.rateIndex) return fail(409, UNAVAILABLE);
  if (fresh.requiresCvc === true) return fail(409, CARD_REFUSED);
  const material = signingMaterial();
  if (!material) return fail(409, NOT_CONFIGURED);
  const increased = fresh.sellCents !== search.netCents;
  const quote: LeAgencyQuote = {
    ...search,
    kind: "disponibilite",
    sessionId: fresh.sessionId,
    rateIndex: fresh.rateIndex,
    rateKey: fresh.rateIndex,
    netCents: fresh.sellCents,
    cancellation: fresh.cancellation || search.cancellation,
    requiresCvc: false,
    priceIncreased: increased,
    exp: now + LE_AGENCY_QUOTE_TTL_MS,
    origin: material.origin,
  };
  return {
    ok: true as const,
    status: 200,
    body: {
      jeton: signQuote(quote, material.key),
      hotel: quote.hotelName,
      chambre: quote.roomName,
      prix_net: euros(quote.netCents),
      devise: "EUR",
      prix_change: increased,
      annulation: quote.cancellation,
    },
  };
}

function text(value: unknown) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function guestName(prenom: unknown, nom: unknown) {
  const first = text(prenom);
  const last = text(nom);
  if (first.length < 1 || last.length < 2 || first.length + last.length > 80) return null;
  if (/\d/.test(`${first} ${last}`)) return null;
  return `${first} ${last}`;
}

function agencyEmail(value: string) {
  const email = value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return null;
  return email;
}

/** Réserve chez Little Emperors et pose la carte sur le dossier. Le prix de vente est celui saisi. */
export async function bookLeAgencyStay(
  input: {
    raw: unknown;
    guestEmail: string;
    actorId: string | null;
    supabase: SupabaseClient;
    fetchImpl?: typeof fetch;
  },
  now = Date.now()
) {
  if (!leAgencyBookingEnabled()) return fail(404, "Introuvable");
  const body = withoutCard(input.raw);
  if (!body || typeof body !== "object") return fail(400, "Indiquez le tarif, le dossier et le prix de vente.");
  const row = body as Record<string, unknown>;
  const quote = readLeAgencyQuote(text(row.jeton), now);
  if (!quote || quote.kind !== "disponibilite") return fail(409, quote ? CHECK_FIRST : EXPIRED);
  if (quote.requiresCvc) return fail(409, CARD_REFUSED);
  if (quote.priceIncreased && row.prixAccepte !== true) return fail(409, PRICE_MOVED);
  const guest = guestName(row.prenom, row.nom);
  const sell = parseAgencySellPrice(row.prix);
  const dossier = text(row.dossier);
  const email = agencyEmail(input.guestEmail);
  if (!guest || sell == null || dossier.length < 2) return fail(400, "Indiquez le voyageur, le dossier et le prix de vente.");
  if (!email) return fail(400, "Le compte agence n’a pas d’e-mail.");

  const found = await input.supabase
    .from("crm_bookings")
    .select("id")
    .eq(BOOKING_ID.test(dossier) ? "id" : "reference", dossier)
    .maybeSingle();
  const bookingId = (found.data as { id?: string } | null)?.id;
  if (!bookingId) return fail(404, DOSSIER_MISSING);

  const posted = await submitLeBooking({
    quote: {
      sellCents: quote.netCents,
      currency: "EUR",
      sessionId: quote.sessionId,
      rateIndex: quote.rateIndex,
      deadline: null,
      requiresCvc: false,
      paymentDescription: null,
      cancellation: quote.cancellation,
      free: false,
    },
    checkIn: quote.checkIn,
    checkOut: quote.checkOut,
    hotelId: quote.hotelId,
    guestName: guest,
    guestEmail: email,
    arrival: null,
    rooms: occupancy(quote).map((room) => ({
      guestName: guest,
      adults: room.adults,
      children: room.children,
    })),
    card: null,
    fetchImpl: input.fetchImpl,
  });
  if (!posted.ok) return fail(409, posted.message || "La réservation n’a pas abouti.");

  const booking = posted.booking;
  const confirmation = booking.confirmation_number || String(booking.id);
  const details = {
    source_family: "little_emperors",
    source: "little_emperors",
    client_hidden: true,
    le_hotel_id: quote.hotelId,
    le_booking_id: booking.id,
    hotel_name: booking.hotel_name || quote.hotelName,
    city: booking.city || quote.city || null,
    room: quote.roomName,
    board: quote.board || null,
    cancellation_policy: quote.cancellation || null,
    currency: "EUR",
    net_amount: euros(quote.netCents),
    prix_vente: sell,
    rooms: [{ type: quote.roomName, guests: guest, ...(quote.board ? { board: quote.board } : {}) }],
  };
  const { insertItemRow } = await import("@/lib/crm/booking-item-write");
  const inserted = await insertItemRow(input.supabase, {
    booking_id: bookingId,
    kind: "hotel",
    title: details.hotel_name,
    supplier: "Little Emperors",
    confirmation_ref: confirmation,
    start_at: quote.checkIn,
    end_at: quote.checkOut,
    amount: sell,
    supplier_paid: true,
    visible_to_client: false,
    include_in_ledger: false,
    details,
  });
  const itemId = (inserted.data as { id?: string } | null)?.id || null;
  const avertissement = inserted.error || !itemId ? "La réservation est créée. La carte du dossier n’a pas été écrite." : null;

  await input.supabase.from("crm_le_bookings").upsert(
    {
      le_booking_id: booking.id,
      confirmation_number: booking.confirmation_number,
      state: booking.state,
      hotel_id: booking.hotel_id ?? quote.hotelId,
      hotel_name: details.hotel_name,
      address: booking.address,
      city: details.city,
      check_in: booking.check_in || quote.checkIn,
      check_out: booking.check_out || quote.checkOut,
      currency: booking.currency || "EUR",
      total_cost: booking.total_cost,
      is_cancellable: booking.is_cancellable,
      cancellation_deadline: booking.cancellation_deadline,
      guest_names: booking.guest_names?.length ? booking.guest_names : [guest],
      cancellation_policies: booking.cancellation_policies || [],
      room_types: booking.room_types?.length ? booking.room_types : [quote.roomName],
      raw: {
        id: booking.id,
        confirmation_number: booking.confirmation_number,
        hotel_id: booking.hotel_id,
        hotel_name: details.hotel_name,
        state: booking.state,
        total_cost: booking.total_cost,
        currency: booking.currency,
      },
      crm_booking_id: bookingId,
      status: "linked",
      last_event: "agency_search",
      last_error: avertissement,
    },
    { onConflict: "le_booking_id" }
  );

  await input.supabase.from("crm_audit_events").insert(
    toAuditRow({
      actorKind: "human",
      actorId: input.actorId,
      action: "little_emperors_reserver",
      bookingId,
      summary: `Réservation Little Emperors : ${details.hotel_name}. ${confirmation}. Prix de vente saisi.`,
      detail: {
        confirmation,
        le_booking_id: booking.id,
        hotel_id: quote.hotelId,
        net_amount: euros(quote.netCents),
        prix_vente: sell,
        devise: "EUR",
      },
    })
  );

  return {
    ok: true as const,
    status: 200,
    body: {
      ok: true,
      confirmation,
      le_booking_id: booking.id,
      dossier_id: bookingId,
      bookingId,
      item_id: itemId,
      prix_vente: sell,
      net: euros(quote.netCents),
      ...(avertissement ? { avertissement } : {}),
    },
  };
}
