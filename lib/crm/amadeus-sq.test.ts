import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { alignTicketParty } from "./household";
import { mergeExtractItems } from "./item-match";
import { guardAutoFlightTravelers, passengerIsTariffNoise } from "./ticket-party";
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
    assert.equal(flight?.details?.ticket_count, 1);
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
    assert.equal(card.details?.ticket_count, 4);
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
