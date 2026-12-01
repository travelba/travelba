import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BIRTH_AGENCY_REPLY, commitClientChange, type ConciergeTraveler } from "@/lib/crm/concierge-client-write";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const BOOKING = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const COMPANION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VOYAGEUR = "81844f9d-cd14-44c4-8f1d-5f054407d2be";

type Row = Record<string, unknown>;

function memoryAdmin(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  function from(table: string) {
    if (!tables[table]) tables[table] = [];
    const filters: ((row: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row = {};
    const api = {
      select() {
        return api;
      },
      insert(value: Row) {
        op = "insert";
        payload = value;
        return api;
      },
      update(value: Row) {
        op = "update";
        payload = value;
        return api;
      },
      delete() {
        op = "delete";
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
      is() {
        return api;
      },
      order() {
        return api;
      },
      limit() {
        return api;
      },
      maybeSingle() {
        return Promise.resolve(finish(true));
      },
      single() {
        return Promise.resolve(finish(false));
      },
      then(resolve: (value: { data: Row[] | null; error: null }) => void) {
        return Promise.resolve(list()).then(resolve);
      },
    };
    function matched() {
      return tables[table].filter((row) => filters.every((filter) => filter(row)));
    }
    function apply() {
      if (op === "insert") {
        const row = { ...payload, id: payload.id || "00000000-0000-4000-8000-000000000099" };
        tables[table].push(row);
        return [row];
      }
      if (op === "update") {
        const hits = matched();
        for (const row of hits) Object.assign(row, payload);
        return hits;
      }
      return matched();
    }
    function list() {
      return { data: apply(), error: null as null };
    }
    function finish(allowEmpty: boolean) {
      const rows = apply();
      if (rows.length === 1) return { data: rows[0], error: null };
      if (allowEmpty && rows.length === 0) return { data: null, error: null };
      return { data: null, error: { message: "several", code: "PGRST116" } };
    }
    return api;
  }
  return { from, tables };
}

function db() {
  return memoryAdmin({
    crm_customers: [{ id: CLIENT, first_name: "Camille", last_name: "Martin", phone: "+33601020304", birth_date: "1980-01-02" }],
    crm_bookings: [{ id: BOOKING, reference: "TB-2026-0096", customer_id: CLIENT }],
    crm_travel_companions: [
      { id: COMPANION, customer_id: CLIENT, first_name: "Victoria", last_name: "Martin", phone: null, email: null, birth_date: "2014-03-03", loyalty: {} },
    ],
    crm_booking_travelers: [
      {
        id: VOYAGEUR,
        booking_id: BOOKING,
        companion_id: COMPANION,
        is_account_holder: false,
        first_name: "Victoria",
        last_name: "Martin",
      },
    ],
    crm_audit_events: [],
    crm_customer_activity: [],
  });
}

function traveler(): ConciergeTraveler {
  return {
    voyageurId: VOYAGEUR,
    bookingId: BOOKING,
    reference: "TB-2026-0096",
    customerId: CLIENT,
    firstName: "Victoria",
    lastName: "Martin",
    usageName: null,
    companionId: COMPANION,
    isHolder: false,
    phone: null,
    email: null,
    birthDate: "2014-03-03",
  };
}

test("le concierge ne note pas une date de naissance et le dit", async () => {
  const admin = db();
  const saved = await commitClientChange(admin as unknown as SupabaseClient, {
    plan: {
      intent: { kind: "contact", name: "Victoria Martin", self: false, reference: null, phone: null, email: null, birthDate: "1991-05-06" },
      traveler: traveler(),
      customerId: CLIENT,
      bookingId: BOOKING,
      reference: "TB-2026-0096",
    },
  });
  assert.equal(saved.ok, true);
  if (saved.ok) assert.equal(saved.summary, BIRTH_AGENCY_REPLY);
  assert.equal(admin.tables.crm_travel_companions[0].birth_date, "2014-03-03");
  assert.equal(JSON.stringify(admin.tables).includes("1991-05-06"), false);
  assert.match(JSON.stringify(admin.tables.crm_audit_events), /agence/);
});

test("un téléphone part sans la date de naissance dite dans le même message", async () => {
  const admin = db();
  const saved = await commitClientChange(admin as unknown as SupabaseClient, {
    plan: {
      intent: {
        kind: "contact",
        name: "Victoria Martin",
        self: false,
        reference: null,
        phone: "+33612345678",
        email: null,
        birthDate: "1991-05-06",
      },
      traveler: traveler(),
      customerId: CLIENT,
      bookingId: BOOKING,
      reference: "TB-2026-0096",
    },
  });
  assert.equal(saved.ok, true);
  if (saved.ok) {
    assert.match(saved.summary, /06 12 34 56 78|\+33 6 12 34 56 78/);
    assert.match(saved.summary, /agence/);
    assert.equal(saved.summary.includes("1991"), false);
  }
  assert.equal(admin.tables.crm_travel_companions[0].phone, "+33612345678");
  assert.equal(admin.tables.crm_travel_companions[0].birth_date, "2014-03-03");
  assert.equal(JSON.stringify(admin.tables).includes("1991-05-06"), false);
});
