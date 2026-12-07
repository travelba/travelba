/**
 * Rattrapage des fiches hôtel déjà vérifiées qui n’ont aucune photo dans le bucket.
 * Catalogue ou fournisseur d’abord, puis la page du site officiel. Aucun e-mail.
 *
 * Sec par défaut. Rien n’est écrit.
 *   npx tsx scripts/one-shot/backfill-verified-hotel-photos.ts
 *   npx tsx scripts/one-shot/backfill-verified-hotel-photos.ts --ecrire
 *
 * --ecrire est refusé sur la production (site travelba.fr, VERCEL_ENV=production,
 * ou la base fsmfozxgujskluxakeoq).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { hotelProfileFromRow } from "../../lib/crm/hotel-profile";
import { completerPhotosFiche, planVerifiedHotelPhotoBackfill, verifiedHotelPhotoBackfillBlocked } from "../../lib/crm/hotel-enrich";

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

async function main() {
  const write = process.argv.includes("--ecrire") && !process.argv.includes("--dry-run");
  loadEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const blocked = verifiedHotelPhotoBackfillBlocked({
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
    vercelEnv: process.env.VERCEL_ENV,
    supabaseUrl: url,
  });
  if (write && blocked) {
    console.error(`Refusé : ce script n’écrit pas en production (${blocked}).`);
    process.exit(1);
  }
  if (!url || !key) throw new Error("Supabase n’est pas configuré.");
  const admin = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await admin
    .from("crm_hotel_profiles")
    .select("id, name_key, city_key, hotel_name, city, country, website, status, photos")
    .in("status", ["verified", "prete"]);
  if (error) throw new Error(error.message);
  const rows = (data || []) as { hotel_name?: string; city?: string; status?: string; website?: string; photos?: unknown }[];
  const plan = planVerifiedHotelPhotoBackfill(rows);
  console.log(`${write ? "Écriture" : "Simulation"} : ${plan.length} fiche${plan.length > 1 ? "s" : ""} vérifiée${plan.length > 1 ? "s" : ""} sans photo.`);
  for (const line of plan) console.log(`- ${line.nom} · ${line.ville || "ville absente"}${line.site ? ` · ${line.site}` : ""}`);
  if (!write) {
    console.log("Rien n’a été écrit. Relancer avec --ecrire hors production pour déposer les photos.");
    return;
  }
  for (const row of data || []) {
    const profile = hotelProfileFromRow(row as Record<string, unknown>);
    if (!profile) continue;
    const listed = plan.some((line) => line.nom === profile.hotel_name && line.ville === profile.city);
    if (!listed) continue;
    const filled = await completerPhotosFiche(admin as SupabaseClient, profile);
    const count = filled?.photos.length || 0;
    console.log(`  ${profile.hotel_name} : ${count ? `${count} photo${count > 1 ? "s" : ""}` : "aucune photo trouvée"}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "echec");
  process.exit(1);
});
