import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { bookLeAgencyStay, leAgencyBookingEnabled, leAgencyRequestDecision, withoutCard } from "@/lib/crm/little-emperors-agency";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant Little Emperors part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 120;

/** Réservation Little Emperors sur un dossier déjà ouvert. Le prix de vente est saisi. Aucune carte n’est lue. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const closed = leAgencyRequestDecision({ session: true, enabled: leAgencyBookingEnabled() });
  if (closed) return jsonError(closed.error, closed.status);
  const raw = await request.json().catch(() => null);
  const email = auth.user.email || auth.staff.email || "";
  const result = await bookLeAgencyStay({
    raw: withoutCard(raw),
    guestEmail: email,
    actorId: auth.user.id,
    supabase: auth.supabase,
  });
  return NextResponse.json(result.body, { status: result.status });
}
