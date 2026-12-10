import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  RESTORE_CARD_PATCH,
  predecessorsToRestore,
  restoreSupersededCard,
  restoreSyncsLedger,
  supersedeUpdate,
} from "./item-succession";

test("l’import ne marque pas une carte remplacée sans identifiant de remplaçante", () => {
  const source = readFileSync(new URL("./ingest-booking.ts", import.meta.url), "utf8");
  assert.match(source, /supersedeUpdate\(/);
  assert.equal(source.includes('lifecycle: "superseded"'), false);
});

test("une carte n’est remplacée que si la remplaçante existe", () => {
  assert.equal(supersedeUpdate(null), null);
  assert.equal(supersedeUpdate("  "), null);
  assert.equal(supersedeUpdate("nouvelle", "nouvelle"), null);
  assert.deepEqual(supersedeUpdate("nouvelle", "ancienne"), {
    lifecycle: "superseded",
    superseded_by: "nouvelle",
  });
});

test("retirer la remplaçante rend l’ancienne active, pas une carte qui part aussi", () => {
  const rows = [
    { id: "ancienne", lifecycle: "superseded", superseded_by: "nouvelle" },
    { id: "nouvelle", lifecycle: "active", superseded_by: null },
    { id: "autre", lifecycle: "superseded", superseded_by: "ailleurs" },
    { id: "partie", lifecycle: "superseded", superseded_by: "nouvelle" },
  ];
  assert.deepEqual(predecessorsToRestore(rows, ["nouvelle"]), ["ancienne", "partie"]);
  assert.deepEqual(predecessorsToRestore(rows, ["nouvelle", "partie"]), ["ancienne"]);
  assert.deepEqual(predecessorsToRestore(rows, []), []);
  assert.equal(restoreSyncsLedger(false), false);
  assert.equal(restoreSyncsLedger(true), true);
});

test("rétablir une carte cachée n’écrit que le cycle de vie", async () => {
  const updates: Record<string, unknown>[] = [];
  const tables: string[] = [];
  const item = {
    id: "carte",
    title: "Six Senses Con Dao",
    kind: "hotel",
    amount: 3737.22,
    details: { hotel_name: "Six Senses Con Dao" },
    lifecycle: "superseded",
    visible_to_client: false,
  };
  const supabase = {
    from(table: string) {
      tables.push(table);
      const api = {
        select() {
          return api;
        },
        update(payload: Record<string, unknown>) {
          updates.push(payload);
          return api;
        },
        eq() {
          return api;
        },
        maybeSingle() {
          return Promise.resolve({ data: item, error: null });
        },
      };
      return api;
    },
  };
  const result = await restoreSupersededCard(supabase as unknown as SupabaseClient, {
    bookingId: "dossier",
    itemId: "carte",
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.prix, 3737.22);
  assert.equal(result.visible_to_client, false);
  assert.equal(result.debite, false);
  assert.deepEqual(updates, [RESTORE_CARD_PATCH]);
  assert.deepEqual(tables, ["crm_booking_items", "crm_booking_items"]);
});

test("une carte active ne se rétablit pas", async () => {
  const supabase = {
    from() {
      const api = {
        select() {
          return api;
        },
        eq() {
          return api;
        },
        maybeSingle() {
          return Promise.resolve({
            data: { id: "carte", title: "Hôtel", kind: "hotel", amount: 10, details: {}, lifecycle: "active", visible_to_client: true },
            error: null,
          });
        },
      };
      return api;
    },
  };
  const result = await restoreSupersededCard(supabase as unknown as SupabaseClient, {
    bookingId: "dossier",
    itemId: "carte",
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.message, "Cette carte n’est pas remplacée.");
});
