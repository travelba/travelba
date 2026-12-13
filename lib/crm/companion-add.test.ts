import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ajouterAccompagnant, companionFields, sameCompanionIdentity } from "./companion-write";
import { mcpWriteJournalDraft } from "./mcp-journal";
import { addTravelPiece } from "./mcp-piece";
import { McpWriteError } from "./mcp-write";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const NUMBER = "12AB34567";
const PDF = Buffer.from("%PDF-1.4 scan").toString("base64");

type Row = Record<string, unknown>;

function memoryAdmin(seed: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }));
  let n = 1;
  function nextId() {
    const id = `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
    n += 1;
    return id;
  }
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
      is(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return api;
      },
      neq() {
        return api;
      },
      in() {
        return api;
      },
      limit() {
        return api;
      },
      order() {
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
        const row = { ...payload, id: payload.id || nextId() };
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

function input(extra: Record<string, unknown> = {}) {
  return {
    client_id: CLIENT,
    prenoms: "Léa Marie",
    nom: "Martin",
    nom_usage: "Dupont",
    date_naissance: "2014-03-03",
    sexe: "Femme",
    lieu_naissance: "Paris",
    nationalite: "Française",
    lien: "Conjoint(e)",
    pays_passeport: "France",
    numero: NUMBER,
    delivrance: "2020-01-15",
    expiration: "2030-01-14",
    ...extra,
  };
}

test("les champs admin gardent le sexe, la nationalité et refusent un téléphone invalide", () => {
  const fields = companionFields({
    first_name: " Léa ",
    last_name: "Martin",
    usage_name: "",
    birth_date: "2014-03-03",
    sex: "F",
    nationality: "Française",
    relationship: "enfant",
  });
  assert.equal(fields?.first_name, "Léa");
  assert.equal(fields?.usage_name, null);
  assert.equal(fields?.sex, "F");
  assert.equal(fields?.nationality, "FR");
  assert.equal(fields?.relationship, "enfant");
  assert.equal(companionFields({ first_name: "Léa", last_name: "Martin", sex: "Z" })?.sex, null);
  assert.equal(companionFields({ first_name: "Léa", last_name: "Martin", phone: "pas un numéro" }), null);
  assert.equal(
    sameCompanionIdentity(
      { first_name: "Léa Marie", last_name: "Martin", birth_date: "2014-03-03" },
      { first_name: "Lea Marie", last_name: "MARTIN", birth_date: "2014-03-03" }
    ),
    true
  );
  assert.equal(
    sameCompanionIdentity(
      { first_name: "Léa Marie", last_name: "Martin", birth_date: "2014-03-03" },
      { first_name: "Léa", last_name: "Martin", birth_date: "2014-03-03" }
    ),
    false
  );
});

test("ajouter_accompagnant crée la fiche, le livret, et n’envoie rien", async () => {
  const db = memoryAdmin({ crm_customers: [{ id: CLIENT, first_name: "Camille", last_name: "Martin" }] });
  const result = await ajouterAccompagnant(input(), db as unknown as SupabaseClient);
  assert.equal(result.notifie, false);
  assert.equal(result.sexe, "F");
  assert.equal(result.nationalite, "FR");
  assert.equal(result.lien, "conjoint");
  assert.equal(result.pays_passeport, "FR");
  assert.equal(result.lieu_naissance, "Paris");
  assert.equal("numero" in result, false);
  assert.equal("number" in result, false);
  assert.equal("expiration" in result, false);
  assert.equal(JSON.stringify(result).includes(NUMBER), false);
  const companion = db.tables.crm_travel_companions[0];
  assert.equal(result.compagnon_id, companion.id);
  assert.equal(companion.customer_id, CLIENT);
  assert.equal(companion.first_name, "Léa Marie");
  assert.equal(companion.usage_name, "Dupont");
  assert.equal(companion.birth_date, "2014-03-03");
  assert.equal(companion.relationship, "conjoint");
  assert.equal(db.tables.crm_travel_companions.length, 1);
  assert.equal(db.tables.crm_booking_travelers, undefined);
  assert.equal(db.tables.crm_whatsapp_messages, undefined);
  const passport = db.tables.crm_travel_documents[0];
  assert.equal(passport.companion_id, companion.id);
  assert.equal(passport.customer_id, CLIENT);
  assert.equal(passport.booking_id, null);
  assert.equal(passport.number, NUMBER);
  assert.equal(passport.place_of_birth, "Paris");
  assert.equal(passport.issuing_country, "FR");
  assert.equal(passport.issued_on, "2020-01-15");
  assert.equal(passport.expires_on, "2030-01-14");
  const audit = JSON.stringify(db.tables.crm_audit_events);
  assert.equal(audit.includes(NUMBER), false);
  assert.match(audit, /Accompagnateur ajouté/);

  const piece = await addTravelPiece(
    {
      client_id: CLIENT,
      voyageur_id: result.compagnon_id,
      type: "passeport",
      pays: "France",
      nom_fichier: "lea.pdf",
      type_mime: "application/pdf",
      contenu: PDF,
    },
    db as unknown as SupabaseClient,
    { upload: async () => {}, reconcile: async () => {} }
  );
  assert.equal(piece.voyageur_id, result.compagnon_id);
  assert.equal(piece.dossier_id, null);
  assert.equal(piece.notifie, false);
  assert.equal(piece.endroit, "Espace client · Pièces");
  assert.equal(db.tables.crm_travel_companions.length, 1);
  assert.equal(db.tables.crm_travel_documents.length, 1);
  assert.equal(db.tables.crm_travel_documents[0].file_name, "lea.pdf");
  assert.equal(db.tables.crm_travel_documents[0].companion_id, result.compagnon_id);
  assert.equal(db.tables.crm_travel_documents[0].booking_id, null);
  assert.equal(db.tables.crm_whatsapp_messages, undefined);
});

test("un doublon exact est refusé avec l’id déjà là", async () => {
  const db = memoryAdmin({ crm_customers: [{ id: CLIENT }] });
  const created = await ajouterAccompagnant(input(), db as unknown as SupabaseClient);
  await assert.rejects(
    () => ajouterAccompagnant(input({ prenoms: "Lea Marie", nom: "MARTIN", numero: undefined }), db as unknown as SupabaseClient),
    (err: unknown) => {
      assert.ok(err instanceof McpWriteError);
      assert.match(err.message, /déjà sur la fiche/);
      assert.match(err.message, new RegExp(created.compagnon_id));
      assert.equal(err.message.includes(NUMBER), false);
      return true;
    }
  );
  assert.equal(db.tables.crm_travel_companions.length, 1);
  const other = await ajouterAccompagnant(
    input({ prenoms: "Léa", date_naissance: "2016-01-01", numero: undefined, pays_passeport: undefined }),
    db as unknown as SupabaseClient
  );
  assert.notEqual(other.compagnon_id, created.compagnon_id);
  assert.equal(db.tables.crm_travel_companions.length, 2);
});

test("un client inconnu, un lien ou une date invalide sont refusés", async () => {
  const db = memoryAdmin();
  await assert.rejects(() => ajouterAccompagnant(input(), db as unknown as SupabaseClient), /introuvable/);
  const known = memoryAdmin({ crm_customers: [{ id: CLIENT }] });
  await assert.rejects(() => ajouterAccompagnant(input({ lien: "cousin" }), known as unknown as SupabaseClient), /Lien inconnu/);
  await assert.rejects(
    () => ajouterAccompagnant(input({ date_naissance: "03/03/2014" }), known as unknown as SupabaseClient),
    /AAAA-MM-JJ/
  );
  assert.equal((known.tables.crm_travel_companions || []).length, 0);
});

test("le journal et les consignes citent l’outil, sans le numéro", () => {
  const row = mcpWriteJournalDraft("ajouter_accompagnant", { client_id: CLIENT, numero: NUMBER }, "Raphael");
  assert.equal(row.action, "create");
  assert.equal(row.entityType, "client");
  assert.equal(row.entityId, CLIENT);
  assert.match(row.summary, /Accompagnateur ajouté/);
  assert.equal(JSON.stringify(row).includes(NUMBER), false);
  const route = readFileSync(new URL("../../app/api/mcp/route.ts", import.meta.url), "utf8");
  assert.match(route, /ajouter_accompagnant crée un accompagnateur/);
  assert.match(route, /poser_photo_hotel pose une URL https/);
  const admin = readFileSync(new URL("../../app/api/admin/companions/route.ts", import.meta.url), "utf8");
  assert.match(admin, /insertCompanion/);
  assert.match(admin, /companionFields/);
  assert.equal(admin.includes("function companionPatch"), false);
});
