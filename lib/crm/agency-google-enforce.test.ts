import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/** TB-04 : chaque porte serveur de l’agence applique la décision Google (garde-fou contre un oubli). */
const read = (path: string) => readFileSync(path, "utf8");

test("TB-04 : middleware /admin, garde /api/admin et helpers serveur refusent une session agence non Google", () => {
  const middleware = read("lib/supabase/middleware.ts");
  assert.match(middleware, /checkAgencySession\(/);
  assert.match(middleware, /decision\.verdict === "block"/);
  const gate = read("lib/crm/agency-gate.ts");
  assert.match(gate, /google\.verdict === "block"/);
  const auth = read("lib/crm/auth.ts");
  assert.equal((auth.match(/agencySessionBlock\(/g) || []).length >= 3, true);
});

test("TB-04 : mot de passe, lien e-mail et mot de passe oublié fermés à l’agence en mode enforce", () => {
  assert.match(read("app/api/auth/login/route.ts"), /roleNeedsGoogle\(staff\.role\)/);
  assert.match(read("app/api/auth/known-password/route.ts"), /roleNeedsGoogle\(staff\.role\)/);
  assert.match(read("app/auth/callback/route.ts"), /agencySessionDecision\(/);
  assert.match(read("app/api/admin/password/route.ts"), /role: staff\?\.role/);
});
