import { NextResponse } from "next/server";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { jsonError, requireAdmin } from "@/lib/crm/auth";
import { appOrigin } from "@/lib/crm/invite";
import { isUuid } from "@/lib/crm/ids";
import { prepareGoogleLogin, StaffTeamError } from "@/lib/crm/staff-directory";
import { STAFF_COPY } from "@/lib/crm/staff-team";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/**
 * TB-04 — Anti-blocage avant d’imposer Google : un administrateur relie un collègue de l’agence
 * à son adresse Google travelba.fr. Aucun mot de passe, aucun jeton dans l’e-mail.
 */
export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!isUuid(id)) return jsonError(STAFF_COPY.notFound, 404);
  const body = await request.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email : "";
  try {
    const result = await prepareGoogleLogin(id, email, appOrigin(request));
    await recordAgencyJournal({
      staffId: auth.staff.id,
      action: "update",
      entityType: "user",
      entityId: id,
      summary: result.emailChanged
        ? "Connexion Google préparée : adresse de connexion remplacée par l’adresse travelba.fr."
        : "Connexion Google préparée.",
      sensitive: "role_change",
      path: `/api/admin/equipe/${id}/google`,
    });
    return NextResponse.json({ ok: true, delivered: result.delivered, link: result.link, google: true });
  } catch (err) {
    if (err instanceof StaffTeamError) return jsonError(err.message, err.status);
    console.error("[equipe] google : échec");
    return jsonError("Opération impossible. Réessayez.", 500);
  }
}
