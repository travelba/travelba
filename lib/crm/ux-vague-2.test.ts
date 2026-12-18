import assert from "node:assert/strict";
import test from "node:test";
import {
  carnetVisibilityFromParams,
  legacyCarnetVisibilityOnly,
  parseBookingState,
  tripStatusFromState,
} from "./admin-list";
import { conciergeKindLabel } from "./concierge-kind";
import { formatRemainingDue } from "./money";

test("le reste à encaisser ne mélange pas les devises", () => {
  const text = formatRemainingDue([
    { balance: -12450, currency: "EUR" },
    { balance: -3200, currency: "USD" },
    { balance: 80, currency: "EUR" },
    { balance: 0, currency: "GBP" },
  ]);
  assert.match(text, /12[\s\u202f\u00a0]450/);
  assert.match(text, /3[\s\u202f\u00a0]200/);
  assert.match(text, /·/);
  assert.equal(text.includes("15"), false);
  assert.equal(formatRemainingDue([]), formatRemainingDue([{ balance: 10, currency: "CHF" }]));
});

test("les anciens filtres de dossier restent lisibles, le statut et la visibilité sont séparés", () => {
  assert.equal(tripStatusFromState(parseBookingState("en-cours")), "en-cours");
  assert.equal(tripStatusFromState(parseBookingState("passes")), "passes");
  assert.equal(tripStatusFromState(parseBookingState("preparation")), null);
  assert.equal(carnetVisibilityFromParams(undefined, parseBookingState("montre")), "visible");
  assert.equal(carnetVisibilityFromParams("non-visible", parseBookingState("a-venir")), "non-visible");
  assert.equal(legacyCarnetVisibilityOnly(undefined, "preparation"), true);
  assert.equal(legacyCarnetVisibilityOnly("visible", "preparation"), false);
});

test("le savoir Concierge a un libellé français", () => {
  assert.equal(conciergeKindLabel("faq"), "FAQ");
  assert.equal(conciergeKindLabel("policy"), "Politique");
  assert.equal(conciergeKindLabel("tone"), "Ton & style");
  assert.equal(conciergeKindLabel("partner"), "Partenaire");
  assert.equal(conciergeKindLabel("accueil"), "Accueil");
});
