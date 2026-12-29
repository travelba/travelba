#!/usr/bin/env node
/**
 * Archive les passeports en trop : un livret actif par voyageur et par nationalité.
 * Dry-run par défaut. --apply écrit archived_at. Aucune suppression.
 * Le journal ne contient ni numéro de passeport, ni MRZ, ni fichier.
 *
 *   npx tsx scripts/archive-duplicate-passports.mjs
 *   npx tsx scripts/archive-duplicate-passports.mjs --apply
 *
 * Lit NEXT_PUBLIC_SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY.
 */
import { createClient } from "@supabase/supabase-js";
import {
  formatPassportArchivePlan,
  loadPassportArchiveRows,
  planPassportArchive,
} from "../lib/crm/passport-archive.ts";
import { parisTodayIso } from "../lib/crm/dates.ts";

const apply = process.argv.includes("--apply");
const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
if (!url || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis.");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

function holderName(person) {
  return [person?.first_name, person?.last_name].filter(Boolean).join(" ").trim() || "Voyageur";
}

async function loadNames(docs) {
  const customerIds = [...new Set(docs.map((doc) => doc.customer_id))];
  const companionIds = [...new Set(docs.map((doc) => doc.companion_id).filter(Boolean))];
  const names = new Map();
  for (let index = 0; index < customerIds.length; index += 100) {
    const slice = customerIds.slice(index, index + 100);
    const { data, error } = await supabase.from("crm_customers").select("id, first_name, last_name").in("id", slice);
    if (error) throw new Error(error.message);
    for (const row of data || []) names.set(`${row.id}\u0000`, holderName(row));
  }
  for (let index = 0; index < companionIds.length; index += 100) {
    const slice = companionIds.slice(index, index + 100);
    const { data, error } = await supabase
      .from("crm_travel_companions")
      .select("id, customer_id, first_name, last_name")
      .in("id", slice);
    if (error) throw new Error(error.message);
    for (const row of data || []) names.set(`${row.customer_id}\u0000${row.id}`, holderName(row));
  }
  return names;
}

const docs = await loadPassportArchiveRows(supabase);
const plan = planPassportArchive(docs, parisTodayIso());
const names = await loadNames(docs);
const lines = formatPassportArchivePlan(plan, names, docs);
const review = plan.decisions.filter((row) => row.status === "a_verifier").length;
const keepers = plan.decisions.filter((row) => row.status === "garde" && row.documentIds.length > 1).length;

console.log(apply ? "Mode écriture." : "Dry-run : rien n’est écrit.");
console.log(`Passeports lus : ${docs.length}`);
console.log(`Groupes à archiver : ${keepers}`);
console.log(`À vérifier (nationalité absente) : ${review}`);
console.log(`À archiver : ${plan.archiveIds.length}`);
for (const line of lines) console.log(line);

if (!apply) {
  console.log("Relancer avec --apply pour archiver. Les lignes et les fichiers restent.");
  process.exit(0);
}

const stamp = new Date().toISOString();
for (let index = 0; index < plan.archiveIds.length; index += 100) {
  const slice = plan.archiveIds.slice(index, index + 100);
  const { error } = await supabase.from("crm_travel_documents").update({ archived_at: stamp }).in("id", slice);
  if (error) {
    console.error(error.code || "écriture impossible");
    process.exit(1);
  }
}
for (let index = 0; index < plan.restoreIds.length; index += 100) {
  const slice = plan.restoreIds.slice(index, index + 100);
  const { error } = await supabase.from("crm_travel_documents").update({ archived_at: null }).in("id", slice);
  if (error) {
    console.error(error.code || "écriture impossible");
    process.exit(1);
  }
}
console.log(`Archivés : ${plan.archiveIds.length}. Rétablis : ${plan.restoreIds.length}.`);
