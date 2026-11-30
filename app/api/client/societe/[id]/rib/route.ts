import { NextResponse } from "next/server";
import { jsonError, requireCustomer } from "@/lib/crm/auth";
import { saveSharedIban } from "@/lib/crm/shared-company-store";
import { createServiceClient } from "@/lib/supabase/admin";

type Params = { params: Promise<{ id: string }> };

/** RIB de la société partagée. Admin ou co-admin seulement. Jamais l’IBAN en réponse. */
export async function PATCH(request: Request, { params }: Params) {
  const auth = await requireCustomer();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const saved = await saveSharedIban(createServiceClient(), {
    companyId: id,
    customerId: auth.customer.id,
    iban: body?.iban,
  });
  if (!saved.ok) return jsonError(saved.error, saved.status);
  return NextResponse.json({ last4: saved.last4, mandateLabel: saved.mandateLabel });
}
