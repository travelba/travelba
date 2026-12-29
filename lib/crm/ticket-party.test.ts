import assert from "node:assert/strict";
import test from "node:test";
import { parseTicketPassengers } from "./ingest-parse";
import { guardAutoFlightTravelers, passengerIsFareMention, passengerIsTariffNoise } from "./ticket-party";

test("une mention tarifaire n’est pas un passager, à la lecture comme à l’import", () => {
  assert.equal(passengerIsFareMention({ first_name: "Penalties", last_name: "Apply" }), true);
  assert.equal(passengerIsFareMention({ first_name: "Non-Endo", last_name: "Nonref" }), true);
  assert.equal(passengerIsFareMention({ first_name: "Penalties Apply", last_name: "Non-Endo" }), true);
  assert.equal(passengerIsFareMention({ first_name: "Yuki", last_name: "Endo" }), false);
  assert.equal(parseTicketPassengers("PENALTIES/APPLY NON-ENDO/NONREF").length, 0);
  assert.equal(parseTicketPassengers("PENALTY NO SHOW RULESAPPLY/NONENDO").length, 0);
  assert.equal(parseTicketPassengers("FARE/RULES").length, 0);
  assert.equal(parseTicketPassengers("NON/REFUNDABLE").length, 0);
  assert.equal(parseTicketPassengers("MARTIN/LEA MRS").length, 1);
  assert.equal(passengerIsTariffNoise({ first_name: "Madame", last_name: "Benillouche" }), true);
  assert.equal(passengerIsTariffNoise({ first_name: "Saver", last_name: "End" }), true);
  assert.equal(passengerIsTariffNoise({ first_name: "Flex", last_name: "Basic" }), true);
  assert.equal(passengerIsTariffNoise({ first_name: "Lea", last_name: "Martin" }), false);
  assert.equal(parseTicketPassengers("Chère Madame Benillouche").length, 0);
  assert.equal(parseTicketPassengers("SAVER/END").length, 0);
  const guarded = guardAutoFlightTravelers({
    items: [
      {
        kind: "flight",
        details: {
          passengers: [
            { first_name: "Penalties", last_name: "Apply" },
            { first_name: "Non-Endo", last_name: "Nonref" },
            { first_name: "Inès", last_name: "Morel" },
          ],
        },
      },
    ],
  });
  assert.deepEqual(guarded.record, [{ first_name: "Inès", last_name: "Morel" }]);
  assert.equal(guarded.held.length, 0);
  const passengers = (guarded.extract.items?.[0]?.details as { passengers?: { last_name?: string }[] } | undefined)
    ?.passengers;
  assert.deepEqual(passengers?.map((row) => row.last_name), ["Morel"]);
});

test("un passager au nom d’usage n’est pas marqué billet absent", () => {
  const guarded = guardAutoFlightTravelers({
    travelers: [{ first_name: "Lisa Sabine", last_name: "Garnek", usage_name: "Albilia" }],
    items: [
      {
        kind: "flight",
        confirmation_ref: "T8TNGL",
        details: {
          flight_number: "TO 3458",
          pnr: "T8TNGL",
          passengers: [
            { first_name: "Lisa Sabine", last_name: "Albilia", ticket_number: "0572123456789" },
            { first_name: "Lisa Sabine", last_name: "Garnek", usage_name: "Albilia" },
          ],
        },
      },
    ],
  });
  assert.equal(guarded.held.some((line) => line.includes("billet absent")), false);
  assert.equal(
    guarded.record.some((person) => person.last_name === "Albilia" || person.last_name === "Garnek"),
    true
  );
});
