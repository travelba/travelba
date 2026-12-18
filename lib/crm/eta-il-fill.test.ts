import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { etaIlFillIsStale, etaIlFillRunnable, ETA_IL_FILL_STALE_MS, groupWaitingFills } from "./eta-il-fill";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

test("un remplissage sans pouls depuis dix minutes est figé, un pouls récent non", () => {
  const now = Date.parse("2026-12-17T11:35:00.000Z");
  assert.equal(etaIlFillIsStale("en_cours", "2026-12-17T11:24:00.000Z", now), true);
  assert.equal(etaIlFillIsStale("en_cours", "2026-12-17T11:30:00.000Z", now), false);
  assert.equal(etaIlFillIsStale("en_cours", null, now), true);
  assert.equal(etaIlFillIsStale("bloque", "2026-12-17T11:00:00.000Z", now), false);
  assert.equal(etaIlFillIsStale("pret", null, now), false);
  assert.equal(ETA_IL_FILL_STALE_MS, 10 * 60 * 1000);
});

test("un formulaire prêt ou un remplissage vivant n’est pas repris", () => {
  const now = Date.parse("2026-12-17T11:35:00.000Z");
  const rows = [
    { travelerId: "zoe", fillState: "en_cours", updatedAt: "2026-12-17T11:20:00.000Z" },
    { travelerId: "lea", fillState: "en_cours", updatedAt: "2026-12-17T11:34:00.000Z" },
    { travelerId: "ada", fillState: "pret", updatedAt: "2026-12-17T10:00:00.000Z" },
    { travelerId: "noa", fillState: "bloque", updatedAt: "2026-12-17T10:00:00.000Z" },
  ];
  assert.deepEqual(etaIlFillRunnable(rows, ["zoe", "lea", "ada", "noa", "sam"], now), ["zoe", "noa", "sam"]);
});

test("les lignes à lancer restent groupées par dossier, dans l’ordre", () => {
  assert.deepEqual(
    groupWaitingFills([
      { bookingId: "a", travelerId: "1" },
      { bookingId: "b", travelerId: "2" },
      { bookingId: "a", travelerId: "3" },
      { bookingId: "a", travelerId: "1" },
    ]),
    [
      { bookingId: "a", travelerIds: ["1", "3"] },
      { bookingId: "b", travelerIds: ["2"] },
    ]
  );
});

test("le remplissage ETA-IL ne vit pas dans la limite de 60 s du connecteur", () => {
  const callers = [
    "lib/crm/visa-launch.ts",
    "lib/crm/visa-traveler-mcp.ts",
    "app/api/client/bookings/[id]/visa/route.ts",
    "app/api/admin/bookings/[id]/visa/route.ts",
  ];
  for (const file of callers) {
    const source = readFileSync(join(root, file), "utf8");
    assert.equal(source.includes("continueEtaIlRequest"), false, file);
    assert.match(source, /scheduleEtaIlFill/);
  }
  const worker = readFileSync(join(root, "app/api/cron/eta-il-fill/route.ts"), "utf8");
  assert.match(worker, /maxDuration = 800/);
  const mcp = readFileSync(join(root, "app/api/mcp/route.ts"), "utf8");
  assert.match(mcp, /maxDuration = 60/);
  assert.equal(mcp.includes("continueEtaIlRequest"), false);
});
