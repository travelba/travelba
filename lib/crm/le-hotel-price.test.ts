import assert from "node:assert/strict";
import test from "node:test";
import { quoteFromBoard } from "./eur-fx";
import { leSellingIsSet, planLeApiHotelPrice } from "./le-hotel-price";

const DAY = "2026-03-01";
const BOARD = { date: "2026-03-02", rates: { USD: 1.08 } };

test("l’import en euros aligne achat et vente", () => {
  const plan = planLeApiHotelPrice({
    net: 1200,
    currency: "EUR",
    quote: quoteFromBoard(1200, "EUR", DAY, null),
    currentAmount: null,
    currentDetails: { hotel_name: "La Mamounia" },
    forcePrice: false,
  });
  assert.equal(plan.writeAmount, true);
  assert.equal(plan.amount, 1200);
  assert.equal(plan.details.supplier_net, 1200);
  assert.equal(plan.details.supplier_net_eur, 1200);
  assert.equal(plan.details.supplier_currency, "EUR");
  assert.equal(plan.details.fx_method, "eur");
  assert.equal(plan.details.document_amount, undefined);
  assert.equal(plan.warning, null);
  assert.equal(plan.details.hotel_name, "La Mamounia");
});

test("l’import en AED écrit les deux prix et l’euro", () => {
  const quote = quoteFromBoard(15496.25, "AED", DAY, BOARD);
  const plan = planLeApiHotelPrice({
    net: 15496.25,
    currency: "AED",
    quote,
    currentAmount: null,
    currentDetails: {},
    forcePrice: false,
  });
  assert.equal(plan.details.supplier_net, 15496.25);
  assert.equal(plan.details.supplier_currency, "AED");
  assert.equal(plan.details.supplier_net_eur, quote.eur);
  assert.equal(plan.amount, quote.eur);
  assert.equal(plan.details.document_amount, 15496.25);
  assert.equal(plan.details.document_currency, "AED");
  assert.equal(plan.details.fx_method, "bce_usd_peg");
  assert.equal(plan.details.fx_date, "2026-03-02");
  assert.match(String(plan.details.fx_source), /3\.6725/);
});

test("sans cours, l’euro reste vide et l’avertissement est là", () => {
  const quote = quoteFromBoard(15496.25, "AED", DAY, null);
  const plan = planLeApiHotelPrice({
    net: 15496.25,
    currency: "AED",
    quote,
    currentAmount: null,
    currentDetails: {},
    forcePrice: false,
  });
  assert.equal(plan.writeAmount, false);
  assert.equal(plan.amount, null);
  assert.equal(plan.details.supplier_net, 15496.25);
  assert.equal(plan.details.supplier_net_eur, undefined);
  assert.equal(plan.details.fx_rate, undefined);
  assert.equal(plan.details.document_amount, 15496.25);
  assert.match(plan.warning || "", /indisponible/);
});

test("un prix de vente déjà saisi n’est pas écrasé, sauf forcer", () => {
  const quote = quoteFromBoard(15496.25, "AED", DAY, BOARD);
  assert.equal(leSellingIsSet({ amount: 900, details: {} }), true);
  assert.equal(leSellingIsSet({ amount: 0, details: {} }), false);
  assert.equal(
    leSellingIsSet({
      amount: null,
      details: { document_amount: 15496.25, document_currency: "AED", supplier_net: 15496.25, supplier_currency: "AED" },
    }),
    false
  );
  const kept = planLeApiHotelPrice({
    net: 15496.25,
    currency: "AED",
    quote,
    currentAmount: 900,
    currentDetails: { supplier_net_eur: 800 },
    forcePrice: false,
  });
  assert.equal(kept.writeAmount, false);
  assert.equal(kept.prixVendu, 900);
  assert.equal(kept.details.supplier_net, 15496.25);
  assert.equal(kept.details.supplier_net_eur, quote.eur);
  const forced = planLeApiHotelPrice({
    net: 15496.25,
    currency: "AED",
    quote,
    currentAmount: 900,
    currentDetails: {},
    forcePrice: true,
  });
  assert.equal(forced.writeAmount, true);
  assert.equal(forced.amount, quote.eur);
});
