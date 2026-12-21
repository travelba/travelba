import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { transportTotalFromItems } from "@/lib/crm/expedia/quote";
import { itemSellingAmount } from "@/lib/crm/bookings";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/search-flag";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Transport déjà sur le dossier, dans la devise de l’hôtel. Pas de conversion. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!unifiedHotelSearchEnabled()) return jsonError("Introuvable", 404);
  const body = (await request.json().catch(() => null)) as { reference?: unknown; currency?: unknown } | null;
  const reference = typeof body?.reference === "string" ? body.reference.trim() : "";
  const currency = typeof body?.currency === "string" ? body.currency.trim().toUpperCase() : "";
  if (reference.length < 2 || !/^[A-Z]{3}$/.test(currency)) return jsonError("Dossier ou devise illisible.", 400);
  const supabase = await createClient();
  const booking = await supabase.from("crm_bookings").select("id").eq("reference", reference).maybeSingle();
  const id = (booking.data as { id?: string } | null)?.id;
  if (!id) return NextResponse.json({ transport: null, message: "Dossier introuvable." });
  const items = await supabase.from("crm_booking_items").select("kind, amount, currency, details, lifecycle").eq("booking_id", id);
  if (items.error) return NextResponse.json({ transport: null, message: "Le transport du dossier n’a pas pu être lu." });
  const transport = transportTotalFromItems(
    (items.data || []) as Array<{ kind?: string; amount?: number | null; currency?: string | null; details?: Record<string, unknown> | null; lifecycle?: string | null }>,
    currency,
    itemSellingAmount
  );
  return NextResponse.json({
    transport,
    message: transport ? null : "Ce dossier n’a pas de transport dans cette devise.",
  });
}
