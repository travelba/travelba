/**
 * Un passage du cron : 55 fiches sans point. Sec par défaut.
 *
 *   npx tsx scripts/backfill-le-hotel-coords.ts
 *   npx tsx scripts/backfill-le-hotel-coords.ts --ecrire
 *   npx tsx scripts/backfill-le-hotel-coords.ts --ecrire --limit 10
 */
import { createClient } from "@supabase/supabase-js";
import { fillMissingLeCoordinates, LE_COORD_PER_RUN } from "../lib/crm/le-hotel-coords";

type Db = {
  from(table: string): {
    select(columns: string, options?: { count?: "exact"; head?: boolean }): {
      is(column: string, value: null): {
        eq(column: string, value: boolean): {
          order(column: string): {
            limit(count: number): Promise<{ count: number | null; error: { message: string } | null }>;
          };
        };
      };
    };
  };
};

function admin(): Db {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase n’est pas configuré.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as Db;
}

function limitOf(argv: string[]) {
  const index = argv.indexOf("--limit");
  const value = index >= 0 ? Number(argv[index + 1]) : Number.NaN;
  return Number.isInteger(value) && value > 0 ? value : LE_COORD_PER_RUN;
}

async function main() {
  const write = process.argv.includes("--ecrire");
  const limit = limitOf(process.argv);
  const db = admin();
  const probe = await db
    .from("crm_le_hotels")
    .select("le_hotel_id", { count: "exact", head: true })
    .is("latitude", null)
    .eq("coord_absent", false)
    .order("le_hotel_id")
    .limit(1);
  if (probe.error) throw new Error(probe.error.message);
  const missing = probe.count || 0;
  if (!write) {
    console.log(JSON.stringify({ sans_point: missing, passage: limit, ecrit: false }));
    return;
  }
  const result = await fillMissingLeCoordinates({ limit });
  console.log(JSON.stringify({ sans_point: missing, passage: limit, ...result }));
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : "échec");
    process.exit(1);
  });
