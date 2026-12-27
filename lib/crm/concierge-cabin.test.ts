import assert from "node:assert/strict";
import { test } from "node:test";
import { planPhase2 } from "./concierge-phase2";
import { filterEngineReply, runConciergeEngine } from "./concierge-engine";
import { fixtureWebProvider } from "./concierge-engine-web";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { isInformationalAsk } from "./concierge-actions";

const NOW = new Date("2026-12-27T00:16:15.000Z");
const PHONE = "+33600000000";

const MSG1 = "Tu peux m’envoyer le plan de cabine du vol Mexico amesterslz ?";
const MSG2 = "Le plan de cabine de l’avion du vol Mexico Amsterdam";

const mexico = {
  id: "stay-0075",
  reference: "TB-2026-0075",
  title: "Mayakoba · Isla Holbox · Acapulco",
  destination: "Nice",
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

const montpellier = {
  ...mexico,
  id: "stay-0110",
  reference: "TB-2026-0110",
  title: "Montpellier",
  destination: "Montpellier",
  start_date: "2027-03-29",
  end_date: "2027-03-30",
};

function items() {
  return [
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
        passengers: ["Benjamin Boukris", "Victoria Boukris", "Eliott Boukris", "Eden Boukris"],
        seats: "9A 9K 9G 9D",
      },
    },
    {
      id: "hotel-mpl",
      booking_id: "stay-0110",
      kind: "hotel" as const,
      title: "Hôtel Richer de Belleval",
      start_at: "2027-03-29T00:00:00",
      end_at: "2027-03-30T00:00:00",
      amount: null,
      visible_to_client: true,
      confirmation_ref: "30175SH004043",
      details: { hotel_name: "Hôtel Richer de Belleval", city: "Montpellier" },
    },
  ];
}

function dossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [montpellier, mexico],
    items: items(),
  });
}

const staleBrief = {
  phone: PHONE,
  destination: "Montpellier",
  origin: "Paris",
  start: "2027-03-29",
  end: "2027-03-30",
  travellers: 1,
  budget: null,
  wishes: null,
  stage: "ready" as const,
  updatedAt: "2026-12-26T02:43:02.000Z",
};

const history = [
  {
    direction: "inbound" as const,
    body: "Pour mon voyage à Montpellier il me faut un vol qui arrive le jour même et retour le lendamin",
    at: "2026-12-26T02:39:19.000Z",
  },
  {
    direction: "outbound" as const,
    body: "Paris → Montpellier, du lundi 29 mars 2027 au mardi 30 mars 2027.",
    at: "2026-12-26T02:43:02.000Z",
  },
];

function cabinGenerate(seen: { prompt: string; tools: string[]; web: boolean }) {
  return async ({
    prompt,
    tools,
  }: {
    prompt: string;
    tools: {
      lire_vols: () => { dit: string };
      recherche_web: (query: string) => Promise<{ dit: string; urls: string[] }>;
      ouvrir_demande: (resume: string, kind: string) => { accepted: boolean };
    };
  }) => {
    seen.prompt = prompt;
    const vols = tools.lire_vols();
    seen.tools.push("lire_vols");
    const web = await tools.recherche_web("plan de cabine KLM Boeing 787-9 KL686 Mexico Amsterdam sièges 9A 9D 9G 9K");
    seen.web = web.urls.length > 0 || /cabine|787/i.test(web.dit);
    seen.tools.push("recherche_web");
    const opened = tools.ouvrir_demande("Plan de cabine demandé.", "quote");
    assert.equal(opened.accepted, false);
    return {
      text: `Votre vol KL686 Mexico → Amsterdam part à 21h50. Les sièges 9A, 9D, 9G et 9K sont en cabine avant, sur le Boeing 787-9. ${
        web.urls[0] || "https://www.klm.com"
      } ${vols.dit.includes("KL686") ? "Le plan correspond à ce vol." : ""}`.trim(),
    };
  };
}

async function ask(message: string) {
  const seen = { prompt: "", tools: [] as string[], web: false };
  const phase = await planPhase2({
    phone: PHONE,
    message,
    dossier: dossier(),
    history,
    brief: staleBrief,
    now: NOW,
    engineGenerate: cabinGenerate(seen),
    web: fixtureWebProvider(),
  });
  return { phase, seen };
}

test("les deux messages de plan de cabine sont des questions d’information", () => {
  assert.equal(isInformationalAsk(MSG1), true);
  assert.equal(isInformationalAsk(MSG2), true);
});

test("le plan de cabine Mexico amesterslz arrive au LLM, sans demande commerciale", async () => {
  const { phase, seen } = await ask(MSG1);
  assert.match(seen.prompt, /Mexico amesterslz/);
  assert.match(seen.prompt, /TB-2026-0075|Mayakoba|Acapulco|Mexico/);
  assert.equal(seen.tools.includes("lire_vols"), true);
  assert.equal(seen.web, true);
  assert.equal(phase.proposal, null);
  assert.equal(phase.turn.handoff, null);
  assert.equal(phase.turn.tools?.includes("demande_voyage"), false);
  assert.equal(phase.turn.bookingId, "stay-0075");
  assert.doesNotMatch(phase.turn.text, /Je transmets cette demande à l’agence/);
  assert.doesNotMatch(phase.turn.text, /Rien n’est réservé/);
  assert.doesNotMatch(phase.turn.text, /Montpellier/);
  assert.match(phase.turn.text, /KL686|cabine|sièges/);
  assert.match(phase.turn.text, /Le Concierge - Travel BA/);
});

test("le plan de cabine Mexico Amsterdam arrive au LLM, sans demande commerciale", async () => {
  const { phase, seen } = await ask(MSG2);
  assert.match(seen.prompt, /Mexico Amsterdam/);
  assert.equal(seen.tools.includes("recherche_web"), true);
  assert.equal(phase.proposal, null);
  assert.notEqual(phase.turn.handoff, "quote");
  assert.equal(phase.turn.tools?.includes("demande_voyage"), false);
  assert.equal(phase.turn.bookingId, "stay-0075");
  assert.doesNotMatch(phase.turn.text, /Je transmets cette demande à l’agence/);
  assert.doesNotMatch(phase.turn.text, /Rien n’est réservé/);
  assert.doesNotMatch(phase.turn.text, /Je m’appuie sur votre réservation/);
  assert.match(phase.turn.text, /KL686/);
});

test("une question libre de distance, météo ou salon arrive aussi au LLM", async () => {
  for (const message of [
    "Ah bon c’est quoi la distance entre les deux aéroport ?",
    "Quel temps fera-t-il à Amsterdam lundi ?",
    "Y a-t-il un salon avant le vol ?",
  ]) {
    let reached = false;
    const phase = await planPhase2({
      phone: PHONE,
      message,
      dossier: dossier(),
      now: NOW,
      engineGenerate: async ({ tools }) => {
        reached = true;
        await tools.recherche_web(message);
        return { text: "Environ 45 km entre les deux aéroports, selon la circulation. Je reste avec vous." };
      },
      web: fixtureWebProvider(),
    });
    assert.equal(reached, true, message);
    assert.equal(phase.proposal?.kind === "commercial", false, message);
    assert.doesNotMatch(phase.turn.text, /Je transmets cette demande à l’agence/, message);
  }
});

test("un lien public et un conseil de cabine ne sont pas écrasés après le LLM", () => {
  const kept = filterEngineReply({
    text: "Le Boeing 787-9 de KLM a une cabine avant. Vos sièges 9A et 9K sont côté hublot. https://www.klm.com/travel/fr_fr/plan.htm",
    dossier: dossier(),
    history: [],
    corpus: "KL686 Mexico Amsterdam 9A 9K",
  });
  assert.equal(kept.blocked, false);
  assert.match(kept.text, /787-9/);
  assert.match(kept.text, /klm\.com/);
});

test("en live, vols et hôtels passent par les outils du LLM, sans barrage commercial", async () => {
  const seen: string[] = [];
  const flights = await planPhase2({
    phone: PHONE,
    message: "Quels sont les vols Paris–Miami demain ?",
    dossier: dossier(),
    now: NOW,
    searchFlights: async () => ({
      ok: true,
      source: "inject",
      flights: [
        {
          id: "AF90",
          airline: "Air France",
          airlineIata: "AF",
          flightNumber: "AF90",
          from: "CDG",
          to: "MIA",
          departLocal: "2026-12-28T10:20",
          arriveLocal: "2026-12-28T14:35",
          departDate: "2026-12-28",
          arriveDate: "2026-12-28",
          stops: 0,
          stopAirports: [],
          cabin: "economy",
          fare: null,
          currency: "EUR",
          offerRef: "AF90",
        },
      ],
    }),
    engineGenerate: async ({ tools }) => {
      seen.push("llm");
      const found = await tools.recherche_vols({
        origine: "Paris",
        destination: "Miami",
        date: "2026-12-28",
      });
      return { text: found.dit };
    },
    web: fixtureWebProvider(),
  });
  assert.deepEqual(seen, ["llm"]);
  assert.equal(flights.turn.tools?.includes("recherche_vols"), true);
  assert.equal(flights.turn.tools?.includes("demande_voyage"), false);
  assert.match(flights.turn.text, /AF90/);
  assert.doesNotMatch(flights.turn.text, /Je transmets cette demande à l’agence/);

  const hotels = await planPhase2({
    phone: PHONE,
    message: "Quel tarif pour le Bristol à Paris du 12 au 15 janvier, 2 adultes ?",
    dossier: dossier(),
    now: NOW,
    searchHotels: async () => ({
      ok: true,
      source: "inject",
      hotels: [
        {
          id: "bristol",
          hotelName: "Le Bristol",
          city: "Paris",
          roomLabel: "Deluxe",
          currency: "EUR",
          total: 3720,
          perNight: 1240,
          nights: 3,
          benefits: ["Petit-déjeuner quotidien pour deux personnes", "Crédit hôtel de 100 €"],
          cancellation: "Gratuite jusqu’au 10 janvier 2027",
          freeCancellation: true,
        },
      ],
    }),
    engineGenerate: async ({ tools }) => {
      const found = await tools.recherche_hotels({
        hotel: "Bristol",
        ville: "Paris",
        arrivee: "2027-01-12",
        depart: "2027-01-15",
        adultes: 2,
      });
      return { text: found.dit };
    },
    web: fixtureWebProvider(),
  });
  assert.equal(hotels.turn.tools?.includes("recherche_hotels"), true);
  assert.match(hotels.turn.text, /Le Bristol/);
  assert.match(hotels.turn.text, /\*Le Bristol\* — Paris/);
  assert.match(hotels.turn.text, /_Inclus avec Travel BA :_/);
  assert.equal(/little emperors|expedia|ratehawk|marge|commission/i.test(hotels.turn.text), false);
});

test("le moteur live refuse d’ouvrir une demande pour un plan de cabine", async () => {
  const engine = await runConciergeEngine({
    message: MSG2,
    dossier: dossier(),
    now: NOW,
    generate: async ({ tools }) => {
      const opened = tools.ouvrir_demande("Le client demande un plan de cabine.", "quote");
      assert.equal(opened.accepted, false);
      const vols = tools.lire_vols();
      return { text: `Plan de cabine du KL686. ${vols.dit.includes("KL686") ? "Sièges 9A, 9D, 9G et 9K." : ""}` };
    },
    web: fixtureWebProvider(),
  });
  assert.equal(engine.blocked, false);
  assert.equal(engine.handoff, null);
  assert.match(engine.reply, /KL686|cabine/);
});
