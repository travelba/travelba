import { agencyComparedCents, agencyComparedEurCents } from "./ratehawk-agency-markup";

/** Fusion et cache côté écran. Pas d’appel fournisseur, pas de prix de vente. */

export type ShownHotelRate = {
  source: string;
  providerHotelId: string;
  roomName: string;
  board: { code?: string; label: string };
  cancellation: { text: string; refundable: boolean; freeUntil: string | null };
  netCents: number;
  currency: string;
  eurCents?: number | null;
  taxesIncludedCents?: number | null;
  taxesExcludedCents?: number | null;
  dueAtPropertyCents?: number | null;
};

export type ShownHotelCard = {
  canonical: { id: string };
  providers: string[];
  rates: ShownHotelRate[];
  providerIds?: { ratehawk?: string[]; little_emperors?: string[]; expedia?: string[] };
  ratehawkRoomsComplete?: boolean;
  littleEmperorsRoomsComplete?: boolean;
};

export type RoomsStayKey = {
  checkIn: string;
  checkOut: string;
  rooms: { adults: number; children: { age: number }[] }[];
  currency?: string;
};

function ratehawkIdsOf(hotel: ShownHotelCard) {
  const listed = (hotel.providerIds?.ratehawk || []).map((id) => id.trim()).filter(Boolean);
  if (listed.length) return [...new Set(listed)];
  return [...new Set(hotel.rates.filter((rate) => rate.source === "ratehawk").map((rate) => rate.providerHotelId).filter(Boolean))];
}

function littleEmperorsIdsOf(hotel: ShownHotelCard) {
  const listed = (hotel.providerIds?.little_emperors || []).map((id) => id.trim()).filter(Boolean);
  if (listed.length) return [...new Set(listed)];
  return [
    ...new Set(hotel.rates.filter((rate) => rate.source === "little_emperors").map((rate) => rate.providerHotelId).filter(Boolean)),
  ];
}

/** La fiche a RateHawk, et la recherche n’a pas déjà tous les tarifs. */
export function needsFullRatehawkRooms(hotel: ShownHotelCard) {
  if (hotel.ratehawkRoomsComplete) return false;
  if (!hotel.providers.includes("ratehawk") && !ratehawkIdsOf(hotel).length) return false;
  return ratehawkIdsOf(hotel).length > 0;
}

/** RateHawk incomplet, ou Little Emperors encore plafonné par la recherche ville. */
export function needsFullHotelRooms(hotel: ShownHotelCard) {
  if (needsFullRatehawkRooms(hotel)) return true;
  if (hotel.littleEmperorsRoomsComplete) return false;
  if (!hotel.providers.includes("little_emperors") && !littleEmperorsIdsOf(hotel).length) return false;
  return littleEmperorsIdsOf(hotel).length > 0;
}

export function ratehawkIdsForRooms(hotel: ShownHotelCard) {
  return ratehawkIdsOf(hotel);
}

export function littleEmperorsIdsForRooms(hotel: ShownHotelCard) {
  return littleEmperorsIdsOf(hotel);
}

export function hotelRoomsCacheKey(hotel: ShownHotelCard, stay: RoomsStayKey) {
  const rh = ratehawkIdsOf(hotel).slice().sort().join(",");
  const le = littleEmperorsIdsOf(hotel).slice().sort().join(",");
  const rooms = stay.rooms
    .map((room) => `${room.adults}:${room.children.map((child) => child.age).join(".")}`)
    .join("|");
  return [hotel.canonical.id, stay.checkIn, stay.checkOut, rooms, (stay.currency || "EUR").toUpperCase(), rh, le].join("::");
}

function sortKey(rate: ShownHotelRate) {
  const code = (rate.currency || "EUR").trim().toUpperCase() || "EUR";
  const eur = agencyComparedEurCents(rate);
  if (eur != null) return { group: 0, currency: code, cents: eur };
  return { group: 1, currency: code, cents: agencyComparedCents(rate) };
}

/** Du moins cher au plus cher. L’ordre d’entrée départage un prix égal. */
export function sortShownHotelRates<T extends ShownHotelRate>(rates: T[]): T[] {
  return rates
    .map((rate, index) => ({ rate, index, key: sortKey(rate) }))
    .sort((a, b) => {
      if (a.key.group !== b.key.group) return a.key.group - b.key.group;
      if (a.key.group === 1 && a.key.currency !== b.key.currency) return a.key.currency.localeCompare(b.key.currency);
      return a.key.cents - b.key.cents || a.index - b.index;
    })
    .map((row) => row.rate);
}

/**
 * Remplace les aperçus RateHawk par les tarifs complets.
 * Les tarifs Little Emperors et Expedia déjà sur la fiche restent.
 * Un hid en échec garde son aperçu.
 */
export function mergeFullRatehawkRates<T extends ShownHotelRate>(
  existing: T[],
  fullRatehawk: T[],
  failedHids: string[] = []
): T[] {
  return mergeFullHotelRates(existing, fullRatehawk, { failedHids, leFailed: true });
}

/**
 * Remplace RateHawk et Little Emperors par le détail de la fiche.
 * Un hid RateHawk en échec garde son aperçu. Little Emperors en échec garde l’aperçu ville.
 */
export function mergeFullHotelRates<T extends ShownHotelRate>(
  existing: T[],
  full: T[],
  input: { failedHids?: string[]; leFailed?: boolean } = {}
): T[] {
  const failed = new Set((input.failedHids || []).map((id) => id.trim()).filter(Boolean));
  const keepLe = Boolean(input.leFailed);
  const kept = existing.filter((rate) => {
    if (rate.source === "ratehawk") return failed.has(rate.providerHotelId);
    if (rate.source === "little_emperors") return keepLe;
    return true;
  });
  const incoming = full.filter((rate) => {
    if (rate.source === "ratehawk") return !failed.has(rate.providerHotelId);
    if (rate.source === "little_emperors") return !keepLe;
    return rate.source === "expedia";
  });
  return sortShownHotelRates([...kept, ...incoming]);
}
