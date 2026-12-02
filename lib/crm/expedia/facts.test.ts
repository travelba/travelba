import assert from "node:assert/strict";
import test from "node:test";
import { chargeSentence, expediaGuestPhone, stayFacts } from "./facts";

test("le détail de prix reste une phrase quand le montant n’est pas séparé", () => {
  const facts = stayFacts({ total: "555.45", currency: "EUR", merchant: "property", packaged: false });
  assert.match(facts.taxes, /total/i);
  assert.match(facts.salesTax, /taxes et frais/i);
  assert.match(facts.deposit, /acompte/i);
  assert.match(facts.bed, /pas garanti/i);
  assert.match(chargeSentence("supplier"), /Expedia/);
  assert.match(chargeSentence("property"), /hôtel/i);
  assert.equal(expediaGuestPhone("0612345678", "FR")?.country_code, "33");
  assert.equal(expediaGuestPhone("12", "FR"), null);
});
