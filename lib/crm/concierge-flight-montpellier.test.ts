import assert from "node:assert/strict";
import { test } from "node:test";
import { asksFlightReoffer, inferFlightAsk } from "./concierge-flight-context";
import { runConciergeEngine } from "./concierge-engine";
import { planPhase2 } from "./concierge-phase2";
import { laterDepartMin } from "./concierge-flight-pick";
import type { FlightOption } from "./concierge-flight-search";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { fixtureWebProvider } from "./concierge-engine-web";

const NOW = new Date("2026-12-27T23:46:34Z");

function flight(
  partial: Pick<FlightOption, "flightNumber" | "from" | "to" | "departLocal" | "arriveLocal"> & Partial<FlightOption>
): FlightOption {
  const row: FlightOption = {
    id: "",
    airline: partial.airline || (partial.flightNumber.startsWith("TO") ? "Transavia" : "Air France"),
    airlineIata: partial.airlineIata || partial.flightNumber.slice(0, 2),
    flightNumber: partial.flightNumber,
    from: partial.from,
    to: partial.to,
    departLocal: partial.departLocal,
    arriveLocal: partial.arriveLocal,
    departDate: partial.departLocal.slice(0, 10),
    arriveDate: partial.arriveLocal.slice(0, 10),
    stops: 0,
    stopAirports: [],
    cabin: "economy",
    fare: partial.fare ?? null,
    currency: "EUR",
    offerRef: partial.flightNumber,
  };
  row.id = `${row.flightNumber}|${row.from}|${row.to}|${row.departLocal}`;
  return row;
}

function outboundDay(date: string) {
  return [
    flight({ flightNumber: "AF7460", from: "CDG", to: "MPL", departLocal: `${date}T07:30`, arriveLocal: `${date}T08:55` }),
    flight({ flightNumber: "AF7462", from: "CDG", to: "MPL", departLocal: `${date}T08:50`, arriveLocal: `${date}T10:10` }),
    flight({ flightNumber: "AF7464", from: "CDG", to: "MPL", departLocal: `${date}T13:15`, arriveLocal: `${date}T14:40` }),
    flight({ flightNumber: "TO7064", from: "ORY", to: "MPL", departLocal: `${date}T13:40`, arriveLocal: `${date}T15:00` }),
    flight({ flightNumber: "AF7466", from: "CDG", to: "MPL", departLocal: `${date}T16:05`, arriveLocal: `${date}T17:30` }),
    flight({ flightNumber: "TO7068", from: "ORY", to: "MPL", departLocal: `${date}T16:30`, arriveLocal: `${date}T17:50` }),
    flight({ flightNumber: "AF7468", from: "CDG", to: "MPL", departLocal: `${date}T20:15`, arriveLocal: `${date}T21:40` }),
  ];
}

function returnDay(date: string) {
  return [
    flight({ flightNumber: "AF7471", from: "MPL", to: "CDG", departLocal: `${date}T06:00`, arriveLocal: `${date}T07:35` }),
    flight({ flightNumber: "TO7071", from: "MPL", to: "ORY", departLocal: `${date}T06:55`, arriveLocal: `${date}T08:25` }),
    flight({ flightNumber: "AF7461", from: "MPL", to: "CDG", departLocal: `${date}T09:50`, arriveLocal: `${date}T11:25` }),
    flight({ flightNumber: "TO7061", from: "MPL", to: "ORY", departLocal: `${date}T10:45`, arriveLocal: `${date}T12:15` }),
    flight({ flightNumber: "AF7465", from: "MPL", to: "CDG", departLocal: `${date}T15:05`, arriveLocal: `${date}T16:35` }),
    flight({ flightNumber: "AF7467", from: "MPL", to: "CDG", departLocal: `${date}T19:10`, arriveLocal: `${date}T20:40` }),
  ];
}

function montpellierTrip() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    homeCity: "Paris",
    bookings: [
      {
        id: "stay-0391",
        reference: "TB-2026-0391",
        title: "Montpellier",
        destination: "Montpellier",
        start_date: "2027-03-27",
        end_date: "2027-03-28",
        currency: "EUR",
        total_amount: 380,
        visible_to_client: true,
        prices_visible: false,
        cover_image_path: null,
        notes_client: null,
        share_code: null,
      },
      {
        id: "stay-0390",
        reference: "TB-2026-0390",
        title: "Hôtel Richer de Belleval",
        destination: "Montpellier",
        start_date: "2027-03-28",
        end_date: "2027-03-29",
        currency: "EUR",
        total_amount: 305,
        visible_to_client: true,
        prices_visible: false,
        cover_image_path: null,
        notes_client: null,
        share_code: null,
      },
      {
        id: "stay-0110",
        reference: "TB-2026-0110",
        title: "Montpellier",
        destination: "Montpellier",
        start_date: "2027-03-29",
        end_date: "2027-03-30",
        currency: "EUR",
        total_amount: 305,
        visible_to_client: true,
        prices_visible: false,
        cover_image_path: null,
        notes_client: null,
        share_code: null,
      },
    ],
    items: [
      {
        id: "hotel-0391",
        booking_id: "stay-0391",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-27T00:00:00",
        end_at: "2027-03-28T00:00:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "MPL27",
        details: { hotel_name: "Hôtel Richer de Belleval", city: "Montpellier", room: "Chambre supérieure" },
      },
      {
        id: "hotel-0390",
        booking_id: "stay-0390",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-28T00:00:00",
        end_at: "2027-03-29T00:00:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "MPL28",
        details: { hotel_name: "Hôtel Richer de Belleval", city: "Montpellier", room: "Chambre Classique" },
      },
      {
        id: "hotel-0110",
        booking_id: "stay-0110",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-29T00:00:00",
        end_at: "2027-03-30T00:00:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "MPL29",
        details: { hotel_name: "Hôtel Richer de Belleval", city: "Montpellier", room: "Chambre Classique" },
      },
    ],
    travelers: [{ id: "t1", bookingId: "stay-0391", firstName: "Benjamin", lastName: "Boukris" }],
  });
}

const productionHistory = [
  {
    direction: "inbound" as const,
    body: "Pour le voyage à Montpellier départ le 28 retour le 30",
    at: "2026-12-27T01:22:57.000Z",
  },
  {
    direction: "outbound" as const,
    body: "Pour votre aller Paris → Montpellier le dimanche 28 mars 2027, en direct.",
    at: "2026-12-27T01:23:14.000Z",
  },
  {
    direction: "inbound" as const,
    body: "Tu peux rajouter une nuit d’avant ?",
    at: "2026-12-27T22:25:04.000Z",
  },
  {
    direction: "outbound" as const,
    body: "Votre réservation est confirmée.\nDossier TB-2026-0391.\nHôtel Richer de Belleval\nChambre supérieure\n27 mars 2027 – 28 mars 2027",
    at: "2026-12-27T23:45:57.000Z",
  },
];

function searchMontpellier(query: { origin: string; destination: string; date: string; departMin?: string | null }) {
  const back = /montpellier|mpl/i.test(query.origin);
  const pool = back ? returnDay(query.date) : outboundDay(query.date);
  const flights = query.departMin ? pool.filter((row) => row.departLocal.slice(11, 16) >= query.departMin!) : pool;
  return Promise.resolve({ ok: true as const, flights, source: "inject" as const });
}

test("« Ok top j’ai besoin d’un vol aller et retour » part le 27 mars, journée entière", async () => {
  const dossier = montpellierTrip();
  const inferred = inferFlightAsk({
    message: "Ok top j’ai besoin d’un vol aller et retour",
    history: productionHistory,
    dossier,
    now: NOW,
  });
  assert.equal(inferred?.origin, "Paris");
  assert.equal(inferred?.destination, "Montpellier");
  assert.equal(inferred?.start, "2027-03-27");
  assert.equal(inferred?.end, "2027-03-30");

  const asked: { date: string; origin: string }[] = [];
  const engine = await runConciergeEngine({
    message: "Ok top j’ai besoin d’un vol aller et retour",
    dossier,
    history: productionHistory,
    now: NOW,
    searchFlights: async (query) => {
      asked.push({ date: query.date, origin: query.origin });
      return searchMontpellier(query);
    },
    generate: async ({ tools }) => {
      await tools.recherche_vols({
        origine: "Paris",
        destination: "Montpellier",
        date: "2027-03-28",
        moment_journee: "matin",
      });
      return {
        text: "*Vols directs Paris → Montpellier*\nDimanche 28 mars 2027\n\n*Matin*\n• 07h30 → 08h55 · Air France AF7460 (CDG)\n• 08h50 → 10h10 · Air France AF7462 (CDG)",
      };
    },
  });
  assert.equal(asked[0]?.date, "2027-03-27");
  assert.match(engine.reply, /\*Vols directs Paris → Montpellier\*/);
  assert.match(engine.reply, /samedi 27 mars 2027/i);
  assert.equal(/dimanche 28 mars 2027/i.test(engine.reply), false);
  assert.match(engine.reply, /retour du mardi 30 mars 2027/);
  assert.match(engine.reply, /\*Matin\*/);
  assert.match(engine.reply, /\*Après-midi\*/);
  assert.match(engine.reply, /13h15 → 14h40 · Air France AF7464/);
  assert.match(engine.reply, /\*Soir\*/);
  assert.equal(engine.reply.includes("07h30") && !engine.reply.includes("13h15"), false);

  const later = await runConciergeEngine({
    message: "Plus que tard genre départ 13h",
    dossier,
    history: [
      ...productionHistory,
      { direction: "inbound", body: "Ok top j’ai besoin d’un vol aller et retour", at: NOW.toISOString() },
      { direction: "outbound", body: engine.reply, at: NOW.toISOString() },
    ],
    now: NOW,
    searchFlights: async (query) => searchMontpellier(query),
    generate: async ({ tools }) => {
      const vols = await tools.recherche_vols({
        origine: "Paris",
        destination: "Montpellier",
        date: "2027-03-28",
        heure_depart_min: "13:00",
      });
      return { text: vols.dit };
    },
  });
  assert.equal(laterDepartMin("Plus que tard genre départ 13h", outboundDay("2027-03-27")), "13:00");
  assert.match(later.reply, /samedi 27 mars 2027/i);
  assert.match(later.reply, /13h15 → 14h40 · Air France AF7464/);
  assert.equal(/07h30/.test(later.reply), false);
  assert.equal(/08h50/.test(later.reply), false);
});

test("« Ok 13h15 » propose le retour du 30 mars sur toute la journée, matin compris", async () => {
  const dossier = montpellierTrip();
  const afternoonOffer = [
    "*Vols directs Paris → Montpellier*",
    "Samedi 27 mars 2027",
    "",
    "*Après-midi*",
    "• 13h15 → 14h40 · Air France AF7464 (CDG)",
    "• 13h40 → 15h00 · Transavia TO7064 (ORY)",
    "• 16h05 → 17h30 · Air France AF7466 (CDG)",
    "• 16h30 → 17h50 · Transavia TO7068 (ORY)",
    "",
    "Quel horaire préférez-vous pour l’aller ? Je vous propose ensuite le retour du mardi 30 mars 2027.",
  ].join("\n");
  const history = [
    ...productionHistory,
    { direction: "inbound" as const, body: "Ok top j’ai besoin d’un vol aller et retour", at: NOW.toISOString() },
    { direction: "outbound" as const, body: afternoonOffer, at: NOW.toISOString() },
    { direction: "inbound" as const, body: "Plus que tard genre départ 13h", at: NOW.toISOString() },
    { direction: "outbound" as const, body: afternoonOffer, at: NOW.toISOString() },
  ];
  const asked: { date: string; origin: string; dest: string }[] = [];
  const engine = await runConciergeEngine({
    message: "Ok 13h15",
    dossier,
    history,
    now: NOW,
    searchFlights: async (query) => {
      asked.push({ date: query.date, origin: query.origin, dest: query.destination });
      return searchMontpellier(query);
    },
    generate: async ({ tools }) => {
      await tools.recherche_vols({
        origine: "Paris",
        destination: "Montpellier",
        date: "2027-03-28",
        retour: "2027-03-30",
        sens: "retour",
        heure_depart_min: "15:00",
      });
      return {
        text: "L’aller du dimanche 28 mars à 13h15 sur Air France AF7464 est retenu.\n\n*Vol direct Montpellier → Paris*\nMardi 30 mars 2027\n\n• 15h05 → 16h35 · Air France AF7465 (MPL)\n\nCet horaire vous convient-il pour le retour ?",
      };
    },
  });
  assert.equal(asked[0]?.date, "2027-03-30");
  assert.match(asked[0]?.origin || "", /Montpellier|MPL/i);
  assert.match(engine.reply, /13h15/);
  assert.match(engine.reply, /AF7464/);
  assert.match(engine.reply, /\*Vols directs Montpellier → Paris\*/);
  assert.match(engine.reply, /mardi 30 mars 2027/i);
  assert.match(engine.reply, /\*Matin\*/);
  assert.match(engine.reply, /06h00 → 07h35 · Air France AF7471/);
  assert.match(engine.reply, /06h55 → 08h25 · Transavia TO7071/);
  assert.match(engine.reply, /\*Après-midi\*/);
  assert.match(engine.reply, /15h05 → 16h35 · Air France AF7465/);
  assert.equal(/\*Vol direct Montpellier → Paris\*/.test(engine.reply), false);
  assert.match(engine.reply, /Quel horaire préférez-vous pour le retour/);

  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Ok 13h15",
    dossier,
    history,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async ({ tools }) => {
      await tools.recherche_vols({
        origine: "Paris",
        destination: "Montpellier",
        date: "2027-03-28",
        retour: "2027-03-30",
        sens: "retour",
        heure_depart_min: "15:00",
      });
      return { text: "• 15h05 → 16h35 · Air France AF7465 (MPL)" };
    },
    searchFlights: async (query) => searchMontpellier(query),
    web: fixtureWebProvider(),
  });
  assert.match(phase.turn.text, /06h00 → 07h35 · Air France AF7471/);
  assert.match(phase.turn.text, /\*Matin\*/);
  assert.match(phase.turn.text, /Le Concierge - Travel BA/);
});

const retainedHistory = [
  ...productionHistory,
  {
    direction: "inbound" as const,
    body: "Ok top j’ai besoin d’un vol aller et retour",
    at: "2026-12-27T23:46:34.000Z",
  },
  {
    direction: "outbound" as const,
    body: "*Vols directs Paris → Montpellier*\nDimanche 28 mars 2027\n\n*Matin*\n• 07h30 → 08h55 · Air France AF7460 (CDG)\n• 08h50 → 10h10 · Air France AF7462 (CDG)\n\nQuel horaire préférez-vous pour l’aller ? Je vous propose ensuite le retour du mardi 30 mars 2027.\n\nLe Concierge - Travel BA",
    at: "2026-12-27T23:46:50.000Z",
  },
  {
    direction: "inbound" as const,
    body: "Plus que tard genre départ 13h",
    at: "2026-12-27T23:47:13.000Z",
  },
  {
    direction: "outbound" as const,
    body: "*Vols directs Paris → Montpellier*\nDimanche 28 mars 2027\n\n*Après-midi*\n• 13h15 → 14h40 · Air France AF7464 (CDG)\n• 13h40 → 15h00 · Transavia TO7064 (ORY)\n\nQuel horaire préférez-vous pour l’aller ? Je vous propose ensuite le retour du mardi 30 mars 2027.\n\nLe Concierge - Travel BA",
    at: "2026-12-27T23:47:27.000Z",
  },
  { direction: "inbound" as const, body: "Ok 13h15", at: "2026-12-27T23:47:52.000Z" },
  {
    direction: "outbound" as const,
    body: "L’aller du dimanche 28 mars à 13h15 sur Air France AF7464 est retenu.\n\n*Vol direct Montpellier → Paris*\nMardi 30 mars 2027\n\n• 15h05 → 16h35 · Air France AF7465 (MPL)\n\nCet horaire vous convient-il pour le retour ?\n\nLe Concierge - Travel BA",
    at: "2026-12-27T23:48:10.000Z",
  },
  { direction: "inbound" as const, body: "Ok 15h05", at: "2026-12-27T23:50:18.000Z" },
  {
    direction: "outbound" as const,
    body: "C’est retenu :\n\n• Aller : Air France AF7464, Paris-CDG → Montpellier, dimanche 28 mars 2027, 13h15 → 14h40\n• Retour : Air France AF7465, Montpellier → Paris, mardi 30 mars 2027, 15h05 → 16h35\n\nL’équipe Travel BA finalise le chiffrage et vous confirme l’itinéraire.\n\nLe Concierge - Travel BA",
    at: "2026-12-27T23:50:30.000Z",
  },
  {
    direction: "inbound" as const,
    body: "Note vocale : Peux-tu demander à l'hôtel à Montpellier d'avoir un late check-out?",
    at: "2026-12-27T23:58:00.000Z",
  },
  {
    direction: "outbound" as const,
    body: "La demande de départ tardif le 30 mars à l’Hôtel Richer de Belleval est envoyée. L’équipe Travel BA vous confirmera l’horaire accordé et les éventuels frais. Rien n’est réservé. Souhaitez-vous que je transmette cette demande à l’agence ?\n\nLe Concierge - Travel BA",
    at: "2026-12-27T23:58:13.000Z",
  },
];

const WAITING =
  "L’équipe Travel BA vérifie les meilleures disponibilités pour l’aller Paris → Montpellier du 28 mars 2027 et le retour du 30 mars 2027. Je vous repropose l’itinéraire dès confirmation.";

function assertReofferedOutbound(reply: string) {
  assert.match(reply, /\*Vols directs Paris → Montpellier\*/);
  assert.match(reply, /samedi 27 mars 2027/i);
  assert.match(reply, /\*Matin\*/);
  assert.match(reply, /07h30 → 08h55 · Air France AF7460/);
  assert.match(reply, /\*Après-midi\*/);
  assert.match(reply, /13h15 → 14h40 · Air France AF7464/);
  assert.match(reply, /\*Soir\*/);
  assert.match(reply, /Quel horaire préférez-vous pour l’aller/);
  assert.equal(/équipe Travel BA vérifie les meilleures disponibilités/i.test(reply), false);
  assert.equal(/Je vous repropose l’itinéraire dès confirmation/i.test(reply), false);
  assert.equal(/Je vous adresse les propositions complètes dès confirmation/i.test(reply), false);
}

test("« Re propose moi les vols » relance l’aller, même après un itinéraire retenu", async () => {
  assert.equal(asksFlightReoffer("Re propose moi les vols"), true);
  assert.equal(asksFlightReoffer("Propose moi d’autres vols"), true);
  assert.equal(asksFlightReoffer("repropose les vols"), true);
  assert.equal(asksFlightReoffer("renvoie-moi les vols"), true);
  assert.equal(asksFlightReoffer("Ok 15h05"), false);

  const dossier = montpellierTrip();
  const now = new Date("2026-12-28T00:19:26Z");
  const inferred = inferFlightAsk({
    message: "Re propose moi les vols",
    history: retainedHistory,
    dossier,
    now,
  });
  assert.equal(inferred?.origin, "Paris");
  assert.equal(inferred?.destination, "Montpellier");
  assert.equal(inferred?.start, "2027-03-27");
  assert.equal(inferred?.end, "2027-03-30");

  const asked: { date: string; origin: string }[] = [];
  const engine = await runConciergeEngine({
    message: "Re propose moi les vols",
    dossier,
    history: retainedHistory,
    now,
    searchFlights: async (query) => {
      asked.push({ date: query.date, origin: query.origin });
      return searchMontpellier(query);
    },
    generate: async () => ({ text: WAITING }),
  });
  assert.equal(asked[0]?.date, "2027-03-27");
  assert.match(asked[0]?.origin || "", /Paris|CDG/i);
  assertReofferedOutbound(engine.reply);
  assert.equal(engine.tools.includes("recherche_vols"), true);

  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Re propose moi les vols",
    dossier,
    history: retainedHistory,
    now,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => ({ text: WAITING }),
    searchFlights: async (query) => searchMontpellier(query),
    web: fixtureWebProvider(),
  });
  assertReofferedOutbound(phase.turn.text);
  assert.match(phase.turn.text, /Le Concierge - Travel BA/);
  assert.equal(phase.turn.interactive?.kind, "list-picker");
});

test("« Propose moi d’autres vols » renvoie d’autres options, pas le message d’attente", async () => {
  const dossier = montpellierTrip();
  const now = new Date("2026-12-28T00:19:58Z");
  const history = [
    ...retainedHistory,
    { direction: "inbound" as const, body: "Re propose moi les vols", at: "2026-12-28T00:19:26.000Z" },
    {
      direction: "outbound" as const,
      body: `${WAITING}\n\nLe Concierge - Travel BA`,
      at: "2026-12-28T00:19:41.000Z",
    },
  ];
  const engine = await runConciergeEngine({
    message: "Propose moi d’autres vols",
    dossier,
    history,
    now,
    searchFlights: async (query) => searchMontpellier(query),
    generate: async () => ({
      text: "Pour l’aller Paris → Montpellier du 28 mars 2027, l’équipe Travel BA vérifie les autres disponibilités. Je vous repropose l’itinéraire complet dès confirmation.",
    }),
  });
  assertReofferedOutbound(engine.reply);

  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Propose moi d’autres vols",
    dossier,
    history,
    now,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async () => ({
      text: "Pour l’aller Paris → Montpellier du 28 mars 2027, l’équipe Travel BA vérifie les autres disponibilités. Je vous repropose l’itinéraire complet dès confirmation.",
    }),
    searchFlights: async (query) => searchMontpellier(query),
    web: fixtureWebProvider(),
  });
  assertReofferedOutbound(phase.turn.text);
  assert.equal(phase.turn.interactive?.kind, "list-picker");
});
