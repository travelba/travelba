import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { redactBookingDocument, redactVaultDocument } from "./agency-access";
import {
  authorizeStaffFile,
  classifyStaffFile,
  staffReadMode,
  underlyingFilePath,
  type StaffFileDeps,
  type StaffReadMode,
} from "./staff-file-guard";

const CUSTOMER = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const VAULT_PASSPORT = `customers/${CUSTOMER}/documents/100-passeport.pdf`;
const VAULT_VISA = `customers/${CUSTOMER}/documents/200-visa.pdf`;
const VAULT_ORPHAN = `customers/${CUSTOMER}/documents/300-inconnu.pdf`;
const BOOKING_ID_CARD = `bookings/${BOOKING}/identite.jpg`;
const BOOKING_TICKET = `bookings/${BOOKING}/billet.pdf`;

type Rows = { crm_travel_documents: Record<string, unknown>[]; crm_booking_documents: Record<string, unknown>[] };

function fakeAdmin(rows: Rows, failTable?: keyof Rows) {
  return {
    from(table: keyof Rows) {
      return {
        select() {
          return {
            in(_column: string, paths: string[]) {
              return {
                async limit() {
                  if (failTable === table) return { data: null, error: { message: "boom" } };
                  return { data: rows[table].filter((row) => paths.includes(String(row.storage_path))), error: null };
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;
}

const ROWS: Rows = {
  crm_travel_documents: [
    { storage_path: VAULT_PASSPORT, doc_type: "passport" },
    { storage_path: VAULT_VISA, doc_type: "visa" },
  ],
  crm_booking_documents: [
    { storage_path: BOOKING_ID_CARD, kind: "id_card" },
    { storage_path: BOOKING_TICKET, kind: "ticket" },
  ],
};

function harness(path: string, allowed: boolean, admin = fakeAdmin(ROWS)) {
  const calls = { journal: [] as { kind: string; mode: StaffReadMode }[], reads: 0 };
  const deps: StaffFileDeps = {
    classify: (target) => classifyStaffFile(target, admin),
    mayRevealPassport: async () => allowed,
    journal: async (entry) => void calls.journal.push(entry),
    recordRead: async () => void (calls.reads += 1),
  };
  return { calls, run: (mode: StaffReadMode) => authorizeStaffFile(path, mode, deps) };
}

test("le mode de lecture suit les paramètres, la vignette passe avant tout", () => {
  assert.equal(staffReadMode(new URLSearchParams("download=1")), "download");
  assert.equal(staffReadMode(new URLSearchParams("inline=1")), "inline");
  assert.equal(staffReadMode(new URLSearchParams("thumb=1&download=1")), "thumb");
  assert.equal(staffReadMode(new URLSearchParams("")), "redirect");
});

test("la vignette suit la règle du fichier d’origine", () => {
  assert.equal(underlyingFilePath(`thumbs/${VAULT_PASSPORT}.webp`), VAULT_PASSPORT);
  assert.equal(underlyingFilePath(BOOKING_TICKET), BOOKING_TICKET);
});

test("passeport du coffre : refus sans le droit, en téléchargement, aperçu, lien direct et vignette", async () => {
  for (const mode of ["download", "inline", "redirect", "thumb"] as const) {
    const { calls, run } = harness(VAULT_PASSPORT, false);
    const decision = await run(mode);
    assert.equal(decision.ok, false, mode);
    if (!decision.ok) assert.equal(decision.status, 403);
    assert.equal(calls.reads, 0, mode);
    assert.deepEqual(calls.journal, [{ kind: "denied", mode }], mode);
  }
  const { run } = harness(`thumbs/${VAULT_PASSPORT}.webp`, false);
  assert.equal((await run("inline")).ok, false);
});

test("pièce d’identité déposée sur un dossier : même refus", async () => {
  const { run } = harness(BOOKING_ID_CARD, false);
  assert.equal((await run("inline")).ok, false);
  assert.equal((await run("download")).ok, false);
});

test("avec le droit, le passeport sort, et l’aperçu est journalisé comme le téléchargement", async () => {
  for (const mode of ["download", "inline", "redirect"] as const) {
    const { calls, run } = harness(VAULT_PASSPORT, true);
    const decision = await run(mode);
    assert.deepEqual(decision, { ok: true, identity: true });
    assert.deepEqual(calls.journal, [{ kind: "reveal", mode }]);
    assert.equal(calls.reads, 1);
  }
  const { calls, run } = harness(VAULT_PASSPORT, true);
  assert.equal((await run("thumb")).ok, true);
  assert.deepEqual(calls.journal, []);
  assert.equal(calls.reads, 0);
});

test("un fichier ordinaire ne demande pas le droit, mais l’aperçu est journalisé aussi", async () => {
  for (const path of [VAULT_VISA, BOOKING_TICKET]) {
    for (const mode of ["download", "inline"] as const) {
      const { calls, run } = harness(path, false);
      assert.deepEqual(await run(mode), { ok: true, identity: false });
      assert.equal(calls.reads, 1);
      assert.deepEqual(calls.journal, []);
    }
  }
  const { calls, run } = harness(BOOKING_TICKET, false);
  await run("thumb");
  assert.equal(calls.reads, 0);
});

test("par prudence : fichier du coffre sans ligne, ou lecture en échec, comptent comme pièce d’identité", async () => {
  assert.equal((await harness(VAULT_ORPHAN, false).run("inline")).ok, false);
  assert.equal((await harness(BOOKING_TICKET, false, fakeAdmin(ROWS, "crm_booking_documents")).run("inline")).ok, false);
  assert.equal((await harness(BOOKING_TICKET, true, fakeAdmin(ROWS, "crm_travel_documents")).run("inline")).ok, true);
});

test("sans le droit, le chemin du fichier ne part pas au navigateur", () => {
  const passport = { doc_type: "passport", number: "12AB34567", storage_path: VAULT_PASSPORT };
  const hidden = redactVaultDocument(passport, false);
  assert.equal(hidden.storage_path, null);
  assert.notEqual(hidden.number, "12AB34567");
  assert.equal(redactVaultDocument(passport, true).storage_path, VAULT_PASSPORT);
  const visa = { doc_type: "visa", number: "X", storage_path: VAULT_VISA };
  assert.equal(redactVaultDocument(visa, false).storage_path, VAULT_VISA);

  const idCard = { kind: "id_card", storage_path: BOOKING_ID_CARD };
  assert.equal(redactBookingDocument(idCard, false).storage_path, null);
  assert.equal(redactBookingDocument(idCard, true).storage_path, BOOKING_ID_CARD);
  const ticket = { kind: "ticket", storage_path: BOOKING_TICKET };
  assert.equal(redactBookingDocument(ticket, false).storage_path, BOOKING_TICKET);
});

test("la route /api/files passe par la garde avant de servir un fichier à l’agence", () => {
  const source = readFileSync(new URL("../../app/api/files/route.ts", import.meta.url), "utf8");
  const staffBlock = source.slice(source.indexOf("const staff = await requireStaff()"), source.indexOf("const client = await requireCustomer()"));
  assert.match(staffBlock, /authorizeStaffFile\(/);
  assert.match(staffBlock, /passport_reveal/);
  assert.ok(staffBlock.indexOf("authorizeStaffFile(") < staffBlock.indexOf("return sendCrmFile"));
});
