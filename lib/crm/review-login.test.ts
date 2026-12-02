import assert from "node:assert/strict";
import test from "node:test";
import { reviewSkipsSecondFactor } from "./review-login";

test("le second facteur saute seulement pour les deux comptes de revue, hors production", () => {
  assert.equal(reviewSkipsSecondFactor("expedia.review@travelba.fr", { VERCEL_ENV: "preview" }), true);
  assert.equal(reviewSkipsSecondFactor("expedia.voyageur@travelba.fr", { VERCEL_ENV: "preview" }), true);
  assert.equal(reviewSkipsSecondFactor("revue.agence@travelba.fr", { VERCEL_ENV: "preview" }), false);
  assert.equal(reviewSkipsSecondFactor("expedia.review@travelba.fr", { VERCEL_ENV: "production" }), false);
  assert.equal(
    reviewSkipsSecondFactor("expedia.review@travelba.fr", {
      VERCEL_ENV: "preview",
      REVIEW_2FA_BYPASS_EMAILS: "autre@travelba.fr",
    }),
    false
  );
});
