import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import { loadRatehawkConfig, ratehawkSearchEnabled } from "@/lib/crm/ratehawk/config";
import { loadHotelFacts } from "@/lib/crm/ratehawk/content";
import { publicHotelName } from "@/lib/crm/ratehawk/display";
import { searchGeo, searchHids, callFailed, completeQuery } from "@/lib/crm/ratehawk/search";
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
  hotelName?: string | null;
  supabase?: SupabaseClient;
}): Promise<NormalizedRate[]> {
  if (!ratehawkSearchEnabled()) return [];
  if (!input.coords && !input.hotelName) return [];
  const config = loadRatehawkConfig();
  const guests = input.rooms.map((room) => ({
    adults: room.adults,
    children: room.children.map((child) => child.age),
  }));
  const body = {
    checkin: input.checkIn,
    checkout: input.checkOut,
    residency: "fr",
    guests,
    currency: config.currency || "EUR",
    timeout: config.searchTimeoutSeconds,
  };
  let call;
  let hotels;
  let knownName: string | null = null;
  let knownHid: number | null = null;
  if (input.hotelName) {
    const found = await completeQuery(input.hotelName, config);
    if (found.choice?.kind === "hotel") {
      knownName = found.choice.nom;
      knownHid = found.choice.hid;
      const shop = await searchHids(body, [found.choice.hid], config, 20);
      call = shop.call;
      hotels = shop.hotels;
    } else if (input.coords) {
      const shop = await searchGeo(body, input.coords.lat, input.coords.lng, 5_000, config);
      call = shop.call;
      hotels = shop.hotels;
    } else {
      return [];
    }
  } else {
    if (!input.coords) return [];
    const shop = await searchGeo(body, input.coords.lat, input.coords.lng, 5_000, config);
    call = shop.call;
    hotels = shop.hotels;
  }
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
    const name = publicHotelName(
      fact?.name,
      hotel.hid === knownHid ? knownName || hotel.name : hotel.name,
      hotel.hid
    );
    if (!rate || name === "Hôtel") continue;
    const net = rate.net_amount || rate.amount;
    const total = cents(net);
    if (total == null || total <= 0) continue;
    const retail = cents(rate.show_amount);
    const due = rate.excluded_taxes.reduce((sum, tax) => sum + (cents(tax.amount) || 0), 0);
    if (name.toLowerCase().includes("george")) {
      console.error(
        "[ratehawk] prix",
        name,
        JSON.stringify(
          hotel.rates.map((row) => ({
            chambre: row.room_name,
            net: row.net_amount,
            brut: row.prixBrut,
          }))
        )
      );
    }
    const charge = rate.commission_info?.charge;
    const commission = cents(typeof charge?.amount_commission === "number" ? charge.amount_commission.toFixed(2) : charge?.amount_commission);
    const gross = cents(typeof charge?.amount_gross === "number" ? charge.amount_gross.toFixed(2) : charge?.amount_gross);
    const commissionPct = commission != null && gross ? Math.round((commission / gross) * 10000) / 100 : null;
    rates.push({
      provider: "ratehawk",
      providerHotelId: String(hotel.hid),
        providerRateToken: {
          bookHash: rate.book_hash,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          prixBrut: rate.prixBrut,
          tarifs: hotel.rates.map((row) => ({ chambre: row.room_name, net: row.net_amount, brut: row.prixBrut })),
        },
      hotel: {
        name,
        city: input.city,
        stars: fact?.stars ?? hotel.star_rating,
        address: fact?.address || hotel.address,
        coords: null,
      },
      room: { label: rate.room_name, images: fact?.image ? [fact.image] : hotel.images.slice(0, 1) },
      currency: rate.net_currency_code || rate.currency_code || "EUR",
      price: {
        totalInclusiveCents: total,
        totalInclusive: net,
        retailCents: retail,
        retail: rate.show_amount || undefined,
        currency: rate.net_currency_code || rate.currency_code || "EUR",
        baseRateCents: null,
        taxesAndServiceFeesCents: null,
        dueAtPropertyCents: due || null,
        strikethroughCents: null,
        payNowCents: total,
        payLaterCents: due,
      },
      agency: {
        supplierCostCents: total,
        commissionPct,
        commissionCents: commission,
        markupCents: 0,
        discountCents: 0,
        earningCents: commission,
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
