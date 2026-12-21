import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { envoyerBilletWhatsapp } from "./mcp-ticket-whatsapp";
import { McpWriteError } from "./mcp-write";
import { TRAIN_BILLET_NAME } from "./train-billet-whatsapp";

const BOOKING = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HOLDER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TRAVELER = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const COMPANION = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DOC = "99999999-9999-4999-8999-999999999999";
const SID = "HX2d51dda7bff2a15f86787c1defbf59f0";

function fakeAdmin() {
  const tables: Record<string, Record<string, unknown>[]> = {
    crm_bookings: [
      {
        id: BOOKING,
        reference: "TB-2026-0151",
        customer_id: HOLDER,
        visible_to_client: true,
        status: "confirmed",
        archived_at: null,
      },
    ],
    crm_customers: [
      {
        id: HOLDER,
        first_name: "Benjamin",
        last_name: "Amar",
        phone: "+33611111111",
        whatsapp_opt_in_at: "2026-01-01T00:00:00Z",
        whatsapp_opt_out_at: null,
      },
    ],
    crm_booking_items: [
      {
        id: ITEM,
        booking_id: BOOKING,
        kind: "rail",
        title: "Paris → Lyon",
        start_at: "2026-12-21T08:00:00Z",
        details: { train_number: "6621", seat: "12" },
        lifecycle: "active",
        visible_to_client: true,
      },
    ],
    crm_booking_documents: [
      {
        id: DOC,
        booking_id: BOOKING,
        booking_item_id: ITEM,
        kind: "billet",
        file_name: "billet-sncf.pdf",
        mime_type: "application/pdf",
        extracted: null,
        storage_path: "bookings/billet-sncf.pdf",
      },
    ],
    crm_booking_travelers: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        booking_id: BOOKING,
        companion_id: null,
        is_account_holder: true,
        first_name: "Benjamin",
        last_name: "Amar",
        whatsapp_travel_updates: true,
      },
      {
        id: TRAVELER,
        booking_id: BOOKING,
        companion_id: COMPANION,
        is_account_holder: false,
        first_name: "Margot",
        last_name: "Amar",
        whatsapp_travel_updates: true,
      },
    ],
    crm_travel_companions: [
      {
        id: COMPANION,
        phone: "+33622222222",
        first_name: "Margot",
        whatsapp_opt_out_at: null,
      },
    ],
    crm_customer_twins: [],
    crm_whatsapp_messages: [],
    crm_audit_events: [],
  };
  const sends: { phone: string; contentSid: string; variables: Record<string, string> | null }[] = [];

  function from(table: string) {
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    let op = "select";
    let inserted: Record<string, unknown> | null = null;
    const api = {
      select() {
        return api;
      },
      insert(value: Record<string, unknown>) {
        op = "insert";
        inserted = { id: `${table}-${(tables[table] || []).length + 1}`, ...value };
        (tables[table] || (tables[table] = [])).push(inserted);
        return api;
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return api;
      },
      in(column: string, values: unknown[]) {
        filters.push((row) => values.map(String).includes(String(row[column] ?? "")));
        return api;
      },
      limit() {
        return api;
      },
      maybeSingle() {
        const rows = matching();
        return Promise.resolve({ data: rows[0] || null, error: null });
      },
      then(resolve: (value: { data: unknown; error: null }) => void) {
        if (op === "insert") resolve({ data: inserted, error: null });
        else resolve({ data: matching(), error: null });
      },
    };
    function matching() {
      return (tables[table] || []).filter((row) => filters.every((keep) => keep(row)));
    }
    return api;
  }

  return {
    admin: { from } as unknown as SupabaseClient,
    tables,
    sends,
    deps: {
      resolveSid: async () => SID,
      resolveVoyageSid: async () => null,
      sign: (documentId: string, filename: string) => `${documentId}/${filename}`,
      send: async (message: { phone: string; contentSid: string; variables: Record<string, string> | null }) => {
        sends.push(message);
        return { ok: true as const, sid: `SM${sends.length}` };
      },
    },
  };
}

test("envoyer_billet_whatsapp envoie train_billet au voyageur demandé, pas un message libre", async () => {
  const crm = fakeAdmin();
  const sent = await envoyerBilletWhatsapp(
    { dossier_id: BOOKING, voyageur_id: TRAVELER, document_id: DOC },
    crm.admin,
    crm.deps
  );
  assert.equal(sent.modele, TRAIN_BILLET_NAME);
  assert.equal(sent.envoye, true);
  assert.equal(crm.sends.length, 1);
  assert.equal(crm.sends[0].contentSid, SID);
  assert.equal(crm.sends[0].phone, "+33622222222");
  assert.equal(crm.sends[0].variables?.["1"], "Margot");
  assert.equal(crm.sends[0].variables?.["6"], `${DOC}/billet-sncf.pdf`);
  assert.equal(JSON.stringify(sent).includes("+336"), false);
  assert.equal(crm.tables.crm_whatsapp_messages[0]?.template_key, TRAIN_BILLET_NAME);
  assert.equal(crm.tables.crm_whatsapp_messages[0]?.media_path, "bookings/billet-sncf.pdf");
  assert.equal(crm.sends[0].variables?.["5"], "Benjamin Amar et Margot Amar");
});

test("sans voyageur_id, le titulaire et l’accompagnant reçoivent chacun le billet", async () => {
  const crm = fakeAdmin();
  const sent = await envoyerBilletWhatsapp({ reference: "TB-2026-0151" }, crm.admin, crm.deps);
  assert.equal(sent.envoye, true);
  assert.deepEqual(
    crm.sends.map((row) => row.phone).sort(),
    ["+33611111111", "+33622222222"]
  );
});

test("le billet du conjoint jumelé part même sous le nom de passeport", async () => {
  const TWIN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const crm = fakeAdmin();
  crm.tables.crm_booking_travelers[1] = {
    id: TRAVELER,
    booking_id: BOOKING,
    companion_id: COMPANION,
    is_account_holder: false,
    first_name: "Margot Marion",
    last_name: "Dessaint",
    whatsapp_travel_updates: true,
  };
  crm.tables.crm_travel_companions[0] = {
    id: COMPANION,
    customer_id: HOLDER,
    phone: null,
    first_name: "Margot Marion",
    last_name: "Dessaint",
    whatsapp_opt_out_at: null,
  };
  crm.tables.crm_customers.push({
    id: TWIN,
    first_name: "Margot",
    last_name: "Amar",
    phone: "+33615294097",
    whatsapp_opt_in_at: "2026-01-01T00:00:00Z",
    whatsapp_opt_out_at: null,
  });
  crm.tables.crm_customer_twins.push({ customer_a: HOLDER, customer_b: TWIN });
  const sent = await envoyerBilletWhatsapp(
    { dossier_id: BOOKING, voyageur_id: TRAVELER, document_id: DOC },
    crm.admin,
    crm.deps
  );
  assert.equal(sent.envoye, true);
  assert.equal(crm.sends.length, 1);
  assert.equal(crm.sends[0].phone, "+33615294097");
  assert.equal(crm.sends[0].variables?.["1"], "Margot");
});

test("un voyageur hors dossier est refusé", async () => {
  const crm = fakeAdmin();
  await assert.rejects(
    () => envoyerBilletWhatsapp({ dossier_id: BOOKING, voyageur_id: "22222222-2222-4222-8222-222222222222" }, crm.admin, crm.deps),
    (error: unknown) => error instanceof McpWriteError && /pas sur ce dossier/.test(error.message)
  );
  assert.equal(crm.sends.length, 0);
});
