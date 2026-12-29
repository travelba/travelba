import "server-only";

import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import type { EtgCall } from "@/lib/crm/ratehawk/client";
import {
  RatehawkConfigError,
  loadRatehawkConfig,
  ratehawkSearchEnabled,
  ratehawkSearchTimeoutSeconds,
  type RatehawkConfig,
} from "@/lib/crm/ratehawk/config";
import { agencyHotelName, isTechnicalHotelName, publicHotelName } from "@/lib/crm/ratehawk/display";
import { RATEHAWK_LIMITS } from "@/lib/crm/ratehawk/limits";
import {
  callFailed,
  hotelPage,
  searchGeo,
  searchHids,
  searchRegion,
  type HotelCard,
  type SearchInput,
} from "@/lib/crm/ratehawk/search";
import { resolveCanonical, type CanonicalMemory, type CatalogHotel } from "./canonical";
import { rateFromShownRate, sortRatesByNet } from "./rates";
import { PRECISE_HOTEL_CAP } from "./search-bounds";
import type { NormalizedRate } from "./types";

/** Tous les tarifs de la réponse. L’écran et la certification restent à 2. */
export const RATEHAWK_ADAPTER_RATE_LIMIT = Number.POSITIVE_INFINITY;

export type RatehawkListedFact = {
  name?: string | null;
  address?: string | null;
  stars?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  countryCode?: string | null;
  city?: string | null;
  kind?: string | null;
};

export type RatehawkAdapterQuery = {
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  city?: string;
  countryCode?: string | null;
  residency?: string;
  currency?: string;
  regionId?: number | null;
  coords?: { lat: number; lng: number } | null;
  radius?: number | null;
  hids?: number[];
  memory?: CanonicalMemory;
  signal?: AbortSignal;
  facts?: ReadonlyMap<number, RatehawkListedFact>;
  /** Plafond de tarifs par hôtel. Absent : tous les tarifs. */
  rateLimit?: number;
  /** Plafond d’hôtels gardés, après priorité aux identifiants demandés. */
  hotelCap?: number;
};

export type RatehawkSearchPost = (
  path: string,
  body: unknown,
  timeoutMs: number,
  partnerOrderId?: string | null,
  config?: RatehawkConfig
) => Promise<EtgCall>;

export type RatehawkAdapterDeps = {
  enabled?: () => boolean;
  config?: RatehawkConfig;
  timeoutSeconds?: number;
  post?: RatehawkSearchPost;
  /** Catalogue crm_ratehawk_hotels. La sandbox ne renvoie pas le nom. */
  loadCatalogFacts?: (hids: number[]) => Promise<Map<number, RatehawkListedFact>>;
};

export type RatehawkAdapterResult =
  | { ok: true; enabled: boolean; rates: NormalizedRate[]; memory: CanonicalMemory }
  | { ok: false; error: string };

const GEO_RADIUS = 5_000;

function blankMemory(): CanonicalMemory {
  return { canonicals: [], links: [], hotels: [] };
}

function timeoutOf(value: number | undefined) {
  if (value == null || !Number.isFinite(value)) return ratehawkSearchTimeoutSeconds();
  return Math.min(100, Math.max(1, Math.trunc(value)));
}

function residencyOf(value: string | undefined) {
  const code = (value || "fr").trim().toLowerCase();
  return /^[a-z]{2}$/.test(code) ? code : "fr";
}

function coordsOf(value: { lat: number; lng: number } | null | undefined) {
  if (!value || !Number.isFinite(value.lat) || !Number.isFinite(value.lng)) return null;
  if (Math.abs(value.lat) > 90 || Math.abs(value.lng) > 180) return null;
  return value;
}

function radiusOf(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return GEO_RADIUS;
  return Math.min(70_000, Math.max(1, Math.trunc(value)));
}

function hidChunks(hids: number[] | undefined) {
  const unique: number[] = [];
  const seen = new Set<number>();
  for (const hid of hids || []) {
    if (!Number.isInteger(hid) || hid < 1 || seen.has(hid)) continue;
    seen.add(hid);
    unique.push(hid);
  }
  const chunks: number[][] = [];
  const size = RATEHAWK_LIMITS.maxHids;
  for (let index = 0; index < unique.length; index += size) chunks.push(unique.slice(index, index + size));
  return chunks;
}

function finiteCoord(value: unknown, limit: number) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(number) || Math.abs(number) > limit) return null;
  return number;
}

function listedFacts(data: unknown) {
  const root = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  const hotels = Array.isArray(root?.hotels) ? root.hotels : Array.isArray(data) ? data : root?.hid ? [root] : [];
  const facts = new Map<number, RatehawkListedFact>();
  for (const hotel of hotels) {
    if (!hotel || typeof hotel !== "object") continue;
    const row = hotel as Record<string, unknown>;
    const hid = Number(row.hid);
    if (!Number.isInteger(hid)) continue;
    const stars = Number(row.star_rating);
    const country = typeof row.country_code === "string" ? row.country_code.trim().toUpperCase() : "";
    facts.set(hid, {
      name: typeof row.name === "string" ? row.name : null,
      address: typeof row.address === "string" ? row.address : null,
      stars: Number.isInteger(stars) && stars >= 1 && stars <= 5 ? stars : null,
      latitude: finiteCoord(row.latitude, 90),
      longitude: finiteCoord(row.longitude, 180),
      countryCode: /^[A-Z]{2}$/.test(country) ? country : null,
    });
  }
  return facts;
}

function failureOf(call: EtgCall): RatehawkAdapterResult | null {
  if (!callFailed(call)) return null;
  if (call.httpStatus === 0 || call.error === "timeout") return { ok: false, error: "RateHawk n’a pas répondu à temps." };
  const code = call.error && /^[a-z0-9_]{1,48}$/.test(call.error) ? ` (${call.error})` : "";
  return { ok: false, error: `La recherche RateHawk a échoué.${code}` };
}

function countryOf(value: string | null | undefined) {
  const code = (value || "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

function linkedHotelName(memory: CanonicalMemory, hid: number) {
  const id = String(hid);
  const link = memory.links.find((row) => row.provider === "ratehawk" && row.providerHotelId === id && row.status !== "rejected");
  if (!link) return null;
  if (link.providerName && link.providerName.trim()) return link.providerName;
  const canonical = memory.canonicals.find((row) => row.id === link.canonicalId);
  return canonical?.name || null;
}

function mapHotels(
  hotels: HotelCard[],
  listed: Map<number, RatehawkListedFact>,
  input: RatehawkAdapterQuery,
  memory: CanonicalMemory
) {
  let current = memory;
  const rates: NormalizedRate[] = [];
  for (const hotel of hotels) {
    const extra = input.facts?.get(hotel.hid);
    const fromList = listed.get(hotel.hid);
    const resolvedName = agencyHotelName({
      stored: extra?.name || fromList?.name,
      linked: linkedHotelName(current, hotel.hid),
      live: hotel.name,
      slug: hotel.slug,
      hid: hotel.hid,
    });
    if (!resolvedName && input.rateLimit != null) continue;
    const name = resolvedName || publicHotelName(extra?.name || fromList?.name, hotel.name, hotel.hid);
    const latitude = extra?.latitude ?? fromList?.latitude ?? null;
    const longitude = extra?.longitude ?? fromList?.longitude ?? null;
    const city = (extra?.city || input.city || "").trim();
    const country = countryOf(extra?.countryCode) || countryOf(fromList?.countryCode) || countryOf(input.countryCode);
    const address = extra?.address || fromList?.address || hotel.address;
    const stars = extra?.stars ?? fromList?.stars ?? hotel.star_rating;
    const mapped: NormalizedRate[] = [];
    for (const rate of hotel.rates) {
      const row = rateFromShownRate(rate, {
        hotelId: String(hotel.hid),
        name,
        city,
        country: country || undefined,
        stars,
        address,
        coords: latitude != null && longitude != null ? { lat: latitude, lng: longitude } : null,
        images: rate.room_images.length ? rate.room_images : hotel.images.slice(0, 1),
        checkIn: input.checkIn,
        checkOut: input.checkOut,
      });
      if (row) mapped.push(row);
    }
    if (!mapped.length) continue;
    const catalog: CatalogHotel = {
      supplier: "ratehawk",
      id: String(hotel.hid),
      name,
      city,
      countryCode: country,
      address,
      latitude,
      longitude,
      stars,
    };
    const resolved = resolveCanonical("ratehawk", catalog.id, current, catalog);
    current = resolved.memory;
    const canonicalId = resolved.resolution.ok ? resolved.resolution.canonical.id : null;
    for (const rate of mapped) rates.push({ ...rate, canonicalId });
  }
  return { rates: sortRatesByNet(rates), memory: current };
}

type Found =
  | { ok: true; hotels: HotelCard[]; raw: Map<number, RatehawkListedFact> }
  | { ok: false; error: string };

function rateLimitOf(value: number | undefined) {
  if (value == null || !Number.isFinite(value)) return RATEHAWK_ADAPTER_RATE_LIMIT;
  return Math.max(1, Math.trunc(value));
}

/** Les identifiants demandés passent devant. Le plafond, s’il est posé, coupe ensuite. */
export function limitRatehawkCards(hotels: HotelCard[], priority: number[] | undefined, cap: number | undefined) {
  if (!priority?.length && cap == null) return hotels;
  const rank = new Map((priority || []).map((id, index) => [id, index]));
  const sorted = [...hotels].sort((a, b) => {
    const left = rank.get(a.hid);
    const right = rank.get(b.hid);
    if (left == null && right == null) return 0;
    if (left == null) return 1;
    if (right == null) return -1;
    return left - right;
  });
  return cap != null ? sorted.slice(0, Math.max(0, cap)) : sorted;
}

/**
 * Un à trois hôtels, sans plafond de ville : hotelpage, tous les tarifs.
 * Les appels partent ensemble, trois au plus, sous les 60 demandes par minute.
 * Au-delà, la liste serp reste.
 */
function preciseHids(hids: number[] | undefined, rateLimit: number | undefined) {
  if (rateLimit != null && Number.isFinite(rateLimit)) return null;
  const unique = hidChunks(hids).flat();
  if (!unique.length || unique.length > PRECISE_HOTEL_CAP) return null;
  return unique;
}

async function searchHotelPages(
  input: RatehawkAdapterQuery,
  body: SearchInput,
  config: RatehawkConfig,
  post: RatehawkSearchPost | undefined,
  hids: number[]
): Promise<Found> {
  const pages = await Promise.all(
    hids.map((hid) =>
      post
        ? hotelPage(body, hid, config, [], RATEHAWK_ADAPTER_RATE_LIMIT, post)
        : hotelPage(body, hid, config, [], RATEHAWK_ADAPTER_RATE_LIMIT)
    )
  );
  const hotels: HotelCard[] = [];
  const raw = new Map<number, RatehawkListedFact>();
  for (const found of pages) {
    const failed = failureOf(found.call);
    if (failed && !failed.ok) return failed;
    if (found.hotel) hotels.push(found.hotel);
    for (const [hid, fact] of listedFacts(found.call.data)) raw.set(hid, fact);
  }
  return { ok: true, hotels: limitRatehawkCards(hotels, input.hids, input.hotelCap), raw };
}

async function runSearch(
  input: RatehawkAdapterQuery,
  body: SearchInput,
  config: RatehawkConfig,
  post: RatehawkSearchPost | undefined
): Promise<Found> {
  const limit = rateLimitOf(input.rateLimit);
  const precise = preciseHids(input.hids, input.rateLimit);
  if (precise) return searchHotelPages(input, body, config, post, precise);
  const chunks = hidChunks(input.hids);
  if (chunks.length) {
    const hotels: HotelCard[] = [];
    const raw = new Map<number, RatehawkListedFact>();
    let error: Found | null = null;
    for (const slice of chunks) {
      const found = post
        ? await searchHids(body, slice, config, limit, post)
        : await searchHids(body, slice, config, limit);
      const failed = failureOf(found.call);
      if (failed && !failed.ok) {
        error = failed;
        continue;
      }
      hotels.push(...found.hotels);
      for (const [hid, fact] of listedFacts(found.call.data)) raw.set(hid, fact);
    }
    if (!hotels.length && error && !error.ok) return error;
    return { ok: true, hotels: limitRatehawkCards(hotels, input.hids, input.hotelCap), raw };
  }
  if (Number.isInteger(input.regionId) && (input.regionId as number) > 0) {
    const regionId = input.regionId as number;
    const found = post
      ? await searchRegion(body, regionId, config, limit, post)
      : await searchRegion(body, regionId, config, limit);
    const failed = failureOf(found.call);
    if (failed && !failed.ok) return failed;
    return { ok: true, hotels: limitRatehawkCards(found.hotels, undefined, input.hotelCap), raw: listedFacts(found.call.data) };
  }
  const coords = coordsOf(input.coords);
  if (!coords) return { ok: false, error: "Recherche incomplète." };
  const found = post
    ? await searchGeo(body, coords.lat, coords.lng, radiusOf(input.radius), config, limit, post)
    : await searchGeo(body, coords.lat, coords.lng, radiusOf(input.radius), config, limit);
  const failed = failureOf(found.call);
  if (failed && !failed.ok) return failed;
  return { ok: true, hotels: limitRatehawkCards(found.hotels, undefined, input.hotelCap), raw: listedFacts(found.call.data) };
}

function usableName(value: string | null | undefined, hid: number) {
  const name = (value || "").trim();
  return name && !isTechnicalHotelName(name, hid) ? name : "";
}

/** Le catalogue comble le nom absent. Un fait déjà fourni, s’il a un nom, reste prioritaire. */
async function catalogFacts(
  hids: number[],
  given: ReadonlyMap<number, RatehawkListedFact> | undefined,
  load: RatehawkAdapterDeps["loadCatalogFacts"]
) {
  if (!load) return given;
  let loaded = new Map<number, RatehawkListedFact>();
  try {
    loaded = await load(hids);
  } catch {
    return given;
  }
  const merged = new Map(loaded);
  for (const [hid, fact] of given || []) {
    const prev = merged.get(hid);
    merged.set(hid, {
      name: usableName(fact.name, hid) || prev?.name || fact.name,
      address: fact.address || prev?.address,
      city: fact.city || prev?.city,
      latitude: fact.latitude ?? prev?.latitude,
      longitude: fact.longitude ?? prev?.longitude,
      countryCode: fact.countryCode || prev?.countryCode,
      stars: fact.stars ?? prev?.stars,
      kind: fact.kind || prev?.kind,
    });
  }
  return merged;
}

/**
 * Tous les tarifs RateHawk d’une recherche région, géo ou liste d’hôtels.
 * Coupé tant que RATEHAWK_SEARCH_ENABLED n’est pas 1. Une erreur ETG est un échec, pas une exception.
 * Aucune pré-réservation.
 */
export async function searchRatehawkRates(
  input: RatehawkAdapterQuery,
  deps: RatehawkAdapterDeps = {}
): Promise<RatehawkAdapterResult> {
  const memory = input.memory ?? blankMemory();
  const enabled = deps.enabled ? deps.enabled() : ratehawkSearchEnabled();
  if (!enabled) return { ok: true, enabled: false, rates: [], memory };
  let config: RatehawkConfig;
  try {
    config = deps.config ?? loadRatehawkConfig();
  } catch (err) {
    if (err instanceof RatehawkConfigError) return { ok: false, error: err.message };
    return { ok: false, error: "RateHawk n’est pas configuré." };
  }
  if (!input.checkIn || !input.checkOut || !Array.isArray(input.rooms) || input.rooms.length < 1) {
    return { ok: false, error: "Recherche incomplète." };
  }
  const body: SearchInput = {
    checkin: input.checkIn,
    checkout: input.checkOut,
    residency: residencyOf(input.residency),
    guests: input.rooms.map((room) => ({
      adults: room.adults,
      children: room.children.map((child) => child.age),
    })),
    currency: (input.currency || config.currency || "EUR").toUpperCase(),
    timeout: timeoutOf(deps.timeoutSeconds),
  };
  try {
    const found = await runSearch(input, body, config, deps.post);
    if (!found.ok) return found;
    const hids = found.hotels.map((hotel) => hotel.hid).slice(0, 300);
    const facts = input.signal?.aborted
      ? input.facts
      : await catalogFacts(hids, input.facts, deps.loadCatalogFacts);
    const mapped = mapHotels(found.hotels, found.raw, { ...input, facts }, memory);
    return { ok: true, enabled: true, rates: mapped.rates, memory: mapped.memory };
  } catch {
    return { ok: false, error: "La recherche RateHawk a échoué." };
  }
}
