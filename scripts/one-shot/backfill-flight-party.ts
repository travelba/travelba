/**
 * Recopie sur chaque vol les passagers des e-mails déjà rattachés.
 * Même vol, même date. Aucun doublon. Le prix et la visibilité ne changent pas.
 *
 *   npx tsx scripts/one-shot/backfill-flight-party.ts
 *   npx tsx scripts/one-shot/backfill-flight-party.ts --apply
 *
 * Sans --apply, rien n’est écrit. Les lignes ne portent ni nom, ni e-mail, ni numéro.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { flightPartySourcesFromExtract, planFlightPartyRepair, type FlightPartySource } from "../../lib/crm/flight-party";
import type { MatchableItem } from "../../lib/crm/item-match";

function loadEnv() {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const raw = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

type FlightRow = MatchableItem & { id: string; booking_id: string; lifecycle?: string | null };

async function loadPage<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
) {
  const rows: T[] = [];
  for (let from = 0; from < 50000; from += 500) {
    const { data, error } = await fetchPage(from, from + 499);
    if (error) throw new Error("Lecture impossible.");
    rows.push(...(data || []));
    if (!data || data.length < 500) break;
  }
  return rows;
}

async function sourcesByBooking(admin: SupabaseClient) {
  const grouped = new Map<string, FlightPartySource[]>();
  const rows = await loadPage<{ created_booking_id: string | null; extract: unknown }>((from, to) =>
    admin
      .from("crm_email_ingest")
      .select("created_booking_id, extract")
      .eq("status", "attached")
      .not("created_booking_id", "is", null)
      .order("id")
      .range(from, to)
  );
  for (const row of rows) {
    if (!row.created_booking_id) continue;
    const sources = flightPartySourcesFromExtract(row.extract);
    if (!sources.length) continue;
    const list = grouped.get(row.created_booking_id) || [];
    list.push(...sources);
    grouped.set(row.created_booking_id, list);
  }
  return grouped;
}

async function main() {
  const apply = process.argv.includes("--apply");
  loadEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase n’est pas configuré.");
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const [flights, sources, bookings] = await Promise.all([
    loadPage<FlightRow>((from, to) =>
      admin
        .from("crm_booking_items")
        .select("id, booking_id, kind, confirmation_ref, start_at, details, lifecycle")
        .eq("kind", "flight")
        .order("id")
        .range(from, to)
    ),
    sourcesByBooking(admin),
    loadPage<{ id: string; reference: string | null }>((from, to) =>
      admin.from("crm_bookings").select("id, reference").order("id").range(from, to)
    ),
  ]);
  const reference = new Map(bookings.map((row) => [row.id, row.reference || row.id.slice(0, 8)]));
  const byBooking = new Map<string, FlightRow[]>();
  for (const flight of flights) {
    const list = byBooking.get(flight.booking_id) || [];
    list.push(flight);
    byBooking.set(flight.booking_id, list);
  }
  let dossiers = 0;
  let vols = 0;
  let added = 0;
  const writes: { id: string; bookingId: string; details: Record<string, unknown>; added: number }[] = [];
  for (const [bookingId, cards] of byBooking) {
    const party = sources.get(bookingId);
    if (!party?.length) continue;
    const plan = planFlightPartyRepair(cards, party);
    if (!plan.length) continue;
    dossiers += 1;
    for (const row of plan) {
      vols += 1;
      added += row.added;
      writes.push({ id: row.id, bookingId, details: row.details, added: row.added });
    }
    const dossierAdded = plan.reduce((sum, row) => sum + row.added, 0);
    console.log(`${reference.get(bookingId) || "dossier"} vols=${plan.length} ajoutes=${dossierAdded}`);
  }
  console.log(
    `mode=${apply ? "apply" : "simulation"} dossiers=${byBooking.size} dossiers_a_corriger=${dossiers} vols_a_corriger=${vols} passagers_ajoutes=${added}`
  );
  if (!apply) return;
  let written = 0;
  for (const row of writes) {
    const { error } = await admin.from("crm_booking_items").update({ details: row.details }).eq("id", row.id);
    if (error) {
      console.log(`${reference.get(row.bookingId) || "dossier"} echec`);
      continue;
    }
    written += 1;
  }
  console.log(`ecrits=${written}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Rattrapage interrompu.");
  process.exitCode = 1;
});
