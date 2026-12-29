import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import { descriptionFromStruct, roomGroupsOf } from "./desk-content";
import { formatRatehawkDeskImages } from "./desk-photos";
import type { RoomGroupStatic } from "@/lib/crm/ratehawk/display";
import { pickRatehawkHotelsByName, type DestinationScope, type RatehawkNameRow } from "./destination-scope";
import {
  expandInternalDuplicateHids,
  INTERNAL_DUPLICATE_BOX_DEG,
  INTERNAL_DUPLICATE_HID_CAP,
  INTERNAL_DUPLICATE_NEIGHBOR_CAP,
  INTERNAL_DUPLICATE_SEED_CAP,
  parseHotelAddress,
  type RatehawkDuplicatePlace,
} from "./internal-duplicate";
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
      .select("hid, name, address, latitude, longitude, country_code, star_rating, region_name, kind")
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
        kind: typeof row.kind === "string" ? row.kind : null,
      });
    }
  }
  return facts;
}

/**
 * Photos du catalogue, uniquement pour les hid déjà retenus.
 * Une table illisible laisse la recherche continuer sans vignette.
 */
export async function loadRatehawkCatalogImages(hids: number[]): Promise<Map<number, string[]>> {
  const photos = new Map<number, string[]>();
  const unique = [...new Set(hids.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 2000);
  if (!unique.length) return photos;
  let db: ReturnType<typeof createServiceClient>;
  try {
    db = createServiceClient();
  } catch {
    return photos;
  }
  for (let from = 0; from < unique.length; from += 200) {
    const slice = unique.slice(from, from + 200);
    const selected = await db
      .from("crm_ratehawk_hotels")
      .select("hid, images, images_ext, raw_images:raw->images_ext")
      .in("hid", slice);
    const fallback =
      selected.error && /raw_images|images_ext|schema cache/i.test(selected.error.message || "")
        ? await db.from("crm_ratehawk_hotels").select("hid, images, images_ext").in("hid", slice)
        : selected;
    const data = fallback.data;
    if (fallback.error || !data) continue;
    for (const row of data) {
      const hid = Number(row.hid);
      if (!Number.isInteger(hid)) continue;
      const rawImages = "raw_images" in row ? (row as { raw_images?: unknown }).raw_images : null;
      const urls = formatRatehawkDeskImages(row.images, row.images_ext ?? rawImages);
      if (urls.length) photos.set(hid, urls);
    }
  }
  return photos;
}

export type RatehawkCatalogContent = {
  hid: number;
  stars: number | null;
  images: string[];
  description: string;
  roomGroups: RoomGroupStatic[];
};

/**
 * Photos, étoiles, description et groupes de chambres du catalogue.
 * Une table illisible laisse la fiche continuer sans ce contenu.
 */
export async function loadRatehawkCatalogContent(hids: number[]): Promise<Map<number, RatehawkCatalogContent>> {
  const content = new Map<number, RatehawkCatalogContent>();
  const unique = [...new Set(hids.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 40);
  if (!unique.length) return content;
  let db: ReturnType<typeof createServiceClient>;
  try {
    db = createServiceClient();
  } catch {
    return content;
  }
  const selected = await db
    .from("crm_ratehawk_hotels")
    .select("hid, star_rating, images, images_ext, room_groups, description:raw->description_struct, raw_images:raw->images_ext")
    .in("hid", unique);
  const fallback =
    selected.error && /description|raw_images|images_ext|schema cache/i.test(selected.error.message || "")
      ? await db.from("crm_ratehawk_hotels").select("hid, star_rating, images, images_ext, room_groups").in("hid", unique)
      : selected;
  if (fallback.error || !fallback.data) return content;
  for (const row of fallback.data) {
    const hid = Number(row.hid);
    if (!Number.isInteger(hid)) continue;
    const stars = Number(row.star_rating);
    const rawImages = "raw_images" in row ? (row as { raw_images?: unknown }).raw_images : null;
    const descriptionRaw = "description" in row ? (row as { description?: unknown }).description : null;
    content.set(hid, {
      hid,
      stars: Number.isInteger(stars) && stars >= 1 && stars <= 5 ? stars : null,
      images: formatRatehawkDeskImages(row.images, row.images_ext ?? rawImages),
      description: descriptionFromStruct(descriptionRaw),
      roomGroups: roomGroupsOf(row.room_groups),
    });
  }
  return content;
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

function placeOfRow(row: {
  hid?: unknown;
  name?: unknown;
  address?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  region_name?: unknown;
}): RatehawkDuplicatePlace | null {
  const hid = Number(row.hid);
  if (!Number.isInteger(hid) || hid < 1) return null;
  return {
    hid,
    name: typeof row.name === "string" ? row.name : "",
    city: typeof row.region_name === "string" ? row.region_name : "",
    address: typeof row.address === "string" ? row.address : null,
    lat: finite(row.latitude, 90),
    lng: finite(row.longitude, 180),
  };
}

const DUPLICATE_COLUMNS = "hid, name, address, latitude, longitude, region_name";

async function loadRatehawkDuplicatePlaces(
  db: ReturnType<typeof createServiceClient>,
  hids: number[]
): Promise<RatehawkDuplicatePlace[]> {
  const unique = [...new Set(hids.filter((id) => Number.isInteger(id) && id > 0))].slice(0, INTERNAL_DUPLICATE_SEED_CAP);
  if (!unique.length) return [];
  const { data, error } = await db.from("crm_ratehawk_hotels").select(DUPLICATE_COLUMNS).in("hid", unique);
  if (error || !data) return [];
  return data.map(placeOfRow).filter((row): row is RatehawkDuplicatePlace => Boolean(row));
}

async function neighborsOfSeed(
  db: ReturnType<typeof createServiceClient>,
  seed: RatehawkDuplicatePlace
): Promise<RatehawkDuplicatePlace[]> {
  if (seed.lat != null && seed.lng != null) {
    const { data, error } = await db
      .from("crm_ratehawk_hotels")
      .select(DUPLICATE_COLUMNS)
      .gte("latitude", seed.lat - INTERNAL_DUPLICATE_BOX_DEG)
      .lte("latitude", seed.lat + INTERNAL_DUPLICATE_BOX_DEG)
      .gte("longitude", seed.lng - INTERNAL_DUPLICATE_BOX_DEG)
      .lte("longitude", seed.lng + INTERNAL_DUPLICATE_BOX_DEG)
      .neq("hid", seed.hid)
      .limit(INTERNAL_DUPLICATE_NEIGHBOR_CAP);
    if (error || !data) return [];
    return data.map(placeOfRow).filter((row): row is RatehawkDuplicatePlace => Boolean(row));
  }
  const street = parseHotelAddress(seed.address, seed.city)?.street;
  if (!street || !seed.city) return [];
  const needle = likeSafe(street);
  if (needle.length < 3) return [];
  const { data, error } = await db
    .from("crm_ratehawk_hotels")
    .select(DUPLICATE_COLUMNS)
    .eq("region_name", seed.city)
    .ilike("address", `%${needle}%`)
    .neq("hid", seed.hid)
    .limit(INTERNAL_DUPLICATE_NEIGHBOR_CAP);
  if (error || !data) return [];
  return data.map(placeOfRow).filter((row): row is RatehawkDuplicatePlace => Boolean(row));
}

/**
 * Complète les hid trouvés par nom avec leurs doublons internes vérifiés.
 * Lecture seule, bornée aux meilleurs matchs. Une table illisible laisse les hid d’origine.
 */
export async function expandRatehawkHidsWithInternalDuplicates(hids: number[]): Promise<number[]> {
  const seedsWanted = [...new Set(hids.filter((id) => Number.isInteger(id) && id > 0))].slice(0, INTERNAL_DUPLICATE_SEED_CAP);
  const original = [...new Set(hids.filter((id) => Number.isInteger(id) && id > 0))];
  if (!seedsWanted.length) return [];
  let db: ReturnType<typeof createServiceClient>;
  try {
    db = createServiceClient();
  } catch {
    return original;
  }
  try {
    const seeds = await loadRatehawkDuplicatePlaces(db, seedsWanted);
    if (!seeds.length) return original;
    const neighbors: RatehawkDuplicatePlace[] = [];
    for (const seed of seeds) {
      neighbors.push(...(await neighborsOfSeed(db, seed)));
    }
    const expanded = expandInternalDuplicateHids(seeds, neighbors, INTERNAL_DUPLICATE_HID_CAP);
    for (const hid of hids) {
      if (!expanded.includes(hid) && expanded.length < INTERNAL_DUPLICATE_HID_CAP) expanded.push(hid);
    }
    return expanded.length ? expanded : original;
  } catch {
    return original;
  }
}
