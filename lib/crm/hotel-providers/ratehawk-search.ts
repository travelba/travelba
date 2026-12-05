import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import { loadRatehawkConfig, ratehawkSearchEnabled } from "@/lib/crm/ratehawk/config";
import { loadHotelFacts } from "@/lib/crm/ratehawk/content";
import { publicHotelName } from "@/lib/crm/ratehawk/display";
import { searchGeo, searchHids, callFailed, completeQuery } from "@/lib/crm/ratehawk/search";
import { rateFromShownRate } from "./rates";
import type { NormalizedRate } from "./types";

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
    const mapped = rateFromShownRate(rate, {
      hotelId: String(hotel.hid),
      name,
      city: input.city,
      stars: fact?.stars ?? hotel.star_rating,
      address: fact?.address || hotel.address,
      images: fact?.image ? [fact.image] : hotel.images.slice(0, 1),
      checkIn: input.checkIn,
      checkOut: input.checkOut,
    });
    if (!mapped) continue;
    const token = mapped.providerRateToken;
    rates.push({
      ...mapped,
      providerRateToken: {
        ...(token && typeof token === "object" ? token : {}),
        tarifs: hotel.rates.map((row) => ({ chambre: row.room_name, net: row.net_amount })),
      },
    });
  }
  return rates;
}
