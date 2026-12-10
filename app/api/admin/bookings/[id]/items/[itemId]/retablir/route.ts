import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { restoreSupersededCard } from "@/lib/crm/item-succession";

type Ctx = { params: Promise<{ id: string; itemId: string }> };

/** Rétablit une carte Remplacée. La visibilité ne change pas. Aucun message. */
export async function POST(_req: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id, itemId } = await ctx.params;
  const result = await restoreSupersededCard(auth.supabase, { bookingId: id, itemId });
  if (!result.ok) return jsonError(result.message, result.status);
  await recordAgencyJournal({
    staffId: auth.staff.id,
    action: "update",
    entityType: "dossier",
    entityId: id,
    summary: `Carte rétablie : ${result.titre}`.slice(0, 500),
    path: `/api/admin/bookings/${id}/items/${itemId}/retablir`,
  });
  revalidatePath(`/admin/reservations/${id}`);
  return NextResponse.json({
    ok: true,
    titre: result.titre,
    visible_to_client: result.visible_to_client,
    prix: result.prix,
    debite: result.debite,
    notifie: false,
    ...(result.avertissement ? { warning: result.avertissement } : {}),
  });
}
