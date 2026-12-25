import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/search-flag";
import { attachHotelQuotesToDossier, previewHotelQuoteAttach } from "@/lib/crm/hotel-providers/quote-dossier-run";
import { parseHotelQuoteAttach } from "@/lib/crm/hotel-providers/quote-dossier";
import { McpWriteError } from "@/lib/crm/mcp-write";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Pose un tarif de la recherche agence sur un dossier existant.
 * Carte cachée, sans prix de vente. Aucune réservation fournisseur, aucun paiement.
 * Le parcours client ne lit pas cette route.
 */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!unifiedHotelSearchEnabled()) return jsonError("Introuvable", 404);

  const body = await request.json().catch(() => null);
  const parsed = parseHotelQuoteAttach(body);
  if (!parsed.ok) return jsonError(parsed.message, 400);
  try {
    if (body && typeof body === "object" && (body as { confirmer?: unknown }).confirmer === true) {
      const saved = await attachHotelQuotesToDossier(auth.supabase, parsed.input);
      return NextResponse.json(saved);
    }
    const preview = await previewHotelQuoteAttach(auth.supabase, parsed.input);
    return NextResponse.json(preview);
  } catch (error) {
    const message = error instanceof McpWriteError ? error.message : "Le tarif n’a pas pu être posé sur le dossier.";
    return jsonError(message, error instanceof McpWriteError ? 400 : 500);
  }
}
