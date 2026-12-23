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
};

export type ShownHotelCard = {
  canonical: { id: string };
  providers: string[];
  rates: ShownHotelRate[];
  providerIds?: { ratehawk?: string[]; little_emperors?: string[]; expedia?: string[] };
  ratehawkRoomsComplete?: boolean;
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

/** La fiche a RateHawk, et la recherche n’a pas déjà tous les tarifs. */
export function needsFullRatehawkRooms(hotel: ShownHotelCard) {
  if (hotel.ratehawkRoomsComplete) return false;
  if (!hotel.providers.includes("ratehawk") && !ratehawkIdsOf(hotel).length) return false;
  return ratehawkIdsOf(hotel).length > 0;
}

export function ratehawkIdsForRooms(hotel: ShownHotelCard) {
  return ratehawkIdsOf(hotel);
}

export function hotelRoomsCacheKey(hotel: ShownHotelCard, stay: RoomsStayKey) {
  const ids = ratehawkIdsOf(hotel).slice().sort().join(",");
  const rooms = stay.rooms
    .map((room) => `${room.adults}:${room.children.map((child) => child.age).join(".")}`)
    .join("|");
  return [hotel.canonical.id, stay.checkIn, stay.checkOut, rooms, (stay.currency || "EUR").toUpperCase(), ids].join("::");
}

function sortKey(rate: ShownHotelRate) {
  const code = (rate.currency || "EUR").trim().toUpperCase() || "EUR";
  const eur = rate.eurCents ?? (code === "EUR" ? rate.netCents : null);
  if (eur != null) return { group: 0, currency: code, cents: eur };
  return { group: 1, currency: code, cents: rate.netCents };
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
  const failed = new Set(failedHids.map((id) => id.trim()).filter(Boolean));
  const kept = existing.filter((rate) => rate.source !== "ratehawk" || failed.has(rate.providerHotelId));
  const incoming = fullRatehawk.filter((rate) => rate.source === "ratehawk" && !failed.has(rate.providerHotelId));
  return sortShownHotelRates([...kept, ...incoming]);
}
