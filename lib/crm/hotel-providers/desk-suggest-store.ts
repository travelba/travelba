import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import {
  buildDeskSuggestions,
  deskQueryTokens,
  type DeskCityHit,
  type DeskHotelHit,
  type DeskSuggestion,
} from "./desk-suggest";
import { mergeSuggestCities, readRatehawkSuggestCities } from "./destination-catalog-store";
import { resolveAgencyCountry } from "./destination-place";
import { cityMatchKey, citySearchKeys } from "./matching";

const HOTEL_READ = 48;
const CITY_READ = 40;
const CACHE_TTL_MS = 30_000;
const CACHE_CAP = 80;

const cache = new Map<string, { at: number; rows: DeskSuggestion[] }>();

function likeSafe(value: string) {
  return value.replace(/[%_\\,().]/g, "").slice(0, 80);
}

function queryTokens(query: string) {
  return deskQueryTokens(likeSafe(query));
}

function finiteStars(value: unknown) {
  const stars = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(stars) && stars >= 1 && stars <= 5 ? stars : null;
}

function canonicalHotelOf(row: Record<string, unknown>): DeskHotelHit | null {
  const id = String(row.id || "");
  const name = typeof row.name === "string" ? row.name : "";
  if (!id || !name) return null;
  return {
    id,
    name,
    city: typeof row.city === "string" ? row.city : "",
    countryCode: typeof row.country_code === "string" ? row.country_code : null,
    stars: finiteStars(row.stars),
    canonical: true,
  };
}

const OFF_KIND_FILTER = '("Apartment","apartment","Apart-hotel","Cottages_and_Houses","Guesthouse","BNB","Hostel","Camping","Glamping","Farm")';

function applyTokens<T extends { ilike: (column: string, value: string) => T }>(query: T, column: string, tokens: string[]) {
  let next = query;
  for (const token of tokens) next = next.ilike(column, `%${token}%`);
  return next;
}

async function readCanonicalHotels(tokens: string[]): Promise<DeskHotelHit[]> {
  const db = createServiceClient();
  const columns = "id, name, name_key, city, country_code, stars";
  const folded = tokens.join(" ");
  const prefix = db.from("crm_hotels_canonical").select(columns).ilike("name_key", `${folded}%`).limit(HOTEL_READ);
  const extra = applyTokens(db.from("crm_hotels_canonical").select(columns), "name_key", tokens).limit(HOTEL_READ);
  const [first, second] = await Promise.all([prefix, extra]);
  const rows = [...(first.data || []), ...(second.data || [])];
  const seen = new Set<string>();
  const hotels: DeskHotelHit[] = [];
  for (const row of rows) {
    const hotel = canonicalHotelOf(row as Record<string, unknown>);
    if (!hotel || seen.has(hotel.id)) continue;
    seen.add(hotel.id);
    hotels.push(hotel);
  }
  return hotels;
}

async function readRatehawkHotels(tokens: string[]): Promise<DeskHotelHit[]> {
  const db = createServiceClient();
  const columns = "hid, name, region_name, country_code, star_rating, kind";
  const folded = tokens.join(" ");
  const prefix = db
    .from("crm_ratehawk_hotels")
    .select(columns)
    .ilike("name", `${folded}%`)
    .gte("star_rating", 4)
    .not("kind", "in", OFF_KIND_FILTER)
    .order("star_rating", { ascending: false })
    .limit(HOTEL_READ);
  const extra = applyTokens(db.from("crm_ratehawk_hotels").select(columns), "name", tokens)
    .gte("star_rating", 4)
    .not("kind", "in", OFF_KIND_FILTER)
    .order("star_rating", { ascending: false })
    .limit(HOTEL_READ);
  const [first, second] = await Promise.all([prefix, extra]);
  const rows = [...(first.data || []), ...(second.data || [])];
  const seen = new Set<string>();
  const hotels: DeskHotelHit[] = [];
  for (const row of rows) {
    const id = String(row.hid || "");
    const name = typeof row.name === "string" ? row.name : "";
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    hotels.push({
      id,
      name,
      city: typeof row.region_name === "string" ? row.region_name : "",
      countryCode: typeof row.country_code === "string" ? row.country_code : null,
      stars: finiteStars(row.star_rating),
      canonical: false,
      kind: typeof row.kind === "string" ? row.kind : null,
    });
  }
  return hotels;
}

async function readLeHotels(tokens: string[]): Promise<DeskHotelHit[]> {
  const db = createServiceClient();
  const query = applyTokens(db.from("crm_le_hotels").select("le_hotel_id, hotel_name, city, country"), "hotel_name", tokens)
    .limit(HOTEL_READ);
  const { data, error } = await query;
  if (error || !data) return [];
  const hotels: DeskHotelHit[] = [];
  for (const row of data) {
    const id = String(row.le_hotel_id || "");
    const name = typeof row.hotel_name === "string" ? row.hotel_name : "";
    if (!id || !name) continue;
    hotels.push({
      id,
      name,
      city: typeof row.city === "string" ? row.city : "",
      countryCode: typeof row.country === "string" && row.country.length === 2 ? row.country.toUpperCase() : null,
      stars: null,
      canonical: false,
    });
  }
  return hotels;
}

function cityStartsWith(city: string, query: string) {
  const needle = foldHotelLabel(query);
  const folded = foldHotelLabel(city);
  const match = cityMatchKey(city);
  const key = cityMatchKey(query);
  return Boolean(needle) && (folded.startsWith(needle) || match.startsWith(needle) || (key && match === key));
}

async function readCanonicalCities(needle: string): Promise<DeskCityHit[]> {
  const db = createServiceClient();
  const keys = citySearchKeys(needle);
  const folded = foldHotelLabel(needle);
  let query = db.from("crm_hotels_canonical").select("city, city_key, country_code").limit(CITY_READ);
  if (keys.length === 1) query = query.eq("city_key", keys[0]);
  else if (keys.length > 1) query = query.in("city_key", keys);
  else query = query.or(`city_key.ilike.${folded}%,city.ilike.${needle}%`);
  const { data, error } = await query;
  if (error || !data) return [];
  const counts = new Map<string, DeskCityHit>();
  for (const row of data) {
    const city = typeof row.city === "string" ? row.city.trim() : "";
    if (!city || !cityStartsWith(city, needle)) continue;
    const countryCode = typeof row.country_code === "string" ? row.country_code : null;
    const key = `${foldHotelLabel(city)}|${countryCode || ""}`;
    if (!counts.has(key)) counts.set(key, { city, countryCode });
  }
  return [...counts.values()];
}

function cached(query: string) {
  const hit = cache.get(query);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(query);
    return null;
  }
  return hit.rows;
}

function remember(query: string, rows: DeskSuggestion[]) {
  cache.set(query, { at: Date.now(), rows });
  if (cache.size <= CACHE_CAP) return;
  const oldest = cache.keys().next().value;
  if (oldest) cache.delete(oldest);
}

/** Suggestions agence : catalogue local seulement, aucun fournisseur, aucun prix. */
export async function loadDeskSuggestions(query: string): Promise<DeskSuggestion[]> {
  const text = query.replace(/\s+/g, " ").trim();
  if (text.length < 2) return [];
  const hit = cached(text.toLowerCase());
  if (hit) return hit;
  const tokens = queryTokens(text);
  if (!tokens.length) return [];
  const country = resolveAgencyCountry(text);
  const hotelQuery = tokens.length >= 2;
  const [canonical, ratehawk, little, cities, ratehawkCities] = await Promise.all([
    country ? Promise.resolve([] as DeskHotelHit[]) : readCanonicalHotels(tokens).catch(() => [] as DeskHotelHit[]),
    country ? Promise.resolve([] as DeskHotelHit[]) : readRatehawkHotels(tokens).catch(() => [] as DeskHotelHit[]),
    country ? Promise.resolve([] as DeskHotelHit[]) : readLeHotels(tokens).catch(() => [] as DeskHotelHit[]),
    country ? Promise.resolve([] as DeskCityHit[]) : readCanonicalCities(text).catch(() => [] as DeskCityHit[]),
    country || hotelQuery
      ? Promise.resolve([] as DeskCityHit[])
      : readRatehawkSuggestCities(text).catch(() => [] as DeskCityHit[]),
  ]);
  const rows = buildDeskSuggestions({
    query: text,
    hotels: [...canonical, ...little, ...ratehawk],
    cities: mergeSuggestCities(cities, ratehawkCities),
  });
  remember(text.toLowerCase(), rows);
  return rows;
}
