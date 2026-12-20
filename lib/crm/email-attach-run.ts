import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { schedulePendingFlightRematch } from "@/lib/crm/email-flight-rematch";
import { syncAttachedFlightParty } from "@/lib/crm/flight-party";
import { closeIngestSiblings, noteIngestDecision } from "@/lib/crm/email-ingest";
import {
  attachmentSha256,
  bookingDocumentKind,
  emailDepositMessage,
  isDepositableAttachment,
  mailBodyFile,
  planEmailAttachmentCopies,
  planEmailCardCopies,
  type DepositOutcome,
  type MailBodySource,
} from "@/lib/crm/email-attach-files";
import { insertBookingDocument, placeWalletPass } from "@/lib/crm/booking-document-write";
import { documentVisibleOnDeposit } from "@/lib/crm/ticket-document-visibility";
import { syncCheckinWithPasses } from "@/lib/crm/online-checkin-db";
import { resolveStoredMime } from "@/lib/crm/file-mime";
import { downloadCrmFile, safeFileName, uploadCrmFile } from "@/lib/crm/files";
import { matchEmailToCard, type EmailCardRef, type EmailMention } from "@/lib/crm/email-card-match";
import { noteLeMailAnomalies } from "@/lib/crm/le-anomalies";
import { reconcileLeMailToApi, type LeMailStay } from "@/lib/crm/le-mail-reconcile";
import type { BookingExtract } from "@/lib/crm/ingest-types";
import type { CrmEmailIngest, EmailIngestAttachment } from "@/lib/crm/types";

type LoadedFile = {
  name: string;
  mime: string;
  bytes: Uint8Array;
  sha256: string;
};

function uploadExists(err: unknown) {
  const message = err instanceof Error ? err.message : String(err || "");
  return /already exists|duplicate/i.test(message);
}

/**
 * Copie les pièces du mail sur le dossier. Ne crée ni ne modifie aucune carte.
 * La même empreinte n’est pas déposée deux fois. Les images de signature sont laissées.
 */
/**
 * Carte qui reçoit les pièces. Null : elles restent sur le dossier.
 * Ne crée ni ne modifie aucune carte.
 */
export async function resolveEmailCardId(
  admin: SupabaseClient,
  bookingId: string,
  extract: BookingExtract | null | undefined
): Promise<string | null> {
  const { data, error } = await admin
    .from("crm_booking_items")
    .select("id, kind, title, supplier, confirmation_ref, start_at, end_at, amount, lifecycle, details")
    .eq("booking_id", bookingId);
  if (error) throw new Error("Cartes du dossier illisibles.");
  const mentions = (extract?.items || []) as EmailMention[];
  const cards = (data || []) as EmailCardRef[];
  for (const item of (extract?.items || []) as LeMailStay[]) {
    if (item?.kind !== "hotel") continue;
    const decision = reconcileLeMailToApi(cards, { ...item, kind: "hotel", document_status: extract?.document_status || null });
    if (decision.kind === "rattacher") return decision.carte_id;
  }
  return matchEmailToCard(cards, mentions);
}

export async function depositEmailAttachments(
  admin: SupabaseClient,
  bookingId: string,
  emailId: string,
  attachments: EmailIngestAttachment[] | null | undefined,
  bookingItemId?: string | null,
  body?: MailBodySource | null,
  itemIds?: string[] | null
): Promise<DepositOutcome> {
  const files: LoadedFile[] = [];
  let skipped = 0;
  let unreadable = 0;
  for (const att of attachments || []) {
    if (!att?.path) {
      unreadable += 1;
      continue;
    }
    let bytes: Uint8Array;
    let mime = att.mime_type || "";
    try {
      const downloaded = await downloadCrmFile(att.path);
      bytes = downloaded.bytes;
      mime = att.mime_type || downloaded.contentType || "";
    } catch {
      unreadable += 1;
      continue;
    }
    if (!bytes.byteLength) {
      unreadable += 1;
      continue;
    }
    const name = (att.name || "document").trim() || "document";
    if (!isDepositableAttachment({ name, mime, size: bytes.byteLength })) {
      skipped += 1;
      continue;
    }
    files.push({ name, mime, bytes, sha256: attachmentSha256(bytes) });
  }
  let fromBody = false;
  if (!files.length && unreadable === 0) {
    const fallback = mailBodyFile(body);
    if (fallback) {
      const bytes = new TextEncoder().encode(fallback.text);
      files.push({
        name: fallback.name,
        mime: fallback.mime,
        bytes,
        sha256: attachmentSha256(bytes),
      });
      fromBody = true;
    }
  }
  if (unreadable > 0) throw new Error("Pièce jointe illisible.");
  if (!files.length) return { added: 0, skipped, empty: true };

  const { data, error } = await admin
    .from("crm_booking_documents")
    .select("content_sha256, booking_item_id")
    .eq("booking_id", bookingId);
  if (error) throw new Error("Pièces du dossier illisibles.");
  const stored = (data || []) as { content_sha256: string | null; booking_item_id: string | null }[];
  const targets = [...new Set((itemIds || []).map((id) => id.trim()).filter(Boolean))];
  const linked = targets.length
    ? planEmailCardCopies(
        files,
        stored.map((row) => ({ sha256: row.content_sha256, itemId: row.booking_item_id })),
        targets
      )
    : null;
  const single = linked
    ? null
    : planEmailAttachmentCopies(
        files,
        stored.map((row) => ({ sha256: row.content_sha256 }))
      );
  skipped += (linked ? linked.skipped : single?.skipped || []).length;

  const linkedItemIds = [
    ...new Set((linked ? linked.copies.map((row) => row.itemId) : [bookingItemId || ""]).filter(Boolean)),
  ];
  const itemKindById = new Map<string, string>();
  if (linkedItemIds.length) {
    const { data: itemRows } = await admin.from("crm_booking_items").select("id, kind").in("id", linkedItemIds);
    for (const row of (itemRows || []) as { id: string; kind?: string | null }[]) {
      if (row.kind) itemKindById.set(row.id, row.kind);
    }
  }
  let added = 0;
  let boarding = false;
  const placements = linked
    ? linked.copies
    : (single?.copy || []).map((index) => ({ itemId: bookingItemId || "", index }));
  for (const placement of placements) {
    const index = placement.index;
    const file = files[index];
    const itemId = placement.itemId || bookingItemId || null;
    const wallet = await placeWalletPass(
      admin,
      bookingId,
      { name: file.name, type: file.mime, bytes: file.bytes },
      itemId
    );
    const path = `bookings/${bookingId}/${file.sha256}-${safeFileName(file.name)}`;
    const mime = wallet?.mime || resolveStoredMime(file.mime, file.name);
    try {
      await uploadCrmFile(path, Buffer.from(file.bytes), mime);
    } catch (err) {
      if (!uploadExists(err)) throw new Error("Pièce jointe non enregistrée.");
    }
    const { error: insertError } = await insertBookingDocument(admin, {
      booking_id: bookingId,
      booking_item_id: wallet ? wallet.itemId : itemId,
      kind: wallet?.kind || bookingDocumentKind(file.name, mime),
      file_name: file.name,
      mime_type: mime,
      storage_path: path,
      visible_to_client: documentVisibleOnDeposit({
        kind: wallet?.kind || bookingDocumentKind(file.name, mime),
        fileName: file.name,
        itemKind: itemKindById.get((wallet ? wallet.itemId : itemId) || "") || null,
      }),
      content_sha256: file.sha256,
      email_ingest_id: emailId,
      ...(wallet ? { extracted: wallet.extracted } : {}),
    });
    if (insertError?.code === "23505") {
      skipped += 1;
      continue;
    }
    if (insertError) throw new Error("Pièce jointe non enregistrée.");
    added += 1;
    if (wallet) boarding = true;
  }
  if (boarding) await syncCheckinWithPasses(admin, bookingId, "agence");
  return { added, skipped, empty: false, fromBody: fromBody && added > 0 };
}

/** Lie le mail au dossier. Les passagers d’un billet rejoignent le vol du même jour, sans doublon. */
export async function markEmailAttached(
  admin: SupabaseClient,
  row: CrmEmailIngest,
  opts: {
    bookingId: string;
    customerId: string | null;
    actorId: string | null;
    summary: string;
    cards: boolean;
    auditAction?: string;
  }
) {
  const { error } = await admin
    .from("crm_email_ingest")
    .update({ status: "attached", created_booking_id: opts.bookingId })
    .eq("id", row.id);
  if (error) throw new Error("E-mail non classé.");
  try {
    await noteLeMailAnomalies(admin, opts.bookingId, row.extract, row.id);
  } catch (err) {
    console.error("[le-anomalie]", err instanceof Error ? err.message : "non enregistrée");
  }
  await closeIngestSiblings(admin, row, "attached", opts.actorId);
  await noteIngestDecision(admin, {
    actorKind: opts.auditAction === "auto_attach" || opts.auditAction === "auto_create" ? "auto" : "human",
    actorId: opts.actorId,
    action: opts.auditAction || (opts.cards ? "apply_cards" : "attach_files"),
    emailIngestId: row.id,
    bookingId: opts.bookingId,
    customerId: opts.customerId,
    summary: opts.summary,
  });
  schedulePendingFlightRematch();
  try {
    await syncAttachedFlightParty(admin, opts.bookingId);
  } catch (error) {
    console.error("[vol] passagers", error instanceof Error ? error.message : "non enregistrés");
  }
}

export function attachFilesSummary(result: DepositOutcome, linked = false) {
  return emailDepositMessage(result, linked);
}

/**
 * Après une copie vers un autre dossier : le mail reste traité sur le premier.
 * Les pièces copiées gardent email_ingest_id. Aucun message.
 */
export async function noteEmailRepartition(
  admin: SupabaseClient,
  opts: {
    emailId: string;
    sourceBookingId: string | null;
    targetBookingId: string;
    customerId: string | null;
    actorId: string | null;
  }
) {
  if (opts.sourceBookingId) {
    const { error } = await admin
      .from("crm_email_ingest")
      .update({ status: "attached", created_booking_id: opts.sourceBookingId })
      .eq("id", opts.emailId);
    if (error) throw new Error("Le rattachement du mail n’a pas été conservé.");
  }
  await noteIngestDecision(admin, {
    actorKind: opts.actorId ? "human" : "auto",
    actorId: opts.actorId,
    action: "attach_files",
    emailIngestId: opts.emailId,
    bookingId: opts.targetBookingId,
    customerId: opts.customerId,
    summary: "Pièces déposées aussi sur un autre dossier. Le premier dossier les garde.",
  });
}
