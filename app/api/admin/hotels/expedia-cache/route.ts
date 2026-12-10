import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { createServiceClient } from "@/lib/supabase/admin";
import { expediaCacheGuard, readParisExpediaContent } from "@/lib/crm/hotel-providers/expedia-catalog-fill";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/unified-search";

export const runtime = "nodejs";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 60;

/**
 * Cache Expedia de test, agence seulement. Refusé sur la base de production.
 * N’écrit rien si l’API ne renvoie pas de nom. Aucune réservation.
 */
export async function POST() {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!unifiedHotelSearchEnabled()) return jsonError("Introuvable", 404);
  const refused = expediaCacheGuard();
  if (refused) return jsonError(refused, 403);

  try {
    const found = await readParisExpediaContent();
    if (!found.rows.length) {
      return NextResponse.json({ region: found.region, identifiants: found.requested, fiches: 0, ecrit: false });
    }
    const db = createServiceClient();
    for (let from = 0; from < found.rows.length; from += 100) {
      const { error } = await db.from("crm_expedia_properties").upsert(found.rows.slice(from, from + 100), { onConflict: "property_id" });
      if (error) throw new Error(error.message);
    }
    return NextResponse.json({
      region: found.region,
      identifiants: found.requested,
      fiches: found.rows.length,
      ecrit: true,
    });
  } catch (err) {
    console.error("[hotels] cache expedia", err instanceof Error ? err.message.slice(0, 180) : "erreur");
    return jsonError("Le cache Expedia n’a pas pu être rempli.", 502);
  }
}
