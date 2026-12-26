import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, test } from "node:test";
import {
  buildWhatsappBotPayload,
  postWhatsappBotWebhook,
  resetWhatsappBotNotifyForTests,
  signWhatsappBotBody,
  whatsappBotHeaders,
  whatsappBotSenderKind,
  whatsappBotShouldNotify,
  type WhatsappBotPayload,
} from "./whatsapp-bot-webhook";

const payload: WhatsappBotPayload = {
  event: "whatsapp.message.received",
  direction: "inbound",
  sender_kind: "client",
  sender_name: "Camille Martin",
  message: {
    id: "11111111-1111-4111-8111-111111111111",
    body: "Bonjour",
    media_url: null,
    content_sid: null,
    created_at: "2026-12-21T12:00:00.000Z",
  },
  conversation: {
    id: "+33600000000",
    phone: "+33600000000",
    escalated: false,
    concierge_active: true,
    crm_url: "https://travelba.fr/admin/boite?onglet=whatsapp&fil=%2B33600000000",
  },
  client: {
    id: "22222222-2222-4222-8222-222222222222",
    full_name: "Camille Martin",
    phone: "+33600000000",
    email: "camille@example.com",
    company_name: null,
  },
  dossier: {
    id: "33333333-3333-4333-8333-333333333333",
    reference: "TB-2026-0001",
    title: "Tel Aviv",
    destination: "Tel Aviv",
    date_depart: "2026-12-24",
    date_retour: "2026-12-28",
  },
};

describe("whatsapp bot webhook", () => {
  test("le payload distingue reçu et envoyé, avec le contexte", () => {
    const inbound = buildWhatsappBotPayload({
      row: {
        id: payload.message.id,
        direction: "inbound",
        body: "Bonjour",
        status: "received",
        created_at: payload.message.created_at,
        phone: "+33600000000",
      },
      client: {
        id: payload.client!.id,
        first_name: "Camille",
        last_name: "Martin",
        phone: "+33600000000",
        email: "camille@example.com",
      },
      dossier: {
        id: payload.dossier!.id,
        reference: "TB-2026-0001",
        title: "Tel Aviv",
        destination: "Tel Aviv",
        start_date: "2026-12-24",
        end_date: "2026-12-28",
      },
      env: { NEXT_PUBLIC_SITE_URL: "https://travelba.fr" },
    });
    assert.equal(inbound.event, "whatsapp.message.received");
    assert.equal(inbound.direction, "inbound");
    assert.equal(inbound.sender_kind, "client");
    assert.equal(inbound.sender_name, "Camille Martin");
    assert.equal(inbound.conversation.concierge_active, true);
    assert.equal(inbound.dossier?.date_depart, "2026-12-24");

    const outbound = buildWhatsappBotPayload({
      row: {
        id: payload.message.id,
        direction: "outbound",
        body: "C’est noté.",
        status: "sent",
        template_key: "staff",
        author_staff_id: "staff-1",
        phone: "+33600000000",
      },
      senderName: "Benjamin",
      thread: { paused_until: "2099-01-01T00:00:00.000Z" },
    });
    assert.equal(outbound.event, "whatsapp.message.sent");
    assert.equal(outbound.sender_kind, "agence");
    assert.equal(outbound.sender_name, "Benjamin");
    assert.equal(outbound.conversation.escalated, true);
    assert.equal(outbound.conversation.concierge_active, false);
  });

  test("une carte d’embarquement envoyée porte l’URL du PDF", () => {
    const outbound = buildWhatsappBotPayload({
      row: {
        id: payload.message.id,
        direction: "outbound",
        body: "Votre carte d’embarquement pour le vol TO 4711 est jointe à ce message.",
        status: "sent",
        template_key: "carte_embarquement",
        media_path: "bookings/carte.pdf",
        phone: "+33600000000",
      },
      mediaUrl: "https://travelba.fr/api/files?path=bookings%2Fcarte.pdf",
    });
    assert.equal(outbound.message.media_url, "https://travelba.fr/api/files?path=bookings%2Fcarte.pdf");
    assert.equal(outbound.event, "whatsapp.message.sent");
  });

  test("l’expéditeur suit le journal WhatsApp", () => {
    assert.equal(whatsappBotSenderKind({ direction: "inbound" }), "client");
    assert.equal(whatsappBotSenderKind({ direction: "outbound", template_key: "chat" }), "concierge");
    assert.equal(whatsappBotSenderKind({ direction: "outbound", author_staff_id: "staff-1" }), "agence");
    assert.equal(whatsappBotSenderKind({ direction: "outbound", template_key: "sejour" }), "system");
    assert.equal(whatsappBotShouldNotify({ direction: "inbound", status: "received" }), true);
    assert.equal(whatsappBotShouldNotify({ direction: "outbound", status: "queued" }), false);
    assert.equal(whatsappBotShouldNotify({ direction: "outbound", status: "failed" }), false);
    assert.equal(whatsappBotShouldNotify({ direction: "outbound", status: "sent", template_key: "systeme" }), false);
  });

  test("sans URL, aucun appel", async () => {
    let called = 0;
    const result = await postWhatsappBotWebhook(payload, {
      env: {},
      fetchImpl: (async () => {
        called += 1;
        return new Response(null, { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(result.envoye, false);
    assert.equal(called, 0);
  });

  test("le secret part en Bearer et en signature HMAC du corps brut", async () => {
    const secret = "bot-secret";
    const seen = { url: "", headers: new Headers(), body: "" };
    const result = await postWhatsappBotWebhook(payload, {
      env: {
        WHATSAPP_BOT_WEBHOOK_URL: "https://bot.example/hook",
        WHATSAPP_BOT_WEBHOOK_SECRET: secret,
      },
      fetchImpl: (async (url, init) => {
        seen.url = String(url);
        seen.headers = new Headers(init?.headers);
        seen.body = String(init?.body || "");
        return new Response(null, { status: 204 });
      }) as typeof fetch,
    });
    assert.equal(result.envoye, true);
    assert.equal(seen.url, "https://bot.example/hook");
    assert.equal(seen.headers.get("authorization"), `Bearer ${secret}`);
    const raw = seen.body;
    const expected = createHmac("sha256", secret).update(raw, "utf8").digest("hex");
    assert.equal(signWhatsappBotBody(raw, secret), expected);
    assert.equal(seen.headers.get("x-webhook-signature"), `sha256=${expected}`);
    assert.deepEqual(JSON.parse(raw).event, "whatsapp.message.received");
    assert.equal(whatsappBotHeaders(raw, "").authorization, undefined);
  });

  test("une erreur HTTP, un refus ou un délai restent silencieux", async () => {
    const refused = await postWhatsappBotWebhook(payload, {
      env: { WHATSAPP_BOT_WEBHOOK_URL: "https://bot.example/hook" },
      fetchImpl: (async () => new Response(null, { status: 500 })) as typeof fetch,
    });
    assert.equal(refused.envoye, false);
    assert.equal(refused.raison, "HTTP 500");

    const broken = await postWhatsappBotWebhook(payload, {
      env: { WHATSAPP_BOT_WEBHOOK_URL: "https://bot.example/hook" },
      fetchImpl: (async () => {
        throw new Error("network");
      }) as typeof fetch,
    });
    assert.equal(broken.envoye, false);
    assert.equal(broken.raison, "webhook injoignable");

    let timeoutMs = 0;
    const timed = await postWhatsappBotWebhook(payload, {
      env: { WHATSAPP_BOT_WEBHOOK_URL: "https://bot.example/hook" },
      timeoutMs: 5_000,
      fetchImpl: (async (_url, init) => {
        timeoutMs = init?.signal ? 5_000 : 0;
        const error = new Error("aborted");
        error.name = "TimeoutError";
        throw error;
      }) as typeof fetch,
    });
    assert.equal(timeoutMs, 5_000);
    assert.equal(timed.envoye, false);
    assert.equal(timed.raison, "délai");
    resetWhatsappBotNotifyForTests();
  });
});
