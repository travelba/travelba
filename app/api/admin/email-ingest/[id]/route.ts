import { NextResponse } from "next/server";
import { jsonError, jsonIssues, requireStaff } from "@/lib/crm/auth";
import { BookingIssuesError } from "@/lib/crm/booking-issues";
import { createServiceClient } from "@/lib/supabase/admin";
import { applyEditedExtractTitle } from "@/lib/crm/ingest-title";
import { isCancellationExtract, parseExtractPayloadSafe } from "@/lib/crm/ingest-types";
import {
  applyCancellationToBooking,
  parseExtractPayload,
  persistNewBookingFromExtract,
} from "@/lib/crm/ingest-booking";
import { cancellationApplyPlan } from "@/lib/crm/item-lifecycle";
import { hasWave1Mark } from "@/lib/crm/email-wave1";
import { itemSnapshot, type ImportInverse } from "@/lib/crm/email-inverse";
import { revertImportInverse, storeInverses } from "@/lib/crm/email-inverse-run";
import {
  attachFilesSummary,
  depositEmailAttachments,
  markEmailAttached,
  noteEmailRepartition,
  resolveEmailCardId,
} from "@/lib/crm/email-attach-run";
import { emailDepositedFilesOnly, treatedEmailGate } from "@/lib/crm/email-reattach";
import { applyBookingSteps, EmailStepError, previewBookingSteps } from "@/lib/crm/email-step-run";
import { depositCardsOnBooking } from "@/lib/crm/email-card-deposit-run";
import { dismissEmailWarnings } from "@/lib/crm/email-duplicates";
import { detachAttachedEmail } from "@/lib/crm/email-detach-run";
import { closeIngestSiblings, loadEmailIngestFiles, noteIngestDecision, rematchEmailIngestRow } from "@/lib/crm/email-ingest";
import { sanitizeEmailHtml } from "@/lib/crm/email-source";
import type { CrmEmailIngest } from "@/lib/crm/types";
import { businessAuditRows, withoutUiUsage } from "@/lib/crm/ui-usage";
import { withGmailPriority } from "@/lib/crm/gmail-rate-store";

export const runtime = "nodejs";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

async function emailActions(admin: ReturnType<typeof createServiceClient>, id: string) {
  const { data, error } = await withoutUiUsage(
    admin.from("crm_audit_events").select("action, entity_type").eq("email_ingest_id", id).limit(40)
  );
  if (error || !data) return [];
  return businessAuditRows(data as { action?: string | null; entity_type?: string | null }[]).map((row) => row.action || "");
}

/** Corps du mail, à l’ouverture d’une carte. La liste ne le charge pas. */
export async function GET(_request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const { data, error } = await auth.supabase
    .from("crm_email_ingest")
    .select("body_html, body_text")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return jsonError("Message introuvable", 404);
  return NextResponse.json({
    body_html: sanitizeEmailHtml(data.body_html),
    body_text: data.body_text || "",
  });
}

export async function POST(request: Request, ctx: Ctx) {
  return withGmailPriority(() => staffEmailAction(request, ctx));
}

async function staffEmailAction(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;

  let body: {
    action?: string;
    customer_id?: string;
    booking_id?: string;
    title?: string;
    extract?: unknown;
    apply_stay_currency?: boolean;
    item_id?: string;
    confirmer?: boolean;
    cartes?: boolean;
    repartir?: boolean;
    forcer?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonError("Requête invalide");
  }
  const action = String(body.action || "");

  const admin = createServiceClient();
  const { data: rowData } = await admin
    .from("crm_email_ingest")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  const row = rowData as CrmEmailIngest | null;
  if (!row) return jsonError("E-mail introuvable", 404);

  try {
    if (action === "refuse") {
      await admin
        .from("crm_email_ingest")
        .update({ status: "refused" })
        .eq("id", id);
      await closeIngestSiblings(admin, row, "refused", auth.user.id);
      await noteIngestDecision(admin, {
        actorKind: "human",
        actorId: auth.user.id,
        action: "refuse",
        emailIngestId: id,
        summary: "Mail refusé",
      });
      return NextResponse.json({ ok: true, status: "refused" });
    }

    if (action === "ignore") {
      await admin
        .from("crm_email_ingest")
        .update({ status: "ignored", ignore_reason: "Ignoré" })
        .eq("id", id);
      await noteIngestDecision(admin, {
        actorKind: "human",
        actorId: auth.user.id,
        action: "ignore",
        emailIngestId: id,
        summary: "Mail ignoré",
      });
      return NextResponse.json({ ok: true, status: "ignored" });
    }

    if (action === "dismiss_duplicate") {
      await admin
        .from("crm_email_ingest")
        .update({ status: "refused", ignore_reason: "Doublon écarté" })
        .eq("id", id);
      await closeIngestSiblings(admin, row, "refused", auth.user.id);
      await noteIngestDecision(admin, {
        actorKind: "human",
        actorId: auth.user.id,
        action: "duplicate",
        emailIngestId: id,
        summary: "Doublon écarté",
      });
      return NextResponse.json({ ok: true, status: "refused" });
    }

    if (action === "restore") {
      await admin
        .from("crm_email_ingest")
        .update({ status: "parsed", ignore_reason: null })
        .eq("id", id);
      await noteIngestDecision(admin, {
        actorKind: "human",
        actorId: auth.user.id,
        action: "restore",
        emailIngestId: id,
        summary: "Mail remis dans la file",
      });
      return NextResponse.json({ ok: true, status: "parsed" });
    }

    if (action === "dismiss") {
      await admin
        .from("crm_email_ingest")
        .update({ warnings: dismissEmailWarnings(row.warnings) })
        .eq("id", id);
      return NextResponse.json({ ok: true });
    }

    if (action === "revenir") {
      const result = await revertImportInverse(admin, row, auth.user.id);
      if (!result.ok) return jsonError(result.message);
      return NextResponse.json({ ok: true, message: result.message });
    }

    if (action === "detach") {
      const result = await detachAttachedEmail(row);
      await admin
        .from("crm_import_proposals")
        .update({ undone_at: new Date().toISOString() })
        .eq("email_ingest_id", id)
        .is("undone_at", null);
      await noteIngestDecision(admin, {
        actorKind: "human",
        actorId: auth.user.id,
        action: "undo",
        emailIngestId: id,
        summary: "Application annulée",
      });
      return NextResponse.json({ ok: true, ...result });
    }

    if (action === "rematch") {
      if (!row.extract) return jsonError("Extract introuvable");
      await rematchEmailIngestRow(row);
      const { data: next } = await admin
        .from("crm_email_ingest")
        .select("status, suggested_customer_id, suggested_booking_id, created_booking_id")
        .eq("id", id)
        .maybeSingle();
      return NextResponse.json({ ok: true, row: next });
    }

    const editedTitle = typeof body.title === "string" ? body.title.trim() : null;
    const baseExtract = body.extract ?? row.extract;
    const storedExtract =
      editedTitle != null
        ? applyEditedExtractTitle(
            baseExtract && typeof baseExtract === "object" && !Array.isArray(baseExtract)
              ? (baseExtract as Record<string, unknown>)
              : {},
            editedTitle
          )
        : baseExtract;
    if (editedTitle && !body.extract) {
      await admin.from("crm_email_ingest").update({ extract: storedExtract }).eq("id", id);
    }
    if (action === "save_title") {
      if (!editedTitle) return jsonError("Indiquez le titre du dossier");
      return NextResponse.json({ ok: true });
    }

    const extract = body.extract
      ? parseExtractPayload(storedExtract)
      : parseExtractPayloadSafe(storedExtract);
    const extractPatch = body.extract ? { extract } : {};

    if (action === "attach_booking") {
      const bookingId = String(body.booking_id || "");
      if (!bookingId) return jsonError("Choisissez un voyage");
      const gate = treatedEmailGate(row.status, row.created_booking_id, bookingId, body.repartir === true, {
        forcer: body.forcer === true,
        piecesSeules: emailDepositedFilesOnly(await emailActions(admin, id)),
      });
      if ("error" in gate) return jsonError(gate.error);
      const { data: booking } = await admin
        .from("crm_bookings")
        .select("id, customer_id")
        .eq("id", bookingId)
        .maybeSingle();
      if (!booking) return jsonError("Voyage introuvable", 404);
      if (body.cartes !== false && extract && !isCancellationExtract(extract)) {
        const flown = await depositCardsOnBooking(admin, row, bookingId, booking.customer_id, auth.user.id);
        if (flown.wrote) {
          if (gate.repartir) {
            await noteEmailRepartition(admin, {
              emailId: id,
              sourceBookingId: gate.conserver,
              targetBookingId: bookingId,
              customerId: booking.customer_id,
              actorId: auth.user.id,
            });
          }
          return NextResponse.json({
            ok: true,
            booking_id: bookingId,
            pieces: flown.pieces,
            cartes: flown.cartes,
            message: flown.message,
            repartir: gate.repartir,
          });
        }
      }
      const cardId = await resolveEmailCardId(admin, bookingId, extract);
      const deposited = await depositEmailAttachments(admin, bookingId, id, row.attachments, cardId, {
        subject: row.subject,
        text: row.body_text,
        html: row.body_html,
      });
      const message = attachFilesSummary(deposited, Boolean(cardId));
      if (gate.repartir) {
        await noteEmailRepartition(admin, {
          emailId: id,
          sourceBookingId: gate.conserver,
          targetBookingId: bookingId,
          customerId: booking.customer_id,
          actorId: auth.user.id,
        });
      } else {
        await markEmailAttached(admin, row, {
          bookingId,
          customerId: booking.customer_id,
          actorId: auth.user.id,
          summary: message,
          cards: false,
        });
      }
      return NextResponse.json({
        ok: true,
        booking_id: bookingId,
        pieces: deposited.added,
        carte_id: cardId,
        message,
        repartir: gate.repartir,
      });
    }

    if (action === "apply_cards" || action === "replace_booking") {
      const bookingId = String(body.booking_id || "");
      if (!bookingId) return jsonError("Choisissez un voyage");
      const gate = treatedEmailGate(row.status, row.created_booking_id, bookingId, body.repartir === true, {
        forcer: body.forcer === true,
        piecesSeules: emailDepositedFilesOnly(await emailActions(admin, id)),
      });
      if ("error" in gate) return jsonError(gate.error);
      const { data: booking } = await admin
        .from("crm_bookings")
        .select("id, customer_id")
        .eq("id", bookingId)
        .maybeSingle();
      if (!booking) return jsonError("Voyage introuvable", 404);
      if (body.cartes !== false && extract && !isCancellationExtract(extract)) {
        if (extractPatch.extract) {
          await admin.from("crm_email_ingest").update(extractPatch).eq("id", id);
        }
        const flown = await depositCardsOnBooking(
          admin,
          extractPatch.extract ? { ...row, extract } : row,
          bookingId,
          booking.customer_id,
          auth.user.id
        );
        if (flown.wrote) {
          if (gate.repartir) {
            await noteEmailRepartition(admin, {
              emailId: id,
              sourceBookingId: gate.conserver,
              targetBookingId: bookingId,
              customerId: booking.customer_id,
              actorId: auth.user.id,
            });
          }
          return NextResponse.json({
            ok: true,
            booking_id: bookingId,
            pieces: flown.pieces,
            cartes: flown.cartes,
            message: flown.message,
            repartir: gate.repartir,
          });
        }
      }
      const cardId = await resolveEmailCardId(admin, bookingId, extract);
      const deposited = await depositEmailAttachments(admin, bookingId, id, row.attachments, cardId, {
        subject: row.subject,
        text: row.body_text,
        html: row.body_html,
      });
      if (extractPatch.extract) {
        await admin.from("crm_email_ingest").update(extractPatch).eq("id", id);
      }
      const message = attachFilesSummary(deposited, Boolean(cardId));
      if (gate.repartir) {
        await noteEmailRepartition(admin, {
          emailId: id,
          sourceBookingId: gate.conserver,
          targetBookingId: bookingId,
          customerId: booking.customer_id,
          actorId: auth.user.id,
        });
      } else {
        await markEmailAttached(admin, row, {
          bookingId,
          customerId: booking.customer_id,
          actorId: auth.user.id,
          summary: message,
          cards: false,
        });
      }
      return NextResponse.json({
        ok: true,
        booking_id: bookingId,
        pieces: deposited.added,
        carte_id: cardId,
        message,
        repartir: gate.repartir,
      });
    }

    if (action === "preview_steps" || action === "update_steps") {
      const bookingId = String(body.booking_id || "");
      if (!bookingId) return jsonError("Choisissez un voyage");
      const { data: booking } = await admin
        .from("crm_bookings")
        .select("id, customer_id, visible_to_client")
        .eq("id", bookingId)
        .maybeSingle();
      if (!booking) return jsonError("Voyage introuvable", 404);
      let preview;
      try {
        preview = await previewBookingSteps(admin, bookingId, extract);
      } catch (err) {
        if (err instanceof EmailStepError) return jsonError(err.message);
        throw err;
      }
      if (action === "preview_steps" || body.confirmer !== true) {
        return NextResponse.json({ ok: true, ecrit: false, apercu: preview });
      }
      const gate = treatedEmailGate(row.status, row.created_booking_id, bookingId, body.repartir === true, {
        forcer: body.forcer === true,
        piecesSeules: emailDepositedFilesOnly(await emailActions(admin, id)),
      });
      if ("error" in gate) return jsonError(gate.error);
      await applyBookingSteps({
        admin,
        bookingId,
        customerId: booking.customer_id,
        extract: extract || { items: [] },
        staffUserId: auth.user.id,
        emailIngestId: id,
        visibleToClient: booking.visible_to_client === true,
      });
      const message = "Les étapes sont mises à jour. Le prix de vente n’a pas changé.";
      if (gate.repartir) {
        await noteEmailRepartition(admin, {
          emailId: id,
          sourceBookingId: gate.conserver,
          targetBookingId: bookingId,
          customerId: booking.customer_id,
          actorId: auth.user.id,
        });
      } else {
        await markEmailAttached(admin, row, {
          bookingId,
          customerId: booking.customer_id,
          actorId: auth.user.id,
          summary: message,
          cards: true,
        });
      }
      return NextResponse.json({ ok: true, ecrit: true, booking_id: bookingId, apercu: preview, message, repartir: gate.repartir });
    }

    if (action === "new_booking") {
      const closed = treatedEmailGate(row.status, row.created_booking_id, "", false);
      if ("error" in closed) return jsonError(closed.error);
      if (isCancellationExtract(extract)) {
        return jsonError("Une annulation ne crée pas de dossier. Rattachez-la au voyage existant.");
      }
      const customerId = String(body.customer_id || "");
      if (!customerId) return jsonError("Choisissez un client");
      const files = await loadEmailIngestFiles(row);
      const booking = await persistNewBookingFromExtract({
        customerId,
        extract,
        files,
        staffUserId: auth.user.id,
        status: "draft",
        visibleToClient: false,
        emailIngestId: id,
      });
      await admin
        .from("crm_email_ingest")
        .update({ status: "attached", created_booking_id: booking.id, ...extractPatch })
        .eq("id", id);
      await closeIngestSiblings(admin, row, "attached", auth.user.id);
      await noteIngestDecision(admin, {
        actorKind: "human",
        actorId: auth.user.id,
        action: "new_booking",
        emailIngestId: id,
        bookingId: booking.id,
        customerId,
        summary: "Dossier créé depuis le mail",
      });
      return NextResponse.json({ ok: true, booking_id: booking.id });
    }

    if (action === "annuler_carte") {
      if (!hasWave1Mark(row.warnings)) {
        return jsonError("Cette annulation est déjà dans la file. Elle n’est pas reprise.");
      }
      if (!extract || !isCancellationExtract(extract)) {
        return jsonError("Ce mail n’est pas une annulation. Aucun dossier n’est créé.");
      }
      const bookingId = String(body.booking_id || row.suggested_booking_id || "");
      if (!bookingId) return jsonError("Aucun dossier reconnu. Aucun dossier n’est créé.");
      const { data: booking } = await admin
        .from("crm_bookings")
        .select("id, customer_id")
        .eq("id", bookingId)
        .maybeSingle();
      if (!booking?.customer_id) return jsonError("Dossier introuvable. Aucun dossier n’est créé.");
      const { data: items } = await admin.from("crm_booking_items").select("*").eq("booking_id", bookingId);
      const plan = cancellationApplyPlan(extract, items || []);
      const itemId = String(body.item_id || "").trim();
      if (!itemId && (plan.needsCardChoice || plan.itemIds.length !== 1)) {
        return jsonError("Plusieurs cartes correspondent. Choisissez laquelle barrer. Aucun dossier n’est créé.");
      }
      if (!itemId && plan.itemIds.length === 0) {
        return jsonError("Aucune carte reconnue. Aucun dossier n’est créé.");
      }
      const targetId = itemId || plan.itemIds[0] || "";
      const { data: beforeItem } = targetId
        ? await admin
            .from("crm_booking_items")
            .select("id, title, supplier, confirmation_ref, start_at, end_at, amount, lifecycle, visible_to_client, include_in_ledger, details")
            .eq("id", targetId)
            .maybeSingle()
        : { data: null };
      await applyCancellationToBooking({
        bookingId,
        customerId: booking.customer_id,
        extract,
        visibleToClient: false,
        itemId: targetId || null,
        staffUserId: auth.user.id,
      });
      if (beforeItem && hasWave1Mark(row.warnings)) {
        const at = new Date().toISOString();
        const avant = itemSnapshot(beforeItem);
        const inverse: ImportInverse = {
          version: 1,
          id: `cancel_item:${targetId}:${at}`,
          action: "cancel_item",
          at,
          booking_id: bookingId,
          item_id: targetId,
          document_id: null,
          avant,
          apres: { ...avant, lifecycle: "cancelled", visible_to_client: false, include_in_ledger: false },
        };
        await storeInverses(admin, row, [inverse], "Annulation réversible enregistrée.");
      }
      await admin
        .from("crm_email_ingest")
        .update({ status: "attached", suggested_booking_id: bookingId, created_booking_id: bookingId })
        .eq("id", id);
      await noteIngestDecision(admin, {
        actorKind: "human",
        actorId: auth.user.id,
        action: "annuler_carte",
        emailIngestId: id,
        bookingId,
        customerId: booking.customer_id,
        summary: "Carte barrée depuis le mail d’annulation.",
      });
      return NextResponse.json({ ok: true, booking_id: bookingId });
    }

    return jsonError("Action inconnue");
  } catch (err) {
    if (err instanceof BookingIssuesError) return jsonIssues(err.issues);
    const message = err instanceof Error ? err.message : "Opération impossible";
    return jsonError(message, 400);
  }
}
