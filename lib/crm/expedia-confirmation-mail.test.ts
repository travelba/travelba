import assert from "node:assert/strict";
import test from "node:test";
import { deliverExpediaConfirmation, planExpediaConfirmation } from "./expedia/confirmation-mail";

test("un Preview n’utilise pas la clé de production et accepte l’adresse du voyageur", async () => {
  const preview = {
    VERCEL_ENV: "preview",
    RESEND_API_KEY: "re_production",
    RESEND_PREVIEW_API_KEY: "re_preview",
    RESEND_PREVIEW_FROM: "Travel BA <reservations@travelba.fr>",
  };
  const plan = planExpediaConfirmation({
    env: preview,
    travellerEmail: "Clara.Revue@example.com",
    accountEmail: "expedia.voyageur@travelba.fr",
  });
  assert.equal(plan.apiKey, "re_preview");
  assert.equal(plan.from, "reservations@travelba.fr");
  assert.equal(plan.to, "clara.revue@example.com");
  assert.equal(plan.motif, "ok");

  const missing = planExpediaConfirmation({
    env: { VERCEL_ENV: "preview", RESEND_API_KEY: "re_production" },
    travellerEmail: "benoit@example.com",
    accountEmail: "expedia.review@travelba.fr",
  });
  assert.equal(missing.apiKey, "");
  assert.equal(missing.motif, "cle_absente");
  assert.equal(missing.to, "benoit@example.com");

  const sent = await deliverExpediaConfirmation({
    plan,
    subject: "Confirmation",
    html: "<p>ok</p>",
    send: async () => ({ ok: true, id: "mail_1" }),
  });
  assert.equal(sent.emailSent, true);
  assert.equal(sent.motif, "envoye");
});

test("hors Preview, une adresse extérieure ne reçoit pas la confirmation", () => {
  const plan = planExpediaConfirmation({
    env: { VERCEL_ENV: "production", RESEND_API_KEY: "re_production", RESEND_PREVIEW_API_KEY: "re_preview" },
    travellerEmail: "clara@example.com",
    accountEmail: "expedia.review@travelba.fr",
  });
  assert.equal(plan.apiKey, "re_production");
  assert.equal(plan.to, "expedia.review@travelba.fr");
});
