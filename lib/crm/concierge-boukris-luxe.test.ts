import assert from "node:assert/strict";
import { test } from "node:test";
import { twilioRequestSignature } from "./twilio-signature";
import { receiveWhatsappWebhook, type WhatsappStore } from "./whatsapp-inbound";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { planPhase2 } from "./concierge-phase2";
import { runConciergeEngine } from "./concierge-engine";
import { classifyAgentAction } from "./concierge-act";
import { answerStayQuestion, connectionFacts } from "./concierge-trip-facts";
import { CONCIERGE_CHAT_SIGNATURE } from "./whatsapp";

const NOW = new Date("2026-12-25T22:30:00.000Z");

const booking = {
  id: "stay-0075",
  reference: "TB-2026-0075",
  title: "Mayakoba · Isla Holbox · Acapulco",
  destination: "Acapulco",
  start_date: "2026-12-15",
  end_date: "2026-12-28",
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
      id: "in-vb",
      booking_id: "stay-0075",
      kind: "flight" as const,
      title: "Cancún → Acapulco",
      start_at: "2026-12-22T15:20:00",
      end_at: "2026-12-22T16:55:00",
      amount: null,
      visible_to_client: true,
      confirmation_ref: "BFE59D",
      details: {
        flight_number: "VB6398",
        from: "CUN",
        to: "ACA",
        city_from: "Cancún",
        city_to: "Acapulco",
        baggage: "1 bagage à main",
      },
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
      details: {
        flight_number: "VB7067",
        from: "ACA",
        to: "NLU",
        city_from: "Acapulco",
        city_to: "Mexico",
        baggage: "4 valises en soute",
        baggage_allowance: { pieces: [{ type: "soute", quantite: 4, poids_kg: null, dimensions: null }] },
      },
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
      details: {
        flight_number: "KL686",
        from: "MEX",
        to: "AMS",
        city_from: "Mexico",
        city_to: "Amsterdam",
        terminal: "1",
      },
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
      details: {
        flight_number: "KL1409",
        from: "AMS",
        to: "CDG",
        city_from: "Amsterdam",
        city_to: "Paris",
        terminal: "1",
      },
    },
  ];
}

const documents = [
  {
    id: "bp-old",
    booking_id: "stay-0075",
    kind: "carte d'embarquement",
    file_name: "BFE59D_VB6398_CUN_ACA.pdf",
    visible_to_client: true,
  },
];

function dossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [booking],
    items: items(),
    bookingDocuments: documents,
  });
}

function assertLux(text: string) {
  assert.match(text, /Le Concierge - Travel BA/);
  assert.equal((text.match(/Le Concierge/g) || []).length, 1, text);
  assert.equal(/expedia|little emperors|ratehawk|commission|prix net/i.test(text), false, text);
  assert.equal(/suivi en direct|n’a pas répondu|timeout|API/i.test(text), false, text);
  assert.equal(/souhaitez-vous que j’en parle à l’agence/i.test(text), false, text);
  assert.equal(/votre séjour à mayakoba/i.test(text), false, text);
}

async function reply(message: string, history: { direction: "inbound" | "outbound"; body: string; at: string }[] = []) {
  const phase = await planPhase2({
    phone: "+33600000000",
    message,
    dossier: dossier(),
    history,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
  });
  return phase.turn;
}

test("TB-2026-0075 : les six questions du 25 décembre restent au niveau concierge", async () => {
  const file = dossier();
  const history: { direction: "inbound" | "outbound"; body: string; at: string }[] = [];
  const say = async (message: string) => {
    const turn = await reply(message, history);
    history.push({ direction: "inbound", body: message, at: NOW.toISOString() });
    history.push({ direction: "outbound", body: turn.text, at: NOW.toISOString() });
    return turn;
  };

  const next = await say("C’est quand mon prochain. Vol");
  assert.match(next.text, /VB7067/);
  assert.match(next.text, /KL686/);
  assert.match(next.text, /KL1409/);
  assertLux(next.text);

  const bags = await say("Ok j’ai bagage en soute de combien de kg ? Sur le vol Acapulco Mexico");
  assert.match(bags.text, /4 valises en soute/);
  assertLux(bags.text);

  const leave = await say("Je dois partir à quel h de l’hôtel");
  assert.match(leave.text, /Banyan Tree Cabo Marques/);
  assert.match(leave.text, /Aucun transfert/);
  assert.match(leave.text, /VB7067/);
  assert.match(leave.text, /11h08/);
  assert.match(leave.text, /08h30|8h30/);
  assert.match(leave.text, /09h00|9h00/);
  assert.match(leave.text, /transfert privé/);
  assertLux(leave.text);

  const checkin = await say("C’est toi qui t occupe de l’enregistrement ? Je vais recevoir mes billets ?");
  assert.match(checkin.text, /VB7067/);
  assert.match(checkin.text, /Travel BA/);
  assert.match(checkin.text, /WhatsApp/);
  assert.match(checkin.text, /cartes/);
  assert.match(checkin.text, /espace client/);
  assert.match(checkin.text, /heure locale/);
  assert.match(checkin.text, /26 décembre/);
  assert.match(checkin.text, /11h08/);
  assert.doesNotMatch(checkin.text, /heure de Paris/);
  assert.doesNotMatch(checkin.text, /déjà déposées/);
  assert.doesNotMatch(checkin.text, /VB6398/);
  assert.doesNotMatch(checkin.text, /Je confirme/);
  assertLux(checkin.text);

  const terminal = await say("Cnest quel terminal ?");
  assert.equal(classifyAgentAction("Cnest quel terminal ?"), null);
  assert.match(terminal.text, /VB7067/);
  assert.match(terminal.text, /Acapulco/);
  assert.doesNotMatch(terminal.text, /terminal est 1/i);
  assertLux(terminal.text);

  const layover = await say("Ombien de temps l’escal’a Amsterdam");
  assert.match(layover.text, /1h25/);
  assert.match(layover.text, /15h10/);
  assert.match(layover.text, /16h35/);
  assert.match(layover.text, /Amsterdam|Schiphol/);
  assertLux(layover.text);

  const mexico = connectionFacts(file.stays[0], NOW).find((row) => row.airportChange);
  assert.ok(mexico);
  assert.equal(mexico?.duration, "9h35");
  assert.match(mexico?.sentence || "", /NLU/);
  assert.match(mexico?.sentence || "", /MEX/);
  const askedMexico = answerStayQuestion("Combien de temps l’escale à Mexico ?", file, NOW) || "";
  assert.match(askedMexico, /9h35/);
  assert.match(askedMexico, /changer d’aéroport/);
});

test("TB-2026-0075 : le moteur expose l’escale, l’heure locale et la carte du bon vol", async () => {
  const result = await runConciergeEngine({
    message: "Ombien de temps l’escal’a Amsterdam",
    dossier: dossier(),
    history: [],
    now: NOW,
    generate: async ({ tools }) => {
      const vols = tools.lire_vols();
      const checkin = tools.statut_checkin();
      const escale = vols.dit.split("Escale à Amsterdam : ")[1] || "";
      return { text: `Escale à Amsterdam : ${escale.split(" Escale")[0]} ${checkin.reponse}` };
    },
  });
  assert.match(result.corpus, /1h25/);
  assert.match(result.corpus, /NLU/);
  assert.match(result.corpus, /MEX/);
  assert.match(result.reply, /1h25/);
  assert.match(result.reply, /Travel BA/);
  assert.doesNotMatch(result.reply, /heure de Paris/);
  assert.equal(result.blocked, false);
});

test("TB-2026-0075 : le webhook répond à l’escale mal orthographiée, signé", async () => {
  const sent: string[] = [];
  const store: WhatsappStore = {
    async findBySid() {
      return false;
    },
    async customersByPhone() {
      return [{ id: "cust-0075", first_name: "Benjamin", email: "client@example.test" }];
    },
    async loadDossier() {
      return { firstName: "Benjamin", bookings: [booking], items: items(), bookingDocuments: documents };
    },
    async insertMessage() {
      return { id: `m${sent.length + 1}` };
    },
    async insertRequest() {},
    async conversationHistory() {
      return [];
    },
  };
  const params = {
    MessageSid: "SM-0075-escale",
    From: "whatsapp:+33600000000",
    To: "whatsapp:+33756841315",
    Body: "Ombien de temps l’escal’a Amsterdam",
  };
  await receiveWhatsappWebhook({
    url: "https://travelba.fr/api/webhooks/twilio/whatsapp",
    signature: twilioRequestSignature("twilio-test-token", "https://travelba.fr/api/webhooks/twilio/whatsapp", params),
    params,
    authToken: "twilio-test-token",
    now: NOW,
    bubbleDelayMs: 0,
    autoreply: true,
    env: { CONCIERGE_ENGINE: "off" },
    store,
    send: async (message) => {
      sent.push(message.body);
      return { ok: true, sid: "SMout" };
    },
  });
  assert.equal(sent.length, 1);
  assert.match(sent[0], /1h25/);
  assert.match(sent[0], new RegExp(`${CONCIERGE_CHAT_SIGNATURE}$`));
});
