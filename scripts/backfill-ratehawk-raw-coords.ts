/**
 * Recopie le point GPS déjà présent dans le JSON Ratehawk vers les colonnes.
 * N’appelle pas ETG. Les autres hôtels sans point sont relus par le cron horaire.
 *
 *   npx tsx scripts/backfill-ratehawk-raw-coords.ts
 *   npx tsx scripts/backfill-ratehawk-raw-coords.ts --ecrire
 */
import { createClient } from "@supabase/supabase-js";
import { planCoordinateBackfill } from "../lib/crm/ratehawk/content";

const PAGE = 500;

type Row = { hid?: unknown; raw?: unknown };

type Db = {
  from(table: string): {
    select(columns: string, options?: { count?: "exact"; head?: boolean }): {
      is(column: string, value: null): {
        not(column: string, operator: string, value: null): {
          order(column: string): {
            range(from: number, to: number): Promise<{ data: Row[] | null; error: { message: string } | null; count: number | null }>;
            limit(count: number): Promise<{ data: Row[] | null; error: { message: string } | null; count: number | null }>;
          };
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

async function main() {
  const write = process.argv.includes("--ecrire");
  const db = admin();
  const probe = await db
    .from("crm_ratehawk_hotels")
    .select("hid", { count: "exact", head: true })
    .is("latitude", null)
    .not("raw->latitude", "is", null)
    .order("hid")
    .limit(1);
  if (probe.error) throw new Error(probe.error.message);
  const pending = probe.count || 0;
  if (!write) {
    console.log(JSON.stringify({ a_copier: pending, ecrit: false }));
    return;
  }
  let copied = 0;
  for (;;) {
    const { data, error } = await db
      .from("crm_ratehawk_hotels")
      .select("hid, raw")
      .is("latitude", null)
      .not("raw->latitude", "is", null)
      .order("hid")
      .range(0, PAGE - 1);
    if (error) throw new Error(error.message);
    const plan = planCoordinateBackfill((data || []).map((row) => ({ hid: Number(row.hid), raw: row.raw })));
    if (!plan.copied.length) break;
    for (const row of plan.copied) {
      const { error: updateError } = await db
        .from("crm_ratehawk_hotels")
        .update({ latitude: row.latitude, longitude: row.longitude })
        .eq("hid", row.hid);
      if (updateError) throw new Error(updateError.message);
      copied += 1;
    }
  }
  console.log(JSON.stringify({ a_copier: pending, ecrit: copied }));
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : "échec");
    process.exit(1);
  });
