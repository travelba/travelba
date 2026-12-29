import assert from "node:assert/strict";
import { test } from "node:test";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { planPhase2 } from "./concierge-phase2";
import { packFlightWishes, unpackFlightWishes } from "./concierge-flight-pick";
import type { FlightOption, FlightSearchFn, FlightSearchQuery } from "./concierge-flight-search";
import { parseAeroSchedules, parseAmadeusOffers, rankFlightOptions } from "./concierge-flight-search";

const NOW = new Date("2026-12-25T18:00:00Z");
const PHONE = "+33601020304";

function flight(partial: Partial<FlightOption> & Pick<FlightOption, "flightNumber" | "from" | "to" | "departLocal" | "arriveLocal">): FlightOption {
  const departDate = partial.departLocal.slice(0, 10);
  const arriveDate = partial.arriveLocal.slice(0, 10);
  const row: FlightOption = {
    id: "",
    airline: partial.airline || "Air France",
    airlineIata: partial.airlineIata || "AF",
    flightNumber: partial.flightNumber,
    from: partial.from,
    to: partial.to,
    departLocal: partial.departLocal,
    arriveLocal: partial.arriveLocal,
    departDate,
    arriveDate,
    stops: partial.stops ?? 0,
    stopAirports: partial.stopAirports || [],
    cabin: "economy",
    fare: partial.fare ?? 129,
    currency: "EUR",
    offerRef: partial.offerRef || partial.flightNumber,
  };
  row.id = `${row.flightNumber}|${row.from}|${row.to}|${row.departLocal}`;
  return row;
}

const OUT = [
  flight({ flightNumber: "AF7488", from: "ORY", to: "MPL", departLocal: "2027-03-28T08:30", arriveLocal: "2027-03-28T09:50", fare: 119 }),
  flight({ flightNumber: "AF7588", from: "ORY", to: "MPL", departLocal: "2027-03-28T12:40", arriveLocal: "2027-03-28T14:00", fare: 139 }),
  flight({ flightNumber: "AF7688", from: "ORY", to: "MPL", departLocal: "2027-03-28T18:10", arriveLocal: "2027-03-28T19:30", fare: 149 }),
];

const BACK = [
  flight({ flightNumber: "AF7489", from: "MPL", to: "ORY", departLocal: "2027-03-30T07:15", arriveLocal: "2027-03-30T08:35", fare: 109 }),
  flight({ flightNumber: "AF7689", from: "MPL", to: "ORY", departLocal: "2027-03-30T19:05", arriveLocal: "2027-03-30T20:25", fare: 129 }),
];

const searchOk: FlightSearchFn = async (query: FlightSearchQuery) => {
  const pool = query.origin.toLowerCase().includes("montpellier") || query.origin === "MPL" ? BACK : OUT;
  const filtered = query.prefer === "evening" ? pool.filter((row) => Number(row.departLocal.slice(11, 13)) >= 17) : pool;
  return { ok: true, flights: filtered.length ? filtered : pool, source: "inject" };
};

const searchEmpty: FlightSearchFn = async () => ({ ok: true, flights: [], source: "inject" });
const searchFail: FlightSearchFn = async () => ({ ok: false, flights: [], source: "none" });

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

function dossier() {
  return buildConciergeDossier({ firstName: "Camille", bookings: [telAviv] });
}

async function converse(messages: string[], searchFlights?: FlightSearchFn) {
  const file = dossier();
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
      searchFlights,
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
  assert.equal(/expedia|little emperors|ratehawk|amadeus|aeroapi|commission|prix net|timeout|api/i.test(text), false, text);
}

test("Paris Montpellier aller-retour : aller, choix, retour, proposition prête", async () => {
  const turns = await converse(
    ["Il me faut un vol Paris Montpellier départ dimanche 28 mars retour mardi", "la 2", "option 1"],
    searchOk
  );
  for (const phase of turns) clean(phase.turn.text);
  assert.match(turns[0].turn.text, /\*Vols directs Paris → Montpellier\*/);
  assert.match(turns[0].turn.text, /Air France AF7488 \(ORY\)/);
  assert.match(turns[0].turn.text, /08h30/);
  assert.match(turns[0].turn.text, /119 €/);
  assert.match(turns[0].turn.text, /horaire préférez-vous pour l’aller/);
  assert.match(turns[0].turn.text, /\n\n/);
  assert.equal(turns[0].turn.text.includes("`"), false);
  assert.equal(turns[0].proposal, null);
  assert.equal(turns[0].brief?.flightPick?.step, "outbound");
  assert.equal(turns[0].brief?.flightPick?.outbound.length, 3);

  assert.match(turns[1].turn.text, /Aller retenu/);
  assert.match(turns[1].turn.text, /AF7588/);
  assert.match(turns[1].turn.text, /Montpellier → Paris/);
  assert.match(turns[1].turn.text, /AF7489/);
  assert.match(turns[1].turn.text, /horaire préférez-vous pour le retour/);
  assert.equal(turns[1].brief?.flightPick?.chosenOutbound?.flightNumber, "AF7588");

  assert.match(turns[2].turn.text, /Aller :/);
  assert.match(turns[2].turn.text, /AF7588/);
  assert.match(turns[2].turn.text, /Retour :/);
  assert.match(turns[2].turn.text, /AF7489/);
  assert.match(turns[2].turn.text, /finalise et confirme/);
  assert.match(turns[2].turn.text, /Rien n’est encore émis/);
  assert.equal(turns[2].proposal?.kind, "commercial");
  assert.equal(turns[2].proposal?.payload?.paiement, false);
  assert.equal(turns[2].proposal?.payload?.emission, false);
  assert.equal(turns[2].proposal?.payload?.reservation, false);
  assert.equal((turns[2].proposal?.payload?.outbound as FlightOption).flightNumber, "AF7588");
  assert.equal((turns[2].proposal?.payload?.inbound as FlightOption).flightNumber, "AF7489");
  assert.match(turns[2].proposal?.draftBody || "", /Prêt à confirmer/);
});

test("le choix par horaire ou par compagnie du matin est compris", async () => {
  const byHour = await converse(
    ["Il me faut un vol Paris Montpellier départ dimanche 28 mars retour mardi", "le vol de 8h30"],
    searchOk
  );
  assert.equal(byHour[1].brief?.flightPick?.chosenOutbound?.flightNumber, "AF7488");
  assert.match(byHour[1].turn.text, /retour/i);

  const morning = await converse(
    ["Il me faut un vol Paris Montpellier départ dimanche 28 mars retour mardi", "Air France du matin"],
    searchOk
  );
  assert.equal(morning[1].brief?.flightPick?.chosenOutbound?.flightNumber, "AF7488");
});

test("un aller simple crée la proposition dès le choix aller", async () => {
  const turns = await converse(["Il me faut un vol Paris Montpellier départ dimanche 28 mars", "la 1"], searchOk);
  for (const phase of turns) clean(phase.turn.text);
  assert.match(turns[0].turn.text, /horaire préférez-vous pour l’aller/);
  assert.equal(turns[0].brief?.flightPick?.roundTrip, false);
  assert.match(turns[1].turn.text, /AF7488/);
  assert.equal(/Retour/.test(turns[1].turn.text), false);
  assert.equal(turns[1].proposal?.kind, "commercial");
  assert.equal((turns[1].proposal?.payload?.outbound as FlightOption).flightNumber, "AF7488");
  assert.equal(turns[1].proposal?.payload?.inbound, null);
  assert.equal(turns[1].proposal?.payload?.emission, false);
});

test("un autre créneau ou une autre date relance la recherche sans boucler", async () => {
  const other = await converse(
    ["Il me faut un vol Paris Montpellier départ dimanche 28 mars retour mardi", "d’autres horaires"],
    searchOk
  );
  assert.match(other[1].turn.text, /AF7688|horaire préférez-vous pour l’aller/);
  assert.equal(other[0].turn.text === other[1].turn.text, false);

  const moved = await converse(
    ["Il me faut un vol Paris Montpellier départ dimanche 28 mars retour mardi", "plutôt le 29 mars"],
    async (query) => {
      const day = query.date;
      return {
        ok: true,
        source: "inject",
        flights: [
          flight({
            flightNumber: "AF7488",
            from: query.origin.startsWith("Mont") || query.origin === "MPL" ? "MPL" : "ORY",
            to: query.destination.startsWith("Mont") || query.destination === "MPL" ? "MPL" : "ORY",
            departLocal: `${day}T08:30`,
            arriveLocal: `${day}T09:50`,
          }),
        ],
      };
    }
  );
  assert.match(moved[1].turn.text, /29 mars 2027/);
  assert.equal(moved[1].brief?.start, "2027-03-29");
});

test("recherche vide ou en échec : pas d’erreur technique, proposition avec les critères", async () => {
  for (const search of [searchEmpty, searchFail]) {
    const turns = await converse(["Il me faut un vol Paris Montpellier départ dimanche 28 mars retour mardi"], search);
    clean(turns[0].turn.text);
    assert.match(turns[0].turn.text, /équipe vérifie les meilleures disponibilités/);
    assert.equal(/erreur|timeout|amadeus|aeroapi|indisponible/i.test(turns[0].turn.text), false);
    assert.equal(turns[0].proposal?.kind, "commercial");
    assert.equal(turns[0].proposal?.payload?.fallback, true);
    assert.equal(turns[0].proposal?.payload?.paiement, false);
    assert.equal(turns[0].brief?.start, "2027-03-28");
    assert.equal(turns[0].brief?.end, "2027-03-30");
  }
});

test("l’état du choix survit dans le brief enregistré", async () => {
  const turns = await converse(["Il me faut un vol Paris Montpellier départ dimanche 28 mars retour mardi"], searchOk);
  const packed = packFlightWishes(turns[0].brief!);
  const restored = unpackFlightWishes(packed);
  assert.equal(restored.flightPick?.step, "outbound");
  assert.equal(restored.origin, "Paris");
  assert.equal(restored.flightPick?.outbound[0]?.flightNumber, "AF7488");
});

test("les horaires AeroAPI et les offres Amadeus se lisent sans inventer", () => {
  const aero = parseAeroSchedules(
    {
      scheduled: [
        {
          ident_iata: "AF7488",
          operator_iata: "AF",
          origin_iata: "ORY",
          destination_iata: "MPL",
          scheduled_out: "2027-03-28T07:30:00Z",
          scheduled_in: "2027-03-28T08:50:00Z",
        },
      ],
    },
    "economy"
  );
  assert.equal(aero[0]?.flightNumber, "AF7488");
  assert.equal(aero[0]?.from, "ORY");
  assert.equal(aero[0]?.fare, null);

  const offers = parseAmadeusOffers(
    {
      data: [
        {
          id: "1",
          price: { grandTotal: "129.40", currency: "EUR" },
          itineraries: [
            {
              segments: [
                {
                  carrierCode: "AF",
                  number: "7488",
                  departure: { iataCode: "ORY", at: "2027-03-28T08:30:00" },
                  arrival: { iataCode: "MPL", at: "2027-03-28T09:50:00" },
                },
              ],
            },
          ],
        },
      ],
    },
    "economy"
  );
  assert.equal(offers[0]?.fare, 129);
  const ranked = rankFlightOptions([
    flight({ flightNumber: "XX1", from: "ORY", to: "MPL", departLocal: "2027-03-28T08:00", arriveLocal: "2027-03-28T11:00", stops: 1, stopAirports: ["LYS"] }),
    ...OUT,
  ]);
  assert.equal(ranked[0]?.stops, 0);
  assert.ok(ranked.length <= 6);
});
