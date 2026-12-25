import { after, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { notifyConciergeRequest } from "@/lib/crm/whatsapp-alert";
import { issueConciergeMagicLink } from "@/lib/crm/whatsapp-access";
import { conciergeEngineMode, recordConciergeShadow, type ShadowAdmin } from "@/lib/crm/concierge-engine";
import { generateConciergeReply } from "@/lib/crm/whatsapp-conversation";
import { settleTakeoverIdle } from "@/lib/crm/whatsapp-handoff";
import { captureRestaurantChoice } from "@/lib/crm/restaurants-run";
import { captureTrainReply } from "@/lib/crm/trains-inbound";
import { conciergeAutoreplyEnabled, createWhatsappSupabaseStore, receiveWhatsappWebhook } from "@/lib/crm/whatsapp-inbound";
import { sendWhatsappSession } from "@/lib/crm/whatsapp-session";
import { rateLimit, rateLimitKey } from "@/lib/crm/rate-limit";
import { formParams, twilioWebhookUrl, verifyTwilioSignature } from "@/lib/crm/twilio-signature";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const raw = await request.text();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim() || "";
  if (!token) return new NextResponse(null, { status: 503 });

  const params = new URLSearchParams(raw);
  const url = twilioWebhookUrl(request);
  if (
    !verifyTwilioSignature({
      authToken: token,
      url,
      params: formParams(params),
      signature: request.headers.get("x-twilio-signature"),
    })
  ) {
    return new NextResponse(null, { status: 403 });
  }
  const sid = (params.get("MessageSid") || "").trim();
  if (!sid) return new NextResponse(null, { status: 400 });

  let store: ReturnType<typeof createWhatsappSupabaseStore>;
  let admin: ReturnType<typeof createServiceClient>;
  try {
    admin = createServiceClient();
    store = createWhatsappSupabaseStore(admin);
  } catch {
    return new NextResponse(null, { status: 503 });
  }

  after(async () => {
    try {
      try {
        const captured = await captureRestaurantChoice(admin, params);
        if (captured.handled) return;
      } catch (err) {
        console.error("[restaurants] choix", err instanceof Error ? err.name : "error");
      }
      try {
        const train = await captureTrainReply(admin, params);
        if (train.handled) return;
      } catch (err) {
        console.error("[trains] choix", err instanceof Error ? err.name : "error");
      }
      await receiveWhatsappWebhook({
        url,
        signature: request.headers.get("x-twilio-signature"),
        params,
        authToken: token,
        accountSid: process.env.TWILIO_ACCOUNT_SID,
        burstWaitMs: 4500,
        agencyFrom: process.env.TWILIO_WHATSAPP_FROM,
        typingFetch: fetch,
        allow: (phone) =>
          rateLimit({ key: rateLimitKey("whatsapp", phone), limit: 20, windowSeconds: 600 }),
        alert: (row) => notifyConciergeRequest(row).then(() => undefined),
        store,
        beforeReply: async (phone) => {
          try {
            const settled = await settleTakeoverIdle(admin, phone);
            return settled.handled ? "stop" : "continue";
          } catch {
            console.error("[whatsapp-handoff] entree");
            return "continue";
          }
        },
        openAccess: (customer) => issueConciergeMagicLink(admin, customer.email),
        converse: generateConciergeReply,
        env: process.env,
        observe:
          conciergeEngineMode() === "shadow"
            ? async (event) => {
                await recordConciergeShadow(admin as unknown as ShadowAdmin, (id) => store.loadDossier(id), event);
              }
            : undefined,
        send: (message) =>
          sendWhatsappSession({ to: message.to, body: message.body, mediaUrl: message.mediaUrl }),
        autoreply: conciergeAutoreplyEnabled(),
      });
    } catch (err) {
      console.error("[whatsapp-concierge] async", err instanceof Error ? err.name : "error");
    }
  });
  return new NextResponse(null, { status: 200 });
}
