import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  bookingMatchesTripPurposeFilter,
  groupBookingsByTripPurpose,
  parseTripPurposeFilter,
  spouseMaySeeTripAmounts,
  spouseMaySeeTripPurpose,
  tripPurposeField,
  tripPurposeLabel,
} from "./trip-purpose";
import { bookingMetaPatch } from "./bookings";
import { classifyClientDossiers } from "./client-dossiers";
import { companyWalletSubject } from "./spouse-admin";
import { stayHidesPricesForViewer } from "./client-price-privacy";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

test("les libellés d’objet et le filtre client restent en français", () => {
  assert.equal(tripPurposeLabel(null), "À confirmer");
  assert.equal(tripPurposeLabel("pro"), "Pro · 100 % entreprise");
  assert.equal(tripPurposeLabel("perso_entreprise"), "Perso · imputé entreprise");
  assert.equal(tripPurposeLabel("perso"), "Perso · payé par le client");
  assert.equal(parseTripPurposeFilter("perso_entreprise"), "perso_entreprise");
  assert.equal(parseTripPurposeFilter("autre"), "tous");
  assert.equal(bookingMatchesTripPurposeFilter("pro", "pro"), true);
  assert.equal(bookingMatchesTripPurposeFilter(null, "pro"), false);
  assert.equal(bookingMatchesTripPurposeFilter("perso", "tous"), true);
  assert.equal(spouseMaySeeTripPurpose("pro"), false);
  assert.equal(spouseMaySeeTripPurpose("perso"), true);
  assert.equal(spouseMaySeeTripAmounts("perso_entreprise"), true);
  assert.equal(spouseMaySeeTripAmounts("perso"), false);
  assert.deepEqual(tripPurposeField(""), { purpose: null });
  assert.equal("error" in tripPurposeField("loisir"), true);
  assert.equal(bookingMetaPatch({ trip_purpose: "perso" }).trip_purpose, "perso");
  assert.equal(bookingMetaPatch({ trip_purpose: "" }).trip_purpose, null);
});

test("le titulaire voit son dossier Pro, le conjoint non", () => {
  const holder = "11111111-1111-4111-8111-111111111111";
  const spouse = "22222222-2222-4222-8222-222222222222";
  const rows = classifyClientDossiers({
    viewer: { id: holder, first_name: "Yanik", last_name: "Benamara" },
    twinIds: [spouse],
    bookings: [{ id: "pro", customer_id: holder, reference: "TB-2026-0285", trip_purpose: "pro" }],
    travelers: [{ booking_id: "pro", is_account_holder: true, first_name: "Yanik", last_name: "Benamara" }],
    companions: [],
  });
  assert.equal(rows[0]?.lien, "titulaire");

  const spouseRows = classifyClientDossiers({
    viewer: { id: spouse, first_name: "Shirley", last_name: "Benamara" },
    twinIds: [holder],
    bookings: [
      { id: "pro", customer_id: holder, reference: "TB-2026-0285", trip_purpose: "pro" },
      { id: "own", customer_id: spouse, reference: "TB-2026-0344", trip_purpose: "perso" },
    ],
    travelers: [
      { booking_id: "pro", is_account_holder: true, first_name: "Yanik", last_name: "Benamara" },
      { booking_id: "own", is_account_holder: true, first_name: "Shirley", last_name: "Benamara" },
    ],
    companions: [],
  });
  assert.deepEqual(
    spouseRows.map((row) => row.id),
    ["own"]
  );
});

test("le conjoint admin ne prend plus le wallet société", () => {
  const viewer = { id: "spouse", company_role: "spouse_admin" as const, first_name: "Shirley", last_name: "Benamara" };
  const kept = companyWalletSubject(viewer, {
    id: "admin",
    company_role: "admin",
    billing_parent_id: null,
    email: null,
    first_name: "Yanik",
    last_name: "Benamara",
    stripe_customer_id: null,
    spending_allowance: null,
  });
  assert.equal(kept.id, "spouse");
});

test("un séjour perso imputé entreprise laisse voir les montants au conjoint", () => {
  const hidden = new Set(["owner"]);
  assert.equal(
    stayHidesPricesForViewer({ id: "spouse", hide_client_prices: false }, "owner", hidden, "perso_entreprise"),
    false
  );
  assert.equal(stayHidesPricesForViewer({ id: "spouse", hide_client_prices: false }, "owner", hidden, "perso"), true);
  assert.equal(stayHidesPricesForViewer({ id: "owner", hide_client_prices: false }, "owner", hidden, "pro"), false);
});

test("les dossiers se rangent par objet, À confirmer compris", () => {
  const groups = groupBookingsByTripPurpose([
    { id: "1", trip_purpose: "pro" },
    { id: "2", trip_purpose: null },
    { id: "3", trip_purpose: "perso" },
  ]);
  assert.equal(groups.find((row) => row.key === "pro")?.bookings.length, 1);
  assert.equal(groups.find((row) => row.key === "a_confirmer")?.bookings.length, 1);
});

test("la migration ajoute trip_purpose et ferme le conjoint hors séjour perso où il voyage", () => {
  const sql = readFileSync(join(root, "supabase/migrations/20261229120000_booking_trip_purpose.sql"), "utf8");
  assert.match(sql, /add column if not exists trip_purpose text/);
  assert.match(sql, /trip_purpose in \('pro', 'perso_entreprise', 'perso'\)/);
  assert.match(sql, /create or replace function crm_private\.spouse_shares_booking/);
  assert.match(sql, /trip_purpose from stay\) in \('perso', 'perso_entreprise'\)/);
  assert.match(sql, /TB-2026-0033/);
  assert.equal(sql.includes("relationship"), false);
  assert.equal(/update\s+public\.crm_/i.test(sql), false);
});
