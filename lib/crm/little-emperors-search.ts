import { publicHotelCatalog, publicHotelGallery } from "./hotel-gallery";
import { foldHotelLabel } from "./hotel-catalog";
import { frenchHotelLine } from "./hotel-fr";
import { littleEmperorsConfigured, littleEmperorsJson, LittleEmperorsError } from "./little-emperors";
import {
  offersFromLeAvailability,
  parseLePredictive,
  pickLeSearchTarget,
  profileFromLeHotel,
  roomsFromLeHotelCatalog,
  type LeCatalogRoom,
  type LeHotelProfile,
  type LeSearchHit,
} from "./little-emperors-availability";
import { supplierRoomOccupancy, type HotelOffer, type HotelRoomOccupancy, type HotelSearchTarget, type PlaceSuggestion } from "./hotel-search";
import { scheduleLeHotelPoints } from "./le-hotel-point-run";
import type { LeHotelPoint } from "./le-hotel-point";

const SEARCH_TIMEOUT_MS = 25_000;
const SUGGEST_TIMEOUT_MS = 8_000;

function failureCode(err: unknown) {
  if (err instanceof LittleEmperorsError) return err.code;
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) return "timeout";
  if (err instanceof Error && err.name === "TypeError") return "type";
  return "error";
}

function rememberPoints(offers: HotelOffer[], extra: LeHotelPoint[] = []) {
  const points: LeHotelPoint[] = [...extra];
  for (const offer of offers) {
    if (!offer.hotelId || !offer.coords) continue;
    points.push({ id: offer.hotelId, latitude: offer.coords.lat, longitude: offer.coords.lng });
  }
  scheduleLeHotelPoints(points);
}

async function predictive(query: string, fetchImpl: typeof fetch | undefined, timeoutMs: number): Promise<LeSearchHit[]> {
  const params = new URLSearchParams({ query, limit: "8" });
  params.append("types[]", "location");
  params.append("types[]", "hotel");
  const payload = await littleEmperorsJson(
    `/v2/search?${params.toString()}`,
    { method: "GET", signal: AbortSignal.timeout(timeoutMs) },
    fetchImpl
  );
  return parseLePredictive(payload);
}

export async function loadLittleEmperorsSuggestions(
  query: string,
  fetchImpl?: typeof fetch
): Promise<PlaceSuggestion[] | null> {
  if (!littleEmperorsConfigured()) return [];
  try {
    const hits = await predictive(query, fetchImpl, SUGGEST_TIMEOUT_MS);
    return hits.map((hit) => ({
      label: hit.text,
      kind: hit.type === "hotel" ? ("hotel" as const) : ("ville" as const),
      detail: hit.type === "hotel" ? hit.location.split(",")[0]?.trim() || "" : "",
      id: hit.id,
    }));
  } catch (err) {
    console.error("[hotels] suggestions", failureCode(err));
    return null;
  }
}

/** Photo de catalogue, après le tarif. Le premier affichage n’attend pas cette lecture. */
export async function attachHotelCover<T extends { hotelId?: number | null; photoUrl?: string | null; thumbUrl?: string | null }>(
  offer: T,
  fetchImpl?: typeof fetch
): Promise<T> {
  const id = offer.hotelId;
  if (typeof id !== "number" || id <= 0) return offer;
  const urls = await publicHotelGallery(id, fetchImpl);
  const cover = urls[0];
  if (!cover || offer.photoUrl === cover) return offer;
  return { ...offer, photoUrl: cover, thumbUrl: cover };
}

export async function loadLittleEmperorsOffers(input: {
  destination: string;
  city?: string;
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  target?: HotelSearchTarget | null;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<HotelOffer[]> {
  if (!littleEmperorsConfigured()) return [];
  try {
    let target = input.target ?? null;
    if (!target) {
      const hits = await predictive(input.destination, input.fetchImpl, SUGGEST_TIMEOUT_MS);
      const picked = pickLeSearchTarget(hits, input.destination);
      target = picked ? { kind: picked.kind === "hotel" ? "hotel" : "ville", id: picked.id } : null;
    }
    if (!target) return [];
    const payload = await littleEmperorsJson(
      "/v2/hotels/availability",
      {
        method: "POST",
        body: JSON.stringify({
          start_date: input.checkIn,
          end_date: input.checkOut,
          currency: "EUR",
          ...(target.kind === "hotel" ? { hotel_id: target.id } : { location_id: target.id }),
          rooms: supplierRoomOccupancy(input.rooms),
        }),
        signal: AbortSignal.timeout(input.timeoutMs ?? SEARCH_TIMEOUT_MS),
      },
      input.fetchImpl
    );
    const offers = offersFromLeAvailability(payload, input.city || input.destination);
    await enrichOffersFromHotelRooms(offers, input.fetchImpl);
    rememberPoints(offers);
    return offers;
  } catch (err) {
    console.error("[hotels] disponibilités", failureCode(err));
    throw new Error("supplier");
  }
}

/** Hôtels déjà connus : une disponibilité par hôtel, pour ne pas attendre toute la ville. */
export async function loadKnownHotelOffers(input: {
  destination: string;
  city?: string;
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  hotelIds: number[];
  fetchImpl?: typeof fetch;
}): Promise<HotelOffer[]> {
  const ids = [...new Set(input.hotelIds.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 8);
  const offers: HotelOffer[] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < ids.length) {
      const id = ids[cursor];
      cursor += 1;
      try {
        const rows = await loadLittleEmperorsOffers({
          destination: input.destination,
          city: input.city,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          rooms: input.rooms,
          target: { kind: "hotel", id },
          timeoutMs: 12_000,
          fetchImpl: input.fetchImpl,
        });
        offers.push(...rows);
      } catch {
        /* un hôtel en échec laisse les autres */
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return offers;
}

function roomMatchKey(value: string) {
  return foldHotelLabel(frenchHotelLine(value) || value);
}

function catalogRoomFor(offer: HotelOffer, rooms: LeCatalogRoom[]) {
  const keys = [offer.roomLabel || "", offer.roomKey || ""].map(roomMatchKey).filter(Boolean);
  if (!keys.length) return null;
  return (
    rooms.find((room) => keys.includes(roomMatchKey(room.name))) ||
    rooms.find((room) => keys.some((key) => roomMatchKey(room.name).includes(key) || key.includes(roomMatchKey(room.name)))) ||
    null
  );
}

/** Complète une description vide depuis la fiche hôtel, sans rien inventer. */
export async function enrichOffersFromHotelRooms(
  offers: HotelOffer[],
  fetchImpl?: typeof fetch,
  knownHotel?: unknown
) {
  const ids = [...new Set(offers.map((offer) => offer.hotelId).filter((id): id is number => typeof id === "number" && id > 0))];
  const catalogs = new Map<number, LeCatalogRoom[]>();
  if (knownHotel && ids.length === 1) catalogs.set(ids[0], roomsFromLeHotelCatalog(knownHotel));
  await Promise.all(
    ids.map(async (id) => {
      if ((catalogs.get(id) || []).some((room) => room.description)) return;
      const payload = await publicHotelCatalog(id, fetchImpl);
      const rooms = roomsFromLeHotelCatalog(payload);
      if (rooms.length) catalogs.set(id, rooms);
    })
  );
  for (const offer of offers) {
    if (!offer.hotelId) continue;
    const match = catalogRoomFor(offer, catalogs.get(offer.hotelId) || []);
    if (!match) continue;
    if (!offer.roomDescription && match.description) offer.roomDescription = match.description;
  }
  return offers;
}

export async function loadLittleEmperorsHotelFile(input: {
  hotelId: number;
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  fetchImpl?: typeof fetch;
}): Promise<{ offers: HotelOffer[]; profile: LeHotelProfile } | null> {
  if (!littleEmperorsConfigured()) return null;
  try {
    const [availability, hotel] = await Promise.all([
      littleEmperorsJson(
        "/v2/hotels/availability",
        {
          method: "POST",
          body: JSON.stringify({
            start_date: input.checkIn,
            end_date: input.checkOut,
            currency: "EUR",
            hotel_id: input.hotelId,
            rooms: supplierRoomOccupancy(input.rooms),
          }),
          signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
        },
        input.fetchImpl
      ),
      littleEmperorsJson(`/v2/hotels/${input.hotelId}`, { method: "GET", signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) }, input.fetchImpl).catch(
        () => null
      ),
    ]);
    const profile = profileFromLeHotel(hotel);
    const gallery = await publicHotelGallery(input.hotelId, input.fetchImpl);
    if (gallery.length) profile.images = gallery;
    const offers = offersFromLeAvailability(availability, "");
    await enrichOffersFromHotelRooms(offers, input.fetchImpl, hotel);
    const extra = profile.coords ? [{ id: input.hotelId, latitude: profile.coords.lat, longitude: profile.coords.lng }] : [];
    rememberPoints(offers, extra);
    return { offers, profile };
  } catch (err) {
    console.error("[hotels] fiche", failureCode(err));
    return null;
  }
}
