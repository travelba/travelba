/**
 * Rattrapage des fiches hôtel déjà vérifiées qui n’ont aucune photo dans le bucket.
 * Catalogue ou fournisseur d’abord, puis la page du site officiel. Aucun e-mail.
 * Les photos déposées sont recopiées sur les cartes de la fiche qui n’en ont pas.
 *
 * Sec par défaut. Rien n’est écrit.
 *   npx tsx scripts/one-shot/backfill-verified-hotel-photos.ts
 *   npx tsx scripts/one-shot/backfill-verified-hotel-photos.ts --ecrire
 *
 * Sur la production (travelba.fr, VERCEL_ENV=production, ou la base
 * fsmfozxgujskluxakeoq), --ecrire seul est refusé. La phrase exacte est exigée :
 *   npx tsx scripts/one-shot/backfill-verified-hotel-photos.ts --ecrire --confirmer=JE_CONFIRME_LE_RATTRAPAGE_PRODUCTION
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { hotelProfileFromRow } from "../../lib/crm/hotel-profile";
import {
  HOTEL_PHOTO_BACKFILL_CONFIRM,
  completerPhotosFiche,
  hotelPhotoBackfillDecision,
  planVerifiedHotelPhotoBackfill,
} from "../../lib/crm/hotel-enrich";

function loadEnv() {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const raw = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (!process.env[key]) process.env[key] = val;
  }
}

function confirmArg() {
  const flag = process.argv.find((arg) => arg.startsWith("--confirmer="));
  if (flag) return flag.slice("--confirmer=".length);
  return process.env.HOTEL_PHOTO_BACKFILL_CONFIRM || "";
}

async function main() {
  const write = process.argv.includes("--ecrire") && !process.argv.includes("--dry-run");
  loadEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const decision = hotelPhotoBackfillDecision({
    write,
    confirm: confirmArg(),
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
    vercelEnv: process.env.VERCEL_ENV,
    supabaseUrl: url,
  });
  if (write && !decision.ecrire) {
    console.error(`Refusé : confirmation explicite requise (${decision.motif}).`);
    console.error(`Relancer avec --ecrire --confirmer=${HOTEL_PHOTO_BACKFILL_CONFIRM}`);
    process.exit(1);
  }
  if (!url || !key) throw new Error("Supabase n’est pas configuré.");
  const admin = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await admin
    .from("crm_hotel_profiles")
    .select("id, name_key, city_key, hotel_name, city, country, address, website, description, contacts, photos, sources, status, attempts, last_searched_at, last_verified_at")
    .in("status", ["verified", "prete"]);
  if (error) throw new Error(error.message);
  const rows = (data || []) as { hotel_name?: string; city?: string; status?: string; website?: string; photos?: unknown }[];
  const plan = planVerifiedHotelPhotoBackfill(rows);
  console.log(`${decision.ecrire ? "Écriture" : "Simulation"} : ${plan.length} fiche${plan.length > 1 ? "s" : ""} vérifiée${plan.length > 1 ? "s" : ""} sans photo.`);
  for (const line of plan) console.log(`- ${line.nom} · ${line.ville || "ville absente"}${line.site ? ` · ${line.site}` : ""}`);
  if (!decision.ecrire) {
    console.log(`Rien n’a été écrit. Hors production : --ecrire. En production : --ecrire --confirmer=${HOTEL_PHOTO_BACKFILL_CONFIRM}`);
    return;
  }
  let corrected = 0;
  for (const row of data || []) {
    const profile = hotelProfileFromRow(row as Record<string, unknown>);
    if (!profile) continue;
    const listed = plan.some((line) => line.nom === profile.hotel_name && line.ville === profile.city);
    if (!listed) continue;
    const filled = await completerPhotosFiche(admin as SupabaseClient, profile);
    const count = filled?.photos.length || 0;
    if (count) corrected += 1;
    console.log(`  ${profile.hotel_name} : ${count ? `${count} photo${count > 1 ? "s" : ""}` : "aucune photo trouvée"}`);
  }
  console.log(`Fiches corrigées : ${corrected}.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "echec");
  process.exit(1);
});
