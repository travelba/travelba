import assert from "node:assert/strict";
import test from "node:test";
import {
  activeTravelDocuments,
  formatPassportArchivePlan,
  planPassportArchive,
  type PassportArchiveDoc,
} from "./passport-archive";

const today = "2026-12-29";

function passport(partial: Partial<PassportArchiveDoc> & { id: string }): PassportArchiveDoc {
  return {
    customer_id: "cust-1",
    companion_id: null,
    booking_id: null,
    traveler_id: null,
    doc_type: "passport",
    nationality: "FR",
    expires_on: "2030-01-01",
    issued_on: "2020-01-01",
    created_at: "2024-01-01T00:00:00Z",
    archived_at: null,
    storage_path: null,
    ...partial,
  };
}

test("deux nationalités restent toutes les deux actives", () => {
  const plan = planPassportArchive(
    [
      passport({ id: "fr", nationality: "FR", expires_on: "2031-01-01" }),
      passport({ id: "il", nationality: "IL", expires_on: "2029-01-01" }),
    ],
    today
  );
  assert.deepEqual(plan.archiveIds, []);
  assert.equal(plan.decisions.filter((row) => row.status === "garde").length, 2);
});

test("on garde le passeport encore valide, l’expiré est archivé", () => {
  const plan = planPassportArchive(
    [
      passport({ id: "old", expires_on: "2024-01-01" }),
      passport({ id: "fresh", expires_on: "2032-06-01" }),
    ],
    today
  );
  assert.deepEqual(plan.archiveIds, ["old"]);
  assert.equal(plan.decisions.find((row) => row.nationality === "FR")?.keepId, "fresh");
  assert.equal(plan.decisions.find((row) => row.nationality === "FR")?.keepExpired, false);
});

test("plusieurs passeports valides : on garde l’expiration la plus lointaine", () => {
  const plan = planPassportArchive(
    [
      passport({ id: "soon", expires_on: "2028-01-01" }),
      passport({ id: "later", expires_on: "2033-01-01" }),
    ],
    today
  );
  assert.equal(plan.decisions[0]?.keepId, "later");
  assert.deepEqual(plan.archiveIds, ["soon"]);
});

test("tous expirés : le plus récent reste actif et il est marqué expiré", () => {
  const plan = planPassportArchive(
    [
      passport({ id: "older", expires_on: "2020-01-01" }),
      passport({ id: "newer", expires_on: "2025-06-01" }),
    ],
    today
  );
  const decision = plan.decisions.find((row) => row.keepId === "newer");
  assert.equal(decision?.keepExpired, true);
  assert.deepEqual(plan.archiveIds, ["older"]);
});

test("companion_id vide est le titulaire, distinct de l’accompagnateur", () => {
  const plan = planPassportArchive(
    [
      passport({ id: "holder-old", companion_id: null, expires_on: "2027-01-01" }),
      passport({ id: "holder-new", companion_id: null, expires_on: "2031-01-01" }),
      passport({ id: "child", companion_id: "comp-1", expires_on: "2028-01-01" }),
    ],
    today
  );
  assert.deepEqual(plan.archiveIds, ["holder-old"]);
  assert.equal(plan.decisions.find((row) => row.companionId === "comp-1")?.keepId, "child");
});

test("nationalité absente : rien n’est archivé, le groupe est à vérifier", () => {
  const plan = planPassportArchive(
    [
      passport({ id: "unknown-a", nationality: null, expires_on: "2024-01-01" }),
      passport({ id: "unknown-b", nationality: "", expires_on: "2030-01-01" }),
      passport({ id: "known", nationality: "FR", expires_on: "2031-01-01" }),
    ],
    today
  );
  assert.deepEqual(plan.archiveIds, []);
  const review = plan.decisions.find((row) => row.status === "a_verifier");
  assert.deepEqual(review?.documentIds.sort(), ["unknown-a", "unknown-b"]);
});

test("la copie de séjour suit le livret archivé, sans toucher le livret gardé", () => {
  const plan = planPassportArchive(
    [
      passport({ id: "vault-old", expires_on: "2024-01-01", storage_path: "customers/c/old.jpg" }),
      passport({ id: "vault-new", expires_on: "2032-01-01", storage_path: "customers/c/new.jpg" }),
      passport({
        id: "trip-old",
        booking_id: "book-1",
        expires_on: "2024-01-01",
        storage_path: "customers/c/old.jpg",
      }),
    ],
    today
  );
  assert.deepEqual(plan.archiveIds, ["trip-old", "vault-old"]);
});

test("le journal du nettoyage ne porte aucun numéro de passeport", () => {
  const docs = [
    passport({ id: "keep", expires_on: "2032-01-01" }),
    passport({ id: "drop", expires_on: "2024-05-01" }),
  ];
  const plan = planPassportArchive(docs, today);
  const lines = formatPassportArchivePlan(plan, new Map([["cust-1\u0000", "Camille Martin"]]), docs);
  const text = lines.join("\n");
  assert.match(text, /garder/);
  assert.match(text, /archiver/);
  assert.match(text, /Camille Martin/);
  assert.equal(text.includes("12AB34567"), false);
  assert.equal(/numéro/i.test(text), false);
});

test("les pièces archivées sortent des listes actives", () => {
  const rows = activeTravelDocuments([
    { id: "a", archived_at: null },
    { id: "b", archived_at: "2026-01-01T00:00:00Z" },
  ]);
  assert.deepEqual(rows.map((row) => row.id), ["a"]);
});
