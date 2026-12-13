import { NextResponse } from "next/server";
import { staffAllows } from "@/lib/crm/agency-guard";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { jsonError, requireCustomer, requireStaff } from "@/lib/crm/auth";
import { clientDownloadSummary, downloadActivityPath, recordCustomerActivity } from "@/lib/crm/customer-activity";
import { describeDownload, lookupDownloadPiece, recordStaffDownload } from "@/lib/crm/download-journal";
import { authorizeStaffFile, classifyStaffFile, staffReadMode } from "@/lib/crm/staff-file-guard";
import { exampleSessionEnabled } from "@/lib/crm/example-session";
import { readExampleFile } from "@/lib/crm/example-store";
import { safeFileName, signedCrmUrl, uploadCrmFile } from "@/lib/crm/files";
import sharp from "sharp";
import { customerPathScope, isAgencyCardPath, isInlineSafeFile, isSafeCrmPath } from "@/lib/crm/files-access";
import { rasterPdfPages } from "@/lib/crm/pdf-raster";
import { isTripShareCode } from "@/lib/crm/trip-share";
import { sharePathAllowed } from "@/lib/crm/trip-share-load";
import { clientHidesPrices, isClientInvoiceDocument, isClientMoneyFile } from "@/lib/crm/client-price-privacy";
import { applyClientBookingScope, payerMayReadBilledInvoice } from "@/lib/crm/company-role";
import { clientBookingScope } from "@/lib/crm/company-peers";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;

function isPdf(path: string, contentType: string) {
  return contentType.includes("pdf") || path.toLowerCase().endsWith(".pdf");
}

const THUMB_TTL_SECONDS = 60 * 60 * 24 * 7;
const thumbReady = new Set<string>();

function storedThumbPath(path: string) {
  return `thumbs/${path}.webp`;
}

async function signedThumb(path: string) {
  const url = await signedCrmUrl(path, THUMB_TTL_SECONDS);
  return NextResponse.redirect(url, {
    headers: { "Cache-Control": "private, max-age=86400" },
  });
}

/** Vignette PDF écrite une fois dans Storage. Une image part tout de suite, sans raster. */
async function thumbnailRedirect(path: string) {
  if (!isPdf(path, "")) {
    if (!isInlineSafeFile(path, "")) return jsonError("Aperçu indisponible", 415);
    return signedThumb(path);
  }
  const stored = storedThumbPath(path);
  if (!thumbReady.has(stored)) {
    const probe = await fetch(await signedCrmUrl(stored, THUMB_TTL_SECONDS), { method: "HEAD" }).catch(() => null);
    if (probe?.ok) thumbReady.add(stored);
  }
  if (thumbReady.has(stored)) return signedThumb(stored);
  const upstream = await fetch(await signedCrmUrl(path));
  if (!upstream.ok) return jsonError("Fichier introuvable", 404);
  const pages = await rasterPdfPages(new Uint8Array(await upstream.arrayBuffer()), 1);
  const page = pages[0];
  if (!page) return jsonError("Aperçu impossible", 422);
  try {
    const webp = await sharp(Buffer.from(page.image)).webp({ quality: 72 }).toBuffer();
    await uploadCrmFile(stored, webp, "image/webp", { upsert: true });
  } catch {
    return jsonError("Aperçu impossible", 422);
  }
  thumbReady.add(stored);
  return signedThumb(stored);
}

/** Facture d’un séjour facturé à ce payeur. Le carnet, les billets et les vouchers restent fermés. */
async function payerInvoiceFile(viewerId: string, bookingId: string, path: string) {
  try {
    const admin = createServiceClient();
    const [{ data: booking }, { data: doc }] = await Promise.all([
      admin.from("crm_bookings").select("billing_customer_id").eq("id", bookingId).maybeSingle(),
      admin
        .from("crm_booking_documents")
        .select("kind, file_name, storage_path")
        .eq("booking_id", bookingId)
        .eq("storage_path", path)
        .maybeSingle(),
    ]);
    const row = doc as { kind?: string | null; file_name?: string | null; storage_path?: string | null } | null;
    const payer = booking as { billing_customer_id?: string | null } | null;
    return payerMayReadBilledInvoice({
      viewerId,
      billingCustomerId: payer?.billing_customer_id,
      kind: row?.kind,
      fileName: row?.file_name,
      storagePath: row?.storage_path || path,
    });
  } catch {
    return false;
  }
}

async function sendCrmFile(path: string, requestUrl: URL) {
  const signed = await signedCrmUrl(path);
  const download = requestUrl.searchParams.get("download") === "1";
  const inline = requestUrl.searchParams.get("inline") === "1";
  const thumb = requestUrl.searchParams.get("thumb") === "1";
  if (thumb) return thumbnailRedirect(path);
  if (!download && !inline) return NextResponse.redirect(signed);
  const upstream = await fetch(signed);
  if (!upstream.ok || !upstream.body) return jsonError("Fichier introuvable", 404);
  const contentType = upstream.headers.get("content-type") || "application/octet-stream";
  const filename = safeFileName(requestUrl.searchParams.get("name") || "document");
  // Un .eml, .docx, .txt… ne s’ouvre jamais dans l’onglet, même avec inline=1 : téléchargement.
  const disposition = download || !isInlineSafeFile(path, contentType) ? "attachment" : "inline";
  return new NextResponse(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `${disposition}; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const path = url.searchParams.get("path");
  if (!path) return jsonError("path requis");
  if (!isSafeCrmPath(path)) return jsonError("Chemin invalide", 400);
  if (isAgencyCardPath(path)) return jsonError("Accès refusé", 403);

  if (path.startsWith("exemple/") && exampleSessionEnabled()) {
    const file = readExampleFile(path);
    if (!file) return jsonError("Fichier introuvable", 404);
    const filename = safeFileName(url.searchParams.get("name") || file.name);
    return new NextResponse(Buffer.from(file.bytes), {
      status: 200,
      headers: {
        "Content-Type": file.mime || "application/octet-stream",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const partage = url.searchParams.get("partage");
  if (partage && isTripShareCode(partage) && (await sharePathAllowed(partage, path))) {
    return sendCrmFile(path, url);
  }

  const staff = await requireStaff();
  if (!(staff instanceof NextResponse)) {
    // Passeport et pièce d’identité : droit `passport_reveal`, aperçu compris. Toute lecture est journalisée.
    const decision = await authorizeStaffFile(path, staffReadMode(url.searchParams), {
      classify: (target) => classifyStaffFile(target, createServiceClient()),
      mayRevealPassport: () => staffAllows(staff.staff, "passport_reveal"),
      journal: ({ kind, mode }) =>
        recordAgencyJournal({
          staffId: staff.staff.id,
          action: kind === "reveal" ? "reveal" : "view",
          entityType: "document",
          summary:
            kind === "reveal"
              ? `Lecture d’une pièce d’identité (${mode === "download" ? "téléchargement" : "aperçu"}). Le contenu n’est pas journalisé.`
              : "Accès refusé à une pièce d’identité : droit passeport absent.",
          sensitive: kind === "reveal" ? "passport_reveal" : null,
          path: "/api/files",
        }),
      recordRead: () => recordStaffDownload(staff.staff.id, path, staff.supabase),
    });
    if (!decision.ok) return jsonError(decision.message, decision.status);
    return sendCrmFile(path, url);
  }

  const client = await requireCustomer();
  if (client instanceof NextResponse) return client;
  if (clientHidesPrices(client.customer) && isClientMoneyFile(path)) return jsonError("Document introuvable", 404);

  const scope = customerPathScope(path, client.customer.id);
  if (scope.kind === "denied") return jsonError("Accès refusé", 403);
  const download = url.searchParams.get("download") === "1" && url.searchParams.get("thumb") !== "1";

  if (scope.kind === "booking") {
    const bookingId = scope.bookingId;
    const { data: booking } = await applyClientBookingScope(
      client.supabase.from("crm_bookings").select("id, cover_image_path, reference, title, destination").eq("id", bookingId),
      await clientBookingScope(client.customer)
    ).maybeSingle();
    if (!booking) {
      if (await payerInvoiceFile(client.customer.id, bookingId, path)) return sendCrmFile(path, url);
      return jsonError("Accès refusé", 403);
    }
    if (booking.cover_image_path === path) {
      return sendCrmFile(path, url);
    }
    const { data: doc } = await client.supabase
      .from("crm_booking_documents")
      .select("id, kind, file_name, booking_item_id")
      .eq("booking_id", bookingId)
      .eq("storage_path", path)
      .eq("visible_to_client", true)
      .maybeSingle();
    if (!doc) return jsonError("Document non publié", 403);
    if (
      clientHidesPrices(client.customer) &&
      isClientInvoiceDocument({
        kind: typeof doc.kind === "string" ? doc.kind : null,
        file_name: typeof doc.file_name === "string" ? doc.file_name : null,
        storage_path: path,
      })
    ) {
      return jsonError("Document introuvable", 404);
    }
    if (download && typeof doc.id === "string") {
      let itemKind: string | null = null;
      if (typeof doc.booking_item_id === "string") {
        const { data: item } = await client.supabase
          .from("crm_booking_items")
          .select("kind")
          .eq("id", doc.booking_item_id)
          .maybeSingle();
        itemKind = typeof item?.kind === "string" ? item.kind : null;
      }
      const piece = describeDownload({
        id: doc.id,
        table: "crm_booking_documents",
        kind: typeof doc.kind === "string" ? doc.kind : "pdf",
        fileName: typeof doc.file_name === "string" ? doc.file_name : null,
        bookingId,
        reference: typeof booking.reference === "string" ? booking.reference : null,
        itemKind,
        customerId: client.customer.id,
      });
      await recordCustomerActivity({
        customerId: client.customer.id,
        authUserId: client.user.id,
        action: "download",
        summary: piece.summary,
        bookingId,
        path: piece.path,
        documentId: piece.documentId,
        documentTable: piece.documentTable,
        documentKind: piece.documentKind,
        documentName: piece.documentName,
      });
    }
  } else if (download) {
    const summary = clientDownloadSummary({
      scope: "own",
      path,
      customerId: client.customer.id,
    });
    const found = summary ? await lookupDownloadPiece(client.supabase, path) : null;
    if (found && "documentId" in found) {
      await recordCustomerActivity({
        customerId: client.customer.id,
        authUserId: client.user.id,
        action: "download",
        summary: found.summary,
        bookingId: found.bookingId,
        path: found.path,
        documentId: found.documentId,
        documentTable: found.documentTable,
        documentKind: found.documentKind,
        documentName: found.documentName,
      });
    } else if (summary) {
      await recordCustomerActivity({
        customerId: client.customer.id,
        authUserId: client.user.id,
        action: "download",
        summary,
        path: downloadActivityPath(path),
      });
    }
  }

  return sendCrmFile(path, url);
}
