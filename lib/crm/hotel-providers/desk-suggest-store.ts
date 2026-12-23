import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import {
  buildDeskSuggestions,
  type DeskCityHit,
  type DeskHotelHit,
  type DeskSuggestion,
} from "./desk-suggest";
import { resolveAgencyCountry } from "./destination-place";
import { cityMatchKey, citySearchKeys } from "./matching";

const HOTEL_READ = 12;
const CITY_READ = 40;

function likeSafe(value: string) {
  return value.replace(/[%_\\,().]/g, "").slice(0, 80);
}

function nameNeedle(query: string) {
  const folded = likeSafe(query);
  const tokens = folded
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !/^(hotel|hotels|the|and|le|la|les)$/i.test(token));
  return tokens.sort((a, b) => b.length - a.length)[0] || folded;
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

async function readCanonicalHotels(needle: string): Promise<DeskHotelHit[]> {
  const db = createServiceClient();
  const folded = foldHotelLabel(needle);
  const columns = "id, name, name_key, city, country_code, stars";
  const [prefix, extra] = await Promise.all([
    db.from("crm_hotels_canonical").select(columns).ilike("name_key", `${folded}%`).limit(HOTEL_READ),
    db.from("crm_hotels_canonical").select(columns).or(`name_key.ilike.%${folded}%,name.ilike.%${needle}%`).limit(HOTEL_READ),
  ]);
  const rows = [...(prefix.data || []), ...(extra.data || [])];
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

async function readRatehawkHotels(needle: string): Promise<DeskHotelHit[]> {
  const db = createServiceClient();
  const columns = "hid, name, region_name, country_code, star_rating";
  const [prefix, extra] = await Promise.all([
    db.from("crm_ratehawk_hotels").select(columns).ilike("name", `${needle}%`).limit(HOTEL_READ),
    db.from("crm_ratehawk_hotels").select(columns).ilike("name", `%${needle}%`).limit(HOTEL_READ),
  ]);
  const rows = [...(prefix.data || []), ...(extra.data || [])];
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

/** Suggestions agence : catalogue local seulement, aucun fournisseur, aucun prix. */
export async function loadDeskSuggestions(query: string): Promise<DeskSuggestion[]> {
  const text = query.replace(/\s+/g, " ").trim();
  if (text.length < 2) return [];
  const needle = nameNeedle(text);
  if (needle.length < 2) return [];
  const country = resolveAgencyCountry(text);
  const [canonical, ratehawk, cities] = await Promise.all([
    country ? Promise.resolve([] as DeskHotelHit[]) : readCanonicalHotels(needle).catch(() => [] as DeskHotelHit[]),
    country ? Promise.resolve([] as DeskHotelHit[]) : readRatehawkHotels(needle).catch(() => [] as DeskHotelHit[]),
    country ? Promise.resolve([] as DeskCityHit[]) : readCanonicalCities(text).catch(() => [] as DeskCityHit[]),
  ]);
  return buildDeskSuggestions({
    query: text,
    hotels: [...canonical, ...ratehawk],
    cities,
  });
}
