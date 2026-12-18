import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parseClientFilter, parseClientSort } from "./admin-list";
import { simulationCategoryLabel } from "./concierge-simulation-label";
import { applyBookingListFilters } from "./booking-export";
import { carnetPrintLines } from "./carnet-print";
import { clientDebt, shapeClients, whatsappActive } from "./client-list";
import { csvCell, csvDocument, CSV_BOM } from "./csv";
import { customerDeleteBlockReason, mergeTransferLines } from "./customer-delete-guard";
import { inLedgerPeriod, ledgerPeriodBounds, netMargin } from "./ledger-period";
import { passportReminderLinks, passportReminderMessage } from "./passport-reminder";
import { isSafePointLine, safePointBody, safePointLabel, safePointLines } from "./safe-point";
import type { CrmBookingItem } from "./types";

const today = "2026-12-18";

test("le CSV neutralise les formules et garde la virgule du journal", () => {
  const csv = csvDocument(
    ["Nom", "Note"],
    [
      ["Léa", "ok"],
      ["=cmd", "ligne\ndeux"],
      ["-120", 'dit "bonjour"'],
    ]
  );
  assert.equal(csv.startsWith(CSV_BOM), true);
  assert.match(csv, /Nom,Note/);
  assert.match(csv, /'=cmd/);
  assert.match(csv, /"ligne\ndeux"/);
  assert.match(csv, /'-120/);
  assert.match(csv, /"dit ""bonjour"""/);
  assert.equal(csvCell("Alex"), "Alex");
});

test("les filtres clients et le tri", () => {
  assert.equal(parseClientFilter("whatsapp"), "whatsapp");
  assert.equal(parseClientFilter("sans_dossier"), "sans_dossier");
  assert.equal(parseClientSort("solde"), "solde");
  assert.equal(parseClientSort("ailleurs"), "nom");
  assert.equal(whatsappActive({ whatsapp_opt_in_at: "2026-01-01", whatsapp_opt_out_at: null }), true);
  assert.equal(whatsappActive({ whatsapp_opt_in_at: "2026-01-01", whatsapp_opt_out_at: "2026-02-01" }), false);
  const rows = [
    { id: "a", first_name: "Zoé", last_name: "Amar", on_hold: false, whatsapp_opt_in_at: "2026-01-01" },
    { id: "b", first_name: "Léa", last_name: "Bernard", on_hold: true },
    { id: "c", first_name: "Noé", last_name: "Cohen", on_hold: false },
  ];
  const debt = new Map([
    ["a", 10],
    ["c", 80],
  ]);
  const dossierIds = new Set(["a", "b"]);
  const lastStay = new Map([
    ["a", "2026-01-01"],
    ["b", "2026-11-01"],
  ]);
  const blob = (row: (typeof rows)[number]) => `${row.first_name} ${row.last_name}`;
  const base = { q: "", debtorIds: new Set<string>(), dossierIds, lastStay, debt, searchBlob: blob };
  assert.deepEqual(
    shapeClients(rows, { ...base, filter: "whatsapp", sort: "nom" }).map((row) => row.id),
    ["a"]
  );
  assert.deepEqual(
    shapeClients(rows, { ...base, filter: "sans_dossier", sort: "nom" }).map((row) => row.id),
    ["c"]
  );
  assert.deepEqual(
    shapeClients(rows, { ...base, filter: null, sort: "solde" }).map((row) => row.id),
    ["c", "a", "b"]
  );
  assert.deepEqual(
    shapeClients(rows, { ...base, filter: null, sort: "sejour" }).map((row) => row.id),
    ["b", "a", "c"]
  );
  assert.equal(clientDebt([{ balance: -12.5 }, { balance: 4 }]), 12.5);
});

test("la période du grand livre et la marge", () => {
  assert.deepEqual(ledgerPeriodBounds("mois", today), { from: "2026-12-01", to: today });
  assert.deepEqual(ledgerPeriodBounds("trimestre", today), { from: "2026-10-01", to: today });
  assert.deepEqual(ledgerPeriodBounds("annee", today), { from: "2026-01-01", to: today });
  assert.equal(inLedgerPeriod("2026-11-30", "mois", today), false);
  assert.equal(inLedgerPeriod("2026-12-02", "mois", today), true);
  assert.equal(inLedgerPeriod("2020-01-01", "tout", today), true);
  assert.equal(netMargin(1000, 250.5), 749.5);
  assert.equal(netMargin(10, 40), -30);
});

test("une sortie sûre se pointe, une sortie ambiguë non", () => {
  const sure = {
    source: "pliant" as const,
    id: "s",
    party: "Hôtel",
    eurAmount: 120,
    suggestions: [{ bookingId: "b1", itemId: "i1", score: 95, confidence: "haute" as const }],
  };
  const ambiguous = {
    ...sure,
    id: "a",
    suggestions: [
      { bookingId: "b1", itemId: null, score: 92, confidence: "haute" as const },
      { bookingId: "b2", itemId: null, score: 90, confidence: "haute" as const },
    ],
  };
  const soft = { ...sure, id: "m", suggestions: [{ bookingId: "b1", itemId: null, score: 86, confidence: "haute" as const }] };
  const bare = { ...sure, id: "n", suggestions: [] };
  assert.equal(isSafePointLine(sure), true);
  assert.equal(isSafePointLine(ambiguous), false);
  assert.equal(isSafePointLine(soft), false);
  assert.equal(isSafePointLine({ ...sure, coveredNote: "déjà réglée" }), false);
  assert.equal(isSafePointLine({ ...sure, eurAmount: null }), false);
  assert.deepEqual(
    safePointLines([sure, ambiguous, bare]).map((line) => line.id),
    ["s"]
  );
  assert.equal(safePointLabel(2), "Tout pointer (2 sûres)");
  assert.deepEqual(safePointBody(sure), {
    action: "attach",
    source: "pliant",
    id: "s",
    booking_id: "b1",
    item_id: "i1",
  });
  assert.equal(safePointBody(ambiguous), null);
});

test("la relance passeport reste un lien, le carnet PDF ne prend pas les frais", () => {
  const message = passportReminderMessage({ firstName: "Léa", holder: "Léa Martin", expiresOn: "2026-11-05" });
  assert.match(message, /Bonjour Léa/);
  assert.match(message, /votre passeport/);
  const child = passportReminderMessage({ firstName: "Léa", holder: "Noé Martin", expiresOn: "2026-11-05" });
  assert.match(child, /passeport de Noé Martin/);
  const links = passportReminderLinks({
    firstName: "Léa",
    holder: "Léa Martin",
    expiresOn: "2026-11-05",
    phone: "+33 6 12 34 56 78",
    email: "lea@example.com",
  });
  assert.match(links.whatsapp || "", /^https:\/\/wa\.me\/33612345678\?text=/);
  assert.match(links.email || "", /^mailto:lea@example.com\?subject=/);
  assert.equal(links.whatsapp?.includes("api.twilio"), false);
  const lines = carnetPrintLines([
    item({ id: "fee", kind: "fee", title: "Frais", visible_to_client: true }),
    item({
      id: "flight",
      kind: "flight",
      title: "Vol",
      visible_to_client: true,
      start_at: "2026-06-01T09:30:00",
      details: { city_from: "Paris", city_to: "Rome", from: "CDG", to: "FCO", flight_number: "AF123" },
    }),
    item({ id: "hidden", kind: "hotel", title: "Caché", visible_to_client: false }),
  ]);
  assert.deepEqual(lines.map((line) => line.id), ["flight"]);
  assert.equal(lines[0]?.title, "Paris → Rome");
  assert.match(lines[0]?.note || "", /AF123/);
});

test("une fiche avec dossier ou mouvement ne se supprime pas", () => {
  assert.equal(customerDeleteBlockReason({ bookings: 0, movements: 0 }), null);
  assert.match(customerDeleteBlockReason({ bookings: 1, movements: 0 }) || "", /dossiers/);
  assert.match(customerDeleteBlockReason({ bookings: 0, movements: 2 }) || "", /mouvements/);
  assert.deepEqual(mergeTransferLines({ dossiers: 2, compagnons: 1, mouvements: 0, pieces: 3 }), [
    "2 dossiers",
    "1 accompagnant",
    "0 mouvement financier",
    "3 pièces d’identité",
  ]);
  const merge = readFileSync(join(process.cwd(), "lib/crm/merge-customers.ts"), "utf8");
  assert.match(merge, /\["crm_bookings", "customer_id"\]/);
  assert.match(merge, /\["crm_bookings", "billing_customer_id"\]/);
  assert.match(merge, /\["crm_travel_companions", "customer_id"\]/);
  assert.match(merge, /\["crm_transactions", "customer_id"\]/);
});

test("les catégories de simulation ont un libellé français", () => {
  assert.equal(simulationCategoryLabel("sejour"), "Séjour");
  assert.equal(simulationCategoryLabel("avant_depart"), "Avant départ");
  assert.equal(simulationCategoryLabel("petit_dejeuner"), "Petit-déjeuner");
  assert.equal(simulationCategoryLabel("aeroport"), "Aéroport");
  assert.equal(simulationCategoryLabel("formalite"), "Formalité");
  assert.equal(simulationCategoryLabel("ecriture"), "Écriture");
  assert.equal(simulationCategoryLabel("  Meteo "), "Météo");
});

test("l’export des dossiers reprend les filtres de la liste", () => {
  const calls: string[] = [];
  const query = {
    or() {
      return this;
    },
    eq(column: string) {
      calls.push(`eq:${column}`);
      return this;
    },
    neq(column: string) {
      calls.push(`neq:${column}`);
      return this;
    },
    gte(column: string) {
      calls.push(`gte:${column}`);
      return this;
    },
    lt(column: string) {
      calls.push(`lt:${column}`);
      return this;
    },
    in() {
      return this;
    },
    is(column: string) {
      calls.push(`is:${column}`);
      return this;
    },
    not(column: string) {
      calls.push(`not:${column}`);
      return this;
    },
  };
  applyBookingListFilters(query, {
    archivedOnly: false,
    trip: "a-venir",
    visibility: "visible",
    legacyVisibility: false,
    charge: { kind: "none" },
    staffId: "staff",
    today,
  });
  assert.deepEqual(calls, ["is:archived_at", "is:owner_staff_id", "gte:start_date", "neq:status", "eq:visible_to_client"]);
});

function item(partial: Partial<CrmBookingItem> & Pick<CrmBookingItem, "id" | "kind" | "title">): CrmBookingItem {
  return {
    booking_id: "b",
    supplier: null,
    confirmation_ref: null,
    start_at: null,
    end_at: null,
    amount: null,
    include_in_ledger: false,
    sort_order: 0,
    details: {},
    visible_to_client: true,
    source_document_id: null,
    created_at: "",
    updated_at: "",
    ...partial,
  };
}
