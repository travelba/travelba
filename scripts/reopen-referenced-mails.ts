/**
 * Reprend les mails écartés 400 jours qui citent un PNR.
 * Par défaut : simulation, aucune écriture.
 *
 *   npx tsx scripts/reopen-referenced-mails.ts
 *   NODE_OPTIONS='--conditions=react-server' npx tsx scripts/reopen-referenced-mails.ts --apply
 *
 * --apply dépose le mail sur le dossier unique, ou le remet dans la file du cron
 * s’il n’y a pas encore de dossier. Le cron garde son délai et son lot de 8.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { parseExtractPayloadSafe } from "../lib/crm/ingest-types";
import {
  collectReservationRefs,
  decideReferenceMail,
  type ReferenceBooking,
} from "../lib/crm/reservation-open";

const apply = process.argv.includes("--apply");

type MailRow = {
  id: string;
  subject: string | null;
  body_text: string | null;
  confirmation_refs: string[] | null;
  extract: unknown;
  status: string;
  warnings: { file?: string; message?: string }[] | null;
};

function foldRef(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

async function bookingsFor(admin: SupabaseClient, refs: string[]): Promise<ReferenceBooking[]> {
  const wanted = [...new Set(refs.map(foldRef).filter(Boolean))];
  if (!wanted.length) return [];
  const itemFilter = wanted.map((ref) => `confirmation_ref.ilike.${ref}`).join(",");
  const [items, attached] = await Promise.all([
    admin.from("crm_booking_items").select("booking_id, confirmation_ref").or(itemFilter).limit(80),
    admin
      .from("crm_email_ingest")
      .select("created_booking_id, confirmation_refs")
      .eq("status", "attached")
      .not("created_booking_id", "is", null)
      .overlaps("confirmation_refs", wanted)
      .limit(80),
  ]);
  const byBooking = new Map<string, Set<string>>();
  const add = (bookingId: string | null, ref: string | null) => {
    if (!bookingId || !ref) return;
    const code = foldRef(ref);
    if (!wanted.includes(code)) return;
    const set = byBooking.get(bookingId) || new Set<string>();
    set.add(code);
    byBooking.set(bookingId, set);
  };
  for (const row of items.data || []) add(row.booking_id as string, row.confirmation_ref as string);
  for (const row of attached.data || []) {
    for (const ref of (row.confirmation_refs as string[] | null) || []) add(row.created_booking_id as string, ref);
  }
  const ids = [...byBooking.keys()];
  if (!ids.length) return [];
  const { data } = await admin.from("crm_bookings").select("id, customer_id, reference, title, status").in("id", ids);
  return (data || [])
    .filter((row) => row.status !== "cancelled")
    .map((row) => ({
      bookingId: row.id as string,
      customerId: (row.customer_id as string | null) || null,
      reference: row.reference as string,
      title: (row.title as string | null) || null,
      refs: [...(byBooking.get(row.id as string) || [])],
    }));
}

async function main() {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) throw new Error("SUPABASE_SERVICE_ROLE_KEY manquant.");
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const far = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await admin
    .from("crm_email_ingest")
    .select("id, subject, body_text, confirmation_refs, extract, status, warnings, rematch_attempted_at")
    .in("status", ["parsed", "matched"])
    .gt("rematch_attempted_at", far)
    .limit(200);
  if (error) throw new Error(error.message);
  const mails = (data || []) as MailRow[];
  const lines: {
    id: string;
    sujet: string;
    refs: string[];
    decision: string;
    dossier: string | null;
  }[] = [];
  for (const mail of mails) {
    const refs = collectReservationRefs({
      subject: mail.subject,
      body: mail.body_text,
      confirmationRefs: mail.confirmation_refs,
      extract: mail.extract ? parseExtractPayloadSafe(mail.extract) : null,
    });
    if (!refs.length) {
      lines.push({ id: mail.id, sujet: mail.subject || "", refs, decision: "exclu", dossier: null });
      continue;
    }
    const decision = decideReferenceMail(refs, await bookingsFor(admin, refs));
    lines.push({
      id: mail.id,
      sujet: mail.subject || "",
      refs,
      decision: decision.action === "attach" ? "rattacher" : "attente",
      dossier: decision.action === "attach" ? `${decision.reference}${decision.title ? ` — ${decision.title}` : ""}` : null,
    });
  }
  const summary = {
    mode: apply ? "apply" : "simulation",
    ecartes: mails.length,
    rattacher: lines.filter((row) => row.decision === "rattacher").length,
    attente: lines.filter((row) => row.decision === "attente").length,
    exclus: lines.filter((row) => row.decision === "exclu").length,
    lignes: lines,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!apply) return;
  const { attachReferencedMail, releaseReferencedReread } = await import("../lib/crm/reservation-open-run");
  let written = 0;
  for (const line of lines) {
    if (line.decision === "exclu") continue;
    const { data: row } = await admin.from("crm_email_ingest").select("*").eq("id", line.id).maybeSingle();
    if (!row || (row.status !== "parsed" && row.status !== "matched")) continue;
    if (line.decision === "rattacher") {
      const refs = collectReservationRefs({
        subject: row.subject,
        body: row.body_text,
        confirmationRefs: row.confirmation_refs,
        extract: row.extract ? parseExtractPayloadSafe(row.extract) : null,
      });
      const decision = decideReferenceMail(refs, await bookingsFor(admin, refs));
      if (decision.action !== "attach") continue;
      const result = await attachReferencedMail(admin, row, decision);
      if (result.wrote || result.bookingId) written += 1;
    } else {
      await releaseReferencedReread(admin, row);
      written += 1;
    }
  }
  console.log(JSON.stringify({ ecrits: written }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "simulation impossible");
  process.exit(1);
});
