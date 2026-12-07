import assert from "node:assert/strict";
import test from "node:test";
import { staffResetDecision } from "./staff-reset";

test("le mot de passe oublié de l’équipe ne part pas sans fiche collègue", () => {
  assert.equal(staffResetDecision({ userId: null, staffId: null }), "silent");
  assert.equal(staffResetDecision({ userId: "auth-1", staffId: null }), "silent");
  assert.equal(staffResetDecision({ userId: "auth-1", staffId: "staff-1" }), "send");
});

test("TB-04 : en mode enforce, plus de lien de mot de passe pour l’agence ; partner et ratehawk_cert le gardent", () => {
  for (const role of ["admin", "manager", "agent", "comptable", "lecture"]) {
    assert.equal(staffResetDecision({ userId: "a", staffId: "s", role, mode: "enforce" }), "silent");
    assert.equal(staffResetDecision({ userId: "a", staffId: "s", role, mode: "log" }), "send");
  }
  for (const role of ["partner", "ratehawk_cert"]) {
    assert.equal(staffResetDecision({ userId: "a", staffId: "s", role, mode: "enforce" }), "send");
  }
});
