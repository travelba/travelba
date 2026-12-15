import { NextResponse } from "next/server";
import { executeCoverBackfill } from "@/lib/crm/cover-backfill";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { createServiceClient } from "@/lib/supabase/admin";

/**
 * Pas de cadence : on le lance à la main.
 * `?apercu=1` liste les lieux sans fichier. Sans ce paramètre, une image (trois au plus).
 */
export const runtime = "nodejs";
export const maxDuration = 300;

function limitParam(raw: string | null) {
  const value = Number.parseInt(raw || "", 10);
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.min(3, value);
}

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  const url = new URL(request.url);
  const preview = url.searchParams.get("apercu") === "1";
  try {
    const result = await executeCoverBackfill(createServiceClient(), {
      preview,
      limit: limitParam(url.searchParams.get("limit")),
    });
    return NextResponse.json(result);
  } catch (err) {
    console.error("[cover-backfill]", err instanceof Error ? err.name : "error");
    return NextResponse.json({ error: "Lecture des dossiers impossible" }, { status: 500 });
  }
}
