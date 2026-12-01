import { NextResponse } from "next/server";
import { jsonError, requireAdmin } from "@/lib/crm/auth";
import { reviewLinkStatus } from "@/lib/crm/hotel-links";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Confirme ou refuse un lien en attente. Aucune chambre n’est fusionnée, rien n’est réservé. */
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const body = (await request.json().catch(() => null)) as { id?: unknown; decision?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  const status = reviewLinkStatus(body?.decision);
  if (!UUID.test(id) || !status) return jsonError("Lien introuvable.", 400);
  const db = createServiceClient();
  const { data, error } = await db
    .from("crm_hotel_links")
    .select("id, status")
    .eq("id", id)
    .maybeSingle();
  if (error) return jsonError("La liste n’est pas encore en place.", 503);
  if (!data || data.status !== "pending_review") return jsonError("Ce lien n’est plus en attente.", 409);
  const { error: updateError } = await db
    .from("crm_hotel_links")
    .update({
      status,
      reviewed_by: auth.staff.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "pending_review");
  if (updateError) return jsonError("Le lien n’a pas été enregistré.", 500);
  return NextResponse.json({ ok: true, status });
}
