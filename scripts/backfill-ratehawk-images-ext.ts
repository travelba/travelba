/**
 * Copie les photos RateHawk encore dans le JSON vers la colonne images_ext.
 * Lots de 200. On peut arrêter et relancer. raw n’est pas supprimé.
 *
 *   npx tsx scripts/backfill-ratehawk-images-ext.ts
 *   npx tsx scripts/backfill-ratehawk-images-ext.ts --ecrire
 */
import { createClient } from "@supabase/supabase-js";

const BATCH = 200;
const MAX_BATCHES = 2000;

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase n’est pas configuré.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function pending(db: ReturnType<typeof admin>) {
  const probe = await db
    .from("crm_ratehawk_hotels")
    .select("hid", { count: "exact", head: true })
    .eq("images", "[]")
    .is("images_ext", null);
  if (probe.error) throw new Error(probe.error.message);
  return probe.count || 0;
}

async function main() {
  const write = process.argv.includes("--ecrire");
  const db = admin();
  const left = await pending(db);
  if (!write) {
    console.log(JSON.stringify({ a_copier: left, ecrit: false }));
    return;
  }
  let copied = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const step = await db.rpc("crm_ratehawk_copy_images_ext", { batch_size: BATCH });
    if (step.error) throw new Error(step.error.message);
    const count = Number(step.data || 0);
    if (!count) break;
    copied += count;
  }
  console.log(JSON.stringify({ copies: copied, reste: await pending(db), ecrit: true }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
