import assert from "node:assert/strict";
import test from "node:test";
import {
  accountDisabledPageHtml,
  disabledAccountMessage,
  isBannedUntil,
  isUserBannedError,
  passwordAccessMessage,
} from "./password-access";

const NOW = Date.parse("2026-12-03T08:00:00.000Z");

test("un ban encore en cours ferme le compte, une date passée non", () => {
  assert.equal(isBannedUntil("2026-12-04T08:00:00.000Z", NOW), true);
  assert.equal(isBannedUntil("2026-12-03T07:00:00.000Z", NOW), false);
  assert.equal(isBannedUntil(null, NOW), false);
  assert.equal(isBannedUntil("", NOW), false);
  assert.equal(isBannedUntil("pas une date", NOW), false);
});

test("le formulaire dit compte désactivé, pas qu’un mot de passe existe déjà", () => {
  const message = disabledAccountMessage("fr");
  assert.match(message, /désactivé/);
  assert.match(message, /administrateur/);
  assert.equal(message.includes("déjà défini"), false);
  assert.equal(
    passwordAccessMessage({
      bannedUntil: "2026-12-04T08:00:00.000Z",
      staffActive: true,
      now: NOW,
    }),
    message
  );
  assert.equal(
    passwordAccessMessage({ bannedUntil: null, staffActive: false, now: NOW }),
    message
  );
  assert.equal(
    passwordAccessMessage({ bannedUntil: null, staffActive: null, now: NOW }),
    null
  );
  assert.equal(
    passwordAccessMessage({ bannedUntil: "2020-01-01T00:00:00.000Z", staffActive: true, now: NOW }),
    null
  );
  assert.match(passwordAccessMessage({ bannedUntil: null, staffActive: false, lang: "en", now: NOW }) || "", /administrator/);
});

test("l’erreur Auth user_banned est reconnue, et la page ne contient pas de jeton", () => {
  assert.equal(isUserBannedError({ code: "user_banned" }), true);
  assert.equal(isUserBannedError({ message: "User is banned" }), true);
  assert.equal(isUserBannedError({ code: "current_password_required" }), false);
  assert.equal(isUserBannedError(null), false);
  const html = accountDisabledPageHtml();
  assert.match(html, /Ce compte est désactivé/);
  assert.equal(html.includes("token"), false);
  assert.equal(html.includes("password"), false);
});
