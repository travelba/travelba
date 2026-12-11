import assert from "node:assert/strict";
import test from "node:test";
import { accessContentVariables, accessLinkGate, EXAMPLE_ACCESS_TOKEN } from "./access-resend";
import { storedEntryEmail } from "./entry-link";
import {
  accessLoginEmail,
  accessResendRefusal,
  clientFacingEmail,
  inviteChannelsThatLeave,
  invitePreviewMessage,
  isPortalAuthEmail,
  parseInviteCanal,
  planInviteChannels,
  portalAuthEmail,
  redactPortalAuthEmail,
} from "./invite-channel";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const AUTH = "99999999-9999-4999-8999-999999999999";
const PHONE = "+33601020304";
const FICHE = "camille@example.com";

test("le choix de canal et le défaut", () => {
  assert.equal(parseInviteCanal(undefined), null);
  assert.equal(parseInviteCanal(" WhatsApp "), "whatsapp");
  assert.equal(parseInviteCanal("sms"), "invalid");

  const phoneOnly = planInviteChannels({ email: "", phone: PHONE, canal: null });
  assert.deepEqual(phoneOnly.canaux, ["whatsapp"]);
  assert.equal(phoneOnly.identite, "interne");
  assert.equal(phoneOnly.erreur, null);

  const forced = planInviteChannels({ email: FICHE, phone: PHONE, canal: "whatsapp" });
  assert.deepEqual(forced.canaux, ["whatsapp"]);
  assert.equal(forced.identite, "fiche");

  const emailOnly = planInviteChannels({ email: FICHE, phone: PHONE, canal: "email" });
  assert.deepEqual(emailOnly.canaux, ["email"]);
  assert.equal(emailOnly.whatsapp, false);

  const defaults = planInviteChannels({ email: FICHE, phone: PHONE, canal: null });
  assert.deepEqual(defaults.canaux, ["email", "whatsapp"]);
  assert.equal(defaults.identite, "fiche");

  const noPhone = planInviteChannels({ email: FICHE, phone: "", canal: null });
  assert.deepEqual(noPhone.canaux, ["email"]);

  assert.match(planInviteChannels({ email: "  ", phone: "", canal: null }).erreur || "", /ni e-mail ni téléphone/);
  assert.match(planInviteChannels({ email: "", phone: PHONE, canal: "email" }).erreur || "", /e-mail/);
  assert.match(planInviteChannels({ email: "", phone: PHONE, canal: "les_deux" }).erreur || "", /WhatsApp seul/);
  assert.match(planInviteChannels({ email: FICHE, phone: "12", canal: "whatsapp" }).erreur || "", /téléphone/);
});

test("l’aperçu dit les canaux qui partent", () => {
  assert.match(invitePreviewMessage(["whatsapp"], true), /WhatsApp seulement/);
  assert.match(invitePreviewMessage(["whatsapp"], true), /Aucun e-mail/);
  assert.match(invitePreviewMessage(["email", "whatsapp"], true), /e-mail et par WhatsApp/);
  assert.match(invitePreviewMessage(["email"], true), /par e-mail/);
  assert.match(invitePreviewMessage(["whatsapp"], false), /n’est pas configuré/);
  assert.deepEqual(inviteChannelsThatLeave(["email", "whatsapp"], false), ["email"]);
  assert.deepEqual(inviteChannelsThatLeave(["whatsapp"], true), ["whatsapp"]);
});

test("l’adresse interne ouvre la session et ne se montre pas", () => {
  const hidden = portalAuthEmail(CLIENT);
  assert.equal(isPortalAuthEmail(hidden), true);
  assert.equal(isPortalAuthEmail(FICHE), false);
  assert.equal(clientFacingEmail(hidden), "");
  assert.equal(clientFacingEmail(FICHE), FICHE);
  assert.equal(accessLoginEmail("", hidden), hidden);
  assert.equal(accessLoginEmail(FICHE, hidden), FICHE);
  assert.equal(storedEntryEmail(hidden), hidden);
  assert.equal(redactPortalAuthEmail(`refusé ${hidden}`).includes(hidden), false);

  const variables = accessContentVariables("Camille", hidden, EXAMPLE_ACCESS_TOKEN);
  assert.deepEqual(variables, { "1": "Camille", "2": EXAMPLE_ACCESS_TOKEN });
  assert.equal(JSON.stringify(variables).includes("@"), false);

  assert.equal(
    accessLinkGate({
      tokenOk: true,
      alive: true,
      openCount: 0,
      openRequested: true,
      previewBot: false,
      sessionEmail: hidden,
      accountEmail: accessLoginEmail("", hidden),
    }),
    "same"
  );
  assert.equal(
    accessLinkGate({
      tokenOk: true,
      alive: true,
      openCount: 0,
      openRequested: true,
      previewBot: false,
      sessionEmail: null,
      accountEmail: hidden,
    }),
    "open"
  );

  assert.match(
    accessResendRefusal({ authUserId: null, loginEmail: null, phone: PHONE, hotel: false })?.message || "",
    /Invitez/
  );
  assert.equal(
    accessResendRefusal({ authUserId: AUTH, loginEmail: hidden, phone: PHONE, hotel: false }),
    null
  );
  assert.equal(
    accessResendRefusal({
      authUserId: AUTH,
      loginEmail: hidden,
      phone: PHONE,
      hotel: true,
      hotelEnabled: true,
    }),
    null
  );
  assert.equal(
    accessResendRefusal({ authUserId: AUTH, loginEmail: null, phone: PHONE, hotel: false })?.code,
    "no_email"
  );
});
