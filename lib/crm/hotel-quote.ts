import { searchExpediaRates } from "@/lib/crm/expedia/search";
import { searchPlace } from "@/lib/crm/expedia/places";
import { profileForSearch } from "@/lib/crm/expedia/profiles";
import { loadExpediaConfig } from "@/lib/crm/expedia/config";
import { searchRatehawkRates } from "@/lib/crm/hotel-providers/ratehawk-search";
import { loadRatehawkConfig } from "@/lib/crm/ratehawk/config";
import { littleEmperorsJson, littleEmperorsOrigin, LittleEmperorsError } from "@/lib/crm/little-emperors";
import { littleEmperorsProposedPrice, offersFromLeAvailability, pickLeSearchTarget, type LeSearchHit } from "@/lib/crm/little-emperors-availability";
import { loadLittleEmperorsSuggestions } from "@/lib/crm/little-emperors-search";
import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import type { SupabaseClient } from "@supabase/supabase-js";

function money(amount: number | null | undefined) {
  if (amount == null || !Number.isFinite(amount)) return null;
  return (Math.round(amount * 100) / 100).toFixed(2);
}

function sameCents(raw: string | null, cents: number | null) {
  if (!raw || cents == null) return false;
  return Math.round(Number(raw) * 100) === cents;
}

/** Prix bruts des trois API pour un hôtel, et le montant que le CRM en garde. Aucune clé. */
export async function citeHotelRates(input: {
  destination: string;
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  customerIp: string | null;
  supabase?: SupabaseClient;
}) {
  const place = searchPlace(input.destination, input.destination);
  const profile = profileForSearch({ audience: "agent", mobile: false });
  let expediaHost: string | null = null;
  try {
    expediaHost = new URL(loadExpediaConfig().baseUrl).host;
  } catch {
    expediaHost = null;
  }
  const ratehawkConfig = (() => {
    try {
      return loadRatehawkConfig();
    } catch {
      return null;
    }
  })();

  const le = await citeLittleEmperors(input, place.hotelName || input.destination);
  const expediaRates = place.coords
    ? await searchExpediaRates({
        destination: input.destination,
        city: place.city,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        rooms: input.rooms,
        salesChannel: profile.salesChannel === "mobile_app" ? "mobile_web" : profile.salesChannel,
        profile,
        customerIp: input.customerIp,
        coords: place.coords,
        preferNames: place.hotelName ? [place.hotelName] : [],
        onlyPreferred: Boolean(place.hotelName),
      }).catch((err: unknown) => {
        le.notes.push(err instanceof Error ? err.message : "expedia");
        return [];
      })
    : [];
  const expedia = expediaRates
    .map((rate) => ({
      name: rate.hotel.name,
      propertyId: rate.providerHotelId,
      rawInclusive: rate.price.totalInclusive || null,
      currency: rate.price.currency,
      cents: rate.price.totalInclusiveCents,
      room: rate.room.label,
      refundable: rate.cancellation.refundable,
      matches: sameCents(rate.price.totalInclusive || null, rate.price.totalInclusiveCents),
    }))
    .sort((left, right) => left.cents - right.cents);

  const ratehawkRates = await searchRatehawkRates({
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    rooms: input.rooms,
    coords: place.coords,
    city: place.city,
    hotelName: place.hotelName,
    supabase: input.supabase,
  }).catch(() => []);
  const ratehawk = ratehawkRates
    .map((rate) => ({
      name: rate.hotel.name,
      hid: rate.providerHotelId,
      rawShowAmount: rate.price.totalInclusive || null,
      currency: rate.price.currency,
      cents: rate.price.totalInclusiveCents,
      room: rate.room.label,
      matches: sameCents(rate.price.totalInclusive || null, rate.price.totalInclusiveCents),
    }))
    .sort((left, right) => left.cents - right.cents);

  return {
    stay: { destination: input.destination, checkIn: input.checkIn, checkOut: input.checkOut, occupancy: "2" },
    place: { city: place.city, hotelName: place.hotelName },
    little_emperors: le,
    expedia: {
      endpoint: "GET /v3/properties/availability",
      host: expediaHost,
      profile: profile.id,
      params: {
        partner_point_of_sale: profile.partnerPointOfSale,
        payment_terms: profile.paymentTerms,
        sales_channel: profile.salesChannel,
        rate_option: profile.rateOption,
        sales_environment: profile.salesEnvironment,
        travel_purpose: profile.travelPurpose,
        filter: profile.filter,
        occupancy: "2",
        currency: "EUR",
        country_code: "FR",
        language: "fr-FR",
      },
      cheapest: expedia[0] || null,
      count: expedia.length,
    },
    ratehawk: {
      endpoint: place.hotelName ? "POST /api/b2b/v3/search/serp/hotels/" : "POST /api/b2b/v3/search/serp/geo/",
      host: ratehawkConfig ? new URL(ratehawkConfig.baseUrl).host : null,
      params: {
        checkin: input.checkIn,
        checkout: input.checkOut,
        residency: "fr",
        currency: ratehawkConfig?.currency || "EUR",
        guests: [{ adults: input.rooms[0]?.adults || 2, children: [] }],
        resolve: place.hotelName ? "multicomplete puis hid" : "geo",
      },
      cheapest: ratehawk[0] || null,
      count: ratehawk.length,
    },
  };
}

async function citeLittleEmperors(
  input: { destination: string; checkIn: string; checkOut: string; rooms: HotelRoomOccupancy[] },
  hotelName: string
) {
  let host: string | null = null;
  try {
    host = new URL(littleEmperorsOrigin()).host;
  } catch {
    host = null;
  }
  const notes: string[] = [];
  try {
    const hits = await loadLittleEmperorsSuggestions(hotelName);
    const parsed: LeSearchHit[] = (hits || [])
      .filter((hit) => typeof hit.id === "number")
      .map((hit) => ({
        id: hit.id as number,
        text: hit.label,
        type: hit.kind === "hotel" ? "hotel" : "location",
        location: hit.detail,
      }));
    const picked = pickLeSearchTarget(parsed, hotelName);
    if (!picked) return { endpoint: "POST /v2/hotels/availability", host, notes: ["pas de cible"], cheapest: null, count: 0 };
    const payload = await littleEmperorsJson("/v2/hotels/availability", {
      method: "POST",
      body: JSON.stringify({
        start_date: input.checkIn,
        end_date: input.checkOut,
        currency: "EUR",
        ...(picked.kind === "hotel" ? { hotel_id: picked.id } : { location_id: picked.id }),
        rooms: input.rooms.map((room) => ({ adults: room.adults, children: room.children.map((child) => child.age) })),
      }),
    });
    const offers = offersFromLeAvailability(payload, "Paris");
    const priced = offers
      .map((offer) => ({
        name: offer.hotelName,
        room: offer.roomLabel,
        rawAmount: money(offer.proposed),
        currency: offer.currency || "EUR",
        cents: offer.proposed != null ? Math.round(offer.proposed * 100) : null,
        field: "total_to_book_in_requested_currency, sinon total_to_book, rate_in_requested_currency, rate",
        refundable: Boolean(offer.freeCancellation),
      }))
      .filter((row) => row.cents != null)
      .sort((left, right) => (left.cents || 0) - (right.cents || 0));
    const rates = ratePrices(payload);
    return {
      endpoint: "POST /v2/hotels/availability",
      host,
      params: {
        start_date: input.checkIn,
        end_date: input.checkOut,
        currency: "EUR",
        hotel_id: picked.kind === "hotel" ? picked.id : null,
        location_id: picked.kind === "location" ? picked.id : null,
        rooms: [{ adults: input.rooms[0]?.adults || 2, children: [] }],
      },
      rates,
      cheapest: priced[0] || null,
      count: priced.length,
      notes,
    };
  } catch (err) {
    const status = err instanceof LittleEmperorsError ? err.status : 0;
    const code = err instanceof LittleEmperorsError ? err.code : "error";
    return { endpoint: "POST /v2/hotels/availability", host, notes: [`${code} ${status}`], cheapest: null, count: 0 };
  }
}

function ratePrices(payload: unknown) {
  const rows: Record<string, unknown>[] = [];
  const root = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const hotels = [root.data, root.hotels, root.results, payload].find(Array.isArray) as unknown[] | undefined;
  for (const hotelRow of hotels || []) {
    const hotel = hotelRow && typeof hotelRow === "object" ? (hotelRow as Record<string, unknown>) : null;
    if (!hotel) continue;
    const rooms = Array.isArray(hotel.room_types) ? hotel.room_types : Array.isArray(hotel.rooms) ? hotel.rooms : [hotel];
    for (const roomRow of rooms) {
      const room = roomRow && typeof roomRow === "object" ? (roomRow as Record<string, unknown>) : null;
      if (!room) continue;
      const rates = Array.isArray(room.rates) ? room.rates : [room];
      for (const rateRow of rates) {
        const rate = rateRow && typeof rateRow === "object" ? (rateRow as Record<string, unknown>) : null;
        if (!rate) continue;
        const chosen = littleEmperorsProposedPrice(rate);
        if (!chosen && rate.total_to_book == null && rate.rate == null) continue;
        rows.push({
          room: typeof room.name === "string" ? room.name : null,
          total_to_book_in_requested_currency: rate.total_to_book_in_requested_currency ?? null,
          total_to_book: rate.total_to_book ?? null,
          rate_in_requested_currency: rate.rate_in_requested_currency ?? null,
          rate: rate.rate ?? null,
          requested_currency_code: rate.requested_currency_code ?? null,
          currency_code: rate.currency_code ?? null,
          chosen: chosen ? money(chosen.amount) : null,
          chosenCurrency: chosen?.currency || null,
        });
        if (rows.length >= 12) return rows;
      }
    }
  }
  return rows;
}
