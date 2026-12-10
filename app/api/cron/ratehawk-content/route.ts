import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { ratehawkConfigured } from "@/lib/crm/ratehawk/config";
import { syncRatehawkContent } from "@/lib/crm/ratehawk/content";

/** Toutes les heures, à la minute 10 (UTC). Le curseur reprend où le passage précédent s’est arrêté. */
export const runtime = "nodejs";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  if (!ratehawkConfigured()) return NextResponse.json({ skipped: true, reason: "not_configured" });
  const result = await syncRatehawkContent();
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
