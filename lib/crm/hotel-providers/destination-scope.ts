import type { CanonicalMemory, CanonicalRecord } from "./canonical";
import { cityMatchKey, distanceKm, sameCity } from "./matching";

/** Rayon autour du point de destination quand la graphie de ville ne suffit pas. */
export const DESTINATION_MEMORY_RADIUS_KM = 30;

export type DestinationScope = {
  city?: string;
  coords?: { lat: number; lng: number } | null;
  radiusKm?: number;
  countryCode?: string;
};

function cityAgrees(row: Pick<CanonicalRecord, "city" | "cityKey">, city: string) {
  if (!city) return false;
  if (sameCity(row.city, city) || sameCity(row.cityKey, city)) return true;
  const want = cityMatchKey(city);
  return Boolean(want) && (cityMatchKey(row.city) === want || cityMatchKey(row.cityKey) === want);
}

function nearCoords(
  row: Pick<CanonicalRecord, "latitude" | "longitude">,
  coords: { lat: number; lng: number },
  radiusKm: number
) {
  if (row.latitude == null || row.longitude == null) return false;
  const km = distanceKm(coords, { lat: row.latitude, lng: row.longitude });
  return km != null && km <= radiusKm;
}

/** Fiche de la ville demandée, du pays, ou dans le rayon GPS. Sans ville, pays ni point, tout passe. */
export function canonicalInDestination(row: CanonicalRecord, scope: DestinationScope) {
  const city = (scope.city || "").trim();
  const country = (scope.countryCode || "").trim().toUpperCase();
  const coords = scope.coords && Number.isFinite(scope.coords.lat) && Number.isFinite(scope.coords.lng) ? scope.coords : null;
  if (country && /^[A-Z]{2}$/.test(country)) {
    const rowCountry = (row.countryCode || "").trim().toUpperCase();
    if (rowCountry && rowCountry !== country) return false;
    if (!city && !coords) return true;
    if (city && cityAgrees(row, city)) return true;
    if (coords && nearCoords(row, coords, scope.radiusKm ?? DESTINATION_MEMORY_RADIUS_KM)) return true;
    return false;
  }
  if (!city && !coords) return true;
  if (city && cityAgrees(row, city)) return true;
  if (coords && nearCoords(row, coords, scope.radiusKm ?? DESTINATION_MEMORY_RADIUS_KM)) return true;
  return false;
}

/** Mémoire limitée à la destination. Les liens suivent les fiches gardées. */
export function scopeCanonicalMemory(memory: CanonicalMemory, scope: DestinationScope): CanonicalMemory {
  const city = (scope.city || "").trim();
  const country = (scope.countryCode || "").trim();
  if (!city && !country) return memory;
  const canonicals = memory.canonicals.filter((row) => canonicalInDestination(row, scope));
  const ids = new Set(canonicals.map((row) => row.id));
  return {
    canonicals,
    links: memory.links.filter((link) => ids.has(link.canonicalId)),
    hotels: memory.hotels,
  };
}

export type RatehawkNameRow = {
  hid: number;
  name: string;
  city?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

function nameTokens(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((token) => token.length >= 1 && token !== "hotel" && token !== "hotels" && token !== "the");
}

function hayHasToken(hay: string, token: string) {
  if (token.length <= 1) return hay.split(" ").includes(token);
  return hay.includes(token);
}

/** Hôtels RateHawk dont le nom porte les mots demandés, dans la ville ou près du point. */
export function pickRatehawkHotelsByName(
  hotelName: string,
  rows: RatehawkNameRow[],
  scope: DestinationScope = {},
  cap = 8
): number[] {
  const tokens = nameTokens(hotelName);
  if (!tokens.length) return [];
  const city = (scope.city || "").trim();
  const coords = scope.coords ?? null;
  const scored: { hid: number; score: number }[] = [];
  for (const row of rows) {
    if (!Number.isInteger(row.hid) || row.hid < 1) continue;
    const hay = nameTokens(row.name).join(" ");
    if (!tokens.every((token) => hayHasToken(hay, token))) continue;
    const placeOk =
      (!city && !coords) ||
      (city && row.city && (sameCity(row.city, city) || cityMatchKey(row.city) === cityMatchKey(city))) ||
      (coords != null &&
        row.latitude != null &&
        row.longitude != null &&
        (distanceKm(coords, { lat: row.latitude, lng: row.longitude }) ?? 999) <= (scope.radiusKm ?? DESTINATION_MEMORY_RADIUS_KM));
    if (!placeOk) continue;
    let score = tokens.filter((token) => hayHasToken(hay, token)).length * 10;
    if (hay === tokens.join(" ")) score += 40;
    scored.push({ hid: row.hid, score });
  }
  scored.sort((a, b) => b.score - a.score || a.hid - b.hid);
  const seen = new Set<number>();
  const out: number[] = [];
  for (const row of scored) {
    if (seen.has(row.hid)) continue;
    seen.add(row.hid);
    out.push(row.hid);
    if (out.length >= cap) break;
  }
  return out;
}
