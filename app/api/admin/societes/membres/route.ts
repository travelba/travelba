import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { setSharedMember } from "@/lib/crm/shared-company-store";
import { createServiceClient } from "@/lib/supabase/admin";

/** Membres de la société partagée. Identifiant de fiche, pas le nom. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  const action = body?.action === "depart" || body?.action === "role" ? body.action : body?.action === "ajouter" ? "ajouter" : null;
  if (!action) return jsonError("Choisissez ajouter, un rôle, ou un départ.");
  if (body?.confirmer !== true) {
    return NextResponse.json({
      apercu: true,
      message: "Aucun changement. Confirmez pour écrire. Le rattachement se fait par l’identifiant de fiche.",
    });
  }
  const result = await setSharedMember(createServiceClient(), {
    companyId: String(body?.societe_id || ""),
    customerId: String(body?.client_id || ""),
    name: typeof body?.nom === "string" ? body.nom : null,
    role: typeof body?.role === "string" ? body.role : null,
    action,
    spendingCap: Number.isFinite(Number(body?.plafond)) ? Number(body.plafond) : null,
  });
  if (!result.ok) return jsonError(result.error, result.status);
  await recordAgencyJournal({
    staffId: auth.staff.id,
    action: "update",
    entityType: "client",
    entityId: String(body?.client_id || "") || null,
    summary: result.message,
  });
  return NextResponse.json({ message: result.message });
}
