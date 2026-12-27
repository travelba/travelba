import { addIsoDays, isValidIsoDate } from "./dates";
import { frenchLongDate } from "./concierge-when";
import { cancellationPhrase, frenchCancellation, frenchClientProse, frenchHotelProse } from "./hotel-fr";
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
  roomAmenities?: string[];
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
  roomAmenities?: string[];
}) {
  const facts = [input.roomArea, input.roomBed, input.roomOutlook, ...(input.roomAmenities || []).slice(0, 4)]
    .filter(Boolean)
    .join(", ");
  const raw = (input.description || "").replace(/\s+/g, " ").trim();
  const prose = frenchClientProse(raw) || frenchHotelProse(raw) || raw;
  if (facts && prose && !prose.toLowerCase().includes(facts.toLowerCase())) {
    return `${facts}. ${prose}`.slice(0, 420);
  }
  return (prose || facts).slice(0, 420);
}

export function uniqueHotelCategories(hotels: HotelStayOption[]) {
  const seen = new Map<string, HotelStayOption>();
  for (const hotel of hotels) {
    const key = `${hotel.hotelName}||${(hotel.roomLabel || hotel.hotelName).toLocaleLowerCase("fr")}`;
    const current = seen.get(key);
    if (!current || hotel.total < current.total) seen.set(key, hotel);
  }
  return [...seen.values()].sort((a, b) => a.total - b.total);
}

export function hotelPhotoCaption(
  url: string,
  hotels: HotelStayOption[],
  lang: "fr" | "en" = "fr"
) {
  for (const hotel of hotels) {
    const roomHit = (hotel.photos || []).includes(url);
    const hotelHit = (hotel.hotelPhotos || []).includes(url);
    if (!roomHit && !hotelHit) continue;
    const area = (hotel.roomArea || "").replace(/\s+/g, " ").trim();
    const room = (hotel.roomLabel || "").trim();
    const title = room
      ? area && !room.includes(area.replace("m2", "m²"))
        ? `${room} (${area.replace(/m2/i, "m²")})`
        : room
      : hotel.hotelName;
    if (lang === "en") return `*${title}* — ${hotel.hotelName}`;
    return `*${title}* — ${hotel.hotelName}`;
  }
  const hotel = hotels[0];
  return hotel ? `*${hotel.roomLabel || hotel.hotelName}* — ${hotel.hotelName}` : lang === "en" ? "Hotel photo." : "Photo de l’hôtel.";
}

export function hotelPhotoCaptions(urls: string[], hotels: HotelStayOption[], lang: "fr" | "en" = "fr") {
  return urls.map((url) => hotelPhotoCaption(url, hotels, lang));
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
        description: offer.roomDescription || "",
        roomArea: priced.roomArea,
        roomBed: priced.roomBed,
        roomOutlook: priced.roomOutlook,
        roomAmenities: offer.roomAmenities,
      }),
      roomArea: priced.roomArea || "",
      roomBed: priced.roomBed || "",
      roomOutlook: priced.roomOutlook || "",
      roomAmenities: offer.roomAmenities || [],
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
    const rooms = uniqueHotelCategories(roomsByHotel.get(stay.hotelKey) || []);
    hotels.push(...rooms.slice(0, 4));
    if (hotels.length >= 6) break;
  }
  return uniqueHotelCategories(hotels).slice(0, 6);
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

function areaLabel(area?: string) {
  const raw = (area || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  return raw.replace(/m2/gi, "m²");
}

export function stayDatesLabel(checkIn: string, checkOut: string, lang: "fr" | "en") {
  if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut)) {
    if (lang === "en") return [checkIn, checkOut].filter(Boolean).join(" to ");
    return [checkIn, checkOut].filter(Boolean).join(" au ");
  }
  if (lang === "en") return `${frenchLongDate(checkIn)} to ${frenchLongDate(checkOut)}`;
  const start = frenchLongDate(checkIn);
  const end = frenchLongDate(checkOut);
  const [d1, m1, y1] = start.split(" ");
  const [d2, m2, y2] = end.split(" ");
  if (y1 === y2 && m1 === m2) return `Du ${d1} au ${d2} ${m1} ${y1}`;
  if (y1 === y2) return `Du ${d1} ${m1} au ${d2} ${m2} ${y1}`;
  return `Du ${start} au ${end}`;
}

/** Dates déjà en français, en minuscule, pour une phrase (« du 29 au 30 mars 2027 »). */
export function stayDatesSpoken(checkIn: string, checkOut: string, lang: "fr" | "en") {
  const label = stayDatesLabel(checkIn, checkOut, lang);
  if (lang === "en") return label;
  return label.replace(/^Du /, "du ");
}

function spokenBookedWhen(value: string | undefined, lang: "fr" | "en") {
  const raw = (value || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const iso = raw.match(/(\d{4}-\d{2}-\d{2}).*?(\d{4}-\d{2}-\d{2})/);
  if (iso?.[1] && iso[2]) return stayDatesSpoken(iso[1], iso[2], lang);
  return raw.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => (isValidIsoDate(day) ? frenchLongDate(day) : day));
}

/** `_Conditions :_` porte « Annulation gratuite… », jamais « Gratuite jusqu’au… ». */
export function hotelConditionsCopy(value: string, lang: "fr" | "en") {
  const raw = (value || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  if (lang === "en") return raw;
  const french = frenchCancellation(raw) || raw;
  let line = cancellationPhrase(french);
  if (/^gratuite\b/i.test(line)) line = cancellationPhrase(line);
  return line.replace(/,\s*(\d{1,2}h\d{2})\b/, " à $1");
}

export function roomDetail(hotel: HotelStayOption) {
  const prose = (hotel.description || "").replace(/\s+/g, " ").trim();
  const parts = [hotel.roomBed, hotel.roomOutlook, ...(hotel.roomAmenities || []).slice(0, 3), prose]
    .map((item) => (item || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .filter((item, pos, all) => all.findIndex((other) => other.toLowerCase() === item.toLowerCase()) === pos);
  return parts.join(" · ").slice(0, 280);
}

export function hotelCategoryPhoto(hotel: HotelStayOption) {
  return uniquePhotoUrls([...(hotel.photos || []), ...(hotel.hotelPhotos || [])], 1)[0] || "";
}

export function hotelCategoriesWithPhoto(hotels: HotelStayOption[]) {
  return uniqueHotelCategories(hotels).filter((hotel) => Boolean(hotelCategoryPhoto(hotel)));
}

export function formatHotelOption(hotel: HotelStayOption, index: number) {
  const title = hotel.roomLabel || hotel.hotelName;
  const area = areaLabel(hotel.roomArea);
  const named = area && !title.includes(area) ? `${title} (${area})` : title;
  const price = money(hotel.total, hotel.currency);
  const detail = roomDetail(hotel);
  return [`*${index}. ${named} — ${price}*`, detail].filter(Boolean).join("\n");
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
  bookedRoom?: string;
  bookedWhen?: string;
}) {
  const occupancy = occupancyLabel(input.rooms || 1, input.adults || 2, input.lang);
  const groups = new Map<string, HotelStayOption[]>();
  for (const hotel of input.hotels) {
    const key = `${hotel.hotelName}||${hotel.city}`;
    groups.set(key, [...(groups.get(key) || []), hotel]);
  }
  const benefits = [...new Set(input.hotels.flatMap((hotel) => hotel.benefits).filter(Boolean))];
  const cancel = hotelConditionsCopy(
    input.hotels.map((hotel) => hotel.cancellation).find(Boolean) ||
      (input.hotels.some((hotel) => hotel.freeCancellation)
        ? input.lang === "en"
          ? "Free cancellation"
          : "Annulation gratuite"
        : ""),
    input.lang
  );
  const blocks = [...groups.values()].map((rows) => {
    const hotelName = rows[0]?.hotelName || input.destination;
    const city = rows[0]?.city || "";
    const header = city ? `*${hotelName}* — ${city}` : `*${hotelName}*`;
    const when = `${stayDatesLabel(input.checkIn, input.checkOut, input.lang)} · ${occupancy}`;
    const list = rows.map((hotel, index) => formatHotelOption(hotel, index + 1)).join("\n\n");
    return [header, when, "", list].join("\n");
  });
  const inclus = benefits.length
    ? input.lang === "en"
      ? `_Included with Travel BA:_ ${benefits.join(", ")}.`
      : `_Inclus avec Travel BA :_ ${benefits.join(", ")}.`
    : "";
  const conditions = cancel
    ? input.lang === "en"
      ? `_Conditions:_ ${cancel}`
      : `_Conditions :_ ${cancel}`
    : "";
  const booked = (input.bookedRoom || "").trim();
  const bookedWhen = spokenBookedWhen(input.bookedWhen, input.lang);
  const rappel = booked
    ? input.lang === "en"
      ? `For the night already booked${bookedWhen ? ` (${bookedWhen})` : ""}, you have a ${booked}.`
      : `Pour la nuit déjà réservée${bookedWhen ? ` ${bookedWhen}` : ""}, vous avez une ${booked}.`
    : "";
  const question =
    input.lang === "en"
      ? "Would you like me to check availability on one of these categories?"
      : "Souhaitez-vous que je demande la disponibilité sur l’une de ces catégories ?";
  return [blocks.join("\n\n"), "", inclus, conditions, rappel, "", question]
    .filter((line, index, all) => line || all[index - 1] !== "")
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Introduction seule : l’hôtel, les dates, les privilèges, sans photo ni liste de cartes. */
export function hotelCatalogIntro(input: {
  destination: string;
  checkIn: string;
  checkOut: string;
  hotels: HotelStayOption[];
  lang: "fr" | "en";
  rooms?: number;
  adults?: number;
  bookedRoom?: string;
  bookedWhen?: string;
}) {
  const occupancy = occupancyLabel(input.rooms || 1, input.adults || 2, input.lang);
  const hotel = uniqueHotelCategories(input.hotels)[0];
  const hotelName = hotel?.hotelName || input.destination;
  const city = hotel?.city || "";
  const header = city ? `*${hotelName}* — ${city}` : `*${hotelName}*`;
  const when = `${stayDatesLabel(input.checkIn, input.checkOut, input.lang)} · ${occupancy}`;
  const benefits = [...new Set(input.hotels.flatMap((row) => row.benefits).filter(Boolean))];
  const cancel = hotelConditionsCopy(
    input.hotels.map((row) => row.cancellation).find(Boolean) ||
      (input.hotels.some((row) => row.freeCancellation)
        ? input.lang === "en"
          ? "Free cancellation"
          : "Annulation gratuite"
        : ""),
    input.lang
  );
  const inclus = benefits.length
    ? input.lang === "en"
      ? `_Included with Travel BA:_ ${benefits.join(", ")}.`
      : `_Inclus avec Travel BA :_ ${benefits.join(", ")}.`
    : "";
  const conditions = cancel
    ? input.lang === "en"
      ? `_Conditions:_ ${cancel}`
      : `_Conditions :_ ${cancel}`
    : "";
  const booked = (input.bookedRoom || "").trim();
  const bookedWhen = spokenBookedWhen(input.bookedWhen, input.lang);
  const rappel = booked
    ? input.lang === "en"
      ? `For the night already booked${bookedWhen ? ` (${bookedWhen})` : ""}, you have a ${booked}.`
      : `Pour la nuit déjà réservée${bookedWhen ? ` ${bookedWhen}` : ""}, vous avez une ${booked}.`
    : "";
  const question =
    input.lang === "en"
      ? "Would you like me to check availability on one of these categories?"
      : "Souhaitez-vous que je demande la disponibilité sur l’une de ces catégories ?";
  return [header, when, "", inclus, conditions, rappel, "", question]
    .filter((line, index, all) => line || all[index - 1] !== "")
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function hotelCatalogBubble(hotel: HotelStayOption, index: number) {
  return formatHotelOption(hotel, index);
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
  const line = formatHotelOption(input.hotel, 1).replace(/^\*1\.\s*/, "*");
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
