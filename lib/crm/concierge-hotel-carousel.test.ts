import assert from "node:assert/strict";
import { test } from "node:test";
import { hotelOptionsFromOffers } from "./concierge-hotel-search";
import { offersFromLeAvailability, roomsFromLeHotelCatalog } from "./little-emperors-availability";
import { enrichOffersFromHotelRooms } from "./little-emperors-search";
import {
  asksHotelCatalogRedo,
  conciergeWhatsappCarouselEnabled,
  hotelCarouselContentCreateBody,
  hotelCarouselPayloadIssues,
  isPassiveHotelFormatReply,
  parseHotelChoice,
  planHotelCatalog,
  sendHotelCarousel,
} from "./concierge-hotel-carousel";
import { hotelCatalogIntro, hotelConditionsCopy, stayDatesSpoken } from "./concierge-hotel-search";
import { bookedHotelNote, planPhase2 } from "./concierge-phase2";
import { whatsappCallbackFailure } from "./whatsapp";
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
  assert.equal(payload.types["twilio/carousel"].body.includes("\n\n"), false);
  assert.equal(plan!.fallback.intro.includes("https://"), false);
  assert.equal(plan!.fallback.bubbles.length, 2);
  assert.match(plan!.fallback.bubbles[0]?.body || "", /^\*1\. /);
  assert.match(plan!.fallback.bubbles[1]?.body || "", /^\*2\. /);
  assert.match(plan!.intro, /Du 28 au 29 mars 2027/);
  assert.match(plan!.intro, /_Conditions :_ Annulation gratuite/);
  assert.equal(/\d{4}-\d{2}-\d{2}/.test(plan!.intro), false);
  assert.match(plan!.intro, /Souhaitez-vous que je demande la disponibilité/);
  assert.equal(conciergeWhatsappCarouselEnabled({}), false);
  assert.equal(conciergeWhatsappCarouselEnabled({ CONCIERGE_WHATSAPP_CAROUSEL: "1" }), true);
});

test("les dates restent en français et les conditions portent Annulation gratuite", () => {
  assert.equal(stayDatesSpoken("2027-03-29", "2027-03-30", "fr"), "du 29 au 30 mars 2027");
  assert.equal(hotelConditionsCopy("Gratuite jusqu’au 26 mars 2027, 23 h 59", "fr"), "Annulation gratuite jusqu’au 26 mars 2027 à 23h59");
  const intro = hotelCatalogIntro({
    destination: "Montpellier",
    checkIn: "2027-03-29",
    checkOut: "2027-03-30",
    hotels: ROOMS,
    lang: "fr",
    bookedRoom: "Chambre Classique",
    bookedWhen: "du 2027-03-29 au 2027-03-30",
  });
  assert.match(intro, /Du 29 au 30 mars 2027/);
  assert.match(intro, /Pour la nuit déjà réservée du 29 au 30 mars 2027, vous avez une Chambre Classique/);
  assert.equal(/\d{4}-\d{2}-\d{2}/.test(intro), false);
  assert.match(intro, /_Conditions :_ Annulation gratuite/);
  assert.equal(/_Conditions :_ Gratuite jusqu/.test(intro), false);
});

function multiStayDossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [
      {
        id: "stay-mx",
        reference: "TB-2026-0075",
        title: "Mayakoba · Isla Holbox · Acapulco",
        destination: "Nice",
        start_date: "2026-12-15",
        end_date: "2026-12-29",
        currency: "EUR",
        total_amount: 1000,
        visible_to_client: true,
        prices_visible: true,
        cover_image_path: null,
      },
      {
        id: "stay-mpl",
        reference: "TB-2026-0110",
        title: "Montpellier",
        destination: "Montpellier",
        start_date: "2027-03-29",
        end_date: "2027-03-30",
        currency: "EUR",
        total_amount: 305,
        visible_to_client: true,
        prices_visible: true,
        cover_image_path: null,
      },
    ],
    items: [
      {
        id: "hotel-banyan",
        booking_id: "stay-mx",
        kind: "hotel",
        title: "Banyan Tree Cabo Marques",
        start_at: "2026-12-22T00:00:00+00:00",
        end_at: "2026-12-27T00:00:00+00:00",
        amount: 800,
        visible_to_client: true,
        details: {
          city: "Acapulco",
          room: "Double Pool Villa oceanfront",
          hotel_name: "Banyan Tree Cabo Marques",
        },
      },
      {
        id: "hotel-mpl",
        booking_id: "stay-mpl",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-29T00:00:00+00:00",
        end_at: "2027-03-30T00:00:00+00:00",
        amount: 305,
        visible_to_client: true,
        details: {
          city: "Montpellier",
          room: "Chambre Classique",
          hotel_name: "Hôtel Richer de Belleval",
        },
      },
    ],
  });
}

test("le rappel de chambre lit le bon dossier, jamais l’hôtel d’un autre voyage", async () => {
  const dossier = multiStayDossier();
  const booked = bookedHotelNote(dossier, "Hôtel Richer de Belleval", "Montpellier", "2027-03-29", "2027-03-30");
  assert.equal(booked.room, "Chambre Classique");
  assert.equal(booked.when, "du 29 au 30 mars 2027");
  const other = bookedHotelNote(dossier, "Hôtel du Palais", "Biarritz", "2027-06-01", "2027-06-03");
  assert.equal(other.room, "");
  assert.equal(other.when, "");
  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Montrez-moi les photos des chambres",
    dossier,
    now: NOW,
    brief: {
      phone: "+33601020304",
      destination: "Montpellier",
      start: "2027-03-29",
      end: "2027-03-30",
      travellers: 2,
      budget: null,
      wishes: null,
      stage: "ready",
      hotelPick: ROOMS,
    },
    engineGenerate: async () => ({ text: "Voici les catégories." }),
    engineEnv: { CONCIERGE_ENGINE: "live" },
    web: fixtureWebProvider(),
  });
  assert.ok(phase.turn.hotelCatalog);
  assert.match(phase.turn.hotelCatalog?.intro || "", /Chambre Classique/);
  assert.match(phase.turn.hotelCatalog?.intro || "", /du 29 au 30 mars 2027/);
  assert.equal(/Double Pool Villa|Banyan|2026-12-22/.test(phase.turn.hotelCatalog?.intro || ""), false);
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

test("par défaut le catalogue envoie l’intro texte puis une bulle média par chambre, sans twilio/carousel", async () => {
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
        throw new Error("twilio/carousel ne doit pas partir sans CONCIERGE_WHATSAPP_CAROUSEL=1");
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
  assert.match(sent[0]?.body || "", /Le Concierge - Travel BA/);
  assert.equal(rooms.every((row) => !/Le Concierge/.test(row.body)), true);
  assert.equal(rooms.every((row) => /\*\d\./.test(row.body)), true);
});

test("si le carrousel Twilio échoue, le repli envoie l’intro puis une bulle média par chambre", async () => {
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
    async insertMessage() {
      return { id: "m1" };
    },
    async insertRequest() {},
    async saveBrief() {},
  };
  const params = {
    MessageSid: "SM-car",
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
    env: { CONCIERGE_ENGINE: "live", CONCIERGE_WHATSAPP_CAROUSEL: "1" },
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
  assert.equal(sent.filter((row) => row.mediaUrl).length, 2);
});

test("l’envoi du carrousel crée le contenu et envoie le SID sans supprimer le HX avant livraison", async () => {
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
  assert.equal(calls.some((row) => row.startsWith("DELETE https://content.twilio.com/v1/Content/HXcarousel")), false);
});

test("l’accusé Twilio enregistre ChannelStatusMessage avec l’erreur 63013", async () => {
  const failure = whatsappCallbackFailure("failed", "63013", "Channel policy violation", "Template is paused or disabled");
  assert.match(failure || "", /63013/);
  assert.match(failure || "", /Template is paused or disabled/);
  const calls: string[] = [];
  const store: WhatsappStore = {
    async findBySid() {
      return false;
    },
    async customersByPhone() {
      return [];
    },
    async loadDossier() {
      return { bookings: [] };
    },
    async insertMessage() {
      return { id: "m1" };
    },
    async insertRequest() {},
    async updateStatus(sid, status, error) {
      calls.push(`status:${sid}:${status}:${error || ""}`);
    },
  };
  const params = {
    MessageSid: "MM0a9b3f8cf8b2ef05a6cf631940669f56",
    MessageStatus: "failed",
    ErrorCode: "63013",
    ErrorMessage: "Channel policy violation",
    ChannelStatusMessage: "Template is paused or disabled",
  };
  const result = await receiveWhatsappWebhook({
    url: "https://travelba.fr/api/webhooks/twilio/whatsapp",
    signature: twilioRequestSignature("twilio-test-token", "https://travelba.fr/api/webhooks/twilio/whatsapp", params),
    params,
    authToken: "twilio-test-token",
    store,
    send: async () => ({ ok: true, sid: "SMnone" }),
  });
  assert.equal(result.status, 200);
  assert.equal(calls.length, 1);
  assert.match(calls[0] || "", /63013/);
  assert.match(calls[0] || "", /Template is paused or disabled/);
});
