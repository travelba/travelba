import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  companionVisibleToViewer,
  documentVisibleToViewer,
  groupCompanionsByTravelKind,
  parseTravelKind,
  travelKindColumnReady,
  travelKindField,
  travelKindLabel,
  travelKindPatchFromBody,
  visibleFamilyCompanions,
  visibleFamilyDocuments,
} from "./travel-kind";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const sql = readFileSync(join(root, "supabase/migrations/20261229143000_companion_travel_kind.sql"), "utf8");

const YANIK = "yanik";
const SHIRLEY = "shirley";

test("la migration pose travel_kind et ferme les accompagnants pro au conjoint", () => {
  assert.match(sql, /add column if not exists travel_kind text/);
  assert.match(sql, /travel_kind in \('pro', 'perso'\)/);
  assert.match(sql, /crm_private\.twin_reads_companion/);
  assert.match(sql, /kind = 'perso'/);
  assert.match(sql, /drop policy if exists crm_companions_family/);
  assert.match(sql, /c\.travel_kind = 'perso'/);
  assert.equal(sql.includes("alter column relationship"), false);
  assert.equal(sql.includes("loyalty"), false);
});

test("les libellés de nature restent en français", () => {
  assert.equal(travelKindLabel(null), "À confirmer");
  assert.equal(travelKindLabel("perso"), "Perso · famille");
  assert.equal(travelKindLabel("pro"), "Pro · société");
  assert.equal(parseTravelKind("loisir"), null);
  assert.deepEqual(travelKindField(""), { kind: null });
  assert.equal("error" in travelKindField("famille"), true);
});

test("le conjoint ne voit que les voyageurs perso de l’autre fiche", () => {
  const own = { id: "s1", customer_id: SHIRLEY, travel_kind: "pro" as const };
  const perso = { id: "y1", customer_id: YANIK, travel_kind: "perso" as const };
  const pro = { id: "y2", customer_id: YANIK, travel_kind: "pro" as const };
  const pending = { id: "y3", customer_id: YANIK, travel_kind: null };
  assert.equal(companionVisibleToViewer(own, SHIRLEY, true), true);
  assert.equal(companionVisibleToViewer(perso, SHIRLEY, true), true);
  assert.equal(companionVisibleToViewer(pro, SHIRLEY, true), false);
  assert.equal(companionVisibleToViewer(pending, SHIRLEY, true), false);
  assert.equal(companionVisibleToViewer(pro, SHIRLEY, false), true);
  const visible = visibleFamilyCompanions([own, perso, pro, pending], SHIRLEY);
  assert.deepEqual(
    visible.map((row) => row.id),
    ["s1", "y1"]
  );
});

test("les pièces suivent les voyageurs visibles", () => {
  const companions = [
    { id: "y1", customer_id: YANIK, travel_kind: "perso" },
    { id: "y2", customer_id: YANIK, travel_kind: "pro" },
  ];
  const holder = { customer_id: YANIK, companion_id: null };
  const persoDoc = { customer_id: YANIK, companion_id: "y1" };
  const proDoc = { customer_id: YANIK, companion_id: "y2" };
  const ownDoc = { customer_id: SHIRLEY, companion_id: "s1" };
  assert.equal(documentVisibleToViewer(holder, companions, SHIRLEY, true), true);
  assert.equal(documentVisibleToViewer(persoDoc, companions, SHIRLEY, true), true);
  assert.equal(documentVisibleToViewer(proDoc, companions, SHIRLEY, true), false);
  assert.equal(documentVisibleToViewer(ownDoc, companions, SHIRLEY, true), true);
  const docs = visibleFamilyDocuments([holder, persoDoc, proDoc, ownDoc], companions, SHIRLEY);
  assert.equal(docs.length, 3);
});

test("sans colonne travel_kind, la lecture famille reste entière", () => {
  const rows = [{ id: "y2", customer_id: YANIK }];
  assert.equal(travelKindColumnReady(rows), false);
  assert.equal(visibleFamilyCompanions(rows, SHIRLEY).length, 1);
});

test("la fiche admin et l’espace client filtrent les voyageurs liés", () => {
  const fiche = readFileSync(join(root, "app/admin/clients/[id]/page.tsx"), "utf8");
  const editor = readFileSync(join(root, "components/admin/CustomerEditor.tsx"), "utf8");
  const portal = readFileSync(join(root, "app/mon-compte/profil/compagnons/page.tsx"), "utf8");
  const pieces = readFileSync(join(root, "app/mon-compte/profil/documents/page.tsx"), "utf8");
  const vault = readFileSync(join(root, "lib/crm/family-vault.ts"), "utf8");
  const panel = readFileSync(join(root, "components/admin/TwinAccountPanel.tsx"), "utf8");
  assert.match(fiche, /visibleFamilyCompanions/);
  assert.match(fiche, /Dossiers du conjoint/);
  assert.match(editor, /Perso · famille|groupCompanionsByTravelKind/);
  assert.match(editor, /TravelKindSelect/);
  assert.match(portal, /Foyer lié/);
  assert.match(vault, /visibleFamilyCompanions/);
  assert.match(pieces, /loadFamilyVault/);
  assert.match(panel, /Perso imputé entreprise/);
  assert.equal(panel.includes("accompagnant commun"), false);
  assert.deepEqual(travelKindPatchFromBody({ travel_kind: "perso" }), { travel_kind: "perso" });
  assert.deepEqual(travelKindPatchFromBody({}), {});
});

test("les voyageurs se groupent Perso, Pro, À confirmer", () => {
  const groups = groupCompanionsByTravelKind([
    { id: "a", travel_kind: "pro" },
    { id: "b", travel_kind: "perso" },
    { id: "c", travel_kind: null },
  ]);
  assert.deepEqual(
    groups.map((group) => [group.label, group.companions.map((row) => row.id)]),
    [
      ["Perso · famille", ["b"]],
      ["Pro · société", ["a"]],
      ["À confirmer", ["c"]],
    ]
  );
});
