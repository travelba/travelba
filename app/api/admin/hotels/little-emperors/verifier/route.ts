import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { leAgencyBookingEnabled, leAgencyRequestDecision, verifyLeAgencyRate } from "@/lib/crm/little-emperors-agency";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant Little Emperors part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 70;

/** Disponibilité d’un tarif Little Emperors issu de la recherche unifiée. Aucune carte. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const closed = leAgencyRequestDecision({ session: true, enabled: leAgencyBookingEnabled() });
  if (closed) return jsonError(closed.error, closed.status);
  const body = (await request.json().catch(() => null)) as { jeton?: string } | null;
  if (!body?.jeton) return jsonError("Tarif incomplet.", 400);
  const result = await verifyLeAgencyRate(body.jeton);
  return NextResponse.json(result.body, { status: result.status });
}
