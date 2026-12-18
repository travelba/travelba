import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ARGENT_TAB_HELP, POINTER_VIEW_LABELS } from "./argent-tabs";
import { signupStatusLabel, signupStatusTone } from "./signup-labels";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

test("⌘K focalise la recherche agence et l’indice disparaît au focus", () => {
  const nav = read("components/admin/AdminNav.tsx");
  const field = read("components/admin/AdminOmnibar.tsx");
  assert.match(nav, /event\.metaKey \|\| event\.ctrlKey/);
  assert.match(nav, /event\.key\.toLowerCase\(\) !== "k"/);
  assert.match(nav, /event\.preventDefault\(\)/);
  assert.match(nav, /"admin-omnibar"/);
  assert.match(nav, /"admin-omnibar-overlay"/);
  assert.match(nav, /field\.focus\(\)/);
  assert.match(nav, /field\.select\(\)/);
  assert.match(field, /showShortcut \? "pr-16" : "pr-4"/);
  assert.match(field, /Rechercher un client, un dossier, un voyageur ou un hôtel/);
  assert.match(field, /Client, dossier, voyageur ou hôtel/);
});

test("la recherche et À encaisser parlent d’hôtel et du client, sans le jeton {client}", () => {
  const page = read("app/admin/recherche/page.tsx");
  assert.match(page, /Aucun client, dossier, voyageur ni hôtel pour cette recherche\./);
  assert.equal(ARGENT_TAB_HELP["a-encaisser"].includes("{client}"), false);
  assert.match(ARGENT_TAB_HELP["a-encaisser"], /Créditer le client ou Refuser/);
  assert.deepEqual(POINTER_VIEW_LABELS, {
    file: "File en attente",
    pliant: "Historique Pliant",
    revolut: "Historique Revolut",
  });
});

test("les statuts d’inscription restent accentués", () => {
  assert.equal(signupStatusLabel("en_attente"), "En attente");
  assert.equal(signupStatusLabel("a_completer"), "À compléter");
  assert.equal(signupStatusLabel("validee"), "Validée");
  assert.equal(signupStatusTone("refusee"), "red");
  assert.equal(signupStatusTone("inconnu"), "navy");
  const detail = read("app/admin/inscriptions/[id]/page.tsx");
  assert.equal(detail.includes("replaceAll"), false);
  assert.match(detail, /signupStatusLabel\(row\.status\)/);
});
