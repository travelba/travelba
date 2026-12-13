import { NextResponse } from "next/server";
import { dbError, jsonError, requireStaff } from "@/lib/crm/auth";
import { companionFields, insertCompanion } from "@/lib/crm/companion-write";
import { loyaltyPatchFromBody } from "@/lib/crm/loyalty";
import { deleteCompanionDocuments, deleteCompanionRow } from "@/lib/crm/remove-companion";

export async function GET(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const customerId = new URL(request.url).searchParams.get("customer_id") || "";
  if (!customerId) return jsonError("customer_id requis");
  const { data, error } = await auth.supabase
    .from("crm_travel_companions")
    .select("*")
    .eq("customer_id", customerId)
    .order("last_name");
  if (error) return dbError(error, 500);
  return NextResponse.json({ companions: data || [] });
}

export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  const customerId = String(body?.customer_id || "");
  const created = await insertCompanion(auth.supabase, customerId, body || {});
  if (created.message) return jsonError(created.message);
  if (created.error || !created.data) return dbError(created.error || { message: "Accompagnateur non ajouté" }, 400);
  return NextResponse.json({ companion: created.data });
}

export async function PATCH(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  const id = String(body?.id || "");
  const customerId = String(body?.customer_id || "");
  const patch = companionFields(body || {});
  if (!patch) return jsonError("Téléphone invalide");
  if (!id || !customerId || !patch.first_name || !patch.last_name) return jsonError("Champs requis");
  const { data, error } = await auth.supabase
    .from("crm_travel_companions")
    .update({ ...patch, ...loyaltyPatchFromBody(body || {}) })
    .eq("id", id)
    .eq("customer_id", customerId)
    .select("*")
    .single();
  if (error) return dbError(error, 400);
  return NextResponse.json({ companion: data });
}

export async function DELETE(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return jsonError("id requis");
  const docs = await deleteCompanionDocuments(auth.supabase, id);
  if (docs.error) return dbError(docs.error, 400);
  const row = await deleteCompanionRow(auth.supabase, id);
  if (row.error) return dbError(row.error, 400);
  return NextResponse.json({ ok: true });
}
