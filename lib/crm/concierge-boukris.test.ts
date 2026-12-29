import assert from "node:assert/strict";
import { test } from "node:test";
import { twilioRequestSignature } from "./twilio-signature";
import { receiveWhatsappWebhook, type WhatsappStore } from "./whatsapp-inbound";
import { buildConciergeDossier, planConciergeTurn } from "./whatsapp-concierge";
import { planPhase2 } from "./concierge-phase2";
import { runConciergeEngine, simulateEngineReply } from "./concierge-engine";
import { CONCIERGE_CHAT_SIGNATURE } from "./whatsapp";

const NOW = new Date("2026-12-25T21:12:36.000Z");

const booking = {
  id: "stay-0075",
  reference: "TB-2026-0075",
  title: "Mayakoba · Isla Holbox · Acapulco",
  destination: "Acapulco",
  start_date: "2026-12-15",
  end_date: "2026-12-29",
  currency: "EUR",
  total_amount: 0,
  visible_to_client: true,
  prices_visible: false,
  cover_image_path: null,
  notes_client: null,
  share_code: null,
};

function items() {
  return [
    {
      id: "out-af",
      booking_id: "stay-0075",
      kind: "flight" as const,
      title: "Paris → Cancún",
      start_at: "2026-12-15T13:25:00",
      end_at: "2026-12-15T17:57:00",
      amount: null,
      visible_to_client: true,
      confirmation_ref: "X453NW",
      details: { flight_number: "AF650", from: "CDG", to: "CUN", city_from: "Paris", city_to: "Cancún" },
    },
    {
      id: "in-vb",
      booking_id: "stay-0075",
      kind: "flight" as const,
      title: "Cancún → Acapulco",
      start_at: "2026-12-22T15:20:00",
      end_at: "2026-12-22T16:55:00",
      amount: null,
      visible_to_client: true,
      confirmation_ref: "BFE59D",
      details: { flight_number: "VB6398", from: "CUN", to: "ACA", city_from: "Cancún", city_to: "Acapulco" },
    },
    {
      id: "hotel-aca",
      booking_id: "stay-0075",
      kind: "hotel" as const,
      title: "Banyan Tree Cabo Marques",
      start_at: "2026-12-22T00:00:00",
      end_at: "2026-12-27T00:00:00",
      amount: null,
      visible_to_client: true,
      confirmation_ref: "270715458",
      details: { hotel_name: "Banyan Tree Cabo Marques", city: "Acapulco" },
    },
    {
      id: "vb7067",
      booking_id: "stay-0075",
      kind: "flight" as const,
      title: "Acapulco → Mexico",
      start_at: "2026-12-27T11:08:00",
      end_at: "2026-12-27T12:15:00",
      amount: null,
      visible_to_client: true,
      confirmation_ref: "XKTKTX",
      details: { flight_number: "VB7067", from: "ACA", to: "NLU", city_from: "Acapulco", city_to: "Mexico" },
    },
    {
      id: "kl686",
      booking_id: "stay-0075",
      kind: "flight" as const,
      title: "Mexico → Amsterdam",
      start_at: "2026-12-27T21:50:00",
      end_at: "2026-12-28T15:10:00",
      amount: null,
      visible_to_client: true,
      confirmation_ref: "ZIJIS8",
      details: { flight_number: "KL686", from: "MEX", to: "AMS", city_from: "Mexico", city_to: "Amsterdam" },
    },
    {
      id: "kl1409",
      booking_id: "stay-0075",
      kind: "flight" as const,
      title: "Amsterdam → Paris",
      start_at: "2026-12-28T16:35:00",
      end_at: "2026-12-28T17:50:00",
      amount: null,
      visible_to_client: true,
      confirmation_ref: "ZIJIS8",
      details: { flight_number: "KL1409", from: "AMS", to: "CDG", city_from: "Amsterdam", city_to: "Paris" },
    },
  ];
}

function dossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [booking],
    items: items(),
  });
}

function assertClean(text: string) {
  assert.match(text, /Le Concierge - Travel BA/);
  assert.equal((text.match(/Le Concierge/g) || []).length, 1, text);
  assert.equal(/expedia|little emperors|ratehawk|commission|prix net/i.test(text), false, text);
  assert.equal(/vol de retour VB7067/i.test(text), false, text);
  assert.equal(/je n’ai pas sa destination/i.test(text), false, text);
  assert.equal(/souhaitez-vous que j’en parle à l’agence/i.test(text), false, text);
}

test("TB-2026-0075 : demain sans vol annonce le dimanche, sans escalade", () => {
  const turn = planConciergeTurn("Tout est bon pour mon vol de demain", dossier(), NOW, []);
  assert.equal(turn.handoff, null);
  assert.equal(turn.messages?.length, 1);
  assert.match(turn.text, /pas de vol enregistré ce samedi 26 décembre/i);
  assert.match(turn.text, /VB7067/);
  assert.match(turn.text, /Acapulco → Mexico/);
  assert.match(turn.text, /27 décembre/);
  assert.match(turn.text, /11h08/);
  assertClean(turn.text);
});

test("TB-2026-0075 : dimanche donne les trois segments, les villes et le J+1", () => {
  const history = [
    {
      direction: "outbound" as const,
      body: "Bonjour Benjamin, il n’y a pas de vol enregistré ce samedi 26 décembre.\nLe Concierge - Travel BA",
      at: NOW.toISOString(),
    },
  ];
  const turn = planConciergeTurn("Ba dimanche", dossier(), NOW, history);
  assert.equal(turn.handoff, null);
  assert.equal(turn.messages?.length, 1);
  assert.match(turn.text, /VB7067/);
  assert.match(turn.text, /KL686/);
  assert.match(turn.text, /KL1409/);
  assert.match(turn.text, /Acapulco → Mexico/);
  assert.match(turn.text, /Mexico → Amsterdam/);
  assert.match(turn.text, /Amsterdam → Paris/);
  assert.match(turn.text, /lundi 28 décembre/);
  assert.match(turn.text, /15h10/);
  assert.equal(/vol de retour/i.test(turn.text), false);
  assertClean(turn.text);
});

test("TB-2026-0075 : la correction, les destinations et « Pas possible » ne répètent pas le doublon", () => {
  const file = dossier();
  const history: { direction: "inbound" | "outbound"; body: string; at: string }[] = [];
  const say = (message: string) => {
    const turn = planConciergeTurn(message, file, NOW, history);
    history.push({ direction: "inbound", body: message, at: NOW.toISOString() });
    history.push({ direction: "outbound", body: turn.text, at: NOW.toISOString() });
    return turn;
  };
  const first = say("Tout est bon pour mon vol de demain");
  const sunday = say("Ba dimanche");
  const rewrite = say("Tu aurais du dire votre prochain vol enregistré dans l’agence est :");
  const places = say("Donne mon les destination surtout");
  const doubt = say("Pas possible");
  for (const turn of [first, sunday, rewrite, places, doubt]) {
    assert.equal(turn.messages?.length, 1, turn.text);
    assertClean(turn.text);
  }
  assert.match(rewrite.text, /prochain vol enregistré/i);
  assert.match(rewrite.text, /KL1409/);
  assert.match(places.text, /Acapulco → Mexico/);
  assert.match(places.text, /Amsterdam → Paris/);
  assert.match(doubt.text, /Mexico → Amsterdam/);
  assert.notEqual(rewrite.text.replace(/Bonjour Benjamin, /, ""), sunday.text.replace(/Bonjour Benjamin, /, ""));
  assert.equal(rewrite.handoff, null);
  assert.equal(places.handoff, null);
  assert.equal(doubt.handoff, null);
});

test("TB-2026-0075 : le moteur lit les trois vols, le J+1 et les villes", async () => {
  const file = dossier();
  const result = await runConciergeEngine({
    message: "Ba dimanche, donne-moi les destinations",
    dossier: file,
    history: [],
    now: NOW,
    generate: async ({ tools }) => {
      const vols = tools.lire_vols();
      return { text: vols.phrase };
    },
  });
  assert.match(result.corpus, /Acapulco → Mexico/);
  assert.match(result.corpus, /Mexico → Amsterdam/);
  assert.match(result.corpus, /Amsterdam → Paris/);
  assert.match(result.corpus, /arrivée le 28 décembre 2026 à 15h10/);
  assert.match(result.reply, /KL1409/);
  assert.equal(result.blocked, false);
});

test("TB-2026-0075 : le webhook envoie un seul message signé, sans demande inutile", async () => {
  const sent: string[] = [];
  const requests: unknown[] = [];
  const store: WhatsappStore = {
    async findBySid() {
      return false;
    },
    async customersByPhone() {
      return [{ id: "cust-0075", first_name: "Benjamin", email: "client@example.test" }];
    },
    async loadDossier() {
      return { firstName: "Benjamin", bookings: [booking], items: items() };
    },
    async insertMessage() {
      return { id: `m${sent.length + requests.length + 1}` };
    },
    async insertRequest(row) {
      requests.push(row);
    },
    async conversationHistory() {
      return [];
    },
  };
  const params = {
    MessageSid: "SM-0075-1",
    From: "whatsapp:+33600000000",
    To: "whatsapp:+33756841315",
    Body: "Tout est bon pour mon vol de demain",
  };
  await receiveWhatsappWebhook({
    url: "https://travelba.fr/api/webhooks/twilio/whatsapp",
    signature: twilioRequestSignature("twilio-test-token", "https://travelba.fr/api/webhooks/twilio/whatsapp", params),
    params,
    authToken: "twilio-test-token",
    now: NOW,
    bubbleDelayMs: 0,
    autoreply: true,
    env: { CONCIERGE_ENGINE: "live" },
    store,
    send: async (message) => {
      sent.push(message.body);
      return { ok: true, sid: "SMout" };
    },
  });
  assert.equal(sent.length, 1);
  assert.match(sent[0], /VB7067/);
  assert.match(sent[0], /Acapulco → Mexico/);
  assert.match(sent[0], new RegExp(`${CONCIERGE_CHAT_SIGNATURE}$`));
  assert.equal(requests.length, 0);
});

test("le moteur live injecté répond, le mode shadow laisse le routeur", async () => {
  const file = dossier();
  const live = await planPhase2({
    phone: "+33600000000",
    message: "Donne mon les destination surtout",
    dossier: file,
    now: NOW,
    engineGenerate: async ({ tools }) => {
      const vols = tools.lire_vols();
      return { text: vols.phrase };
    },
  });
  assert.match(live.turn.text, /KL1409/);
  assert.match(live.turn.text, /Le Concierge - Travel BA/);
  assert.equal(live.turn.messages?.length, 1);

  const shadow = await planPhase2({
    phone: "+33600000000",
    message: "Donne mon les destination surtout",
    dossier: file,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "shadow" },
  });
  assert.match(shadow.turn.text, /Acapulco → Mexico/);
  assert.equal(shadow.turn.messages?.length, 1);
});

test("simulateEngineReply reste disponible pour l’ombre", async () => {
  const result = await runConciergeEngine({
    message: "À quelle heure part le vol ?",
    dossier: dossier(),
    now: NOW,
    generate: simulateEngineReply,
  });
  assert.ok(result.reply.length > 0);
});
