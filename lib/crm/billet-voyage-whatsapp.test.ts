import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BILLET_VOYAGE_NAME,
  billetVoyageContentCreateBody,
  billetVoyagePreview,
  planTicketWhatsappSend,
  resolveBilletVoyageSid,
} from "./billet-voyage-whatsapp";
import { TRAIN_BILLET_NAME } from "./train-billet-whatsapp";

test("billet_voyage vouvoie, nomme le passager et joint le PDF", () => {
  const draft = billetVoyageContentCreateBody();
  const body = draft.types["twilio/media"].body;
  assert.equal(draft.friendly_name, BILLET_VOYAGE_NAME);
  assert.match(body, /Voici le billet de \{\{2\}\}/);
  assert.match(body, /Le Concierge/);
  assert.doesNotMatch(body, /Ton billet|On te |Place :/);
  assert.equal(draft.types["twilio/media"].media[0]?.includes("{{6}}"), true);
});

test("sans modèle billet_voyage, le repli train_billet porte le passager", async () => {
  const planned = await planTicketWhatsappSend({
    firstName: "David",
    passenger: "Jodie Berda",
    label: "vol 8087",
    route: "SGN → VCS",
    when: "21 déc. 2026 à 15h10",
    fallbackPlace: "Jodie Berda",
    mediaPath: "jeton/Billet-avion.pdf",
    resolveVoyageSid: async () => null,
    resolveTrainSid: async () => "HXtrainbillet",
  });
  assert.equal(planned?.templateKey, TRAIN_BILLET_NAME);
  assert.equal(planned?.variables["5"], "Jodie Berda");
  assert.match(planned?.preview || "", /Place : Jodie Berda/);
  assert.doesNotMatch(planned?.preview || "", /Place : billet/);
});

test("billet_voyage approuvé passe avant le repli", async () => {
  const planned = await planTicketWhatsappSend({
    firstName: "David",
    passenger: "Sandra Azoura",
    label: "vol 8087",
    route: "SGN → VCS",
    when: "21 déc. 2026 à 15h10",
    fallbackPlace: "Sandra Azoura",
    mediaPath: "jeton/Billet-avion.pdf",
    resolveVoyageSid: async () => "HXbilletvoyage",
    resolveTrainSid: async () => "HXtrainbillet",
  });
  assert.equal(planned?.templateKey, BILLET_VOYAGE_NAME);
  assert.equal(planned?.contentSid, "HXbilletvoyage");
  assert.match(billetVoyagePreview(planned?.variables || {}) || "", /billet de Sandra Azoura/);
  assert.equal(await resolveBilletVoyageSid(async () => "HXpending", async () => false), null);
});
