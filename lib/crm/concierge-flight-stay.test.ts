import assert from "node:assert/strict";
import { test } from "node:test";
import { inferFlightAsk } from "./concierge-flight-context";
import { flightDepartMinFromMessage, formatFlightOfferText } from "./concierge-flight-pick";
import { planPhase2 } from "./concierge-phase2";
import { runConciergeEngine } from "./concierge-engine";
import { buildConciergeDossier } from "./whatsapp-concierge";
import type { FlightOption } from "./concierge-flight-search";

const NOW = new Date("2026-12-27T23:46:34.000Z");

function flight(
  partial: Pick<FlightOption, "flightNumber" | "from" | "to" | "departLocal" | "arriveLocal"> & Partial<FlightOption>
): FlightOption {
  const row: FlightOption = {
    id: "",
    airline: partial.airline || "Air France",
    airlineIata: partial.airlineIata || (partial.flightNumber.startsWith("TO") ? "TO" : "AF"),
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
    fare: null,
    currency: "EUR",
    offerRef: partial.flightNumber,
  };
  row.id = `${row.flightNumber}|${row.from}|${row.to}|${row.departLocal}`;
  return row;
}

function dayFlights(date: string): FlightOption[] {
  return [
    flight({ flightNumber: "AF7460", from: "CDG", to: "MPL", departLocal: `${date}T07:30`, arriveLocal: `${date}T08:55` }),
    flight({ flightNumber: "AF7462", from: "CDG", to: "MPL", departLocal: `${date}T08:50`, arriveLocal: `${date}T10:10` }),
    flight({ flightNumber: "AF7464", from: "CDG", to: "MPL", departLocal: `${date}T13:15`, arriveLocal: `${date}T14:40` }),
    flight({
      flightNumber: "TO7064",
      from: "ORY",
      to: "MPL",
      departLocal: `${date}T13:40`,
      arriveLocal: `${date}T15:00`,
      airline: "Transavia",
    }),
    flight({ flightNumber: "AF7466", from: "CDG", to: "MPL", departLocal: `${date}T16:05`, arriveLocal: `${date}T17:30` }),
    flight({ flightNumber: "AF7468", from: "CDG", to: "MPL", departLocal: `${date}T20:15`, arriveLocal: `${date}T21:40` }),
  ];
}

function montpellierStayDossier() {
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
        prices_visible: true,
        cover_image_path: null,
      },
      {
        id: "stay-0390",
        reference: "TB-2026-0390",
        title: "Montpellier",
        destination: "Montpellier",
        start_date: "2027-03-28",
        end_date: "2027-03-29",
        currency: "EUR",
        total_amount: 305,
        visible_to_client: true,
        prices_visible: true,
        cover_image_path: null,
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
        prices_visible: true,
        cover_image_path: null,
      },
    ],
    items: [
      {
        id: "hotel-0391",
        booking_id: "stay-0391",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-27T00:00:00+00:00",
        end_at: "2027-03-28T00:00:00+00:00",
        amount: 380,
        visible_to_client: true,
        details: { city: "Montpellier", room: "Chambre supérieure", hotel_name: "Hôtel Richer de Belleval" },
      },
      {
        id: "hotel-0390",
        booking_id: "stay-0390",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-28T00:00:00+00:00",
        end_at: "2027-03-29T00:00:00+00:00",
        amount: 305,
        visible_to_client: true,
        details: { city: "Montpellier", room: "Classic Room", hotel_name: "Hôtel Richer de Belleval" },
      },
      {
        id: "hotel-0110",
        booking_id: "stay-0110",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-29T00:00:00+00:00",
        end_at: "2027-03-30T00:00:00+00:00",
        amount: 305,
        visible_to_client: true,
        details: { city: "Montpellier", room: "Chambre Classique", hotel_name: "Hôtel Richer de Belleval" },
      },
    ],
  });
}

const HISTORY = [
  {
    direction: "inbound" as const,
    body: "Tu peux me réserver la nuit du 28 mars à Montpellier à rajouter à ma réservation",
    at: "2026-12-27T23:44:48.000Z",
  },
  {
    direction: "outbound" as const,
    body: "Votre réservation est confirmée.\nDossier TB-2026-0391.\nLe Concierge - Travel BA",
    at: "2026-12-27T23:45:57.000Z",
  },
];

test("l’aller-retour Montpellier part le 27 mars, premier jour du séjour continu", () => {
  const inferred = inferFlightAsk({
    message: "Ok top j’ai besoin d’un vol aller et retour",
    history: HISTORY,
    dossier: montpellierStayDossier(),
    now: NOW,
  });
  assert.equal(inferred?.origin, "Paris");
  assert.equal(inferred?.destination, "Montpellier");
  assert.equal(inferred?.start, "2027-03-27");
  assert.equal(inferred?.end, "2027-03-30");
  assert.equal(inferred?.roundTrip, true);
});

test("« Ok top j’ai besoin d’un vol aller et retour » propose toute la journée du 27 mars", async () => {
  const asked: { date: string; prefer?: string | null; departMin?: string | null; moment?: string | null }[] = [];
  const searchFlights = async (query: { date: string; prefer?: string | null; departMin?: string | null; moment?: string | null }) => {
    asked.push({ date: query.date, prefer: query.prefer, departMin: query.departMin, moment: query.moment });
    return { ok: true as const, flights: dayFlights(query.date), source: "inject" as const };
  };
  const engine = await runConciergeEngine({
    message: "Ok top j’ai besoin d’un vol aller et retour",
    dossier: montpellierStayDossier(),
    history: HISTORY,
    now: NOW,
    searchFlights,
    generate: async ({ tools }) => {
      await tools.recherche_vols({
        origine: "Paris",
        destination: "Montpellier",
        date: "2027-03-28",
        moment_journee: "matin",
      });
      return { text: "*Vols directs Paris → Montpellier*\nDimanche 28 mars 2027\n\n*Matin*\n• 07h30 → 08h55 · Air France AF7460 (CDG)" };
    },
  });
  assert.equal(asked[0]?.date, "2027-03-27");
  assert.equal(asked[0]?.moment ?? null, null);
  assert.equal(asked[0]?.departMin ?? null, null);
  assert.match(engine.reply, /samedi 27 mars 2027/i);
  assert.equal(/28 mars 2027/.test(engine.reply), false);
  assert.match(engine.reply, /\*Matin\*/);
  assert.match(engine.reply, /\*Après-midi\*/);
  assert.match(engine.reply, /\*Soir\*/);
  assert.match(engine.reply, /AF7460/);
  assert.match(engine.reply, /AF7464/);
  assert.match(engine.reply, /AF7468/);
  assert.match(engine.reply, /retour du mardi 30 mars 2027/);

  const phase = await planPhase2({
    phone: "+33601020304",
    message: "Ok top j’ai besoin d’un vol aller et retour",
    dossier: montpellierStayDossier(),
    history: HISTORY,
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "live" },
    engineGenerate: async ({ tools }) => {
      await tools.recherche_vols({
        origine: "Paris",
        destination: "Montpellier",
        date: "2027-03-28",
        moment_journee: "matin",
      });
      return { text: "Dimanche 28 mars 2027\n*Matin*\n• 07h30 → 08h55 · Air France AF7460 (CDG)" };
    },
    searchFlights,
  });
  assert.match(phase.turn.text, /samedi 27 mars 2027/i);
  assert.match(phase.turn.text, /\*Matin\*/);
  assert.match(phase.turn.text, /\*Après-midi\*/);
  assert.match(phase.turn.text, /\*Soir\*/);
  assert.equal(/28 mars 2027/.test(phase.turn.text), false);
});

test("« départ 13h » filtre l’après-midi sans changer la date d’aller", async () => {
  assert.equal(flightDepartMinFromMessage("Plus que tard genre départ 13h"), "13:00");
  const asked: string[] = [];
  const engine = await runConciergeEngine({
    message: "Plus que tard genre départ 13h",
    dossier: montpellierStayDossier(),
    history: [
      ...HISTORY,
      { direction: "inbound", body: "Ok top j’ai besoin d’un vol aller et retour", at: NOW.toISOString() },
      {
        direction: "outbound",
        body: formatFlightOfferText({
          origin: "Paris",
          destination: "Montpellier",
          date: "2027-03-27",
          returnDate: "2027-03-30",
          sens: "aller",
          lang: "fr",
          flights: dayFlights("2027-03-27"),
        }),
        at: NOW.toISOString(),
      },
    ],
    now: new Date("2026-12-27T23:47:13.000Z"),
    searchFlights: async (query) => {
      asked.push(`${query.date}|${query.departMin || ""}`);
      return {
        ok: true,
        flights: dayFlights(query.date).filter((row) => row.departLocal.slice(11, 16) >= (query.departMin || "00:00")),
        source: "inject",
      };
    },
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
  assert.equal(asked[0], "2027-03-27|13:00");
  assert.match(engine.reply, /samedi 27 mars 2027/i);
  assert.equal(/28 mars 2027/.test(engine.reply), false);
  assert.match(engine.reply, /13h15/);
  assert.equal(/07h30/.test(engine.reply), false);
});
