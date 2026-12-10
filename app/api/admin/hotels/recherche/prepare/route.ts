import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/crm/auth";
import { prepareRatehawkReservation } from "@/lib/crm/hotel-providers/ratehawk-reserve";
import { RatehawkConfigError } from "@/lib/crm/ratehawk/config";
import { ratehawkJson } from "@/lib/crm/ratehawk/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 70;

/** Pré-réservation d’un tarif RateHawk issu de la recherche unifiée. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const body = (await request.json().catch(() => null)) as { jeton?: string } | null;
  if (!body?.jeton) return ratehawkJson({ error: "Tarif incomplet." }, 400);
  try {
    const result = await prepareRatehawkReservation(body.jeton);
    if (!result.ok) return ratehawkJson({ error: result.error }, 409);
    return ratehawkJson({ jeton: result.jeton, hid: result.hid, chambre: result.roomName, prix: result.price });
  } catch (caught) {
    const message = caught instanceof RatehawkConfigError ? caught.message : "La pré-réservation a échoué.";
    return ratehawkJson({ error: message }, 502);
  }
}
