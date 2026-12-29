import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ratehawkServerEntries, routePinnedToParis } from "./ratehawk-region";

const PARIS = [
  "app/admin/hotels/recherche/page.tsx",
  "app/admin/reglages/liens-hotels/page.tsx",
  "app/api/admin/hotels/expedia-cache/route.ts",
  "app/api/admin/hotels/rapprochements/route.ts",
  "app/api/admin/hotels/recherche/book/route.ts",
  "app/api/admin/hotels/recherche/finaliser/route.ts",
  "app/api/admin/hotels/recherche/prepare/route.ts",
  "app/api/admin/hotels/recherche/rooms/route.ts",
  "app/api/admin/hotels/recherche/route.ts",
  "app/api/admin/ratehawk/book/route.ts",
  "app/api/admin/ratehawk/cancel/route.ts",
  "app/api/admin/ratehawk/hotel/route.ts",
  "app/api/admin/ratehawk/prebook/route.ts",
  "app/api/admin/ratehawk/search/route.ts",
  "app/api/admin/ratehawk/status/route.ts",
  "app/api/cron/ratehawk-content/route.ts",
  "app/api/mcp/route.ts",
];

test("chaque appel sortant RateHawk part d’une fonction épinglée à Paris", () => {
  const entries = ratehawkServerEntries();
  assert.deepEqual(entries, PARIS);
  for (const entry of entries) {
    const source = readFileSync(join(process.cwd(), entry), "utf8");
    assert.equal(routePinnedToParis(source), true, entry);
  }
});
