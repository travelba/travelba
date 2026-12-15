import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { scanHotelRefunds } from "@/lib/crm/hotel-refund-run";
import { createServiceClient } from "@/lib/supabase/admin";

/** Jours ouvrés : la relance part à J+3, puis chaque semaine. L’interrupteur reste éteint tant qu’il n’est pas ouvert. */
export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  const result = await scanHotelRefunds(createServiceClient());
  return NextResponse.json(result);
}
