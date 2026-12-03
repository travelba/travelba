import { McpWriteError } from "@/lib/crm/mcp-write";
import type { CrmEmailIngest } from "@/lib/crm/types";

/** Boîtes où un message peut être lu même sans le label reservations-tba. */
export const GMAIL_ATTACH_MAILBOXES = ["benjamin@travelba.fr", "contact@travelba.fr"] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type GmailIngestSnap = {
  id: string;
  gmail_message_id: string;
  status: string;
  label: string | null;
  subject: string | null;
  from_email: string | null;
  extract: unknown;
};

export type GmailAttachEffects = {
  loadBooking: (input: Record<string, unknown>) => Promise<{ id: string; reference: string | null; visible_to_client: boolean }>;
  findIngest: (messageId: string) => Promise<GmailIngestSnap | null>;
  peek: (messageId: string) => Promise<{ mailbox: string; subject: string; from: string } | null>;
  capture: (messageId: string) => Promise<GmailIngestSnap>;
  ingest: (row: GmailIngestSnap, mailbox: string | null) => Promise<void>;
  attach: (ingestId: string, bookingId: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function confirmed(input: Record<string, unknown>) {
  if (input.confirmer === true) return true;
  if (input.confirmer == null || input.confirmer === false) return false;
  throw new McpWriteError("confirmer est vrai ou faux.");
}

function needsParse(row: GmailIngestSnap) {
  return row.status === "received" || row.status === "error" || row.extract == null;
}

/**
 * Dépose un message Gmail sur un dossier, même hors label et hors file.
 * La chaîne d’ingest reste la même : pièce masquée, visibilité du séjour inchangée, aucun envoi.
 * Sans confirmer, aperçu seulement.
 */
export async function rattacherMessageGmail(input: Record<string, unknown>, effects: GmailAttachEffects = liveEffects()) {
  const messageId = text(input.message_id || input.gmail_message_id);
  if (!messageId || messageId.length > 80) throw new McpWriteError("Indiquez l’identifiant du message Gmail.");
  const booking = await effects.loadBooking(input);
  const existing = await effects.findIngest(messageId);
  const peeked = existing ? null : await effects.peek(messageId);
  if (!existing && !peeked) {
    throw new McpWriteError("Message Gmail introuvable dans les boîtes benjamin@travelba.fr et contact@travelba.fr.");
  }
  const preview = {
    envoye: false,
    ecrit: false,
    apercu: true,
    message_id: messageId,
    boite: peeked?.mailbox || null,
    objet: existing?.subject || peeked?.subject || "",
    expediteur: existing?.from_email || peeked?.from || "",
    label: existing?.label || null,
    deja_en_file: Boolean(existing),
    dossier_id: booking.id,
    reference: booking.reference,
    visible_to_client: booking.visible_to_client === true,
    visible_client_modifie: false,
    pieces_masquees: true,
  };
  if (!confirmed(input)) return preview;
  const row = existing || (await effects.capture(messageId));
  if (needsParse(row)) await effects.ingest(row, peeked?.mailbox || null);
  const attached = await effects.attach(row.id, booking.id, input);
  return {
    ...preview,
    ...attached,
    ecrit: true,
    apercu: false,
    envoye: false,
    visible_client_modifie: false,
    pieces_masquees: true,
    visible_to_client: booking.visible_to_client === true,
  };
}

function liveEffects(): GmailAttachEffects {
  return {
    loadBooking: (input) => loadBooking(input),
    findIngest: (messageId) => findIngest(messageId),
    peek: (messageId) => peekMessage(messageId),
    capture: (messageId) => captureMessage(messageId),
    ingest: (row, mailbox) => ingestMessage(row, mailbox),
    attach: (ingestId, bookingId, input) => attachMessage(ingestId, bookingId, input),
  };
}

async function admin() {
  const { createServiceClient } = await import("@/lib/supabase/admin");
  return createServiceClient();
}

async function loadBooking(input: Record<string, unknown>) {
  const db = await admin();
  const dossier = text(input.dossier_id);
  const reference = text(input.reference);
  if (dossier && !UUID.test(dossier)) throw new McpWriteError("Dossier invalide.");
  if (!dossier && !reference) throw new McpWriteError("Indiquez le dossier.");
  const column = dossier ? "id" : "reference";
  const value = dossier || reference;
  const { data, error } = await db
    .from("crm_bookings")
    .select("id, reference, visible_to_client")
    .eq(column, value)
    .limit(2);
  if (error) throw new McpWriteError("Dossier introuvable.");
  const rows = (data || []) as { id: string; reference: string | null; visible_to_client: boolean | null }[];
  if (!rows.length) throw new McpWriteError("Dossier introuvable.");
  if (rows.length > 1) throw new McpWriteError("Plusieurs dossiers portent cette référence. Indiquez l’identifiant.");
  return { id: rows[0].id, reference: rows[0].reference, visible_to_client: rows[0].visible_to_client === true };
}

async function findIngest(messageId: string) {
  const db = await admin();
  const { data, error } = await db
    .from("crm_email_ingest")
    .select("id, gmail_message_id, status, label, subject, from_email, extract")
    .eq("gmail_message_id", messageId)
    .maybeSingle();
  if (error || !data) return null;
  return data as GmailIngestSnap;
}

async function peekMessage(messageId: string) {
  const { getMessage } = await import("@/lib/crm/gmail");
  for (const mailbox of GMAIL_ATTACH_MAILBOXES) {
    try {
      const message = await getMessage(messageId, mailbox);
      if (!message?.id) continue;
      return { mailbox, subject: message.subject || "", from: message.fromEmail || message.from || "" };
    } catch {
      continue;
    }
  }
  return null;
}

async function captureMessage(messageId: string) {
  const db = await admin();
  const { error } = await db.from("crm_email_ingest").upsert(
    { gmail_message_id: messageId, label: "manuel", status: "received" },
    { onConflict: "gmail_message_id", ignoreDuplicates: true }
  );
  if (error) throw new McpWriteError("Le message n’a pas pu être mis en file.");
  const row = await findIngest(messageId);
  if (!row) throw new McpWriteError("Le message n’a pas pu être mis en file.");
  return row;
}

async function ingestMessage(row: GmailIngestSnap, mailbox: string | null) {
  const { processEmailIngestRow } = await import("@/lib/crm/email-ingest");
  await processEmailIngestRow(row as CrmEmailIngest, {
    mailbox: mailbox || undefined,
    autoSettle: false,
    keep: true,
  });
}

async function attachMessage(ingestId: string, bookingId: string, input: Record<string, unknown>) {
  const { settleEmail } = await import("@/lib/crm/mcp-write");
  return settleEmail({
    id: ingestId,
    action: "rattacher",
    dossier_id: bookingId,
    cartes: input.cartes,
    repartir: input.repartir === true,
    forcer: input.forcer === true,
  }) as Promise<Record<string, unknown>>;
}
