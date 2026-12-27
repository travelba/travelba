import assert from "node:assert/strict";
import { test } from "node:test";
import { hotelOptionsFromOffers } from "./concierge-hotel-search";
import { offersFromLeAvailability, roomsFromLeHotelCatalog } from "./little-emperors-availability";
import { enrichOffersFromHotelRooms } from "./little-emperors-search";
import {
  asksHotelCatalogRedo,
  hotelCarouselContentCreateBody,
  hotelCarouselPayloadIssues,
  isPassiveHotelFormatReply,
  parseHotelChoice,
  planHotelCatalog,
  sendHotelCarousel,
} from "./concierge-hotel-carousel";
import { planPhase2 } from "./concierge-phase2";
import { receiveWhatsappWebhook, type WhatsappStore } from "./whatsapp-inbound";
import { twilioRequestSignature } from "./twilio-signature";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { fixtureWebProvider } from "./concierge-engine-web";

const NOW = new Date("2026-12-27T10:00:00Z");

const ROOMS = hotelOptionsFromOffers(
  offersFromLeAvailability(
    [
      {
        hotel_id: 11480,
        hotel_name: "Hôtel Richer de Belleval",
        is_available: true,
        hotel_info: { location: "Montpellier, France", benefits: ["Daily breakfast for two guests"] },
        room_types: [
          {
            name: "Chambre Classique",
            description: "Chambre calme sur cour.",
            interior_size: 28,
            bed_type: "Queen",
            view: "Courtyard",
            images: [{ url: "https://cdn.example/classique.jpg" }],
            rates: [
              { total_to_book: 305, currency_code: "EUR", can_cancel: true, cancellation_policy: "Free cancellation" },
              { total_to_book: 340, currency_code: "EUR", can_cancel: false, cancellation_policy: "Non refundable" },
            ],
          },
          {
            name: "Chambre Supérieure",
            long_description: "Chambre plus spacieuse, vue jardin.",
            interior_size: 39,
            bed_type: "King",
            view: "Garden",
            images: [{ url: "https://cdn.example/superieure.jpg" }],
            rates: [{ total_to_book: 350, currency_code: "EUR", can_cancel: true, cancellation_policy: "Free cancellation" }],
          },
        ],
      },
    ],
    "Montpellier"
  ),
  "2027-03-28",
  "2027-03-29"
);

test("Little Emperors lit les descriptions de chambre, y compris long_description", () => {
  const classic = ROOMS.find((row) => /classique/i.test(row.roomLabel || ""));
  const superior = ROOMS.find((row) => /supérieure|superieure/i.test(row.roomLabel || ""));
  assert.match(classic?.description || "", /calme|cour|queen/i);
  assert.match(superior?.description || "", /spacieuse|jardin|king|39/i);
  assert.equal(ROOMS.filter((row) => /classique/i.test(row.roomLabel || "")).length, 1);
});

test("une description vide se complète depuis child_rooms, sans invention", async () => {
  const offers = offersFromLeAvailability(
    [
      {
        hotel_id: 7,
        hotel_name: "Hôtel Test",
        is_available: true,
        hotel_info: { location: "Montpellier, France" },
        room_types: [
          {
            name: "Classic Room",
            description: "",
            images: [{ url: "https://cdn.example/classic.jpg" }],
            rates: [{ total_to_book: 200, currency_code: "EUR" }],
          },
        ],
      },
    ],
    "Montpellier"
  );
  assert.equal(offers[0]?.roomDescription, "");
  const filled = await enrichOffersFromHotelRooms(offers, async () => new Response("{}", { status: 404 }), {
    child_rooms: [{ id: 1, name: "Classic Room", description: "Quiet room overlooking the courtyard." }],
  });
  assert.match(filled[0]?.roomDescription || "", /courtyard/i);
  const catalog = roomsFromLeHotelCatalog({ child_rooms: [{ name: "Classic Room", description: "" }] });
  assert.equal(catalog[0]?.description, "");
});

test("le payload twilio/carousel respecte 160, 25, l’ordre des boutons et une carte par catégorie", () => {
  const plan = planHotelCatalog({
    hotels: ROOMS,
    destination: "Montpellier",
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
    bookedRoom: "Chambre Classique",
    bookedWhen: "du 29 au 30 mars",
  });
  assert.ok(plan);
  const payload = hotelCarouselContentCreateBody(plan!);
  assert.deepEqual(hotelCarouselPayloadIssues(payload), []);
  const cards = payload.types["twilio/carousel"].cards;
  assert.equal(cards.length, 2);
  assert.equal(cards[0]?.actions[0]?.title, "Choisir cette chambre");
  assert.equal(cards[1]?.actions[0]?.title, cards[0]?.actions[0]?.title);
  assert.equal(cards[0]?.actions[0]?.id.startsWith("choisir_"), true);
  assert.equal((cards[0]!.title + cards[0]!.body).length <= 160, true);
  assert.match(payload.types["twilio/carousel"].body, /\*Hôtel Richer de Belleval\* — Montpellier/);
  assert.match(payload.types["twilio/carousel"].body, /_Inclus avec Travel BA :_/);
  assert.match(payload.types["twilio/carousel"].body, /Chambre Classique/);
  assert.match(payload.types["twilio/carousel"].body, /Le Concierge - Travel BA/);
  assert.equal(plan!.fallback.intro.includes("https://"), false);
  assert.equal(plan!.fallback.bubbles.length, 2);
  assert.match(plan!.fallback.bubbles[0]?.body || "", /^\*1\. /);
  assert.match(plan!.fallback.bubbles[1]?.body || "", /^\*2\. /);
});

test("le clic ButtonPayload nomme la chambre choisie", () => {
  const choice = parseHotelChoice({
    body: "Choisir cette chambre",
    buttonText: "Choisir cette chambre",
    buttonPayload: "choisir_chambre-classique",
    hotels: ROOMS,
  });
  assert.match(choice?.message || "", /Chambre Classique/);
});

test("la critique de format renvoie le catalogue, sans commentaire passif", async () => {
  assert.equal(asksHotelCatalogRedo("C’est vraiment pas très clair pourquoi tu envois pas en carrousel comme un catalogue ?"), true);
  assert.equal(isPassiveHotelFormatReply("Vous avez raison, la présentation n’était pas claire. Les photos doivent être envoyées en carrousel."), true);
  const phase = await planPhase2({
    phone: "+33601020304",
    message: "C’est vraiment pas très clair pourquoi tu envois pas en carrousel comme un catalogue ?",
    dossier: buildConciergeDossier({ firstName: "Camille", bookings: [] }),
    now: NOW,
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-28",
      end: "2027-03-29",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: ROOMS,
    },
    engineGenerate: async () => ({
      text: "Vous avez raison, la présentation n’était pas claire. Les photos doivent être envoyées en carrousel, regroupées par catégorie de chambre, comme un catalogue.",
    }),
    engineEnv: { CONCIERGE_ENGINE: "live" },
    web: fixtureWebProvider(),
  });
  assert.ok(phase.turn.hotelCatalog);
  assert.equal(phase.turn.hotelCatalog?.cards.length, 2);
  assert.equal(/vous avez raison|doivent être envoyées/i.test(phase.turn.text), false);
  assert.match(phase.turn.text, /Hôtel Richer de Belleval/);
});

test("si le carrousel Twilio échoue, le repli envoie l’intro puis une bulle média par chambre", async () => {
  const inserted: { body: string; media_url?: string | null }[] = [];
  const sent: { body: string; mediaUrl?: string | null }[] = [];
  const store: WhatsappStore = {
    async findBySid() {
      return false;
    },
    async customersByPhone() {
      return [{ id: "cust-cat", first_name: "Camille", email: "client@example.test" }];
    },
    async loadDossier() {
      return { firstName: "Camille", bookings: [], items: [] };
    },
    async insertMessage(row) {
      inserted.push({ body: row.body, media_url: row.media_url });
      return { id: `m${inserted.length}` };
    },
    async insertRequest() {},
    async saveBrief() {},
  };
  const params = {
    MessageSid: "SM-cat",
    From: "whatsapp:+33600000000",
    To: "whatsapp:+33756841315",
    Body: "Montrez-moi les deux chambres",
  };
  await receiveWhatsappWebhook({
    url: "https://travelba.fr/api/webhooks/twilio/whatsapp",
    signature: twilioRequestSignature("twilio-test-token", "https://travelba.fr/api/webhooks/twilio/whatsapp", params),
    params,
    authToken: "twilio-test-token",
    now: NOW,
    bubbleDelayMs: 0,
    burstWaitMs: 0,
    autoreply: true,
    env: { CONCIERGE_ENGINE: "live" },
    searchHotels: async () => ({ ok: true, hotels: ROOMS, source: "inject" }),
    engineGenerate: async ({ tools }) => {
      const found = await tools.recherche_hotels({
        hotel: "Hôtel Richer de Belleval",
        ville: "Montpellier",
        arrivee: "2027-03-28",
        depart: "2027-03-29",
        adultes: 2,
      });
      return { text: found.dit };
    },
    fetchImpl: async (url) => {
      if (String(url).includes("content.twilio.com") || String(url).includes("api.twilio.com")) {
        return new Response(JSON.stringify({ message: "63016" }), { status: 400 });
      }
      return new Response("img", { status: 200, headers: { "content-type": "image/jpeg" } });
    },
    store,
    send: async (message) => {
      sent.push({ body: message.body, mediaUrl: message.mediaUrl });
      return { ok: true, sid: `SMout${sent.length}` };
    },
  });
  assert.equal(sent[0]?.mediaUrl ?? null, null);
  assert.match(sent[0]?.body || "", /\*Hôtel Richer de Belleval\* — Montpellier/);
  assert.equal(/cloudfront|https:\/\//i.test(sent[0]?.body || ""), false);
  const rooms = sent.filter((row) => row.mediaUrl);
  assert.equal(rooms.length, 2);
  assert.match(rooms[0]?.body || "", /Chambre Classique/);
  assert.match(rooms[1]?.body || "", /Chambre Supérieure/);
  assert.equal(rooms.every((row) => /\*?\d\./.test(row.body) || /Chambre/.test(row.body)), true);
  assert.equal(inserted.filter((row) => row.media_url).length, 2);
});

test("l’envoi du carrousel crée le contenu, envoie le SID, puis le supprime", async () => {
  const plan = planHotelCatalog({
    hotels: ROOMS,
    destination: "Montpellier",
    checkIn: "2027-03-28",
    checkOut: "2027-03-29",
  });
  assert.ok(plan);
  const calls: string[] = [];
  process.env.TWILIO_ACCOUNT_SID = "ACtest";
  process.env.TWILIO_AUTH_TOKEN = "token";
  process.env.TWILIO_WHATSAPP_FROM = "whatsapp:+33756841315";
  const sent = await sendHotelCarousel({
    to: "whatsapp:+33600000000",
    plan: plan!,
    fetchImpl: async (url, init) => {
      calls.push(`${init?.method || "GET"} ${url}`);
      if (String(url).endsWith("/v1/Content") && init?.method === "POST") {
        return Response.json({ sid: "HXcarousel" });
      }
      if (String(url).includes("/Messages.json")) {
        return Response.json({ sid: "SMcarousel", status: "queued" });
      }
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return new Response("no", { status: 404 });
    },
  });
  assert.equal(sent.ok, true);
  assert.equal(calls.some((row) => row.startsWith("POST https://content.twilio.com/v1/Content")), true);
  assert.equal(calls.some((row) => row.includes("/Messages.json")), true);
  assert.equal(calls.some((row) => row.startsWith("DELETE https://content.twilio.com/v1/Content/HXcarousel")), true);
});
