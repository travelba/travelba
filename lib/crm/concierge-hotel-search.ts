import { addIsoDays, isValidIsoDate } from "./dates";
import { frenchLongDate } from "./concierge-when";
import { clientBenefits, mergeOffers, priceStayOffer, type HotelOffer, type HotelRoomOccupancy, type PricedStay } from "./hotel-search";
import { formatMoney } from "./money";
import { loadLittleEmperorsOffers } from "./little-emperors-search";
import { uniquePhotoUrls } from "./concierge-whatsapp-format";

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
  description?: string;
  roomArea?: string;
  roomBed?: string;
  roomOutlook?: string;
  photos?: string[];
  hotelPhotos?: string[];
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

function shortRoomDescription(input: {
  description?: string;
  roomArea?: string;
  roomBed?: string;
  roomOutlook?: string;
}) {
  const facts = [input.roomArea, input.roomBed, input.roomOutlook].filter(Boolean).join(", ");
  const prose = (input.description || "").replace(/\s+/g, " ").trim();
  if (facts && prose && !prose.toLowerCase().includes(facts.toLowerCase())) {
    return `${facts}. ${prose}`.slice(0, 220);
  }
  return (facts || prose).slice(0, 220);
}

export function hotelPhotosFromOptions(hotels: HotelStayOption[], cap = 4) {
  const urls: Array<string | null | undefined> = [];
  for (const hotel of hotels) {
    urls.push(...(hotel.photos || []), ...(hotel.hotelPhotos || []));
  }
  return uniquePhotoUrls(urls, cap);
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
    const roomPhotos = uniquePhotoUrls(priced.images || [], 8);
    const hotelPhotos = uniquePhotoUrls([priced.photoUrl, ...(offer.images || [])], 8);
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
      description: shortRoomDescription({
        description: priced.roomArea || priced.roomBed || priced.roomOutlook ? "" : priced.description,
        roomArea: priced.roomArea,
        roomBed: priced.roomBed,
        roomOutlook: priced.roomOutlook,
      }),
      roomArea: priced.roomArea || "",
      roomBed: priced.roomBed || "",
      roomOutlook: priced.roomOutlook || "",
      photos: roomPhotos.length ? roomPhotos : hotelPhotos,
      hotelPhotos,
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
    hotels.push(...rooms.slice(0, 4));
    if (hotels.length >= 6) break;
  }
  return hotels.slice(0, 6);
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

export function occupancyLabel(rooms: number, adults: number, lang: "fr" | "en") {
  if (lang === "en") {
    return `${rooms} room${rooms > 1 ? "s" : ""}, ${adults} adult${adults > 1 ? "s" : ""}`;
  }
  return `${rooms} chambre${rooms > 1 ? "s" : ""}, ${adults} adulte${adults > 1 ? "s" : ""}`;
}

export function formatHotelOption(hotel: HotelStayOption, index: number) {
  const title = hotel.roomLabel || hotel.hotelName;
  const detail = [hotel.roomArea, hotel.roomBed, hotel.roomOutlook, hotel.description]
    .filter(Boolean)
    .filter((item, pos, all) => all.indexOf(item) === pos)
    .join(" · ");
  const night = hotel.perNight != null ? `${money(hotel.perNight, hotel.currency)} / nuit` : "";
  const stay = hotel.nights > 1 ? `${money(hotel.total, hotel.currency)} le séjour` : money(hotel.total, hotel.currency);
  const price = [night, stay].filter(Boolean).join(" · ");
  const perks = hotel.benefits.length ? hotel.benefits.slice(0, 5).join(", ") : "";
  const cancel = hotel.cancellation || (hotel.freeCancellation ? "Annulation gratuite" : "");
  return [`${index}. ${title}`, detail, price, perks, cancel].filter(Boolean).join("\n");
}

export function hotelOfferText(input: {
  destination: string;
  checkIn: string;
  checkOut: string;
  hotels: HotelStayOption[];
  lang: "fr" | "en";
  rooms?: number;
  adults?: number;
  defaultOccupancy?: boolean;
}) {
  const hotelName = input.hotels[0]?.hotelName || input.destination;
  const city = input.hotels[0]?.city || "";
  const occupancy = occupancyLabel(input.rooms || 1, input.adults || 2, input.lang);
  const list = input.hotels.map((hotel, index) => formatHotelOption(hotel, index + 1)).join("\n\n");
  const adjust =
    input.defaultOccupancy !== false
      ? input.lang === "en"
        ? "If the party or the number of rooms is different, tell me and I will adjust."
        : "Si le nombre de voyageurs ou de chambres est différent, dites-le-moi et j’ajuste."
      : "";
  if (input.lang === "en") {
    return [
      `Travel BA privilege rates at ${hotelName}${city ? `, ${city}` : ""}, ${frenchLongDate(input.checkIn)} to ${frenchLongDate(input.checkOut)}, ${occupancy}.`,
      list,
      "Which option should I keep for the agency? Nothing is booked.",
      adjust,
    ]
      .filter(Boolean)
      .join("\n");
  }
  return [
    `Tarifs privilèges Travel BA à ${hotelName}${city ? `, ${city}` : ""}, du ${frenchLongDate(input.checkIn)} au ${frenchLongDate(input.checkOut)}, ${occupancy}.`,
    list,
    "Quelle option dois-je retenir pour l’agence ? Rien n’est réservé.",
    adjust,
  ]
    .filter(Boolean)
    .join("\n");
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
    return `${input.hotel.hotelName}\n${line}\nThe Travel BA team will finalise your reservation. Nothing is booked yet.`;
  }
  return `${input.hotel.hotelName}\n${line}\nL’équipe Travel BA finalise votre réservation. Rien n’est encore réservé.`;
}

export function defaultHotelRooms(adults?: number, rooms?: number, children?: { age: number }[]): HotelRoomOccupancy[] {
  const roomCount = Math.max(1, rooms || 1);
  const adultCount = Math.max(1, adults || 2);
  return Array.from({ length: roomCount }, (_, index) => ({
    adults: adultCount,
    children: index === 0 ? children || [] : [],
  }));
}
