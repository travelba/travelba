import assert from "node:assert/strict";
import test from "node:test";
import { ticketTravelerFaces } from "./document-passengers";
import {
  flightPartySourcesFromExtract,
  flightPassengerDetails,
  missingFlightTicketNames,
  withFlightPartyPassengers,
} from "./flight-party";
import type { MatchableItem } from "./item-match";

const outbound: MatchableItem = {
  kind: "flight",
  confirmation_ref: "X453NW",
  start_at: "2026-12-15T13:10:00",
  title: "Paris → Cancún",
  details: {
    airline: "Air France",
    flight_number: "AF650",
    from: "CDG",
    to: "CUN",
    cabin: "Economy",
    pnr: "X453NW",
    passengers: [{ first_name: "Eden", last_name: "Boukris" }],
    ticket_count: 1,
  },
};

function mail(first: string, flight = "AF650", from = "CDG", to = "CUN", start = "2026-12-15T13:10:00") {
  return {
    travelers: [{ first_name: first, last_name: "Boukris" }],
    items: [
      {
        kind: "flight",
        confirmation_ref: "X453NW",
        start_at: start,
        details: { flight_number: flight, from, to, pnr: "X453NW", cabin: "Economy" },
      },
    ],
  };
}

const travelers = ["Benjamin", "Victoria", "Eden", "Eliott"].map((first) => ({
  first_name: first,
  last_name: "Boukris",
}));

test("les billets du même vol s’ajoutent à la carte, avec la classe", () => {
  const sources = ["Eden", "Victoria", "Eliott", "Benjamin"].flatMap((first) => flightPartySourcesFromExtract(mail(first)));
  const details = flightPassengerDetails(outbound, sources);
  const faces = ticketTravelerFaces(details);
  assert.deepEqual(
    faces.map((person) => person.name),
    ["Eden Boukris", "Victoria Boukris", "Eliott Boukris", "Benjamin Boukris"]
  );
  assert.equal(faces.every((person) => person.detail === "Economy"), true);
  assert.deepEqual(missingFlightTicketNames(travelers, (details.passengers as { first_name: string; last_name: string }[]) || []), []);
  assert.equal(details.ticket_count, 1);
});

test("un passager du dossier sans billet pour ce vol n’est pas affiché comme présent", () => {
  const sources = flightPartySourcesFromExtract(mail("Eden"));
  const details = flightPassengerDetails(outbound, sources);
  const faces = ticketTravelerFaces(details);
  assert.deepEqual(faces.map((person) => person.name), ["Eden Boukris"]);
  assert.deepEqual(missingFlightTicketNames(travelers, (details.passengers as { first_name: string; last_name: string }[]) || []), [
    "Benjamin Boukris",
    "Victoria Boukris",
    "Eliott Boukris",
  ]);
});

test("le retour et un autre PNR ne prennent pas les passagers de l’aller", () => {
  const sources = flightPartySourcesFromExtract(mail("Victoria"));
  const retour: MatchableItem = {
    ...outbound,
    start_at: "2026-12-28T21:00:00",
    details: { ...outbound.details, flight_number: "AF651", from: "CUN", to: "CDG", passengers: [{ first_name: "Eden", last_name: "Boukris" }] },
  };
  const other: MatchableItem = {
    ...outbound,
    confirmation_ref: "ZZZZZZ",
    details: { ...outbound.details, pnr: "ZZZZZZ", passengers: [{ first_name: "Eden", last_name: "Boukris" }] },
  };
  assert.equal(ticketTravelerFaces(flightPassengerDetails(retour, sources)).some((person) => person.name.startsWith("Victoria")), false);
  assert.equal(ticketTravelerFaces(flightPassengerDetails(other, sources)).some((person) => person.name.startsWith("Victoria")), false);
  const returnMail = flightPartySourcesFromExtract(mail("Victoria", "651", "CUN", "CDG", "2026-12-28T21:00:00"));
  const back = ticketTravelerFaces(flightPassengerDetails(retour, returnMail));
  assert.equal(back.some((person) => person.name.startsWith("Victoria")), true);
  assert.equal(back.find((person) => person.name.startsWith("Victoria"))?.detail, "Economy");
});

test("le siège et le numéro de billet restent sur la personne qui les a", () => {
  const sources = flightPartySourcesFromExtract({
    travelers: [{ first_name: "Victoria", last_name: "Boukris", ticket_number: "0572123456789", seat: "14A" }],
    items: [
      {
        kind: "flight",
        confirmation_ref: "X453NW",
        start_at: "2026-12-15T13:10:00",
        details: { flight_number: "AF650", from: "CDG", to: "CUN", pnr: "X453NW", cabin: "Economy" },
      },
    ],
  });
  const shown = withFlightPartyPassengers([outbound], sources)[0];
  const faces = ticketTravelerFaces(shown?.details);
  assert.equal(faces.find((person) => person.name.startsWith("Eden"))?.detail, "Economy");
  assert.equal(faces.find((person) => person.name.startsWith("Victoria"))?.detail, "14A · Economy · 0572123456789");
});

test("une liste de passagers déjà révisée n’est pas rouverte par un ancien mail", () => {
  const revised: MatchableItem = {
    ...outbound,
    details: {
      ...outbound.details,
      passengers_revised: true,
      passengers: [{ first_name: "Eden", last_name: "Boukris" }],
    },
  };
  const faces = ticketTravelerFaces(flightPassengerDetails(revised, flightPartySourcesFromExtract(mail("Benjamin"))));
  assert.deepEqual(faces.map((person) => person.name), ["Eden Boukris"]);
});
