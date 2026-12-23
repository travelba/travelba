import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { toAuditRow } from "@/lib/crm/audit-events";
import { requireStaff } from "@/lib/crm/auth";
import { RatehawkConfigError, requireConfig } from "@/lib/crm/ratehawk/config";
import { pollBooking } from "@/lib/crm/ratehawk/book";
import { ratehawkJson } from "@/lib/crm/ratehawk/http";
import { RH_3DS_COOKIE, rh3dsCookieOptions } from "@/lib/crm/ratehawk/three-ds";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 60;

const COMMANDE = /^[A-Za-z0-9_-]{8,80}$/;
const BOOKING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Après le 3D Secure, relit le statut et met à jour la réservation. Aucune carte n’est lue. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const body = (await request.json().catch(() => null)) as { commande?: string; partner_order_id?: string } | null;
  const jar = await cookies();
  const commande = (body?.commande || body?.partner_order_id || jar.get(RH_3DS_COOKIE)?.value || "").trim();
  if (!COMMANDE.test(commande)) return ratehawkJson({ error: "Réservation introuvable." }, 404);
  try {
    const result = await pollBooking(commande, auth.supabase, requireConfig(), { force: true });
    const { data } = await auth.supabase
      .from("crm_ratehawk_bookings")
      .select("dossier_ref, crm_booking_id")
      .eq("partner_order_id", commande)
      .maybeSingle();
    const row = data as { dossier_ref?: string | null; crm_booking_id?: string | null } | null;
    let bookingId = row?.crm_booking_id || null;
    if (!bookingId && row?.dossier_ref) {
      const ref = row.dossier_ref.trim();
      const found = await auth.supabase
        .from("crm_bookings")
        .select("id")
        .eq(BOOKING_ID.test(ref) ? "id" : "reference", ref)
        .maybeSingle();
      bookingId = (found.data as { id?: string } | null)?.id || null;
    }
    if (result.ok && (result.status === "success" || result.status === "failed")) {
      await auth.supabase.from("crm_audit_events").insert(
        toAuditRow({
          actorKind: "human",
          actorId: auth.user.id,
          action: "ratehawk_reserver",
          summary: `Retour 3D Secure RateHawk. Commande ${commande}. ${result.status === "success" ? "Confirmée." : "Non aboutie."}`,
          detail: { partner_order_id: commande, statut: result.status },
        })
      );
    }
    const payload = bookingId ? { ...result, booking_id: bookingId, bookingId } : result;
    const response = ratehawkJson(payload, result.ok ? 200 : 409);
    if (result.ok && result.status !== "3ds" && result.status !== "in_progress") {
      response.cookies.set(RH_3DS_COOKIE, "", rh3dsCookieOptions(0));
    } else if (result.ok && result.status === "3ds") {
      response.cookies.set(RH_3DS_COOKIE, commande, rh3dsCookieOptions());
    }
    return response;
  } catch (caught) {
    const message = caught instanceof RatehawkConfigError ? caught.message : "La vérification a échoué.";
    return ratehawkJson({ error: message }, 502);
  }
}
