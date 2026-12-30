import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { alignTicketParty } from "./household";
import { mergeExtractItems } from "./item-match";
import { guardAutoFlightTravelers, passengerIsTariffNoise, preferFullPassengerNames } from "./ticket-party";
import { parsedItemsFromText, parseTicketPassengers } from "./ingest-parse";

function receipt(person: string, ticket: string, baggage: string, extra = "") {
  return `
Reçu de Billet Electronique
Référence du dossier XTP3WO
Mercredi 25 février 2027
Singapore Airlines SQ 336 (Opéré Par Singapore Airlines, SQ)
25 février 23:55 Changi Singapour, terminal 3
Départ
26 février 06:00 Paris Charles de Gaulle, terminal 1
Arrivée
Durée du vol 14h05
Economique (Y) Classe
Bagages autorisés ${baggage}
${person} ${ticket} Ns ${baggage === "25K" ? "25K" : baggage}
Référence du dossier compagnie SQ/XTP3WO
Compagnie émettrice : SINGAPORE AIRLINES
Calcul du tarif SIN SQ PAR
YR 12.40 EUR
Tarif USD 10.00
${extra}
`;
}

const INFANT = receipt("BOUGANIM/NOA (INF)", "618-9020220481", "10K", "CANCELLATION/CHECK FARE RULE\nDTE/CHANGE REROUTE");
const YONI = receipt("BOUGANIM/YONI", "618-9020220482", "25K");
const ELON = receipt("BOUGANIM/ELON", "618-9020220483", "25K");
const SARAH = receipt("NIZARD/SARAH", "618-9020220484", "25K");

describe("reçus Amadeus Singapore SQ 336", () => {
  it("lit le billet bébé, Changi, les bagages et la durée", () => {
    const parsed = parsedItemsFromText(INFANT);
    const flight = parsed.items.find((item) => item.kind === "flight");
    assert.ok(flight);
    assert.equal(flight?.details?.from, "SIN");
    assert.equal(flight?.details?.to, "CDG");
    assert.equal(flight?.details?.city_from, "Singapour");
    assert.equal(flight?.title, "Singapour → Paris");
    assert.equal(String(flight?.title).startsWith("→"), false);
    assert.equal(flight?.details?.needs_review, undefined);
    assert.equal(flight?.details?.duration, "14h05");
    assert.equal(flight?.details?.baggage, "10K");
    assert.equal(flight?.details?.document_currency, "EUR");
    assert.notEqual(flight?.details?.document_currency, "USD");
    const infant = parsed.travelers.find((row) => row.first_name === "Noa");
    assert.equal(infant?.last_name, "Bouganim");
    assert.equal((infant as { ticket_number?: string })?.ticket_number, "6189020220481");
    assert.equal((infant as { baggage?: string })?.baggage, "10K");
    const passengers = flight?.details?.passengers as { ticket_number?: string; baggage?: string }[];
    assert.equal(passengers[0]?.ticket_number, "6189020220481");
    assert.deepEqual(flight?.details?.ticket_numbers, ["6189020220481"]);
    assert.equal(flight?.details?.ticket_count, undefined);
    const guarded = guardAutoFlightTravelers(parsed);
    assert.equal(guarded.held.some((line) => /billet absent/i.test(line)), false);
    assert.equal(guarded.record.some((row) => row.first_name === "Noa"), true);
  });

  it("écarte les mentions tarifaires Cancellation Check et Dte Change", () => {
    assert.equal(
      passengerIsTariffNoise({ first_name: "Check Fare", last_name: "Cancellation Rule" }),
      true
    );
    assert.equal(passengerIsTariffNoise({ first_name: "Change Reroute", last_name: "Dte" }), true);
    assert.equal(passengerIsTariffNoise({ first_name: "Yuki", last_name: "Endo" }), false);
    const people = parseTicketPassengers(INFANT);
    assert.equal(people.some((row) => /check|change|dte|cancellation/i.test(row.first_name)), false);
    assert.equal(people.some((row) => row.first_name === "Noa"), true);
  });

  it("fusionne les quatre billets sans tronquer les prénoms ni la devise", () => {
    const merged = mergeExtractItems(
      [YONI, INFANT, ELON, SARAH].flatMap((text) => parsedItemsFromText(text).items)
    );
    assert.equal(merged.length, 1);
    const card = merged[0];
    assert.equal(card.title, "Singapour → Paris");
    assert.equal(String(card.title).startsWith("→"), false);
    assert.equal(card.details?.document_currency, "EUR");
    assert.equal(card.details?.duration, "14h05");
    assert.match(String(card.details?.baggage), /25K/);
    assert.match(String(card.details?.baggage), /10K/);
    const passengers = card.details?.passengers as {
      first_name: string;
      last_name: string;
      ticket_number?: string;
    }[];
    assert.equal(passengers.length, 4);
    assert.equal(card.details?.ticket_count, undefined);
    const party = alignTicketParty(
      passengers,
      { first_name: "Sarah", last_name: "Nizard" },
      [
        { id: "yoni", first_name: "Yoni Yonathan Jacob", last_name: "Bouganim" },
        { id: "noa", first_name: "Noa Rachel", last_name: "Bouganim" },
        { id: "elon", first_name: "Elon Avraham Moshe", last_name: "Bouganim" },
      ]
    );
    const byLast = (last: string, first: string) =>
      party.passengers.find((row) => row.last_name === last && String(row.first_name).startsWith(first));
    assert.equal(byLast("Bouganim", "Yoni")?.first_name, "Yoni Yonathan Jacob");
    assert.equal(byLast("Bouganim", "Noa")?.first_name, "Noa Rachel");
    assert.equal(byLast("Bouganim", "Elon")?.first_name, "Elon Avraham Moshe");
    assert.equal(byLast("Nizard", "Sarah")?.first_name, "Sarah");
    assert.deepEqual(party.party_keys.sort(), ["companion:elon", "companion:noa", "companion:yoni", "holder"].sort());
  });
});

function multilineReceipt(opts: {
  slash: string;
  given: string;
  ticket: string;
  baggage: string;
  status: string;
  role: "INF" | "ADT" | "CHD";
}) {
  const display = opts.role === "INF" ? `${opts.given}(${opts.role})` : `Mr ${opts.given}(${opts.role})`;
  return `
Votre reçu de billet électronique : ${opts.slash} 25FEB2027 SINGAPORE PARIS

Reçu de Billet Electronique

Reference du dossier

XTP3WO

Passager

Numéro de billet

Compagnie émettrice

${display}

${opts.ticket}

Singapore Airlines

Itinéraire

Thursday 25

February

2027

Check-in

Singapore Airlines SQ 336

(Opéré Par Singapore Airlines, SQ)

Départ

25 February

00:25

CHANGI SINGAPOUR

Terminal : 3

Arrivée

25 February

07:30

CHARLES-DE-GAULLE PARIS

Terminal : 1 - Aerogare 1

Durée

14:05h (Sans escale)

Distance de vol

10,720 km

Classe

Economique (Q)

Statut de réservation

${opts.status}

Equipement

Boeing 777-300er

Bagages autorisés

${opts.baggage} pour  ${opts.given}

Référence du dossier compagnie

SQ/XTP3WO

Reçu de paiement

Numéro de billet

: ${opts.ticket}

${display}

date d'émission: 17Dec26

Calcul du tarif

:

SIN SQ PAR M/IT END

YR 12.40 EUR
`;
}

const MULTILINE = [
  multilineReceipt({
    slash: "BOUGANIM/NOA",
    given: "Noa Bouganim",
    ticket: "618-9020220481",
    baggage: "10K",
    status: "Ns",
    role: "INF",
  }),
  multilineReceipt({
    slash: "BOUGANIM/YONI",
    given: "Yoni Bouganim",
    ticket: "618-9020220482",
    baggage: "25K",
    status: "Confirmé",
    role: "ADT",
  }),
  multilineReceipt({
    slash: "BOUGANIM/ELON",
    given: "Elon Bouganim",
    ticket: "618-9020220483",
    baggage: "25K",
    status: "Confirmé",
    role: "ADT",
  }),
  multilineReceipt({
    slash: "NIZARD/SARAH",
    given: "Sarah Nizard",
    ticket: "618-9020220484",
    baggage: "25K",
    status: "Confirmé",
    role: "CHD",
  }),
];

describe("reçus Amadeus multilignes", () => {
  it("lit le bébé Ns, Changi, le terminal d’arrivée et la durée 14h05", () => {
    const parsed = parsedItemsFromText(MULTILINE[0]);
    const flight = parsed.items.find((item) => item.kind === "flight");
    assert.ok(flight);
    assert.equal(flight?.details?.from, "SIN");
    assert.equal(flight?.details?.to, "CDG");
    assert.equal(flight?.details?.city_from, "Singapour");
    assert.equal(flight?.details?.city_to, "Paris");
    assert.equal(flight?.title, "Singapour → Paris");
    assert.equal(flight?.start_at, "2027-02-25T00:25:00");
    assert.equal(flight?.end_at, "2027-02-25T07:30:00");
    assert.equal(flight?.details?.terminal, "3");
    assert.equal(flight?.details?.arrival_terminal, "1");
    assert.equal(flight?.details?.flight_number, "SQ 336");
    assert.equal(flight?.details?.airline, "Singapore Airlines");
    assert.equal(flight?.details?.aircraft, "Boeing 777-300er");
    assert.equal(flight?.details?.nonstop, true);
    assert.equal(flight?.details?.duration, "14h05");
    assert.equal(flight?.details?.baggage, "10K");
    assert.equal(flight?.confirmation_ref, "XTP3WO");
    assert.equal(flight?.details?.pnr, "XTP3WO");
    assert.equal(flight?.details?.needs_review, undefined);
    assert.equal(parsed.travelers.length, 1);
    const infant = parsed.travelers.find((row) => row.first_name === "Noa");
    assert.equal(infant?.last_name, "Bouganim");
    assert.equal((infant as { ticket_number?: string })?.ticket_number, "6189020220481");
    assert.equal((infant as { baggage?: string })?.baggage, "10K");
    assert.deepEqual(flight?.details?.ticket_numbers, ["6189020220481"]);
    assert.equal(flight?.details?.ticket_count, undefined);
  });

  it("fusionne les quatre reçus multilignes sur une carte, sans perdre de billet", () => {
    const merged = mergeExtractItems(MULTILINE.flatMap((text) => parsedItemsFromText(text).items));
    assert.equal(merged.length, 1);
    const card = merged[0];
    assert.equal(card.title, "Singapour → Paris");
    assert.equal(card.details?.from, "SIN");
    assert.equal(card.details?.to, "CDG");
    assert.equal(card.details?.needs_review, undefined);
    assert.equal(card.details?.duration, "14h05");
    assert.match(String(card.details?.baggage), /10K/);
    assert.match(String(card.details?.baggage), /25K/);
    const numbers = card.details?.ticket_numbers as string[];
    assert.equal(numbers.length, 4);
    assert.equal(card.details?.ticket_count, undefined);
    assert.deepEqual(
      [...numbers].sort(),
      ["6189020220481", "6189020220482", "6189020220483", "6189020220484"].sort()
    );
  });

  it("lit Paris → Marrakech et garde les deux prénoms de Baraban", () => {
    const text = `
Votre reçu de billet électronique : BARABAN/GREGORY JULES 15MAR2027 PARIS MARRAKECH

Reçu de Billet Electronique

Reference du dossier

ZQ28K6

Passager

Numéro de billet

Compagnie émettrice

Mr Gregory Jules Baraban

147-0000004535

Royal Air Maroc

Itinéraire

Monday 15

March

2027

Royal Air Maroc AT 641

(Opéré Par Royal Air Maroc, AT)

Départ

15 March

06:15

ORLY PARIS

Terminal : 4 - Orly 4

Arrivée

15 March

08:35

MÉNARA MARRAKECH

Terminal : 1

Durée

03:20h (Sans escale)

Classe

Affaires (I)

Equipement

Boeing 737-800 (winglets)

Bagages autorisés

2PC pour Mr Gregory Jules Baraban

Référence du dossier compagnie

AT/ZQ28K6

Reçu de paiement

Numéro de billet

: 147-0000004535

Mr Gregory Jules Baraban(ADT)

Calcul du tarif

:

PAR AT RAK667.38NUC667.38END
`;
    const parsed = parsedItemsFromText(text);
    const flight = parsed.items.find((item) => item.kind === "flight");
    assert.ok(flight);
    assert.equal(flight?.title, "Paris → Marrakech");
    assert.equal(flight?.details?.from, "ORY");
    assert.equal(flight?.details?.to, "RAK");
    assert.equal(flight?.details?.city_from, "Paris");
    assert.equal(flight?.details?.city_to, "Marrakech");
    assert.equal(flight?.start_at, "2027-03-15T06:15:00");
    assert.equal(flight?.end_at, "2027-03-15T08:35:00");
    assert.equal(flight?.details?.terminal, "4");
    assert.equal(flight?.details?.arrival_terminal, "1");
    assert.equal(flight?.details?.flight_number, "AT 641");
    assert.equal(flight?.details?.duration, "3h20");
    assert.equal(flight?.details?.aircraft, "Boeing 737-800 (winglets)");
    assert.equal(flight?.details?.needs_review, undefined);
    assert.equal(String(flight?.title).includes("→"), true);
    assert.equal(parsed.travelers.length, 1);
    const person = parsed.travelers.find((row) => row.last_name === "Baraban");
    assert.equal(person?.first_name, "Gregory Jules");
    assert.equal(parsed.travelers.some((row) => row.last_name === "Jules"), false);
    assert.equal((person as { ticket_number?: string })?.ticket_number, "1470000004535");
    const repaired = preferFullPassengerNames([
      { first_name: "Gregory", last_name: "Jules", ticket_number: "1470000004535" },
      { first_name: "Gregory Jules", last_name: "Baraban" },
    ]);
    assert.equal(repaired.length, 1);
    assert.equal(repaired[0]?.last_name, "Baraban");
    assert.equal(repaired[0]?.first_name, "Gregory Jules");
    assert.equal(repaired[0]?.ticket_number, "1470000004535");
  });
});

describe("SIN déduit", () => {
  it("déduit SIN depuis le calcul tarifaire quand la ville n’a pas de code", () => {
    const text = INFANT.replace("Changi Singapour, terminal 3", "Terminal 3");
    const parsed = parsedItemsFromText(text);
    const flight = parsed.items[0];
    assert.equal(flight?.details?.from, "SIN");
    assert.equal(flight?.details?.city_from, "Singapour");
    assert.equal(flight?.details?.needs_review, undefined);
    assert.equal(flight?.title, "Singapour → Paris");
  });
});
