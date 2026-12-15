import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import { purgeClientStayCards } from "@/lib/crm/card-link-run";
import { advanceDirectStays } from "@/lib/crm/hotel-direct-run";
import { recordHotelCronPassage } from "@/lib/crm/hotel-cron-passage";
import { liveHotelArrivalDeps, runHotelArrivals } from "@/lib/crm/hotel-arrival-run";
import { deliverAgencyNotice, flushHotelAutoNotices } from "@/lib/crm/hotel-auto-run";
import { refreshHotelDesk } from "@/lib/crm/hotel-desk-run";
import { createServiceClient } from "@/lib/supabase/admin";

/** Toutes les 30 minutes. Les fils d’hôtel sont déjà relus par l’ingestion Gmail. */
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), cronSecret())) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  const admin = createServiceClient();
  await recordHotelCronPassage(admin, "arrivee");
  const { scanHotelRefunds } = await import("@/lib/crm/hotel-refund-run");
  await scanHotelRefunds(admin).catch(() => undefined);
  const result = await runHotelArrivals(admin, liveHotelArrivalDeps());
  const notices = await flushHotelAutoNotices(admin, deliverAgencyNotice).catch(() => ({ sent: 0, failed: 0 }));
  const desk = await refreshHotelDesk(admin);
  // Photos de cartes clients : effacées après la fermeture de la carte du séjour (B-04).
  const purgedClientCards = await purgeClientStayCards(admin).catch(() => 0);
  const direct = await advanceDirectStays().catch(() => 0);
  return NextResponse.json({ ...result, desk, purgedClientCards, direct, notices });
}
