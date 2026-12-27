import assert from "node:assert/strict";
import { test } from "node:test";
import { twilioRequestSignature } from "./twilio-signature";
import { receiveWhatsappWebhook, type WhatsappStore, type WhatsappThreadRow } from "./whatsapp-inbound";
import { originalRepliedSid, quotedContextLine, withQuotedContext } from "./whatsapp-quote";
import {
  HOTEL_NEED_ROOM,
  isHotelDemonstrative,
  matchQuotedHotelRoom,
  planHotelBookTurn,
} from "./concierge-hotel-book";
import { planPhase2 } from "./concierge-phase2";
import { hotelCatalogBubble, type HotelStayOption } from "./concierge-hotel-search";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { fixtureWebProvider } from "./concierge-engine-web";

const URL_HOOK = "https://travelba.fr/api/webhooks/twilio/whatsapp";
const TOKEN = "twilio-test-token";
const NOW = new Date("2026-12-27T12:20:00Z");
const PHONE = "+33601020304";
const ACCESS = {
  hotel_booking_enabled: true,
  hotel_demo: false,
  hotel_direct_live: true,
  hotel_le_api_booking: true,
};

function room(partial: Partial<HotelStayOption> & Pick<HotelStayOption, "id" | "roomLabel" | "total">): HotelStayOption {
  return {
    hotelName: "Hôtel Richer de Belleval",
    city: "Montpellier",
    currency: "EUR",
    perNight: partial.total,
    nights: 1,
    benefits: ["Petit-déjeuner quotidien pour deux personnes"],
    cancellation: "Annulation gratuite jusqu’au 26 mars 2027",
    freeCancellation: true,
    photos: [`https://cdn.example/${partial.id}.jpg`],
    roomArea: partial.roomArea,
    ...partial,
  };
}

const CATALOG: HotelStayOption[] = [
  room({ id: "classique", roomLabel: "Chambre Classique", total: 305 }),
  room({ id: "superieure", roomLabel: "Chambre Supérieure", total: 350, roomArea: "39 m²" }),
  room({ id: "executive", roomLabel: "Chambre Exécutive", total: 405, roomArea: "65 m²" }),
  room({ id: "junior", roomLabel: "Suite Junior", total: 615, roomArea: "52 m²" }),
];

const BUBBLES = CATALOG.map((hotel, index) => hotelCatalogBubble(hotel, index + 1));

function signed(params: Record<string, string>) {
  return twilioRequestSignature(TOKEN, URL_HOOK, params);
}

function brief() {
  return {
    phone: PHONE,
    destination: "Montpellier",
    start: "2027-03-28",
    end: "2027-03-29",
    travellers: 2,
    budget: null,
    wishes: null,
    stage: "ready" as const,
    hotelPick: CATALOG,
    hotelChosen: CATALOG[0],
  };
}

function historyRows(): WhatsappThreadRow[] {
  return [
    {
      direction: "inbound",
      body: "Je regardais plutôt la Chambre Classique",
      twilio_sid: "SMoldclassic",
      created_at: "2026-12-27T11:20:00Z",
    },
    {
      direction: "outbound",
      body: BUBBLES[0] || "",
      twilio_sid: "SMroom1",
      created_at: "2026-12-27T12:18:00Z",
    },
    {
      direction: "outbound",
      body: BUBBLES[1] || "",
      twilio_sid: "SMroom2",
      created_at: "2026-12-27T12:18:01Z",
    },
    {
      direction: "outbound",
      body: BUBBLES[2] || "",
      twilio_sid: "SMroom3",
      created_at: "2026-12-27T12:18:02Z",
    },
    {
      direction: "outbound",
      body: BUBBLES[3] || "",
      twilio_sid: "SMroom4",
      created_at: "2026-12-27T12:18:03Z",
    },
  ];
}

function catalogStore(history: WhatsappThreadRow[]): WhatsappStore {
  const bySid = new Map(history.map((row) => [row.twilio_sid || "", row]));
  return {
    async findBySid() {
      return false;
    },
    async findQuotedMessage(sid, phone) {
      if (phone !== PHONE) return null;
      const row = bySid.get(sid);
      return row?.body ? { body: row.body } : null;
    },
    async customersByPhone() {
      return [{ id: "cust-quote", first_name: "Benjamin", email: "client@example.test" }];
    },
    async loadDossier() {
      return {
        firstName: "Benjamin",
        bookings: [],
        items: [],
        hotelAccess: ACCESS,
      };
    },
    async insertMessage() {
      return { id: "m-in" };
    },
    async insertRequest() {},
    async conversationHistory() {
      return history;
    },
    async loadBrief() {
      return brief();
    },
    async saveBrief() {},
  };
}

async function reply(params: Record<string, string>, store: WhatsappStore) {
  const sent: { body: string; mediaUrl?: string | null }[] = [];
  await receiveWhatsappWebhook({
    url: URL_HOOK,
    signature: signed(params),
    params,
    authToken: TOKEN,
    now: NOW,
    bubbleDelayMs: 0,
    burstWaitMs: 0,
    autoreply: true,
    env: { CONCIERGE_ENGINE: "off" },
    store,
    send: async (message) => {
      sent.push({ body: message.body, mediaUrl: message.mediaUrl });
      return { ok: true, sid: `SMout${sent.length}` };
    },
  });
  return sent;
}

test("OriginalRepliedMessageSid est lu, trimé, et le contexte cité est formaté", () => {
  assert.equal(originalRepliedSid({ OriginalRepliedMessageSid: "  SMroom3  " }), "SMroom3");
  assert.equal(originalRepliedSid({ OriginalRepliedMessageSid: "   " }), "");
  assert.match(quotedContextLine("*3. Chambre Exécutive (65 m²) — 405 €*"), /Le client répond en citant le message/);
  assert.match(withQuotedContext("Celle ci", BUBBLES[2]), /Chambre Exécutive/);
});

test("un démonstratif cité retient la chambre de la bulle, pas une mention plus ancienne", () => {
  assert.equal(isHotelDemonstrative("Celle ci"), true);
  assert.equal(isHotelDemonstrative("Celle-là"), true);
  assert.equal(isHotelDemonstrative("Je prends celle-ci"), true);
  assert.equal(isHotelDemonstrative("Ok pour celle là"), true);
  assert.equal(isHotelDemonstrative("Celle-ci svp"), true);
  assert.equal(isHotelDemonstrative("Je la prends"), true);
  assert.equal(isHotelDemonstrative("Ok prend celle la"), true);
  assert.equal(isHotelDemonstrative("prends celle-là"), true);
  assert.equal(matchQuotedHotelRoom(BUBBLES[2] || "", CATALOG)?.roomLabel, "Chambre Exécutive");
  assert.equal(matchQuotedHotelRoom(BUBBLES[0] || "", CATALOG)?.total, 305);
  const quoted = planHotelBookTurn({
    message: "Celle ci",
    hotels: CATALOG,
    chosen: CATALOG[0],
    quoted: BUBBLES[2],
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    access: ACCESS,
    now: NOW,
  });
  assert.equal(quoted.kind, "recap");
  if (quoted.kind !== "recap") return;
  assert.match(quoted.reply, /Chambre Exécutive/);
  assert.match(quoted.reply, /405/);
  assert.equal(/Chambre Classique/.test(quoted.reply), false);
  assert.match(quoted.reply, /compte ou par carte bancaire/);
});

test("cas 1 : swipe-to-reply « Celle ci » sur la Chambre Exécutive à 405 €", async () => {
  const sent = await reply(
    {
      MessageSid: "SMquote3",
      From: `whatsapp:${PHONE}`,
      To: "whatsapp:+33756841315",
      Body: "Celle ci",
      OriginalRepliedMessageSid: "SMroom3",
    },
    catalogStore(historyRows())
  );
  const text = sent.map((row) => row.body).join("\n");
  assert.match(text, /Chambre Exécutive/);
  assert.match(text, /405/);
  assert.match(text, /par l’agence sur votre compte ou par carte bancaire \(CB\)/);
  assert.equal(/Chambre Classique/.test(text), false);
  assert.equal(sent.some((row) => row.mediaUrl), false);
  assert.equal(/\*1\.\s/.test(text), false);
  assert.match(text, /Le Concierge - Travel BA/);
});

test("cas 2 : swipe-to-reply « Celle ci » sur la Chambre Classique à 305 €", async () => {
  const sent = await reply(
    {
      MessageSid: "SMquote1",
      From: `whatsapp:${PHONE}`,
      To: "whatsapp:+33756841315",
      Body: "Celle ci",
      OriginalRepliedMessageSid: "SMroom1",
    },
    catalogStore(historyRows())
  );
  const text = sent.map((row) => row.body).join("\n");
  assert.match(text, /Chambre Classique/);
  assert.match(text, /305/);
  assert.match(text, /carte bancaire \(CB\)/);
  assert.equal(/Chambre Exécutive/.test(text), false);
  assert.equal(sent.some((row) => row.mediaUrl), false);
});

test("cas 3 : « Celle ci » sans citation ne devine pas une ancienne chambre", async () => {
  const sent = await reply(
    {
      MessageSid: "SMquote0",
      From: `whatsapp:${PHONE}`,
      To: "whatsapp:+33756841315",
      Body: "Celle ci",
    },
    catalogStore(historyRows())
  );
  const text = sent.map((row) => row.body).join("\n");
  assert.match(text, new RegExp(HOTEL_NEED_ROOM.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(/Chambre Classique/.test(text), false);
  assert.equal(/Chambre Exécutive/.test(text), false);
  assert.equal(sent.some((row) => row.mediaUrl), false);
  assert.equal(/\*1\.\s/.test(text), false);
  assert.match(text, /Le Concierge - Travel BA/);
});

test("cas 4 : une réponse citée transmet le vol au moteur", async () => {
  let seen = "";
  const flight = "Le vol AF1234 Paris → Montpellier part à 10h30.";
  const history: WhatsappThreadRow[] = [
    {
      direction: "outbound",
      body: flight,
      twilio_sid: "SMflight",
      created_at: "2026-12-27T12:00:00Z",
    },
  ];
  const store: WhatsappStore = {
    async findBySid() {
      return false;
    },
    async findQuotedMessage(sid) {
      return sid === "SMflight" ? { body: flight } : null;
    },
    async customersByPhone() {
      return [{ id: "cust-quote", first_name: "Benjamin", email: "client@example.test" }];
    },
    async loadDossier() {
      return { firstName: "Benjamin", bookings: [], items: [] };
    },
    async insertMessage() {
      return { id: "m-flight" };
    },
    async insertRequest() {},
    async conversationHistory() {
      return history;
    },
  };
  await receiveWhatsappWebhook({
    url: URL_HOOK,
    signature: signed({
      MessageSid: "SMquoteflight",
      From: `whatsapp:${PHONE}`,
      To: "whatsapp:+33756841315",
      Body: "Et celui-là, il est à l’heure ?",
      OriginalRepliedMessageSid: "SMflight",
    }),
    params: {
      MessageSid: "SMquoteflight",
      From: `whatsapp:${PHONE}`,
      To: "whatsapp:+33756841315",
      Body: "Et celui-là, il est à l’heure ?",
      OriginalRepliedMessageSid: "SMflight",
    },
    authToken: TOKEN,
    now: NOW,
    bubbleDelayMs: 0,
    burstWaitMs: 0,
    autoreply: true,
    env: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async ({ prompt, message }) => {
      seen = `${prompt}\n${message}`;
      return { text: "Le vol AF1234 est prévu à 10h30, heure locale." };
    },
    store,
    send: async () => ({ ok: true, sid: "SMoutflight" }),
  });
  assert.match(seen, /Le client répond en citant le message/);
  assert.match(seen, /AF1234/);
  assert.match(seen, /10h30/);
});

test("le contexte cité arrive aussi dans planPhase2", async () => {
  let seen = "";
  await planPhase2({
    phone: PHONE,
    message: "Et celui-là ?",
    quoted: "Le vol AF1234 part à 10h30.",
    dossier: buildConciergeDossier({ firstName: "Benjamin", bookings: [] }),
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async ({ prompt }) => {
      seen = prompt;
      return { text: "Je vérifie l’horaire du vol cité." };
    },
    web: fixtureWebProvider(),
  });
  assert.match(seen, /Le client répond en citant le message/);
  assert.match(seen, /AF1234/);
});
