import assert from "node:assert/strict";
import { test } from "node:test";
import { flightTicketLabel, ticketFallbackPlace, ticketPassengerName } from "./ticket-passenger";

const TRAVELERS = [
  { firstName: "David", lastName: "Berda" },
  { firstName: "Sandra", lastName: "Azoura" },
  { firstName: "Jodie", lastName: "Berda" },
  { firstName: "Lony", lastName: "Berda" },
];

test("le nom de fichier identifie un seul passager parmi les voyageurs", () => {
  assert.equal(
    ticketPassengerName({
      fileName: "Billet_VN_YUFJRV_David_Berda.pdf",
      travelers: TRAVELERS,
    }),
    "David Berda"
  );
  assert.equal(
    ticketPassengerName({
      fileName: "Votre reçu de billet électronique  BERDASANDRA 17DEC2026 PARIS HO CHI MINH CITY.pdf",
      travelers: [
        { firstName: "David", lastName: "Berda" },
        { firstName: "Sandra", lastName: "Berda" },
      ],
    }),
    "Sandra Berda"
  );
});

test("un prénom seul sur la fiche ne masque pas le passager nommé dans le fichier", () => {
  assert.equal(
    ticketPassengerName({
      fileName: "Billet_VN_Camille_Martin.pdf",
      travelers: [{ firstName: "Camille", lastName: "" }],
      cardPassengers: [
        { first_name: "Camille", last_name: "Martin" },
        { first_name: "Lea", last_name: "Martin" },
      ],
    }),
    "Camille Martin"
  );
});

test("un nom de famille partagé ne suffit pas à choisir le passager", () => {
  assert.equal(
    ticketPassengerName({
      fileName: "Billet_VN_YUFJRV.pdf",
      travelers: TRAVELERS,
      cardPassengers: TRAVELERS.map((row) => ({ first_name: row.firstName, last_name: row.lastName })),
    }),
    ""
  );
});

test("le repli train_billet n’écrit plus Place : billet", () => {
  assert.equal(ticketFallbackPlace({ passenger: "David Berda", place: "billet" }), "David Berda");
  assert.equal(ticketFallbackPlace({ seat: "12A", pnr: "YUFJRV" }), "12A");
  assert.equal(ticketFallbackPlace({ pnr: "YUFJRV" }), "YUFJRV");
  assert.equal(ticketFallbackPlace({ place: "billet" }), "indiqué sur le billet");
  assert.equal(flightTicketLabel({ flight: "8087", airline: "Vietnam Airlines" }), "vol 8087");
});
