import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import type { AgencyDestinationPlace } from "./destination-place";
import { cityMatchKey, citySearchKeys } from "./matching";

export type CatalogCoord = { lat: number; lng: number };

export type CanonicalCityRow = {
  city: string;
  cityKey?: string | null;
  countryCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

export type RatehawkRegionRow = {
  regionId?: number | null;
  regionName: string;
  countryCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  stars?: number | null;
};

export type CatalogDestination = AgencyDestinationPlace & {
  regionId: number | null;
  hotelCount: number;
};

/** Graphies RateHawk ou canoniques d’une même ville, hors liste figée. */
const CATALOG_CITY_ALIASES: Record<string, string[]> = {
  "mexico city": ["mexico city", "ciudad de mexico", "mexico"],
  "ciudad de mexico": ["mexico city", "ciudad de mexico", "mexico"],
};

const MEXICO_CITY_KEYS = new Set(["mexico city", "ciudad de mexico"]);

export function catalogDestinationKeys(query: string) {
  const folded = foldHotelLabel((query.split(",")[0] || query).trim());
  const keys = new Set(citySearchKeys(query));
  for (const alias of CATALOG_CITY_ALIASES[folded] || []) keys.add(alias);
  if (folded) keys.add(folded);
  return [...keys].filter(Boolean);
}

export function catalogRatehawkRegionNames(query: string) {
  const folded = foldHotelLabel((query.split(",")[0] || query).trim());
  const names = new Set<string>([query.trim(), folded, ...catalogDestinationKeys(query)]);
  if (MEXICO_CITY_KEYS.has(folded)) names.add("Mexico");
  return [...names].filter((name) => name.length >= 2);
}

/** Motif LIKE qui accepte Cancun pour Cancún, sans extension unaccent. */
export function accentLooseLike(value: string, prefix = false) {
  const folded = foldHotelLabel(value);
  if (folded.length < 2) return "";
  const loose = folded.replace(/[aeiou]/g, "_");
  return prefix ? `${loose}%` : loose;
}

export function destinationNameAgrees(name: string, query: string) {
  const keys = new Set(catalogDestinationKeys(query));
  const folded = foldHotelLabel(name);
  const matched = cityMatchKey(name);
  if (!folded && !matched) return false;
  if (keys.has(folded) || (matched && keys.has(matched))) return true;
  const want = foldHotelLabel((query.split(",")[0] || query).trim());
  if (MEXICO_CITY_KEYS.has(want) && (folded === "mexico" || matched === "mexico")) return true;
  return false;
}

function finiteCoord(lat: unknown, lng: unknown): CatalogCoord | null {
  const latitude = typeof lat === "number" ? lat : typeof lat === "string" && lat.trim() ? Number(lat) : Number.NaN;
  const longitude = typeof lng === "number" ? lng : typeof lng === "string" && lng.trim() ? Number(lng) : Number.NaN;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { lat: latitude, lng: longitude };
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Centre GPS : médiane des points valides, plus stable qu’une moyenne tirée par un outlier. */
export function destinationCenter(points: Array<{ latitude?: number | null; longitude?: number | null } | CatalogCoord>) {
  const coords: CatalogCoord[] = [];
  for (const point of points) {
    const lat = "lat" in point ? point.lat : point.latitude;
    const lng = "lng" in point ? point.lng : point.longitude;
    const coord = finiteCoord(lat, lng);
    if (coord) coords.push(coord);
  }
  const lat = median(coords.map((row) => row.lat));
  const lng = median(coords.map((row) => row.lng));
  if (lat == null || lng == null) return null;
  return { lat, lng };
}

function countryOf(value?: string | null) {
  const code = (value || "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : "";
}

function preferredCountry(rows: { countryCode?: string | null }[], wanted: string) {
  if (wanted) return wanted;
  const counts = new Map<string, number>();
  for (const row of rows) {
    const code = countryOf(row.countryCode);
    if (!code) continue;
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  let best = "";
  let bestCount = 0;
  for (const [code, count] of counts) {
    if (count > bestCount) {
      best = code;
      bestCount = count;
    }
  }
  return best;
}

function displayCity(query: string, fallback: string) {
  const typed = (query.split(",")[0] || query).trim();
  if (typed) return typed.replace(/\b\w/g, (letter) => letter.toUpperCase());
  return fallback;
}

export function pickCanonicalDestination(
  query: string,
  countryCode: string,
  rows: CanonicalCityRow[]
): CatalogDestination | null {
  const wanted = countryOf(countryCode);
  const matched = rows.filter((row) => {
    const city = (row.city || row.cityKey || "").trim();
    const keyAgrees = Boolean(row.cityKey && destinationNameAgrees(row.cityKey, query));
    if (!city || (!destinationNameAgrees(city, query) && !keyAgrees)) {
      return false;
    }
    const country = countryOf(row.countryCode);
    if (wanted && country && country !== wanted) return false;
    return true;
  });
  if (!matched.length) return null;
  const country = preferredCountry(matched, wanted);
  const scoped = country ? matched.filter((row) => !countryOf(row.countryCode) || countryOf(row.countryCode) === country) : matched;
  const coords = destinationCenter(scoped);
  if (!coords) return null;
  const label = scoped.find((row) => row.city.trim())?.city.trim() || displayCity(query, query);
  return {
    city: label,
    countryCode: country,
    coords,
    ratehawkQuery: label,
    regionId: null,
    hotelCount: scoped.length,
  };
}

export function pickRatehawkDestination(
  query: string,
  countryCode: string,
  rows: RatehawkRegionRow[]
): CatalogDestination | null {
  const wanted = countryOf(countryCode);
  const matched = rows.filter((row) => {
    if (row.stars != null && row.stars < 4) return false;
    if (!destinationNameAgrees(row.regionName, query)) return false;
    const country = countryOf(row.countryCode);
    if (wanted && country && country !== wanted) return false;
    if (MEXICO_CITY_KEYS.has(foldHotelLabel(query)) && foldHotelLabel(row.regionName) === "mexico" && country && country !== "MX") {
      return false;
    }
    return Number.isInteger(row.regionId) && (row.regionId as number) > 0;
  });
  if (!matched.length) return null;
  const groups = new Map<string, RatehawkRegionRow[]>();
  for (const row of matched) {
    const key = `${row.regionId}|${countryOf(row.countryCode)}`;
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }
  let best: RatehawkRegionRow[] = [];
  for (const list of groups.values()) {
    if (list.length > best.length) best = list;
  }
  const country = preferredCountry(best, wanted);
  const coords = destinationCenter(best);
  if (!coords) return null;
  const label = best[0]?.regionName.trim() || displayCity(query, query);
  return {
    city: label,
    countryCode: country,
    coords,
    ratehawkQuery: label,
    regionId: best[0]?.regionId ?? null,
    hotelCount: best.length,
  };
}

export function mergeCatalogDestinations(
  query: string,
  canonical: CatalogDestination | null,
  ratehawk: CatalogDestination | null
): CatalogDestination | null {
  if (!canonical && !ratehawk) return null;
  const city = canonical?.city || ratehawk?.city || displayCity(query, query);
  const countryCode = canonical?.countryCode || ratehawk?.countryCode || "";
  const coords = canonical?.coords || ratehawk?.coords;
  if (!coords) return null;
  return {
    city,
    countryCode,
    coords,
    ratehawkQuery: ratehawk?.ratehawkQuery || city,
    regionId: ratehawk?.regionId ?? null,
    hotelCount: (canonical?.hotelCount || 0) + (ratehawk?.hotelCount || 0),
  };
}

export function catalogDestinationPlace(hit: CatalogDestination): AgencyDestinationPlace {
  return {
    city: hit.city,
    countryCode: hit.countryCode,
    coords: hit.coords,
    ratehawkQuery: hit.ratehawkQuery,
  };
}

export type DeskCityRegionHit = {
  city: string;
  countryCode?: string | null;
  hotelCount?: number;
};

/** Dédoublonne les villes canoniques et les régions RateHawk par ville pliée + pays. */
export function mergeDeskCityHits(canonical: DeskCityRegionHit[], ratehawk: DeskCityRegionHit[]): DeskCityRegionHit[] {
  const merged = new Map<string, DeskCityRegionHit>();
  for (const hit of [...canonical, ...ratehawk]) {
    const city = hit.city.trim();
    if (!city) continue;
    const key = `${foldHotelLabel(city)}|${countryOf(hit.countryCode)}`;
    const current = merged.get(key);
    if (!current) {
      merged.set(key, { city, countryCode: hit.countryCode || null, hotelCount: hit.hotelCount });
      continue;
    }
    merged.set(key, {
      city: current.city || city,
      countryCode: current.countryCode || hit.countryCode || null,
      hotelCount: Math.max(current.hotelCount || 0, hit.hotelCount || 0) || current.hotelCount || hit.hotelCount,
    });
  }
  return [...merged.values()];
}

export function groupRatehawkRegionCities(rows: RatehawkRegionRow[], query: string): DeskCityRegionHit[] {
  const needle = foldHotelLabel(query);
  const counts = new Map<string, DeskCityRegionHit>();
  for (const row of rows) {
    if (row.stars != null && row.stars < 4) continue;
    const city = row.regionName.trim();
    if (!city) continue;
    const folded = foldHotelLabel(city);
    const match = cityMatchKey(city);
    if (!(folded.startsWith(needle) || match.startsWith(needle) || destinationNameAgrees(city, query))) continue;
    const countryCode = countryOf(row.countryCode) || null;
    const key = `${folded}|${countryCode || ""}`;
    const current = counts.get(key);
    counts.set(key, {
      city: current?.city || city,
      countryCode,
      hotelCount: (current?.hotelCount || 0) + 1,
    });
  }
  return [...counts.values()];
}
