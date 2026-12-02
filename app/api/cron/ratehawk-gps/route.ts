import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { gpsBoostActive } from "@/lib/crm/gps-boost";
import { requireConfig, ratehawkConfigured } from "@/lib/crm/ratehawk/config";
import { etgPost } from "@/lib/crm/ratehawk/client";
import { fillMissingCoordinates } from "@/lib/crm/ratehawk/content";
import { ratehawkDb } from "@/lib/crm/ratehawk/store";

/**
 * Nuit du 2/12/2026, jusqu’à 9 h Paris : un passage toutes les 5 minutes qui ne relit que les hôtels sans point.
 * Lots de 100 (maximum ETG), un appel par seconde au plus. Une erreur ETG (429 comprise) arrête le passage.
 * Après 9 h, la route ne fait plus rien : le passage horaire de `ratehawk-content` reprend seul.
 */
export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const BUDGET_MS = 225_000;
const READ_LIMIT = 1_000;
const GAP_MS = 1_000;

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  if (!ratehawkConfigured()) return NextResponse.json({ skipped: true, reason: "not_configured" });
  if (!gpsBoostActive()) return NextResponse.json({ skipped: true, reason: "normal_rhythm" });
  const config = requireConfig();
  if (config.environment !== "production") return NextResponse.json({ skipped: true, reason: "not_production" });
  const supabase = ratehawkDb();
  const started = Date.now();
  const total = { copied: 0, read: 0, absent: 0, passes: 0 };
  try {
    while (Date.now() - started < BUDGET_MS) {
      const left = BUDGET_MS - (Date.now() - started);
      const pass = await fillMissingCoordinates(supabase, etgPost, config, left, { limit: READ_LIMIT, gapMs: GAP_MS });
      total.copied += pass.copied;
      total.read += pass.read;
      total.absent += pass.absent;
      total.passes += 1;
      if (pass.queued === 0 && pass.copied === 0) return NextResponse.json({ ok: true, done: true, ...total });
    }
    return NextResponse.json({ ok: true, done: false, ...total });
  } catch (err) {
    const message = err instanceof Error ? err.message : "points";
    return NextResponse.json({ ok: false, error: message, ...total }, { status: 502 });
  }
}
