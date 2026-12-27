import { addIsoDays, isValidIsoDate } from "./dates";
import { frenchLongDate } from "./concierge-when";
import { clientBenefits, mergeOffers, priceStayOffer, type HotelOffer, type HotelRoomOccupancy, type PricedStay } from "./hotel-search";
import { formatMoney } from "./money";
import { loadLittleEmperorsOffers } from "./little-emperors-search";

export type HotelStayOption = {
  id: string;
  hotelName: string;
  city: string;
  roomLabel: string | null;
  currency: string;
  total: number;
  perNight: number | null;
  nights: number;
  benefits: string[];
  cancellation: string;
  freeCancellation: boolean;
};

export type HotelStayQuery = {
  destination: string;
  city?: string;
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
};

export type HotelStayResult = {
  ok: boolean;
  hotels: HotelStayOption[];
  source: "little_emperors" | "inject" | "none";
};

export type HotelStaySearchFn = (query: HotelStayQuery) => Promise<HotelStayResult>;

function liveSearchBlocked(env: Record<string, string | undefined>) {
  if ((env.CONCIERGE_HOTEL_SEARCH || "").trim() === "off") return true;
  if (env.NODE_TEST_CONTEXT) return true;
  if (env.npm_lifecycle_event === "test") return true;
  return false;
}

export function nightsBetween(checkIn: string, checkOut: string) {
  if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut) || checkOut <= checkIn) return 0;
  let cursor = checkIn;
  let nights = 0;
  while (cursor < checkOut && nights < 60) {
    cursor = addIsoDays(cursor, 1);
    nights += 1;
  }
  return nights;
}

function optionId(stay: Pick<HotelStayOption, "hotelName" | "roomLabel" | "total">) {
  return `${stay.hotelName}|${stay.roomLabel || ""}|${stay.total}`;
}

export function hotelOptionsFromOffers(offers: HotelOffer[], checkIn: string, checkOut: string): HotelStayOption[] {
  const nights = nightsBetween(checkIn, checkOut);
  const state = new Map<string, PricedStay>();
  mergeOffers(state, offers);
  const roomsByHotel = new Map<string, HotelStayOption[]>();
  for (const offer of offers) {
    const priced = priceStayOffer(offer);
    if (!priced) continue;
    const total = priced.sellCents / 100;
    const row: HotelStayOption = {
      id: "",
      hotelName: priced.hotelName,
      city: priced.city,
      roomLabel: priced.roomLabel,
      currency: priced.currency,
      total,
      perNight: nights > 0 ? Math.round((total / nights) * 100) / 100 : null,
      nights,
      benefits: clientBenefits(priced.benefits, priced.roomLabel ? [priced.roomLabel] : []).slice(0, 8),
      cancellation: priced.cancellation || "",
      freeCancellation: Boolean(offer.freeCancellation),
    };
    row.id = optionId(row);
    const key = priced.hotelKey;
    const list = roomsByHotel.get(key) || [];
    if (!list.some((item) => item.id === row.id)) list.push(row);
    roomsByHotel.set(key, list);
  }
  const hotels: HotelStayOption[] = [];
  for (const stay of state.values()) {
    const rooms = (roomsByHotel.get(stay.hotelKey) || []).sort((a, b) => a.total - b.total);
    hotels.push(...rooms.slice(0, 2));
    if (hotels.length >= 4) break;
  }
  return hotels.slice(0, 4);
}

export async function searchConciergeHotels(
  query: HotelStayQuery,
  input: {
    env?: Record<string, string | undefined>;
    search?: HotelStaySearchFn;
  } = {}
): Promise<HotelStayResult> {
  if (input.search) return input.search(query);
  const env = input.env || process.env;
  if (liveSearchBlocked(env)) return { ok: false, hotels: [], source: "none" };
  if (!isValidIsoDate(query.checkIn) || !isValidIsoDate(query.checkOut) || query.checkOut <= query.checkIn) {
    return { ok: false, hotels: [], source: "none" };
  }
  try {
    const offers = await loadLittleEmperorsOffers({
      destination: query.destination,
      city: query.city || query.destination,
      checkIn: query.checkIn,
      checkOut: query.checkOut,
      rooms: query.rooms,
      timeoutMs: 12_000,
    });
    return { ok: true, hotels: hotelOptionsFromOffers(offers, query.checkIn, query.checkOut), source: "little_emperors" };
  } catch {
    return { ok: false, hotels: [], source: "none" };
  }
}

function money(amount: number, currency: string) {
  return formatMoney(amount, currency).replace(/\s/g, " ");
}

export function formatHotelOption(hotel: HotelStayOption, index: number) {
  const room = hotel.roomLabel ? ` · ${hotel.roomLabel}` : "";
  const night = hotel.perNight != null ? ` · ${money(hotel.perNight, hotel.currency)} / nuit` : "";
  const stay = hotel.nights > 1 ? ` · ${money(hotel.total, hotel.currency)} le séjour` : ` · ${money(hotel.total, hotel.currency)}`;
  const perks = hotel.benefits.length ? ` · ${hotel.benefits.slice(0, 4).join(", ")}` : "";
  const cancel = hotel.cancellation ? ` · ${hotel.cancellation}` : hotel.freeCancellation ? " · Annulation gratuite" : "";
  return `${index}. ${hotel.hotelName}${hotel.city ? `, ${hotel.city}` : ""}${room}${night}${stay}${perks}${cancel}`;
}

export function hotelOfferText(input: {
  destination: string;
  checkIn: string;
  checkOut: string;
  hotels: HotelStayOption[];
  lang: "fr" | "en";
}) {
  const list = input.hotels.map((hotel, index) => formatHotelOption(hotel, index + 1)).join("\n");
  if (input.lang === "en") {
    return `Travel BA privilege rates in ${input.destination}, ${frenchLongDate(input.checkIn)} to ${frenchLongDate(input.checkOut)}.\n${list}\nWhich option should I keep for the agency? Nothing is booked.`;
  }
  return `Tarifs privilèges Travel BA à ${input.destination}, du ${frenchLongDate(input.checkIn)} au ${frenchLongDate(input.checkOut)}.\n${list}\nQuelle option dois-je retenir pour l’agence ? Rien n’est réservé.`;
}

export function fallbackHotelText(input: { destination: string; checkIn?: string; checkOut?: string; lang: "fr" | "en" }) {
  const when =
    input.checkIn && input.checkOut
      ? input.lang === "en"
        ? `, ${frenchLongDate(input.checkIn)} to ${frenchLongDate(input.checkOut)}`
        : `, du ${frenchLongDate(input.checkIn)} au ${frenchLongDate(input.checkOut)}`
      : "";
  if (input.lang === "en") {
    return `I do not have availability for ${input.destination}${when}. Your Travel BA advisor can check other options. Nothing is booked.`;
  }
  return `Je n’ai pas de disponibilité pour ${input.destination}${when}. Votre conseiller Travel BA peut vérifier d’autres disponibilités. Rien n’est réservé.`;
}

export function chosenHotelText(input: { hotel: HotelStayOption; lang: "fr" | "en" }) {
  const line = formatHotelOption(input.hotel, 1).replace(/^\d+\.\s*/, "");
  if (input.lang === "en") {
    return `${line}\nThe Travel BA team will finalise your reservation. Nothing is booked yet.`;
  }
  return `${line}\nL’équipe Travel BA finalise votre réservation. Rien n’est encore réservé.`;
}
