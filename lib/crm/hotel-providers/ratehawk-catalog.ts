import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import { pickRatehawkHotelsByName, type DestinationScope, type RatehawkNameRow } from "./destination-scope";
import type { RatehawkListedFact } from "./ratehawk-search";

function finite(value: unknown, limit: number) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(number) || Math.abs(number) > limit) return null;
  return number;
}

/**
 * Nom, adresse et coordonnées du catalogue, par identifiant RateHawk.
 * La sandbox omet souvent le nom : sans cette lecture, la fiche s’appelle « Hôtel ».
 * Une table illisible laisse la recherche continuer.
 */
export async function loadRatehawkCatalogFacts(hids: number[]): Promise<Map<number, RatehawkListedFact>> {
  const facts = new Map<number, RatehawkListedFact>();
  const unique = [...new Set(hids.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 2000);
  if (!unique.length) return facts;
  let db: ReturnType<typeof createServiceClient>;
  try {
    db = createServiceClient();
  } catch {
    return facts;
  }
  for (let from = 0; from < unique.length; from += 200) {
    const slice = unique.slice(from, from + 200);
    const { data, error } = await db
      .from("crm_ratehawk_hotels")
      .select("hid, name, address, latitude, longitude, country_code, star_rating, region_name")
      .in("hid", slice);
    if (error || !data) continue;
    for (const row of data) {
      const hid = Number(row.hid);
      if (!Number.isInteger(hid)) continue;
      const country = typeof row.country_code === "string" ? row.country_code.trim().toUpperCase() : "";
      const stars = Number(row.star_rating);
      facts.set(hid, {
        name: typeof row.name === "string" ? row.name : null,
        address: typeof row.address === "string" ? row.address : null,
        city: typeof row.region_name === "string" ? row.region_name : null,
        latitude: finite(row.latitude, 90),
        longitude: finite(row.longitude, 180),
        countryCode: /^[A-Z]{2}$/.test(country) ? country : null,
        stars: Number.isInteger(stars) && stars >= 1 && stars <= 5 ? stars : null,
      });
    }
  }
  return facts;
}

function likeSafe(value: string) {
  return value.replace(/[%_\\,().]/g, "").slice(0, 80);
}

function nameNeedle(hotelName: string) {
  const folded = likeSafe(hotelName);
  const tokens = folded
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 1 && !/^(hotel|hotels|the|and)$/i.test(token));
  if (tokens.some((token) => token.length < 3)) return folded;
  return tokens.filter((token) => token.length >= 3).sort((a, b) => b.length - a.length)[0] || folded;
}

/**
 * Hid RateHawk dont le nom correspond, sans passer par la fiche canonique.
 * Une table illisible laisse la recherche continuer sans ces identifiants.
 */
export async function lookupRatehawkHotelsByName(
  hotelName: string,
  scope: DestinationScope = {}
): Promise<number[]> {
  const needle = nameNeedle(hotelName);
  if (needle.length < 2) return [];
  let db: ReturnType<typeof createServiceClient>;
  try {
    db = createServiceClient();
  } catch {
    return [];
  }
  const { data, error } = await db
    .from("crm_ratehawk_hotels")
    .select("hid, name, region_name, latitude, longitude")
    .ilike("name", `%${needle}%`)
    .limit(40);
  if (error || !data) return [];
  const rows: RatehawkNameRow[] = data.map((row) => ({
    hid: Number(row.hid),
    name: typeof row.name === "string" ? row.name : "",
    city: typeof row.region_name === "string" ? row.region_name : null,
    latitude: finite(row.latitude, 90),
    longitude: finite(row.longitude, 180),
  }));
  return pickRatehawkHotelsByName(hotelName, rows, scope);
}
