/**
 * Repasse les mails de réservation encore en file.
 * Par défaut : simulation, aucune écriture.
 * Après la mise en ligne, le cron gmail-ingest refait le même passage, idempotent.
 *
 *   npx tsx scripts/reprocess-pending-reservations.ts
 *   NODE_OPTIONS='--conditions=react-server' npx tsx scripts/reprocess-pending-reservations.ts --apply
 *
 * --apply ouvre les dossiers. Ne pas le lancer sans avoir lu la simulation.
 */
import { createClient } from "@supabase/supabase-js";
import { parseExtractPayloadSafe } from "../lib/crm/ingest-types";
import { planReservationOpens, stayIsOpenable, type ReservationMail } from "../lib/crm/reservation-open";
import type { CrmEmailIngest } from "../lib/crm/types";

const apply = process.argv.includes("--apply");

async function main() {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) throw new Error("SUPABASE_SERVICE_ROLE_KEY manquant.");
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await admin
    .from("crm_email_ingest")
    .select("id, received_at, status, extract, candidates, rematch_attempts")
    .in("status", ["parsed", "matched"])
    .is("created_booking_id", null)
    .not("extract", "is", null)
    .gte("received_at", since)
    .order("received_at", { ascending: true })
    .limit(500);
  if (error) throw new Error(error.message);
  const mails: ReservationMail[] = (data || []).map((row) => ({
    id: row.id as string,
    receivedAt: (row.received_at as string | null) || null,
    extract: parseExtractPayloadSafe(row.extract),
    candidates: (row.candidates as ReservationMail["candidates"]) || [],
  }));
  const plan = planReservationOpens(mails);
  const openable = mails.filter((mail) => stayIsOpenable(mail.extract, mail.receivedAt)).length;
  const summary = {
    mode: apply ? "apply" : "simulation",
    mails: mails.length,
    openable,
    dossiers: plan.dossiers,
    fiches: plan.fiches,
    rattaches: plan.openings.filter((row) => row.action === "attach").length,
    ecartes: plan.skipped.length,
    groupes: plan.openings.map((row) => ({
      action: row.action,
      titulaire: `${row.holder.first_name} ${row.holder.last_name}`,
      a_verifier: row.verify,
      voyageurs: row.travelers.length,
      mails: row.mailIds.length,
      refs: row.refs,
      suggestion: row.suggestion ? `${row.suggestion.label} (${row.suggestion.score})` : null,
    })),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!apply) return;
  let rematchEmailIngestRow: typeof import("../lib/crm/email-ingest").rematchEmailIngestRow;
  try {
    ({ rematchEmailIngestRow } = await import("../lib/crm/email-ingest"));
  } catch (error) {
    throw new Error(
      error instanceof Error && /Server Component|server-only/i.test(error.message)
        ? "Relancez avec NODE_OPTIONS='--conditions=react-server'."
        : error instanceof Error
          ? error.message
          : "écriture impossible"
    );
  }
  const ids = new Set(plan.openings.flatMap((row) => row.mailIds));
  const ordered = [...ids];
  let opened = 0;
  for (const id of ordered) {
    const { data: row, error: readError } = await admin.from("crm_email_ingest").select("*").eq("id", id).maybeSingle();
    if (readError || !row) continue;
    const result = await rematchEmailIngestRow(row as CrmEmailIngest);
    if (result.attached) opened += 1;
  }
  console.log(JSON.stringify({ ecrits: opened }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "simulation impossible");
  process.exit(1);
});
