import assert from "node:assert/strict";
import { test } from "node:test";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { planPhase2 } from "./concierge-phase2";
import { extractPlaces, parseNaturalDates } from "./concierge-travel-ask";

const NOW = new Date("2026-12-25T18:00:00Z");
const PHONE = "+33601020304";

const MSGS = [
  "Pour mon voyage à Montpellier il me faut un vol qui arrive le jour même et retour le lendamin",
  "Paris Montpellier je pars en mars",
  "Base toi sur ma réservation",
  "Tu ne trouve pas ma réservation à Montpellier ?",
  "Fait moi un départ dimanche 28 mars et retour mardi",
];

const telAviv = {
  id: "stay-tlv",
  reference: "TB-2026-0100",
  title: "Tel Aviv",
  destination: "Tel Aviv",
  start_date: "2026-12-28",
  end_date: "2027-01-05",
  currency: "EUR",
  total_amount: 4000,
  visible_to_client: true,
  prices_visible: false,
  cover_image_path: null,
  notes_client: null,
  share_code: null,
};

const montpellier = {
  ...telAviv,
  id: "stay-mpl",
  reference: "TB-2027-0200",
  title: "Montpellier",
  destination: "Montpellier",
  start_date: "2027-03-28",
  end_date: "2027-03-30",
};

function dossier(bookings: (typeof telAviv)[]) {
  return buildConciergeDossier({ firstName: "Camille", bookings });
}

async function converse(
  messages: string[],
  stays: (typeof telAviv)[],
  extra: Record<string, unknown> = {}
) {
  const file = dossier(stays);
  let brief = null as Awaited<ReturnType<typeof planPhase2>>["brief"];
  const history: { direction: "inbound" | "outbound"; body: string; at: string }[] = [];
  const turns = [];
  for (const message of messages) {
    const phase = await planPhase2({
      phone: PHONE,
      message,
      dossier: file,
      history,
      brief,
      now: NOW,
      engineEnv: { CONCIERGE_ENGINE: "off" },
      ...extra,
    });
    turns.push(phase);
    history.push({ direction: "inbound", body: message, at: NOW.toISOString() });
    history.push({ direction: "outbound", body: phase.turn.text, at: NOW.toISOString() });
    brief = phase.brief;
  }
  return turns;
}

function clean(text: string) {
  assert.match(text, /Le Concierge - Travel BA/);
  assert.equal((text.match(/Le Concierge/g) || []).length, 1, text);
  assert.equal(/expedia|little emperors|ratehawk|amadeus|commission|prix net|timeout/i.test(text), false, text);
}

test("les dates naturelles françaises donnent le bon jour et la bonne année", () => {
  assert.deepEqual(parseNaturalDates("du 12 au 15 mars", NOW), {
    start: "2027-03-12",
    end: "2027-03-15",
    monthOnly: false,
  });
  assert.deepEqual(parseNaturalDates("du jeudi 7 au dimanche 10 janvier 2027", NOW), {
    start: "2027-01-07",
    end: "2027-01-10",
    monthOnly: false,
  });
  assert.deepEqual(parseNaturalDates("départ 28 mars retour le 30", NOW), {
    start: "2027-03-28",
    end: "2027-03-30",
    monthOnly: false,
  });
  assert.deepEqual(parseNaturalDates("Fait moi un départ dimanche 28 mars et retour mardi", NOW), {
    start: "2027-03-28",
    end: "2027-03-30",
    monthOnly: false,
  });
  const relative = parseNaturalDates("départ demain retour après-demain", NOW);
  assert.equal(relative?.start, "2026-12-26");
  assert.equal(relative?.end, "2026-12-27");
  const month = parseNaturalDates("je pars en mars", NOW);
  assert.equal(month?.monthOnly, true);
  assert.equal(month?.start, "2027-03-01");
});

test("Montpellier et Paris sont lus sans redemander la destination", () => {
  assert.deepEqual(extractPlaces(MSGS[0]), ["Montpellier"]);
  assert.ok(extractPlaces(MSGS[1]).includes("Montpellier"));
  assert.ok(extractPlaces(MSGS[1]).includes("Paris"));
});

test("sans dossier Montpellier, le fil ne boucle plus et les dates passent", async () => {
  const turns = await converse(MSGS, [telAviv], {
    engineGenerate: async ({ tools }: { tools: { ouvrir_demande: (summary: string, kind: string) => unknown } }) => {
      tools.ouvrir_demande("Vol demandé vers Montpellier.", "quote");
      return { text: "Je peux transmettre cette demande de vol. Je confirme ?" };
    },
  });
  const replies = turns.map((phase) => phase.turn.text);
  for (const text of replies) clean(text);
  assert.equal(replies.some((text) => /Pour quelle destination|Quelles dates vous conviendraient/.test(text)), false);
  assert.match(replies[0], /Montpellier/);
  assert.match(replies[0], /pas encore de réservation/);
  assert.equal(/Tel Aviv/.test(replies[0]), false);
  assert.match(replies[2], /pas encore de réservation pour Montpellier|Aucune réservation Montpellier/);
  assert.match(replies[3], /Montpellier/);
  assert.equal(/Paris/.test(replies[3]), false);
  assert.match(replies[4], /Paris/);
  assert.match(replies[4], /Montpellier/);
  assert.match(replies[4], /28 mars 2027/);
  assert.match(replies[4], /30 mars 2027/);
  assert.match(replies[4], /équipe vérifie les meilleures disponibilités|Rien n’est réservé/);
  assert.equal(turns[4].proposal?.kind, "commercial");
  assert.equal(turns[4].proposal?.payload?.paiement, false);
  assert.equal(turns[4].brief?.start, "2027-03-28");
  assert.equal(turns[4].brief?.end, "2027-03-30");
});

test("avec un séjour Montpellier, les dates du dossier sont reprises", async () => {
  const turns = await converse(MSGS, [telAviv, montpellier]);
  const replies = turns.map((phase) => phase.turn.text);
  for (const text of replies) clean(text);
  assert.match(replies[0], /Montpellier/);
  assert.match(replies[0], /28 mars 2027/);
  assert.match(replies[2], /séjour à Montpellier/);
  assert.match(replies[2], /28 mars 2027/);
  assert.match(replies[2], /30 mars 2027/);
  assert.equal(/Quelles dates vous conviendraient/.test(replies[2]), false);
  assert.match(replies[3], /Montpellier/);
  assert.equal(/Paris/.test(replies[3]), false);
  assert.match(replies[4], /28 mars 2027/);
  assert.match(replies[4], /30 mars 2027/);
  assert.equal(/Lequel vous intéresse/.test(replies[4]), false);
});

test("un brouillon Montpellier compte comme réservation du dossier", async () => {
  const turns = await converse(["Tu ne trouve pas ma réservation à Montpellier ?"], [telAviv], {
    heldStays: [
      {
        id: "stay-draft",
        reference: "TB-2027-0201",
        title: "Montpellier",
        destination: "Montpellier",
        startDate: "2027-03-28",
        endDate: "2027-03-30",
        cities: ["Montpellier"],
      },
    ],
  });
  assert.match(turns[0].turn.text, /séjour à Montpellier/);
  assert.match(turns[0].turn.text, /28 mars 2027/);
});

test("hôtel, voiture et train en français naturel ne reposent pas la même question", async () => {
  const hotel = await converse(["Il me faut un hôtel à Nice du 12 au 15 mars"], [telAviv]);
  assert.match(hotel[0].turn.text, /Nice/);
  assert.match(hotel[0].turn.text, /12 mars 2027/);
  assert.match(hotel[0].turn.text, /15 mars 2027/);
  assert.match(hotel[0].turn.text, /disponibilité|Travel BA|agence/i);
  assert.equal(/Quelles dates vous conviendraient/.test(hotel[0].turn.text), false);

  const car = await converse(["Je voudrais une voiture à Lyon départ 28 mars retour le 30"], [telAviv]);
  assert.match(car[0].turn.text, /Lyon|voiture|agence|réservé/i);

  const train = await converse(["Il me faut un train Paris Montpellier dimanche 28 mars retour mardi"], [telAviv]);
  assert.match(train[0].turn.text, /Montpellier/);
  assert.match(train[0].turn.text, /28 mars 2027/);
  assert.match(train[0].turn.text, /30 mars 2027/);
});

test("une question sur le prochain vol déjà réservé reste au dossier", async () => {
  const phase = await planPhase2({
    phone: PHONE,
    message: "Quel est mon prochain vol ?",
    dossier: dossier([telAviv]),
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
  });
  assert.equal(/Pour quelle destination|Quelles dates vous conviendraient/.test(phase.turn.text), false);
});
