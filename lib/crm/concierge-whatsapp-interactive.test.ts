import assert from "node:assert/strict";
import { test } from "node:test";
import { hotelOptionsFromOffers } from "./concierge-hotel-search";
import { offersFromLeAvailability } from "./little-emperors-availability";
import {
  conciergeInteractiveEnabled,
  flightChoiceInteractive,
  hotelPayInteractive,
  hotelPriceConfirmInteractive,
  hotelRoomInteractive,
  interactiveContentCreateBody,
  interactivePayloadIssues,
  parseOfferedFlights,
  planChoiceInteractiveFromText,
  readWhatsappInteractive,
  resolveConciergeInteractive,
  sendConciergeInteractive,
} from "./concierge-whatsapp-interactive";
import { planPhase2 } from "./concierge-phase2";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { receiveWhatsappWebhook, type WhatsappStore } from "./whatsapp-inbound";
import { twilioRequestSignature } from "./twilio-signature";
import type { FlightOption } from "./concierge-flight-search";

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
            images: [{ url: "https://cdn.example/classique.jpg" }],
            rates: [{ total_to_book: 305, currency_code: "EUR", can_cancel: true }],
          },
          {
            name: "Chambre Supérieure",
            description: "Chambre plus spacieuse.",
            interior_size: 39,
            images: [{ url: "https://cdn.example/superieure.jpg" }],
            rates: [{ total_to_book: 350, currency_code: "EUR", can_cancel: true }],
          },
        ],
      },
    ],
    "Montpellier"
  ),
  "2027-03-28",
  "2027-03-29"
);

const FOUR_ROOMS = [
  ...ROOMS,
  {
    id: "executive",
    hotelName: "Hôtel Richer de Belleval",
    city: "Montpellier",
    roomLabel: "Chambre Exécutive",
    currency: "EUR",
    total: 405,
    perNight: 405,
    nights: 1,
    benefits: [],
    cancellation: "Annulation gratuite",
    freeCancellation: true,
    roomArea: "65 m²",
    photos: ["https://cdn.example/executive.jpg"],
  },
  {
    id: "junior",
    hotelName: "Hôtel Richer de Belleval",
    city: "Montpellier",
    roomLabel: "Suite Junior",
    currency: "EUR",
    total: 615,
    perNight: 615,
    nights: 1,
    benefits: [],
    cancellation: "Annulation gratuite",
    freeCancellation: true,
    roomArea: "52 m²",
    photos: ["https://cdn.example/junior.jpg"],
  },
];

function sampleFlight(partial: Partial<FlightOption> & Pick<FlightOption, "id" | "flightNumber" | "departLocal">): FlightOption {
  return {
    airline: "Air France",
    airlineIata: "AF",
    from: "CDG",
    to: "MPL",
    arriveLocal: "2027-03-28T10:00:00",
    departDate: "2027-03-28",
    arriveDate: "2027-03-28",
    stops: 0,
    stopAirports: [],
    cabin: "economy",
    fare: 180,
    currency: "EUR",
    offerRef: null,
    ...partial,
  };
}

test("quick-reply paiement : 2 boutons, titres ≤ 20, ids cachés, repli twilio/text", () => {
  const plan = hotelPayInteractive({
    body: "Souhaitez-vous régler cette réservation par l’agence sur votre compte ou par carte bancaire (CB) ?",
    methods: ["agency", "card"],
  });
  assert.ok(plan);
  assert.equal(plan?.kind, "quick-reply");
  if (plan?.kind !== "quick-reply") return;
  assert.equal(plan.actions.length, 2);
  assert.deepEqual(
    plan.actions.map((action) => action.title),
    ["Compte agence", "Carte bancaire"]
  );
  assert.equal(plan.actions.every((action) => action.title.length <= 20), true);
  assert.equal(plan.actions[0]?.id, "hotel:pay:agency");
  const payload = interactiveContentCreateBody(plan);
  assert.deepEqual(interactivePayloadIssues(payload), []);
  assert.match(payload.types["twilio/text"].body, /Boutons : Compte agence · Carte bancaire/);
  assert.equal((payload.types["twilio/quick-reply"]?.body.length || 0) <= 1024, true);
  assert.ok(payload.types["twilio/quick-reply"]?.body);
});

test("list-picker chambres : 4 options, item ≤ 24, description ≤ 72", () => {
  const plan = hotelRoomInteractive({
    body: "Quelle catégorie souhaitez-vous retenir ?",
    hotels: FOUR_ROOMS,
  });
  assert.equal(plan?.kind, "list-picker");
  if (plan?.kind !== "list-picker") return;
  assert.equal(plan.items.length, 4);
  assert.equal(plan.button, "Choisir");
  assert.equal(plan.items.every((item) => item.item.length <= 24 && item.description.length <= 72 && item.id.length <= 200), true);
  const payload = interactiveContentCreateBody(plan);
  assert.deepEqual(interactivePayloadIssues(payload), []);
  assert.match(plan.journal, /Voir les options|Choisir/);
});

test("deux chambres restent en quick-reply, quatre vols passent en liste", () => {
  const rooms = hotelRoomInteractive({ body: "Quelle catégorie ?", hotels: ROOMS });
  assert.equal(rooms?.kind, "quick-reply");
  const flights = flightChoiceInteractive({
    body: "Quel horaire préférez-vous pour l’aller ?",
    leg: "aller",
    flights: [
      sampleFlight({ id: "1", flightNumber: "AF90", departLocal: "2027-03-28T08:10:00" }),
      sampleFlight({ id: "2", flightNumber: "AF92", departLocal: "2027-03-28T11:20:00" }),
      sampleFlight({ id: "3", flightNumber: "AF94", departLocal: "2027-03-28T15:05:00" }),
      sampleFlight({ id: "4", flightNumber: "AF96", departLocal: "2027-03-28T19:40:00" }),
    ],
  });
  assert.equal(flights?.kind, "list-picker");
  if (flights?.kind !== "list-picker") return;
  assert.equal(flights.button, "Choisir un vol");
  assert.equal(flights.items[0]?.id, "vol:choix:AF90:0810");
  assert.equal(flights.items[0]?.item, "08h10 → 10h00 · AF90");
  assert.match(flights.body, /Le Concierge - Travel BA/);
});

test("la confirmation de tarif propose Je confirme et Autre choix", () => {
  const plan = hotelPriceConfirmInteractive("Le tarif a changé : 320 € au lieu de 305 €.");
  assert.equal(plan?.kind, "quick-reply");
  if (plan?.kind !== "quick-reply") return;
  assert.equal(plan.actions.length, 2);
  assert.deepEqual(
    plan.actions.map((action) => action.title),
    ["Je confirme", "Autre choix"]
  );
  assert.equal(plan.actions[0]?.id, "hotel:price:confirm");
  assert.equal(plan.actions[1]?.id, "hotel:price:other");
  assert.equal(plan.actions.every((action) => action.title.length <= 20), true);
  assert.match(plan.body, /Le Concierge - Travel BA$/);
  assert.equal(plan.body.length <= 1024, true);
});

test("ButtonPayload, ListId et le texte libre restent distincts", () => {
  const pay = resolveConciergeInteractive({
    fields: readWhatsappInteractive({ ButtonPayload: "hotel:pay:agency", ButtonText: "Compte agence", Body: "Compte agence" }),
  });
  assert.equal(pay?.message, "Compte agence");
  const room = resolveConciergeInteractive({
    fields: readWhatsappInteractive({ ListId: "hotel:room:chambre-classique", ListTitle: "Chambre Classique" }),
    hotels: ROOMS,
  });
  assert.match(room?.message || "", /Chambre Classique/);
  const flight = resolveConciergeInteractive({
    fields: readWhatsappInteractive({ ButtonPayload: "vol:aller:2" }),
    flightPick: {
      step: "outbound",
      roundTrip: false,
      origin: "Paris",
      destination: "Montpellier",
      outboundDate: "2027-03-28",
      returnDate: null,
      outbound: [
        sampleFlight({ id: "1", flightNumber: "AF90", departLocal: "2027-03-28T08:10:00" }),
        sampleFlight({ id: "2", flightNumber: "AF92", departLocal: "2027-03-28T11:20:00" }),
      ],
      inbound: [],
      chosenOutbound: null,
      chosenReturn: null,
      passengers: 1,
      cabin: "economy",
      fallback: false,
    },
  });
  assert.match(flight?.message || "", /AF92/);
  assert.equal(resolveConciergeInteractive({ fields: readWhatsappInteractive({ Body: "par carte bancaire" }) }), null);
  assert.equal(
    resolveConciergeInteractive({
      fields: readWhatsappInteractive({ ButtonPayload: "hotel:price:other", ButtonText: "Autre choix" }),
    })?.message,
    "Autre choix"
  );
  assert.match(
    resolveConciergeInteractive({
      fields: readWhatsappInteractive({ ButtonPayload: "hotel:night:2027-03-27", ButtonText: "Nuit du 27" }),
    })?.message || "",
    /nuit du 27 mars 2027/
  );
  assert.equal(conciergeInteractiveEnabled({}), true);
  assert.equal(conciergeInteractiveEnabled({ CONCIERGE_WHATSAPP_INTERACTIVE: "0" }), false);
});

test("l’envoi interactif crée le contenu puis retombe si Twilio refuse", async () => {
  const plan = hotelPayInteractive({
    body: "Souhaitez-vous régler cette réservation ?",
    methods: ["agency", "card"],
  });
  assert.ok(plan);
  process.env.TWILIO_ACCOUNT_SID = "ACtest";
  process.env.TWILIO_AUTH_TOKEN = "token";
  process.env.TWILIO_WHATSAPP_FROM = "whatsapp:+33756841315";
  const calls: string[] = [];
  const sent = await sendConciergeInteractive({
    to: "whatsapp:+33600000000",
    plan: plan!,
    fetchImpl: async (url, init) => {
      calls.push(`${init?.method || "GET"} ${url}`);
      if (String(url).endsWith("/v1/Content") && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}")) as { types?: Record<string, unknown> };
        assert.ok(body.types?.["twilio/text"]);
        assert.ok(body.types?.["twilio/quick-reply"]);
        return Response.json({ sid: "HXpay" });
      }
      if (String(url).includes("/Messages.json")) return Response.json({ sid: "SMpay", status: "queued" });
      return new Response("no", { status: 404 });
    },
  });
  assert.equal(sent.ok, true);
  assert.equal(calls.some((row) => row.startsWith("POST https://content.twilio.com/v1/Content")), true);
});

test("un clic Compte agence reprend le règlement sans perdre le texte libre", async () => {
  const sent: string[] = [];
  const store: WhatsappStore = {
    async findBySid() {
      return false;
    },
    async customersByPhone() {
      return [{ id: "cust-pay", first_name: "Camille", email: "client@example.test" }];
    },
    async loadDossier() {
      return {
        firstName: "Camille",
        hotelAccess: {
          hotel_booking_enabled: true,
          hotel_demo: false,
          hotel_direct_live: true,
          hotel_le_api_booking: true,
        },
        bookings: [],
        items: [],
      };
    },
    async loadBrief() {
      return {
        phone: "+33600000000",
        destination: "Montpellier",
        start: "2027-03-28",
        end: "2027-03-29",
        travellers: 2,
        budget: null,
        wishes: null,
        stage: "ready",
        hotelPick: ROOMS,
        hotelBook: {
          hotelName: "Hôtel Richer de Belleval",
          city: "Montpellier",
          roomLabel: "Chambre Classique",
          checkIn: "2027-03-28",
          checkOut: "2027-03-29",
          total: 305,
          currency: "EUR",
          benefits: [],
          cancellation: "Annulation gratuite",
          askedAt: "2026-12-27T10:00:00.000Z",
          awaitingPay: true,
        },
      };
    },
    async insertMessage() {
      return { id: "m-pay" };
    },
    async insertRequest() {},
  };
  const params = {
    MessageSid: "SM-pay-click",
    From: "whatsapp:+33600000000",
    To: "whatsapp:+33756841315",
    Body: "Compte agence",
    ButtonText: "Compte agence",
    ButtonPayload: "hotel:pay:agency",
  };
  await receiveWhatsappWebhook({
    url: "https://travelba.fr/api/webhooks/twilio/whatsapp",
    signature: twilioRequestSignature("twilio-test-token", "https://travelba.fr/api/webhooks/twilio/whatsapp", params),
    params,
    authToken: "twilio-test-token",
    now: new Date("2026-12-27T10:00:00Z"),
    bubbleDelayMs: 0,
    burstWaitMs: 0,
    autoreply: true,
    env: { CONCIERGE_ENGINE: "live" },
    store,
    send: async (message) => {
      sent.push(message.body);
      return { ok: true, sid: `SMout${sent.length}` };
    },
    engineGenerate: async () => {
      throw new Error("le clic de règlement ne relance pas le moteur");
    },
  });
  assert.equal(sent.length >= 1, true);
  assert.match(sent.join("\n"), /agence|compte|confirm|voyageur|équipe Travel BA/i);
});

const PROD_MORNING = `*Vols directs Paris → Montpellier*
Dimanche 28 mars 2027

*Matin*
• 07h30 → 08h55 · Air France AF7460 (CDG)
• 08h50 → 10h10 · Air France AF7462 (CDG)

Quel horaire préférez-vous pour l’aller ? Je vous propose ensuite le retour du mardi 30 mars 2027.

Le Concierge - Travel BA`;

const PROD_AFTERNOON = `*Vols directs Paris → Montpellier*
Dimanche 28 mars 2027

*Après-midi*
• 13h15 → 14h40 · Air France AF7464 (CDG)
• 13h40 → 15h00 · Transavia TO7064 (ORY)
• 16h05 → 17h30 · Air France AF7466 (CDG)
• 16h30 → 17h50 · Transavia TO7068 (ORY)

Quel horaire préférez-vous pour l’aller ? Je vous propose ensuite le retour du mardi 30 mars 2027.

Le Concierge - Travel BA`;

const PROD_ONE_RETURN = `L’aller du dimanche 28 mars à 13h15 sur Air France AF7464 est retenu.

*Vol direct Montpellier → Paris*
Mardi 30 mars 2027

• 15h05 → 16h35 · Air France AF7465 (MPL)

Cet horaire vous convient-il pour le retour ?

Le Concierge - Travel BA`;

const PROD_RETURN_MORNING = `*Vols directs Montpellier → Paris*
Mardi 30 mars 2027

*Matin*
• 06h00 → 07h35 · Air France AF7471 (MPL)
• 06h55 → 08h25 · Transavia TO7071 (MPL)
• 09h50 → 11h25 · Air France AF7461 (MPL)
• 10h45 → 12h15 · Transavia TO7061 (MPL)

Quel horaire préférez-vous pour le retour ?

Le Concierge - Travel BA`;

const PROD_AF_LIST = `*Vols directs Air France*

*Aller · Paris-CDG → Montpellier*
Dimanche 28 mars 2027

• 07h30 → 08h55 · Air France AF7460
• 08h50 → 10h10 · Air France AF7462
• 13h15 → 14h40 · Air France AF7464
• 16h05 → 17h30 · Air France AF7466

*Retour · Montpellier → Paris*
Mardi 30 mars 2027

• 06h00 → 07h35 · Air France AF7471
• 09h50 → 11h25 · Air France AF7461
• 15h05 → 16h35 · Air France AF7465

Vous aviez retenu l’aller de 13h15. Quel horaire choisissez-vous pour le retour ?

Le Concierge - Travel BA`;

test("les cinq propositions de vols du 27 décembre partent en boutons ou liste", () => {
  assert.equal(parseOfferedFlights(PROD_MORNING).map((row) => row.flightNumber).join(","), "AF7460,AF7462");

  const morning = planChoiceInteractiveFromText(PROD_MORNING);
  assert.equal(morning?.kind, "quick-reply");
  if (morning?.kind === "quick-reply") {
    assert.deepEqual(
      morning.actions.map((action) => action.title),
      ["07h30 AF7460", "08h50 AF7462", "Plus tard"]
    );
    assert.equal(morning.actions.every((action) => action.title.length <= 20), true);
    assert.match(morning.body, /Le Concierge - Travel BA$/);
    assert.deepEqual(interactivePayloadIssues(interactiveContentCreateBody(morning)), []);
  }

  const afternoon = planChoiceInteractiveFromText(PROD_AFTERNOON);
  assert.equal(afternoon?.kind, "list-picker");
  if (afternoon?.kind === "list-picker") {
    assert.equal(afternoon.button, "Choisir un vol");
    assert.equal(afternoon.items[0]?.item, "13h15 → 14h40 · AF7464");
    assert.equal(afternoon.items.some((item) => item.item === "Autre horaire"), true);
    assert.equal(afternoon.items.every((item) => item.item.length <= 24 && item.description.length <= 72), true);
    assert.match(afternoon.items[0]?.description || "", /Air France/);
    assert.deepEqual(interactivePayloadIssues(interactiveContentCreateBody(afternoon)), []);
  }

  const one = planChoiceInteractiveFromText(PROD_ONE_RETURN);
  assert.equal(one?.kind, "quick-reply");
  if (one?.kind === "quick-reply") {
    assert.deepEqual(
      one.actions.map((action) => action.title),
      ["Oui, 15h05 AF7465", "Plus tôt", "Plus tard"]
    );
  }

  const back = planChoiceInteractiveFromText(PROD_RETURN_MORNING);
  assert.equal(back?.kind, "list-picker");
  if (back?.kind === "list-picker") {
    assert.equal(back.button, "Choisir un vol");
    assert.equal(back.items.filter((item) => item.id.startsWith("vol:choix:")).length, 4);
  }

  const mixed = planChoiceInteractiveFromText(PROD_AF_LIST);
  assert.equal(mixed?.kind, "quick-reply");
  if (mixed?.kind === "quick-reply") {
    assert.deepEqual(
      mixed.actions.map((action) => action.title),
      ["06h00 AF7471", "09h50 AF7461", "15h05 AF7465"]
    );
  }
});

test("oui/non, créneaux, paiement et chambres deviennent des boutons", () => {
  const pay = planChoiceInteractiveFromText(
    "Souhaitez-vous régler cette réservation par l’agence sur votre compte ou par carte bancaire (CB) ?\n\nLe Concierge - Travel BA"
  );
  assert.equal(pay?.kind, "quick-reply");
  if (pay?.kind === "quick-reply") {
    assert.deepEqual(
      pay.actions.map((action) => action.title),
      ["Compte agence", "Carte bancaire"]
    );
  }

  const slots = planChoiceInteractiveFromText("Quel créneau préférez-vous : matin, après-midi ou soir ?");
  assert.equal(slots?.kind, "quick-reply");
  if (slots?.kind === "quick-reply") {
    assert.deepEqual(
      slots.actions.map((action) => action.title),
      ["Matin", "Après-midi", "Soir"]
    );
  }

  const confirm = planChoiceInteractiveFromText("Souhaitez-vous que je transmette cette demande à l’agence ?");
  assert.equal(confirm?.kind, "quick-reply");
  if (confirm?.kind === "quick-reply") {
    assert.deepEqual(
      confirm.actions.map((action) => action.title),
      ["Oui, transmettre", "Non merci"]
    );
  }

  const rooms = planChoiceInteractiveFromText(
    "Voici les catégories.\n\n• Chambre Classique\n• Chambre Supérieure\n• Chambre Exécutive\n• Suite Junior\n\nQuelle catégorie souhaitez-vous retenir ?"
  );
  assert.equal(rooms?.kind, "list-picker");
  if (rooms?.kind === "list-picker") assert.equal(rooms.items.length, 4);
});

test("le clic d’un vol ou de Plus tard redevient une phrase claire", () => {
  const flight = resolveConciergeInteractive({
    fields: readWhatsappInteractive({ ButtonPayload: "vol:choix:AF7464:1315", ButtonText: "13h15 AF7464" }),
  });
  assert.equal(flight?.message, "AF7464 13h15");
  const later = resolveConciergeInteractive({
    fields: readWhatsappInteractive({ ButtonPayload: "vol:plus-tard", ButtonText: "Plus tard" }),
  });
  assert.equal(later?.message, "Plus tard");
  assert.equal(resolveConciergeInteractive({ fields: readWhatsappInteractive({ Body: "Ok 13h15" }) }), null);
});

test("le moteur qui récite les vols du matin pose quand même les boutons", async () => {
  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Ok top j’ai besoin d’un vol aller et retour",
    dossier: buildConciergeDossier({ firstName: "Camille", bookings: [] }),
    now: new Date("2026-12-27T23:46:00Z"),
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async ({ tools }) => {
      await tools.recherche_vols({
        origine: "Paris",
        destination: "Montpellier",
        date: "2027-03-28",
        retour: "2027-03-30",
        directs: true,
      });
      return { text: PROD_MORNING.replace(/\n+Le Concierge - Travel BA$/, "") };
    },
    searchFlights: async () => ({
      ok: true,
      source: "inject",
      flights: [
        sampleFlight({
          id: "af7460",
          flightNumber: "AF7460",
          from: "CDG",
          to: "MPL",
          departLocal: "2027-03-28T07:30:00",
          arriveLocal: "2027-03-28T08:55:00",
        }),
        sampleFlight({
          id: "af7462",
          flightNumber: "AF7462",
          from: "CDG",
          to: "MPL",
          departLocal: "2027-03-28T08:50:00",
          arriveLocal: "2027-03-28T10:10:00",
        }),
      ],
    }),
  });
  assert.equal(phase.turn.interactive?.kind, "quick-reply");
  if (phase.turn.interactive?.kind === "quick-reply") {
    assert.equal(phase.turn.interactive.actions[0]?.title, "07h30 AF7460");
    assert.match(phase.turn.interactive.body, /Le Concierge - Travel BA/);
  }
});
