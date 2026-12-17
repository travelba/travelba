import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { hotelNameScore } from "@/lib/crm/hotel-providers/matching";
import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import { eanGet, expediaFailureCode } from "./client";
import { parseExpediaContent, parseExpediaRegions, type ExpediaPropertyContent } from "./content-parse";
import { loadExpediaConfig, type ExpediaSalesChannel } from "./config";
import { applyExpediaProfile, profileForSearch, type ExpediaProfile } from "./profiles";
import { normalizeExpediaProperty } from "./normalize";
import type { NormalizedRate } from "@/lib/crm/hotel-providers/types";

/** Région, disponibilités, puis contenu. 12 s coupait l’appel avant la réponse de test.ean.com. */
export const EXPEDIA_SEARCH_BUDGET_MS = 32_000;

/** Plafond Rapid : au-delà, l’appel est refusé. */
export const EXPEDIA_PROPERTY_BATCH = 250;

type RegionHit = { id: string; propertyIds: string[] };

const regionCache = new Map<string, RegionHit>();

export function chunkPropertyIds(ids: string[], size = EXPEDIA_PROPERTY_BATCH) {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  const chunks: string[][] = [];
  const step = Math.max(1, size);
  for (let index = 0; index < unique.length; index += step) chunks.push(unique.slice(index, index + step));
  return chunks;
}

function occupancyToken(room: HotelRoomOccupancy) {
  const ages = room.children.map((child) => child.age).filter((age) => Number.isInteger(age) && age >= 0);
  ages.sort((a, b) => a - b);
  return ages.length ? `${room.adults}-${ages.join(",")}` : String(room.adults);
}

function repeated(query: URLSearchParams, key: string, values: string[]) {
  for (const value of values) query.append(key, value);
}

async function cityRegionId(input: {
  coords: { lat: number; lng: number };
  place: string;
  customerIp: string | null;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs: number;
}) {
  const cacheKey = `${input.coords.lat.toFixed(2)}|${input.coords.lng.toFixed(2)}|${foldHotelLabel(input.place)}`;
  const cached = regionCache.get(cacheKey);
  if (cached) return cached;
  const query = new URLSearchParams();
  repeated(query, "include", ["details"]);
  query.set("language", "fr-FR");
  query.set("supply_source", "expedia");
  query.set("type", "city");
  query.set("limit", "5");
  query.set("area", `25,${input.coords.lat.toFixed(5)},${input.coords.lng.toFixed(5)}`);
  const { data } = await eanGet("/regions", query, {
    customerIp: input.customerIp,
    signal: input.signal,
    fetchImpl: input.fetchImpl,
    timeoutMs: input.timeoutMs,
  });
  const regions = parseExpediaRegions(data).filter((region) => region.type === "city" || !region.type);
  if (!regions.length) return null;
  const needle = foldHotelLabel(input.place);
  const named = regions.find((region) => {
    const name = foldHotelLabel(region.name);
    return needle && (name === needle || name.includes(needle) || needle.includes(name));
  });
  const picked = named || regions[0];
  const detail = new URLSearchParams();
  detail.set("language", "fr-FR");
  detail.set("include", "property_ids");
  const { data: full } = await eanGet(`/regions/${picked.id}`, detail, {
    customerIp: input.customerIp,
    signal: input.signal,
    fetchImpl: input.fetchImpl,
    timeoutMs: input.timeoutMs,
  });
  const detailed = parseExpediaRegions(full).find((region) => region.id === picked.id) || parseExpediaRegions(full)[0];
  const hit = { id: picked.id, propertyIds: detailed?.propertyIds.length ? detailed.propertyIds : picked.propertyIds };
  if (!hit.propertyIds.length && full && typeof full === "object") {
    const raw = (full as { property_ids?: unknown }).property_ids;
    const sample = Array.isArray(raw) && typeof raw[0] === "string" ? raw[0] : "";
    const marks = sample.replace(/[A-Za-z0-9]/g, "");
    console.error("[expedia] region", hit.id, "sans property_id", sample.length, JSON.stringify(marks.slice(0, 24)));
  }
  regionCache.set(cacheKey, hit);
  return hit;
}

async function neighborhoodPropertyIds(input: {
  coords: { lat: number; lng: number };
  customerIp: string | null;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs: number;
}) {
  const query = new URLSearchParams();
  repeated(query, "include", ["details"]);
  query.set("language", "fr-FR");
  query.set("supply_source", "expedia");
  query.set("type", "neighborhood");
  query.set("limit", "10");
  query.set("area", `3,${input.coords.lat.toFixed(5)},${input.coords.lng.toFixed(5)}`);
  const { data } = await eanGet("/regions", query, {
    customerIp: input.customerIp,
    signal: input.signal,
    fetchImpl: input.fetchImpl,
    timeoutMs: input.timeoutMs,
  });
  const regions = parseExpediaRegions(data).filter((region) => region.id).slice(0, 1);
  const ids: string[] = [];
  for (const region of regions) {
    if (region.propertyIds.length) {
      ids.push(...region.propertyIds);
      continue;
    }
    const detail = new URLSearchParams();
    detail.set("language", "fr-FR");
    detail.set("include", "property_ids");
    const { data: full } = await eanGet(`/regions/${region.id}`, detail, {
      customerIp: input.customerIp,
      signal: input.signal,
      fetchImpl: input.fetchImpl,
      timeoutMs: Math.min(4_000, input.timeoutMs),
    });
    const parsed = parseExpediaRegions(full).find((row) => row.id === region.id) || parseExpediaRegions(full)[0];
    if (parsed) ids.push(...parsed.propertyIds);
  }
  return [...new Set(ids)].slice(0, 500);
}

async function propertyContent(
  ids: string[],
  customerIp: string | null,
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch | undefined,
  timeoutMs: number,
) {
  const content = new Map<string, ExpediaPropertyContent>();
  const batches = chunkPropertyIds(ids).slice(0, 1);
  for (const batch of batches) {
    const query = new URLSearchParams();
    query.set("language", "fr-FR");
    query.set("supply_source", "expedia");
    repeated(query, "property_id", batch);
    const { data } = await eanGet("/properties/content", query, {
      customerIp,
      signal,
      fetchImpl,
      timeoutMs,
    });
    for (const row of parseExpediaContent(data)) content.set(row.propertyId, row);
  }
  return content;
}

export function prefetchExpediaRegion(input: {
  coords: { lat: number; lng: number };
  place: string;
  customerIp: string | null;
  fetchImpl?: typeof fetch;
}) {
  void cityRegionId({ ...input, timeoutMs: 8_000 }).catch((err) => {
    console.error("[expedia] region", expediaFailureCode(err));
  });
}

export async function searchExpediaRates(input: {
  destination: string;
  city: string;
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  salesChannel: ExpediaSalesChannel;
  profile?: ExpediaProfile;
  customerIp: string | null;
  coords: { lat: number; lng: number } | null;
  /** Un ou quelques hôtels, sans passer par la région. */
  propertyIds?: string[];
  preferNames?: string[];
  onlyPreferred?: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<NormalizedRate[]> {
  const directIds = (input.propertyIds || []).map((id) => id.trim()).filter((id) => /^\d{4,12}$/.test(id)).slice(0, 3);
  if (!directIds.length && !input.coords) return [];
  const config = loadExpediaConfig();
  if (!config.apiKey || !config.sharedSecret) return [];
  const started = Date.now();
  const left = () => Math.max(1_000, EXPEDIA_SEARCH_BUDGET_MS - (Date.now() - started));
  if (directIds.length) {
    const content = new Map<string, ExpediaPropertyContent>();
    try {
      const rows = await propertyContent(directIds, input.customerIp, input.signal, input.fetchImpl, Math.min(8_000, left()));
      for (const [id, row] of rows) content.set(id, row);
    } catch (err) {
      console.error("[expedia] contenu", expediaFailureCode(err));
    }
    return availabilityRates(input, directIds, content, left);
  }
  if (!input.coords) return [];
  const place = input.city || input.destination;
  const region = await cityRegionId({
    coords: input.coords,
    place,
    customerIp: input.customerIp,
    signal: input.signal,
    fetchImpl: input.fetchImpl,
    timeoutMs: Math.min(8_000, left()),
  });
  if (!region || !region.propertyIds.length) return [];
  const prefer = (input.preferNames || []).map((name) => name.trim()).filter(Boolean);
  let pool = region.propertyIds;
  if (prefer.length && input.onlyPreferred) {
    try {
      const near = await neighborhoodPropertyIds({
        coords: input.coords,
        customerIp: input.customerIp,
        signal: input.signal,
        fetchImpl: input.fetchImpl,
        timeoutMs: Math.min(8_000, left()),
      });
      if (near.length) pool = [...near, ...region.propertyIds];
    } catch (err) {
      console.error("[expedia] quartier", expediaFailureCode(err));
    }
  }
  let selected = pool.slice(0, EXPEDIA_PROPERTY_BATCH);
  const content = new Map<string, ExpediaPropertyContent>();
  if (prefer.length) {
    const matched: string[] = [];
    for (const batch of chunkPropertyIds(pool).slice(0, input.onlyPreferred ? 8 : 6)) {
      if (left() < 7_000 && matched.length) break;
      try {
        const batchContent = await propertyContent(batch, input.customerIp, input.signal, input.fetchImpl, Math.min(8_000, left()));
        for (const [id, row] of batchContent) {
          content.set(id, row);
          const score = prefer.reduce((best, name) => Math.max(best, hotelNameScore(name, row.name, place)), 0);
          if (score >= 0.72) matched.push(id);
        }
      } catch (err) {
        console.error("[expedia] contenu", expediaFailureCode(err));
        break;
      }
      if (matched.length >= 1 && input.onlyPreferred) break;
      if (matched.length >= 8) break;
    }
    if (matched.length) selected = matched.slice(0, EXPEDIA_PROPERTY_BATCH);
    else if (input.onlyPreferred) return [];
  }
  return availabilityRates(input, selected, content, left);
}

function availabilityRates(
  input: {
    checkIn: string;
    checkOut: string;
    rooms: HotelRoomOccupancy[];
    salesChannel: ExpediaSalesChannel;
    profile?: ExpediaProfile;
    customerIp: string | null;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  },
  selected: string[],
  content: Map<string, ExpediaPropertyContent>,
  left: () => number
) {
  const query = new URLSearchParams();
  query.set("checkin", input.checkIn);
  query.set("checkout", input.checkOut);
  query.set("currency", "EUR");
  query.set("country_code", "FR");
  query.set("language", "fr-FR");
  query.set("rate_plan_count", "8");
  const profile =
    input.profile ||
    profileForSearch({
      audience: input.salesChannel === "agent_tool" ? "agent" : "client",
      mobile: input.salesChannel === "mobile_web",
    });
  applyExpediaProfile(query, profile);
  repeated(query, "occupancy", input.rooms.map(occupancyToken));
  repeated(query, "property_id", selected);
  return eanGet("/properties/availability", query, {
    customerIp: input.customerIp,
    signal: input.signal,
    fetchImpl: input.fetchImpl,
    timeoutMs: Math.min(12_000, Math.max(4_000, left() - 2_000)),
  }).then(async ({ data }) => {
    const properties = Array.isArray(data) ? data : [];
    const missing = properties
      .map((row) => (row && typeof row === "object" ? (row as { property_id?: unknown }).property_id : null))
      .filter((id): id is string => typeof id === "string" && !content.has(id));
    if (missing.length) {
      try {
        const extra = await propertyContent(missing, input.customerIp, input.signal, input.fetchImpl, Math.min(8_000, left()));
        for (const [id, row] of extra) content.set(id, row);
      } catch (err) {
        console.error("[expedia] contenu", expediaFailureCode(err));
      }
    }
    const rates: NormalizedRate[] = [];
    for (const property of properties) {
      const id = property && typeof property === "object" ? String((property as { property_id?: unknown }).property_id || "") : "";
      const rate = normalizeExpediaProperty({
        property,
        content: content.get(id) || null,
        rooms: input.rooms,
      });
      if (rate) rates.push(rate);
    }
    return rates;
  });
}
