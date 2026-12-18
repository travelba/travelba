import { after, NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { continueEtaIlRequest, sweepEtaIlFills } from "@/lib/crm/eta-il-continue";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
/** Le portail, la boîte agence et la carte tiennent dans cette durée. Le connecteur MCP reste à 60 s. */
export const maxDuration = 800;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function denied() {
  return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
}

/** Bloque les remplissages figés, puis lance le plus ancien encore à faire. */
export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) return denied();
  try {
    const result = await sweepEtaIlFills(createServiceClient());
    return NextResponse.json(result);
  } catch (error) {
    console.error("[eta-il] passage", error instanceof Error ? error.message : "échec");
    return NextResponse.json({ bloques: 0, dossiers: 0, lances: 0 });
  }
}

/** Un dossier, après la réponse. Le cron rattrape si cet appel n’aboutit pas. */
export async function POST(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) return denied();
  const body = (await request.json().catch(() => null)) as { bookingId?: unknown; travelerIds?: unknown } | null;
  const bookingId = typeof body?.bookingId === "string" ? body.bookingId.trim() : "";
  if (!UUID.test(bookingId)) return NextResponse.json({ error: "Dossier invalide." }, { status: 400 });
  const travelerIds = Array.isArray(body?.travelerIds)
    ? body.travelerIds.filter((id): id is string => typeof id === "string" && UUID.test(id.trim())).map((id) => id.trim())
    : [];
  after(() =>
    continueEtaIlRequest(bookingId, travelerIds.length ? travelerIds : undefined).catch((error) => {
      console.error("[eta-il]", error instanceof Error ? error.message : "échec");
    })
  );
  return NextResponse.json({ ok: true });
}
