import { NextResponse } from "next/server";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import {
  createVoyageShare,
  revokeVoyageShare,
  voyageShareCreatedSummary,
  voyageShareRevokedSummary,
  voyageShareStatus,
} from "@/lib/crm/voyage-share";
import { createServiceClient } from "@/lib/supabase/admin";

type Ctx = { params: Promise<{ id: string }> };

function originOf(request: Request) {
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host")?.trim();
  if (!host) return "https://travelba.fr";
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  return `${proto}://${host}`;
}

/** Dit si un lien est actif. Le jeton n’est pas renvoyé. */
export async function GET(_request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  let admin;
  try {
    admin = createServiceClient();
  } catch {
    return jsonError("Le partage du voyage n’est pas encore en place.", 503);
  }
  const status = await voyageShareStatus(admin, id);
  if (!status.ok) return jsonError(status.error, status.error.includes("pas encore") ? 503 : 400);
  return NextResponse.json({ actif: status.actif, partage_id: status.partage_id });
}

/** Crée ou régénère le lien. Aucun message. Le dossier n’est pas modifié. */
export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = await request.json().catch(() => null);
  const replace = body?.regenerer === true;
  let admin;
  try {
    admin = createServiceClient();
  } catch {
    return jsonError("Le partage du voyage n’est pas encore en place.", 503);
  }
  const created = await createVoyageShare(admin, {
    bookingId: id,
    staffId: auth.staff.id,
    origin: originOf(request),
    replace,
  });
  if (!created.ok) {
    const missing = created.error.includes("pas encore");
    const status = created.error === "Dossier introuvable." ? 404 : missing ? 503 : 400;
    return jsonError(created.error, status);
  }
  await recordAgencyJournal({
    staffId: auth.staff.id,
    action: "create",
    entityType: "dossier",
    entityId: id,
    summary: voyageShareCreatedSummary(created.reference, created.remplace),
    path: `/admin/reservations/${id}`,
  });
  return NextResponse.json({
    url: created.url,
    partage_id: created.partage_id,
    reference: created.reference,
    remplace: created.remplace,
  });
}

/** Désactive le lien. Le dossier, sa visibilité et le grand livre restent. */
export async function DELETE(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = await request.json().catch(() => null);
  const shareId = typeof body?.partage_id === "string" ? body.partage_id.trim() : "";
  let admin;
  try {
    admin = createServiceClient();
  } catch {
    return jsonError("Le partage du voyage n’est pas encore en place.", 503);
  }
  const revoked = await revokeVoyageShare(admin, { bookingId: id, shareId: shareId || undefined });
  if (!revoked.ok) {
    const missing = revoked.error.includes("pas encore");
    return jsonError(revoked.error, revoked.error === "Lien introuvable." ? 404 : missing ? 503 : 400);
  }
  if (!revoked.deja) {
    await recordAgencyJournal({
      staffId: auth.staff.id,
      action: "update",
      entityType: "dossier",
      entityId: id,
      summary: voyageShareRevokedSummary(revoked.reference),
      path: `/admin/reservations/${id}`,
    });
  }
  return NextResponse.json({ revoque: revoked.revoque, deja: revoked.deja, reference: revoked.reference });
}
