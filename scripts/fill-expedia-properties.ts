/**
 * Remplit crm_expedia_properties depuis l’API Rapid de test.
 * Refus si l’URL Supabase est la production. N’invente aucune fiche.
 *
 *   EXPEDIA_RAPID_ENV=test npx tsx scripts/fill-expedia-properties.ts
 *   EXPEDIA_RAPID_ENV=test npx tsx scripts/fill-expedia-properties.ts --ecrire
 */
import { createClient } from "@supabase/supabase-js";
import { foldHotelLabel } from "../lib/crm/hotel-catalog";
import { expediaCacheGuard, readParisExpediaContent } from "../lib/crm/hotel-providers/expedia-catalog-fill";

async function main() {
  const refused = expediaCacheGuard();
  if (refused) throw new Error(refused);
  const write = process.argv.includes("--ecrire");
  const found = await readParisExpediaContent();
  const summary = {
    region: found.region,
    identifiants: found.requested,
    fiches_lues: found.rows.length,
    ritz: found.rows.filter((row) => foldHotelLabel(row.name).includes("ritz")).length,
    ecrit: false,
  };
  console.log(JSON.stringify(summary));
  if (!found.rows.length || !write) return;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY manquant.");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  let written = 0;
  for (let from = 0; from < found.rows.length; from += 100) {
    const slice = found.rows.slice(from, from + 100);
    const { error } = await db.from("crm_expedia_properties").upsert(slice, { onConflict: "property_id" });
    if (error) throw new Error(error.message);
    written += slice.length;
  }
  console.log(JSON.stringify({ ecrit: true, fiches: written }));
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : "erreur";
  console.error(message.slice(0, 180));
  process.exit(1);
});
