import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import {
  backfillBilletAvionMessages,
  backfillBookingCancellationMessages,
  backfillCrmMessages,
  backfillCdsgroupeMessages,
  backfillReservationsTbaMessages,
  backfillQueuedEmailBodies,
  catchUpGmailHistory,
  emailParsingReady,
  processReceivedEmailIngest,
  reopenDistinctPassengerTickets,
  backfillRecentGmailMessages,
  backfillSeenGmailThreads,
  rematchStoredEmailIngest,
} from "@/lib/crm/email-ingest";
import { gmailConfigured } from "@/lib/crm/gmail";
import { gmailRetryAfter, isGmailRateLimit } from "@/lib/crm/gmail-rate";
import { gmailCoolingDown, rememberGmailCooldown } from "@/lib/crm/gmail-rate-store";
import { captureBenjaminArrivals, captureUnlabeledCancellations, ensureWave1Cutoff } from "@/lib/crm/email-wave1-run";
import { refreshStaleHotelThreads } from "@/lib/crm/hotel-desk-run";
import { createServiceClient } from "@/lib/supabase/admin";

/** Toutes les 5 minutes, décalé d’une minute. Les billets ne peuvent pas attendre un quart d’heure. */
export const runtime = "nodejs";
export const maxDuration = 300;

function authorized(request: Request) {
  const secret = cronSecret();
  return cronAuthorized(request.headers.get("authorization"), secret);
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  if (!gmailConfigured()) {
    return NextResponse.json({ skipped: true, reason: "not_configured" });
  }
  if (!emailParsingReady()) {
    return NextResponse.json({ skipped: true, reason: "ai_not_configured" });
  }
  try {
    // Un 429 arrête les balayages Gmail suivants. Le traitement des mails déjà en base n’est pas dans ce coupe-circuit.
    let rateLimited = await gmailCoolingDown();
    if (rateLimited) console.error("[cron/gmail-ingest]", "délai Gmail");
    async function gmail<T>(label: string, fallback: T, run: () => Promise<T>): Promise<T> {
      if (rateLimited) return fallback;
      try {
        return await run();
      } catch (err) {
        if (isGmailRateLimit(err)) {
          rateLimited = true;
          await rememberGmailCooldown(gmailRetryAfter(err));
          console.error("[cron/gmail-ingest]", label, "limite Gmail");
          return fallback;
        }
        console.error("[cron/gmail-ingest]", label, err instanceof Error ? err.message : err);
        return fallback;
      }
    }
    let result = { scanned: 0, processed: 0, failed: 0 };
    try {
      result = await processReceivedEmailIngest(10);
    } catch (err) {
      if (isGmailRateLimit(err)) {
        rateLimited = true;
        await rememberGmailCooldown(gmailRetryAfter(err));
        console.error("[cron/gmail-ingest]", "traitement", "limite Gmail");
      } else {
        console.error("[cron/gmail-ingest]", "traitement", err instanceof Error ? err.message : err);
      }
    }
    const emptyScan = { captured: 0, scanned: 0 };
    const cutoff = await ensureWave1Cutoff(createServiceClient());
    const benjamin = await gmail("benjamin", { captured: 0, initialized: false, pending: false }, () =>
      captureBenjaminArrivals(createServiceClient())
    );
    const cancellationReplies = await gmail("annulation-reponse", { captured: 0, scanned: 0 }, () =>
      captureUnlabeledCancellations(createServiceClient(), cutoff)
    );
    const catchUp = await gmail("catchup", { captured: 0, historyId: "" }, () => catchUpGmailHistory());
    const captured = catchUp.captured;
    const backfill = await gmail("billet-avion", emptyScan, () => backfillBilletAvionMessages());
    const cancellationBackfill = await gmail("booking-cancellation", emptyScan, () => backfillBookingCancellationMessages());
    const crmBackfill = await gmail("crm", emptyScan, () => backfillCrmMessages());
    const reservationsTbaBackfill = await gmail("reservations-tba", emptyScan, () => backfillReservationsTbaMessages());
    const cdsgroupeBackfill = await gmail("cdsgroupe.com", emptyScan, () => backfillCdsgroupeMessages());
    let reopened = { scanned: 0, reopened: 0 };
    try {
      reopened = await reopenDistinctPassengerTickets(20);
    } catch (err) {
      console.error("[cron/gmail-ingest] reopen", err instanceof Error ? err.message : err);
    }
    const recent = await gmail("recent", emptyScan, () => backfillRecentGmailMessages(30));
    const threads = await gmail("threads", emptyScan, () => backfillSeenGmailThreads(8));
    let rematch = { scanned: 0, rematched: 0, failed: 0 };
    try {
      rematch = await rematchStoredEmailIngest(8);
    } catch (err) {
      console.error(
        "[cron/gmail-ingest] rematch",
        err instanceof Error ? err.message : err
      );
    }
    // Corps des mails de la file encore vides : relus ici, plus sur le GET de /admin/emails (A-26).
    const bodies = await gmail("bodies", { scanned: 0, filled: 0, marked: 0 }, () => backfillQueuedEmailBodies(20));
    const hotelThreads = await gmail("hotel-threads", 0, () =>
      refreshStaleHotelThreads(createServiceClient(), { limit: 6, budgetMs: 12000 })
    );
    return NextResponse.json({
      rateLimited,
      captured,
      benjamin,
      cancellationReplies,
      backfill,
      cancellationBackfill,
      crmBackfill,
      reservationsTbaBackfill,
      cdsgroupeBackfill,
      ...result,
      rematch,
      bodies,
      hotelThreads,
      reopened,
      recent,
      threads,
    });
  } catch (err) {
    console.error("[cron/gmail-ingest]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Ingestion e-mail échouée" }, { status: 502 });
  }
}
