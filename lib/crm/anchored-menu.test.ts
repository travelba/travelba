import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { placeAnchoredMenu } from "./anchored-menu";

const labels = [
  "Cartes d’embarquement",
  "Impersonner l’espace client (compte complet)",
  "Lien interne équipe",
  "Aperçu public du carnet",
  "Couverture",
  "Dupliquer",
  "Annuler le dossier",
  "Archiver",
];

test("à 390 px, le menu collé à Demande de train reste entier dans l’écran", () => {
  const box = placeAnchoredMenu(
    { top: 120, right: 213, bottom: 164, left: 169 },
    { width: 390, height: 844 },
    420,
  );
  assert.equal(box.width, 256);
  assert.ok(box.width <= 390 - 16);
  assert.ok(box.left >= 8, `left ${box.left}`);
  assert.ok(box.left + box.width <= 390 - 8, `right ${box.left + box.width}`);
  assert.equal(box.top, 164 + 8);
  assert.ok(box.top + 420 <= 844 - 8);
  for (const label of labels) {
    assert.ok(label.length > 0);
    assert.ok(box.left >= 8, `${label} commence dans la fenêtre`);
  }
});

test("à 1280 px, le menu reste aligné sur le bord droit du bouton", () => {
  const box = placeAnchoredMenu(
    { top: 40, right: 1248, bottom: 80, left: 1208 },
    { width: 1280, height: 800 },
    420,
  );
  assert.equal(box.left, 1248 - 256);
  assert.equal(box.width, 256);
  assert.equal(box.top, 80 + 8);
  assert.ok(box.left + box.width <= 1280 - 8);
});

test("un écran plus étroit que 16 rem réduit la largeur sans sortir", () => {
  const box = placeAnchoredMenu(
    { top: 40, right: 48, bottom: 84, left: 8 },
    { width: 200, height: 600 },
    300,
  );
  assert.equal(box.width, 200 - 16);
  assert.equal(box.left, 8);
  assert.ok(box.left + box.width <= 200 - 8);
});

test("le menu passe au-dessus du bouton si le bas de l’écran manque", () => {
  const box = placeAnchoredMenu(
    { top: 700, right: 200, bottom: 744, left: 160 },
    { width: 390, height: 800 },
    200,
  );
  assert.ok(box.top < 700);
  assert.ok(box.top >= 8);
  assert.ok(box.top + 200 <= 700);
  assert.ok(box.maxHeight >= 200);
});

test("un menu plus haut que l’écran défile sans déborder", () => {
  const box = placeAnchoredMenu(
    { top: 80, right: 213, bottom: 124, left: 169 },
    { width: 390, height: 500 },
    900,
  );
  assert.equal(box.top, 124 + 8);
  assert.ok(box.maxHeight < 900);
  assert.ok(box.top + box.maxHeight <= 500 - 8);
});

test("le menu du dossier n’est plus collé en absolute right-0", () => {
  const editor = readFileSync(new URL("../../components/admin/BookingEditor.tsx", import.meta.url), "utf8");
  const menu = readFileSync(new URL("../../components/admin/AnchoredMenu.tsx", import.meta.url), "utf8");
  const plain = readFileSync(new URL("../../components/admin/ArchiveBookingButton.tsx", import.meta.url), "utf8");
  assert.match(editor, /<AnchoredMenu/);
  assert.doesNotMatch(editor, /absolute right-0/);
  assert.match(editor, /max-w-\[calc\(100vw-16px\)\]/);
  assert.match(editor, /whitespace-normal break-words/);
  assert.match(menu, /placeAnchoredMenu/);
  assert.match(menu, /admin-portal/);
  assert.match(menu, /calc\(100vw - 16px\)/);
  assert.match(menu, /createPortal/);
  assert.match(plain, /whitespace-normal break-words/);
});
