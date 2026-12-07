import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { ajouterPhotoFicheHotel, lireFicheHotel, validerFicheHotel } from "@/lib/crm/hotel-enrich";
import { HOTEL_PHOTO_MAX_BYTES } from "@/lib/crm/hotel-profile";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };
type StaffAuth = Exclude<Awaited<ReturnType<typeof requireStaff>>, NextResponse>;

async function ownedHotel(auth: StaffAuth, bookingId: string, itemId: string) {
  const { data, error } = await auth.supabase
    .from("crm_booking_items")
    .select("id, kind")
    .eq("id", itemId)
    .eq("booking_id", bookingId)
    .maybeSingle();
  if (error || !data || data.kind !== "hotel") return null;
  return data;
}

/** Lecture de la fiche. Rien n’est envoyé. */
export async function GET(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const itemId = new URL(request.url).searchParams.get("itemId")?.trim() || "";
  if (!itemId) return jsonError("Carte requise");
  const item = await ownedHotel(auth, id, itemId);
  if (!item) return jsonError("Carte introuvable", 404);
  const result = await lireFicheHotel(createServiceClient(), { carte_id: itemId });
  return NextResponse.json(result);
}

/** Valide la fiche ou ajoute une photo. La visibilité de la carte ne change pas. Aucun message. */
export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const form = (request.headers.get("content-type") || "").includes("multipart/form-data");
  if (form) {
    const body = await request.formData().catch(() => null);
    const itemId = typeof body?.get("itemId") === "string" ? String(body.get("itemId")).trim() : "";
    const action = body?.get("action");
    const file = body?.get("fichier");
    if (!itemId) return jsonError("Carte requise");
    if (action !== "ajouter" || !(file instanceof File)) return jsonError("Action inconnue");
    if (file.size > HOTEL_PHOTO_MAX_BYTES) return jsonError("Cette image dépasse 5 Mo.");
    const item = await ownedHotel(auth, id, itemId);
    if (!item) return jsonError("Carte introuvable", 404);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await ajouterPhotoFicheHotel(createServiceClient(), itemId, bytes);
    if (!result.ok) return jsonError(result.message, 400);
    return NextResponse.json(result);
  }
  const body = (await request.json().catch(() => null)) as { itemId?: unknown; action?: unknown } | null;
  const itemId = typeof body?.itemId === "string" ? body.itemId.trim() : "";
  if (!itemId) return jsonError("Carte requise");
  if (body?.action !== "valider") return jsonError("Action inconnue");
  const item = await ownedHotel(auth, id, itemId);
  if (!item) return jsonError("Carte introuvable", 404);
  const result = await validerFicheHotel(createServiceClient(), itemId);
  if (!result.ok) return jsonError(result.message, 404);
  return NextResponse.json(result);
}
