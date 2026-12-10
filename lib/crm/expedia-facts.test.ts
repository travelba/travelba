import assert from "node:assert/strict";
import test from "node:test";
import { chargeSentence, confirmationHtml, expediaGuestPhone, factRows, stayFacts } from "./expedia/facts";

test("la taxe de vente n’apparaît que si le fournisseur l’a renvoyée", () => {
  const absent = stayFacts({ total: "555.45", currency: "EUR", merchant: "property", packaged: false });
  assert.equal(absent.salesTax, null);
  assert.equal(factRows(absent).some(([label]) => label === "Taxe de vente"), false);
  assert.equal(confirmationHtml({ ...absent, hotel: "Hôtel", room: "Chambre", checkInDate: "2027-01-15", checkOut: "2027-01-17", itineraryId: "1" }).includes("Taxe de vente"), false);
  assert.match(absent.taxes, /total/i);
  assert.match(absent.deposit, /acompte/i);
  assert.match(absent.bed, /pas garanti/i);

  const present = stayFacts({ total: "240.00", currency: "EUR", taxesCents: 2500, salesTaxCents: 400, merchant: "property" });
  assert.match(present.salesTax || "", /4,00/);
  assert.equal(factRows(present).find(([label]) => label === "Taxe de vente")?.[1].includes("4,00"), true);
  assert.match(chargeSentence("supplier"), /Expedia/);
  assert.match(chargeSentence("property"), /hôtel/i);
  assert.equal(expediaGuestPhone("0612345678", "FR")?.country_code, "33");
  assert.equal(expediaGuestPhone("12", "FR"), null);
});
