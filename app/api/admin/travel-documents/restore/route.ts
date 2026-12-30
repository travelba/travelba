import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { restoreArchivedPassport } from "@/lib/crm/passport-archive";

export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const body = (await request.json().catch(() => null)) as { id?: string; customer_id?: string } | null;
  const id = String(body?.id || "").trim();
  const customerId = String(body?.customer_id || "").trim();
  if (!id || !customerId) return jsonError("Passeport requis");
  try {
    const result = await restoreArchivedPassport(auth.supabase, id, customerId);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "Restauration impossible", 400);
  }
}
