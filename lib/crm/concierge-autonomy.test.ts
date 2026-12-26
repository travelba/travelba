import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dossierFactAnswer,
  isCourtesyThanks,
  pickObviousStay,
} from "./concierge-autonomy";
import { buildConciergeDossier, conciergeBrief, planConciergeTurn } from "./whatsapp-concierge";
import { planConciergeConversation } from "./whatsapp-conversation";
import { replyPauseUntil, threadHoldKind } from "./whatsapp-takeover";
import { burstReply } from "./whatsapp-inbound";

const NOW = new Date("2026-12-25T10:50:00.000Z");

function mountainStay() {
  return {
    id: "stay-alp",
    reference: "TB-2026-0272",
    title: "Crans-Montana",
    destination: "Crans-Montana",
    start_date: "2026-12-20",
    end_date: "2026-12-27",
    currency: "EUR",
    total_amount: 0,
    visible_to_client: true,
    prices_visible: false,
    cover_image_path: null,
    notes_client: null,
    share_code: null,
  };
}

function laterStay(id: string, reference: string, title: string, start: string, end: string) {
  return {
    ...mountainStay(),
    id,
    reference,
    title,
    destination: title,
    start_date: start,
    end_date: end,
  };
}

function dossier() {
  return buildConciergeDossier({
    firstName: "Camille",
    bookings: [
      mountainStay(),
      laterStay("stay-nyc", "TB-2026-0317", "New York", "2027-03-03", "2027-03-08"),
      laterStay("stay-mil", "TB-2026-0146", "Milan", "2026-11-02", "2026-11-06"),
    ],
    items: [
      {
        id: "hotel-1",
        booking_id: "stay-alp",
        kind: "hotel",
        title: "Hôtel Royal",
        start_at: "2026-12-20T00:00:00",
        end_at: "2026-12-27T00:00:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "92678298",
        details: {
          hotel_name: "Hôtel Royal",
          city: "Crans-Montana",
          room: "Chambre Deluxe double",
          board: "Petit-déjeuner inclus",
        },
      },
      {
        id: "ski-1",
        booking_id: "stay-alp",
        kind: "activity",
        title: "Location de ski",
        supplier: "Intersport René Rey",
        start_at: "2026-12-21T00:00:00",
        end_at: "2026-12-26T00:00:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "ICH000349064",
        details: {},
      },
      {
        id: "fly-1",
        booking_id: "stay-ibz",
        kind: "flight",
        title: "Paris → Ibiza",
        start_at: "2026-12-25T17:35:00",
        end_at: "2026-12-25T19:20:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "GPQHPX",
        details: {
          flight_number: "VY3563",
          from: "ORY",
          to: "IBZ",
          city_from: "Paris",
          city_to: "Ibiza",
          terminal: "1",
          gate: "A22",
          baggage: "3 valises en soute de 20 kg, 1 bagage cabine de 10 kg, 1 sac sous le siège par voyageur",
          passengers: [
            { first_name: "Camille", last_name: "Martin", seat: "10A" },
            { first_name: "Alex", last_name: "Martin", seat: "10B" },
          ],
        },
      },
    ],
  });
}

function flightDossier() {
  return buildConciergeDossier({
    firstName: "Camille",
    bookings: [
      laterStay("stay-ibz", "TB-2026-0401", "Ibiza", "2026-12-25", "2027-01-03"),
      laterStay("stay-nyc", "TB-2026-0317", "New York", "2027-03-03", "2027-03-08"),
    ],
    items: [
      {
        id: "fly-1",
        booking_id: "stay-ibz",
        kind: "flight",
        title: "Paris → Ibiza",
        start_at: "2026-12-25T17:35:00",
        end_at: "2026-12-25T19:20:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "GPQHPX",
        details: {
          flight_number: "VY3563",
          airline: "Vueling",
          from: "ORY",
          to: "IBZ",
          city_from: "Paris",
          city_to: "Ibiza",
          terminal: "1",
          gate: "A22",
          baggage: "3 valises en soute de 20 kg · 1 bagage cabine 10 kg · 1 sac sous le siège",
        },
      },
    ],
  });
}

test("le séjour en cours gagne, sans demander lequel", () => {
  const file = dossier();
  const stay = pickObviousStay(
    "J avais réservé quoi comme catégorie de chambre initialement ?",
    file.stays,
    NOW
  );
  assert.equal(stay?.reference, "TB-2026-0272");
  const turn = planConciergeTurn(
    "J avais réservé quoi comme catégorie de chambre initialement ? Seconde question la loc des ski se termine aujourd’hui ou demain?",
    file,
    NOW
  );
  assert.equal(turn.text.includes("Lequel vous intéresse"), false);
  assert.match(turn.text, /Deluxe double/);
  assert.match(turn.text, /demain|26/);
  assert.equal(/expedia|little emperors|commission|prix net/i.test(turn.text), false);
});

test("deux séjours futurs sans indice demandent encore lequel", () => {
  const file = buildConciergeDossier({
    firstName: "Camille",
    bookings: [
      laterStay("a", "TB-2026-0501", "Kyoto", "2027-04-01", "2027-04-08"),
      laterStay("b", "TB-2026-0502", "Lisbonne", "2027-05-01", "2027-05-08"),
    ],
  });
  const turn = planConciergeTurn("Parlez-moi de mon séjour", file, NOW);
  assert.match(turn.text, /Lequel vous intéresse/);
});

test("bagages, terminal et porte viennent du dossier", () => {
  const file = flightDossier();
  const bags = planConciergeTurn("Tu sais à quel point j'ai le droit pour mes valises, 20 ou 23 kg?", file, NOW);
  assert.match(bags.text, /20 kg/);
  assert.equal(/je regarde et je vous fais un retour/i.test(bags.text), false);
  assert.equal(bags.handoff, null);

  const terminal = planConciergeTurn("Je vais bien a orly Au terminal 1. On est d'accord ?", file, NOW);
  assert.match(terminal.text, /terminal est 1/i);
  assert.match(terminal.text, /Orly|écrans/i);
  assert.equal(terminal.handoff, null);
});

test("réponse partielle : le fait du dossier part, l’écart sur place va à l’agence", () => {
  const file = dossier();
  const turn = planConciergeTurn(
    "Ils m’ont proposé deux grandes chambres non communicante. La loc des ski se termine aujourd’hui ou demain?",
    file,
    NOW
  );
  assert.match(turn.text, /demain|26/);
  assert.match(turn.text, /agence/);
  assert.equal(turn.handoff, "question");
});

test("le brief porte chambre, bagages, porte et fin de location", () => {
  const brief = conciergeBrief(dossier(), NOW);
  assert.match(brief, /Deluxe double/);
  assert.match(brief, /Location de ski/);
  assert.match(brief, /2026-12-26/);
  const flight = conciergeBrief(flightDossier(), NOW);
  assert.match(flight, /20 kg/);
  assert.match(flight, /Terminal 1/);
  assert.match(flight, /A22/);
});

test("remerciement avec faute, rafale, et questions pratiques", async () => {
  assert.equal(isCourtesyThanks("Très bien merciw"), true);
  assert.equal(isCourtesyThanks("Merci"), true);
  const first = burstReply("SM1", [
    { direction: "inbound", body: "Très bien merciw", twilio_sid: "SM1", created_at: "2026-12-25T11:11:15Z" },
    { direction: "inbound", body: "Merci", twilio_sid: "SM2", created_at: "2026-12-25T11:11:19Z" },
  ]);
  assert.equal(first.send, false);

  const share = planConciergeTurn(
    "Est-ce que vous pouvez ajouter à notre chat ma femme ou alors lui créer un accès ?",
    flightDossier(),
    NOW
  );
  assert.match(share.text, /Partager/);
  assert.equal(share.handoff, "question");

  const car = planConciergeTurn(
    "Est-ce que vous pouvez vous occuper de la location de voiture au terminal à Ibiza ?",
    flightDossier(),
    NOW
  );
  assert.match(car.text, /boîte automatique|terminal/i);
  assert.match(car.text, /sièges enfants|catégorie/i);
  assert.equal(car.handoff, "question");

  const boarding = planConciergeTurn(
    "Est-ce qu'on monte et on descend par l'avant et l'arrière de l'appareil ?",
    flightDossier(),
    NOW
  );
  assert.match(boarding.text, /passerelle|jour du vol/i);
  assert.match(boarding.text, /ne peut pas le garantir|cannot be guaranteed/i);

  const held = await planConciergeConversation({
    message: "Merci",
    dossier: flightDossier(),
    now: NOW,
    generate: async () => ({
      text: "Je vous fais un retour dès que l’agence me confirme ces deux points.",
      bookingReference: null,
      handoff: null,
    }),
  });
  assert.equal(/agence me confirme/i.test(held.text), false);
});

test("une réponse ponctuelle n’est pas une prise de main de 12 h", () => {
  const start = new Date("2026-12-25T13:40:00.000Z");
  const replyUntil = replyPauseUntil(start).toISOString();
  assert.equal(threadHoldKind(start.toISOString(), replyUntil, new Date("2026-12-25T13:50:00.000Z")), "reply");
  assert.equal(threadHoldKind(start.toISOString(), replyUntil, new Date("2026-12-25T14:14:00.000Z")), "open");
  const holdUntil = new Date(start.getTime() + 12 * 60 * 60 * 1000).toISOString();
  assert.equal(threadHoldKind(start.toISOString(), holdUntil, new Date("2026-12-25T14:14:00.000Z")), "hold");
});

test("dossierFactAnswer ne cite aucun grossiste", () => {
  const answer = dossierFactAnswer(
    "catégorie de chambre et loc des ski demain ?",
    dossier().stays,
    "fr",
    NOW
  );
  assert.ok(answer);
  assert.equal(/expedia|ratehawk|amadeus|little emperors/i.test(answer?.body || ""), false);
});
