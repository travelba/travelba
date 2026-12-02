import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import {
  fillMissingLeCoordinates,
  LE_COORD_BOOST_BUDGET_MS,
  LE_COORD_BOOST_GAP_MS,
  LE_COORD_BOOST_PER_RUN,
} from "@/lib/crm/le-hotel-coords";
import { littleEmperorsConfigured } from "@/lib/crm/little-emperors";

/**
 * Un passage toutes les 5 minutes, 250 fiches, 2 lectures par seconde au plus.
 * Un 429 arrête le passage ; le suivant reprend 5 minutes plus tard.
 * Une liste vide (plus aucun hôtel sans point, hors coord_absent) : le passage ne fait rien.
 */
export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  if (!littleEmperorsConfigured()) return NextResponse.json({ skipped: true, reason: "not_configured" });
  try {
    const result = await fillMissingLeCoordinates({
      limit: LE_COORD_BOOST_PER_RUN,
      gapMs: LE_COORD_BOOST_GAP_MS,
      budgetMs: LE_COORD_BOOST_BUDGET_MS,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "points";
    return NextResponse.json({ ok: false, error: message }, { status: 503 });
  }
}
