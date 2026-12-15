import assert from "node:assert/strict";
import test from "node:test";
import { passportVaultRows, passportVaultToneClass } from "./passport-vault";
import type { CrmBookingTraveler, CrmTravelDocument } from "./types";

function traveler(partial: Partial<CrmBookingTraveler>): CrmBookingTraveler {
  return {
    id: "t1",
    booking_id: "b1",
    companion_id: null,
    is_account_holder: true,
    first_name: "Camille",
    last_name: "Martin",
    created_at: "",
    ...partial,
  };
}

function doc(partial: Partial<CrmTravelDocument>): CrmTravelDocument {
  return {
    id: "d1",
    customer_id: "c1",
    companion_id: null,
    booking_id: null,
    traveler_id: null,
    doc_type: "passport",
    number: "SECRET",
    issuing_country: "FR",
    issued_on: null,
    expires_on: "2030-01-01",
    first_name: "Camille",
    last_name: "Martin",
    birth_date: null,
    nationality: null,
    sex: null,
    place_of_birth: null,
    authority: null,
    personal_number: null,
    storage_path: null,
    file_name: null,
    mime_type: null,
    created_at: "2026-01-01",
    updated_at: "",
    ...partial,
  };
}

test("le coffre du titulaire sans nom de famille est à jour sur le dossier", () => {
  const holder = { first_name: "Stéphane Elie", last_name: "Martin", birth_date: "1983-12-09" };
  const trip = { start_date: "2027-02-16", end_date: "2027-02-22" };
  const rows = passportVaultRows(
    [
      traveler({
        id: "holder",
        first_name: "Stéphane Elie",
        last_name: "Martin",
        is_account_holder: true,
        companion_id: null,
      }),
      traveler({
        id: "child",
        first_name: "Emmy",
        last_name: "Martin",
        is_account_holder: false,
        companion_id: "emmy",
      }),
    ],
    [
      doc({
        id: "holder-vault",
        first_name: "Stéphane Elie",
        last_name: null,
        companion_id: null,
        traveler_id: null,
        booking_id: null,
        expires_on: "2035-09-02",
        number: "HIDDEN",
        storage_path: "customers/c1/documents/holder.jpg",
      }),
      doc({
        id: "child-fiche",
        first_name: "Emmy",
        last_name: "Martin",
        companion_id: "emmy",
        traveler_id: null,
        booking_id: null,
        expires_on: "2030-09-02",
        number: "HIDDEN-E",
      }),
    ],
    "2026-11-04",
    holder,
    trip,
    [{ id: "emmy", first_name: "Emmy", last_name: "Martin" }]
  );
  assert.deepEqual(
    rows.map((row) => `${row.name}:${row.label}`),
    ["Stéphane Martin:Passeport à jour", "Emmy Martin:Passeport à jour"]
  );
  assert.equal(JSON.stringify(rows).includes("HIDDEN"), false);
});

test("le passeport sans nom du titulaire, non relié au voyageur, est à jour", () => {
  const rows = passportVaultRows(
    [
      traveler({
        id: "ilan",
        first_name: "Camille Louise",
        last_name: "Martin",
        is_account_holder: false,
      }),
    ],
    [doc({ first_name: null, last_name: null, expires_on: "2031-06-14", number: null })],
    "2026-10-27",
    { first_name: "Camille Louise", last_name: "Martin", birth_date: null },
    { start_date: "2027-03-21", end_date: "2027-03-28" }
  );
  assert.deepEqual(rows.map((row) => row.label), ["Passeport à jour"]);
});

test("coffre : à jour, bientôt, manquant, sans numéro", () => {
  const rows = passportVaultRows(
    [
      traveler({ id: "ok" }),
      traveler({ id: "soon", first_name: "Léa", last_name: "Martin", is_account_holder: false }),
      traveler({ id: "gap", first_name: "Noé", last_name: "Martin", is_account_holder: false }),
      traveler({ id: "blank", first_name: "Adulte", last_name: "1", is_account_holder: false }),
    ],
    [
      doc({ first_name: "Camille", last_name: "Martin", expires_on: "2030-01-01" }),
      doc({
        id: "d2",
        first_name: "Léa",
        last_name: "Martin",
        expires_on: "2026-10-01",
      }),
    ],
    "2026-09-01"
  );
  assert.deepEqual(
    rows.map((row) => `${row.name}:${row.label}`),
    ["Camille Martin:Passeport à jour", "Léa Martin:Expire bientôt", "Noé Martin:Passeport manquant"]
  );
  assert.equal(JSON.stringify(rows).includes("SECRET"), false);
});

const AUGUST_2027 = { start_date: "2027-08-04", end_date: "2027-08-25" };

test("sur un dossier, le passeport se juge au retour, pas à aujourd’hui", () => {
  const rows = passportVaultRows(
    [
      traveler({ id: "alma", first_name: "Alma" }),
      traveler({ id: "charles", first_name: "Charles-Elie", is_account_holder: false }),
      traveler({ id: "return-day", first_name: "Hugo", is_account_holder: false }),
      traveler({ id: "six", first_name: "Iris", is_account_holder: false }),
      traveler({ id: "short", first_name: "Noé", is_account_holder: false }),
    ],
    [
      doc({ id: "alma", number: null, first_name: "Alma", expires_on: "2027-07-17" }),
      doc({ id: "charles", number: null, first_name: "Charles-Elie", expires_on: "2027-09-12" }),
      doc({ id: "return-day", number: null, first_name: "Hugo", expires_on: "2027-08-25" }),
      doc({ id: "six", number: null, first_name: "Iris", expires_on: "2028-02-25" }),
      doc({ id: "short", number: null, first_name: "Noé", expires_on: "2028-02-24" }),
    ],
    "2026-10-19",
    null,
    AUGUST_2027
  );
  assert.deepEqual(
    rows.map((row) => `${row.name}:${row.label}:${row.tone}`),
    [
      "Alma Martin:Expire avant le retour:alert",
      "Charles-Elie Martin:Moins de 6 mois après le retour:soon",
      "Hugo Martin:Expire avant le retour:alert",
      "Iris Martin:Passeport à jour:ok",
      "Noé Martin:Moins de 6 mois après le retour:soon",
    ]
  );
  assert.match(passportVaultToneClass("alert"), /admin-red/);
  assert.match(passportVaultToneClass("soon"), /C5A880/);

  const withoutTrip = passportVaultRows(
    [
      traveler({ id: "alma", first_name: "Alma" }),
      traveler({ id: "charles", first_name: "Charles-Elie", is_account_holder: false }),
    ],
    [
      doc({ id: "alma", number: null, first_name: "Alma", expires_on: "2027-07-17" }),
      doc({ id: "charles", number: null, first_name: "Charles-Elie", expires_on: "2027-09-12" }),
    ],
    "2026-10-19"
  );
  assert.deepEqual(
    withoutTrip.map((row) => row.label),
    ["Passeport à jour", "Passeport à jour"]
  );
});

test("un passeport en attente ne compte pas comme un livret à jour", () => {
  const rows = passportVaultRows(
    [traveler({ id: "lea", first_name: "Léa", last_name: "Martin", is_account_holder: false })],
    [doc({ first_name: "Léa", last_name: "Martin", needs_review: true, expires_on: "2030-01-01" })],
    "2026-06-01"
  );
  assert.equal(rows[0]?.label, "Passeport à vérifier");
  assert.equal(rows[0]?.tone, "alert");
});
