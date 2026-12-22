import assert from "node:assert/strict";
import test from "node:test";
import {
  bookingCardValidity,
  cardTransactionRules,
  manualStayCardBody,
  manualStayCardDraft,
  sameCardNameCount,
  stayCardCanBeShared,
  stayCardIsManual,
} from "./manual-stay-card";
import { PLIANT_SINGLE_USE } from "./pliant-controls";

test("carte manuelle : plafond reçu, usage unique, aucun blocage", () => {
  const body = manualStayCardBody({
    firstName: "Camille",
    lastName: "Martin",
    limitCents: 150050,
    validFrom: "2026-10-04",
    validTo: "2026-10-12",
    organizationId: "org",
  });
  assert.equal(body.label, "Camille Martin");
  assert.equal(body.customFirstName, "Camille");
  assert.equal(body.customLastName, "Martin");
  assert.deepEqual(body.limit, { value: 150050, currency: "EUR" });
  assert.deepEqual(body.transactionLimit, { value: 150050, currency: "EUR" });
  assert.equal(body.limitRenewFrequency, "TOTAL");
  assert.equal(Object.hasOwn(body, "maxTransactionCount"), false);
  assert.equal(body.validTimezone, "Europe/Paris");
  assert.equal(body.cardConfig, PLIANT_SINGLE_USE);
  assert.equal(body.label.length <= 40, true);
  assert.equal(Object.hasOwn(body, "cardControls"), false);
});

test("carte manuelle : le montant par achat reste sous le plafond, le nombre est envoyé", () => {
  const over = cardTransactionRules({ limitCents: 10000, transactionAmount: "200" });
  assert.equal("error" in over, true);
  const missing = cardTransactionRules({ limitCents: 50000, transactionAmount: "" });
  assert.equal("error" in missing, true);
  const ready = manualStayCardDraft({
    amount: "500",
    firstName: "Camille",
    lastName: "Martin",
    validFrom: "2026-10-04",
    validTo: "2026-10-12",
    organizationId: "org",
    transactionAmount: "200",
    transactionCount: "3",
  });
  if (!("body" in ready)) {
    assert.fail(ready.error);
    return;
  }
  assert.equal(ready.body.limit.value, 50000);
  assert.equal(ready.body.transactionLimit.value, 20000);
  assert.equal(ready.body.cardConfig, "PLIANT_VIRTUAL");
  assert.equal(ready.body.maxTransactionCount, 3);
  assert.equal(ready.body.transactionLimit.value <= ready.body.limit.value, true);
  const blankCount = manualStayCardDraft({
    amount: "500",
    firstName: "Camille",
    lastName: "Martin",
    validFrom: "2026-10-04",
    validTo: "2026-10-12",
    organizationId: "org",
    transactionAmount: "200",
    transactionCount: "",
  });
  if (!("body" in blankCount)) {
    assert.fail(blankCount.error);
    return;
  }
  assert.equal(Object.hasOwn(blankCount.body, "maxTransactionCount"), false);
  assert.equal(blankCount.body.transactionLimit.value, 20000);
});

test("carte manuelle : la désignation interne remplace le libellé du nom", () => {
  const named = manualStayCardBody({
    firstName: "Camille",
    lastName: "Martin",
    limitCents: 10000,
    validFrom: "2026-10-04",
    validTo: "2026-10-12",
    organizationId: "org",
    designation: "  Hôtel Milan  ",
  });
  assert.equal(named.label, "Martin – Hotel Milan");
  assert.equal(named.purpose, "Martin – Hotel Milan");
  assert.equal(named.customFirstName, "Camille");
  assert.equal(named.customLastName, "Martin");
  assert.equal(named.customFirstName.includes("Milan"), false);
  const blank = manualStayCardDraft({
    amount: "100",
    firstName: "Camille",
    lastName: "Martin",
    validFrom: "2026-10-04",
    validTo: "2026-10-12",
    organizationId: "org",
    designation: "   ",
  });
  if (!("body" in blank)) {
    assert.fail(blank.error);
    return;
  }
  assert.equal(blank.body.label, "Camille Martin");
  const long = manualStayCardBody({
    firstName: "Camille",
    lastName: "Martin",
    limitCents: 100,
    validFrom: "2026-10-04",
    validTo: "2026-10-04",
    organizationId: "org",
    designation: "Séjour d’été " + "x".repeat(40),
  });
  assert.equal(long.label.length, 40);
  assert.equal(long.label.startsWith("Martin – "), true);
  assert.equal(long.purpose.startsWith("Martin – Sejour"), true);
  assert.equal(long.purpose.length <= 200, true);
});

test("carte manuelle : le libellé tient dans quarante caractères", () => {
  const body = manualStayCardBody({
    firstName: "A".repeat(30),
    lastName: "B".repeat(30),
    limitCents: 100,
    validFrom: "2026-10-04",
    validTo: "2026-10-04",
    organizationId: "org",
  });
  assert.equal(body.label.length, 40);
  assert.equal(body.customFirstName.length <= 50, true);
  assert.equal(body.customLastName.length <= 50, true);
});

test("carte manuelle : montant et nom obligatoires", () => {
  const base = { validFrom: "2026-10-04", validTo: "2026-10-07", organizationId: "org" };
  assert.equal("error" in manualStayCardDraft({ ...base, amount: "0", firstName: "Camille", lastName: "Martin" }), true);
  assert.equal("error" in manualStayCardDraft({ ...base, amount: "1 500,50", firstName: " ", lastName: "Martin" }), true);
  const ready = manualStayCardDraft({ ...base, amount: "1 500,50", firstName: " Camille ", lastName: " Martin " });
  if (!("body" in ready)) {
    assert.fail(ready.error);
    return;
  }
  assert.equal(ready.body.limit.value, 150050);
  assert.equal(ready.body.customFirstName, "Camille");
  assert.equal(ready.body.customLastName, "Martin");
});

test("une deuxième carte au même nom porte un numéro", () => {
  const count = sameCardNameCount(
    [
      { firstName: "Camille", lastName: "Martin" },
      { firstName: " camille ", lastName: "martin" },
    ],
    "Camille",
    "Martin"
  );
  assert.equal(count, 2);
  const body = manualStayCardBody({
    firstName: "Camille",
    lastName: "Martin",
    limitCents: 10000,
    validFrom: "2026-10-04",
    validTo: "2026-11-07",
    organizationId: "org",
    existingCards: count,
  });
  assert.equal(body.label, "Camille Martin 3");
  assert.equal(bookingCardValidity("2026-10-04", "2026-11-04").validTo, "2026-11-07");
  assert.equal(bookingCardValidity("2026-10-04", null).validTo, "2027-01-02");
});

test("carte manuelle : un séjour passé garde une fin après aujourd’hui", () => {
  const past = bookingCardValidity("2026-12-22", "2026-12-10");
  assert.equal(past.validFrom, "2026-12-22");
  assert.equal(past.validTo, "2027-03-22");
  assert.ok(past.validTo > past.validFrom);

  const closedToday = bookingCardValidity("2026-12-22", "2026-12-19");
  assert.equal(closedToday.validTo, "2027-03-22");
  assert.ok(closedToday.validTo > closedToday.validFrom);

  const stillOpen = bookingCardValidity("2026-12-22", "2026-12-20");
  assert.equal(stillOpen.validFrom, "2026-12-22");
  assert.equal(stillOpen.validTo, "2026-12-23");
  assert.ok(stillOpen.validTo > stillOpen.validFrom);

  const undated = bookingCardValidity("2026-12-22", null);
  assert.equal(undated.validTo, "2027-03-22");
  assert.ok(undated.validTo > undated.validFrom);
});

test("une carte saisie n’est pas partagée avec un autre hôtel", () => {
  assert.equal(stayCardIsManual("Saisie agence"), true);
  assert.equal(stayCardIsManual("Pliant n'a pas créé la carte."), false);
  assert.equal(
    stayCardCanBeShared({
      pliant_card_id: "card-1",
      card_closed_at: null,
      status: "pending",
      task_note: "Saisie agence",
    }),
    false
  );
  assert.equal(
    stayCardCanBeShared({
      pliant_card_id: "card-1",
      card_closed_at: null,
      status: "pending",
      task_note: null,
    }),
    true
  );
});
