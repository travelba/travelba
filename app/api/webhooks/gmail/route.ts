import { NextResponse } from "next/server";
import { decodeGmailPushBody } from "@/lib/crm/gmail-parse";
import { gmailConfigured } from "@/lib/crm/gmail";
import { isGmailRateLimit, gmailRetryAfter } from "@/lib/crm/gmail-rate";
import { gmailCoolingDown, rememberGmailCooldown } from "@/lib/crm/gmail-rate-store";
import { captureGmailHistory } from "@/lib/crm/email-ingest";
import { productionOnlySecret } from "@/lib/crm/preview-secrets";
import { secretEquals } from "@/lib/crm/secret-equals";

export const runtime = "nodejs";
export const maxDuration = 60;

function tokenAuthorized(request: Request) {
  const expected = productionOnlySecret(process.env.GMAIL_PUSH_TOKEN);
  if (!expected) return false;
  const token = new URL(request.url).searchParams.get("token") || "";
  return secretEquals(token, expected);
}

export async function POST(request: Request) {
  if (!tokenAuthorized(request)) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  if (!gmailConfigured()) {
    // Ack pour éviter les retries Pub/Sub tant que Gmail n'est pas configuré.
    return new NextResponse(null, { status: 204 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new NextResponse(null, { status: 204 });
  }

  const decoded = decodeGmailPushBody(body);
  if (!decoded) {
    return new NextResponse(null, { status: 204 });
  }

  if (await gmailCoolingDown()) {
    return new NextResponse(null, { status: 204 });
  }

  try {
    const { captured } = await captureGmailHistory(decoded.historyId);
    return NextResponse.json({ ok: true, captured });
  } catch (err) {
    if (isGmailRateLimit(err)) {
      await rememberGmailCooldown(gmailRetryAfter(err));
      console.error("[webhooks/gmail]", "limite Gmail");
      // 204 : Pub/Sub n’enchaîne pas. Le cron reprend après le délai, depuis le curseur déjà stocké.
      return new NextResponse(null, { status: 204 });
    }
    console.error("[webhooks/gmail]", err instanceof Error ? err.message : err);
    // 500 → Pub/Sub réessaiera la notification.
    return NextResponse.json({ error: "capture_failed" }, { status: 500 });
  }
}
