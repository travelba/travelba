import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LeBooking } from "./little-emperors";
import {
  reconcileCancelledLeHotelCards,
  recordLeWebhookEvent,
  reflectLittleEmperorsCancellation,
} from "./little-emperors-sync";

const DOSSIER = "33333333-3333-4333-8333-333333333333";
const CLIENT = "11111111-1111-4111-8111-111111111111";

type Row = Record<string, unknown>;

function memory(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  function from(table: string) {
    const state = {
      op: "select" as "select" | "insert" | "update",
      payload: null as Row | Row[] | null,
      filters: [] as { kind: "eq" | "in"; col: string; val: unknown }[],
      range: null as [number, number] | null,
      limit: null as number | null,
    };
    const api = {
      select() {
        return api;
      },
      insert(payload: Row | Row[]) {
        state.op = "insert";
        state.payload = payload;
        return api;
      },
      update(payload: Row) {
        state.op = "update";
        state.payload = payload;
        return api;
      },
      eq(col: string, val: unknown) {
        state.filters.push({ kind: "eq", col, val });
        return api;
      },
      in(col: string, val: unknown) {
        state.filters.push({ kind: "in", col, val });
        return api;
      },
      limit(count: number) {
        state.limit = count;
        return api;
      },
      range(start: number, end: number) {
        state.range = [start, end];
        return api;
      },
      maybeSingle() {
        return Promise.resolve(run(true));
      },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        return Promise.resolve(run(false)).then(resolve, reject);
      },
    };
    function matches(row: Row) {
      return state.filters.every((filter) => {
        if (filter.kind === "eq") return row[filter.col] === filter.val;
        return Array.isArray(filter.val) && filter.val.includes(row[filter.col]);
      });
    }
    function run(single: boolean) {
      const bucket = tables[table] || (tables[table] = []);
      if (state.op === "insert") {
        const rows = Array.isArray(state.payload) ? state.payload : [state.payload || {}];
        const inserted = rows.map((row) => ({ id: `row-${bucket.length + 1}`, ...row }));
        bucket.push(...inserted);
        return { data: single ? inserted[0] || null : inserted, error: null };
      }
      let hits = bucket.filter(matches);
      if (state.op === "update" && state.payload && !Array.isArray(state.payload)) {
        for (const row of hits) Object.assign(row, state.payload);
      }
      if (state.range) hits = hits.slice(state.range[0], state.range[1] + 1);
      if (state.limit != null) hits = hits.slice(0, state.limit);
      const copies = hits.map((row) => ({ ...row }));
      if (single) return { data: copies[0] || null, error: null };
      return { data: copies, error: null };
    }
    return api;
  }
  return { admin: { from } as unknown as SupabaseClient, tables };
}

function le(patch: Partial<LeBooking> = {}): LeBooking {
  return {
    id: 136925,
    hotel_id: 12,
    hotel_name: "1 Hotel Central Park",
    city: "New York",
    address: null,
    website: null,
    check_in: "2026-12-20",
    check_out: "2026-12-23",
    state: "cancelled",
    confirmation_number: "60735SH287971",
    total_cost: "900",
    currency: "EUR",
    is_cancellable: false,
    cancellation_deadline: null,
    guest_names: [],
    cancellation_policies: [],
    room_types: [],
    benefits: [],
    ...patch,
  };
}

function seed(cardRef = "60735SH287971", leRows?: Row[]) {
  return memory({
    crm_bookings: [{ id: DOSSIER, customer_id: CLIENT, status: "draft", archived_at: null }],
    crm_booking_items: [
      {
        id: "carte-hotel",
        booking_id: DOSSIER,
        kind: "hotel",
        title: "1 Hotel Central Park",
        confirmation_ref: cardRef,
        lifecycle: "active",
        visible_to_client: true,
        amount: 1200,
        include_in_ledger: true,
        start_at: "2026-12-20",
        end_at: "2026-12-23",
        details: { supplier_net: 900 },
      },
    ],
    crm_le_bookings: leRows || [
      {
        id: "le-row",
        le_booking_id: 136925,
        confirmation_number: "60735SH287971",
        state: "booked",
        crm_booking_id: DOSSIER,
        hotel_name: "1 Hotel Central Park",
        city: "New York",
        check_in: "2026-12-20",
        check_out: "2026-12-23",
      },
    ],
    crm_audit_events: [],
    crm_agency_alerts: [],
    crm_le_webhook_events: [],
  });
}

function actions(tables: Record<string, Row[]>) {
  return tables.crm_audit_events.map((row) => row.action);
}

test("ligne stockée booked puis annulation entrante : la carte est annulée et cachée", async () => {
  const db = seed();
  const result = await reflectLittleEmperorsCancellation(
    db.admin,
    DOSSIER,
    le(),
    "little_emperors_sync",
    "sync"
  );
  const card = db.tables.crm_booking_items[0];
  assert.equal(result, "cancelled");
  assert.equal(card?.lifecycle, "cancelled");
  assert.equal(card?.visible_to_client, false);
  assert.equal(card?.amount, 1200);
  assert.equal(card?.include_in_ledger, true);
  assert.equal((card?.details as { supplier_net?: number }).supplier_net, 900);
  assert.deepEqual(actions(db.tables).filter((action) => action === "carte_statut"), ["carte_statut"]);
  assert.deepEqual(actions(db.tables).filter((action) => action === "carte_visibilite"), ["carte_visibilite"]);
  const status = db.tables.crm_audit_events.find((row) => row.action === "carte_statut");
  assert.equal((status?.detail as { source?: string; old?: string; new?: string }).source, "little_emperors_sync");
  assert.equal((status?.detail as { old?: string }).old, "active");
  assert.equal((status?.detail as { new?: string }).new, "cancelled");
  assert.equal(db.tables.crm_agency_alerts.length, 0);
  assert.equal(JSON.stringify(db.tables).includes("whatsapp"), false);

  const again = await reflectLittleEmperorsCancellation(db.admin, DOSSIER, le(), "little_emperors_webhook", "sync");
  assert.equal(again, "already");
  assert.equal(actions(db.tables).filter((action) => action === "carte_statut").length, 1);
});

test("une autre référence encore réservée laisse la carte active et alerte une seule fois", async () => {
  const db = seed("60735SH287971;20083SH263827", [
    {
      id: "le-row",
      le_booking_id: 136925,
      confirmation_number: "60735SH287971",
      state: "booked",
      crm_booking_id: DOSSIER,
    },
    {
      id: "le-autre",
      le_booking_id: 136910,
      confirmation_number: "20083SH263827",
      state: "booked",
      crm_booking_id: DOSSIER,
    },
  ]);
  const result = await reflectLittleEmperorsCancellation(db.admin, DOSSIER, le(), "little_emperors_sync", "sync");
  assert.equal(result, "kept");
  assert.equal(db.tables.crm_booking_items[0]?.lifecycle, "active");
  assert.equal(db.tables.crm_booking_items[0]?.visible_to_client, true);
  assert.equal(actions(db.tables).filter((action) => action === "le_annulation_non_reportee").length, 1);
  assert.equal(db.tables.crm_agency_alerts.length, 1);
  assert.equal(db.tables.crm_agency_alerts[0]?.kind, "pliant");
  assert.equal(db.tables.crm_agency_alerts[0]?.entity_type, "booking");
  assert.equal(db.tables.crm_agency_alerts[0]?.entity_id, DOSSIER);
  assert.match(String(db.tables.crm_agency_alerts[0]?.summary), /60735SH287971/);
  assert.equal(JSON.stringify(db.tables.crm_agency_alerts).includes("guest"), false);

  const again = await reflectLittleEmperorsCancellation(db.admin, DOSSIER, le(), "little_emperors_sync", "sync");
  assert.equal(again, "kept");
  assert.equal(db.tables.crm_agency_alerts.length, 1);
  assert.equal(actions(db.tables).filter((action) => action === "le_annulation_non_reportee").length, 1);
});

test("le rattrapage annule une carte encore active dont la ligne est déjà cancelled", async () => {
  const db = seed("60735SH287971", [
    {
      id: "le-row",
      le_booking_id: 136925,
      confirmation_number: "60735SH287971",
      state: "cancelled",
      crm_booking_id: DOSSIER,
      hotel_id: 12,
      hotel_name: "1 Hotel Central Park",
      city: "New York",
      check_in: "2026-12-20",
      check_out: "2026-12-23",
      guest_names: [],
      cancellation_policies: [],
      room_types: [],
      raw: {},
    },
  ]);
  const first = await reconcileCancelledLeHotelCards(db.admin);
  assert.equal(first.cancelled, 1);
  assert.equal(db.tables.crm_booking_items[0]?.lifecycle, "cancelled");
  assert.equal(db.tables.crm_booking_items[0]?.visible_to_client, false);
  assert.equal(db.tables.crm_le_bookings[0]?.last_error, "Annulée chez Little Emperors. La carte hôtel a été annulée et cachée.");
  const second = await reconcileCancelledLeHotelCards(db.admin);
  assert.equal(second.cancelled, 0);
  assert.equal(actions(db.tables).filter((action) => action === "carte_statut").length, 1);
});

test("le rattrapage ne touche pas une carte qui a aussi une référence encore réservée", async () => {
  const db = seed("60735SH287971;20083SH263827", [
    {
      id: "le-row",
      le_booking_id: 136925,
      confirmation_number: "60735SH287971",
      state: "cancelled",
      crm_booking_id: DOSSIER,
      hotel_name: "1 Hotel Central Park",
      guest_names: [],
      cancellation_policies: [],
      room_types: [],
      raw: {},
    },
    {
      id: "le-autre",
      le_booking_id: 136910,
      confirmation_number: "20083SH263827",
      state: "booked",
      crm_booking_id: DOSSIER,
      hotel_name: "Autre",
      guest_names: [],
      cancellation_policies: [],
      room_types: [],
      raw: {},
    },
  ]);
  const caught = await reconcileCancelledLeHotelCards(db.admin);
  assert.equal(caught.cancelled, 0);
  assert.equal(caught.kept, 1);
  assert.equal(db.tables.crm_booking_items[0]?.lifecycle, "active");
  assert.equal(db.tables.crm_booking_items[0]?.visible_to_client, true);
  await reconcileCancelledLeHotelCards(db.admin);
  assert.equal(db.tables.crm_agency_alerts.length, 1);
});

test("le journal de webhook garde la date utile, l’événement, l’identifiant et le résultat", async () => {
  const db = seed();
  await recordLeWebhookEvent(db.admin, {
    event: "hotel_booking_cancel",
    leBookingId: 136925,
    result: "cancelled",
    crmBookingId: DOSSIER,
  });
  const row = db.tables.crm_le_webhook_events[0];
  assert.equal(row?.event, "hotel_booking_cancel");
  assert.equal(row?.le_booking_id, 136925);
  assert.equal(row?.result, "cancelled");
  assert.equal(row?.crm_booking_id, DOSSIER);
  assert.equal("raw" in (row || {}), false);
  const broken = {
    from() {
      return { insert: async () => ({ error: { message: "relation absente" } }) };
    },
  } as unknown as SupabaseClient;
  await recordLeWebhookEvent(broken, { event: "hotel_booking_cancel", leBookingId: 1, result: "error" });
});

test("le rattrapage ne supprime rien chez Little Emperors et le webhook est tracé", () => {
  const src = readFileSync(new URL("./little-emperors-sync.ts", import.meta.url), "utf8");
  const reconcile = src.slice(
    src.indexOf("export async function reconcileCancelledLeHotelCards"),
    src.indexOf("export type LeWebhookTrace")
  );
  assert.equal(reconcile.includes("cancelLittleEmperorsBooking"), false);
  assert.equal(reconcile.includes("DELETE"), false);
  assert.match(src, /knownRefsForIncoming/);
  assert.match(src, /reconcileCancelledLeHotelCards/);
  const route = readFileSync(new URL("../../app/api/webhooks/little-emperors/route.ts", import.meta.url), "utf8");
  assert.match(route, /traceLeWebhook/);
  assert.match(route, /result: "unauthorized"/);
  assert.match(route, /result: result\.outcome/);
  assert.doesNotMatch(route, /x-access-key|WEBHOOK_KEY|authorization/i);
});
