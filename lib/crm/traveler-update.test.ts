import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addVoyageur } from "@/lib/crm/mcp-trip";
import { McpWriteError } from "@/lib/crm/mcp-write";
import { updateVoyageur } from "@/lib/crm/traveler-update";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const BOOKING = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const COMPANION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VOYAGEUR = "81844f9d-cd14-44c4-8f1d-5f054407d2be";
const HOLDER_TRAVELER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

type Row = Record<string, unknown>;

function memoryAdmin(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  let seq = 1;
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
      neq(column: string, value: unknown) {
        filters.push((row) => row[column] !== value);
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
        const row = {
          ...payload,
          id: payload.id || `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
        };
        tables[table].push(row);
        return [row];
      }
      if (op === "update") {
        const hits = matched();
        for (const row of hits) Object.assign(row, payload);
        return hits;
      }
      if (op === "delete") {
        const removed = matched();
        tables[table] = tables[table].filter((row) => !removed.includes(row));
        return removed;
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

function seed() {
  return memoryAdmin({
    crm_customers: [
      {
        id: CLIENT,
        first_name: "Camille",
        last_name: "Martin",
        phone: "+33601020304",
        email: "camille@example.com",
        birth_date: "1980-01-02",
      },
    ],
    crm_bookings: [{ id: BOOKING, reference: "TB-2026-0096", customer_id: CLIENT }],
    crm_travel_companions: [
      {
        id: COMPANION,
        customer_id: CLIENT,
        first_name: "Victoria Marie Rebecca",
        last_name: "Martin",
        phone: null,
        email: null,
        loyalty: {},
      },
    ],
    crm_booking_travelers: [
      {
        id: VOYAGEUR,
        booking_id: BOOKING,
        companion_id: COMPANION,
        is_account_holder: false,
        first_name: "Victoria Marie Rebecca",
        last_name: "Martin",
      },
      {
        id: HOLDER_TRAVELER,
        booking_id: BOOKING,
        companion_id: null,
        is_account_holder: true,
        first_name: "Camille",
        last_name: "Martin",
      },
    ],
    crm_travel_documents: [],
  });
}

test("modifier_voyageur met le téléphone sur le compagnon, par voyageur_id", async () => {
  const db = seed();
  const saved = await updateVoyageur(
    { voyageur_id: VOYAGEUR, telephone: "06 12 34 56 78" },
    db as unknown as SupabaseClient
  );
  assert.equal(saved.voyageur_id, VOYAGEUR);
  assert.equal(saved.telephone, "+33612345678");
  assert.equal(saved.ecrit, true);
  const companion = db.tables.crm_travel_companions[0];
  assert.equal(companion.phone, "+33612345678");
  assert.equal("number" in companion, false);
  assert.equal(JSON.stringify(db.tables).includes("12AB34567"), false);
});

test("ajouter_voyageur refuse ce voyageur_id comme compagnon", async () => {
  const db = seed();
  await assert.rejects(
    () => addVoyageur({ dossier_id: BOOKING, compagnon_id: VOYAGEUR }, db as unknown as SupabaseClient),
    (err: unknown) => err instanceof McpWriteError && /n’est pas sur la fiche du client/.test(err.message)
  );
});

test("un autre client et l’e-mail du titulaire sont refusés", async () => {
  const db = seed();
  await assert.rejects(
    () => updateVoyageur({ voyageur_id: VOYAGEUR, telephone: "0612345678" }, db as unknown as SupabaseClient, { customerId: OTHER }),
    /pas sur le dossier de ce client/
  );
  await assert.rejects(
    () => updateVoyageur({ voyageur_id: HOLDER_TRAVELER, email: "autre@example.com" }, db as unknown as SupabaseClient),
    /mettre_a_jour_client/
  );
  const saved = await updateVoyageur(
    { voyageur_id: VOYAGEUR, email: "victoria.contact@example.com" },
    db as unknown as SupabaseClient
  );
  assert.equal(saved.email, "victoria.contact@example.com");
  assert.equal(db.tables.crm_travel_companions[0].email, "victoria.contact@example.com");
});

test("le concierge n’écrit ni la naissance, ni un passeport, ni une MRZ", async () => {
  const db = seed();
  const saved = await updateVoyageur(
    {
      voyageur_id: VOYAGEUR,
      telephone: "06 12 34 56 78",
      date_naissance: "1991-05-06",
      numero_passeport: "12AB34567",
      mrz: "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
    },
    db as unknown as SupabaseClient,
    { concierge: true }
  );
  assert.equal(saved.champs.includes("date_naissance"), false);
  const companion = db.tables.crm_travel_companions[0];
  assert.equal(companion.phone, "+33612345678");
  assert.equal(companion.birth_date, undefined);
  assert.equal(JSON.stringify(db.tables).includes("1991-05-06"), false);
  assert.equal(JSON.stringify(db.tables).includes("12AB34567"), false);
  assert.equal(JSON.stringify(db.tables).includes("P<UTO"), false);
});

test("hors concierge, la date de naissance du voyageur s’écrit encore", async () => {
  const db = seed();
  const saved = await updateVoyageur(
    { voyageur_id: VOYAGEUR, date_naissance: "1991-05-06" },
    db as unknown as SupabaseClient
  );
  assert.equal(saved.champs.includes("date_naissance"), true);
  assert.equal(db.tables.crm_travel_companions[0].birth_date, "1991-05-06");
});

const ORPHAN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const FLIGHT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const HOTEL = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const IL_NUMBER = "AA1111111";
const FR_NUMBER = "BB2222222";

test("un voyageur sans compagnon se corrige, et les cartes suivent sans perdre les liens", async () => {
  const db = seed();
  db.tables.crm_booking_travelers.push({
    id: ORPHAN,
    booking_id: BOOKING,
    companion_id: null,
    is_account_holder: false,
    first_name: "Jonh",
    last_name: "Alman",
  });
  db.tables.crm_booking_items = [
    {
      id: FLIGHT,
      booking_id: BOOKING,
      details: {
        passengers: [
          { first_name: "Jonh", last_name: "Alman", ticket_number: "0570000000001", seat: "12A" },
          { first_name: "Camille", last_name: "Martin", seat: "12B" },
        ],
        party_keys: ["", "holder"],
        ticket_count: 2,
      },
    },
    {
      id: HOTEL,
      booking_id: BOOKING,
      details: {
        guests: "Jonh Alman, Camille Martin",
        rooms: [{ guests: "Jonh Alman, 2 adultes", party_keys: ["holder"], confirmation_ref: "CONF-1" }],
      },
    },
  ];
  const saved = await updateVoyageur(
    {
      voyageur_id: ORPHAN,
      prenoms: "John",
      nom: "Alman",
      date_naissance: "1992-04-03",
      lieu_naissance: "Lyon",
      sexe: "homme",
      nationalite: "française",
      pays_passeport: "Israël",
      numero: IL_NUMBER,
    },
    db as unknown as SupabaseClient
  );
  assert.equal(saved.prenom, "John");
  assert.equal(saved.nom, "Alman");
  assert.equal(saved.ecrit, true);
  assert.equal(saved.passeport, true);
  assert.equal(saved.cartes, 2);
  assert.equal(saved.compagnon_id, null);
  assert.equal(JSON.stringify(saved).includes(IL_NUMBER), false);
  const stay = db.tables.crm_booking_travelers.find((row) => row.id === ORPHAN);
  assert.equal(stay?.first_name, "John");
  assert.equal(stay?.last_name, "Alman");
  assert.equal(stay?.birth_date, "1992-04-03");
  assert.equal(stay?.place_of_birth, "Lyon");
  assert.equal(stay?.sex, "M");
  assert.equal(stay?.nationality, "FR");
  assert.equal(stay?.companion_id, null);
  const flight = db.tables.crm_booking_items.find((row) => row.id === FLIGHT);
  const passengers = (flight?.details as { passengers: Record<string, string>[]; party_keys: string[] }).passengers;
  assert.equal(passengers[0].first_name, "John");
  assert.equal(passengers[0].ticket_number, "0570000000001");
  assert.equal(passengers[0].seat, "12A");
  assert.equal(passengers[1].first_name, "Camille");
  assert.deepEqual((flight?.details as { party_keys: string[] }).party_keys, ["", "holder"]);
  const hotel = db.tables.crm_booking_items.find((row) => row.id === HOTEL);
  const details = hotel?.details as { guests: string; rooms: { guests: string; party_keys: string[]; confirmation_ref: string }[] };
  assert.equal(details.guests, "John Alman, Camille Martin");
  assert.equal(details.rooms[0].guests, "John Alman, 2 adultes");
  assert.deepEqual(details.rooms[0].party_keys, ["holder"]);
  assert.equal(details.rooms[0].confirmation_ref, "CONF-1");
  const il = db.tables.crm_travel_documents.find((row) => row.issuing_country === "IL");
  assert.equal(il?.first_name, "John");
  assert.equal(il?.number, IL_NUMBER);
  assert.equal(il?.traveler_id, ORPHAN);

  const second = await updateVoyageur(
    { voyageur_id: ORPHAN, pays_passeport: "France", numero: FR_NUMBER, nationalite: "FR" },
    db as unknown as SupabaseClient
  );
  assert.equal(JSON.stringify(second).includes(FR_NUMBER), false);
  assert.equal(JSON.stringify(second).includes(IL_NUMBER), false);
  const booklets = db.tables.crm_travel_documents.filter((row) => row.doc_type === "passport" && row.traveler_id === ORPHAN);
  assert.deepEqual(
    booklets.map((row) => row.issuing_country).sort(),
    ["FR", "IL"]
  );
  assert.equal(booklets.find((row) => row.issuing_country === "IL")?.number, IL_NUMBER);
  assert.equal(booklets.find((row) => row.issuing_country === "FR")?.number, FR_NUMBER);
  assert.equal(booklets.find((row) => row.issuing_country === "FR")?.first_name, "John");
  assert.equal(booklets.find((row) => row.issuing_country === "IL")?.nationality ?? null, null);
  assert.equal(booklets.find((row) => row.issuing_country === "FR")?.nationality, "FR");
  assert.equal(stay?.nationality, "FR");
});

test("une clé de carte renomme le bon passager et garde le siège", async () => {
  const db = seed();
  db.tables.crm_booking_items = [
    {
      id: FLIGHT,
      booking_id: BOOKING,
      details: {
        passengers: [
          { first_name: "Victoria", last_name: "Martin", seat: "14A", ticket_number: "0570000000002" },
          { first_name: "Camille", last_name: "Martin", seat: "14B" },
        ],
        party_keys: [`companion:${COMPANION}`, "holder"],
      },
    },
  ];
  await updateVoyageur({ voyageur_id: VOYAGEUR, prenoms: "Victoria Marie" }, db as unknown as SupabaseClient);
  const flight = db.tables.crm_booking_items[0];
  const details = flight.details as { passengers: { first_name: string; seat?: string; ticket_number?: string }[]; party_keys: string[] };
  assert.equal(details.passengers[0].first_name, "Victoria Marie");
  assert.equal(details.passengers[0].seat, "14A");
  assert.equal(details.passengers[0].ticket_number, "0570000000002");
  assert.equal(details.passengers[1].first_name, "Camille");
  assert.deepEqual(details.party_keys, [`companion:${COMPANION}`, "holder"]);
});

test("rattacher_fiche crée un accompagnateur, demande si un homonyme existe, et ne fusionne pas", async () => {
  const db = seed();
  db.tables.crm_booking_travelers.push({
    id: ORPHAN,
    booking_id: BOOKING,
    companion_id: null,
    is_account_holder: false,
    first_name: "Jonh",
    last_name: "Alman",
  });
  await assert.rejects(
    () => updateVoyageur({ voyageur_id: ORPHAN, telephone: "0612345678" }, db as unknown as SupabaseClient),
    /rattacher_fiche/
  );
  db.tables.crm_travel_documents.push({
    id: "doc-orphan",
    customer_id: CLIENT,
    traveler_id: ORPHAN,
    companion_id: null,
    doc_type: "passport",
    issuing_country: "IL",
    number: IL_NUMBER,
  });
  const created = await updateVoyageur(
    { voyageur_id: ORPHAN, prenoms: "John", nom: "Alman", date_naissance: "1992-04-03", rattacher_fiche: true },
    db as unknown as SupabaseClient
  );
  assert.equal(created.rattache, true);
  assert.equal(created.a_confirmer, false);
  assert.equal(db.tables.crm_travel_companions.filter((row) => row.last_name === "Alman").length, 1);
  const companionId = created.compagnon_id;
  assert.equal(db.tables.crm_booking_travelers.find((row) => row.id === ORPHAN)?.companion_id, companionId);
  assert.equal(db.tables.crm_travel_documents.find((row) => row.id === "doc-orphan")?.companion_id, companionId);
  assert.equal(db.tables.crm_travel_documents.find((row) => row.id === "doc-orphan")?.number, IL_NUMBER);
  const again = await updateVoyageur({ voyageur_id: ORPHAN, rattacher_fiche: true }, db as unknown as SupabaseClient);
  assert.equal(again.deja, true);
  assert.equal(db.tables.crm_travel_companions.filter((row) => row.last_name === "Alman").length, 1);

  const other = "abababab-abab-4aba-8aba-abababababab";
  db.tables.crm_booking_travelers.push({
    id: other,
    booking_id: BOOKING,
    companion_id: null,
    is_account_holder: false,
    first_name: "Jonh",
    last_name: "Alman",
    birth_date: "1992-04-03",
  });
  const asked = await updateVoyageur(
    { voyageur_id: other, prenoms: "John", rattacher_fiche: true },
    db as unknown as SupabaseClient
  );
  assert.equal(asked.a_confirmer, true);
  assert.equal(asked.rattache, false);
  assert.equal(db.tables.crm_booking_travelers.find((row) => row.id === other)?.companion_id, null);
  assert.equal(db.tables.crm_travel_companions.filter((row) => row.last_name === "Alman").length, 1);
  const linked = await updateVoyageur(
    { voyageur_id: other, compagnon_id: companionId },
    db as unknown as SupabaseClient
  );
  assert.equal(linked.rattache, true);
  assert.equal(linked.compagnon_id, companionId);
  assert.equal(db.tables.crm_travel_companions.filter((row) => row.last_name === "Alman").length, 1);

  const twin = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc";
  db.tables.crm_booking_travelers.push({
    id: twin,
    booking_id: BOOKING,
    companion_id: null,
    is_account_holder: false,
    first_name: "John",
    last_name: "Alman",
    birth_date: "2010-01-02",
  });
  const separate = await updateVoyageur(
    { voyageur_id: twin, rattacher_fiche: true },
    db as unknown as SupabaseClient
  );
  assert.equal(separate.a_confirmer, false);
  assert.notEqual(separate.compagnon_id, companionId);
  assert.equal(db.tables.crm_travel_companions.filter((row) => row.last_name === "Alman").length, 2);

  const copy = "cccccccc-cccc-4ccc-8ccc-cccccccccccd";
  db.tables.crm_booking_travelers.push({
    id: copy,
    booking_id: BOOKING,
    companion_id: null,
    is_account_holder: false,
    first_name: "John",
    last_name: "Alman",
    birth_date: "1992-04-03",
  });
  const askedAgain = await updateVoyageur({ voyageur_id: copy, rattacher_fiche: true }, db as unknown as SupabaseClient);
  assert.equal(askedAgain.a_confirmer, true);
  assert.equal(db.tables.crm_booking_travelers.find((row) => row.id === copy)?.companion_id, null);
  const forced = await updateVoyageur({ voyageur_id: copy, nouveau: true }, db as unknown as SupabaseClient);
  assert.equal(forced.a_confirmer, false);
  assert.notEqual(forced.compagnon_id, companionId);
  assert.equal(db.tables.crm_travel_companions.filter((row) => row.last_name === "Alman").length, 3);
});

test("renommer la ligne du titulaire renomme sa fiche et son passeport", async () => {
  const db = seed();
  db.tables.crm_travel_documents.push({
    id: "pass-holder",
    customer_id: CLIENT,
    companion_id: null,
    traveler_id: null,
    booking_id: null,
    doc_type: "passport",
    first_name: "Camille",
    number: "12AB34567",
  });
  const saved = await updateVoyageur(
    { voyageur_id: HOLDER_TRAVELER, prenoms: "Camille Jeanne" },
    db as unknown as SupabaseClient
  );
  assert.equal(saved.titulaire, true);
  assert.equal(saved.notifie, false);
  assert.equal(db.tables.crm_customers[0].first_name, "Camille Jeanne");
  assert.equal(db.tables.crm_travel_documents[0].first_name, "Camille Jeanne");
  assert.equal(JSON.stringify(saved).includes("12AB34567"), false);
});

test("détacher la ligne du titulaire la rattache à un accompagnant sans toucher la fiche", async () => {
  const db = seed();
  db.tables.crm_travel_documents.push(
    {
      id: "pass-holder",
      customer_id: CLIENT,
      companion_id: null,
      traveler_id: null,
      booking_id: null,
      doc_type: "passport",
      issuing_country: "FR",
      first_name: "Camille",
      number: "12AB34567",
    },
    {
      id: "pass-comp",
      customer_id: CLIENT,
      companion_id: COMPANION,
      traveler_id: null,
      booking_id: null,
      doc_type: "passport",
      issuing_country: "FR",
      first_name: "Victoria",
      number: "99ZZ00000",
    }
  );
  const saved = await updateVoyageur(
    {
      voyageur_id: HOLDER_TRAVELER,
      detacher_titulaire: true,
      compagnon_id: COMPANION,
      prenoms: "Macha",
      nom: "Flam",
      lien: "enfant",
    },
    db as unknown as SupabaseClient
  );
  assert.equal(saved.titulaire, false);
  assert.equal(saved.detache, true);
  assert.equal(saved.fiche_titulaire, false);
  assert.equal(saved.compagnon_id, COMPANION);
  assert.equal(saved.notifie, false);
  assert.equal(db.tables.crm_customers[0].first_name, "Camille");
  assert.equal(db.tables.crm_customers[0].last_name, "Martin");
  const holderPass = db.tables.crm_travel_documents.find((row) => row.id === "pass-holder");
  const companionPass = db.tables.crm_travel_documents.find((row) => row.id === "pass-comp");
  assert.equal(holderPass?.first_name, "Camille");
  assert.equal(companionPass?.first_name, "Macha");
  const line = db.tables.crm_booking_travelers.find((row) => row.id === HOLDER_TRAVELER);
  assert.equal(line?.is_account_holder, false);
  assert.equal(line?.companion_id, COMPANION);
  assert.equal(line?.first_name, "Macha");
  assert.equal(line?.last_name, "Flam");
  assert.equal(db.tables.crm_travel_companions[0].relationship, "enfant");
  assert.equal(JSON.stringify(saved).includes("12AB34567"), false);
  assert.equal(JSON.stringify(saved).includes("99ZZ00000"), false);
});
