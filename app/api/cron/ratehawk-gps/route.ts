import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { requireConfig, ratehawkConfigured } from "@/lib/crm/ratehawk/config";
import { etgPost } from "@/lib/crm/ratehawk/client";
import { fillMissingCoordinates } from "@/lib/crm/ratehawk/content";
import { ratehawkDb } from "@/lib/crm/ratehawk/store";

/**
 * Un passage toutes les 5 minutes qui ne relit que les hôtels sans point.
 * Lots de 100 (maximum ETG), un appel toutes les 500 ms au plus, pendant 225 secondes.
 * Une erreur ETG (429 comprise) arrête le passage. Plus rien à lire : le passage ne fait rien.
 */
export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const BUDGET_MS = 225_000;
const READ_LIMIT = 1_000;
const GAP_MS = 500;

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  if (!ratehawkConfigured()) return NextResponse.json({ skipped: true, reason: "not_configured" });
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
      if (pass.queued === 0 && pass.copied === 0) {
        const body = { ok: true, done: true, ...total, ms: Date.now() - started };
        console.log(JSON.stringify({ cron: "ratehawk-gps", ...body }));
        return NextResponse.json(body);
      }
    }
    const body = { ok: true, done: false, ...total, ms: Date.now() - started };
    console.log(JSON.stringify({ cron: "ratehawk-gps", ...body }));
    return NextResponse.json(body);
  } catch (err) {
    const message = err instanceof Error ? err.message : "points";
    const body = { ok: false, error: message, ...total, ms: Date.now() - started };
    console.log(JSON.stringify({ cron: "ratehawk-gps", ...body }));
    return NextResponse.json(body, { status: 502 });
  }
}
