import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { loadUnifiedHotelRooms, parseUnifiedHotelRooms } from "@/lib/crm/hotel-providers/unified-rooms";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/search-flag";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 90;

/**
 * Toutes les chambres d’une fiche déjà trouvée : RateHawk et Little Emperors.
 * Coupée avec la recherche unifiée. Le parcours client ne lit pas cette route.
 * Aucune réservation.
 */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!unifiedHotelSearchEnabled()) return jsonError("Introuvable", 404);

  const parsed = parseUnifiedHotelRooms(await request.json().catch(() => null));
  if (!parsed.ok) return jsonError(parsed.message, 400);
  try {
    const result = await loadUnifiedHotelRooms(parsed.query);
    if (!result.ok) return jsonError(result.message, result.status);
    return NextResponse.json(result);
  } catch (err) {
    console.error("[hotels] chambres unifiées", err instanceof Error ? err.message : "erreur");
    return jsonError("Les chambres de cet hôtel n’ont pas pu être lues.", 500);
  }
}
