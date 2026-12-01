import { coordsOf } from "./little-emperors-availability";

export type LeHotelPoint = {
  id: number;
  latitude: number;
  longitude: number;
};

function numberOf(value: unknown) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : null;
}

function pair(latitude: number | null, longitude: number | null): { latitude: number; longitude: number } | null {
  if (latitude == null || longitude == null) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

/** `GET /v2/hotels/{id}` : `latitude` et `longitude` à la racine. */
export function pointFromLeHotel(payload: unknown): { latitude: number; longitude: number } | null {
  const row = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  return pair(numberOf(row.latitude), numberOf(row.longitude));
}

function hotelsOf(payload: unknown) {
  if (Array.isArray(payload)) return payload;
  const row = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  for (const key of ["data", "hotels", "results"]) {
    if (Array.isArray(row[key])) return row[key] as unknown[];
  }
  if (row.hotel_id != null || row.hotel_name) return [row];
  return [];
}

/** Disponibilités : `hotel_info.coords` est `[latitude, longitude]`. */
export function pointsFromLeAvailability(payload: unknown): LeHotelPoint[] {
  const out: LeHotelPoint[] = [];
  const seen = new Set<number>();
  for (const entry of hotelsOf(payload)) {
    const hotel = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
    if (!hotel) continue;
    const id = numberOf(hotel.hotel_id);
    if (id == null || !Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    const info = hotel.hotel_info && typeof hotel.hotel_info === "object" ? (hotel.hotel_info as Record<string, unknown>) : {};
    const coords = coordsOf(info.coords);
    const point = coords ? pair(coords.lat, coords.lng) : pointFromLeHotel(info);
    if (!point) continue;
    seen.add(id);
    out.push({ id, ...point });
  }
  return out;
}

/** Un point déjà écrit n’est pas déplacé. */
export function pointIfMissing(
  stored: { latitude?: unknown; longitude?: unknown } | null,
  next: { latitude: number; longitude: number } | null
) {
  if (!next) return null;
  const latitude = numberOf(stored?.latitude);
  const longitude = numberOf(stored?.longitude);
  if (latitude != null && longitude != null) return null;
  return next;
}
