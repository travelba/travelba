import assert from "node:assert/strict";
import test from "node:test";
import { readHotelChain, readHotelChainProduction } from "./hotel-chain";
import { pliantCardStatusValue } from "./pliant-tx";

type Row = Record<string, unknown>;

function table(rows: Row[], orders: { nullsFirst?: boolean }[], writes: { table: string; status?: string }[], name: string) {
  const filters: { col: string; val: unknown; op: "eq" | "in" }[] = [];
  const api = {
    select() {
      return api;
    },
    eq(col: string, val: unknown) {
      filters.push({ col, val, op: "eq" });
      return api;
    },
    in(col: string, val: unknown[]) {
      filters.push({ col, val, op: "in" });
      return api;
    },
    order(_column: string, options: { nullsFirst?: boolean }) {
      orders.push(options);
      return api;
    },
    limit() {
      return api;
    },
    update(patch: { status?: string }) {
      writes.push({ table: name, status: patch.status });
      return api;
    },
    upsert() {
      return Promise.resolve({ error: null });
    },
    maybeSingle() {
      return Promise.resolve({ data: matched()[0] || null, error: null });
    },
    then(resolve: (value: { data: Row[]; error: null }) => unknown, reject?: (reason: unknown) => unknown) {
      return Promise.resolve({ data: matched(), error: null }).then(resolve, reject);
    },
  };
  function matched() {
    return rows.filter((row) =>
      filters.every((filter) => {
        if (filter.op === "eq") return row[filter.col] === filter.val;
        return Array.isArray(filter.val) && filter.val.includes(row[filter.col]);
      })
    );
  }
  return api;
}

test("le statut Pliant ne renvoie pas le numéro", () => {
  assert.equal(pliantCardStatusValue({ status: "LOCKED", refNum: "4242424242424242" }), "LOCKED");
  assert.equal(pliantCardStatusValue({ cardStatus: "ACTIVE" }), "ACTIVE");
  assert.equal(pliantCardStatusValue(null), null);
});

test("derniere_arrivee suit le passage du cron, pas une date vide", async () => {
  const orders: { nullsFirst?: boolean }[] = [];
  const admin = {
    from(name: string) {
      if (name === "crm_integrations") {
        return table(
          [{ provider: "sync:hotel-arrival", extra: { at: "2026-12-15T15:11:00.000Z" } }],
          orders,
          [],
          name
        );
      }
      return table([{ requested_at: null, claimed_at: null }], orders, [], name);
    },
  };
  const result = await readHotelChainProduction(admin);
  assert.equal(result.derniere_arrivee, "2026-12-15T15:11:00.000Z");
  assert.equal(orders.length > 0 && orders.every((row) => row.nullsFirst === false), true);
});

test("carte_gelee suit le gel Pliant quand la base dit encore active", async () => {
  const writes: { table: string; status?: string }[] = [];
  const admin = {
    from(name: string) {
      if (name === "crm_bookings") {
        return table([{ id: "booking", reference: "TB-2026-0350", title: "Marrakech", status: "confirmed", currency: "EUR" }], [], writes, name);
      }
      if (name === "crm_hotel_arrivals") {
        return table(
          [
            {
              id: "arrival",
              booking_id: "booking",
              booking_item_id: "carte",
              status: "pending",
              blocked_reason: null,
              chain_paused: false,
              pliant_card_id: "card-1",
              card_limit_cents: 66300,
              amount_cents: 66300,
              currency: "EUR",
              requested_at: null,
              relance_count: 0,
              payment_url: null,
              paid_at: null,
              task_note: null,
            },
          ],
          [],
          writes,
          name
        );
      }
      if (name === "crm_booking_items") {
        return table(
          [{ id: "carte", title: "Sofitel", supplier: "Little Emperors", details: { hotel_name: "Sofitel" } }],
          [],
          writes,
          name
        );
      }
      if (name === "crm_booking_cards" || name === "crm_pliant_cards") {
        return table([{ pliant_card_id: "card-1", status: "active" }], [], writes, name);
      }
      return table([], [], writes, name);
    },
  };
  const result = await readHotelChain(admin, {
    dossierId: "booking",
    readCardStatus: async () => "LOCKED",
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.chaines[0]?.carte_gelee, true);
  assert.equal(result.chaines[0]?.demande_envoyee, false);
  assert.equal(writes.some((row) => row.table === "crm_pliant_cards" && row.status === "locked"), true);
  assert.equal(writes.some((row) => row.table === "crm_booking_cards" && row.status === "locked"), true);
});
