import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { detecterFichesVerifieesSansPhoto } from "@/lib/crm/hotel-enrich";
import { createServiceClient } from "@/lib/supabase/admin";

/** Une fois par jour. Lecture seule : fiches vérifiées sans photo. Rien n’est écrit. */
export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  const found = await detecterFichesVerifieesSansPhoto(createServiceClient());
  return NextResponse.json(found);
}
