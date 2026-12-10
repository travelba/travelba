import { NextResponse } from "next/server";
import { isStaffRoleValue, roleAllows } from "@/lib/crm/agency-access";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import {
  createInternalShare,
  internalShareDays,
  revokeInternalShare,
  shareCreatedSummary,
  shareRevokedSummary,
} from "@/lib/crm/internal-share";
import { createServiceClient } from "@/lib/supabase/admin";

type Ctx = { params: Promise<{ id: string }> };

function originOf(request: Request) {
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host")?.trim();
  if (!host) return "https://travelba.fr";
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  return `${proto}://${host}`;
}

function maySeeCosts(role: string) {
  return isStaffRoleValue(role) && roleAllows(role, "view_margins", null);
}

/** Crée un lien interne. Aucun message. Le dossier n’est pas modifié. */
export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = await request.json().catch(() => null);
  const days = internalShareDays(body?.duree_jours);
  if (days == null) return jsonError("La durée est entre 1 et 30 jours.");
  const includeCosts = body?.avec_couts === true;
  if (includeCosts && !maySeeCosts(auth.staff.role)) {
    return jsonError("Les coûts et marges ne sont pas ouverts pour votre rôle.", 403);
  }
  let admin;
  try {
    admin = createServiceClient();
  } catch {
    return jsonError("Partage impossible.", 503);
  }
  const created = await createInternalShare(admin, {
    bookingId: id,
    includeCosts,
    days,
    staffId: auth.staff.id,
    origin: originOf(request),
  });
  if (!created.ok) return jsonError(created.error, created.error === "Dossier introuvable." ? 404 : 400);
  await recordAgencyJournal({
    staffId: auth.staff.id,
    action: "create",
    entityType: "dossier",
    entityId: id,
    summary: shareCreatedSummary({
      reference: created.reference,
      days: created.duree_jours,
      includeCosts: created.avec_couts,
    }),
    path: `/admin/reservations/${id}`,
  });
  return NextResponse.json({
    url: created.url,
    expire_le: created.expire_le,
    partage_id: created.partage_id,
    avec_couts: created.avec_couts,
    duree_jours: created.duree_jours,
    reference: created.reference,
  });
}

/** Révoque le lien. Le dossier, sa visibilité et le grand livre restent. */
export async function DELETE(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = await request.json().catch(() => null);
  const shareId = typeof body?.partage_id === "string" ? body.partage_id.trim() : "";
  if (!shareId) return jsonError("Indiquez le lien à révoquer.");
  let admin;
  try {
    admin = createServiceClient();
  } catch {
    return jsonError("Révocation impossible.", 503);
  }
  const revoked = await revokeInternalShare(admin, { bookingId: id, shareId });
  if (!revoked.ok) return jsonError(revoked.error, revoked.error === "Lien introuvable." ? 404 : 400);
  if (!revoked.deja) {
    await recordAgencyJournal({
      staffId: auth.staff.id,
      action: "update",
      entityType: "dossier",
      entityId: id,
      summary: shareRevokedSummary(revoked.reference),
      path: `/admin/reservations/${id}`,
    });
  }
  return NextResponse.json({ revoque: revoked.revoque, deja: revoked.deja, reference: revoked.reference });
}
