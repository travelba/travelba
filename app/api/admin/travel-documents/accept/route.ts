import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/crm/auth";
import { confirmPendingPassport } from "@/lib/crm/travel-document-write";

/** L’agence valide la photo reçue. Le livret déjà valable n’est retiré qu’ici. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const form = await request.formData();
  const customerId = String(form.get("customer_id") || "");
  const documentId = String(form.get("document_id") || "");
  const back = customerId ? `/admin/clients/${customerId}` : "/admin";
  if (!customerId || !documentId) {
    return NextResponse.redirect(new URL(back, request.url), 303);
  }
  try {
    await confirmPendingPassport(auth.supabase, { customerId, documentId });
  } catch (err) {
    console.error("[passeport] validation", err instanceof Error ? err.name : "error");
    return NextResponse.redirect(new URL(`${back}?passeport=attente`, request.url), 303);
  }
  return NextResponse.redirect(new URL(back, request.url), 303);
}
