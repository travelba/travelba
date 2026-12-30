import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runWithMcpAccess } from "./mcp-auth";
import { attribuerDossier, resolveAssignableMember } from "./mcp-assign";
import { McpWriteError } from "./mcp-write";

const BOOKING = "22222222-2222-4222-8222-222222222222";
const MARIE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PAUL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LEA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const AGENT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

type Row = Record<string, unknown>;

function memoryAdmin(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  function from(table: string) {
    if (!tables[table]) tables[table] = [];
    const filters: ((row: Row) => boolean)[] = [];
    let op: "select" | "update" = "select";
    let payload: Row = {};
    let limitN: number | null = null;
    const api = {
      select() {
        return api;
      },
      update(value: Row) {
        op = "update";
        payload = value;
        return api;
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return api;
      },
      in(column: string, values: unknown[]) {
        filters.push((row) => values.includes(row[column]));
        return api;
      },
      order() {
        return api;
      },
      limit(n: number) {
        limitN = n;
        return api;
      },
      maybeSingle() {
        return api.then((result: { data: Row[] }) => ({ data: result.data[0] ?? null, error: null }));
      },
      then(resolve: (value: { data: Row[]; error: null }) => unknown) {
        const rows = tables[table].filter((row) => filters.every((keep) => keep(row)));
        if (op === "update") {
          for (const row of rows) Object.assign(row, payload);
        }
        const data = limitN == null ? rows : rows.slice(0, limitN);
        return Promise.resolve(resolve({ data, error: null }));
      },
    };
    return api;
  }
  return { tables, client: { from } as unknown as SupabaseClient };
}

function seed(owner: string | null = null) {
  return memoryAdmin({
    crm_bookings: [
      {
        id: BOOKING,
        reference: "TB-2026-0395",
        owner_staff_id: owner,
        customer_id: "11111111-1111-4111-8111-111111111111",
      },
    ],
    crm_staff: [
      { id: MARIE, full_name: "Marie Martin", email: "marie@travelba.fr", role: "agent", active: true },
      { id: PAUL, full_name: "Paul Martin", email: "paul@travelba.fr", role: "manager", active: true },
      { id: LEA, full_name: "Léa Bernard", email: "lea@travelba.fr", role: "admin", active: true },
      { id: AGENT, full_name: "Marie Martin", email: "marie.dupont@travelba.fr", role: "agent", active: true },
    ],
    crm_agency_journal: [],
  });
}

test("le membre se résout par identifiant, e-mail ou nom, et l’ambiguïté liste les candidats", () => {
  const colleagues = [
    { id: MARIE, name: "Marie Martin", email: "marie@travelba.fr" },
    { id: PAUL, name: "Paul Martin", email: "paul@travelba.fr" },
    { id: LEA, name: "Léa Bernard", email: "lea@travelba.fr" },
  ];
  assert.equal(resolveAssignableMember(MARIE, colleagues).id, MARIE);
  assert.equal(resolveAssignableMember("Paul@travelba.fr", colleagues).id, PAUL);
  assert.equal(resolveAssignableMember("Léa Bernard", colleagues).id, LEA);
  assert.equal(resolveAssignableMember("lea", colleagues).id, LEA);
  assert.throws(() => resolveAssignableMember("Martin", colleagues), /Plusieurs membres/);
  try {
    resolveAssignableMember("Martin", colleagues);
  } catch (err) {
    assert.ok(err instanceof McpWriteError);
    assert.match(err.message, /marie@travelba.fr/);
    assert.match(err.message, /paul@travelba.fr/);
  }
});

test("attribuer_dossier reste en aperçu sans confirmer, puis écrit en_charge", async () => {
  const db = seed();
  const preview = await attribuerDossier({ reference: "TB-2026-0395", membre: "lea@travelba.fr" }, db.client);
  assert.equal(preview.apercu, true);
  assert.equal(preview.ecrit, false);
  assert.equal("avant" in preview ? preview.avant : "missing", null);
  assert.equal("apres" in preview ? preview.apres : "missing", "Léa Bernard");
  assert.equal("notifie" in preview ? preview.notifie : "missing", false);
  assert.equal(db.tables.crm_bookings[0].owner_staff_id, null);

  const written = await attribuerDossier(
    { dossier_id: BOOKING, membre: LEA, confirmer: true },
    db.client
  );
  assert.equal(written.ecrit, true);
  assert.equal(written.en_charge, "Léa Bernard");
  assert.equal(db.tables.crm_bookings[0].owner_staff_id, LEA);

  const freed = await attribuerDossier({ reference: "TB-2026-0395", liberer: true, confirmer: true }, db.client);
  assert.equal(freed.apres, null);
  assert.equal(db.tables.crm_bookings[0].owner_staff_id, null);
});

test("un agent peut se mettre en charge, pas un collègue", async () => {
  const db = seed();
  await runWithMcpAccess(
    {
      actor: "marie",
      passport: false,
      staff: { id: MARIE, role: "agent", name: "Marie", keyId: "k1" },
    },
    async () => {
      await assert.rejects(
        () => attribuerDossier({ dossier_id: BOOKING, membre: PAUL, confirmer: true }, db.client),
        /vous mettre en charge/
      );
      const taken = await attribuerDossier({ dossier_id: BOOKING, membre: MARIE, confirmer: true }, db.client);
      assert.equal(taken.en_charge, "Marie Martin");
      assert.equal(db.tables.crm_bookings[0].owner_staff_id, MARIE);
    }
  );
});
