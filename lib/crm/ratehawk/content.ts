import { createHash } from "node:crypto";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { CERTIFICATION_HOTELS, CERTIFICATION_REGION } from "./catalog";
import { requireConfig, type RatehawkConfig } from "./config";
import { etgDownload, etgGet, etgPost, type EtgCall } from "./client";
import { collectImageUrls, publicHotelName } from "./display";
import { ratehawkDb } from "./store";
import type { SupabaseClient } from "@supabase/supabase-js";

const zstdDecompress = promisify(zlib.zstdDecompress);

const SANDBOX_COUNTRIES = [59, 189, 201];
const FRANCE = 59;
/**
 * Marque le curseur hôtel. Un curseur sans cette marque reprend les régions
 * et recommence la liste d’hôtels : l’ancien offset visait une autre sélection.
 */
export const CONTENT_SELECTION = "stars-4-5-ski3";
/** L’écran montre au plus 12 photos. Les groupes de chambres en montrent 4. */
const STORED_IMAGES = 12;
const STORED_ROOM_IMAGES = 4;
/** ETG : « Ski slope nearby ». hotel_ids_by_filter n’a pas de filtre par région. */
export const SKI_SLOPE_FILTER = "has_ski";
const SANDBOX_HOTELS_PER_RUN = 40;
/**
 * Production : 500 fiches examinées par passage, en lots de 25.
 * Un lot inchangé n’est pas réécrit. Une pause laisse le disque respirer.
 * Le plafond ETG de hotel_content_by_ids reste 100.
 */
export const PRODUCTION_HOTELS_PER_RUN = 500;
export const PRODUCTION_SYNC_CHUNK = 25;
export const CONTENT_BATCH_PAUSE_MS = 400;
/** Après un statement timeout, le passage suivant ne retouche pas le catalogue. */
export const TIMEOUT_PAUSE_MS = 2 * 60 * 60 * 1000;
const CONTENT_CHUNK = 10;
const SYNC_CHUNK = PRODUCTION_SYNC_CHUNK;
/** hotel_ids_by_filter est limité à 60 par minute. */
const ID_CALLS_PER_RUN = 10;
/** maxDuration de la route : 300 s. Les fiches s’arrêtent à 200 s, les régions ne démarrent plus après 230 s. */
const HOTEL_BUDGET_MS = 200_000;
const REGIONS_START_BEFORE_MS = 230_000;
const REGIONS_PER_RUN = 20_000;
const REGION_BATCH = 1_000;

function localized(value: unknown, language: "en" | "fr") {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  const row = value as Record<string, unknown>;
  const preferred = row[language] || row.fr || row.en;
  if (typeof preferred === "string" && preferred.trim()) return preferred;
  const first = Object.values(row).find((item) => typeof item === "string" && item.trim());
  return typeof first === "string" ? first : "";
}

function capArray(value: unknown, limit: number) {
  return Array.isArray(value) ? value.slice(0, limit) : [];
}

function coordinate(value: unknown, limit: number): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(number) || Math.abs(number) > limit) return null;
  return Math.round(number * 1e6) / 1e6;
}

/** Photos, textes, politiques et point GPS. Le reste du JSON ETG n’est pas stocké. */
function storedRaw(raw: Record<string, unknown>) {
  const latitude = coordinate(raw.latitude, 90);
  const longitude = coordinate(raw.longitude, 180);
  return {
    images_ext: capArray(raw.images_ext, STORED_IMAGES),
    description_struct: raw.description_struct ?? null,
    amenity_groups: raw.amenity_groups ?? null,
    policy_struct: raw.policy_struct ?? null,
    ...(latitude != null && longitude != null ? { latitude, longitude } : {}),
  };
}

function storedRoomGroups(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((group) => {
    if (!group || typeof group !== "object") return group;
    const row = group as Record<string, unknown>;
    return {
      name: row.name ?? null,
      rg_ext: row.rg_ext ?? null,
      room_amenities: row.room_amenities ?? [],
      images: capArray(row.images, STORED_ROOM_IMAGES),
      images_ext: capArray(row.images_ext, STORED_ROOM_IMAGES),
    };
  });
}

export function hotelRecord(raw: Record<string, unknown>, language: "en" | "fr") {
  const hid = Number(raw.hid);
  if (!Number.isInteger(hid)) return null;
  const region = raw.region && typeof raw.region === "object" ? (raw.region as Record<string, unknown>) : null;
  const images = collectImageUrls(Array.isArray(raw.images) && raw.images.length ? raw.images : raw.images_ext, STORED_IMAGES);
  const latitude = coordinate(raw.latitude, 90);
  const longitude = coordinate(raw.longitude, 180);
  const point = latitude != null && longitude != null ? { latitude, longitude } : {};
  return {
    hid,
    slug: typeof raw.id === "string" ? raw.id : null,
    name: localized(raw.name, language) || `Hôtel ${hid}`,
    address: typeof raw.address === "string" ? raw.address : null,
    region_id: region ? Number(region.id) || null : raw.region_id == null ? null : Number(raw.region_id) || null,
    region_name: region ? localized(region.name, language) : null,
    country_code: typeof raw.country_code === "string" ? raw.country_code : region && typeof region.country_code === "string" ? region.country_code : null,
    star_rating: raw.star_rating == null ? null : Number(raw.star_rating) || null,
    kind: typeof raw.kind === "string" ? raw.kind : null,
    check_in_time: typeof raw.check_in_time === "string" ? raw.check_in_time : null,
    check_out_time: typeof raw.check_out_time === "string" ? raw.check_out_time : null,
    images,
    ...point,
    metapolicy_struct: raw.metapolicy_struct ?? null,
    metapolicy_extra_info: typeof raw.metapolicy_extra_info === "string" ? raw.metapolicy_extra_info : null,
    room_groups: storedRoomGroups(raw.room_groups),
    raw: storedRaw(raw),
    source: "content",
    updated_at: new Date().toISOString(),
  };
}

export function regionRecord(raw: Record<string, unknown>) {
  const id = Number(raw.id);
  if (!Number.isInteger(id)) return null;
  const center = raw.center && typeof raw.center === "object" ? (raw.center as Record<string, unknown>) : null;
  return {
    id,
    name: localized(raw.name, "en") || localized(raw.name, "fr") || `Région ${id}`,
    name_fr: localized(raw.name, "fr") || null,
    country_code: typeof raw.country_code === "string" ? raw.country_code : null,
    country_name: localized(raw.country_name, "fr") || localized(raw.country_name, "en") || null,
    type: typeof raw.type === "string" ? raw.type : null,
    latitude: center ? Number(center.latitude) || null : null,
    longitude: center ? Number(center.longitude) || null : null,
    iata: typeof raw.iata === "string" ? raw.iata : null,
    updated_at: new Date().toISOString(),
  };
}

async function seedCertification(supabase: SupabaseClient) {
  await supabase.from("crm_ratehawk_regions").upsert(
    { ...CERTIFICATION_REGION, updated_at: new Date().toISOString() },
    { onConflict: "id", ignoreDuplicates: true }
  );
  await supabase.from("crm_ratehawk_hotels").upsert(
    CERTIFICATION_HOTELS.map((hotel) => ({
      hid: hotel.hid,
      name: hotel.name,
      region_id: hotel.region_id,
      region_name: hotel.region_name,
      country_code: hotel.country_code,
      source: "seed",
      updated_at: new Date().toISOString(),
    })),
    { onConflict: "hid", ignoreDuplicates: true }
  );
}

function callFailedOf(call: EtgCall) {
  return call.httpStatus !== 200 || (call.status != null && call.status !== "ok");
}

/** Tous les pays ETG. La France d’abord, puis les autres identifiants dans l’ordre croissant. */
export function productionCountries(data: unknown) {
  const root = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const list = Array.isArray(root.country) ? root.country : [];
  const ids = new Set<number>();
  for (const item of list) {
    const id = typeof item === "number" ? item : Number((item as { value?: unknown })?.value);
    if (Number.isInteger(id) && id > 0) ids.add(id);
  }
  const rest = [...ids].filter((id) => id !== FRANCE).sort((a, b) => a - b);
  return [FRANCE, ...rest];
}

export type CatalogLane = "stars" | "ski";

/** Filtre ETG appliqué avant tout téléchargement de fiche. */
export function hotelIdFilter(lane: CatalogLane): Record<string, unknown> {
  if (lane === "ski") return { star_rating: [3], serp_filter: [SKI_SLOPE_FILTER] };
  return { star_rating: [4, 5] };
}

function keptStar(star: unknown, lane: CatalogLane) {
  const value = Number(star);
  if (!Number.isInteger(value)) return false;
  if (value === 4 || value === 5) return true;
  return lane === "ski" && value === 3;
}

function hidsOf(data: unknown) {
  const root = data && typeof data === "object" ? (data as { hids?: unknown }) : {};
  return Array.isArray(root.hids) ? root.hids.map(Number).filter((id) => Number.isInteger(id) && id > 0) : [];
}

function hotelsOf(data: unknown) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  const root = data as { hotels?: unknown };
  return Array.isArray(root.hotels) ? root.hotels : [];
}

export const COORD_BACKFILL_LIMIT = 3_000;
const COORD_BACKFILL_BUDGET_MS = 45_000;
const COORD_BACKFILL_CALL_MS = 20_000;

export function planCoordinateBackfill(rows: { hid: number; raw: unknown }[]) {
  const copied: { hid: number; latitude: number; longitude: number }[] = [];
  const read: number[] = [];
  for (const row of rows) {
    if (!Number.isInteger(row.hid) || row.hid <= 0) continue;
    const raw = row.raw && typeof row.raw === "object" ? (row.raw as Record<string, unknown>) : {};
    if (raw.coord_absent === true) continue;
    const latitude = coordinate(raw.latitude, 90);
    const longitude = coordinate(raw.longitude, 180);
    if (latitude != null && longitude != null) copied.push({ hid: row.hid, latitude, longitude });
    else read.push(row.hid);
  }
  return { copied, read };
}

type MissingRow = { hid: number; raw: unknown };

type MissingDb = {
  from(table: string): {
    select(columns: string): {
      is(column: string, value: null): {
        eq(column: string, value: boolean): {
          order(column: string): {
            limit(count: number): Promise<{ data: MissingRow[] | null; error: { message: string } | null }>;
          };
        };
      };
    };
    update(patch: Record<string, unknown>): {
      eq(column: string, value: number): Promise<{ error: { message: string } | null }>;
      in(column: string, values: number[]): Promise<{ error: { message: string } | null }>;
    };
  };
};

/** Copie le point déjà dans `raw`, puis relit le contenu des autres, au plus 3 000. */
export async function fillMissingCoordinates(
  supabase: SupabaseClient,
  post: typeof etgPost,
  config: RatehawkConfig,
  budgetMs = COORD_BACKFILL_BUDGET_MS,
  options: { limit?: number; gapMs?: number; sleep?: (ms: number) => Promise<void> } = {}
) {
  const db = supabase as unknown as MissingDb;
  const { data, error } = await db
    .from("crm_ratehawk_hotels")
    .select("hid, raw")
    .is("latitude", null)
    .eq("coord_absent", false)
    .order("hid")
    .limit(options.limit ?? COORD_BACKFILL_LIMIT);
  if (error) throw new Error(error.message);
  const rows = data || [];
  const plan = planCoordinateBackfill(rows);
  let copied = 0;
  for (const row of plan.copied) {
    const { error: updateError } = await db
      .from("crm_ratehawk_hotels")
      .update({ latitude: row.latitude, longitude: row.longitude })
      .eq("hid", row.hid);
    if (updateError) throw new Error(updateError.message);
    copied += 1;
  }
  const started = Date.now();
  let read = 0;
  let absent = 0;
  const batch = config.environment === "sandbox" ? CONTENT_CHUNK : SYNC_CHUNK;
  const markAbsent = async (hids: number[]) => {
    if (!hids.length) return;
    const { error: updateError } = await db.from("crm_ratehawk_hotels").update({ coord_absent: true }).in("hid", hids);
    if (updateError) throw new Error(updateError.message);
    absent += hids.length;
  };
  for (let offset = 0; offset < plan.read.length && Date.now() - started < budgetMs; offset += batch) {
    if (offset > 0 && options.gapMs) await (options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))))(options.gapMs);
    const hids = plan.read.slice(offset, offset + batch);
    const call = await post(
      "/api/content/v1/hotel_content_by_ids/",
      { hids, language: config.language },
      COORD_BACKFILL_CALL_MS,
      null,
      config
    );
    if (callFailedOf(call)) throw new Error(`hotel_content_by_ids: ${call.error || call.httpStatus}`);
    const found = hotelsOf(call.data)
      .map((hotel) => hotelRecord(hotel as Record<string, unknown>, config.language))
      .filter((row): row is NonNullable<ReturnType<typeof hotelRecord>> => Boolean(row));
    const foundIds = new Set(found.map((row) => row.hid));
    const withPoint = found.filter((row) => typeof row.latitude === "number");
    if (withPoint.length) await upsertContent(supabase, withPoint);
    await markAbsent(hids.filter((hid) => !foundIds.has(hid) || typeof found.find((item) => item.hid === hid)?.latitude !== "number"));
    read += withPoint.length;
  }
  return { copied, read, absent, queued: plan.read.length };
}

function storedContentColumns() {
  return ["hid", ...CONTENT_KEYS].join(", ");
}

async function selectByHid(supabase: SupabaseClient, columns: string, hids: number[]) {
  try {
    const query = supabase.from("crm_ratehawk_hotels").select(columns);
    if (!query || typeof query.in !== "function") return { unsupported: true as const, data: null, error: null };
    const { data, error } = await query.in("hid", hids);
    return { unsupported: false as const, data, error };
  } catch {
    return { unsupported: true as const, data: null, error: null };
  }
}

async function loadStoredContent(supabase: SupabaseClient, rows: Record<string, unknown>[]) {
  const hids = rows.map((row) => Number(row.hid)).filter((hid) => Number.isInteger(hid));
  if (!hids.length) return [];
  const hashed = await selectByHid(supabase, "hid, content_hash", hids);
  if (!hashed.unsupported && !hashed.error && hashed.data) {
    const byHid = new Map((hashed.data as unknown as { hid: number; content_hash?: string | null }[]).map((row) => [Number(row.hid), row.content_hash || ""]));
    const known = rows.filter((row) => byHid.get(Number(row.hid)) === hotelContentHash(row));
    const pending = rows.filter((row) => !known.includes(row));
    if (!pending.length) return known;
    const stored = await selectByHid(supabase, storedContentColumns(), pending.map((row) => Number(row.hid)));
    if (stored.unsupported || stored.error || !stored.data) return known;
    return [...known, ...(stored.data as unknown as Record<string, unknown>[])];
  }
  const stored = await selectByHid(supabase, storedContentColumns(), hids);
  if (stored.unsupported || stored.error || !stored.data) return [];
  return stored.data as unknown as Record<string, unknown>[];
}

async function upsertContent(supabase: SupabaseClient, rows: Record<string, unknown>[]) {
  if (!rows.length) return 0;
  const pending = hotelsToWrite(await loadStoredContent(supabase, rows), rows);
  if (!pending.length) return 0;
  const payload = pending.map((row) => ({ ...row, content_hash: hotelContentHash(row) }));
  const { error } = await supabase.from("crm_ratehawk_hotels").upsert(payload, { onConflict: "hid" });
  if (!error) return pending.length;
  const withoutHash = /content_hash|schema cache/i.test(error.message)
    ? pending
    : null;
  const retryRows = withoutHash ?? (/latitude|longitude|schema cache/i.test(error.message) ? pending.map(({ latitude: _lat, longitude: _lng, content_hash: _hash, ...rest }) => rest) : null);
  if (!retryRows) throw new Error(error.message);
  const retry = await supabase.from("crm_ratehawk_hotels").upsert(retryRows, { onConflict: "hid" });
  if (!retry.error) return pending.length;
  if (withoutHash && /latitude|longitude|schema cache/i.test(retry.error.message)) {
    const slim = pending.map(({ latitude: _lat, longitude: _lng, content_hash: _hash, ...rest }) => rest);
    const again = await supabase.from("crm_ratehawk_hotels").upsert(slim, { onConflict: "hid" });
    if (again.error) throw new Error(again.error.message);
    return pending.length;
  }
  throw new Error(retry.error.message);
}

/** Complète les hôtels sans nom public ou sans adresse, avant de les montrer. Vingt au plus. */
export async function fillThinHotelFacts(hids: number[], config = requireConfig(), supabase = ratehawkDb()) {
  const unique = [...new Set(hids.filter((hid) => Number.isInteger(hid) && hid > 0))].slice(0, 20);
  if (!unique.length) return;
  try {
    const { data } = await supabase.from("crm_ratehawk_hotels").select("hid, name, address").in("hid", unique);
    const byHid = new Map((data || []).map((row) => [Number(row.hid), row]));
    const missing = unique.filter((hid) => {
      const row = byHid.get(hid);
      if (!row) return true;
      if (publicHotelName(typeof row.name === "string" ? row.name : null, null, hid) === "Hôtel") return true;
      return !(typeof row.address === "string" && row.address.trim());
    });
    for (let offset = 0; offset < missing.length; offset += CONTENT_CHUNK) {
      const slice = missing.slice(offset, offset + CONTENT_CHUNK);
      const call = await etgPost("/api/content/v1/hotel_content_by_ids/", { hids: slice, language: config.language }, 60_000, null, config);
      const rows = hotelsOf(call.data)
        .map((hotel) => hotelRecord(hotel as Record<string, unknown>, config.language))
        .filter((row): row is NonNullable<typeof row> => Boolean(row));
      await upsertContent(supabase, rows);
    }
  } catch {
    // La recherche garde le contenu déjà en base.
  }
}

export type HotelFact = {
  hid: number;
  name: string;
  address: string | null;
  stars: number | null;
  image: string | null;
};

const factMemory = new Map<number, HotelFact>();

function factFromRow(row: {
  hid: number;
  name?: string | null;
  address?: string | null;
  star_rating?: number | null;
  images?: unknown;
}): HotelFact | null {
  const hid = Number(row.hid);
  const name = publicHotelName(typeof row.name === "string" ? row.name : null, null, hid);
  if (name === "Hôtel") return null;
  const images = Array.isArray(row.images) ? row.images : [];
  const image = images.find((item) => typeof item === "string" && item.startsWith("https://"));
  const stars = Number(row.star_rating);
  return {
    hid,
    name,
    address: typeof row.address === "string" && row.address.trim() ? row.address.trim() : null,
    stars: Number.isFinite(stars) && stars >= 1 && stars <= 5 ? Math.round(stars) : null,
    image: typeof image === "string" ? image : null,
  };
}

/** Nom, adresse, étoiles et photo. Mémoire, puis la table, puis le contenu ETG pour les manques. */
export async function loadHotelFacts(hids: number[], supabase?: SupabaseClient, config = requireConfig()) {
  const unique = [...new Set(hids.filter((hid) => Number.isInteger(hid) && hid > 0))].slice(0, 30);
  const facts = new Map<number, HotelFact>();
  const missing: number[] = [];
  for (const hid of unique) {
    const cached = factMemory.get(hid);
    if (cached) facts.set(hid, cached);
    else missing.push(hid);
  }
  if (supabase && missing.length) {
    const { data, error } = await supabase.from("crm_ratehawk_hotels").select("hid, name, address, star_rating, images").in("hid", missing);
    if (!error) {
      for (const row of data || []) {
        const fact = factFromRow(row as { hid: number; name?: string | null; address?: string | null; star_rating?: number | null; images?: unknown });
        if (!fact) continue;
        factMemory.set(fact.hid, fact);
        facts.set(fact.hid, fact);
      }
    }
  }
  const absent = unique.filter((hid) => !facts.has(hid));
  const fresh: Record<string, unknown>[] = [];
  for (let offset = 0; offset < absent.length; offset += CONTENT_CHUNK) {
    const slice = absent.slice(offset, offset + CONTENT_CHUNK);
    const call = await etgPost("/api/content/v1/hotel_content_by_ids/", { hids: slice, language: config.language }, 20_000, null, config);
    if (call.httpStatus >= 400 || call.error) continue;
    for (const hotel of hotelsOf(call.data)) {
      if (!hotel || typeof hotel !== "object") continue;
      const record = hotelRecord(hotel as Record<string, unknown>, config.language);
      if (!record) continue;
      const fact = factFromRow(record);
      if (!fact) continue;
      factMemory.set(fact.hid, fact);
      facts.set(fact.hid, fact);
      fresh.push(record);
    }
  }
  if (supabase && fresh.length) {
    try {
      await supabase.from("crm_ratehawk_hotels").upsert(fresh, { onConflict: "hid" });
    } catch {
      // La mémoire suffit pour cette recherche.
    }
  }
  return facts;
}

export async function decompressDump(bytes: Uint8Array) {
  return zstdDecompress(bytes);
}

/** Colonnes comparées. `updated_at` change à chaque upsert : il ne fait pas partie du contenu. */
const CONTENT_KEYS = [
  "slug",
  "name",
  "address",
  "region_id",
  "region_name",
  "country_code",
  "star_rating",
  "kind",
  "check_in_time",
  "check_out_time",
  "images",
  "latitude",
  "longitude",
  "metapolicy_struct",
  "metapolicy_extra_info",
  "room_groups",
  "raw",
  "source",
] as const;

function stableJson(value: unknown): string {
  if (value === undefined || value === null) return "null";
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
}

/** Empreinte du contenu stocké. `raw` reste : l’écran hôtel lit les photos, le texte et les services dedans. */
export function hotelContentHash(row: Record<string, unknown>) {
  const stable: Record<string, unknown> = {};
  for (const key of CONTENT_KEYS) stable[key] = row[key] === undefined ? null : row[key];
  return createHash("sha256").update(stableJson(stable)).digest("hex");
}

/** Fiches dont le contenu diffère de la ligne déjà là. Une fiche identique n’est pas réécrite. */
export function hotelsToWrite(existing: Record<string, unknown>[], incoming: Record<string, unknown>[]) {
  const byHid = new Map(existing.map((row) => [Number(row.hid), row]));
  return incoming.filter((row) => {
    const prev = byHid.get(Number(row.hid));
    return !prev || hotelContentHash(prev) !== hotelContentHash(row);
  });
}

function statementTimedOut(message: string) {
  return /statement timeout/i.test(message);
}

export type ContentCursor = {
  /** Environnement qui a écrit le curseur. Un autre environnement repart de zéro. */
  environment?: RatehawkConfig["environment"];
  /** Heure ISO jusqu’à laquelle un timeout interdit un nouveau passage. */
  pause_until?: string | null;
  /** Sélection d’hôtels. Une autre marque recommence la liste, sans toucher aux régions. */
  selection?: string;
  countries?: number[];
  country_index?: number;
  /** `stars` : 4 et 5 étoiles. `ski` : 3 étoiles avec une piste à proximité, même pays. */
  lane?: CatalogLane;
  /** Position dans la liste triée des hid du pays et de la voie courants. */
  hid_offset?: number;
  /** Format ETG `YYYY-MM-DD HH:MM:SS`, posé à la fin d’un cycle complet. */
  updated_since?: string | null;
  cycle_started_at?: string | null;
  regions_done_at?: string | null;
  regions_offset?: number;
};

type SyncDeps = {
  post?: typeof etgPost;
  get?: typeof etgGet;
  download?: typeof etgDownload;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

function etgTime(ms: number) {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/** Curseur lisible pour cet environnement. Le curseur du bac à sable ne sert jamais en production. */
export function cursorFor(raw: unknown, environment: RatehawkConfig["environment"]): ContentCursor {
  const cursor = (raw && typeof raw === "object" ? raw : {}) as ContentCursor;
  const sameEnv = cursor.environment ? cursor.environment === environment : environment === "sandbox";
  if (!sameEnv) return { environment };
  if (environment === "production" && cursor.selection !== CONTENT_SELECTION) {
    return {
      environment,
      selection: CONTENT_SELECTION,
      lane: "stars",
      country_index: 0,
      hid_offset: 0,
      regions_done_at: cursor.regions_done_at ?? null,
      regions_offset: cursor.regions_offset ?? 0,
    };
  }
  return { ...cursor, environment };
}

async function loadCountries(get: typeof etgGet, config: RatehawkConfig) {
  if (config.environment === "sandbox") return SANDBOX_COUNTRIES;
  const filters = await get("/api/content/v1/filter_values", 60_000, config);
  return productionCountries(filters.data);
}

export async function syncRatehawkContent(supabase = ratehawkDb(), config = requireConfig(), deps: SyncDeps = {}) {
  const post = deps.post ?? etgPost;
  const get = deps.get ?? etgGet;
  const download = deps.download ?? etgDownload;
  const now = deps.now ?? Date.now;
  const started = now();
  const sandbox = config.environment === "sandbox";
  const perRun = sandbox ? SANDBOX_HOTELS_PER_RUN : PRODUCTION_HOTELS_PER_RUN;
  const batch = sandbox ? CONTENT_CHUNK : SYNC_CHUNK;
  const report = {
    hotels: 0,
    examined: 0,
    regions: 0,
    certification: sandbox ? CERTIFICATION_HOTELS.map((hotel) => hotel.hid) : ([] as number[]),
    country: null as number | null,
    points_copied: 0,
    points_read: 0,
    points_error: null as string | null,
    error: null as string | null,
  };
  let cursor: ContentCursor = { environment: config.environment };
  const save = async (extra: Record<string, unknown> = {}) => {
    await supabase.from("crm_ratehawk_sync").upsert({
      id: "content",
      cursor,
      hotels_upserted: report.hotels,
      regions_upserted: report.regions,
      ...extra,
    });
  };
  try {
    const { data: state } = await supabase.from("crm_ratehawk_sync").select("cursor").eq("id", "content").maybeSingle();
    cursor = cursorFor(state?.cursor, config.environment);
    if (!sandbox) cursor.selection = CONTENT_SELECTION;
    const pauseUntil = Date.parse(cursor.pause_until || "");
    if (!sandbox && Number.isFinite(pauseUntil) && pauseUntil > now()) {
      return { ok: true as const, ...report, skipped: true as const, reason: "timeout" as const };
    }
    if (cursor.pause_until) {
      const { pause_until: _pause, ...rest } = cursor;
      cursor = rest;
    }
    const pause = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

    // Hôtels de test ETG : bac à sable seulement, jamais mêlés au contenu de production.
    if (sandbox) {
      await seedCertification(supabase);
      for (let offset = 0; offset < CERTIFICATION_HOTELS.length; offset += CONTENT_CHUNK) {
        const hids = CERTIFICATION_HOTELS.slice(offset, offset + CONTENT_CHUNK).map((hotel) => hotel.hid);
        const call = await post("/api/content/v1/hotel_content_by_ids/", { hids, language: config.language }, 60_000, null, config);
        const rows = hotelsOf(call.data).map((hotel) => hotelRecord(hotel as Record<string, unknown>, config.language)).filter((row): row is NonNullable<typeof row> => Boolean(row));
        report.hotels += await upsertContent(supabase, rows);
      }
    }

    if (!cursor.countries?.length) {
      cursor.countries = await loadCountries(get, config);
      cursor.country_index = 0;
      cursor.hid_offset = 0;
    }
    if (!cursor.cycle_started_at) cursor.cycle_started_at = etgTime(started);

    let idCalls = 0;
    let paced = false;
    while (report.examined < perRun && idCalls < ID_CALLS_PER_RUN && now() - started < HOTEL_BUDGET_MS) {
      const countries: number[] = cursor.countries ?? [];
      const index = cursor.country_index ?? 0;
      const country = countries[index];
      if (country == null) {
        // Cycle complet : la suite ne lit que les hôtels modifiés depuis le début de ce cycle.
        cursor = {
          ...cursor,
          countries: undefined,
          country_index: 0,
          hid_offset: 0,
          lane: "stars",
          updated_since: cursor.cycle_started_at || etgTime(started),
          cycle_started_at: null,
        };
        break;
      }
      report.country = country;
      const lane: CatalogLane = !sandbox && cursor.lane === "ski" ? "ski" : "stars";
      const body: Record<string, unknown> = { country: [country] };
      if (!sandbox) Object.assign(body, hotelIdFilter(lane));
      if (cursor.updated_since) body.updated_since = cursor.updated_since;
      const ids = await post("/api/content/v1/hotel_ids_by_filter/", body, 60_000, null, config);
      idCalls += 1;
      if (callFailedOf(ids)) throw new Error(`hotel_ids_by_filter: ${ids.error || ids.httpStatus}`);
      const hids = [...new Set(hidsOf(ids.data))].sort((a, b) => a - b);
      let offset = Math.min(cursor.hid_offset ?? 0, hids.length);
      while (offset < hids.length && report.examined < perRun && now() - started < HOTEL_BUDGET_MS) {
        const slice = hids.slice(offset, offset + Math.min(batch, perRun - report.examined));
        if (!sandbox && paced) await pause(CONTENT_BATCH_PAUSE_MS);
        paced = true;
        const call = await post("/api/content/v1/hotel_content_by_ids/", { hids: slice, language: config.language }, 60_000, null, config);
        if (callFailedOf(call)) throw new Error(`hotel_content_by_ids: ${call.error || call.httpStatus}`);
        const rows = hotelsOf(call.data)
          .map((hotel) => hotelRecord(hotel as Record<string, unknown>, config.language))
          .filter((row): row is NonNullable<typeof row> => Boolean(row))
          .filter((row) => sandbox || keptStar(row.star_rating, lane));
        report.hotels += await upsertContent(supabase, rows);
        report.examined += slice.length;
        offset += slice.length;
        cursor.hid_offset = offset;
        cursor.lane = lane;
      }
      if (offset >= hids.length) {
        if (!sandbox && lane === "stars") {
          cursor.lane = "ski";
          cursor.hid_offset = 0;
        } else {
          cursor.country_index = index + 1;
          cursor.lane = "stars";
          cursor.hid_offset = 0;
        }
      }
      await save();
    }
    await save({ last_ok_at: new Date(now()).toISOString(), last_error: null });
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "sync";
    if (!sandbox && statementTimedOut(message)) {
      cursor = { ...cursor, pause_until: new Date(now() + TIMEOUT_PAUSE_MS).toISOString() };
    }
    // Le curseur garde l’avancée déjà faite.
    await save({ last_error: message }).catch(() => undefined);
    return { ok: false as const, ...report, error: message };
  }

  const attachPoints = async () => {
    try {
      const points = await fillMissingCoordinates(supabase, post, config, COORD_BACKFILL_BUDGET_MS, { limit: 100 });
      report.points_copied = points.copied;
      report.points_read = points.read;
    } catch (err) {
      report.points_error = err instanceof Error ? err.message : "points";
    }
  };

  const hotelPhaseFull = report.examined >= perRun;
  try {
    const regionsFresh = cursor.regions_done_at && now() - new Date(cursor.regions_done_at).getTime() < 20 * 60 * 60 * 1000;
    if (!hotelPhaseFull && !regionsFresh && now() - started < REGIONS_START_BEFORE_MS) {
      const dump = await post("/api/b2b/v3/hotel/region/dump/", { language: "en" }, 60_000, null, config);
      const url = dump.data && typeof dump.data === "object" ? (dump.data as { url?: string }).url : null;
      if (url) {
        const packed = await download(url, config);
        if (packed.length > 80_000_000) throw new Error("dump_too_large");
        const plain = await decompressDump(packed);
        const text = new TextDecoder().decode(plain);
        const skip = cursor.regions_offset ?? 0;
        let line = 0;
        let read = 0;
        let rows: ReturnType<typeof regionRecord>[] = [];
        let truncated = false;
        const flush = async () => {
          const valid = rows.filter((row): row is NonNullable<typeof row> => Boolean(row));
          rows = [];
          if (!valid.length) return;
          const { error } = await supabase.from("crm_ratehawk_regions").upsert(valid, { onConflict: "id" });
          if (error) throw new Error(error.message);
          report.regions += valid.length;
        };
        for (const raw of text.split("\n")) {
          if (!raw.trim()) continue;
          line += 1;
          if (line <= skip) continue;
          if (read >= REGIONS_PER_RUN) {
            truncated = true;
            break;
          }
          read += 1;
          try {
            rows.push(regionRecord(JSON.parse(raw) as Record<string, unknown>));
          } catch {
            continue;
          }
          if (rows.length >= REGION_BATCH) await flush();
        }
        await flush();
        cursor = truncated
          ? { ...cursor, regions_offset: skip + read }
          : { ...cursor, regions_offset: 0, regions_done_at: new Date(now()).toISOString() };
        await save({ last_ok_at: new Date(now()).toISOString(), last_error: null });
      }
    }
    if (!hotelPhaseFull) await attachPoints();
    return { ok: true as const, ...report };
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "regions";
    if (!sandbox && statementTimedOut(message)) {
      cursor = { ...cursor, pause_until: new Date(now() + TIMEOUT_PAUSE_MS).toISOString() };
      await save({ last_error: `regions: ${message}` }).catch(() => undefined);
      return { ok: false as const, ...report, error: `regions: ${message}` };
    }
    await save({ last_error: `regions: ${message}` }).catch(() => undefined);
    if (!hotelPhaseFull) await attachPoints();
    return { ok: false as const, ...report, error: `regions: ${message}` };
  }
}
