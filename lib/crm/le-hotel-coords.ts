import { LittleEmperorsError } from "./little-emperors";
import { pointFromLeHotel } from "./le-hotel-point";

/** Un passage horaire. 5 923 fiches / 55 ≈ 4,5 jours. */
export const LE_COORD_PER_RUN = 55;
/** Une seconde entre deux lectures, pour ne pas presser l’API. */
export const LE_COORD_GAP_MS = 1_000;

export type LeCoordStop = "rate_limit" | "error" | null;

export type LeCoordPass = {
  written: number;
  absent: number;
  stopped: LeCoordStop;
  done: boolean;
};

type Point = { latitude: number; longitude: number };

/** Nuit du rattrapage accéléré : 2 lectures par seconde au plus, 250 fiches, arrêt avant la fin de la fonction. */
export const LE_COORD_BOOST_PER_RUN = 250;
export const LE_COORD_BOOST_GAP_MS = 500;
export const LE_COORD_BOOST_BUDGET_MS = 230_000;

export type LeCoordDeps = {
  limit?: number;
  gapMs?: number;
  /** Arrête le passage après ce temps, sans marquer la fiche en cours. */
  budgetMs?: number;
  sleep?: (ms: number) => Promise<void>;
  listIds?: () => Promise<number[]>;
  read?: (id: number) => Promise<unknown>;
  write?: (id: number, point: Point) => Promise<void>;
  markAbsent?: (id: number) => Promise<void>;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Lit jusqu’à 55 fiches sans point. Un 429 arrête le passage sans marquer la fiche.
 * Une fiche sans latitude est marquée pour ne pas être redemandée.
 * Une liste vide termine le rattrapage.
 */
export async function fillMissingLeCoordinates(deps: LeCoordDeps = {}): Promise<LeCoordPass> {
  const limit = deps.limit ?? LE_COORD_PER_RUN;
  const gapMs = deps.gapMs ?? LE_COORD_GAP_MS;
  const wait = deps.sleep ?? sleep;
  const ids = deps.listIds ? await deps.listIds() : await listMissingIds(limit);
  if (!ids.length) return { written: 0, absent: 0, stopped: null, done: true };
  const read = deps.read ?? readHotel;
  const write = deps.write ?? writePoint;
  const markAbsent = deps.markAbsent ?? markHotelAbsent;
  const started = Date.now();
  let written = 0;
  let absent = 0;
  for (let index = 0; index < ids.length; index += 1) {
    if (deps.budgetMs != null && Date.now() - started >= deps.budgetMs) {
      return { written, absent, stopped: null, done: false };
    }
    if (index > 0 && gapMs > 0) await wait(gapMs);
    const id = ids[index];
    try {
      const point = pointFromLeHotel(await read(id));
      if (!point) {
        await markAbsent(id);
        absent += 1;
        continue;
      }
      await write(id, point);
      written += 1;
    } catch (err) {
      if (err instanceof LittleEmperorsError && err.status === 429) {
        return { written, absent, stopped: "rate_limit", done: false };
      }
      if (err instanceof LittleEmperorsError && err.status === 404) {
        await markAbsent(id);
        absent += 1;
        continue;
      }
      return { written, absent, stopped: "error", done: false };
    }
  }
  return { written, absent, stopped: null, done: false };
}

async function listMissingIds(limit: number) {
  const { createServiceClient } = await import("@/lib/supabase/admin");
  const db = createServiceClient();
  const { data, error } = await db
    .from("crm_le_hotels")
    .select("le_hotel_id")
    .is("latitude", null)
    .eq("coord_absent", false)
    .order("le_hotel_id")
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data || [])
    .map((row) => Number((row as { le_hotel_id?: unknown }).le_hotel_id))
    .filter((id) => Number.isInteger(id) && id > 0);
}

async function readHotel(id: number) {
  const { littleEmperorsJson } = await import("./little-emperors");
  return littleEmperorsJson(`/v2/hotels/${id}`, { method: "GET", signal: AbortSignal.timeout(12_000) });
}

async function writePoint(id: number, point: Point) {
  const { createServiceClient } = await import("@/lib/supabase/admin");
  const db = createServiceClient();
  const { error } = await db
    .from("crm_le_hotels")
    .update({ latitude: point.latitude, longitude: point.longitude, coord_absent: false })
    .eq("le_hotel_id", id)
    .is("latitude", null);
  if (error) throw new Error(error.message);
}

async function markHotelAbsent(id: number) {
  const { createServiceClient } = await import("@/lib/supabase/admin");
  const db = createServiceClient();
  const { error } = await db.from("crm_le_hotels").update({ coord_absent: true }).eq("le_hotel_id", id).is("latitude", null);
  if (error) throw new Error(error.message);
}
