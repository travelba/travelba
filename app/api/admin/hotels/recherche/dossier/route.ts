import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/search-flag";
import { attachHotelQuotesToDossier, previewHotelQuoteAttach } from "@/lib/crm/hotel-providers/quote-dossier-run";
import { parseHotelQuoteAttach } from "@/lib/crm/hotel-providers/quote-dossier";
import {
  HOTEL_DOSSIER_SEARCH_LIMIT,
  hotelDossierIsPickable,
  hotelDossierPickLabel,
  hotelDossierSearchIds,
  hotelDossierSearchPattern,
  hotelDossierSearchQuery,
  type HotelDossierSearchRow,
} from "@/lib/crm/hotel-providers/quote-dossier-search";
import { customerPickOr } from "@/lib/crm/customer-search";
import { McpWriteError } from "@/lib/crm/mcp-write";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DOSSIER_COLUMNS =
  "id, reference, title, destination, start_date, status, visible_to_client, archived_at, customer_id";

export async function GET(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!unifiedHotelSearchEnabled()) return jsonError("Introuvable", 404);
  const query = hotelDossierSearchQuery(new URL(request.url).searchParams.get("q") || "");
  if (query.length < 2) return NextResponse.json({ dossiers: [] });
  const pattern = hotelDossierSearchPattern(query);
  const customerFilter = customerPickOr(query);
  const customers = customerFilter
    ? await auth.supabase.from("crm_customers").select("id, first_name, last_name").or(customerFilter).limit(12)
    : { data: [], error: null };
  if (customers.error) return jsonError("Dossiers indisponibles. Réessayez.", 500);
  const customerIds = hotelDossierSearchIds(((customers.data || []) as { id: string }[]).map((row) => row.id));
  const names = new Map(
    ((customers.data || []) as { id: string; first_name?: string | null; last_name?: string | null }[]).map((row) => [
      row.id,
      [row.first_name, row.last_name].filter(Boolean).join(" ").trim(),
    ])
  );
  const orParts = [`reference.ilike.${pattern}`, `title.ilike.${pattern}`, `destination.ilike.${pattern}`];
  if (customerIds.length) orParts.push(`customer_id.in.(${customerIds.join(",")})`);
  const found = await auth.supabase
    .from("crm_bookings")
    .select(DOSSIER_COLUMNS)
    .is("archived_at", null)
    .neq("status", "cancelled")
    .or(orParts.join(","))
    .order("start_date", { ascending: false, nullsFirst: false })
    .limit(HOTEL_DOSSIER_SEARCH_LIMIT);
  if (found.error) return jsonError("Dossiers indisponibles. Réessayez.", 500);
  const rows = ((found.data || []) as HotelDossierSearchRow[]).filter(hotelDossierIsPickable);
  const missing = hotelDossierSearchIds(rows.map((row) => row.customer_id).filter((id) => !names.has(id)));
  if (missing.length) {
    const extra = await auth.supabase.from("crm_customers").select("id, first_name, last_name").in("id", missing);
    for (const row of (extra.data || []) as { id: string; first_name?: string | null; last_name?: string | null }[]) {
      names.set(row.id, [row.first_name, row.last_name].filter(Boolean).join(" ").trim());
    }
  }
  return NextResponse.json({
    dossiers: rows.map((row) => ({
      id: row.id,
      reference: row.reference,
      label: hotelDossierPickLabel({ ...row, customer_name: names.get(row.customer_id) || "" }),
    })),
  });
}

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
