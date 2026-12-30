import { NextResponse } from "next/server";
import { cronAuthorized, cronSecret } from "@/lib/crm/cron-auth";
import {
  gmailConfigured,
  gmailLabelNames,
  gmailPubsubTopic,
  resolveLabelIds,
  watchMailbox,
} from "@/lib/crm/gmail";
import { setEmailWatch } from "@/lib/crm/email-ingest";
import { withGmailPriority } from "@/lib/crm/gmail-rate-store";
import { createServiceClient } from "@/lib/supabase/admin";

/** Une fois par jour à 5 h 17 UTC. Le watch Gmail dure plusieurs jours. */
export const runtime = "nodejs";
export const maxDuration = 60;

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
  const topic = gmailPubsubTopic();
  if (!topic) {
    return NextResponse.json({ skipped: true, reason: "no_topic" });
  }
  try {
    const renewed = await withGmailPriority(async () => {
      const labelIds = await resolveLabelIds(gmailLabelNames());
      if (!labelIds.size) return null;
      const watch = await watchMailbox(topic, [...labelIds.values()]);
      return { watch, labels: [...labelIds.keys()] };
    });
    if (!renewed) {
      return NextResponse.json({ skipped: true, reason: "labels_not_found" });
    }
    await setEmailWatch(createServiceClient(), renewed.watch.historyId, renewed.watch.expiration);
    return NextResponse.json({
      ok: true,
      labels: renewed.labels,
      expiration: renewed.watch.expiration,
    });
  } catch (err) {
    console.error("[cron/gmail-watch-renew]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Renouvellement watch échoué" }, { status: 502 });
  }
}
