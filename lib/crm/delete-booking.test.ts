import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deleteBookingById, linkedPliantCards, PLIANT_NOT_FROZEN } from "./delete-booking";
import { thumbStoragePath } from "./file-missing";
import { exclusiveStoragePaths } from "./ids";
import { supprimerDossier } from "./mcp-desk";
import { McpWriteError } from "./mcp-write";

test("keeps passport scans still used by the client vault", () => {
  assert.deepEqual(
    exclusiveStoragePaths(
      ["customers/c/passport.pdf", "bookings/b/copy.pdf"],
      ["customers/c/passport.pdf"]
    ),
    ["bookings/b/copy.pdf"]
  );
});

const CARD = "5057d8a7-02d1-4afd-b792-f936f4e7c3bc";

test("une carte active, sur le dossier ou seulement sur le séjour, bloque la suppression", () => {
  const active = linkedPliantCards({
    bookingCards: [{ pliant_card_id: CARD, status: "active" }],
    registry: [{ pliant_card_id: CARD, status: "active" }],
    stays: [{ state: { pliantCardId: CARD, pliant: "issued" } }],
  });
  assert.equal(active[0]?.frozen, false);

  const stayOnly = linkedPliantCards({
    bookingCards: [],
    registry: [],
    stays: [{ state: { pliantCardId: CARD, pliant: "issued" } }],
  });
  assert.equal(stayOnly[0]?.frozen, false);

  const frozen = linkedPliantCards({
    bookingCards: [{ pliant_card_id: CARD, status: "locked" }],
    registry: [{ pliant_card_id: CARD, status: "locked" }],
    stays: [{ state: { pliantCardId: CARD, pliant: "issued" } }],
  });
  assert.equal(frozen[0]?.frozen, true);
  assert.match(PLIANT_NOT_FROZEN, /gelée/);
});

test("supprimer_dossier exige confirmer et ne part pas si la carte n’est pas gelée", async () => {
  let called = false;
  await assert.rejects(
    () =>
      supprimerDossier(
        { reference: "TB-2026-0147" },
        {
          findBooking: async () => ({ id: "3bb29e58-a60f-4eff-8d55-902db909cafa", reference: "TB-2026-0147" }),
          removeMistaken: async () => {
            called = true;
            return { reference: "TB-2026-0147", sejours: 1, reservations_le: 1 };
          },
        }
      ),
    (err: unknown) => err instanceof McpWriteError && /confirmer true/.test(err.message)
  );
  assert.equal(called, false);

  await assert.rejects(
    () =>
      supprimerDossier(
        { reference: "TB-2026-0147", confirmer: true },
        {
          findBooking: async () => ({ id: "3bb29e58-a60f-4eff-8d55-902db909cafa", reference: "TB-2026-0147" }),
          removeMistaken: async () => {
            throw new Error(PLIANT_NOT_FROZEN);
          },
        }
      ),
    (err: unknown) => err instanceof McpWriteError && err.message === PLIANT_NOT_FROZEN
  );

  const removed = await supprimerDossier(
    { reference: "TB-2026-0147", confirmer: true },
    {
      findBooking: async () => ({ id: "3bb29e58-a60f-4eff-8d55-902db909cafa", reference: "TB-2026-0147" }),
      removeMistaken: async () => ({ reference: "TB-2026-0147", sejours: 1, reservations_le: 1 }),
    }
  );
  assert.equal(removed.supprime, true);
  assert.equal(removed.sejours, 1);
  assert.equal(removed.reservations_le, 1);
});

test("supprimer un dossier garde un fichier encore cité, y compris sous le préfixe listé", async () => {
  const bookingId = "3bb29e58-a60f-4eff-8d55-902db909cafa";
  const otherId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const own = `bookings/${bookingId}/own.pdf`;
  const shared = `bookings/${bookingId}/shared.pdf`;
  const passport = `bookings/${bookingId}/passeport.pdf`;
  const cover = `bookings/${bookingId}/cover.webp`;
  const tables: Record<string, Record<string, unknown>[]> = {
    crm_bookings: [{ id: bookingId, reference: "TB-2026-0148", title: "Rome", cover_image_path: cover }],
    crm_booking_documents: [
      { id: "doc-own", booking_id: bookingId, storage_path: own },
      { id: "doc-shared", booking_id: otherId, storage_path: shared },
    ],
    crm_travel_documents: [{ id: "pass", booking_id: null, customer_id: otherId, storage_path: passport }],
    crm_booking_items: [],
    crm_transactions: [],
  };
  function matches(row: Record<string, unknown>, calls: { method: string; args: unknown[] }[]) {
    return calls.every((call) => {
      if (call.method === "eq") return row[String(call.args[0])] === call.args[1];
      if (call.method === "in") return Array.isArray(call.args[1]) && (call.args[1] as unknown[]).includes(row[String(call.args[0])]);
      return true;
    });
  }
  const admin = {
    from(table: string) {
      const calls: { method: string; args: unknown[] }[] = [];
      const api = {
        select() {
          return api;
        },
        delete() {
          calls.push({ method: "delete", args: [] });
          return api;
        },
        eq(column: string, value: unknown) {
          calls.push({ method: "eq", args: [column, value] });
          return api;
        },
        in(column: string, value: unknown) {
          calls.push({ method: "in", args: [column, value] });
          return api;
        },
        maybeSingle() {
          const rows = (tables[table] || []).filter((row) => matches(row, calls));
          return Promise.resolve({ data: rows[0] ?? null, error: null });
        },
        then(onOk: (value: unknown) => unknown, onErr?: (reason: unknown) => unknown) {
          const filters = calls.filter((call) => call.method !== "delete");
          const hit = (tables[table] || []).filter((row) => matches(row, filters));
          if (calls.some((call) => call.method === "delete")) {
            const ids = new Set(hit.map((row) => row.id).filter(Boolean));
            tables[table] = (tables[table] || []).filter((row) => !hit.includes(row));
            if (table === "crm_bookings") {
              tables.crm_booking_documents = (tables.crm_booking_documents || []).filter((row) => !ids.has(row.booking_id));
              tables.crm_travel_documents = (tables.crm_travel_documents || []).filter((row) => !ids.has(row.booking_id));
            }
          }
          return Promise.resolve({ data: hit, error: null }).then(onOk, onErr);
        },
      };
      return api;
    },
  } as unknown as SupabaseClient;
  const removed: string[][] = [];
  const result = await deleteBookingById(bookingId, {
    admin,
    listFiles: async (prefix) => (prefix === `bookings/${bookingId}` ? [own, shared, passport, cover] : []),
    removeFiles: async (paths) => {
      removed.push(paths);
    },
  });
  assert.equal(result.ok, true);
  const flat = removed.flat();
  assert.equal(flat.includes(own), true);
  assert.equal(flat.includes(cover), true);
  assert.equal(flat.includes(thumbStoragePath(own)), true);
  assert.equal(flat.includes(shared), false);
  assert.equal(flat.includes(passport), false);
  assert.equal(flat.includes(thumbStoragePath(shared)), false);
  assert.equal(tables.crm_booking_documents.some((row) => row.storage_path === shared), true);
  assert.equal(tables.crm_travel_documents.some((row) => row.storage_path === passport), true);
  assert.equal(tables.crm_booking_documents.some((row) => row.storage_path === own), false);
});
