import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { fillMissingLeCoordinates } from "@/lib/crm/le-hotel-coords";
import { littleEmperorsConfigured } from "@/lib/crm/little-emperors";

/** Toutes les heures, à la minute 46. 55 fiches, une seconde entre chaque lecture. */
export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  if (!littleEmperorsConfigured()) return NextResponse.json({ skipped: true, reason: "not_configured" });
  try {
    const result = await fillMissingLeCoordinates();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "points";
    return NextResponse.json({ ok: false, error: message }, { status: 503 });
  }
}
