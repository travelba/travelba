import assert from "node:assert/strict";
import test from "node:test";
import {
  clientPhoneFicheHref,
  isMissingClientPhoneMessage,
  MISSING_CLIENT_WHATSAPP_PHONE,
  MISSING_STATEMENT_WHATSAPP_PHONE,
  MISSING_STATEMENT_WHATSAPP_PHONE_CLIENT,
} from "./whatsapp-phone-copy";

test("le message nomme la fiche et le relevé, sans changer la détection", () => {
  assert.match(MISSING_STATEMENT_WHATSAPP_PHONE, /n’est pas renseigné dans sa fiche/);
  assert.match(MISSING_STATEMENT_WHATSAPP_PHONE, /relevé par WhatsApp/);
  assert.match(MISSING_CLIENT_WHATSAPP_PHONE, /Ajoutez-le pour envoyer par WhatsApp/);
  assert.match(MISSING_STATEMENT_WHATSAPP_PHONE_CLIENT, /Ajoutez-le dans Vous/);
  assert.equal(isMissingClientPhoneMessage(MISSING_STATEMENT_WHATSAPP_PHONE), true);
  assert.equal(isMissingClientPhoneMessage("Relevé envoyé."), false);
  assert.equal(clientPhoneFicheHref("abc"), "/admin/clients/abc#telephone");
});
