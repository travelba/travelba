import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { flightCardTitle, flightIata, hotelDisplayName, itemClock, itemPriceLabel } from "@/lib/crm/carnet";
import { quoteFromBoard } from "@/lib/crm/eur-fx";
import { itemSellingAmount } from "@/lib/crm/bookings";
import { ticketTravelerNames } from "@/lib/crm/document-passengers";
import { createClient, McpWriteError, updateBooking, updateClient } from "@/lib/crm/mcp-write";
import {
  addAccueilVip,
  addHotel,
  addVol,
  addVoyageur,
  planSupplierNet,
  updateHotel,
  updateVol,
  validerLecture,
  buildFlightCard,
  buildHotelCard,
  createDossier,
  dossierPayerChoice,
  dropPartyFromDetails,
  flightPrice,
  flightSchedule,
  hotelPrice,
  isoCurrencyCode,
  mergeCompagnon,
  planFlightPassengerRemoval,
  removeCarte,
  removeVoyageur,
  retirerPassagerVol,
  setCarteVisibilite,
  prepareCarnetMessage,
  retargetCompanionDetails,
  travelerSex,
} from "@/lib/crm/mcp-trip";
import type { CrmBookingItem } from "@/lib/crm/types";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const PASSPORT = "12AB34567";

type Row = Record<string, unknown>;

function memoryAdmin(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  const writes: { table: string; op: string }[] = [];
  let seq = 1;

  function nextId() {
    const n = String(seq++).padStart(12, "0");
    return `00000000-0000-4000-8000-${n}`;
  }

  function from(table: string) {
    if (!tables[table]) tables[table] = [];
    const filters: ((row: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row = {};
    let limitN: number | null = null;
    let orderCol: string | null = null;
    let span: { from: number; to: number } | null = null;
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
      is(column: string, value: unknown) {
        filters.push((row) => (value == null ? row[column] == null : row[column] === value));
        return api;
      },
      in(column: string, values: unknown[]) {
        const allowed = new Set(values);
        filters.push((row) => allowed.has(row[column]));
        return api;
      },
      like(column: string, pattern: string) {
        const regex = new RegExp(
          `^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".")}$`,
          "i"
        );
        filters.push((row) => regex.test(String(row[column] ?? "")));
        return api;
      },
      ilike(column: string, pattern: string) {
        return api.like(column, pattern);
      },
      order(column: string) {
        orderCol = column;
        return api;
      },
      limit(count: number) {
        limitN = count;
        return api;
      },
      range(from: number, to: number) {
        span = { from, to };
        return api;
      },
      maybeSingle() {
        return Promise.resolve(finish(true));
      },
      single() {
        return Promise.resolve(finish(false));
      },
      then(resolve: (value: { data: Row[] | null; error: null }) => void, reject?: (err: unknown) => void) {
        return Promise.resolve(list()).then(resolve, reject);
      },
    };

    function matched() {
      let rows = tables[table].filter((row) => filters.every((filter) => filter(row)));
      if (orderCol) {
        const column = orderCol;
        rows = [...rows].sort((a, b) => Number(a[column] || 0) - Number(b[column] || 0));
      }
      if (span) rows = rows.slice(span.from, span.to + 1);
      if (limitN != null) rows = rows.slice(0, limitN);
      return rows;
    }

    function apply() {
      if (op === "insert") {
        writes.push({ table, op });
        const row = { ...payload, id: typeof payload.id === "string" ? payload.id : nextId() };
        tables[table].push(row);
        return [row];
      }
      if (op === "update") {
        writes.push({ table, op });
        const hits = tables[table].filter((row) => filters.every((filter) => filter(row)));
        for (const row of hits) Object.assign(row, payload);
        return hits;
      }
      if (op === "delete") {
        writes.push({ table, op });
        const removed = tables[table].filter((row) => filters.every((filter) => filter(row)));
        tables[table] = tables[table].filter((row) => !removed.includes(row));
        return removed;
      }
      return matched();
    }

    function list() {
      return { data: apply(), error: null };
    }

    function finish(allowEmpty: boolean) {
      const rows = apply();
      if (rows.length === 1) return { data: rows[0], error: null };
      if (allowEmpty && rows.length === 0) return { data: null, error: null };
      return { data: null, error: { message: rows.length ? "several" : "none", code: "PGRST116" } };
    }

    return api;
  }

  return {
    from,
    rpc(name: string) {
      if (name === "crm_next_booking_reference") return Promise.resolve({ data: "TB-2026-0108", error: null });
      return Promise.resolve({ data: null, error: { message: "rpc", code: "42883" } });
    },
    tables,
    writes,
  };
}

function adminOf(seed: Record<string, Row[]>) {
  const db = memoryAdmin(seed);
  return { db, client: db as unknown as SupabaseClient };
}

function customer(id: string, first: string, last: string): Row {
  return {
    id,
    first_name: first,
    last_name: last,
    company_role: null,
    billing_parent_id: null,
    birth_date: null,
    sex: null,
    nationality: null,
    phone: null,
  };
}

function card(row: Row) {
  return row as unknown as CrmBookingItem;
}

test("devises, horaires et prix suivent la carte de l’agence", () => {
  assert.equal(isoCurrencyCode("baht"), "THB");
  assert.equal(isoCurrencyCode("€"), "EUR");
  assert.equal(isoCurrencyCode("xyz"), null);
  assert.equal(travelerSex("Madame"), "F");
  assert.equal(travelerSex("Monsieur"), "M");
  const night = flightSchedule("2026-11-02T22:10", "2026-11-02T06:40", 1);
  assert.equal(night.start_at, "2026-11-02T22:10:00");
  assert.equal(night.end_at, "2026-11-03T06:40:00");
  assert.equal(night.notes, "J+1");
  assert.throws(() => flightSchedule("2026-11-03T10:00", "2026-11-02T08:00", 0), McpWriteError);
  const same = flightPrice({ prix: 450, prixTotal: 450, passengers: 1, devise: "EUR", dossierDevise: "EUR" });
  assert.equal(same.amount, 450);
  assert.equal(same.amountIsTotal, true);
  assert.equal(same.documentAmount, null);
  const shared = flightPrice({ prix: null, prixTotal: 900, passengers: 2, devise: null, dossierDevise: "EUR" });
  assert.equal(shared.amount, 900);
  assert.equal(shared.amountIsTotal, true);
  assert.equal(shared.ticketCount, 2);
  const cents = flightPrice({ prix: 98.6, prixTotal: 492.99, passengers: 5, devise: "EUR", dossierDevise: "EUR" });
  assert.equal(cents.amount, 492.99);
  assert.equal(cents.amountIsTotal, true);
  assert.equal(cents.ticketCount, 5);
  const bare = flightPrice({ prix: null, prixTotal: 492.99, passengers: 0, devise: null, dossierDevise: "EUR" });
  assert.equal(bare.amount, 492.99);
  assert.equal(bare.ticketCount, null);
  assert.equal(bare.amountIsTotal, true);
  const foreignTotal = flightPrice({
    prix: null,
    prixTotal: 492.99,
    passengers: 5,
    devise: "USD",
    dossierDevise: "EUR",
  });
  assert.equal(foreignTotal.amount, null);
  assert.equal(foreignTotal.documentAmount, 492.99);
  assert.equal(foreignTotal.amountIsTotal, true);
  assert.throws(
    () => flightPrice({ prix: 100, prixTotal: 500, passengers: 2, devise: "EUR", dossierDevise: "EUR" }),
    /ne correspondent pas/
  );
  const foreign = hotelPrice({ prix: 12000, devise: "THB", dossierDevise: "EUR" });
  assert.equal(foreign.amount, null);
  assert.equal(foreign.documentAmount, 12000);
  assert.equal(foreign.documentCurrency, "THB");
  const local = hotelPrice({ prix: 8000, devise: "THB", dossierDevise: "THB" });
  assert.equal(local.amount, 8000);
  assert.equal(local.documentAmount, null);
});

test("une carte vol ou hôtel a la forme lue par le carnet", () => {
  const schedule = flightSchedule("2026-11-02T22:10:00", "2026-11-03T06:40:00", 0);
  const flight = buildFlightCard(
    {
      compagnie: "Air France",
      numero: "AF166",
      depart: "CDG",
      arrivee: "BKK",
      villeDepart: "Paris",
      villeArrivee: "Bangkok",
      cabine: "affaires",
      pnr: "ABC123",
      fournisseur: "Amadeus",
      terminalDepart: "2E",
      terminalArrivee: "1",
      schedule,
      price: flightPrice({ prix: 450, prixTotal: null, passengers: 1, devise: "EUR", dossierDevise: "EUR" }),
    },
    [
      {
        id: "00000000-0000-4000-8000-000000000099",
        first_name: "Léa",
        last_name: "Martin",
        companion_id: "00000000-0000-4000-8000-000000000098",
        is_account_holder: false,
      },
    ]
  );
  const flightItem = card({ ...flight, id: "x", details: flight.details });
  assert.equal(flightCardTitle(flightItem), "Paris → Bangkok");
  assert.equal(flightIata(flightItem), "CDG → BKK");
  assert.equal(itemClock(flight.start_at), "22h10");
  assert.equal(flight.details.flight_number, "AF166");
  assert.equal(flight.details.terminal, "2E");
  assert.equal(flight.details.terminal_destination, "1");
  assert.equal(flight.details.airline_iata, "AF");
  assert.equal(flight.details.notes, "J+1");
  assert.equal(flight.details.departure_timezone, "Europe/Paris");
  assert.equal(flight.details.arrival_timezone, "Asia/Bangkok");
  assert.deepEqual(flight.details.party_keys, ["companion:00000000-0000-4000-8000-000000000098"]);
  assert.deepEqual(ticketTravelerNames(flight.details), ["Léa Martin"]);
  assert.equal(itemSellingAmount({ kind: "flight", amount: flight.amount, details: flight.details }), 450);
  const hotel = buildHotelCard({
    nom: "The Siam",
    ville: "Bangkok",
    pays: "Thaïlande",
    arrivee: "2026-11-03",
    depart: "2026-11-06",
    chambre: "Deluxe",
    pension: "petit-déjeuner",
    inclus: ["petit-déjeuner", "transfert"],
    confirmation: "LE-45821",
    fournisseur: "Little Emperors",
    annulation: "Annulation gratuite jusqu’au 1er novembre.",
    price: hotelPrice({ prix: 12000, devise: "THB", dossierDevise: "EUR" }),
    guests: [],
  });
  const hotelItem = card({ ...hotel, id: "h", details: hotel.details });
  assert.equal(hotelDisplayName(hotelItem), "The Siam");
  assert.equal(hotel.title, "The Siam");
  assert.equal(hotel.details.city, "Bangkok");
  assert.equal(hotel.details.country, "Thaïlande");
  assert.equal(itemClock(hotel.start_at), "");
  assert.equal(hotel.amount, null);
  assert.equal(hotel.details.document_currency, "THB");
  assert.equal(hotel.supplier, "Little Emperors");
});

test("creer_dossier reste en préparation, sans invitation ni débit", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const created = await createDossier(
    {
      client_id: CLIENT,
      titre: "Thaïlande",
      destination: "Bangkok",
      date_depart: "2026-11-02",
      date_retour: "2026-11-10",
      notes: "Arrivée de nuit",
      notes_internes: "Suite à confirmer",
      devise: "baht",
    },
    client
  );
  assert.equal(created.reference, "TB-2026-0108");
  assert.equal(created.statut, "non_visible");
  assert.equal(created.visible, false);
  assert.equal(created.notifie, false);
  assert.equal(created.paye_par, "particulier");
  assert.equal(created.societe, null);
  const booking = db.tables.crm_bookings[0];
  assert.equal(booking.payer_kind, "personal");
  assert.equal(booking.billing_company_id, null);
  assert.equal(booking.id, created.id);
  assert.equal(booking.visible_to_client, false);
  assert.equal(booking.status, "draft");
  assert.equal(booking.currency, "THB");
  assert.equal(booking.customer_id, CLIENT);
  assert.equal(booking.notes_client, "Arrivée de nuit");
  assert.equal(booking.notes_internal, "Suite à confirmer");
  assert.equal(db.tables.crm_transactions?.length || 0, 0);
  assert.equal(db.writes.some((write) => /invite|message|whatsapp/i.test(write.table)), false);
  await assert.rejects(() => createDossier({ client_id: OTHER, titre: "Rome" }, client), /Client introuvable/);
  const cityNamed = await createDossier({ client_id: CLIENT, destination: "Montpellier" }, client);
  assert.equal(db.tables.crm_bookings.find((row) => row.id === cityNamed.id)?.title, "Montpellier");
  assert.equal(db.tables.crm_bookings.find((row) => row.id === cityNamed.id)?.destination, "Montpellier");
  const given = await createDossier(
    { client_id: CLIENT, titre: "Hôtel Richer de Belleval", destination: "Montpellier" },
    client
  );
  assert.equal(db.tables.crm_bookings.find((row) => row.id === given.id)?.title, "Hôtel Richer de Belleval");
  await assert.rejects(() => createDossier({ client_id: CLIENT }, client), /titre ou une destination/);
});

test("ajouter_voyageur enregistre le passeport comme la fiche, sans renvoyer le numéro", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin"), customer(OTHER, "Noah", "Bernard")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Thaïlande", devise: "EUR" }, client);
  const added = await addVoyageur(
    {
      dossier_id: dossier.id,
      prenoms: "Léa",
      nom: "Martin",
      civilite: "Madame",
      date_naissance: "1992-04-03",
      lieu_naissance: "Lyon",
      nationalite: "française",
      telephone: "0612345678",
      email: "lea@example.com",
      passeport: {
        numero: PASSPORT,
        delivrance: "2022-01-15",
        expiration: "2032-01-14",
        autorite: "Préfecture de Lyon",
        pays: "Thaïlande",
      },
    },
    client
  );
  assert.equal(added.titulaire, false);
  assert.equal(added.passeport, true);
  assert.equal(added.email_enregistre, false);
  assert.equal(added.notifie, false);
  assert.equal(added.dossier_id, dossier.id);
  assert.equal(JSON.stringify(added).includes(PASSPORT), false);
  const companion = db.tables.crm_travel_companions[0];
  assert.equal(added.compagnon_id, companion.id);
  assert.equal(added.voyageur_id === companion.id, false);
  assert.equal(companion.sex, "F");
  assert.equal(companion.nationality, "FR");
  assert.equal(companion.phone, "+33612345678");
  assert.equal("email" in companion, false);
  assert.equal("place_of_birth" in companion, false);
  const docs = db.tables.crm_travel_documents;
  assert.equal(docs.length, 2);
  for (const doc of docs) {
    assert.equal(doc.number, PASSPORT);
    assert.equal(doc.doc_type, "passport");
    assert.equal(doc.nationality, "FR");
    assert.equal(doc.issuing_country, "TH");
    assert.equal(doc.place_of_birth, "Lyon");
    assert.equal(doc.authority, "Préfecture de Lyon");
    assert.equal(doc.issued_on, "2022-01-15");
    assert.equal(doc.expires_on, "2032-01-14");
  }
  assert.equal(docs.filter((doc) => doc.booking_id == null).length, 1);
  assert.equal(docs.filter((doc) => doc.booking_id === dossier.id && doc.traveler_id === added.voyageur_id).length, 1);
  const holder = await addVoyageur({ dossier_id: dossier.id, prenoms: "Camille", nom: "Martin", sexe: "F" }, client);
  assert.equal(holder.titulaire, true);
  assert.equal(holder.compagnon_id, null);
  assert.equal(db.tables.crm_customers.find((row) => row.id === CLIENT)?.sex, "F");
  await assert.rejects(
    () => addVoyageur({ dossier_id: dossier.id, prenoms: "Léa", nom: "Martin" }, client),
    /déjà sur le séjour/
  );
  await assert.rejects(
    () => addVoyageur({ client_id: OTHER, dossier_id: dossier.id, prenoms: "Inès", nom: "Bernard" }, client),
    /n’appartient pas/
  );
  await assert.rejects(
    () => addVoyageur({ client_id: CLIENT, prenoms: "Léa", nom: "Martin", civilite: "Madame", sexe: "M" }, client),
    /ne correspondent pas/
  );
});

test("ajouter_vol et ajouter_hotel gardent le grand livre d’un séjour caché", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier(
    { client_id: CLIENT, titre: "Thaïlande", destination: "Bangkok", devise: "EUR" },
    client
  );
  const traveler = await addVoyageur(
    { dossier_id: dossier.id, prenoms: "Léa", nom: "Martin", nationalite: "FR" },
    client
  );
  const flight = await addVol(
    {
      reference: dossier.reference,
      compagnie: "Air France",
      numero: "AF166",
      depart_iata: "cdg",
      arrivee_iata: "bkk",
      ville_depart: "Paris",
      ville_arrivee: "Bangkok",
      depart: "2026-11-02T22:10",
      arrivee: "2026-11-02T06:40",
      decalage_jour: 1,
      cabine: "affaires",
      pnr: "ABC123",
      voyageurs: [traveler.voyageur_id],
      prix: 450,
      fournisseur: "Amadeus",
    },
    client
  );
  assert.equal(flight.titre, "Paris → Bangkok");
  assert.equal(flight.prix_vendu, 450);
  assert.equal("prix_billet" in flight, false);
  assert.equal(flight.billets, 1);
  assert.equal(flight.horaire_depart, "2026-11-02T22:10:00+01:00");
  assert.equal(flight.horaire_arrivee, "2026-11-03T06:40:00+07:00");
  assert.equal(flight.fuseau_depart, "Europe/Paris");
  assert.equal(flight.fuseau_arrivee, "Asia/Bangkok");
  assert.equal(flight.visible, false);
  assert.equal(flight.notifie, false);
  assert.equal(flight.devise_dossier, "EUR");
  const flightRow = db.tables.crm_booking_items.find((row) => row.kind === "flight");
  assert.ok(flightRow);
  assert.equal(flightRow.visible_to_client, false);
  assert.equal(flightRow.include_in_ledger, true);
  assert.equal((flightRow.details as Record<string, unknown>).price_mode, "avec");
  assert.equal(flightRow.price_mode, "avec");
  assert.equal(flightRow.confirmation_ref, "ABC123");
  assert.equal(flightRow.start_at, "2026-11-02T22:10:00");
  assert.equal(flightRow.end_at, "2026-11-03T06:40:00");
  const details = flightRow.details as Record<string, unknown>;
  assert.equal(details.notes, "J+1");
  assert.equal(details.airline, "Air France");
  assert.equal(details.from, "CDG");
  assert.equal(details.to, "BKK");
  assert.equal(details.departure_timezone, "Europe/Paris");
  assert.equal(details.arrival_timezone, "Asia/Bangkok");
  assert.equal(itemClock(String(flightRow.start_at)), "22h10");
  assert.equal(flightCardTitle(card(flightRow)), "Paris → Bangkok");
  assert.equal(db.tables.crm_booking_items.some((row) => row.kind === "expense"), false);
  assert.equal(db.tables.crm_transactions?.length || 0, 0);

  const hotel = await addHotel(
    {
      dossier_id: dossier.id,
      nom: "The Siam",
      ville: "Bangkok",
      pays: "Thaïlande",
      arrivee: "2026-11-03",
      depart: "2026-11-06",
      chambre: "Deluxe",
      pension: "petit-déjeuner",
      inclus: "petit-déjeuner\ntransfert",
      confirmation: "LE-45821",
      fournisseur: "Little Emperors",
      prix: 12000,
      devise: "THB",
      annulation: "Annulation gratuite jusqu’au 1er novembre.",
      adresse: "3 Thanon Khao",
      heure_arrivee: "15:00",
      heure_depart: "12:00",
      photos: [{ url: "https://photos.example/siam.jpg", legende: "Suite" }],
      voyageurs: [traveler.voyageur_id],
    },
    client
  );
  assert.equal(hotel.prix_vendu, null);
  assert.equal(hotel.prix_document, 12000);
  assert.equal(hotel.devise, "THB");
  assert.equal(hotel.notifie, false);
  const hotelRow = db.tables.crm_booking_items.find((row) => row.kind === "hotel");
  assert.ok(hotelRow);
  assert.equal(hotelRow.amount, null);
  assert.equal(hotelRow.title, "The Siam");
  assert.equal(hotelRow.supplier, "Little Emperors");
  assert.equal(hotelRow.start_at, "2026-11-03");
  assert.equal(itemClock(String(hotelRow.start_at)), "");
  const hotelDetails = hotelRow.details as Record<string, unknown>;
  assert.equal(hotelDetails.document_amount, 12000);
  assert.equal(hotelDetails.document_currency, "THB");
  assert.equal(hotelDetails.country, "Thaïlande");
  assert.equal(hotelDetails.notes, "Annulation gratuite jusqu’au 1er novembre.");
  assert.deepEqual(hotelDetails.conditions, ["Annulation gratuite jusqu’au 1er novembre."]);
  assert.equal(hotelDetails.address, "3 Thanon Khao");
  assert.equal(hotelDetails.check_in_time, "15:00");
  assert.equal(hotelDetails.check_out_time, "12:00");
  assert.equal((hotelDetails.photos as { url: string }[])[0]?.url, "https://photos.example/siam.jpg");
  assert.equal(JSON.stringify(hotelDetails).includes("total_cost"), false);
  assert.deepEqual(hotelDetails.included, ["petit-déjeuner", "transfert"]);
  assert.equal(hotelDisplayName(card(hotelRow)), "The Siam");
  assert.equal(db.tables.crm_transactions?.length || 0, 0);

  const priced = await addHotel(
    {
      dossier_id: dossier.id,
      nom: "Raffles",
      ville: "Singapour",
      pays: "Singapour",
      arrivee: "2026-11-06",
      depart: "2026-11-08",
      prix: 420,
      devise: "EUR",
    },
    client
  );
  assert.equal(priced.prix_vendu, 420);
  assert.equal(priced.prix_document, null);
  const raffles = db.tables.crm_booking_items.find((row) => row.title === "Raffles");
  assert.equal(raffles?.amount, 420);
  assert.equal((raffles?.details as Record<string, unknown>).document_amount, undefined);
  const booking = db.tables.crm_bookings[0];
  assert.equal(booking.visible_to_client, false);
  assert.equal(Number(booking.total_amount) > 0, true);
  assert.equal(db.tables.crm_transactions?.length || 0, 0);
  await assert.rejects(
    () =>
      addVol(
        {
          dossier_id: dossier.id,
          compagnie: "Air France",
          depart_iata: "BKK",
          arrivee_iata: "CDG",
          depart: "2026-11-10T11:00",
          arrivee: "2026-11-10T18:00",
          prix: 100,
          prix_total: 500,
          voyageurs: [traveler.voyageur_id],
        },
        client
      ),
    /ne correspondent pas/
  );
});

test("un hôtel dans la devise du dossier porte le prix vendu", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Bangkok", devise: "THB" }, client);
  const hotel = await addHotel(
    {
      dossier_id: dossier.id,
      nom: "The Siam",
      arrivee: "2026-11-03",
      depart: "2026-11-06",
      prix: "8 000",
      devise: "THB",
    },
    client
  );
  assert.equal(hotel.prix_vendu, 8000);
  assert.equal(hotel.devise_dossier, "THB");
  assert.equal(db.tables.crm_booking_items[0].amount, 8000);
  assert.equal(db.tables.crm_transactions?.length || 0, 0);
});

test("prix_total est le total du groupe, et modifier_vol garde l’heure locale", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Phuket", devise: "EUR" }, client);
  const lea = await addVoyageur({ dossier_id: dossier.id, prenoms: "Léa", nom: "Martin" }, client);
  const camille = await addVoyageur({ dossier_id: dossier.id, prenoms: "Camille", nom: "Martin" }, client);
  const outbound = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Thai Airways",
      depart_iata: "CDG",
      arrivee_iata: "HKT",
      depart: "2026-12-25T12:10",
      arrivee: "2026-12-26T05:50",
      voyageurs: [lea.voyageur_id, camille.voyageur_id],
      prix_total: 6990,
    },
    client
  );
  assert.equal("prix_billet" in outbound, false);
  assert.equal(outbound.prix_vendu, 6990);
  assert.equal(outbound.billets, 2);
  assert.equal(outbound.horaire_depart, "2026-12-25T12:10:00+01:00");
  assert.equal(outbound.horaire_arrivee, "2026-12-26T05:50:00+07:00");
  const outboundRow = db.tables.crm_booking_items.find((row) => row.id === outbound.id);
  assert.equal(outboundRow?.amount, 6990);
  assert.equal((outboundRow?.details as Record<string, unknown>).amount_is_total, true);
  assert.equal(outboundRow?.start_at, "2026-12-25T12:10:00");
  assert.equal(outboundRow?.end_at, "2026-12-26T05:50:00");
  assert.equal(itemClock(String(outboundRow?.start_at)), "12h10");
  assert.equal((outboundRow?.details as Record<string, unknown>).ticket_count, undefined);
  assert.equal((outboundRow?.details as Record<string, unknown>).departure_timezone, "Europe/Paris");
  assert.equal((outboundRow?.details as Record<string, unknown>).arrival_timezone, "Asia/Bangkok");

  const inbound = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Thai Airways",
      depart_iata: "HKT",
      arrivee_iata: "CDG",
      depart: "2027-01-08T11:55",
      arrivee: "2027-01-08T19:15",
      voyageurs: [lea.voyageur_id, camille.voyageur_id],
      prix_total: 6348,
    },
    client
  );
  assert.equal("prix_billet" in inbound, false);
  assert.equal(inbound.prix_vendu, 6348);
  assert.equal((db.tables.crm_booking_items.find((row) => row.id === inbound.id)?.details as Record<string, unknown>).amount_is_total, true);
  assert.equal(db.tables.crm_booking_items.find((row) => row.id === inbound.id)?.amount, 6348);
  assert.equal(inbound.horaire_depart, "2027-01-08T11:55:00+07:00");
  assert.equal(inbound.horaire_arrivee, "2027-01-08T19:15:00+01:00");
  assert.equal(db.tables.crm_bookings[0].total_amount, 13338);
  assert.equal(db.tables.crm_transactions?.length || 0, 0);

  const corrected = await updateVol(
    {
      dossier_id: dossier.id,
      carte_id: outbound.id,
      depart_iata: "CDG",
      arrivee_iata: "HKT",
      depart: "2026-12-25T12:10",
      arrivee: "2026-12-26T05:50",
      prix_total: 6990,
    },
    client
  );
  assert.equal("prix_billet" in corrected, false);
  assert.equal(corrected.prix_vendu, 6990);
  assert.equal(corrected.billets, 2);
  assert.equal(corrected.horaire_depart, "2026-12-25T12:10:00+01:00");
  assert.equal(corrected.notifie, false);
  const kept = db.tables.crm_booking_items.find((row) => row.id === outbound.id);
  assert.equal(kept?.amount, 6990);
  assert.equal((kept?.details as Record<string, unknown>).amount_is_total, true);
  assert.equal(kept?.start_at, "2026-12-25T12:10:00");
  assert.equal((kept?.details as Record<string, unknown>).ticket_count, undefined);
  assert.equal(db.tables.crm_bookings[0].total_amount, 13338);
  assert.equal(db.tables.crm_transactions?.length || 0, 0);
  await assert.rejects(
    () => updateVol({ dossier_id: dossier.id, carte_id: inbound.id, voyageurs: [] }, client),
    /au moins un voyageur/
  );

  const warned = db.tables.crm_booking_items.find((row) => row.id === outbound.id);
  assert.ok(warned);
  warned.details = {
    ...(warned.details as Record<string, unknown>),
    city_from: "Paris",
    city_to: "Bangkok",
    needs_review: true,
    review_reason: "Les codes IATA de provenance et de destination ne sont pas imprimés",
  };
  warned.title = "Bangkok";
  const cleared = await updateVol(
    { dossier_id: dossier.id, carte_id: outbound.id, depart_iata: "CDG", arrivee_iata: "BKK" },
    client
  );
  assert.equal(cleared.titre, "Paris → Bangkok");
  const clearedRow = db.tables.crm_booking_items.find((row) => row.id === outbound.id);
  assert.equal((clearedRow?.details as Record<string, unknown>).needs_review, undefined);
  assert.equal((clearedRow?.details as Record<string, unknown>).review_reason, undefined);
  assert.equal((clearedRow?.details as Record<string, unknown>).from, "CDG");
  assert.equal((clearedRow?.details as Record<string, unknown>).to, "BKK");

  const other = db.tables.crm_booking_items.find((row) => row.id === inbound.id);
  assert.ok(other);
  other.details = {
    ...(other.details as Record<string, unknown>),
    needs_review: true,
    review_reason: "Horaire illisible.",
  };
  const keptDoubt = await updateVol(
    { dossier_id: dossier.id, carte_id: inbound.id, depart_iata: "HKT", arrivee_iata: "CDG" },
    client
  );
  assert.equal(keptDoubt.notifie, false);
  const keptDoubtRow = db.tables.crm_booking_items.find((row) => row.id === inbound.id);
  assert.equal((keptDoubtRow?.details as Record<string, unknown>).needs_review, true);
  assert.equal((keptDoubtRow?.details as Record<string, unknown>).review_reason, "Horaire illisible.");
  await updateVol(
    { dossier_id: dossier.id, carte_id: inbound.id, effacer_avertissement: true },
    client
  );
  const erased = db.tables.crm_booking_items.find((row) => row.id === inbound.id);
  assert.equal((erased?.details as Record<string, unknown>).needs_review, undefined);
  assert.equal((erased?.details as Record<string, unknown>).review_reason, undefined);
});

test("deux vols à 611,20 et 611,19 sans frais donnent 1 222,39", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Marrakech" }, client);
  const lea = await addVoyageur({ dossier_id: dossier.id, prenoms: "Léa", nom: "Martin" }, client);
  const camille = await addVoyageur({ dossier_id: dossier.id, prenoms: "Camille", nom: "Martin" }, client);
  await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Air France",
      depart_iata: "ORY",
      arrivee_iata: "RAK",
      depart: "2026-10-08T18:45",
      arrivee: "2026-10-08T21:15",
      prix: 611.2,
      sans_frais: true,
    },
    client
  );
  const back = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Air France",
      depart_iata: "RAK",
      arrivee_iata: "ORY",
      depart: "2026-10-11T11:40",
      arrivee: "2026-10-11T16:05",
      prix: 611.19,
      sans_frais: true,
    },
    client
  );
  assert.equal(db.tables.crm_bookings[0].fee_mode ?? null, null);
  assert.equal(db.tables.crm_bookings[0].total_amount, 1222.39);
  const moved = await updateVol(
    { dossier_id: dossier.id, carte_id: back.id, voyageur_ids: [lea.voyageur_id, camille.voyageur_id] },
    client
  );
  assert.equal(moved.billets, 2);
  const onlyLea = await updateVol(
    { dossier_id: dossier.id, carte_id: back.id, voyageur_ids: [lea.voyageur_id] },
    client
  );
  assert.equal(onlyLea.billets, 1);
  const passengers = (db.tables.crm_booking_items.find((row) => row.id === back.id)?.details as { passengers?: { first_name?: string }[] })
    .passengers;
  assert.equal(passengers?.length, 1);
  assert.equal(passengers?.[0]?.first_name, "Léa");
  assert.equal(db.tables.crm_bookings[0].total_amount, 1222.39);
});

test("ajouter_accueil_vip exige un vol et suit son horaire", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Phuket & Krabi", devise: "EUR" }, client);
  const arrival = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Air France",
      numero: "AF956",
      depart_iata: "CDG",
      arrivee_iata: "HKT",
      ville_depart: "Paris",
      ville_arrivee: "Phuket",
      depart: "2026-12-25T23:20",
      arrivee: "2026-12-26T05:50",
    },
    client
  );
  const departure = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Air France",
      numero: "AF157",
      depart_iata: "HKT",
      arrivee_iata: "CDG",
      ville_depart: "Phuket",
      ville_arrivee: "Paris",
      depart: "2027-01-08T11:55",
      arrivee: "2027-01-08T19:15",
    },
    client
  );
  const text = "Ce qui est inclus\n- Arrivée AF956\n- Départ AF157";
  await assert.rejects(
    () =>
      addAccueilVip(
        {
          dossier_id: dossier.id,
          fournisseur: "Coral Thailand",
          type: "arrivee",
          passagers: 2,
          bagages: 4,
          informations: text,
        },
        client
      ),
    /vol/
  );
  await assert.rejects(
    () =>
      addAccueilVip(
        {
          dossier_id: dossier.id,
          fournisseur: "Coral Thailand",
          type: "aller-retour",
          vol_arrivee: arrival.id,
          vol_depart: arrival.id,
          passagers: 2,
          bagages: 4,
          informations: text,
        },
        client
      ),
    /deux vols/
  );
  const vip = await addAccueilVip(
    {
      reference: dossier.reference,
      fournisseur: "Coral Thailand",
      type: "aller_retour",
      vol_arrivee: arrival.id,
      vol_depart: departure.id,
      passagers: 2,
      bagages: 4,
      hotline: "+66 92 915 9515",
      email: "booking@coralthailand.com",
      confirmation: "PNR-021811",
      informations: text,
    },
    client
  );
  assert.equal(vip.notifie, false);
  assert.equal(vip.visible, false);
  assert.equal(vip.titre, "Accueil VIP à Phuket");
  assert.equal(vip.titre.includes("Paris"), false);
  assert.equal(vip.etapes.length, 2);
  assert.equal(vip.etapes[0].horaire, "2026-12-26T05:50:00");
  assert.equal(vip.etapes[0].aeroport, "HKT");
  assert.equal(vip.etapes[1].vol, "AF157");
  const row = db.tables.crm_booking_items.find((item) => item.kind === "accueil_vip");
  assert.equal(row?.include_in_ledger, false);
  assert.equal(row?.amount, null);
  assert.equal(db.tables.crm_transactions?.length || 0, 0);
  await updateVol(
    {
      dossier_id: dossier.id,
      carte_id: arrival.id,
      arrivee: "2026-12-26T06:05",
    },
    client
  );
  const synced = db.tables.crm_booking_items.find((item) => item.id === vip.id);
  const legs = (synced?.details as { legs?: { role: string; at: string }[] }).legs || [];
  assert.equal(legs.find((leg) => leg.role === "arrival")?.at, "2026-12-26T06:05:00");
});

test("une société se facture sur le dossier, sans doublon de SIRET", async () => {
  assert.deepEqual(dossierPayerChoice({ societeId: "", particulier: false, companies: [{ id: "a", sort_order: 0 }] }), {
    payer_kind: "company",
    billing_company_id: "a",
  });
  assert.deepEqual(
    dossierPayerChoice({
      societeId: "",
      particulier: false,
      companies: [
        { id: "b", sort_order: 1 },
        { id: "a", sort_order: 0 },
      ],
    }),
    { payer_kind: "company", billing_company_id: "a" }
  );
  assert.deepEqual(dossierPayerChoice({ societeId: "b", particulier: false, companies: [{ id: "a", sort_order: 0 }, { id: "b", sort_order: 1 }] }), {
    payer_kind: "company",
    billing_company_id: "b",
  });
  assert.deepEqual(dossierPayerChoice({ societeId: "", particulier: true, companies: [{ id: "a", sort_order: 0 }] }), {
    payer_kind: "personal",
    billing_company_id: null,
  });
  assert.equal("error" in dossierPayerChoice({ societeId: "a", particulier: true, companies: [{ id: "a", sort_order: 0 }] }), true);
  assert.deepEqual(dossierPayerChoice({ societeId: "", particulier: false, companies: [] }), {
    payer_kind: "personal",
    billing_company_id: null,
  });
  const { db, client } = adminOf({ crm_customers: [], crm_billing_companies: [] });
  const created = await createClient(
    {
      email: "nilos@example.com",
      prenom: "Camille",
      nom: "Martin",
      raison_sociale: "NILOS FRANCE",
      siret: "732 829 320 00074",
      tva: "FR73282932000",
      adresse: "10 rue de la Paix",
      code_postal: "75002",
      ville: "Paris",
      pays: "France",
    },
    client
  );
  assert.equal(created.invite, false);
  assert.equal(created.societe, "NILOS FRANCE");
  assert.equal(created.siret, "73282932000074");
  assert.equal(db.tables.crm_billing_companies.length, 1);
  const customer = db.tables.crm_customers[0];
  assert.equal(customer.company_name, "NILOS FRANCE");
  assert.equal(customer.siret, "73282932000074");
  assert.equal(customer.billing_city, "Paris");
  assert.equal(customer.billing_country, "FR");
  const updated = await updateClient(
    { id: created.id, siret: "73282932000074", ville: "Lyon" },
    client
  );
  assert.equal(updated.societe_id, created.societe_id);
  assert.equal(db.tables.crm_billing_companies.length, 1);
  assert.equal(db.tables.crm_billing_companies[0].billing_city, "Lyon");
  assert.equal(db.tables.crm_customers[0].billing_city, "Lyon");
  const second = await updateClient(
    { id: created.id, raison_sociale: "EXPONENTIEL", siret: "55210055400013", ville: "Paris" },
    client
  );
  assert.equal(second.societe_id === created.societe_id, false);
  assert.equal(db.tables.crm_billing_companies.length, 2);
  assert.equal(db.tables.crm_customers[0].company_name, "NILOS FRANCE");
  await assert.rejects(() => updateClient({ id: created.id, ville: "Nice" }, client), /Plusieurs sociétés/);
  const primary = await createDossier({ client_id: created.id, titre: "Phuket" }, client);
  assert.equal(primary.paye_par, "société");
  assert.equal(primary.societe, "NILOS FRANCE");
  const billed = await createDossier(
    { client_id: created.id, titre: "Phuket", societe_id: second.societe_id },
    client
  );
  assert.equal(billed.paye_par, "société");
  assert.equal(billed.societe, "EXPONENTIEL");
  assert.equal(billed.notifie, false);
  const booking = db.tables.crm_bookings.find((row) => row.id === billed.id);
  assert.equal(booking?.payer_kind, "company");
  assert.equal(booking?.billing_company_id, second.societe_id);
  assert.equal(booking?.visible_to_client, false);
  const personal = await createDossier({ client_id: created.id, titre: "Rome", particulier: true }, client);
  assert.equal(personal.paye_par, "particulier");
  assert.equal(db.tables.crm_bookings.find((row) => row.id === personal.id)?.payer_kind, "personal");
  assert.equal(db.tables.crm_bookings.find((row) => row.id === personal.id)?.billing_company_id, null);
  const alone = await createClient(
    { email: "seul@example.com", prenom: "Léa", nom: "Martin", societe: "ATELIER" },
    client
  );
  const stay = await createDossier(
    { client_id: alone.id, titre: "Lyon", facturer_societe: true },
    client
  );
  assert.equal(stay.paye_par, "société");
  assert.equal(stay.societe, "ATELIER");
  assert.equal(db.tables.crm_transactions?.length || 0, 0);
  assert.equal(db.writes.some((write) => /invite|message|whatsapp/i.test(write.table)), false);
  const bare = await createClient({ email: "vide@example.com", prenom: "Noa", nom: "Bernard" }, client);
  await assert.rejects(
    () => createDossier({ client_id: bare.id, titre: "Nice", facturer_societe: true }, client),
    /Aucune société/
  );
  await assert.rejects(
    () => createClient({ email: "mauvais@example.com", prenom: "Noa", nom: "Bernard", siret: "123" }, client),
    /14 chiffres/
  );
});

test("un vol à 0 € est accepté, et les frais de billeterie ne s’ouvrent pas", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Tel Aviv", devise: "EUR" }, client);
  const traveler = await addVoyageur({ dossier_id: dossier.id, prenoms: "Léa", nom: "Martin" }, client);
  const flight = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "El Al",
      numero: "LY320",
      depart_iata: "CDG",
      arrivee_iata: "TLV",
      depart: "2026-12-01T10:00",
      arrivee: "2026-12-01T16:00",
      voyageurs: [traveler.voyageur_id],
      prix_total: 0,
    },
    client
  );
  assert.equal(flight.prix_vendu, 0);
  assert.equal("prix_billet" in flight, false);
  assert.equal(
    (db.tables.crm_booking_items.find((row) => row.id === flight.id)?.details as Record<string, unknown>).amount_is_total,
    true
  );
  assert.equal(db.tables.crm_booking_items.some((row) => row.kind === "expense"), false);
  assert.equal(db.tables.crm_bookings[0].fee_mode ?? null, null);
  assert.equal(
    (db.tables.crm_booking_items.find((row) => row.id === flight.id)?.details as Record<string, unknown>).price_mode,
    "sans"
  );
  assert.equal(db.tables.crm_booking_items.find((row) => row.id === flight.id)?.price_mode, "sans");
  assert.equal(db.tables.crm_bookings[0].total_amount, 0);
  await assert.rejects(
    () =>
      updateVol(
        { dossier_id: dossier.id, carte_id: flight.id, prix_total: -1 },
        client
      ),
    /positif ou nul/
  );
});

test("sans_frais retire les frais déjà créés, et retirer_carte annule le débit", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Tel Aviv", devise: "EUR" }, client);
  db.tables.crm_bookings[0].visible_to_client = true;
  const traveler = await addVoyageur({ dossier_id: dossier.id, prenoms: "Léa", nom: "Martin" }, client);
  const flight = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "El Al",
      numero: "LY320",
      depart_iata: "CDG",
      arrivee_iata: "TLV",
      depart: "2026-12-01T10:00",
      arrivee: "2026-12-01T16:00",
      voyageurs: [traveler.voyageur_id],
      prix: 200,
    },
    client
  );
  db.tables.crm_booking_items.push({
    id: "frais-existant",
    booking_id: dossier.id,
    kind: "expense",
    title: "Frais de billeterie (1 billet)",
    amount: 25,
    include_in_ledger: true,
    details: { auto_fee: "ticketing" },
    lifecycle: "active",
    visible_to_client: false,
  });
  const cleared = await updateVol({ dossier_id: dossier.id, carte_id: flight.id, sans_prix: true }, client);
  assert.equal(cleared.notifie, false);
  assert.equal(db.tables.crm_booking_items.find((row) => row.id === flight.id)?.price_mode, "sans");
  assert.equal(
    (db.tables.crm_booking_items.find((row) => row.id === flight.id)?.details as Record<string, unknown>).price_mode,
    "sans"
  );
  const kept = db.tables.crm_booking_items.find((row) => row.id === "frais-existant");
  assert.equal(kept?.amount, 25);
  assert.equal(db.tables.crm_bookings[0].fee_mode ?? null, null);
  const again = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "El Al",
      numero: "LY325",
      depart_iata: "TLV",
      arrivee_iata: "CDG",
      depart: "2026-12-08T10:00",
      arrivee: "2026-12-08T14:00",
      prix: 200,
    },
    client
  );
  assert.equal(db.tables.crm_booking_items.filter((row) => row.kind === "expense").length, 1);
  const removed = await removeCarte({ dossier_id: dossier.id, carte_id: again.id }, client);
  assert.equal(removed.retiree, true);
  assert.equal(removed.notifie, false);
  assert.equal(removed.justificatifs_retires, 0);
  assert.equal(db.tables.crm_booking_items.some((row) => row.id === again.id), false);
});

test("retirer_carte retire le justificatif de la carte, pas le PDF encore sur l’autre vol", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Tel Aviv", devise: "EUR" }, client);
  const aller = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "El Al",
      numero: "LY320",
      depart_iata: "CDG",
      arrivee_iata: "TLV",
      depart: "2026-12-01T10:00",
      arrivee: "2026-12-01T16:00",
      prix: 0,
    },
    client
  );
  const retour = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "El Al",
      numero: "LY325",
      depart_iata: "TLV",
      arrivee_iata: "CDG",
      depart: "2026-12-08T10:00",
      arrivee: "2026-12-08T14:00",
      prix: 0,
    },
    client
  );
  const sha = "ab".repeat(32);
  const docAller = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const docRetour = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  const shared = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
  db.tables.crm_booking_documents = [
    {
      id: docAller,
      booking_id: dossier.id,
      booking_item_id: aller.id,
      content_sha256: sha,
      extracted: null,
      visible_to_client: true,
      storage_path: "billets/aller.pdf",
      created_at: "2026-11-01T10:00:00.000Z",
    },
    {
      id: docRetour,
      booking_id: dossier.id,
      booking_item_id: retour.id,
      content_sha256: sha,
      extracted: null,
      visible_to_client: true,
      storage_path: "billets/retour.pdf",
      created_at: "2026-11-01T11:00:00.000Z",
    },
    {
      id: shared,
      booking_id: dossier.id,
      booking_item_id: aller.id,
      content_sha256: "cd".repeat(32),
      extracted: { page: 1 },
      visible_to_client: true,
      storage_path: "billets/partage.pdf",
      created_at: "2026-11-01T12:00:00.000Z",
    },
  ];
  const allerRow = db.tables.crm_booking_items.find((row) => row.id === aller.id);
  const retourRow = db.tables.crm_booking_items.find((row) => row.id === retour.id);
  if (allerRow) allerRow.source_document_id = shared;
  if (retourRow) retourRow.source_document_id = shared;

  const removed = await removeCarte({ dossier_id: dossier.id, carte_id: aller.id }, client);
  assert.equal(removed.retiree, true);
  assert.equal(removed.notifie, false);
  assert.equal(removed.justificatifs_retires, 1);
  assert.equal(db.tables.crm_booking_items.some((row) => row.id === aller.id), false);
  assert.equal(db.tables.crm_booking_items.some((row) => row.id === retour.id), true);

  const gone = db.tables.crm_booking_documents.find((row) => row.id === docAller);
  assert.equal(gone?.content_sha256, null);
  assert.equal(gone?.booking_item_id, null);
  assert.equal(gone?.visible_to_client, false);
  assert.equal(gone?.storage_path, "billets/aller.pdf");
  const archive = (gone?.extracted as { tri_piece?: { empreinte?: string } } | null)?.tri_piece;
  assert.equal(archive?.empreinte, sha);

  const kept = db.tables.crm_booking_documents.find((row) => row.id === docRetour);
  assert.equal(kept?.booking_item_id, retour.id);
  assert.equal(kept?.content_sha256, sha);
  assert.equal(kept?.storage_path, "billets/retour.pdf");
  assert.equal((kept?.extracted as { tri_piece?: unknown } | null)?.tri_piece, undefined);

  const still = db.tables.crm_booking_documents.find((row) => row.id === shared);
  assert.equal(still?.booking_item_id, retour.id);
  assert.equal(still?.content_sha256, "cd".repeat(32));
  assert.equal(still?.storage_path, "billets/partage.pdf");
  assert.equal((still?.extracted as { page?: number; tri_piece?: unknown }).page, 1);
  assert.equal((still?.extracted as { tri_piece?: unknown }).tri_piece, undefined);
});

test("ajouter le titulaire avec sa date et ses prénoms ne crée pas de compagnon", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Rome" }, client);
  const added = await addVoyageur(
    {
      dossier_id: dossier.id,
      prenoms: "Camille Louise",
      nom: "Martin",
      date_naissance: "1988-04-02",
      sexe: "M",
    },
    client
  );
  assert.equal(added.titulaire, true);
  assert.equal(added.compagnon_id, null);
  assert.equal(added.notifie, false);
  assert.equal(db.tables.crm_travel_companions.length, 0);
  assert.equal(db.tables.crm_customers.find((row) => row.id === CLIENT)?.birth_date, "1988-04-02");
  assert.equal(db.tables.crm_booking_travelers[0]?.is_account_holder, true);
  const child = await addVoyageur(
    {
      dossier_id: dossier.id,
      prenoms: "Louise",
      nom: "Martin",
      date_naissance: "2021-03-26",
    },
    client
  );
  assert.equal(child.titulaire, false);
  assert.equal(db.tables.crm_travel_companions.length, 1);
  assert.notEqual(child.compagnon_id, null);
});

test("deux frères homonymes ne prennent pas la fiche l’un de l’autre", async () => {
  const elise = "77777777-7777-4777-8777-777777777777";
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Samuel", "Chocron")],
    crm_billing_companies: [],
    crm_travel_companions: [
      {
        id: elise,
        customer_id: CLIENT,
        first_name: "Élise Emmanuelle Alexandra",
        last_name: "Saada",
        usage_name: "Chocron",
        birth_date: "1990-03-12",
        sex: "F",
      },
    ],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Agadir" }, client);
  await addVoyageur({ dossier_id: dossier.id, compagnon_id: elise }, client);
  const onFiche = await addVoyageur(
    {
      client_id: CLIENT,
      prenoms: "Joseph Elie Jacob",
      nom: "CHOCRON",
      date_naissance: "2022-05-21",
      sexe: "M",
    },
    client
  );
  assert.equal(onFiche.titulaire, false);
  assert.equal(onFiche.dossier_id, null);
  assert.notEqual(onFiche.compagnon_id, elise);
  const eliseRow = () => db.tables.crm_travel_companions.find((row) => row.id === elise);
  assert.equal(eliseRow()?.first_name, "Élise Emmanuelle Alexandra");
  assert.equal(eliseRow()?.birth_date, "1990-03-12");
  assert.equal(eliseRow()?.sex, "F");
  const added = await addVoyageur(
    {
      dossier_id: dossier.id,
      prenoms: "Joseph Elie Jacob",
      nom: "Chocron",
      date_naissance: "2022-05-21",
    },
    client
  );
  assert.equal(added.compagnon_id, onFiche.compagnon_id);
  assert.equal(
    db.tables.crm_booking_travelers.find((row) => row.id === added.voyageur_id)?.companion_id,
    onFiche.compagnon_id
  );
  assert.equal(eliseRow()?.birth_date, "1990-03-12");
  await assert.rejects(
    () =>
      addVoyageur(
        {
          dossier_id: dossier.id,
          prenoms: "Joseph Elie Jacob",
          nom: "Chocron",
          date_naissance: "2022-05-21",
        },
        client
      ),
    /déjà sur le séjour/
  );
  const brother = await addVoyageur(
    {
      client_id: CLIENT,
      prenoms: "Joseph Elie Jacob",
      nom: "Chocron",
      date_naissance: "2018-02-02",
    },
    client
  );
  assert.notEqual(brother.compagnon_id, onFiche.compagnon_id);
  assert.notEqual(brother.compagnon_id, elise);
  assert.equal(db.tables.crm_travel_companions.find((row) => row.id === onFiche.compagnon_id)?.birth_date, "2022-05-21");
  assert.equal(db.tables.crm_travel_companions.find((row) => row.id === brother.compagnon_id)?.birth_date, "2018-02-02");
  assert.equal(eliseRow()?.first_name, "Élise Emmanuelle Alexandra");
  await assert.rejects(
    () =>
      addVoyageur(
        {
          client_id: CLIENT,
          compagnon_id: elise,
          prenoms: "Joseph Elie Jacob",
          nom: "Chocron",
          date_naissance: "2022-05-21",
        },
        client
      ),
    /ne correspond pas/
  );
  assert.equal(eliseRow()?.birth_date, "1990-03-12");
});

test("la société d’un dossier se choisit, et une société vide se retire", async () => {
  const filled = "88888888-8888-4888-8888-888888888888";
  const empty = "99999999-9999-4999-8999-999999999999";
  const shell = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const fund = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Samuel", "Chocron")],
    crm_billing_companies: [
      {
        id: filled,
        customer_id: CLIENT,
        company_name: "Chocron SAS",
        siret: "73282932000074",
        sort_order: 0,
      },
      {
        id: empty,
        customer_id: CLIENT,
        company_name: " ",
        siret: null,
        vat_number: null,
        billing_email: null,
        billing_address_line: null,
        billing_postal_code: null,
        billing_city: null,
        sort_order: 1,
      },
      {
        id: shell,
        customer_id: CLIENT,
        company_name: null,
        siret: null,
        sort_order: 2,
      },
      {
        id: fund,
        customer_id: CLIENT,
        company_name: null,
        siret: null,
        funding: "pro",
        sort_order: 3,
      },
    ],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Agadir", particulier: true }, client);
  const billed = await updateBooking({ id: dossier.id, societe_id: filled }, client);
  assert.equal(billed.paye_par, "société");
  assert.equal(billed.societe, "Chocron SAS");
  assert.equal(billed.societe_id, filled);
  assert.equal(db.tables.crm_bookings[0].payer_kind, "company");
  assert.equal(db.tables.crm_bookings[0].billing_company_id, filled);
  await assert.rejects(
    () => updateBooking({ id: dossier.id, societe_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }, client),
    /n’est pas sur la fiche/
  );
  const removed = await updateClient({ id: CLIENT, supprimer_societe_id: empty }, client);
  assert.equal(removed.societe_retiree, true);
  assert.equal(db.tables.crm_billing_companies.some((row) => row.id === empty), false);
  assert.equal(db.tables.crm_customers.find((row) => row.id === CLIENT)?.company_name, "Chocron SAS");
  await assert.rejects(() => updateClient({ id: CLIENT, supprimer_societe_id: filled }, client), /pas vide/);
  await assert.rejects(() => updateClient({ id: CLIENT, supprimer_societe_id: fund }, client), /compte société/);
  await updateBooking({ id: dossier.id, societe_id: shell }, client);
  await assert.rejects(() => updateClient({ id: CLIENT, supprimer_societe_id: shell }, client), /utilisée/);
  const personal = await updateBooking({ id: dossier.id, particulier: true }, client);
  assert.equal(personal.paye_par, "particulier");
  assert.equal(personal.societe_id, null);
  assert.equal(db.tables.crm_bookings[0].billing_company_id, null);
  const gone = await updateClient({ id: CLIENT, supprimer_societe_id: shell }, client);
  assert.equal(gone.societe_retiree, true);
  assert.equal(db.tables.crm_billing_companies.some((row) => row.id === shell), false);
  assert.equal(db.tables.crm_billing_companies.some((row) => row.id === filled), true);
});

test("le nom d’usage et le premier prénom rattachent le compagnon, et le doublon sans pièce se retire", async () => {
  const kept = "33333333-3333-4333-8333-333333333333";
  const thin = "44444444-4444-4444-8444-444444444444";
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Benjamin", "Martin")],
    crm_billing_companies: [],
    crm_travel_companions: [
      {
        id: kept,
        customer_id: CLIENT,
        first_name: "Victoria Marie Rebecca",
        last_name: "Tetard",
        usage_name: "Martin",
      },
      { id: thin, customer_id: CLIENT, first_name: "Victoria", last_name: "Martin", usage_name: null },
    ],
    crm_travel_documents: [
      {
        id: "55555555-5555-4555-8555-555555555555",
        customer_id: CLIENT,
        companion_id: kept,
        doc_type: "passport",
        number: "SECRET",
      },
    ],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Tel Aviv" }, client);
  const added = await addVoyageur({ dossier_id: dossier.id, prenoms: "Victoria", nom: "Martin" }, client);
  assert.equal(added.compagnon_id, kept);
  assert.equal(added.notifie, false);
  assert.equal(JSON.stringify(added).includes("SECRET"), false);
  assert.equal(db.tables.crm_travel_companions.length, 2);
  const traveler = db.tables.crm_booking_travelers[0];
  assert.equal(traveler.companion_id, kept);
  assert.equal(traveler.first_name, "Victoria Marie Rebecca");
  assert.equal(traveler.last_name, "Tetard");
  await removeVoyageur({ dossier_id: dossier.id, voyageur_id: added.voyageur_id }, client);
  const byId = await addVoyageur({ dossier_id: dossier.id, compagnon_id: thin }, client);
  assert.equal(byId.compagnon_id, thin);
  await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "El Al",
      depart_iata: "CDG",
      arrivee_iata: "TLV",
      depart: "2026-12-01T10:00",
      arrivee: "2026-12-01T16:00",
      voyageurs: [byId.voyageur_id],
      prix_total: 0,
    },
    client
  );
  const merged = await mergeCompagnon({ garder_id: kept, retirer_id: thin }, client);
  assert.equal(merged.notifie, false);
  assert.equal(merged.sejours, 1);
  assert.equal(db.tables.crm_travel_companions.some((row) => row.id === thin), false);
  assert.equal(db.tables.crm_booking_travelers.some((row) => row.companion_id === thin), false);
  const flight = db.tables.crm_booking_items.find((row) => row.kind === "flight");
  const details = flight?.details as { party_keys: string[]; passengers: { last_name: string }[] };
  assert.equal(details.party_keys.includes(`companion:${kept}`), true);
  assert.equal(details.party_keys.includes(`companion:${thin}`), false);
  assert.equal(details.passengers[0].last_name, "Tetard");
  await assert.rejects(
    () => mergeCompagnon({ garder_id: thin, retirer_id: kept }, client),
    /introuvable|pièce/
  );
  const dropped = dropPartyFromDetails(
    { party_keys: ["holder", `companion:${kept}`], passengers: [{ first_name: "A" }, { first_name: "B" }], ticket_count: 2 },
    `companion:${kept}`
  );
  assert.deepEqual(dropped?.party_keys, ["holder"]);
  assert.deepEqual(dropped?.passengers, [{ first_name: "A" }]);
  assert.equal(dropped?.ticket_count, 2);
  const byName = dropPartyFromDetails(
    {
      pnr: "ZLFJIN",
      flight_number: "LY 9843",
      passengers: [
        { first_name: "Zoe", last_name: "Benillouche", ticket_number: "1143812456790" },
        { first_name: "Zlfjin", last_name: "Af" },
        { first_name: "Zlfjin", last_name: "Ly" },
      ],
      ticket_count: 3,
      ticket_numbers: ["1143812456790"],
    },
    "",
    { first_name: "Zlfjin", last_name: "Af" }
  );
  assert.deepEqual(
    (byName?.passengers as { last_name: string }[]).map((row) => row.last_name),
    ["Benillouche", "Ly"]
  );
  assert.equal(byName?.ticket_count, 3);
  const moved = retargetCompanionDetails(
    { party_keys: [`companion:${thin}`], passengers: [{ first_name: "Victoria", last_name: "Martin" }] },
    thin,
    { id: kept, first_name: "Victoria Marie Rebecca", last_name: "Tetard" }
  );
  assert.equal((moved?.party_keys as string[])[0], `companion:${kept}`);
  assert.equal((moved?.passengers as { last_name: string }[])[0].last_name, "Tetard");
  const removed = await removeVoyageur({ dossier_id: dossier.id, compagnon_id: kept }, client);
  assert.equal(removed.retire, true);
  assert.equal(removed.notifie, false);
  assert.equal(db.tables.crm_booking_travelers.some((row) => row.companion_id === kept), false);
});

test("retirer un voyageur l’ôte des passagers de chaque vol et recalcule les billets", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Zoe", "Benillouche")],
    crm_billing_companies: [],
    crm_travel_companions: [],
    crm_travel_documents: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Tel Aviv" }, client);
  const zoe = await addVoyageur({ dossier_id: dossier.id, prenoms: "Zoe", nom: "Benillouche" }, client);
  const ghost = await addVoyageur({ dossier_id: dossier.id, prenoms: "Zlfjin", nom: "Af" }, client);
  const outbound = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "El Al",
      numero: "LY315",
      depart_iata: "CDG",
      arrivee_iata: "TLV",
      depart: "2026-11-20T10:00",
      arrivee: "2026-11-20T16:00",
      voyageurs: [zoe.voyageur_id],
      prix_total: 900,
      pnr: "ZLFJIN",
    },
    client
  );
  const inbound = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "El Al",
      numero: "LY9843",
      depart_iata: "TLV",
      arrivee_iata: "CDG",
      depart: "2026-11-24T18:00",
      arrivee: "2026-11-24T22:00",
      voyageurs: [zoe.voyageur_id],
      prix_total: 900,
      pnr: "ZLFJIN",
    },
    client
  );
  for (const id of [outbound.id, inbound.id]) {
    const item = db.tables.crm_booking_items.find((row) => row.id === id);
    const details = item?.details as {
      passengers: { first_name: string; last_name: string; ticket_number?: string }[];
      ticket_count?: number;
    };
    details.passengers.push(
      { first_name: "Zlfjin", last_name: "Af" },
      { first_name: "Zlfjin", last_name: "Ly" }
    );
    details.passengers[0].ticket_number = "1143812456790";
    details.ticket_count = 3;
  }
  const removed = await removeVoyageur({ dossier_id: dossier.id, voyageur_id: ghost.voyageur_id }, client);
  assert.equal(removed.retire, true);
  assert.equal(removed.notifie, false);
  assert.equal(db.tables.crm_booking_travelers.some((row) => row.id === ghost.voyageur_id), false);
  for (const id of [outbound.id, inbound.id]) {
    const details = db.tables.crm_booking_items.find((row) => row.id === id)?.details as {
      passengers: { last_name: string }[];
      ticket_count?: number;
    };
    assert.deepEqual(
      details.passengers.map((row) => row.last_name),
      ["Benillouche", "Ly"]
    );
    assert.equal(details.ticket_count, 3);
  }
});

test("ces outils n’envoient ni message ni synchro de formalité", () => {
  const source = readFileSync(new URL("./mcp-trip.ts", import.meta.url), "utf8");
  assert.match(source, /formalities: false/);
  assert.doesNotMatch(source, /scheduleFormalitySync|concierge-send|whatsapp|from ["']@\/lib\/crm\/invite/);
  const bookings = readFileSync(new URL("../../app/api/admin/bookings/route.ts", import.meta.url), "utf8");
  const items = readFileSync(new URL("../../app/api/admin/bookings/[id]/items/route.ts", import.meta.url), "utf8");
  assert.match(bookings, /createStaffBooking/);
  assert.match(items, /addStaffBookingCard/);
  assert.match(items, /scheduleBookingDerived/);
  const derived = readFileSync(new URL("./dossier-refresh.ts", import.meta.url), "utf8");
  assert.match(derived, /refreshBookingDerived\(bookingId, options\)/);
});

test("le coût net en dirhams garde l’euro indiqué, sans taux inventé", () => {
  assert.deepEqual(planSupplierNet({ prixNet: 12000, devise: "MAD", prixNetEur: 1160, leNet: null }), {
    supplier_net: 12000,
    supplier_currency: "MAD",
    supplier_net_eur: 1160,
  });
  assert.equal(planSupplierNet({ prixNet: 1160, devise: "EUR", prixNetEur: null, leNet: null })?.supplier_net_eur, 1160);
  assert.equal(planSupplierNet({ prixNet: null, devise: null, prixNetEur: null, leNet: null }), null);
  assert.throws(
    () => planSupplierNet({ prixNet: 100, devise: "EUR", prixNetEur: 90, leNet: null }),
    /ne correspond pas/
  );
});

test("modifier_hotel garde le prix de vente, et l’aligne seulement si prix est indiqué", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Marrakech", devise: "EUR" }, client);
  const traveler = await addVoyageur({ dossier_id: dossier.id, prenoms: "Camille", nom: "Martin" }, client);
  const hotel = await addHotel(
    {
      dossier_id: dossier.id,
      nom: "Hôtel provisoire",
      ville: "Marrakech",
      arrivee: "2026-12-01",
      depart: "2026-12-04",
      prix: 900,
      confirmation: "OLD100",
      voyageurs: [traveler.voyageur_id],
    },
    client
  );
  assert.equal(hotel.prix_vendu, 900);

  const netOnly = await updateHotel(
    {
      dossier_id: dossier.id,
      carte_id: hotel.id,
      nom: "La Mamounia",
      prix_net: "12 000",
      devise_net: "MAD",
      prix_net_eur: 1160,
      pension: "Petit-déjeuner",
      annulation: "Annulation gratuite jusqu’au 1er novembre.",
      avantages: ["Petit-déjeuner", "Surclassement"],
      notes: "Arrivée tardive",
    },
    client
  );
  assert.equal(netOnly.prix_vendu, 900);
  assert.equal(netOnly.prix_net, 12000);
  assert.equal(netOnly.devise_net, "MAD");
  assert.equal(netOnly.prix_net_eur, 1160);
  assert.equal(netOnly.notifie, false);
  const row = db.tables.crm_booking_items.find((item) => item.id === hotel.id);
  assert.equal(row?.amount, 900);
  assert.equal(row?.title, "La Mamounia");
  const details = row?.details as Record<string, unknown>;
  assert.equal(details.supplier_net, 12000);
  assert.equal(details.supplier_currency, "MAD");
  assert.equal(details.supplier_net_eur, 1160);
  assert.equal(details.board, "Petit-déjeuner");
  assert.equal(details.notes, "Arrivée tardive");
  assert.deepEqual(details.conditions, ["Annulation gratuite jusqu’au 1er novembre."]);
  assert.deepEqual(details.included, ["Petit-déjeuner", "Surclassement"]);
  assert.equal(JSON.stringify(details).includes("total_cost"), false);
  assert.equal(db.tables.crm_transactions?.length || 0, 0);

  const located = await updateHotel(
    { dossier_id: dossier.id, carte_id: hotel.id, pays: "Maroc", telephone: "+212 5244 38800" },
    client
  );
  assert.equal(located.pays, "Maroc");
  assert.equal(located.telephone, "+212524438800");
  const locatedDetails = db.tables.crm_booking_items.find((item) => item.id === hotel.id)?.details as Record<string, unknown>;
  assert.equal(locatedDetails.hotel_name, "La Mamounia");
  assert.equal(locatedDetails.city, "Marrakech");
  assert.equal(locatedDetails.country, "Maroc");
  assert.equal(locatedDetails.phone, "+212524438800");
  await assert.rejects(
    () => updateHotel({ dossier_id: dossier.id, carte_id: hotel.id, telephone: "le standard" }, client),
    /Téléphone invalide/
  );
  assert.equal(
    (db.tables.crm_booking_items.find((item) => item.id === hotel.id)?.details as Record<string, unknown>).phone,
    "+212524438800"
  );

  const sold = await updateHotel(
    { dossier_id: dossier.id, carte_id: hotel.id, prix: 1160 },
    client
  );
  assert.equal(sold.prix_vendu, 1160);
  assert.equal(sold.prix_net, 12000);
  assert.equal(db.tables.crm_booking_items.find((item) => item.id === hotel.id)?.amount, 1160);
  assert.notEqual(sold.prix_vendu, Math.round(1160 * 1.3));

  db.tables.crm_le_bookings = [
    {
      le_booking_id: 90,
      confirmation_number: "64570SH046795",
      state: "booked",
      hotel_id: 44,
      hotel_name: "La Mamounia",
      city: "Marrakech",
      address: "Avenue Bab Jdid",
      check_in: "2026-12-02",
      check_out: "2026-12-06",
      currency: "MAD",
      total_cost: "12000",
      guest_names: ["Camille Martin"],
      room_types: ["Suite"],
      cancellation_policies: ["Free cancellation before 1 Nov"],
      crm_booking_id: dossier.id,
      status: "linked",
      raw: {
        id: 90,
        benefits: ["Complimentary breakfast"],
        board: "Petit-déjeuner",
        public_price: "15000",
        public_currency: "MAD",
        hotel_confirmations: ["H998877"],
      },
    },
  ];
  const fromLe = await updateHotel(
    { dossier_id: dossier.id, carte_id: hotel.id, reference_le: "64570" },
    client,
    {
      quote: async () =>
        quoteFromBoard(12000, "MAD", "2026-12-02", { date: "2026-12-02", rates: { USD: 1.08 } }),
    }
  );
  assert.equal(fromLe.prix_vendu, 1160);
  assert.equal(fromLe.prix_net, 12000);
  assert.equal(fromLe.devise_net, "MAD");
  assert.equal(fromLe.prix_net_eur, 1160);
  assert.equal(fromLe.hotel, "La Mamounia");
  assert.equal(fromLe.arrivee, "2026-12-02");
  const filled = db.tables.crm_booking_items.find((item) => item.id === hotel.id);
  assert.equal(filled?.amount, 1160);
  const filledDetails = filled?.details as Record<string, unknown>;
  assert.equal(filledDetails.address, "Avenue Bab Jdid");
  assert.equal(filledDetails.le_hotel_id, 44);
  assert.deepEqual(filledDetails.included, ["Petit-déjeuner offert"]);
  assert.equal(String(filled?.confirmation_ref).includes("64570SH046795"), true);
  assert.equal(String(filled?.confirmation_ref).includes("H998877"), true);
  assert.equal(String(filled?.confirmation_ref).includes("OLD100"), true);
  assert.equal(filledDetails.document_amount, undefined);
  assert.equal(JSON.stringify(filledDetails).includes("15000"), false);
  assert.match(String(fromLe.avertissement), /MAD/);

  const empty = await addHotel(
    {
      dossier_id: dossier.id,
      nom: "Jumeirah Beach Hotel",
      ville: "Dubaï",
      arrivee: "2026-04-01",
      depart: "2026-04-04",
    },
    client
  );
  assert.equal(empty.prix_vendu, null);
  db.tables.crm_le_bookings.push({
    le_booking_id: 91,
    confirmation_number: "CI66B2HU",
    state: "booked",
    hotel_id: 70,
    hotel_name: "Jumeirah Beach Hotel",
    city: "Dubaï",
    check_in: "2026-04-02",
    check_out: "2026-04-06",
    currency: "AED",
    total_cost: "15496.25",
    guest_names: ["Camille Martin"],
    crm_booking_id: dossier.id,
    status: "linked",
    raw: { id: 91, created_at: "2026-03-01T08:00:00Z" },
  });
  const aedQuote = quoteFromBoard(15496.25, "AED", "2026-03-01", { date: "2026-03-01", rates: { USD: 1.08 } });
  const fromAed = await updateHotel(
    { dossier_id: dossier.id, carte_id: empty.id, reference_le: "CI66B2HU" },
    client,
    { quote: async () => aedQuote }
  );
  assert.equal(fromAed.prix_net, 15496.25);
  assert.equal(fromAed.devise_net, "AED");
  assert.equal(fromAed.prix_net_eur, aedQuote.eur);
  assert.equal(fromAed.prix_vendu, aedQuote.eur);
  assert.equal(fromAed.taux_methode, "bce_usd_peg");
  const aedRow = db.tables.crm_booking_items.find((item) => item.id === empty.id);
  const aedDetails = aedRow?.details as Record<string, unknown>;
  assert.equal(aedRow?.amount, aedQuote.eur);
  assert.equal(aedDetails.supplier_net, 15496.25);
  assert.equal(aedDetails.document_amount, 15496.25);
  assert.equal(aedDetails.document_currency, "AED");
  assert.equal(aedDetails.fx_peg, 3.6725);

  const keptSale = await updateHotel(
    { dossier_id: dossier.id, carte_id: empty.id, reference_le: "CI66B2HU" },
    client,
    {
      quote: async () =>
        quoteFromBoard(15496.25, "AED", "2026-03-01", { date: "2026-03-01", rates: { USD: 1.2 } }),
    }
  );
  assert.equal(keptSale.prix_vendu, aedQuote.eur);
  const forced = await updateHotel(
    { dossier_id: dossier.id, carte_id: empty.id, reference_le: "CI66B2HU", forcer_prix: true },
    client,
    {
      quote: async () =>
        quoteFromBoard(15496.25, "AED", "2026-03-01", { date: "2026-03-01", rates: { USD: 1.2 } }),
    }
  );
  const forcedQuote = quoteFromBoard(15496.25, "AED", "2026-03-01", { date: "2026-03-01", rates: { USD: 1.2 } });
  assert.equal(forced.prix_vendu, forcedQuote.eur);
  assert.notEqual(forced.prix_vendu, aedQuote.eur);

  const flight = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Royal Air Maroc",
      depart_iata: "CDG",
      arrivee_iata: "RAK",
      depart: "2026-12-02T09:00",
      arrivee: "2026-12-02T12:00",
    },
    client
  );
  await assert.rejects(
    () => updateHotel({ dossier_id: dossier.id, carte_id: flight.id, nom: "Autre" }, client),
    /n’est pas un hôtel/
  );
  await assert.rejects(() => updateHotel({ dossier_id: dossier.id, carte_id: hotel.id }, client), /Rien à modifier/);

  const marked = db.tables.crm_booking_items.find((item) => item.id === hotel.id);
  assert.ok(marked);
  marked.visible_to_client = false;
  marked.details = {
    ...(marked.details as Record<string, unknown>),
    needs_review: true,
    review_reason: "À vérifier avant de montrer au client.",
    hotel_name: "La Mamounia",
  };
  const clearedHotel = await updateHotel(
    { dossier_id: dossier.id, carte_id: hotel.id, effacer_avertissement: true },
    client
  );
  assert.equal(clearedHotel.notifie, false);
  const afterHotel = db.tables.crm_booking_items.find((item) => item.id === hotel.id);
  assert.equal(afterHotel?.visible_to_client, false);
  assert.equal((afterHotel?.details as Record<string, unknown>).needs_review, undefined);
  assert.equal((afterHotel?.details as Record<string, unknown>).review_reason, undefined);
  assert.equal((afterHotel?.details as Record<string, unknown>).hotel_name, "La Mamounia");
  assert.equal((afterHotel?.details as Record<string, unknown>).address, "Avenue Bab Jdid");
});

test("modifier_hotel avec un prix de vente passe une carte Sans prix en Avec prix", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Chamonix", devise: "EUR" }, client);
  const hotel = await addHotel(
    {
      dossier_id: dossier.id,
      nom: "Lykke",
      ville: "Chamonix",
      arrivee: "2027-01-07",
      depart: "2027-01-10",
    },
    client
  );
  const created = db.tables.crm_booking_items.find((item) => item.id === hotel.id);
  assert.equal(created?.amount, null);
  assert.equal(created?.price_mode, "sans");
  assert.equal((created?.details as Record<string, unknown>).price_mode, "sans");

  const sold = await updateHotel({ dossier_id: dossier.id, carte_id: hotel.id, prix: 972.22 }, client);
  assert.equal(sold.prix_vendu, 972.22);
  const row = db.tables.crm_booking_items.find((item) => item.id === hotel.id);
  assert.equal(row?.amount, 972.22);
  assert.equal(row?.price_mode, "avec");
  assert.equal((row?.details as Record<string, unknown>).price_mode, "avec");
  assert.equal(row?.include_in_ledger, true);
  const booking = db.tables.crm_bookings.find((item) => item.id === dossier.id);
  assert.equal(Number(booking?.total_amount), 972.22);
});

test("valider_lecture lève toutes les cartes marquées, sans message ni changement de visibilité", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Bordeaux" }, client);
  const hotel = await addHotel(
    {
      dossier_id: dossier.id,
      nom: "Mondrian",
      ville: "Bordeaux",
      arrivee: "2026-11-02",
      depart: "2026-11-04",
    },
    client
  );
  const flight = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Air France",
      depart_iata: "CDG",
      arrivee_iata: "BOD",
      depart: "2026-11-02T09:00",
      arrivee: "2026-11-02T10:15",
    },
    client
  );
  for (const id of [hotel.id, flight.id]) {
    const row = db.tables.crm_booking_items.find((item) => item.id === id);
    assert.ok(row);
    row.visible_to_client = id === hotel.id;
    row.details = {
      ...(row.details as Record<string, unknown>),
      needs_review: true,
      review_reason: "À vérifier avant de montrer au client.",
      kept: id,
    };
  }
  const done = await validerLecture({ dossier_id: dossier.id, tout: true }, client);
  assert.equal(done.notifie, false);
  assert.equal(done.visible_inchangee, true);
  assert.equal(done.cartes.length, 2);
  assert.match(done.resume, /^Cartes vérifiées : /);
  for (const id of [hotel.id, flight.id]) {
    const row = db.tables.crm_booking_items.find((item) => item.id === id);
    assert.equal((row?.details as Record<string, unknown>).needs_review, undefined);
    assert.equal((row?.details as Record<string, unknown>).review_reason, undefined);
    assert.equal((row?.details as Record<string, unknown>).kept, id);
  }
  assert.equal(db.tables.crm_booking_items.find((item) => item.id === hotel.id)?.visible_to_client, true);
  assert.equal(db.tables.crm_booking_items.find((item) => item.id === flight.id)?.visible_to_client, false);
  const again = await validerLecture({ dossier_id: dossier.id }, client);
  assert.equal(again.cartes.length, 0);
  assert.equal(again.resume, "");
});

test("492,99 € pour 5 billets reste le total, et le nombre de billets n’est pas obligatoire", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Rome", devise: "EUR" }, client);
  const ids: string[] = [];
  for (const prenom of ["Léa", "Noa", "Inès", "Adam", "Jules"]) {
    const traveler = await addVoyageur({ dossier_id: dossier.id, prenoms: prenom, nom: "Martin" }, client);
    ids.push(traveler.voyageur_id);
  }
  const flight = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Air France",
      depart_iata: "CDG",
      arrivee_iata: "FCO",
      depart: "2026-09-01T08:00",
      arrivee: "2026-09-01T10:10",
      voyageurs: ids,
      prix: 98.6,
      prix_total: 492.99,
    },
    client
  );
  assert.equal(flight.prix_vendu, 492.99);
  assert.equal(flight.billets, 5);
  assert.equal("prix_billet" in flight, false);
  assert.equal(flight.notifie, false);
  const row = db.tables.crm_booking_items.find((item) => item.id === flight.id);
  assert.ok(row);
  assert.equal(row.amount, 492.99);
  const details = row.details as Record<string, unknown>;
  assert.equal(details.ticket_count, undefined);
  assert.equal(details.amount_is_total, true);
  assert.equal(itemSellingAmount({ kind: "flight", amount: Number(row.amount), details }), 492.99);
  assert.equal(itemPriceLabel(card(row), "EUR")?.includes("×"), false);
  assert.equal(db.tables.crm_bookings[0].total_amount, 492.99);

  const bare = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Air France",
      depart_iata: "FCO",
      arrivee_iata: "CDG",
      depart: "2026-09-08T18:00",
      arrivee: "2026-09-08T20:10",
      prix_total: 492.99,
    },
    client
  );
  assert.equal(bare.prix_vendu, 492.99);
  assert.equal("billets" in bare, false);
  assert.equal("prix_billet" in bare, false);
  const bareRow = db.tables.crm_booking_items.find((item) => item.id === bare.id);
  assert.equal(bareRow?.amount, 492.99);
  assert.equal((bareRow?.details as Record<string, unknown>).ticket_count, undefined);
  assert.equal((bareRow?.details as Record<string, unknown>).amount_is_total, true);
  assert.equal(db.tables.crm_bookings[0].total_amount, 492.99);

  const widened = await updateVol(
    { dossier_id: dossier.id, carte_id: bare.id, voyageurs: ids },
    client
  );
  assert.equal(widened.billets, 5);
  assert.equal(widened.prix_vendu, 492.99);
  assert.equal("prix_billet" in widened, false);
  const widenedRow = db.tables.crm_booking_items.find((item) => item.id === bare.id);
  assert.equal(widenedRow?.amount, 492.99);
  assert.equal((widenedRow?.details as Record<string, unknown>).amount_is_total, true);
  assert.equal(db.tables.crm_bookings[0].total_amount, 492.99);

  const unit = await updateVol({ dossier_id: dossier.id, carte_id: flight.id, prix: 100 }, client);
  assert.equal("prix_billet" in unit, false);
  assert.equal(unit.billets, 5);
  assert.equal(unit.prix_vendu, 500);
  const unitRow = db.tables.crm_booking_items.find((item) => item.id === flight.id);
  assert.equal(unitRow?.amount, 500);
  assert.equal((unitRow?.details as Record<string, unknown>).amount_is_total, true);
  assert.equal((unitRow?.details as Record<string, unknown>).ticket_count, undefined);
  assert.equal(itemSellingAmount({ kind: "flight", amount: 500, details: unitRow?.details as Record<string, unknown> }), 500);
  assert.equal(db.tables.crm_bookings[0].total_amount, 992.99);
});

test("changer les voyageurs ne multiplie pas un total de groupe, et prix_total sans devise garde l’euro", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Tel Aviv", devise: "EUR" }, client);
  const ids: string[] = [];
  for (const prenom of ["Léa", "Noa", "Inès", "Adam", "Jules", "Emma"]) {
    const traveler = await addVoyageur({ dossier_id: dossier.id, prenoms: prenom, nom: "Martin" }, client);
    ids.push(traveler.voyageur_id);
  }
  const flight = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Arkia",
      numero: "IZ611",
      depart_iata: "TLV",
      arrivee_iata: "CDG",
      depart: "2026-11-02T08:00",
      arrivee: "2026-11-02T12:00",
      pnr: "14028540",
      prix_total: 5357.57,
    },
    client
  );
  assert.equal(flight.prix_vendu, 5357.57);
  assert.equal(flight.devise, "EUR");
  const row = db.tables.crm_booking_items.find((item) => item.id === flight.id);
  assert.ok(row);
  row.details = {
    ...(row.details as Record<string, unknown>),
    document_amount: 5800,
    document_currency: "USD",
  };
  const moved = await updateVol({ dossier_id: dossier.id, carte_id: flight.id, voyageur_ids: ids }, client);
  assert.equal(moved.billets, 6);
  assert.equal(moved.prix_vendu, 5357.57);
  assert.equal(moved.devise, "EUR");
  const after = db.tables.crm_booking_items.find((item) => item.id === flight.id);
  assert.equal(after?.amount, 5357.57);
  assert.equal((after?.details as Record<string, unknown>).amount_is_total, true);
  assert.equal((after?.details as Record<string, unknown>).ticket_count, undefined);
  assert.equal(itemSellingAmount({ kind: "flight", amount: Number(after?.amount), details: after?.details as Record<string, unknown> }), 5357.57);
  assert.equal(db.tables.crm_bookings[0].total_amount, 5357.57);
  assert.notEqual(db.tables.crm_bookings[0].total_amount, 32145.42);

  const repriced = await updateVol({ dossier_id: dossier.id, carte_id: flight.id, prix_total: 5357.57 }, client);
  assert.equal(repriced.devise, "EUR");
  assert.equal(repriced.prix_vendu, 5357.57);
  const kept = db.tables.crm_booking_items.find((item) => item.id === flight.id);
  assert.equal(kept?.amount, 5357.57);
  assert.equal((kept?.details as Record<string, unknown>).document_currency, "USD");
  assert.equal(db.tables.crm_bookings[0].currency, "EUR");

  const foreign = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Arkia",
      numero: "IZ612",
      depart_iata: "CDG",
      arrivee_iata: "TLV",
      depart: "2026-11-09T14:00",
      arrivee: "2026-11-09T18:00",
      pnr: "14028540",
      prix_total: 100,
      devise: "USD",
    },
    client
  );
  assert.equal(foreign.devise, "USD");
  assert.equal(foreign.prix_vendu, null);
  const usd = await updateVol({ dossier_id: dossier.id, carte_id: foreign.id, prix_total: 80 }, client);
  assert.equal(usd.devise, "USD");
  const usdRow = db.tables.crm_booking_items.find((item) => item.id === foreign.id);
  assert.equal(usdRow?.amount, null);
  assert.equal((usdRow?.details as Record<string, unknown>).document_currency, "USD");
  assert.equal((usdRow?.details as Record<string, unknown>).document_amount, 80);
});

test("definir_visibilite_carte suit l’agence, sans message et sans deuxième ligne", async () => {
  const hotelId = "44444444-4444-4444-8444-444444444444";
  const quietId = "66666666-6666-4666-8666-666666666666";
  const archivedId = "55555555-5555-4555-8555-555555555555";
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Rome", devise: "EUR" }, client);
  db.tables.crm_bookings[0].visible_to_client = true;
  db.tables.crm_booking_items.push(
    {
      id: hotelId,
      booking_id: dossier.id,
      kind: "hotel",
      title: "Hotel de Russie",
      amount: 420,
      lifecycle: "active",
      visible_to_client: false,
      include_in_ledger: true,
      details: { client_hidden: true, city: "Rome" },
    },
    {
      id: quietId,
      booking_id: dossier.id,
      kind: "activity",
      title: "Visite",
      amount: 80,
      lifecycle: "active",
      visible_to_client: false,
      include_in_ledger: false,
      details: { client_hidden: true, price_mode: "sans" },
    }
  );
  const shown = await setCarteVisibilite({ dossier_id: dossier.id, carte_id: hotelId, visible: true }, client);
  assert.equal(shown.visible, true);
  assert.equal(shown.notifie, false);
  assert.equal(shown.sejour_visible, true);
  assert.equal(shown.incluse_transactions, true);
  assert.equal(shown.journal, true);
  assert.equal(shown.grand_livre.compte, true);
  assert.equal(shown.grand_livre.statut, "compte");
  assert.equal(shown.grand_livre.montant, 420);
  assert.equal(shown.grand_livre.effet, "ajoute");
  const hotel = db.tables.crm_booking_items.find((item) => item.id === hotelId);
  assert.equal(hotel?.visible_to_client, true);
  assert.equal((hotel?.details as Record<string, unknown>).client_hidden, undefined);
  assert.equal(db.tables.crm_bookings[0].visible_to_client, true);
  const externalId = `booking:${dossier.id}:item:${hotelId}`;
  const debits = () => db.tables.crm_transactions.filter((row) => row.external_id === externalId);
  assert.equal(debits().length, 1);
  assert.equal(debits()[0]?.status, "posted");
  assert.equal(debits()[0]?.amount, 420);
  const audits = () => db.tables.crm_audit_events.filter((row) => row.action === "visibilite_carte");
  assert.equal(audits().length, 1);
  assert.equal(audits()[0]?.summary, "Carte montrée au client");
  assert.equal((audits()[0]?.detail as Record<string, unknown>)?.carte_id, hotelId);
  assert.equal(db.writes.some((write) => /invite|message|whatsapp|notification/i.test(write.table)), false);

  const again = await setCarteVisibilite({ reference: dossier.reference, carte_id: hotelId, visible: true }, client);
  assert.equal(again.journal, false);
  assert.equal(again.notifie, false);
  assert.equal(again.grand_livre.effet, "inchange");
  assert.equal(debits().length, 1);
  assert.equal(audits().length, 1);

  const quiet = await setCarteVisibilite({ dossier_id: dossier.id, carte_id: quietId, visible: true }, client);
  assert.equal(quiet.visible, true);
  assert.equal(quiet.incluse_transactions, false);
  assert.equal(quiet.grand_livre.effet, "hors_livre");
  assert.equal(quiet.grand_livre.statut, "absent");
  assert.equal(quiet.notifie, false);
  assert.equal(db.tables.crm_transactions.some((row) => row.external_id === `booking:${dossier.id}:item:${quietId}`), false);

  const hidden = await setCarteVisibilite({ dossier_id: dossier.id, carte_id: hotelId, visible: false }, client);
  assert.equal(hidden.visible, false);
  assert.equal(hidden.notifie, false);
  assert.equal((db.tables.crm_booking_items.find((item) => item.id === hotelId)?.details as Record<string, unknown>).client_hidden, true);
  assert.equal(hidden.grand_livre.compte, true);
  assert.equal(hidden.grand_livre.effet, "inchange");
  assert.equal(debits()[0]?.status, "posted");

  db.tables.crm_bookings[0].visible_to_client = false;
  const stayHidden = await setCarteVisibilite({ dossier_id: dossier.id, carte_id: hotelId, visible: true }, client);
  assert.equal(stayHidden.visible, true);
  assert.equal(stayHidden.sejour_visible, false);
  assert.equal(stayHidden.notifie, false);
  assert.equal(db.tables.crm_bookings[0].visible_to_client, false);
  assert.equal(stayHidden.grand_livre.compte, false);
  assert.equal(stayHidden.grand_livre.effet, "annule");
  assert.equal(debits()[0]?.status, "void");

  db.tables.crm_booking_items.push({
    id: archivedId,
    booking_id: dossier.id,
    kind: "flight",
    title: "Ancien vol",
    amount: 100,
    lifecycle: "cancelled",
    visible_to_client: false,
    include_in_ledger: true,
    details: { client_hidden: true },
  });
  await assert.rejects(
    () => setCarteVisibilite({ dossier_id: dossier.id, carte_id: archivedId, visible: true }, client),
    /archivée/
  );
  await assert.rejects(
    () => setCarteVisibilite({ dossier_id: dossier.id, carte_id: hotelId, visible: "oui" }, client),
    /vrai ou faux/
  );
  await assert.rejects(
    () => setCarteVisibilite({ dossier_id: dossier.id, carte_id: CLIENT, visible: true }, client),
    /Carte introuvable/
  );
  assert.equal(shown.message_pret, false);
  assert.equal(db.tables.crm_concierge_followups?.length || 0, 0);
});

test("montrer une prestation sur un carnet déjà publié prépare un seul WhatsApp, sans l’envoyer", async () => {
  const hotelId = "44444444-4444-4444-8444-444444444444";
  const flightId = "77777777-7777-4777-8777-777777777777";
  const transferId = "99999999-9999-4999-8999-999999999999";
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Rome", devise: "EUR" }, client);
  const person = db.tables.crm_customers[0];
  person.phone = "+33612345678";
  person.whatsapp_opt_in_at = "2026-10-01T00:00:00.000Z";
  db.tables.crm_bookings[0].visible_to_client = true;
  db.tables.crm_booking_items.push(
    {
      id: hotelId,
      booking_id: dossier.id,
      kind: "hotel",
      title: "Little Emperors — Hotel de Russie",
      supplier: "Little Emperors",
      amount: 420,
      lifecycle: "active",
      visible_to_client: false,
      include_in_ledger: false,
      details: { client_hidden: true, net: 300, commission: 40 },
    },
    {
      id: flightId,
      booking_id: dossier.id,
      kind: "flight",
      title: "Paris → Rome",
      supplier: "Expedia",
      amount: 492.99,
      lifecycle: "active",
      visible_to_client: false,
      include_in_ledger: false,
      details: { client_hidden: true, amount_is_total: true, ticket_count: 5 },
    },
    {
      id: transferId,
      booking_id: dossier.id,
      kind: "transfer",
      title: "Transfert",
      amount: 80,
      lifecycle: "active",
      visible_to_client: false,
      include_in_ledger: false,
      details: { client_hidden: true },
    }
  );
  const link = `https://travelba.fr/mon-compte/reservations/${dossier.reference}`;
  const shown = await setCarteVisibilite({ dossier_id: dossier.id, carte_id: hotelId, visible: true }, client);
  assert.equal(shown.notifie, false);
  assert.equal(shown.message_pret, true);
  assert.equal(db.writes.some((write) => write.table === "crm_whatsapp_messages"), false);
  const drafts = () => db.tables.crm_concierge_followups.filter((row) => row.status === "planned");
  assert.equal(drafts().length, 1);
  assert.equal(drafts()[0]?.kind, "carnet_ajout");
  assert.equal(drafts()[0]?.draft_body, `Votre hôtel a été ajouté à votre carnet.\n${link}`);
  assert.doesNotMatch(String(drafts()[0]?.draft_body), /little|expedia|commission|€|420|492|\bnet\b/i);

  const grouped = await setCarteVisibilite({ dossier_id: dossier.id, carte_id: flightId, visible: true }, client);
  assert.equal(grouped.notifie, false);
  assert.equal(grouped.message_pret, true);
  assert.equal(drafts().length, 1);
  assert.equal(
    drafts()[0]?.draft_body,
    `Votre vol et votre hôtel ont été ajoutés à votre carnet.\n${link}`
  );
  assert.equal(db.writes.some((write) => write.table === "crm_whatsapp_messages"), false);

  const sentId = drafts()[0]?.id;
  drafts()[0].status = "sent";
  const later = await setCarteVisibilite({ dossier_id: dossier.id, carte_id: transferId, visible: true }, client);
  assert.equal(later.message_pret, true);
  assert.equal(later.notifie, false);
  const planned = db.tables.crm_concierge_followups.filter((row) => row.status === "planned");
  assert.equal(planned.length, 1);
  assert.equal(planned[0]?.draft_body, `Votre transfert a été ajouté à votre carnet.\n${link}`);
  assert.notEqual(planned[0]?.id, sentId);

  const manual = await prepareCarnetMessage({ reference: dossier.reference }, client);
  assert.equal(manual.envoye, false);
  assert.equal(manual.notifie, false);
  assert.equal(manual.prestations, 3);
  assert.match(String(manual.message), /Votre vol, votre hôtel et votre transfert ont été ajoutés/);
  assert.equal(db.tables.crm_concierge_followups.filter((row) => row.status === "planned").length, 1);
  assert.doesNotMatch(String(manual.message), /little|expedia|commission|€|420|\bnet\b/i);

  person.whatsapp_opt_out_at = "2026-10-02T00:00:00.000Z";
  await assert.rejects(() => prepareCarnetMessage({ dossier_id: dossier.id }, client), /WhatsApp/);
  db.tables.crm_bookings[0].visible_to_client = false;
  person.whatsapp_opt_out_at = null;
  await assert.rejects(
    () => prepareCarnetMessage({ dossier_id: dossier.id, carte_ids: [hotelId] }, client),
    /pas encore montré/
  );
});

test("un journal indisponible n’empêche pas de montrer la carte", async () => {
  const hotelId = "44444444-4444-4444-8444-444444444444";
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Rome", devise: "EUR" }, client);
  db.tables.crm_booking_items.push({
    id: hotelId,
    booking_id: dossier.id,
    kind: "hotel",
    title: "Hotel de Russie",
    amount: 420,
    lifecycle: "active",
    visible_to_client: false,
    include_in_ledger: false,
    details: { client_hidden: true },
  });
  const originalFrom = db.from.bind(db);
  db.from = (table: string) => {
    const api = originalFrom(table);
    if (table !== "crm_audit_events") return api;
    const done = api.then.bind(api);
    api.then = (resolve, reject) =>
      done((_result) => {
        const failed = { data: null, error: { message: "missing", code: "42P01" } } as unknown as typeof _result;
        return resolve ? resolve(failed) : failed;
      }, reject);
    return api;
  };
  const shown = await setCarteVisibilite({ dossier_id: dossier.id, carte_id: hotelId, visible: true }, client);
  assert.equal(shown.journal, false);
  assert.equal(shown.visible, true);
  assert.equal(shown.notifie, false);
  assert.equal(db.tables.crm_bookings[0].visible_to_client, false);
  assert.equal(shown.grand_livre.effet, "hors_livre");
});

test("inclure_transactions coche la case, reprend la même ligne, et garde 492,99 €", async () => {
  const flightId = "77777777-7777-4777-8777-777777777777";
  const expenseId = "88888888-8888-4888-8888-888888888888";
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Camille", "Martin")],
    crm_billing_companies: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Rome", devise: "EUR" }, client);
  db.tables.crm_bookings[0].visible_to_client = true;
  db.tables.crm_booking_items.push(
    {
      id: flightId,
      booking_id: dossier.id,
      kind: "flight",
      title: "Paris → Rome",
      amount: 492.99,
      lifecycle: "active",
      visible_to_client: false,
      include_in_ledger: false,
      details: { client_hidden: true, ticket_count: 5, amount_is_total: true, from: "CDG", to: "FCO" },
    },
    {
      id: expenseId,
      booking_id: dossier.id,
      kind: "expense",
      title: "Dépense",
      amount: 40,
      lifecycle: "active",
      visible_to_client: false,
      include_in_ledger: true,
      details: {},
    }
  );
  const included = await setCarteVisibilite(
    { dossier_id: dossier.id, carte_id: flightId, inclure_transactions: true },
    client
  );
  assert.equal(included.visible, false);
  assert.equal(included.notifie, false);
  assert.equal(included.incluse_transactions, true);
  assert.equal(included.journal, true);
  assert.equal(included.grand_livre.compte, true);
  assert.equal(included.grand_livre.montant, 492.99);
  assert.equal(included.grand_livre.effet, "ajoute");
  const externalId = `booking:${dossier.id}:item:${flightId}`;
  const lines = () => db.tables.crm_transactions.filter((row) => row.external_id === externalId);
  assert.equal(lines().length, 1);
  assert.equal(lines()[0]?.status, "posted");
  assert.equal(lines()[0]?.amount, 492.99);
  const flight = db.tables.crm_booking_items.find((item) => item.id === flightId);
  assert.equal(flight?.include_in_ledger, true);
  assert.equal(flight?.price_mode, "avec");
  assert.equal((flight?.details as Record<string, unknown>).price_mode, "avec");
  assert.equal(flight?.visible_to_client, false);
  assert.equal((flight?.details as Record<string, unknown>).client_hidden, true);
  const audit = db.tables.crm_audit_events.find((row) => row.action === "transactions_carte");
  assert.equal(audit?.summary, "Carte incluse dans les transactions");
  assert.equal((audit?.detail as Record<string, unknown>)?.inclure_transactions, true);
  assert.equal(db.tables.crm_audit_events.some((row) => row.action === "visibilite_carte"), false);
  assert.equal(db.writes.some((write) => /invite|message|whatsapp|notification/i.test(write.table)), false);

  const again = await setCarteVisibilite(
    { reference: dossier.reference, carte_id: flightId, inclure_transactions: true },
    client
  );
  assert.equal(again.journal, false);
  assert.equal(again.grand_livre.effet, "inchange");
  assert.equal(again.grand_livre.montant, 492.99);
  assert.equal(lines().length, 1);

  const removed = await setCarteVisibilite(
    { dossier_id: dossier.id, carte_id: flightId, inclure_transactions: false },
    client
  );
  assert.equal(removed.incluse_transactions, false);
  assert.equal(removed.notifie, false);
  assert.equal(removed.grand_livre.compte, false);
  assert.equal(removed.grand_livre.effet, "annule");
  assert.equal(db.tables.crm_booking_items.find((item) => item.id === flightId)?.price_mode, "sans");
  assert.equal(lines().length, 1);
  assert.equal(lines()[0]?.status, "void");
  assert.equal(db.tables.crm_audit_events.filter((row) => row.action === "transactions_carte").at(-1)?.summary, "Carte retirée des transactions");

  const restored = await setCarteVisibilite(
    { dossier_id: dossier.id, carte_id: flightId, visible: true, inclure_transactions: true },
    client
  );
  assert.equal(restored.visible, true);
  assert.equal(restored.notifie, false);
  assert.equal(restored.grand_livre.effet, "retabli");
  assert.equal(restored.grand_livre.montant, 492.99);
  assert.equal(restored.grand_livre.mouvement_id, lines()[0]?.id);
  assert.equal(lines().length, 1);
  assert.equal(lines()[0]?.status, "posted");
  assert.equal((db.tables.crm_booking_items.find((item) => item.id === flightId)?.details as Record<string, unknown>).client_hidden, undefined);
  assert.equal(db.tables.crm_audit_events.filter((row) => row.action === "visibilite_carte").length, 1);
  assert.equal(db.tables.crm_audit_events.filter((row) => row.action === "transactions_carte").length, 3);

  await assert.rejects(
    () => setCarteVisibilite({ dossier_id: dossier.id, carte_id: expenseId, inclure_transactions: false }, client),
    /dépense reste/
  );
  assert.equal(db.tables.crm_booking_items.find((item) => item.id === expenseId)?.include_in_ledger, true);
  db.tables.crm_bookings[0].client_settles_stay = true;
  await assert.rejects(
    () => setCarteVisibilite({ dossier_id: dossier.id, carte_id: flightId, inclure_transactions: true }, client),
    /règle ce séjour/
  );
  await assert.rejects(
    () => setCarteVisibilite({ dossier_id: dossier.id, carte_id: flightId }, client),
    /Indiquez visible ou inclure_transactions/
  );
});

const TG933_PASSENGERS = [
  { cabin: "Economique (V)", first_name: "Noa Rachel", last_name: "BOUGANIM", ticket_number: "2170000000001" },
  { cabin: "Economique (V)", first_name: "Elon Avraham Moshe", last_name: "Bouganim", ticket_number: "2170000000002" },
  { cabin: "Economique (V)", first_name: "Yoni Yonathan Jacob", last_name: "Bouganim", ticket_number: "2170000000003" },
  { cabin: "Economique (V)", first_name: "Sarah", last_name: "Nizard", ticket_number: "2170000000004" },
  { cabin: "Economique (V)", first_name: "Cancellation Check Fare Rule", last_name: "Dte Change Reroute" },
];

test("retirer le faux passager de la TG 933 laisse les autres billets, le prix et le PNR", () => {
  const details = {
    flight_number: "TG 933",
    pnr: "XTK5W3",
    ticket_count: 4,
    ticket_numbers: ["2170000000001", "2170000000002", "2170000000003", "2170000000004"],
    amount_is_total: true,
    party_keys: ["holder", "companion:a", "companion:b", "companion:c"],
    passengers: TG933_PASSENGERS,
  };
  const planned = planFlightPassengerRemoval(details, "Cancellation Dte Change Reroute");
  assert.equal(planned.ok, true);
  if (!planned.ok) return;
  assert.equal(planned.removed, "Cancellation Dte Change Reroute");
  assert.deepEqual(
    (planned.next.passengers as { last_name: string; ticket_number?: string }[]).map((row) => row.last_name),
    ["BOUGANIM", "Bouganim", "Bouganim", "Nizard"]
  );
  assert.deepEqual(
    (planned.next.passengers as { ticket_number?: string }[]).map((row) => row.ticket_number),
    ["2170000000001", "2170000000002", "2170000000003", "2170000000004"]
  );
  assert.equal(planned.next.ticket_count, 4);
  assert.deepEqual(planned.next.ticket_numbers, details.ticket_numbers);
  assert.equal(planned.next.pnr, "XTK5W3");
  assert.equal(planned.next.amount_is_total, true);
  assert.deepEqual(planned.next.party_keys, details.party_keys);
  const stored = planFlightPassengerRemoval(details, "Cancellation Check Fare Rule Dte Change Reroute");
  assert.equal(stored.ok, true);
  const ambiguous = planFlightPassengerRemoval(details, "Bouganim");
  assert.equal(ambiguous.ok, false);
  if (!ambiguous.ok) assert.match(ambiguous.error, /Aucun passager|Plusieurs/);
  const family = planFlightPassengerRemoval(
    {
      passengers: [
        { first_name: "Noa", last_name: "Bouganim" },
        { first_name: "Elon", last_name: "Bouganim" },
      ],
    },
    "Bouganim"
  );
  assert.equal(family.ok, false);
  const twins = planFlightPassengerRemoval(
    {
      passengers: [
        { first_name: "Noa Rachel", last_name: "Bouganim" },
        { first_name: "Noa Lea", last_name: "Bouganim" },
      ],
    },
    "Noa Bouganim"
  );
  assert.equal(twins.ok, false);
  if (!twins.ok) assert.match(twins.error, /Plusieurs passagers/);
});

test("retirer_passager_vol sur la TG 933 n’écrit qu’après confirmer et ne touche pas le grand livre", async () => {
  const { db, client } = adminOf({
    crm_customers: [customer(CLIENT, "Yoni", "Bouganim")],
    crm_billing_companies: [],
    crm_travel_companions: [],
    crm_travel_documents: [],
  });
  const dossier = await createDossier({ client_id: CLIENT, titre: "Bangkok", sans_frais: true }, client);
  const yoni = await addVoyageur({ dossier_id: dossier.id, prenoms: "Yoni Yonathan Jacob", nom: "Bouganim" }, client);
  const noa = await addVoyageur({ dossier_id: dossier.id, prenoms: "Noa Rachel", nom: "Bouganim" }, client);
  const elon = await addVoyageur({ dossier_id: dossier.id, prenoms: "Elon Avraham Moshe", nom: "Bouganim" }, client);
  const sarah = await addVoyageur({ dossier_id: dossier.id, prenoms: "Sarah", nom: "Nizard" }, client);
  const flight = await addVol(
    {
      dossier_id: dossier.id,
      compagnie: "Thai Airways",
      numero: "TG 933",
      depart_iata: "CDG",
      arrivee_iata: "BKK",
      depart: "2027-02-10T21:20",
      arrivee: "2027-02-11T14:40",
      voyageurs: [noa.voyageur_id, elon.voyageur_id, yoni.voyageur_id, sarah.voyageur_id],
      prix_total: 1629.86,
      pnr: "XTK5W3",
      sans_frais: true,
    },
    client
  );
  const item = db.tables.crm_booking_items.find((row) => row.id === flight.id);
  const details = item?.details as Record<string, unknown>;
  details.passengers = TG933_PASSENGERS.map((row) => ({ ...row }));
  details.ticket_count = 4;
  details.ticket_numbers = ["2170000000001", "2170000000002", "2170000000003", "2170000000004"];
  details.amount_is_total = true;
  details.pnr = "XTK5W3";
  const amountBefore = item?.amount;
  const totalBefore = db.tables.crm_bookings[0].total_amount;
  const ledgerBefore = JSON.stringify(db.tables.crm_transactions || []);

  const preview = (await retirerPassagerVol(
    { dossier_id: dossier.id, carte_id: flight.id, nom: "Cancellation Dte Change Reroute" },
    client
  )) as { apercu?: boolean; ecrit?: boolean; nom_retire?: string };
  assert.equal(preview.apercu, true);
  assert.equal(preview.ecrit, false);
  assert.equal(preview.nom_retire, "Cancellation Dte Change Reroute");
  assert.equal((db.tables.crm_booking_items.find((row) => row.id === flight.id)?.details as { passengers: unknown[] }).passengers.length, 5);

  await assert.rejects(
    () => retirerPassagerVol({ dossier_id: dossier.id, carte_id: flight.id, nom: "Bouganim", confirmer: true }, client),
    /Aucun passager|Plusieurs passagers/
  );

  const written = (await retirerPassagerVol(
    { reference: dossier.reference, carte_id: flight.id, nom: "Cancellation Dte Change Reroute", confirmer: true },
    client
  )) as { retire?: boolean; notifie?: boolean };
  assert.equal(written.retire, true);
  assert.equal(written.notifie, false);
  const saved = db.tables.crm_booking_items.find((row) => row.id === flight.id);
  const savedDetails = saved?.details as {
    passengers: { first_name: string; last_name: string; ticket_number?: string }[];
    ticket_count: number;
    ticket_numbers: string[];
    pnr: string;
    amount_is_total: boolean;
  };
  assert.deepEqual(
    savedDetails.passengers.map((row) => `${row.first_name} ${row.last_name}`),
    ["Noa Rachel BOUGANIM", "Elon Avraham Moshe Bouganim", "Yoni Yonathan Jacob Bouganim", "Sarah Nizard"]
  );
  assert.deepEqual(
    savedDetails.passengers.map((row) => row.ticket_number),
    ["2170000000001", "2170000000002", "2170000000003", "2170000000004"]
  );
  assert.equal(savedDetails.ticket_count, 4);
  assert.deepEqual(savedDetails.ticket_numbers, ["2170000000001", "2170000000002", "2170000000003", "2170000000004"]);
  assert.equal(savedDetails.pnr, "XTK5W3");
  assert.equal(saved?.confirmation_ref, "XTK5W3");
  assert.equal(saved?.amount, amountBefore);
  assert.equal(savedDetails.amount_is_total, true);
  assert.equal(db.tables.crm_bookings[0].total_amount, totalBefore);
  assert.equal(JSON.stringify(db.tables.crm_transactions || []), ledgerBefore);
  assert.equal(db.tables.crm_booking_travelers.length, 4);
});
