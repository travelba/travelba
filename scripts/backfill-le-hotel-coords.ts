/**
 * Complète crm_le_hotels.latitude / longitude depuis GET /v2/hotels/{id}.
 * Sec par défaut. Reprendre la même commande : les fiches déjà écrites sont sautées.
 *
 *   npx tsx scripts/backfill-le-hotel-coords.ts
 *   npx tsx scripts/backfill-le-hotel-coords.ts --ecrire
 *   npx tsx scripts/backfill-le-hotel-coords.ts --ecrire --limit 200
 */
import { createClient } from "@supabase/supabase-js";
import { LittleEmperorsError, littleEmperorsJson } from "../lib/crm/little-emperors";
import { pointFromLeHotel } from "../lib/crm/le-hotel-point";

const PAGE = 100;
const GAP_MS = 250;

type Db = {
  from(table: string): {
    select(columns: string, options?: { count?: "exact"; head?: boolean }): {
      is(column: string, value: null): {
        order(column: string): {
          limit(count: number): Promise<{ data: { le_hotel_id?: unknown }[] | null; error: { message: string } | null; count: number | null }>;
        };
      };
    };
    update(patch: { latitude: number; longitude: number }): {
      eq(column: string, value: number): Promise<{ error: { message: string } | null }>;
    };
  };
};

function admin(): Db {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase n’est pas configuré.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as Db;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function limitOf(argv: string[]) {
  const index = argv.indexOf("--limit");
  const value = index >= 0 ? Number(argv[index + 1]) : Number.NaN;
  return Number.isInteger(value) && value > 0 ? value : null;
}

async function readHotel(id: number) {
  try {
    return await littleEmperorsJson(`/v2/hotels/${id}`, { method: "GET", signal: AbortSignal.timeout(25_000) });
  } catch (err) {
    if (err instanceof LittleEmperorsError && err.status === 429) {
      await sleep(5_000);
      return littleEmperorsJson(`/v2/hotels/${id}`, { method: "GET", signal: AbortSignal.timeout(25_000) });
    }
    throw err;
  }
}

async function main() {
  const write = process.argv.includes("--ecrire");
  const cap = limitOf(process.argv);
  const db = admin();
  const probe = await db.from("crm_le_hotels").select("le_hotel_id", { count: "exact", head: true }).is("latitude", null).order("le_hotel_id").limit(1);
  if (probe.error) throw new Error(probe.error.message);
  const missing = probe.count || 0;
  if (!write) {
    console.log(JSON.stringify({ sans_point: missing, ecrit: false, limite: cap }));
    return;
  }
  let written = 0;
  let without = 0;
  let seen = 0;
  const attempted = new Set<number>();
  while (cap == null || seen < cap) {
    const size = Math.min(PAGE, cap == null ? PAGE : cap - seen);
    const { data, error } = await db.from("crm_le_hotels").select("le_hotel_id").is("latitude", null).order("le_hotel_id").limit(size);
    if (error) throw new Error(error.message);
    const ids = (data || [])
      .map((row) => Number(row.le_hotel_id))
      .filter((id) => Number.isInteger(id) && id > 0 && !attempted.has(id));
    if (!ids.length) break;
    for (const id of ids) {
      attempted.add(id);
      await sleep(GAP_MS);
      const payload = await readHotel(id);
      const point = pointFromLeHotel(payload);
      seen += 1;
      if (!point) {
        without += 1;
        continue;
      }
      const { error: updateError } = await db.from("crm_le_hotels").update(point).eq("le_hotel_id", id);
      if (updateError) throw new Error(updateError.message);
      written += 1;
    }
  }
  console.log(JSON.stringify({ sans_point: missing, ecrit: written, sans_coordonnee: without }));
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : "échec");
    process.exit(1);
  });
