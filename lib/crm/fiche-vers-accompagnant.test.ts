import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ficheVersAccompagnant, identityFromHolder, pieceFin, planIdentityFill, planPieces } from "./fiche-vers-accompagnant";
import { McpWriteError } from "./mcp-write";

const SOURCE = "9d91a610-1111-4111-8111-111111111111";
const TITULAIRE = "affd941b-2222-4222-8222-222222222222";
const COMPAGNON = "60bb0570-3333-4333-8333-333333333333";
const STAY = "fe0b4292-4444-4444-8444-444444444444";
const NUMBER = "12AB34567";

type Row = Record<string, unknown>;

function memory(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  const copies: { from: string; to: string }[] = [];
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
      is(column: string, value: unknown) {
        filters.push((row) => (value === null ? row[column] == null : row[column] === value));
        return api;
      },
      maybeSingle() {
        return Promise.resolve(finish(true));
      },
      single() {
        return Promise.resolve(finish(false));
      },
      then(resolve: (value: { data: Row[] | null; error: null }) => void) {
        resolve({ data: apply(), error: null });
      },
    };
    function matched() {
      return tables[table].filter((row) => filters.every((filter) => filter(row)));
    }
    function apply() {
      if (op === "insert") {
        if ("search_text" in payload) throw new Error("search_text");
        const created = { id: payload.id || crypto.randomUUID(), ...payload };
        tables[table].push(created);
        return [created];
      }
      const rows = matched();
      if (op === "update") {
        for (const row of rows) Object.assign(row, payload);
      } else if (op === "delete") {
        tables[table] = tables[table].filter((row) => !rows.includes(row));
      }
      return rows;
    }
    function finish(allowEmpty: boolean) {
      const rows = apply();
      if (rows.length === 1) return { data: rows[0], error: null };
      if (allowEmpty && rows.length === 0) return { data: null, error: null };
      return { data: null, error: { message: "several", code: "PGRST116" } };
    }
    return api;
  }
  return {
    from,
    tables,
    copies,
    copyFile: async (fromPath: string, toPath: string) => {
      copies.push({ from: fromPath, to: toPath });
      return toPath;
    },
  };
}

function seed(extra: Record<string, Row[]> = {}) {
  return memory({
    crm_customers: [
      { id: SOURCE, first_name: "Noe", last_name: "Flam", birth_date: null, sex: null, nationality: null, usage_name: null },
      { id: TITULAIRE, first_name: "Manuel", last_name: "Flam", birth_date: "1979-01-15", sex: "M", nationality: "FR", usage_name: null },
    ],
    crm_bookings: [{ id: STAY, customer_id: TITULAIRE, reference: "TB-2026-0176", billing_customer_id: TITULAIRE }],
    crm_booking_travelers: [
      {
        id: "t-manuel",
        booking_id: STAY,
        companion_id: null,
        is_account_holder: true,
        first_name: "Manuel",
        last_name: "Flam",
      },
      {
        id: "t-noe",
        booking_id: STAY,
        companion_id: "a36e24e5-5555-4555-8555-555555555555",
        is_account_holder: false,
        first_name: "Noe",
        last_name: "Flam",
      },
    ],
    crm_travel_companions: [
      {
        id: COMPAGNON,
        customer_id: TITULAIRE,
        first_name: "Fleur",
        last_name: "Jourdan",
        relationship: "conjoint",
        birth_date: "1979-12-16",
        sex: "F",
        nationality: "FR",
      },
    ],
    crm_travel_documents: [
      {
        id: "doc-noe",
        customer_id: SOURCE,
        companion_id: null,
        booking_id: null,
        traveler_id: null,
        doc_type: "passport",
        number: NUMBER,
        issuing_country: "FR",
        issued_on: null,
        expires_on: "2027-10-10",
        storage_path: `customers/${SOURCE}/documents/passeport.jpg`,
        file_name: "passeport.jpg",
        mime_type: "image/jpeg",
        first_name: "Noe",
        last_name: "Flam",
        birth_date: "2018-03-04",
        sex: "M",
        nationality: "FR",
        place_of_birth: "Paris",
      },
    ],
    crm_transactions: [],
    crm_customer_balances: [],
    crm_audit_events: [],
    ...extra,
  });
}

test("l’identité manquante est remplie, une valeur différente est citée", () => {
  assert.equal(pieceFin(NUMBER), "4567");
  assert.equal(pieceFin("AB"), null);
  const source = identityFromHolder(
    { first_name: "Noe", last_name: "Flam", birth_date: null, sex: null, nationality: null },
    [{ birth_date: "2018-03-04", sex: "M", nationality: "FR", place_of_birth: "Paris" }]
  );
  const filled = planIdentityFill(
    { first_name: "Noé", last_name: "Flam", birth_date: null, sex: "F", nationality: null },
    source
  );
  assert.deepEqual(filled.remplis.sort(), ["date_naissance", "nationalite"]);
  assert.equal(filled.patch.sex, undefined);
  assert.equal(filled.ecarts.some((row) => row.champ === "sexe"), true);
  assert.equal(JSON.stringify(filled).includes(NUMBER), false);
});

test("l’aperçu ne déplace rien et ne renvoie pas le numéro", async () => {
  const db = seed();
  const preview = await ficheVersAccompagnant(
    { source_client_id: SOURCE, titulaire_id: TITULAIRE, lien: "enfant" },
    db as unknown as SupabaseClient,
    { copyFile: db.copyFile }
  );
  assert.equal(preview.apercu, true);
  assert.equal(preview.ecrit, false);
  assert.equal(preview.cree, true);
  assert.equal(preview.notifie, false);
  assert.equal(preview.invite, false);
  assert.equal(preview.fiche_conservee, true);
  assert.equal(preview.pieces[0]?.fin, "4567");
  assert.equal(preview.pieces[0]?.a_un_scan, true);
  assert.equal(preview.sejours.some((row) => row.voyageur_id === "t-noe"), true);
  assert.equal(JSON.stringify(preview).includes(NUMBER), false);
  assert.equal(db.tables.crm_travel_companions.length, 1);
  assert.equal(db.copies.length, 0);
  assert.equal(db.tables.crm_customers.find((row) => row.id === SOURCE)?.first_name, "Noe");
});

test("confirmer sans dry_run false n’écrit pas", async () => {
  const db = seed();
  const preview = await ficheVersAccompagnant(
    { source_client_id: SOURCE, titulaire_id: TITULAIRE, lien: "fils", confirmer: true },
    db as unknown as SupabaseClient,
    { copyFile: db.copyFile }
  );
  assert.equal(preview.ecrit, false);
  assert.equal(preview.lien, "enfant");
  assert.equal(db.copies.length, 0);
});

test("l’écriture copie le scan, rattache le séjour et garde la fiche source", async () => {
  const db = seed();
  const done = await ficheVersAccompagnant(
    { source_client_id: SOURCE, titulaire_id: TITULAIRE, lien: "enfant", dry_run: false, confirmer: true },
    db as unknown as SupabaseClient,
    { copyFile: db.copyFile }
  );
  assert.equal(done.ecrit, true);
  assert.equal(done.notifie, false);
  assert.equal(done.fiche_conservee, true);
  assert.equal(JSON.stringify(done).includes(NUMBER), false);
  const companion = db.tables.crm_travel_companions.find((row) => row.id === done.compagnon_id);
  assert.equal(companion?.customer_id, TITULAIRE);
  assert.equal(companion?.first_name, "Noe");
  assert.equal(companion?.birth_date, "2018-03-04");
  assert.equal(companion?.sex, "M");
  assert.equal(companion?.relationship, "enfant");
  assert.equal("search_text" in (companion || {}), false);
  const copy = db.tables.crm_travel_documents.find((row) => row.companion_id === done.compagnon_id);
  assert.equal(copy?.customer_id, TITULAIRE);
  assert.equal(copy?.number, NUMBER);
  assert.equal(copy?.place_of_birth, "Paris");
  assert.match(String(copy?.storage_path), new RegExp(`^customers/${TITULAIRE}/documents/`));
  assert.equal(db.copies.length, 1);
  assert.equal(db.copies[0]?.from, `customers/${SOURCE}/documents/passeport.jpg`);
  const sourceDoc = db.tables.crm_travel_documents.find((row) => row.id === "doc-noe");
  assert.equal(sourceDoc?.customer_id, SOURCE);
  assert.equal(sourceDoc?.storage_path, `customers/${SOURCE}/documents/passeport.jpg`);
  const line = db.tables.crm_booking_travelers.find((row) => row.id === "t-noe");
  assert.equal(line?.companion_id, done.compagnon_id);
  assert.equal(line?.is_account_holder, false);
  const holder = db.tables.crm_booking_travelers.find((row) => row.id === "t-manuel");
  assert.equal(holder?.is_account_holder, true);
  assert.equal(holder?.companion_id, null);
});

test("un compagnon déjà là est complété sans écraser un sexe différent", async () => {
  const thin = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const db = seed({
    crm_travel_companions: [
      {
        id: COMPAGNON,
        customer_id: TITULAIRE,
        first_name: "Fleur",
        last_name: "Jourdan",
        relationship: "conjoint",
        birth_date: "1979-12-16",
        sex: "F",
        nationality: "FR",
      },
      {
        id: thin,
        customer_id: TITULAIRE,
        first_name: "Noe",
        last_name: "Flam",
        relationship: null,
        birth_date: null,
        sex: "F",
        nationality: null,
      },
    ],
  });
  const done = await ficheVersAccompagnant(
    {
      source_client_id: SOURCE,
      titulaire_id: TITULAIRE,
      lien: "enfant",
      compagnon_id: thin,
      dry_run: false,
      confirmer: true,
    },
    db as unknown as SupabaseClient,
    { copyFile: db.copyFile }
  );
  assert.equal(done.compagnon_id, thin);
  assert.equal(done.cree, false);
  assert.equal(done.identite.ecarts.some((row) => row.champ === "sexe"), true);
  const companion = db.tables.crm_travel_companions.find((row) => row.id === thin);
  assert.equal(companion?.sex, "F");
  assert.equal(companion?.birth_date, "2018-03-04");
  assert.equal(companion?.nationality, "FR");
  assert.equal(companion?.relationship, "enfant");
  assert.equal(db.tables.crm_travel_companions.filter((row) => row.first_name === "Noe").length, 1);
  assert.equal(db.tables.crm_travel_documents.some((row) => row.companion_id === thin), true);
});

test("quatre passeports identiques ne donnent qu’une copie, la plus complète", async () => {
  const same = {
    customer_id: SOURCE,
    companion_id: null,
    traveler_id: null,
    doc_type: "passport",
    number: "18FR7586",
    issuing_country: "FR",
    issued_on: null,
    expires_on: "2029-02-06",
    first_name: "Macha",
    last_name: "Flam",
    mime_type: "image/jpeg",
    file_name: "passeport.jpg",
    authority: null,
    personal_number: null,
    usage_name: null,
    birth_date: null,
    nationality: null,
    sex: null,
    place_of_birth: null,
  };
  const docs = [
    { ...same, id: "vault", booking_id: null, storage_path: `customers/${SOURCE}/documents/coffre.jpg` },
    { ...same, id: "stay-1", booking_id: "b1", storage_path: `customers/${SOURCE}/documents/sejour-1.jpg`, issued_on: "2019-02-07" },
    { ...same, id: "stay-2", booking_id: "b2", storage_path: `customers/${SOURCE}/documents/sejour-2.jpg` },
    { ...same, id: "stay-3", booking_id: "b3", storage_path: `customers/${SOURCE}/documents/sejour-3.jpg` },
  ];
  const planned = planPieces(docs, []);
  assert.equal(planned.pieces.length, 1);
  assert.equal(planned.doublons.length, 3);
  assert.equal(planned.pieces[0]?.sourceId, "stay-1");
  assert.equal(planned.pieces[0]?.delivrance, "2019-02-07");
  assert.equal(planned.pieces[0]?.a_un_scan, true);
  assert.deepEqual(
    planned.doublons.map((row) => row.document_id).sort(),
    ["stay-2", "stay-3", "vault"]
  );
  assert.equal(JSON.stringify(planned).includes("18FR7586"), true);
  assert.equal(planned.pieces[0]?.fin, "7586");

  const db = seed({
    crm_travel_documents: docs.map((doc) => ({ ...doc, birth_date: null, sex: null, nationality: null, place_of_birth: null })),
  });
  const preview = await ficheVersAccompagnant(
    {
      source_client_id: SOURCE,
      titulaire_id: TITULAIRE,
      lien: "enfant",
      compagnon_id: COMPAGNON,
    },
    db as unknown as SupabaseClient,
    { copyFile: db.copyFile }
  );
  assert.equal(preview.ecrit, false);
  assert.equal(preview.pieces.length, 1);
  assert.equal(preview.doublons_ignores.length, 3);
  assert.equal(preview.pieces[0]?.fin, "7586");
  assert.equal(preview.pieces[0]?.expire_le, "2029-02-06");
  assert.equal(JSON.stringify(preview).includes("18FR7586"), false);
  assert.equal(db.copies.length, 0);
  assert.equal(db.tables.crm_travel_documents.length, 4);
});

test("un dossier, un encours ou un grand livre bloque, sans écriture", async () => {
  const withBooking = seed({
    crm_bookings: [
      { id: STAY, customer_id: TITULAIRE, reference: "TB-2026-0176", billing_customer_id: TITULAIRE },
      { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", customer_id: SOURCE, reference: "TB-2026-0220", billing_customer_id: SOURCE },
    ],
  });
  await assert.rejects(
    () =>
      ficheVersAccompagnant(
        { source_client_id: SOURCE, titulaire_id: TITULAIRE, lien: "enfant", dry_run: false, confirmer: true },
        withBooking as unknown as SupabaseClient,
        { copyFile: withBooking.copyFile }
      ),
    (err: unknown) => err instanceof McpWriteError && /TB-2026-0220/.test(err.message) && /Rien n’est déplacé/.test(err.message)
  );
  assert.equal(withBooking.copies.length, 0);

  const withLedger = seed({
    crm_transactions: [{ id: "tx1", customer_id: SOURCE, status: "posted" }],
  });
  await assert.rejects(
    () =>
      ficheVersAccompagnant(
        { source_client_id: SOURCE, titulaire_id: TITULAIRE, lien: "enfant" },
        withLedger as unknown as SupabaseClient
      ),
    /grand livre n’est pas nul/
  );

  const withBalance = seed({
    crm_customer_balances: [{ customer_id: SOURCE, balance: -120, currency: "EUR" }],
  });
  await assert.rejects(
    () =>
      ficheVersAccompagnant(
        { source_client_id: SOURCE, titulaire_id: TITULAIRE, lien: "enfant" },
        withBalance as unknown as SupabaseClient
      ),
    /encours n’est pas nul/
  );
});
