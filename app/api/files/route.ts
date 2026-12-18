import { NextResponse } from "next/server";
import { jsonError, requireCustomer, requireStaff } from "@/lib/crm/auth";
import { clientDownloadSummary, downloadActivityPath, recordCustomerActivity } from "@/lib/crm/customer-activity";
import { describeDownload, lookupDownloadPiece, recordStaffDownload } from "@/lib/crm/download-journal";
import { exampleSessionEnabled } from "@/lib/crm/example-session";
import { readExampleFile } from "@/lib/crm/example-store";
import { servedFileHeaders } from "@/lib/crm/file-mime";
import { decideThumbnail, isMissingStorageError, missingFileContent, thumbStoragePath } from "@/lib/crm/file-missing";
import { signedCrmUrl, uploadCrmFile } from "@/lib/crm/files";
import sharp from "sharp";
import { customerPathScope, isAgencyCardPath, isInlineSafeFile, isSafeCrmPath } from "@/lib/crm/files-access";
import { rasterPdfPages } from "@/lib/crm/pdf-raster";
import { isTripShareCode } from "@/lib/crm/trip-share";
import { sharePathAllowed } from "@/lib/crm/trip-share-load";
import { isVoyageShareToken } from "@/lib/crm/voyage-share";
import { voyageFileAllowed } from "@/lib/crm/voyage-share-load";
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

function missingCrmFileResponse(accept: string | null) {
  const payload = missingFileContent(accept);
  if (payload.kind === "html") {
    return new NextResponse(payload.body, {
      status: 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  return new NextResponse(payload.body, {
    status: 404,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function redirectSigned(url: string) {
  return NextResponse.redirect(url, {
    headers: { "Cache-Control": "private, max-age=86400" },
  });
}

/** Vignette PDF écrite une fois dans Storage. Une image part tout de suite, sans raster. */
async function thumbnailRedirect(path: string, request: Request) {
  const decision = await decideThumbnail({
    path,
    pdf: isPdf(path, ""),
    inlineSafe: isInlineSafeFile(path, ""),
    thumbReady,
    sign: (filePath) => signedCrmUrl(filePath, THUMB_TTL_SECONDS),
    probe: async (url) => {
      const probe = await fetch(url, { method: "HEAD" }).catch(() => null);
      return Boolean(probe?.ok);
    },
  });
  if (decision.step === "unsupported") return jsonError("Aperçu indisponible", 415);
  if (decision.step === "missing") return missingCrmFileResponse(request.headers.get("accept"));
  if (decision.step === "redirect") return redirectSigned(decision.url);
  const upstream = await fetch(decision.sourceUrl);
  if (!upstream.ok) return missingCrmFileResponse(request.headers.get("accept"));
  const pages = await rasterPdfPages(new Uint8Array(await upstream.arrayBuffer()), 1);
  const page = pages[0];
  if (!page) return jsonError("Aperçu impossible", 422);
  const stored = thumbStoragePath(path);
  try {
    const webp = await sharp(Buffer.from(page.image)).webp({ quality: 72 }).toBuffer();
    await uploadCrmFile(stored, webp, "image/webp", { upsert: true });
  } catch {
    return jsonError("Aperçu impossible", 422);
  }
  try {
    const url = await signedCrmUrl(stored, THUMB_TTL_SECONDS);
    thumbReady.add(stored);
    return redirectSigned(url);
  } catch (error) {
    if (isMissingStorageError(error)) return missingCrmFileResponse(request.headers.get("accept"));
    throw error;
  }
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

async function sendCrmFile(path: string, requestUrl: URL, request: Request) {
  const download = requestUrl.searchParams.get("download") === "1";
  const inline = requestUrl.searchParams.get("inline") === "1";
  const thumb = requestUrl.searchParams.get("thumb") === "1";
  if (thumb) return thumbnailRedirect(path, request);
  let signed: string;
  try {
    signed = await signedCrmUrl(path);
  } catch (error) {
    if (isMissingStorageError(error)) return missingCrmFileResponse(request.headers.get("accept"));
    throw error;
  }
  if (!download && !inline) return NextResponse.redirect(signed);
  const upstream = await fetch(signed);
  if (!upstream.ok || !upstream.body) return missingCrmFileResponse(request.headers.get("accept"));
  // Un .eml, .docx, .txt… ne s’ouvre jamais dans l’onglet, même avec inline=1 : téléchargement.
  // Un binaire générique (.pdf, .jpg…) reprend le type de l’extension avant ce choix.
  const delivery = servedFileHeaders({
    path,
    storedType: upstream.headers.get("content-type"),
    name: requestUrl.searchParams.get("name"),
    download,
  });
  return new NextResponse(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": delivery.contentType,
      "Content-Disposition": delivery.contentDisposition,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function readCrmFile(request: Request) {
  const url = new URL(request.url);
  const path = url.searchParams.get("path");
  if (!path) return jsonError("path requis");
  if (!isSafeCrmPath(path)) return jsonError("Chemin invalide", 400);
  if (isAgencyCardPath(path)) return jsonError("Accès refusé", 403);

  if (path.startsWith("exemple/") && exampleSessionEnabled()) {
    const file = readExampleFile(path);
    if (!file) return jsonError("Fichier introuvable", 404);
    const delivery = servedFileHeaders({
      path,
      storedType: file.mime,
      name: url.searchParams.get("name") || file.name,
      download: url.searchParams.get("download") === "1",
    });
    return new NextResponse(Buffer.from(file.bytes), {
      status: 200,
      headers: {
        "Content-Type": delivery.contentType,
        "Content-Disposition": delivery.contentDisposition,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const partage = url.searchParams.get("partage");
  if (partage && isVoyageShareToken(partage)) {
    if (await voyageFileAllowed(partage, path)) return sendCrmFile(path, url, request);
    return jsonError("Document introuvable", 404);
  }
  if (partage && isTripShareCode(partage) && (await sharePathAllowed(partage, path))) {
    return sendCrmFile(path, url, request);
  }

  const staff = await requireStaff();
  if (!(staff instanceof NextResponse)) {
    const download = url.searchParams.get("download") === "1" && url.searchParams.get("thumb") !== "1";
    if (download) await recordStaffDownload(staff.staff.id, path, staff.supabase);
    return sendCrmFile(path, url, request);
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
      if (await payerInvoiceFile(client.customer.id, bookingId, path)) return sendCrmFile(path, url, request);
      return jsonError("Accès refusé", 403);
    }
    if (booking.cover_image_path === path) {
      return sendCrmFile(path, url, request);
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

  return sendCrmFile(path, url, request);
}

export async function GET(request: Request) {
  try {
    return await readCrmFile(request);
  } catch (error) {
    if (isMissingStorageError(error)) return missingCrmFileResponse(request.headers.get("accept"));
    throw error;
  }
}
