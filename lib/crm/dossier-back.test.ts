import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { customerFullName } from "./types";
import { dossierBackLink } from "./dossier-back";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

test("le retour d’un dossier ouvre la fiche du titulaire", () => {
  assert.deepEqual(dossierBackLink({ customerId: "cus-1", name: "Camille Martin" }), {
    href: "/admin/clients/cus-1",
    label: "← Camille Martin",
  });
  assert.deepEqual(dossierBackLink({ customerId: "  cus-2  ", name: "  Jean-Pierre   Martin  " }), {
    href: "/admin/clients/cus-2",
    label: "← Jean-Pierre Martin",
  });
  assert.deepEqual(dossierBackLink({ customerId: "cus-3", name: "   " }), {
    href: "/admin/clients/cus-3",
    label: "← Client",
  });
  assert.deepEqual(dossierBackLink({ customerId: "cus-4" }), {
    href: "/admin/clients/cus-4",
    label: "← Client",
  });
});

test("sans client, le retour reste la liste des dossiers", () => {
  for (const customerId of [null, undefined, "", "   "]) {
    assert.deepEqual(dossierBackLink({ customerId, name: "Camille Martin" }), {
      href: "/admin/reservations",
      label: "← Dossiers",
    });
  }
});

test("le retour d’un dossier garde le second prénom", () => {
  const split = customerFullName({ first_name: "Jean", middle_name: "Michel", last_name: "VERIF V3" });
  const joined = customerFullName({ first_name: "Jean Michel", last_name: "VERIF V3" });
  assert.equal(split, "Jean Michel VERIF V3");
  assert.equal(joined, "Jean Michel VERIF V3");
  assert.equal(dossierBackLink({ customerId: "cus-jean", name: split }).label, "← Jean Michel VERIF V3");
});

test("l’en-tête du dossier utilise ce retour, au même endroit", () => {
  const editor = readFileSync(join(root, "components/admin/BookingEditor.tsx"), "utf8");
  const link = readFileSync(join(root, "components/admin/DossierBackLink.tsx"), "utf8");
  const header = editor.slice(editor.indexOf('<header className="relative space-y-4">'), editor.indexOf("Référence {booking.reference}"));
  assert.match(header, /<DossierBackLink/);
  assert.match(header, /customerId=\{booking\.customer_id\}/);
  assert.match(header, /customerFullName\(customer\)/);
  assert.equal(header.includes("shownPersonName(customer)"), false);
  assert.equal(header.includes('href="/admin/reservations"'), false);
  assert.equal(header.includes("← Réservations"), false);
  assert.match(link, /admin-tap/);
  assert.match(link, /lg:pt-5/);
  assert.match(link, /truncate/);
  assert.match(link, /max-w-full/);
  const nouveau = readFileSync(join(root, "app/admin/reservations/nouveau/page.tsx"), "utf8");
  assert.match(nouveau, /href="\/admin\/reservations"/);
  assert.match(nouveau, /← Dossiers/);
});
