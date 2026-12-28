import { addIsoDays, isValidIsoDate } from "./dates";
import { frenchLongDate } from "./concierge-when";
import { cancellationPhrase, frenchCancellation, frenchClientProse, frenchHotelProse } from "./hotel-fr";
import { clientBenefits, mergeOffers, priceStayOffer, type HotelOffer, type HotelRoomOccupancy, type PricedStay } from "./hotel-search";
import { formatMoney } from "./money";
import { loadLittleEmperorsOffers } from "./little-emperors-search";
import { uniquePhotoUrls } from "./concierge-whatsapp-format";
import { foldHotelLabel } from "./hotel-catalog";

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

function foldRoomCategory(label: string) {
  return foldHotelLabel(label)
    .replace(/\be+classique\b/g, "classique")
    .replace(/\bclassic(?:al)?\b/g, "classique")
    .replace(/\bsuperior\b/g, "superieure")
    .replace(/\bexecutif\b/g, "executive")
    .replace(/\bjunior suite\b/g, "suite junior")
    .replace(/\broom\b/g, "chambre")
    .replace(/\s+/g, " ")
    .trim();
}

function roomCategoryKey(label: string) {
  return foldRoomCategory(label)
    .replace(/\b(chambre|suite|room)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Même catégorie malgré la casse, les accents, Room / Chambre. */
export function sameHotelRoomCategory(left: string, right: string) {
  const a = foldRoomCategory(left);
  const b = foldRoomCategory(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const ak = roomCategoryKey(left);
  const bk = roomCategoryKey(right);
  if (ak && bk && ak === bk) return true;
  if (ak.length >= 5 && bk.length >= 5 && (a.includes(b) || b.includes(a))) return true;
  return false;
}

export function hotelOfferForBookedCategory(bookedRoom: string, hotels: HotelStayOption[]) {
  const booked = (bookedRoom || "").trim();
  if (!booked) return null;
  const hits = uniqueHotelCategories(hotels).filter((hotel) =>
    sameHotelRoomCategory(booked, hotel.roomLabel || hotel.hotelName)
  );
  if (!hits.length) return null;
  const folded = foldRoomCategory(booked);
  return hits.find((hotel) => foldRoomCategory(hotel.roomLabel || "") === folded) || hits[0] || null;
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
    const room = catalogRoomTitle(hotel);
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

/** Prix catalogue : `305 €` si le montant est entier, `305,50 €` sinon. */
export function catalogMoney(amount: number, currency: string) {
  const formatted = formatMoney(amount, currency).replace(/\s/g, " ");
  if (!Number.isFinite(amount) || Math.abs(amount - Math.round(amount)) > 0.001) return formatted;
  return formatted.replace(/([.,])00(?=\s*[€$£]|[€$£])/g, "").replace(/\s+/g, " ").trim();
}

const ROOM_SMALL_WORDS = new Set(["de", "du", "des", "la", "le", "les", "et", "à", "au", "aux", "en", "sur", "avec"]);

/** Casse et accents des catégories : Chambre Exécutive, Suite Junior. Les libellés anglais du dossier passent en français. */
export function displayRoomLabel(label: string) {
  const raw = (label || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const mapped = raw
    .replace(/\bclassic(?:al)?\s+rooms?\b/gi, "chambre classique")
    .replace(/\bsuperior\s+rooms?\b/gi, "chambre supérieure")
    .replace(/\bdeluxe\s+rooms?\b/gi, "chambre deluxe")
    .replace(/\bexecutive\s+rooms?\b/gi, "chambre exécutive")
    .replace(/\bjunior\s+suites?\b/gi, "suite junior")
    .replace(/\bclassic(?:al)?\b/gi, "classique")
    .replace(/\bsuperior\b/gi, "supérieure")
    .replace(/\bexecutives?\b/gi, "exécutive")
    .replace(/\bexécutives\b/gi, "exécutive")
    .replace(/\bsuperieure\b/gi, "supérieure")
    .replace(/\bsuperieur\b/gi, "supérieur")
    .replace(/\bclassique\b/gi, "classique")
    .replace(/\brooms?\b/gi, "chambre");
  let seenWord = false;
  return mapped.replace(/[A-Za-zÀ-ÿŒœ]+/g, (word) => {
    const lower = word.toLocaleLowerCase("fr");
    const titled = lower.charAt(0).toLocaleUpperCase("fr") + lower.slice(1);
    if (seenWord && ROOM_SMALL_WORDS.has(lower)) return lower;
    seenWord = true;
    return titled;
  });
}

function catalogRoomTitle(hotel: Pick<HotelStayOption, "roomLabel" | "hotelName">) {
  return hotel.roomLabel ? displayRoomLabel(hotel.roomLabel) : hotel.hotelName;
}

function polishCatalogCopy(value: string) {
  return value
    .replace(/'/g, "’")
    .replace(/\s+/g, " ")
    .replace(/^[\s•\-–]+/, "")
    .replace(/[:;,.\s]+$/g, "")
    .trim();
}

export function hotelBenefitsBlock(benefits: string[], lang: "fr" | "en") {
  const lines = [...new Set(benefits.map(polishCatalogCopy).filter(Boolean))];
  if (!lines.length) return "";
  const header = lang === "en" ? "_Included with Travel BA:_" : "_Inclus avec Travel BA :_";
  return [header, ...lines.map((line) => `• ${line}`)].join("\n");
}

export function hotelCatalogChoiceQuestion(input: { lang: "fr" | "en"; bookedRoom?: string }) {
  const extra = Boolean((input.bookedRoom || "").trim());
  if (input.lang === "en") {
    return extra
      ? "Which category would you like to keep for the extra night?"
      : "Which category would you like to keep?";
  }
  return extra
    ? "Quelle catégorie souhaitez-vous retenir pour la nuit supplémentaire ?"
    : "Quelle catégorie souhaitez-vous retenir ?";
}

export function hotelCatalogClosing(input: { lang: "fr" | "en"; bookedRoom?: string }) {
  return hotelCatalogChoiceQuestion(input);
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

/** Rappel de la catégorie déjà réservée, avec l’indisponibilité si elle manque aux offres live. */
export function hotelBookedCategoryRappel(input: {
  bookedRoom?: string;
  bookedWhen?: string;
  checkIn: string;
  checkOut: string;
  hotels: HotelStayOption[];
  lang: "fr" | "en";
}) {
  const booked = (input.bookedRoom || "").trim();
  if (!booked) return "";
  const bookedWhen = spokenBookedWhen(input.bookedWhen, input.lang);
  const label = displayRoomLabel(booked);
  const available = Boolean(hotelOfferForBookedCategory(booked, input.hotels));
  const extraWhen = stayDatesSpoken(input.checkIn, input.checkOut, input.lang);
  if (input.lang === "en") {
    const lead = `For the night already booked${bookedWhen ? ` (${bookedWhen})` : ""}, you have a ${label}.`;
    if (available || !input.hotels.length) return lead;
    return `${lead} This category is no longer available for the night ${extraWhen.replace(/^du /, "of ")}; here are the available categories:`;
  }
  const lead = `Pour la nuit déjà réservée${bookedWhen ? ` ${bookedWhen}` : ""}, vous avez une ${label}.`;
  if (available || !input.hotels.length) return lead;
  return `${lead} Cette catégorie n’est toutefois plus disponible pour la nuit ${extraWhen} ; voici les catégories disponibles :`;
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

function areaNeedles(area?: string) {
  const label = areaLabel(area);
  if (!label) return [];
  const n = label.match(/(\d{2,3})/)?.[1];
  const tokens = [label, label.replace("m²", "m2"), label.replace(/\s+/g, "")];
  if (n) tokens.push(`${n} m²`, `${n} m2`, `${n}m²`, `${n}m2`, `(${n} m²)`, `(${n} m2)`);
  return [...new Set(tokens.filter(Boolean))].sort((a, b) => b.length - a.length);
}

/** Retire la surface déjà écrite dans le titre. */
export function stripRoomAreaMention(text: string, area?: string) {
  let out = (text || "").replace(/\s+/g, " ").trim();
  if (!out) return "";
  for (const token of areaNeedles(area)) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "gi"), " ");
  }
  return out
    .replace(/\s*[·,;:–-]\s*[·,;:–-]\s*/g, " · ")
    .replace(/^[\s·,;:.\-–]+|[\s·,;:.\-–]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function roomDetail(hotel: HotelStayOption) {
  const prose = (hotel.description || "").replace(/\s+/g, " ").trim();
  const parts = [hotel.roomBed, hotel.roomOutlook, ...(hotel.roomAmenities || []).slice(0, 3), prose]
    .map((item) => stripRoomAreaMention((item || "").replace(/\s+/g, " ").trim(), hotel.roomArea))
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
  const title = catalogRoomTitle(hotel);
  const area = areaLabel(hotel.roomArea);
  const named = area && !title.includes(area) ? `${title} (${area})` : title;
  const price = catalogMoney(hotel.total, hotel.currency);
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
  const inclus = hotelBenefitsBlock(benefits, input.lang);
  const conditions = cancel
    ? input.lang === "en"
      ? `_Conditions:_ ${cancel}`
      : `_Conditions :_ ${cancel}`
    : "";
  const booked = (input.bookedRoom || "").trim();
  const rappel = hotelBookedCategoryRappel({
    bookedRoom: booked,
    bookedWhen: input.bookedWhen,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    hotels: input.hotels,
    lang: input.lang,
  });
  const question = hotelCatalogChoiceQuestion({ lang: input.lang, bookedRoom: booked });
  return [blocks.join("\n\n"), "", inclus, conditions, rappel ? "" : "", rappel, "", question]
    .filter((line, index, all) => line || all[index - 1] !== "")
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Introduction seule : l’hôtel, les dates, les privilèges, sans photo, sans question ni signature. */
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
  const inclus = hotelBenefitsBlock(benefits, input.lang);
  const conditions = cancel
    ? input.lang === "en"
      ? `_Conditions:_ ${cancel}`
      : `_Conditions :_ ${cancel}`
    : "";
  const rappel = hotelBookedCategoryRappel({
    bookedRoom: input.bookedRoom,
    bookedWhen: input.bookedWhen,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    hotels: input.hotels,
    lang: input.lang,
  });
  return [header, when, "", inclus, conditions, rappel ? "" : "", rappel]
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

export function chosenHotelText(input: {
  hotel: HotelStayOption;
  lang: "fr" | "en";
  checkIn?: string;
  checkOut?: string;
  bookedRoom?: string;
  bookedWhen?: string;
}) {
  const room = displayRoomLabel(input.hotel.roomLabel || input.hotel.hotelName);
  const price = catalogMoney(input.hotel.total, input.hotel.currency);
  const when =
    input.checkIn && input.checkOut ? stayDatesSpoken(input.checkIn, input.checkOut, input.lang) : "";
  const conditions = hotelConditionsCopy(input.hotel.cancellation || "", input.lang);
  const booked = displayRoomLabel(input.bookedRoom || "");
  const bookedWhen = spokenBookedWhen(input.bookedWhen, input.lang);
  if (input.lang === "en") {
    return [
      `I note the ${room} at ${input.hotel.hotelName}${when ? `, ${when}` : ""}, at ${price}.`,
      booked
        ? `For the night already booked${bookedWhen ? ` (${bookedWhen})` : ""}, you have a ${booked}.`
        : "",
      conditions ? `Conditions: ${conditions}.` : "",
      "I am passing the reservation request to the Travel BA team. Nothing is booked yet, and no payment is taken.",
    ]
      .filter(Boolean)
      .join("\n");
  }
  return [
    `Je retiens la ${room} à ${input.hotel.hotelName}${when ? `, ${when}` : ""}, au tarif de ${price}.`,
    booked
      ? `Pour la nuit déjà réservée${bookedWhen ? ` ${bookedWhen}` : ""}, vous avez une ${booked}.`
      : "",
    conditions ? `Conditions : ${conditions}.` : "",
    "Je transmets la demande de réservation à l’équipe Travel BA. Rien n’est encore réservé, aucun paiement n’est pris.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function defaultHotelRooms(adults?: number, rooms?: number, children?: { age: number }[]): HotelRoomOccupancy[] {
  const roomCount = Math.max(1, rooms || 1);
  const adultCount = Math.max(1, adults || 2);
  return Array.from({ length: roomCount }, (_, index) => ({
    adults: adultCount,
    children: index === 0 ? children || [] : [],
  }));
}
