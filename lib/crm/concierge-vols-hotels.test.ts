import assert from "node:assert/strict";
import { test } from "node:test";
import { planPhase2 } from "./concierge-phase2";
import { runConciergeEngine } from "./concierge-engine";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { airportsForCity, parseAeroSchedules, type FlightOption, type FlightSearchFn } from "./concierge-flight-search";
import { hotelOptionsFromOffers, type HotelStaySearchFn } from "./concierge-hotel-search";
import { extractRoute, parseNaturalDates, asksFlightShopping, asksExistingFlightFact } from "./concierge-travel-ask";
import { leakInText } from "./concierge-guard";
import { conciergeTool, conciergeToolNeedsHuman } from "./concierge-tools";
import type { HotelOffer } from "./hotel-search";

const NOW = new Date("2026-12-27T10:00:00Z");
const PHONE = "+33601020304";

function flight(
  partial: Partial<FlightOption> & Pick<FlightOption, "flightNumber" | "from" | "to" | "departLocal" | "arriveLocal">
): FlightOption {
  const row: FlightOption = {
    id: "",
    airline: partial.airline || "Air France",
    airlineIata: partial.airlineIata || "AF",
    flightNumber: partial.flightNumber,
    from: partial.from,
    to: partial.to,
    departLocal: partial.departLocal,
    arriveLocal: partial.arriveLocal,
    departDate: partial.departLocal.slice(0, 10),
    arriveDate: partial.arriveLocal.slice(0, 10),
    stops: partial.stops ?? 0,
    stopAirports: partial.stopAirports || [],
    cabin: "economy",
    fare: partial.fare ?? null,
    currency: "EUR",
    offerRef: partial.flightNumber,
  };
  row.id = `${row.flightNumber}|${row.from}|${row.to}|${row.departLocal}`;
  return row;
}

const OUT = [
  flight({ flightNumber: "AF90", from: "CDG", to: "MIA", departLocal: "2026-12-28T10:20", arriveLocal: "2026-12-28T14:35" }),
  flight({ flightNumber: "AF92", from: "CDG", to: "MIA", departLocal: "2026-12-28T16:45", arriveLocal: "2026-12-28T21:05" }),
];
const BACK = [
  flight({ flightNumber: "AF91", from: "MIA", to: "CDG", departLocal: "2027-01-03T17:10", arriveLocal: "2027-01-04T07:40" }),
];

const searchFlights: FlightSearchFn = async (query) => {
  const pool = query.origin.toLowerCase().includes("miami") || query.origin === "MIA" ? BACK : OUT;
  const flights = query.directOnly ? pool.filter((row) => row.stops === 0) : pool;
  return { ok: true, flights, source: "inject" };
};

const searchHotels: HotelStaySearchFn = async (query) => {
  if (/inconnu|nowhere/i.test(query.destination)) return { ok: true, hotels: [], source: "inject" };
  return {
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
        benefits: ["Petit-déjeuner quotidien pour deux personnes", "Crédit hôtel de 100 €", "Surclassement selon disponibilité"],
        cancellation: "Gratuite jusqu’au 10 janvier 2027",
        freeCancellation: true,
      },
    ],
  };
};

const searchHotelsFail: HotelStaySearchFn = async () => ({ ok: false, hotels: [], source: "none" });

function dossier() {
  return buildConciergeDossier({ firstName: "Camille", bookings: [] });
}

function clean(text: string) {
  assert.match(text, /Le Concierge - Travel BA/);
  assert.equal(
    /little emperors|myler|expedia|ratehawk|grossiste|fournisseur|\bapi\b|commission|\bmarge\b|amadeus|aeroapi/i.test(text),
    false,
    text
  );
  assert.equal(leakInText(text), false, text);
}

async function converse(
  messages: string[],
  input: { searchFlights?: FlightSearchFn; searchHotels?: HotelStaySearchFn } = {}
) {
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
      searchFlights: input.searchFlights,
      searchHotels: input.searchHotels,
    });
    turns.push(phase);
    history.push({ direction: "inbound", body: message, at: NOW.toISOString() });
    history.push({ direction: "outbound", body: phase.turn.text, at: NOW.toISOString() });
    brief = phase.brief;
  }
  return turns;
}

test("les questions d’horaires de vols nouveaux ne restent pas un fait du dossier", () => {
  assert.equal(asksFlightShopping("Quels sont les vols Paris–Miami demain ?"), true);
  assert.equal(asksExistingFlightFact("Quels sont les vols Paris–Miami demain ?"), false);
  assert.equal(asksExistingFlightFact("À quelle heure est mon vol de retour ?"), true);
  assert.deepEqual(extractRoute("Quels sont les vols Paris–Miami demain ?").origin, "Paris");
  assert.deepEqual(extractRoute("vols directs CDG–JFK le 15 janvier").origin, "CDG");
  assert.equal(parseNaturalDates("Quels sont les vols Paris–Miami demain ?", NOW)?.start, "2026-12-28");
  assert.deepEqual(airportsForCity("Miami"), ["MIA"]);
  assert.deepEqual(airportsForCity("CDG"), ["CDG"]);
});

test("recherche d’horaires et vols : aller puis retour, sans tarif inventé", async () => {
  const turns = await converse(
    ["Quels sont les vols Paris–Miami départ demain retour le 3 janvier ?", "la 1"],
    { searchFlights }
  );
  for (const phase of turns) clean(phase.turn.text);
  assert.match(turns[0].turn.text, /Paris → Miami/);
  assert.match(turns[0].turn.text, /AF90/);
  assert.match(turns[0].turn.text, /10h20/);
  assert.match(turns[0].turn.text, /horaire préférez-vous pour l’aller/);
  assert.equal(/€/.test(turns[0].turn.text), false);
  assert.equal(turns[0].proposal, null);
  assert.equal(turns[0].brief?.flightPick?.step, "outbound");

  assert.match(turns[1].turn.text, /Aller retenu/);
  assert.match(turns[1].turn.text, /AF91/);
  assert.match(turns[1].turn.text, /horaire préférez-vous pour le retour/);
  assert.equal(turns[1].brief?.flightPick?.chosenOutbound?.flightNumber, "AF90");
});

test("un aller simple direct CDG–JFK donne les horaires, sans émission", async () => {
  const turns = await converse(["vols directs CDG–JFK le 15 janvier"], {
    searchFlights: async (query) => ({
      ok: true,
      source: "inject",
      flights: [
        flight({
          flightNumber: "AF6",
          from: "CDG",
          to: "JFK",
          departLocal: `${query.date}T10:30`,
          arriveLocal: `${query.date}T13:05`,
        }),
      ],
    }),
  });
  clean(turns[0].turn.text);
  assert.match(turns[0].turn.text, /CDG → JFK|Paris → New York|CDG → New York|JFK/);
  assert.match(turns[0].turn.text, /AF6/);
  assert.equal(turns[0].proposal?.payload?.reservation, undefined);
  assert.equal(turns[0].brief?.flightPick?.roundTrip, false);
});

test("choix d’un vol : proposition agence, aucun paiement ni émission", async () => {
  const turns = await converse(["Il me faut un vol Paris Miami départ demain", "la 2"], { searchFlights });
  clean(turns[1].turn.text);
  assert.match(turns[1].turn.text, /AF92/);
  assert.match(turns[1].turn.text, /finalise et confirme/);
  assert.equal(turns[1].proposal?.kind, "commercial");
  assert.equal(turns[1].proposal?.payload?.paiement, false);
  assert.equal(turns[1].proposal?.payload?.reservation, false);
  assert.equal(turns[1].proposal?.payload?.emission, false);
});

test("prix hôtel : tarifs et avantages Travel BA, sans nom de fournisseur", async () => {
  const turns = await converse(["Quel tarif pour l’hôtel Bristol à Paris du 12 au 15 janvier, 2 adultes ?"], {
    searchHotels,
  });
  clean(turns[0].turn.text);
  assert.match(turns[0].turn.text, /\*Le Bristol\* — Paris/);
  assert.match(turns[0].turn.text, /1 chambre, 2 adultes/);
  assert.match(turns[0].turn.text, /\*1\. /);
  assert.match(turns[0].turn.text, /1 240|3 720/);
  assert.match(turns[0].turn.text, /_Inclus avec Travel BA :_/);
  assert.match(turns[0].turn.text, /Petit-déjeuner/);
  assert.match(turns[0].turn.text, /Crédit hôtel/);
  assert.match(turns[0].turn.text, /Surclassement/);
  assert.match(turns[0].turn.text, /disponibilité sur l’une de ces catégories/);
  assert.match(turns[0].turn.text, /\n\n/);
  assert.equal(turns[0].proposal, null);
});

test("hôtel indisponible ou API en échec : aucun prix inventé", async () => {
  const empty = await converse(["Quel tarif pour l’hôtel Inconnu à Paris du 12 au 15 janvier ?"], { searchHotels });
  clean(empty[0].turn.text);
  assert.match(empty[0].turn.text, /pas de disponibilité/i);
  assert.match(empty[0].turn.text, /conseiller Travel BA/);
  assert.equal(/\d[\d\s]*€/.test(empty[0].turn.text), false);
  assert.equal(empty[0].proposal?.payload?.reservation, false);
  assert.equal(empty[0].proposal?.payload?.paiement, false);

  const failed = await converse(["Quel tarif pour l’hôtel Bristol à Paris du 12 au 15 janvier ?"], {
    searchHotels: searchHotelsFail,
  });
  clean(failed[0].turn.text);
  assert.match(failed[0].turn.text, /pas de disponibilité|conseiller Travel BA/i);
  assert.equal(/\d[\d\s]*€/.test(failed[0].turn.text), false);
});

test("choix d’hôtel : l’équipe finalise, rien n’est réservé", async () => {
  const turns = await converse(
    ["Quel tarif pour l’hôtel Bristol à Paris du 12 au 15 janvier, 2 adultes ?", "la 1"],
    { searchHotels }
  );
  clean(turns[1].turn.text);
  assert.match(turns[1].turn.text, /finalise votre réservation/);
  assert.match(turns[1].turn.text, /Rien n’est encore réservé/);
  assert.equal(turns[1].proposal?.payload?.reservation, false);
  assert.equal(turns[1].proposal?.payload?.paiement, false);
});

test("les outils moteur lisent vols et hôtels, sans geste humain", async () => {
  assert.equal(conciergeTool("recherche_vols")?.autonomy, "search");
  assert.equal(conciergeTool("recherche_hotels")?.autonomy, "search");
  assert.equal(conciergeToolNeedsHuman("recherche_vols"), false);
  assert.equal(conciergeToolNeedsHuman("recherche_hotels"), false);

  const engine = await runConciergeEngine({
    message: "Quels sont les vols Paris Miami demain ?",
    dossier: dossier(),
    now: NOW,
    searchFlights,
    searchHotels,
    generate: async ({ tools }) => {
      const vols = await tools.recherche_vols({
        origine: "Paris",
        destination: "Miami",
        date: "2026-12-28",
        directs: true,
      });
      return { text: vols.dit };
    },
  });
  assert.match(engine.reply, /AF90/);
  assert.match(engine.corpus, /\*Vols directs Paris → Miami\*/);
  assert.equal(engine.tools.includes("recherche_vols"), true);
  clean(`${engine.reply}\nLe Concierge - Travel BA`);

  const hotel = await runConciergeEngine({
    message: "Tarif Bristol Paris du 12 au 15 janvier",
    dossier: dossier(),
    now: NOW,
    searchHotels,
    generate: async ({ tools }) => {
      const found = await tools.recherche_hotels({
        hotel: "Bristol",
        ville: "Paris",
        arrivee: "2027-01-12",
        depart: "2027-01-15",
        adultes: 2,
      });
      return { text: found.dit };
    },
  });
  assert.match(hotel.reply, /Le Bristol/);
  assert.match(hotel.reply, /Petit-déjeuner/);
  assert.equal(hotel.tools.includes("recherche_hotels"), true);
  clean(`${hotel.reply}\nLe Concierge - Travel BA`);
});

test("les horaires AeroAPI restent sans tarif, les offres hôtel gardent le montant proposé", () => {
  const aero = parseAeroSchedules(
    {
      scheduled: [
        {
          ident_iata: "AF90",
          operator_iata: "AF",
          origin_iata: "CDG",
          destination_iata: "MIA",
          scheduled_out: "2026-12-28T09:20:00Z",
          scheduled_in: "2026-12-28T19:35:00Z",
        },
      ],
    },
    "economy"
  );
  assert.equal(aero[0]?.flightNumber, "AF90");
  assert.equal(aero[0]?.fare, null);

  const offers: HotelOffer[] = [
    {
      account: "little_emperors",
      hotelName: "Le Bristol",
      city: "Paris",
      roomLabel: "Deluxe",
      proposed: 3720,
      currency: "EUR",
      benefits: ["Daily breakfast", "Hotel credit", "Upgrade at time of check in (subject to availability)"],
      freeCancellation: true,
      cancellation: "Free cancellation",
      net: 10,
    },
  ];
  const hotels = hotelOptionsFromOffers(offers, "2027-01-12", "2027-01-15");
  assert.equal(hotels[0]?.total, 3720);
  assert.equal(hotels[0]?.perNight, 1240);
  assert.ok(hotels[0]?.benefits.some((line) => /petit-déjeuner/i.test(line)));
});
