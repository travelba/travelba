import assert from "node:assert/strict";
import test from "node:test";
import {
  agencyGoogleMode,
  agencyLoginErrorCode,
  agencySessionDecision,
  agencySessionMaxSeconds,
  authMethodsFromClaims,
  googleSignInAt,
  hasGoogleIdentity,
  isAgencyGoogleEmail,
  isGoogleSession,
  roleNeedsGoogle,
} from "./agency-auth-policy";
import { shouldLogOnce } from "./agency-session-guard";
import { colleagueUsesGoogle, googleColleagueCopy } from "./staff-team";

const GOOGLE_META = { provider: "email", providers: ["email", "google"] };
const NOW = 1_800_000_000;
const oauth = (ts = NOW - 60) => [{ method: "oauth", timestamp: ts }];
const password = (ts = NOW - 60) => [{ method: "password", timestamp: ts }];

test("TB-04 : le mode par défaut journalise sans bloquer", () => {
  assert.equal(agencyGoogleMode(undefined), "log");
  assert.equal(agencyGoogleMode(""), "log");
  assert.equal(agencyGoogleMode("oui"), "log");
  assert.equal(agencyGoogleMode("enforce"), "enforce");
  assert.equal(agencyGoogleMode(" ENFORCE "), "enforce");
  assert.equal(agencyGoogleMode("off"), "off");
});

test("TB-04 : durée maximale de session agence, 12 h par défaut, bornée 1–24 h", () => {
  assert.equal(agencySessionMaxSeconds(undefined), 12 * 3600);
  assert.equal(agencySessionMaxSeconds("8"), 8 * 3600);
  assert.equal(agencySessionMaxSeconds("0"), 12 * 3600);
  assert.equal(agencySessionMaxSeconds("400"), 12 * 3600);
  assert.equal(agencySessionMaxSeconds("abc"), 12 * 3600);
});

test("TB-04 : seuls les rôles agence doivent passer par Google", () => {
  for (const role of ["admin", "manager", "agent", "comptable", "lecture"]) assert.equal(roleNeedsGoogle(role), true);
  for (const role of ["partner", "ratehawk_cert", "client", null, undefined]) assert.equal(roleNeedsGoogle(role), false);
});

test("TB-04 : lecture de amr", () => {
  assert.deepEqual(authMethodsFromClaims({ amr: [{ method: "oauth", timestamp: 5 }] }), [{ method: "oauth", timestamp: 5 }]);
  assert.deepEqual(authMethodsFromClaims({ amr: ["password"] }), [{ method: "password", timestamp: null }]);
  assert.deepEqual(authMethodsFromClaims({ amr: "oauth" }), []);
  assert.deepEqual(authMethodsFromClaims(null), []);
  assert.deepEqual(authMethodsFromClaims({ amr: [{ nope: 1 }, 3] }), []);
});

test("TB-04 : une session Google exige amr oauth ET une identité Google", () => {
  assert.equal(isGoogleSession({ amr: oauth(), appMetadata: GOOGLE_META }), true);
  assert.equal(isGoogleSession({ amr: oauth(), appMetadata: { provider: "google" } }), true);
  // Mot de passe sur un compte qui a Google relié : ce n’est PAS une session Google.
  assert.equal(isGoogleSession({ amr: password(), appMetadata: GOOGLE_META }), false);
  // Lien de récupération, invitation, lien magique : pas Google.
  for (const method of ["recovery", "invite", "otp", "magiclink"]) {
    assert.equal(isGoogleSession({ amr: [{ method, timestamp: NOW }], appMetadata: GOOGLE_META }), false);
  }
  // amr oauth sans identité Google (autre fournisseur) : refusé.
  assert.equal(isGoogleSession({ amr: oauth(), appMetadata: { provider: "email", providers: ["email"] } }), false);
  assert.equal(isGoogleSession({ amr: [], appMetadata: GOOGLE_META }), false);
});

test("TB-04 : mode log — la session mot de passe d’un agent est journalisée, jamais bloquée", () => {
  const decision = agencySessionDecision({ role: "admin", amr: password(), appMetadata: GOOGLE_META, mode: "log", nowSeconds: NOW });
  assert.deepEqual(decision, { verdict: "log", reason: "non_google" });
  const google = agencySessionDecision({ role: "admin", amr: oauth(NOW - 30 * 3600), appMetadata: GOOGLE_META, mode: "log", nowSeconds: NOW });
  assert.deepEqual(google, { verdict: "allow", reason: null });
});

test("TB-04 : mode enforce — refus du mot de passe et des liens e-mail pour l’agence", () => {
  for (const role of ["admin", "manager", "agent", "comptable", "lecture"]) {
    const decision = agencySessionDecision({ role, amr: password(), appMetadata: GOOGLE_META, mode: "enforce", nowSeconds: NOW });
    assert.deepEqual(decision, { verdict: "block", reason: "non_google" });
    const recovery = agencySessionDecision({ role, amr: [{ method: "recovery", timestamp: NOW }], appMetadata: GOOGLE_META, mode: "enforce", nowSeconds: NOW });
    assert.equal(recovery.verdict, "block");
  }
});

test("TB-04 : mode enforce — partner et ratehawk_cert gardent le mot de passe", () => {
  for (const role of ["partner", "ratehawk_cert"]) {
    const decision = agencySessionDecision({ role, amr: password(), appMetadata: { provider: "email" }, mode: "enforce", nowSeconds: NOW });
    assert.deepEqual(decision, { verdict: "allow", reason: null });
  }
});

test("TB-04 : mode enforce — session Google limitée à 12 h depuis la connexion", () => {
  const fresh = agencySessionDecision({ role: "agent", amr: oauth(NOW - 11 * 3600), appMetadata: GOOGLE_META, mode: "enforce", nowSeconds: NOW });
  assert.equal(fresh.verdict, "allow");
  const old = agencySessionDecision({ role: "agent", amr: oauth(NOW - 13 * 3600), appMetadata: GOOGLE_META, mode: "enforce", nowSeconds: NOW });
  assert.deepEqual(old, { verdict: "block", reason: "expired" });
  assert.equal(agencyLoginErrorCode("expired"), "session-expiree");
  assert.equal(agencyLoginErrorCode("non_google"), "google-requis");
  assert.equal(googleSignInAt([{ method: "oauth", timestamp: 10 }, { method: "oauth", timestamp: 20 }, { method: "password", timestamp: 30 }]), 20);
});

test("TB-04 : mode off — aucun contrôle (retour arrière)", () => {
  const decision = agencySessionDecision({ role: "admin", amr: password(), appMetadata: {}, mode: "off", nowSeconds: NOW });
  assert.equal(decision.verdict, "allow");
});

test("TB-04 : adresse du Workspace et identité Google", () => {
  assert.equal(isAgencyGoogleEmail("prenom@travelba.fr"), true);
  assert.equal(isAgencyGoogleEmail("Prenom@TravelBA.fr "), true);
  assert.equal(isAgencyGoogleEmail("prenom@travelba.fr.evil.com"), false);
  assert.equal(isAgencyGoogleEmail("prenom@gmail.com"), false);
  assert.equal(hasGoogleIdentity({ identities: [{ provider: "email" }, { provider: "google" }] }), true);
  assert.equal(hasGoogleIdentity({ identities: [{ provider: "email" }] }), false);
  assert.equal(hasGoogleIdentity(null), false);
});

test("TB-04 : un collègue agence en travelba.fr est invité par Google, jamais le partenaire", () => {
  assert.equal(colleagueUsesGoogle("agent", "a@travelba.fr"), true);
  assert.equal(colleagueUsesGoogle("admin", "a@gmail.com"), false);
  assert.equal(colleagueUsesGoogle("partner", "a@travelba.fr"), false);
  assert.equal(colleagueUsesGoogle("ratehawk_cert", "a@travelba.fr"), false);
  const copy = googleColleagueCopy();
  assert.match(copy.detail, /Google/);
  assert.doesNotMatch(copy.detail, /mot de passe pour/);
});

test("TB-04 : une session sans Google n’est journalisée qu’une fois", () => {
  assert.equal(shouldLogOnce("u1:s1", 1000), true);
  assert.equal(shouldLogOnce("u1:s1", 2000), false);
  assert.equal(shouldLogOnce("u1:s1", 1000 + 13 * 3600 * 1000), true);
});

test("TB-04 : en mode enforce, plus d’invitation par mot de passe pour l’agence hors travelba.fr", async () => {
  const { agencyPasswordInviteBlock } = await import("./staff-team");
  assert.match(String(agencyPasswordInviteBlock("agent", "a@gmail.com", true)), /Google/);
  assert.equal(agencyPasswordInviteBlock("agent", "a@travelba.fr", true), null);
  assert.equal(agencyPasswordInviteBlock("agent", "a@gmail.com", false), null);
  assert.equal(agencyPasswordInviteBlock("partner", "a@gmail.com", true), null);
  assert.equal(agencyPasswordInviteBlock("ratehawk_cert", "a@gmail.com", true), null);
});

test("TB-04 : messages de la page de connexion agence", async () => {
  const { loginErrorMessage } = await import("./staff-login");
  assert.match(String(loginErrorMessage("google-requis")), /Google/);
  assert.match(String(loginErrorMessage("session-expiree")), /expiré/);
  assert.doesNotMatch(String(loginErrorMessage("google-inconnu")), /mot de passe/);
});
