import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import {
  catalogDestinationKeys,
  catalogRatehawkRegionNames,
  groupRatehawkRegionCities,
  mergeCatalogDestinations,
  mergeDeskCityHits,
  pickCanonicalDestination,
  pickRatehawkDestination,
  type CanonicalCityRow,
  type CatalogDestination,
  type DeskCityRegionHit,
  type RatehawkRegionRow,
} from "./destination-catalog";
import { resolveAgencyCountry, resolveAgencyDestination } from "./destination-place";

export type DeskSearchQuery = {
  destination?: string;
  hotelName?: string;
  city?: string;
  countryCode?: string;
  coords?: { lat: number; lng: number } | null;
  regionId?: number | null;
};

const CANONICAL_READ = 400;
const RATEHAWK_READ = 800;

function likeSafe(value: string) {
  return value.replace(/[%_\\,().]/g, "").slice(0, 80);
}

function finite(value: unknown) {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function canonicalRowOf(row: Record<string, unknown>): CanonicalCityRow | null {
  const city = typeof row.city === "string" ? row.city.trim() : "";
  const cityKey = typeof row.city_key === "string" ? row.city_key.trim() : "";
  if (!city && !cityKey) return null;
  return {
    city: city || cityKey,
    cityKey: cityKey || null,
    countryCode: typeof row.country_code === "string" ? row.country_code : null,
    latitude: finite(row.latitude),
    longitude: finite(row.longitude),
  };
}

function ratehawkRowOf(row: Record<string, unknown>): RatehawkRegionRow | null {
  const regionName = typeof row.region_name === "string" ? row.region_name.trim() : "";
  const regionId = finite(row.region_id);
  if (!regionName || regionId == null || regionId < 1) return null;
  return {
    regionId,
    regionName,
    countryCode: typeof row.country_code === "string" ? row.country_code : null,
    latitude: finite(row.latitude),
    longitude: finite(row.longitude),
    stars: finite(row.star_rating),
  };
}

async function readCanonicalCityRows(query: string, countryCode: string): Promise<CanonicalCityRow[]> {
  const db = createServiceClient();
  const keys = catalogDestinationKeys(query);
  if (!keys.length) return [];
  let request = db.from("crm_hotels_canonical").select("city, city_key, country_code, latitude, longitude").limit(CANONICAL_READ);
  if (keys.length === 1) request = request.eq("city_key", keys[0]);
  else request = request.in("city_key", keys);
  if (/^[A-Z]{2}$/.test(countryCode)) request = request.eq("country_code", countryCode);
  const { data, error } = await request;
  if (error || !data) return [];
  return data.map((row) => canonicalRowOf(row as Record<string, unknown>)).filter((row): row is CanonicalCityRow => Boolean(row));
}

async function readRatehawkRegionRows(query: string, countryCode: string, prefix: boolean): Promise<RatehawkRegionRow[]> {
  const db = createServiceClient();
  const folded = likeSafe(foldHotelLabel(query));
  if (folded.length >= 2) {
    let named = db
      .from("crm_ratehawk_hotels")
      .select("region_id, region_name, country_code, latitude, longitude, star_rating")
      .ilike("name", `%${folded}%`)
      .gte("star_rating", 4)
      .limit(RATEHAWK_READ);
    if (/^[A-Z]{2}$/.test(countryCode)) named = named.eq("country_code", countryCode);
    const { data } = await named;
    const fromNames = (data || [])
      .map((raw) => ratehawkRowOf(raw as Record<string, unknown>))
      .filter((row): row is RatehawkRegionRow => Boolean(row));
    if (fromNames.length) return fromNames;
  }
  const names = catalogRatehawkRegionNames(query).map(likeSafe).filter((name) => name.length >= 2);
  const patterns = new Set<string>();
  for (const name of names) patterns.add(prefix ? `${name}%` : `${name}%`);
  if (folded.length >= 2) patterns.add(`${folded}%`);
  const pages = await Promise.all(
    [...patterns].slice(0, 3).map(async (pattern) => {
      let request = db
        .from("crm_ratehawk_hotels")
        .select("region_id, region_name, country_code, latitude, longitude, star_rating")
        .ilike("region_name", pattern)
        .gte("star_rating", 4)
        .limit(RATEHAWK_READ);
      if (/^[A-Z]{2}$/.test(countryCode)) request = request.eq("country_code", countryCode);
      const { data, error } = await request;
      if (error || !data) return [] as RatehawkRegionRow[];
      return data.map((raw) => ratehawkRowOf(raw as Record<string, unknown>)).filter((row): row is RatehawkRegionRow => Boolean(row));
    })
  );
  const rows: RatehawkRegionRow[] = [];
  const seen = new Set<string>();
  for (const row of pages.flat()) {
    const key = `${row.regionId}|${row.regionName}|${row.latitude}|${row.longitude}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }
  return rows;
}

/** Ville hors liste figée : référentiel canonique, puis régions RateHawk 4★+. */
export async function resolveCatalogDestination(query: string, countryCode = ""): Promise<CatalogDestination | null> {
  const text = query.replace(/\s+/g, " ").trim();
  if (text.length < 2) return null;
  const country = countryCode.trim().toUpperCase();
  const [canonicalRows, ratehawkRows] = await Promise.all([
    readCanonicalCityRows(text, country).catch(() => [] as CanonicalCityRow[]),
    readRatehawkRegionRows(text, country, false).catch(() => [] as RatehawkRegionRow[]),
  ]);
  return mergeCatalogDestinations(
    text,
    pickCanonicalDestination(text, country, canonicalRows),
    pickRatehawkDestination(text, country, ratehawkRows)
  );
}

export async function readRatehawkSuggestCities(query: string): Promise<DeskCityRegionHit[]> {
  const rows = await readRatehawkRegionRows(query, "", true);
  return groupRatehawkRegionCities(rows, query);
}

export function mergeSuggestCities(canonical: DeskCityRegionHit[], ratehawk: DeskCityRegionHit[]) {
  return mergeDeskCityHits(canonical, ratehawk);
}

function withCatalogPlace<T extends DeskSearchQuery>(query: T, hit: CatalogDestination): T {
  return {
    ...query,
    hotelName: "",
    destination: hit.city,
    city: query.city || hit.city,
    countryCode: query.countryCode || hit.countryCode || undefined,
    coords: query.coords ?? hit.coords,
    regionId: query.regionId ?? hit.regionId,
  };
}

/**
 * Complète une recherche agence quand la liste figée ne connaît pas la ville.
 * Un nom d’hôtel de deux mots (« Mexico City ») redevient une ville s’il est au catalogue.
 */
export async function prepareDeskHotelSearch<T extends DeskSearchQuery>(query: T): Promise<{
  query: T;
  unresolved: boolean;
}> {
  const hotelName = (query.hotelName || "").trim();
  const destination = (query.destination || query.city || "").trim();
  if (hotelName && !destination) {
    const asCity = await resolveCatalogDestination(hotelName, query.countryCode || "");
    if (asCity) return { query: withCatalogPlace(query, asCity), unresolved: false };
    return { query, unresolved: false };
  }
  if (hotelName) return { query, unresolved: false };
  const frozen = resolveAgencyDestination(destination, query.city || "");
  if (frozen) {
    return {
      query: {
        ...query,
        destination: frozen.city,
        city: query.city || frozen.city,
        countryCode: query.countryCode || frozen.countryCode || undefined,
      },
      unresolved: false,
    };
  }
  if (resolveAgencyCountry(destination)) return { query, unresolved: false };
  if (query.coords) return { query, unresolved: false };
  const catalog = destination ? await resolveCatalogDestination(destination, query.countryCode || "") : null;
  if (catalog) return { query: withCatalogPlace(query, catalog), unresolved: false };
  if (destination.length >= 2) return { query, unresolved: true };
  return { query, unresolved: false };
}
