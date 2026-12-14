import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { McpReadError } from "./mcp-passport";
import { lirePiecesClient } from "./pieces-client";
import { redactMcp } from "./mcp-redact";

const CLIENT = "edc13324-a270-49f0-a97d-be453ed061cb";
const COMPANION = "4a5e07be-e3c5-4474-b25d-988ae58e5e62";
const NUMBER = "18FR7586";

type Row = Record<string, unknown>;

function memory(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  function from(table: string) {
    if (!tables[table]) tables[table] = [];
    const filters: ((row: Row) => boolean)[] = [];
    const api = {
      select() {
        return api;
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return api;
      },
      in(column: string, values: unknown[]) {
        const allowed = new Set(values);
        filters.push((row) => allowed.has(row[column]));
        return api;
      },
      maybeSingle() {
        const rows = tables[table].filter((row) => filters.every((filter) => filter(row)));
        return Promise.resolve({ data: rows[0] || null, error: rows.length > 1 ? { message: "several" } : null });
      },
      then(resolve: (value: { data: Row[] | null; error: null }) => void) {
        resolve({ data: tables[table].filter((row) => filters.every((filter) => filter(row))), error: null });
      },
    };
    return api;
  }
  return { from, tables };
}

test("pieces_client liste la fiche et le compagnon, sans le numéro", async () => {
  const db = memory({
    crm_customers: [{ id: CLIENT, first_name: "Macha", last_name: "Flam" }],
    crm_travel_companions: [{ id: COMPANION, customer_id: CLIENT, first_name: "Noe", last_name: "Flam" }],
    crm_travel_documents: [
      {
        id: "doc-holder",
        customer_id: CLIENT,
        companion_id: null,
        doc_type: "passport",
        number: NUMBER,
        issuing_country: "FR",
        issued_on: null,
        expires_on: "2029-02-06",
        storage_path: `customers/${CLIENT}/documents/coffre.jpg`,
      },
      {
        id: "doc-child",
        customer_id: CLIENT,
        companion_id: COMPANION,
        doc_type: "id_card",
        number: "99ZZ00011",
        issuing_country: "FR",
        issued_on: "2020-01-02",
        expires_on: "2030-01-02",
        storage_path: null,
      },
      {
        id: "doc-visa",
        customer_id: CLIENT,
        companion_id: null,
        doc_type: "visa",
        number: "VISA123456",
        issuing_country: "US",
        expires_on: "2028-01-01",
        storage_path: "customers/visa.pdf",
      },
    ],
  });
  const result = await lirePiecesClient({ client_id: CLIENT }, db as unknown as SupabaseClient);
  const shown = redactMcp(result);
  const text = JSON.stringify(shown);
  assert.equal(text.includes(NUMBER), false);
  assert.equal(text.includes("99ZZ00011"), false);
  assert.equal(text.includes("VISA123456"), false);
  assert.equal(text.includes("coffre.jpg"), false);
  const pieces = (shown as { pieces: { document_id: string; fin: string | null; type: string; a_un_scan: boolean; expire_le: string | null; delivrance: string | null; titulaire: boolean }[] }).pieces;
  assert.equal(pieces.length, 2);
  const holder = pieces.find((row) => row.document_id === "doc-holder");
  assert.equal(holder?.fin, "7586");
  assert.equal(holder?.type, "passeport");
  assert.equal(holder?.a_un_scan, true);
  assert.equal(holder?.expire_le, "2029-02-06");
  assert.equal(holder?.titulaire, true);
  const child = pieces.find((row) => row.document_id === "doc-child");
  assert.equal(child?.type, "carte_identite");
  assert.equal(child?.fin, "0011");
  assert.equal(child?.a_un_scan, false);
  assert.equal(child?.delivrance, "2020-01-02");
  assert.equal(child?.titulaire, false);
  await assert.rejects(() => lirePiecesClient({ client_id: "pas-un-id" }, db as unknown as SupabaseClient), McpReadError);
});
