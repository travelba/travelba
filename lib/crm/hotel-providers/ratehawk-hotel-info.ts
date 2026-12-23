import "server-only";

import { etgPost, type EtgCall } from "@/lib/crm/ratehawk/client";
import { loadRatehawkConfig, ratehawkConfigured, type RatehawkConfig } from "@/lib/crm/ratehawk/config";
import { descriptionFromStruct, roomGroupsOf } from "./desk-content";
import { formatRatehawkDeskImages } from "./desk-photos";
import type { RoomGroupStatic } from "@/lib/crm/ratehawk/display";

/** Plafond d’appels `hotel/info` par recherche. ETG limite à 30 / 60 s. */
export const RATEHAWK_HOTEL_INFO_CAP = 12;
/** Fiche ouverte : un à trois hid, pas la ville. */
export const RATEHAWK_HOTEL_INFO_ROOMS_CAP = 3;
export const RATEHAWK_HOTEL_INFO_TIMEOUT_MS = 4_000;
export const RATEHAWK_HOTEL_INFO_CONCURRENCY = 4;

export type RatehawkHotelInfo = {
  hid: number;
  stars: number | null;
  images: string[];
  description: string;
  roomGroups: RoomGroupStatic[];
};

export type RatehawkHotelInfoPost = (
  path: string,
  body: unknown,
  timeoutMs: number,
  partnerOrderId?: string | null,
  config?: RatehawkConfig
) => Promise<EtgCall>;

export type RatehawkHotelInfoDeps = {
  post?: RatehawkHotelInfoPost;
  config?: RatehawkConfig;
  timeoutMs?: number;
  cap?: number;
  concurrency?: number;
  configured?: () => boolean;
};

function starsOf(value: unknown): number | null {
  const stars = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return null;
  return stars;
}

function hotelPayload(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== "object") return null;
  const root = data as Record<string, unknown>;
  if (root.hid != null || root.images != null || root.images_ext != null || root.star_rating != null) return root;
  if (root.data && typeof root.data === "object") return hotelPayload(root.data);
  return root;
}

export function parseRatehawkHotelInfo(hid: number, data: unknown): RatehawkHotelInfo | null {
  const row = hotelPayload(data);
  if (!row) return null;
  const images = formatRatehawkDeskImages(row.images, row.images_ext);
  const description = descriptionFromStruct(row.description_struct);
  const roomGroups = roomGroupsOf(row.room_groups);
  const stars = starsOf(row.star_rating);
  if (!images.length && !description && !roomGroups.length && stars == null) return null;
  return { hid, stars, images, description, roomGroups };
}

async function mapPool<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let index = 0;
  async function run() {
    while (index < items.length) {
      const current = index;
      index += 1;
      out[current] = await worker(items[current]!);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => run());
  await Promise.all(workers);
  return out;
}

/**
 * Contenu RateHawk d’un hôtel absent du dump, ou sans photo locale.
 * Un échec ou un délai laisse la recherche continuer.
 */
export async function fetchRatehawkHotelInfo(hid: number, deps: RatehawkHotelInfoDeps = {}): Promise<RatehawkHotelInfo | null> {
  if (!Number.isInteger(hid) || hid < 1) return null;
  const configured = deps.configured ? deps.configured() : ratehawkConfigured();
  if (!configured && !deps.post) return null;
  let config: RatehawkConfig | undefined = deps.config;
  try {
    config = config ?? loadRatehawkConfig();
  } catch {
    if (!deps.post) return null;
  }
  const language = config?.language || "fr";
  const timeoutMs = deps.timeoutMs ?? RATEHAWK_HOTEL_INFO_TIMEOUT_MS;
  const post = deps.post ?? etgPost;
  try {
    const call = await post("/api/b2b/v3/hotel/info/", { hid, language }, timeoutMs, null, config);
    if (call.httpStatus !== 200 || (call.status != null && call.status !== "ok")) return null;
    return parseRatehawkHotelInfo(hid, call.data);
  } catch {
    return null;
  }
}

/** Appels parallèles, bornés. Un hid en échec n’empêche pas les autres. */
export async function fetchRatehawkHotelInfos(
  hids: number[],
  deps: RatehawkHotelInfoDeps = {}
): Promise<Map<number, RatehawkHotelInfo>> {
  const unique = [...new Set(hids.filter((id) => Number.isInteger(id) && id > 0))].slice(0, deps.cap ?? RATEHAWK_HOTEL_INFO_CAP);
  const found = new Map<number, RatehawkHotelInfo>();
  if (!unique.length) return found;
  const rows = await mapPool(unique, deps.concurrency ?? RATEHAWK_HOTEL_INFO_CONCURRENCY, (hid) => fetchRatehawkHotelInfo(hid, deps));
  for (const row of rows) {
    if (row) found.set(row.hid, row);
  }
  return found;
}
