import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { runLot2StayNotices } from "@/lib/crm/lot2-stay-run";
import { flushDeferredWhatsapp } from "@/lib/crm/whatsapp-dispatch";
import { createServiceClient } from "@/lib/supabase/admin";

/** Toutes les 15 minutes. Carnet à 10 h, arrivée la veille à 18 h, file hors fenêtre à 9 h. */
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  const admin = createServiceClient();
  const deferred = await flushDeferredWhatsapp(admin);
  const stays = await runLot2StayNotices(admin);
  return NextResponse.json({ ...stays, deferred });
}
