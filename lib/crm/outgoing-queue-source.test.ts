import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { outgoingQueueBanks } from "./trip-costs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

test("source=stripe ne charge aucune sortie, les autres sources restent filtrées", () => {
  assert.deepEqual(outgoingQueueBanks("stripe"), []);
  assert.deepEqual(outgoingQueueBanks("Stripe"), []);
  assert.deepEqual(outgoingQueueBanks("pliant"), ["pliant"]);
  assert.deepEqual(outgoingQueueBanks("revolut"), ["revolut"]);
  assert.deepEqual(outgoingQueueBanks(""), ["pliant", "revolut"]);
  assert.deepEqual(outgoingQueueBanks(null), ["pliant", "revolut"]);
  assert.deepEqual(outgoingQueueBanks("inconnu"), []);
});

test("À pointer transmet source=stripe au lieu de le lire comme toutes les sorties", () => {
  const panel = readFileSync(join(root, "components/admin/argent/PointerPanel.tsx"), "utf8");
  const queue = readFileSync(join(root, "lib/crm/trip-costs-db.ts"), "utf8");
  assert.match(panel, /sourceParam === "stripe"/);
  assert.match(panel, /outgoingQueueBanks\(source\)/);
  assert.equal(
    panel.includes('sourceParam === "pliant" || sourceParam === "revolut" ? sourceParam : null'),
    false
  );
  assert.match(queue, /outgoingQueueBanks\(filter\.source\)/);
  assert.match(queue, /if \(!banks\.size\) return \[\]/);
  assert.match(queue, /banks\.has\("pliant"\)/);
  assert.match(queue, /banks\.has\("revolut"\)/);
});
