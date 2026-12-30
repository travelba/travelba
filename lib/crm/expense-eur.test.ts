import assert from "node:assert/strict";
import test from "node:test";
import {
  expenseCurrency,
  expenseForeignAmount,
  expenseHasTripCard,
  expenseLooksUnconverted,
  expensePostsWithoutTripCard,
  matchPliantExpense,
  planExpenseEur,
  pliantBillingEur,
} from "./expense-eur";
import { itemIncludedInLedger, itemSellingAmount } from "./bookings";
import { quoteFromBoard } from "./eur-fx";

const MXN_BOARD = { date: "2026-12-22", rates: { USD: 1.17, MXN: 21.4137, GBP: 0.87 } };

const fairmont = {
  id: "bc2237d0-1929-40de-9020-81f180c551a5",
  kind: "expense",
  title: "Extras Fairmont Mayakoba (48 402,97 MXN)",
  amount: 48402.97,
  start_at: "2026-12-22",
  lifecycle: "active",
  include_in_ledger: true,
  visible_to_client: false,
  details: {
    notes: "Extras séjour Fairmont Mayakoba – 48 402,97 MXN payé le 22/12/2026 par Visa ••2552 (réf. IPG 5989290399)",
    devise: "MXN",
    quantity: 1,
    unit_price: 48402.97,
    montant_mxn: 48402.97,
    reference_hotel: "A573ALE0504",
  },
};

const hotel = {
  id: "91b840f8-13bf-45f8-90fd-cba64c803fd8",
  kind: "hotel",
  title: "Fairmont Mayakoba",
  amount: 4700,
  lifecycle: "active",
};

test("une dépense 48 402,97 MXN n’est jamais lue comme 48 402,97 €", () => {
  assert.equal(expenseCurrency(fairmont), "MXN");
  assert.equal(expenseForeignAmount(fairmont), 48402.97);
  assert.equal(expenseLooksUnconverted(fairmont), true);
  const plan = planExpenseEur({ item: fairmont, board: MXN_BOARD, day: "2026-12-22" });
  assert.equal("error" in plan, false);
  if ("error" in plan) return;
  const expected = quoteFromBoard(48402.97, "MXN", "2026-12-22", MXN_BOARD).eur;
  assert.equal(plan.amount, expected);
  assert.notEqual(plan.amount, 48402.97);
  assert.ok(plan.amount < 5000);
  assert.equal(plan.source, "fx");
  assert.equal(plan.details.devise, "MXN");
  assert.equal(plan.details.montant_mxn, 48402.97);
  assert.equal(plan.details.montant_eur, plan.amount);
  assert.equal(itemSellingAmount({ kind: "expense", amount: plan.amount, details: plan.details }), plan.amount);
  assert.equal(itemSellingAmount({ kind: "expense", amount: 48402.97, details: fairmont.details }), null);
});

test("sans cours, le chiffre MXN n’est pas repris comme euro", () => {
  const plan = planExpenseEur({ item: fairmont, board: null, day: "2026-12-22" });
  assert.equal("error" in plan, true);
  if (!("error" in plan)) return;
  assert.match(plan.error, /MXN|cours|converti/i);
});

test("le montant Pliant en euros passe avant le cours BCE", () => {
  const pliant = {
    id: "tx-fairmont-mxn",
    merchant: "FAIRMONT MAYAKOBA",
    billingCents: -228811,
    billingCurrency: "EUR",
    transactionCents: -4840297,
    transactionCurrency: "MXN",
    bookedAt: "2026-12-22T18:00:00Z",
    cardLast4: "2552",
    status: "BOOKED",
    type: "PURCHASE",
  };
  assert.equal(pliantBillingEur(pliant), 2288.11);
  assert.equal(matchPliantExpense(fairmont, [pliant])?.id, "tx-fairmont-mxn");
  const plan = planExpenseEur({ item: fairmont, pliant, board: MXN_BOARD, day: "2026-12-22" });
  assert.equal("error" in plan, false);
  if ("error" in plan) return;
  assert.equal(plan.amount, 2288.11);
  assert.equal(plan.source, "pliant");
  assert.equal(plan.details.pliant_transaction_id, "tx-fairmont-mxn");
  assert.equal(plan.details.montant_mxn, 48402.97);
  const fx = quoteFromBoard(48402.97, "MXN", "2026-12-22", MXN_BOARD).eur;
  assert.notEqual(plan.amount, fx);
});

test("la synchro Pliant rapproche une dépense déjà convertie au cours", () => {
  const converted = planExpenseEur({ item: fairmont, board: MXN_BOARD, day: "2026-12-22" });
  assert.equal("error" in converted, false);
  if ("error" in converted) return;
  const stored = { ...fairmont, amount: converted.amount, details: converted.details };
  assert.equal(expenseLooksUnconverted(stored), false);
  const pliant = {
    id: "tx-later",
    merchant: "FAIRMONT MAYAKOBA",
    billingCents: -228811,
    billingCurrency: "EUR",
    transactionCents: -4840297,
    transactionCurrency: "MXN",
    bookedAt: "2026-12-22T18:00:00Z",
    cardLast4: "2552",
    status: "BOOKED",
    type: "PURCHASE",
  };
  const plan = planExpenseEur({ item: stored, pliant, board: MXN_BOARD, day: "2026-12-22", forcePliant: true });
  assert.equal("error" in plan, false);
  if ("error" in plan) return;
  assert.equal(plan.amount, 2288.11);
  assert.equal(plan.source, "pliant");
});

test("un montant déjà retouché par l’agence n’est pas écrasé par Pliant", () => {
  const edited = {
    ...fairmont,
    amount: 2400,
    details: { ...fairmont.details, montant_eur: 2400, montant_eur_manuel: true, montant_eur_source: "manual" },
  };
  const pliant = {
    id: "tx-later",
    billingCents: -228811,
    billingCurrency: "EUR",
    transactionCents: -4840297,
    transactionCurrency: "MXN",
    bookedAt: "2026-12-22T18:00:00Z",
    cardLast4: "2552",
    status: "BOOKED",
    type: "PURCHASE",
  };
  const plan = planExpenseEur({ item: edited, pliant, board: MXN_BOARD, day: "2026-12-22", forcePliant: true });
  assert.equal("error" in plan, false);
  if ("error" in plan) return;
  assert.equal(plan.amount, 2400);
  assert.equal(plan.source, "manual");
});

test("une dépense en euros reste identique", () => {
  const euro = {
    kind: "expense",
    title: "Pourboire",
    amount: 40,
    details: { quantity: 1, unit_price: 40 },
  };
  assert.equal(expenseCurrency(euro), "EUR");
  assert.equal(expenseLooksUnconverted(euro), false);
  const plan = planExpenseEur({ item: euro, board: MXN_BOARD, day: "2026-12-22" });
  assert.equal("error" in plan, false);
  if ("error" in plan) return;
  assert.equal(plan.amount, 40);
  assert.equal(plan.source, "eur");
  assert.equal(plan.converted, false);
  assert.equal(itemIncludedInLedger({ kind: "expense", amount: 40, include_in_ledger: true }, false), true);
});

const banyanEuro = {
  kind: "expense",
  title: "Extras Banyan Tree Cabo Marqués (39 863,32 MXN)",
  amount: 1869.59,
  start_at: "2026-12-26",
  details: { quantity: 1, unit_price: 1869.59 },
};

test("un libellé (39 863,32 MXN) ne reconvertit pas 1 869,59 € à la création", () => {
  assert.equal(expenseCurrency(banyanEuro), "EUR");
  assert.equal(expenseLooksUnconverted(banyanEuro), false);
  const plan = planExpenseEur({ item: banyanEuro, board: MXN_BOARD, day: "2026-12-26" });
  assert.equal("error" in plan, false);
  if ("error" in plan) return;
  assert.equal(plan.amount, 1869.59);
  assert.equal(plan.source, "eur");
  assert.equal(plan.converted, false);
  assert.equal(plan.currency, "EUR");
  const twice = quoteFromBoard(1869.59, "MXN", "2026-12-26", MXN_BOARD).eur;
  assert.notEqual(plan.amount, twice);
  assert.equal(itemSellingAmount({ kind: "expense", amount: plan.amount, details: plan.details }), 1869.59);
});

test("une mise à jour à 1 869,59 € avec le même libellé MXN reste en euros", () => {
  const updated = {
    ...banyanEuro,
    title: "Extras Banyan Tree Cabo Marqués (39 863,32 MXN)",
    amount: 1869.59,
    details: { quantity: 1, unit_price: 1869.59, montant_eur: 1869.59 },
  };
  assert.equal(expenseCurrency(updated), "EUR");
  assert.equal(expenseLooksUnconverted(updated), false);
  const plan = planExpenseEur({ item: updated, board: MXN_BOARD, day: "2026-12-26" });
  assert.equal("error" in plan, false);
  if ("error" in plan) return;
  assert.equal(plan.amount, 1869.59);
  assert.equal(plan.converted, false);
});

test("details.devise MXN convertit encore le montant d’origine", () => {
  const foreign = {
    kind: "expense",
    title: "Extras Banyan Tree Cabo Marqués (39 863,32 MXN)",
    amount: 39863.32,
    start_at: "2026-12-26",
    details: { devise: "MXN", montant_mxn: 39863.32, quantity: 1, unit_price: 39863.32 },
  };
  assert.equal(expenseCurrency(foreign), "MXN");
  assert.equal(expenseLooksUnconverted(foreign), true);
  const plan = planExpenseEur({ item: foreign, board: MXN_BOARD, day: "2026-12-26" });
  assert.equal("error" in plan, false);
  if ("error" in plan) return;
  const expected = quoteFromBoard(39863.32, "MXN", "2026-12-26", MXN_BOARD).eur;
  assert.equal(plan.amount, expected);
  assert.equal(plan.source, "fx");
  assert.notEqual(plan.amount, 39863.32);
});

test("une dépense sans carte de séjour peut entrer dans Transactions après validation, jamais toute seule", () => {
  assert.equal(expenseHasTripCard(fairmont, [hotel, fairmont]), false);
  assert.equal(expensePostsWithoutTripCard(fairmont, [hotel, fairmont]), true);
  const linked = {
    ...fairmont,
    details: { ...fairmont.details, pliant_transaction_id: "tx-hotel" },
  };
  const costs = [{ source: "pliant", sourceId: "tx-hotel", bookingItemId: hotel.id }];
  assert.equal(expenseHasTripCard(linked, [hotel, linked], costs), true);
  assert.equal(expensePostsWithoutTripCard(linked, [hotel, linked], costs), false);
});
