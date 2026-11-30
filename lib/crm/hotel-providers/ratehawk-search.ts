import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import { loadRatehawkConfig, ratehawkSearchEnabled } from "@/lib/crm/ratehawk/config";
import { loadHotelFacts } from "@/lib/crm/ratehawk/content";
import { publicHotelName } from "@/lib/crm/ratehawk/display";
import { searchGeo, callFailed } from "@/lib/crm/ratehawk/search";
import type { NormalizedRate } from "./types";

function cents(amount: string | null | undefined) {
  if (!amount) return null;
  const value = Number(amount);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

/** Branche RateHawk sur la même barre. Aucun appel si le drapeau ou les clés manquent. */
export async function searchRatehawkRates(input: {
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  coords: { lat: number; lng: number } | null;
  city: string;
  supabase?: SupabaseClient;
}): Promise<NormalizedRate[]> {
  if (!input.coords || !ratehawkSearchEnabled()) return [];
  const config = loadRatehawkConfig();
  const guests = input.rooms.map((room) => ({
    adults: room.adults,
    children: room.children.map((child) => child.age),
  }));
  const { call, hotels } = await searchGeo(
    {
      checkin: input.checkIn,
      checkout: input.checkOut,
      residency: "fr",
      guests,
      currency: config.currency || "EUR",
      timeout: config.searchTimeoutSeconds,
    },
    input.coords.lat,
    input.coords.lng,
    5_000,
    config
  );
  if (callFailed(call)) {
    console.error("[ratehawk] recherche", config.environment, new URL(config.baseUrl).hostname, call.httpStatus, call.error);
    throw new Error(call.error || `http_${call.httpStatus}`);
  }
  const facts = await loadHotelFacts(
    hotels.map((hotel) => hotel.hid),
    input.supabase,
    config
  ).catch(() => new Map());
  const rates: NormalizedRate[] = [];
  for (const hotel of hotels.slice(0, 30)) {
    const rate = hotel.rates[0];
    const fact = facts.get(hotel.hid);
    const name = publicHotelName(fact?.name, hotel.name, hotel.hid);
    if (!rate || name === "Hôtel") continue;
    const total = cents(rate.show_amount || rate.amount);
    if (total == null || total <= 0) continue;
    const due = rate.excluded_taxes.reduce((sum, tax) => sum + (cents(tax.amount) || 0), 0);
    rates.push({
      provider: "ratehawk",
      providerHotelId: String(hotel.hid),
      providerRateToken: { bookHash: rate.book_hash, checkIn: input.checkIn, checkOut: input.checkOut },
      hotel: {
        name,
        city: input.city,
        stars: fact?.stars ?? hotel.star_rating,
        address: fact?.address || hotel.address,
        coords: null,
      },
      room: { label: rate.room_name, images: fact?.image ? [fact.image] : hotel.images.slice(0, 1) },
      currency: rate.show_currency_code || rate.currency_code || "EUR",
      price: {
        totalInclusiveCents: total,
        totalInclusive: rate.show_amount || rate.amount,
        currency: rate.show_currency_code || "EUR",
        baseRateCents: null,
        taxesAndServiceFeesCents: null,
        dueAtPropertyCents: due || null,
        strikethroughCents: null,
        payNowCents: total,
        payLaterCents: due,
      },
      agency: {
        supplierCostCents: cents(rate.amount),
        commissionPct: null,
        commissionCents: null,
        markupCents: 0,
        discountCents: 0,
        earningCents: null,
        earningKind: "commission",
      },
      cancellation: {
        refundable: Boolean(rate.free_cancellation_before),
        freeUntil: rate.free_cancellation_before,
        penalties: [],
        text: rate.free_cancellation_before ? `Annulation gratuite jusqu’au ${rate.free_cancellation_before}.` : "Non remboursable.",
      },
      payment: { collect: "supplier", merchantOfRecord: "unknown", needsCard: true },
      perks: [],
      legalLines: [],
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    });
  }
  return rates;
}
