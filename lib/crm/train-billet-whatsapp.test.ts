import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TRAIN_BILLET_REJECTED_SID,
  resolveTrainBilletSid,
  trainBilletContentVariables,
  trainBilletPreview,
} from "./train-billet-whatsapp";

test("train_billet porte les six variables et refuse l’ancien SID", async () => {
  const variables = trainBilletContentVariables({
    firstName: "Margot",
    label: "TGV INOUI 6941",
    route: "Paris → Chambéry",
    when: "20 déc. 2026 à 12h46",
    place: "voiture 2, place 12",
    mediaPath: "jeton/Billet-train.pdf",
  });
  assert.equal(variables?.["1"], "Margot");
  assert.equal(variables?.["6"], "jeton/Billet-train.pdf");
  assert.match(trainBilletPreview(variables || {}), /Ton billet TGV INOUI 6941/);
  assert.equal(
    await resolveTrainBilletSid(async () => TRAIN_BILLET_REJECTED_SID, async () => true),
    null
  );
  assert.equal(
    await resolveTrainBilletSid(async () => "HX2d51dda7bff2a15f86787c1defbf59f0", async () => true),
    "HX2d51dda7bff2a15f86787c1defbf59f0"
  );
});
