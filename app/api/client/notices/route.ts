import { NextResponse } from "next/server";
import { requireCustomer } from "@/lib/crm/auth";
import { loadClientNotices } from "@/lib/crm/client-notices-load";

export const runtime = "nodejs";

/** Messages déjà posés (vol, départ, règlement). Le départ est relu sur l’heure réelle du vol. */
export async function GET() {
  const auth = await requireCustomer();
  if (auth instanceof NextResponse) return auth;
  const notices = await loadClientNotices(auth.supabase, auth.customer);
  return NextResponse.json({ notices });
}
