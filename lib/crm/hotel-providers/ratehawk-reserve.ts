import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { RATEHAWK_BOOKING_CLOSED, ratehawkBookingEnabled, requireBookingConfig } from "@/lib/crm/ratehawk/config";
import { prebookRate, startBooking } from "@/lib/crm/ratehawk/book";
import { moneyNumber } from "@/lib/crm/ratehawk/pricing";
import { RATEHAWK_EUR_ONLY, quoteHashPrefix, readQuote, signQuote } from "@/lib/crm/ratehawk/quote";
import type { AgencyCard } from "@/lib/crm/ratehawk/three-ds";
import { hotelPage } from "@/lib/crm/ratehawk/search";
import type { NormalizedRate } from "./types";

export function ratehawkBookHash(rate: NormalizedRate) {
  const token = rate.providerRateToken;
  if (!token || typeof token !== "object") return null;
  const hash = (token as { bookHash?: unknown }).bookHash;
  return typeof hash === "string" ? hash.trim() : null;
}

/** Bouton Réserver. Éteint si le drapeau est fermé. Un tarif hors euros reste visible, mais inactif. */
export function ratehawkReservationState(rate: NormalizedRate, bookingOn: boolean) {
  if (rate.provider !== "ratehawk" || !bookingOn) return { reservable: false, motif: null as string | null };
  if ((rate.currency || "EUR").trim().toUpperCase() !== "EUR") return { reservable: false, motif: RATEHAWK_EUR_ONLY };
  const hid = Number(rate.providerHotelId);
  if (!Number.isInteger(hid) || hid < 1) return { reservable: false, motif: "Ce tarif ne peut pas être pré-réservé." };
  return { reservable: true, motif: null };
}

export function signRatehawkSearch(
  rate: NormalizedRate,
  config: Parameters<typeof signQuote>[1],
  stay: { checkIn: string; checkOut: string; rooms: { adults: number; children: { age: number }[] }[] }
) {
  const state = ratehawkReservationState(rate, true);
  if (!state.reservable) return null;
  const hid = Number(rate.providerHotelId);
  const given = ratehawkBookHash(rate);
  const hash = given && quoteHashPrefix(given) === "h" ? given : `h-hid-${hid}`;
  const euros = (rate.netCents / 100).toFixed(2);
  const token = rate.providerRateToken as { checkIn?: string; checkOut?: string } | null;
  return signQuote(
    {
      book_hash: hash,
      hid: Number(rate.providerHotelId),
      amount: euros,
      currency_code: "EUR",
      show_amount: euros,
      show_currency_code: "EUR",
      payment_type: "deposit",
      price_increased: false,
      kind: "recherche",
      commission_cents: rate.commission?.amountCents ?? null,
      commission_percent: rate.commission?.percent ?? null,
      room_name: rate.roomName,
      hotel_name: rate.hotel.name,
      checkin: token?.checkIn || stay.checkIn,
      checkout: token?.checkOut || stay.checkOut,
      residency: "fr",
      guests: stay.rooms.map((room) => ({ adults: room.adults, children: room.children.map((child) => child.age) })),
    },
    config
  );
}

async function hashFromHotelPage(
  search: NonNullable<ReturnType<typeof readQuote>>,
  config: ReturnType<typeof requireBookingConfig>
) {
  if (!search.checkin || !search.checkout || !search.guests?.length) return null;
  const page = await hotelPage(
    {
      checkin: search.checkin,
      checkout: search.checkout,
      residency: (search.residency || "fr").toLowerCase(),
      guests: search.guests,
      currency: "EUR",
      timeout: config.searchTimeoutSeconds,
    },
    search.hid,
    config
  );
  const rates = (page.hotel?.rates || []).filter(
    (rate) => quoteHashPrefix(rate.book_hash) === "h" && (rate.show_currency_code || rate.currency_code || "").toUpperCase() === "EUR"
  );
  const wanted = (search.room_name || "").trim().toLowerCase();
  const named = rates.find((rate) => rate.room_name.trim().toLowerCase() === wanted);
  return (named || rates[0])?.book_hash || null;
}

export async function prepareRatehawkReservation(token: string) {
  if (!ratehawkBookingEnabled()) return { ok: false as const, error: RATEHAWK_BOOKING_CLOSED };
  const config = requireBookingConfig();
  const search = readQuote(token, config);
  if (!search || search.kind !== "recherche") return { ok: false as const, error: "Ce tarif a expiré. Relancez la recherche." };
  const hash = search.book_hash.startsWith("h-hid-") ? await hashFromHotelPage(search, config) : search.book_hash;
  if (!hash) return { ok: false as const, error: "Tarif indisponible." };
  const result = await prebookRate(
    hash,
    search.hid,
    moneyNumber(search.show_amount) ?? 0,
    config,
    moneyNumber(search.amount),
    {
      commission_cents: search.commission_cents,
      commission_percent: search.commission_percent,
      room_name: search.room_name,
      hotel_name: search.hotel_name,
      checkin: search.checkin,
      checkout: search.checkout,
      residency: search.residency,
      guests: search.guests,
    }
  );
  if (!result.ok) return { ok: false as const, error: result.error || "Tarif indisponible." };
  return {
    ok: true as const,
    jeton: result.quote,
    hid: search.hid,
    roomName: search.room_name || null,
    price: result.price,
  };
}

export async function bookRatehawkReservation(input: {
  jeton: string;
  dossier: string;
  prenom: string;
  nom: string;
  telephone: string;
  prixAccepte: boolean;
  partnerOrderId?: string | null;
  userIp: string;
  paiement?: "deposit" | "now";
  carte?: AgencyCard | null;
}, supabase?: SupabaseClient) {
  if (!ratehawkBookingEnabled()) return { ok: false as const, status: "failed" as const, error: RATEHAWK_BOOKING_CLOSED };
  const config = requireBookingConfig();
  const quote = readQuote(input.jeton, config);
  if (!quote || quote.kind !== "prereservation") {
    return { ok: false as const, status: "failed" as const, error: "Le tarif pré-réservé a expiré. Relancez la recherche." };
  }
  if (!quote.checkin || !quote.checkout || !quote.guests?.length) {
    return { ok: false as const, status: "failed" as const, error: "Ce tarif a expiré. Relancez la recherche." };
  }
  return startBooking({
    quoteToken: input.jeton,
    hid: quote.hid,
    hotelName: quote.hotel_name || quote.room_name || "Hôtel",
    checkin: quote.checkin,
    checkout: quote.checkout,
    residency: quote.residency || "fr",
    searched: quote.guests,
    rooms: quote.guests.map(() => ({ guests: [{ first_name: input.prenom, last_name: input.nom }] })),
    priceAccepted: input.prixAccepte || !quote.price_increased,
    acceptFormPrice: Boolean(input.partnerOrderId),
    scenario: null,
    dossier: input.dossier,
    userIp: input.userIp,
    phone: input.telephone,
    partnerOrderId: input.partnerOrderId,
    paiement: input.paiement === "now" ? "now" : "deposit",
    carte: input.paiement === "now" ? input.carte : null,
  }, supabase);
}
