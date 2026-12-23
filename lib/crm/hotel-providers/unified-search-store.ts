import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import { citySearchKeys } from "./matching";
import { DESTINATION_MEMORY_RADIUS_KM, scopeCanonicalMemory } from "./destination-scope";
import { matchCanonicalByName } from "./hotel-name-search";
import type { CanonicalMemory, CanonicalRecord, SupplierLinkRecord } from "./canonical";
import { supplierLinkCanBeStored } from "./unified-search";

const PAGE = 1000;
const CAP = 20_000;
const PROVIDERS = new Set(["little_emperors", "expedia", "ratehawk"]);
const METHODS = new Set(["geo_name", "name_city", "manual", "import"]);
const STATUSES = new Set(["proposed", "confirmed", "rejected"]);

type Row = Record<string, unknown>;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numberOrNull(value: unknown) {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function canonicalOf(row: Row): CanonicalRecord | null {
  const id = text(row.id);
  const name = text(row.name).slice(0, 160);
  if (!id || !name) return null;
  const country = text(row.country_code);
  return {
    id,
    name,
    nameKey: text(row.name_key).slice(0, 180) || name,
    city: text(row.city).slice(0, 80),
    cityKey: text(row.city_key).slice(0, 80),
    countryCode: /^[A-Z]{2}$/.test(country) ? country : null,
    address: text(row.address).slice(0, 240) || null,
    latitude: numberOrNull(row.latitude),
    longitude: numberOrNull(row.longitude),
    stars: numberOrNull(row.stars),
  };
}

function linkOf(row: Row): SupplierLinkRecord | null {
  const provider = text(row.provider);
  const providerHotelId = text(row.provider_hotel_id);
  const canonicalId = text(row.canonical_id);
  const method = text(row.method);
  const status = text(row.status);
  if (!PROVIDERS.has(provider) || !providerHotelId || !canonicalId) return null;
  if (!METHODS.has(method) || !STATUSES.has(status)) return null;
  const confidence = numberOrNull(row.confidence) ?? 0;
  return {
    canonicalId,
    provider: provider as SupplierLinkRecord["provider"],
    providerHotelId: providerHotelId.slice(0, 80),
    providerName: text(row.provider_name).slice(0, 160) || null,
    confidence: Math.min(1, Math.max(0, confidence)),
    method: method as SupplierLinkRecord["method"],
    status: status as SupplierLinkRecord["status"],
  };
}

async function readPages(
  table: string,
  columns: string,
  cityKeys: string[] = []
): Promise<{ rows: Row[]; truncated: boolean }> {
  const db = createServiceClient();
  const rows: Row[] = [];
  for (let from = 0; from < CAP; from += PAGE) {
    let query = db.from(table).select(columns).order("id");
    if (cityKeys.length === 1) query = query.eq("city_key", cityKeys[0]);
    else if (cityKeys.length > 1) query = query.in("city_key", cityKeys);
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data || []) as unknown as Row[];
    rows.push(...page);
    if (page.length < PAGE) return { rows, truncated: false };
  }
  console.error("[hotels] catalogue tronqué", table, rows.length);
  return { rows, truncated: true };
}

function boxDelta(lat: number, radiusKm: number) {
  const latDelta = radiusKm / 111;
  const cos = Math.cos((lat * Math.PI) / 180);
  const lngDelta = radiusKm / (111 * Math.max(0.2, Math.abs(cos)));
  return { latDelta, lngDelta };
}

async function readCanonicalsNear(coords: { lat: number; lng: number }): Promise<{ rows: Row[]; truncated: boolean }> {
  const db = createServiceClient();
  const { latDelta, lngDelta } = boxDelta(coords.lat, DESTINATION_MEMORY_RADIUS_KM);
  const columns = "id, name, name_key, city, city_key, country_code, address, latitude, longitude, stars";
  const rows: Row[] = [];
  for (let from = 0; from < CAP; from += PAGE) {
    const { data, error } = await db
      .from("crm_hotels_canonical")
      .select(columns)
      .gte("latitude", coords.lat - latDelta)
      .lte("latitude", coords.lat + latDelta)
      .gte("longitude", coords.lng - lngDelta)
      .lte("longitude", coords.lng + lngDelta)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data || []) as unknown as Row[];
    rows.push(...page);
    if (page.length < PAGE) return { rows, truncated: false };
  }
  console.error("[hotels] catalogue tronqué", "crm_hotels_canonical", rows.length);
  return { rows, truncated: true };
}

export type CanonicalLoad = CanonicalMemory & { truncated: boolean };

export type CanonicalMemoryScope = {
  city?: string;
  coords?: { lat: number; lng: number } | null;
  hotelName?: string;
  countryCode?: string;
};

async function readCanonicalsByCountry(countryCode: string): Promise<{ rows: Row[]; truncated: boolean }> {
  const db = createServiceClient();
  const columns = "id, name, name_key, city, city_key, country_code, address, latitude, longitude, stars";
  const rows: Row[] = [];
  for (let from = 0; from < CAP; from += PAGE) {
    const { data, error } = await db
      .from("crm_hotels_canonical")
      .select(columns)
      .eq("country_code", countryCode)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data || []) as unknown as Row[];
    rows.push(...page);
    if (page.length < PAGE) return { rows, truncated: false };
  }
  console.error("[hotels] catalogue tronqué", "crm_hotels_canonical", rows.length);
  return { rows, truncated: true };
}

async function memoryFromCanonicals(
  canonicals: CanonicalRecord[],
  truncated: boolean,
  scopedCity: boolean
): Promise<CanonicalLoad> {
  const linkPage = scopedCity
    ? await readLinksFor(canonicals.map((row) => row.id))
    : await readPages("crm_hotel_supplier_links", "canonical_id, provider, provider_hotel_id, provider_name, confidence, method, status");
  const links = linkPage.rows.map(linkOf).filter((row): row is SupplierLinkRecord => Boolean(row));
  return {
    canonicals,
    links,
    hotels: [],
    truncated: truncated || linkPage.truncated,
  };
}

/**
 * Fiches et liens déjà écrits. Une ville limite la lecture à cette ville.
 * Si la graphie ne trouve rien, le point GPS ou le référentiel entier reprend.
 * Une table absente remonte : la recherche continue sans eux.
 * Le plafond, s’il est atteint, est journalisé et signalé.
 */
export async function loadCanonicalMemory(scope?: CanonicalMemoryScope): Promise<CanonicalLoad> {
  const city = (scope?.city || "").trim();
  const countryCode = (scope?.countryCode || "").trim().toUpperCase();
  const cityKeys = city ? citySearchKeys(city) : [];
  const hotelName = (scope?.hotelName || "").trim();
  const coords =
    scope?.coords && Number.isFinite(scope.coords.lat) && Number.isFinite(scope.coords.lng) ? scope.coords : null;
  if (/^[A-Z]{2}$/.test(countryCode) && !cityKeys.length) {
    const countryPage = await readCanonicalsByCountry(countryCode);
    const canonicals = countryPage.rows.map(canonicalOf).filter((row): row is CanonicalRecord => Boolean(row));
    return memoryFromCanonicals(canonicals, countryPage.truncated, true);
  }
  const canonicalPage = await readPages(
    "crm_hotels_canonical",
    "id, name, name_key, city, city_key, country_code, address, latitude, longitude, stars",
    cityKeys
  );
  let canonicals = canonicalPage.rows.map(canonicalOf).filter((row): row is CanonicalRecord => Boolean(row));
  let truncated = canonicalPage.truncated;
  const nameMiss = Boolean(hotelName) && !matchCanonicalByName(hotelName, canonicals, city, coords).length;
  const needsFallback = Boolean(cityKeys.length) && (canonicals.length === 0 || nameMiss);
  if (needsFallback) {
    if (coords) {
      const near = await readCanonicalsNear(coords);
      const nearby = near.rows.map(canonicalOf).filter((row): row is CanonicalRecord => Boolean(row));
      const merged = new Map(canonicals.map((row) => [row.id, row]));
      for (const row of nearby) merged.set(row.id, row);
      canonicals = [...merged.values()];
      truncated = truncated || near.truncated;
    } else {
      const all = await readPages(
        "crm_hotels_canonical",
        "id, name, name_key, city, city_key, country_code, address, latitude, longitude, stars"
      );
      canonicals = all.rows.map(canonicalOf).filter((row): row is CanonicalRecord => Boolean(row));
      truncated = all.truncated;
    }
    const scoped = scopeCanonicalMemory(
      { canonicals, links: [], hotels: [] },
      { city, coords }
    );
    canonicals = scoped.canonicals;
  }
  return memoryFromCanonicals(canonicals, truncated, Boolean(cityKeys.length));
}

async function readLinksFor(canonicalIds: string[]): Promise<{ rows: Row[]; truncated: boolean }> {
  if (!canonicalIds.length) return { rows: [], truncated: false };
  const db = createServiceClient();
  const rows: Row[] = [];
  const columns = "canonical_id, provider, provider_hotel_id, provider_name, confidence, method, status";
  for (let from = 0; from < canonicalIds.length && rows.length < CAP; from += 200) {
    const slice = canonicalIds.slice(from, from + 200);
    const { data, error } = await db.from("crm_hotel_supplier_links").select(columns).in("canonical_id", slice);
    if (error) throw new Error(error.message);
    rows.push(...((data || []) as unknown as Row[]));
  }
  const truncated = rows.length >= CAP;
  if (truncated) console.error("[hotels] catalogue tronqué", "crm_hotel_supplier_links", rows.length);
  return { rows: rows.slice(0, CAP), truncated };
}

/**
 * Consigne un lien proposed, ou confirmé, vers une fiche déjà en base.
 * Un lien rejeté, confirmé ou déjà proposed n’est pas réécrit.
 */
export async function persistSupplierLinks(links: SupplierLinkRecord[]) {
  const writable = links.filter(supplierLinkCanBeStored);
  if (!writable.length) return;
  const db = createServiceClient();
  for (const link of writable) {
    const { data: existing, error: readError } = await db
      .from("crm_hotel_supplier_links")
      .select("id, status")
      .eq("provider", link.provider)
      .eq("provider_hotel_id", link.providerHotelId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (existing) continue;
    const { error } = await db.from("crm_hotel_supplier_links").insert({
      canonical_id: link.canonicalId,
      provider: link.provider,
      provider_hotel_id: link.providerHotelId,
      provider_name: link.providerName,
      confidence: link.confidence,
      method: link.method,
      status: link.status,
    });
    if (error) throw new Error(error.message);
  }
}
