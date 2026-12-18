import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function source(path: string) {
  return readFileSync(join(root, path), "utf8");
}

test("accueil client : le bloc Encours ouvre les transactions", () => {
  const src = source("app/mon-compte/page.tsx");
  const at = src.indexOf(">Encours<");
  assert.ok(at >= 0);
  const block = src.slice(at);
  assert.match(block, /Voir les transactions/);
  assert.match(src, /href="\/mon-compte\/transactions"/);
  assert.equal(src.includes("crm_customer_balances"), true);
});

test("accueil agence : les encours négatifs ouvrent les clients débiteurs", () => {
  const src = source("app/admin/accueil-blocks.tsx");
  const home = source("app/admin/page.tsx");
  assert.match(src, /Somme des comptes débiteurs/);
  assert.match(src, /Reste à encaisser/);
  assert.match(src, /ADMIN_ROUTES\.clients\}\?filtre=debiteur/);
  assert.match(src, /formatRemainingDue/);
  assert.match(src, /staffAllows\(staff, "view_finances"\)/);
  assert.match(home, /canFinances \?/);
});

test("fiche client : la carte Encours ouvre le grand livre du client", () => {
  const src = source("app/admin/clients/[id]/page.tsx");
  assert.match(src, /\? "Crédit" : "Encours"/);
  assert.match(src, /Finances \/ Solde/);
  assert.match(src, /onglet=finances/);
  assert.match(src, /href=\{clientLedgerAdminHref\(c\.id\)\}/);
});
