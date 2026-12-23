import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { loadDeskSuggestions } from "@/lib/crm/hotel-providers/desk-suggest-store";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/search-flag";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = "cdg1";

/**
 * Autocomplétion agence : hôtel, ville ou pays.
 * Coupée avec la recherche unifiée. Le parcours client ne lit pas cette route.
 */
export async function GET(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!unifiedHotelSearchEnabled()) return jsonError("Introuvable", 404);

  const url = new URL(request.url);
  const query = (url.searchParams.get("q") || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (query.length < 2) return NextResponse.json({ suggestions: [] });
  try {
    const suggestions = await loadDeskSuggestions(query);
    return NextResponse.json({ suggestions });
  } catch (err) {
    console.error("[hotels] suggestions", err instanceof Error ? err.message : "erreur");
    return jsonError("Les suggestions n’ont pas pu être lues.", 500);
  }
}
