import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MCP_TOOLS } from "./mcp-registry";
import { MCP_TOOL_GATES } from "./mcp-role";
import { McpReadError } from "./mcp-passport";
import {
  maskWhatsappText,
  messagesWhatsapp,
  presentWhatsappMessage,
  whatsappAuthor,
  whatsappPiece,
  whatsappStatut,
} from "./mcp-whatsapp-messages";

const ADA = "11111111-1111-4111-8111-111111111111";
const LEO = "22222222-2222-4222-8222-222222222222";
const DOSSIER = "33333333-3333-4333-8333-333333333333";
const PHONE_ADA = "+33612345678";
const PHONE_LEO = "+33698765432";
const PASSPORT = "12AB34567";
const CARD = "4242424242424242";

type Row = Record<string, unknown>;

function memoryAdmin(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = Object.fromEntries(
    Object.entries(seed).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))])
  );
  const writes: string[] = [];
  function from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let limited: number | null = null;
    let ascending: boolean | null = null;
    let sortKey = "created_at";
    let single = false;
    let payload: Row | null = null;
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    const matching = () => {
      let found = (tables[table] || []).filter((row) => filters.every((filter) => filter(row)));
      if (ascending !== null) {
        found = [...found].sort((a, b) => String(a[sortKey] ?? "").localeCompare(String(b[sortKey] ?? "")) * (ascending ? 1 : -1));
      }
      if (limited !== null) found = found.slice(0, limited);
      return found;
    };
    const run = () => {
      if (op !== "select") {
        writes.push(op);
        if (op === "update" && payload) for (const row of matching()) Object.assign(row, payload);
        return { data: null, error: null };
      }
      const found = matching();
      return { data: single ? (found[0] ?? null) : found, error: null };
    };
    const builder: Record<string, unknown> = {
      select() {
        return builder;
      },
      insert(row: Row) {
        op = "insert";
        payload = row;
        return builder;
      },
      update(row: Row) {
        op = "update";
        payload = row;
        return builder;
      },
      upsert(row: Row) {
        op = "upsert";
        payload = row;
        return builder;
      },
      delete() {
        op = "delete";
        return builder;
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return builder;
      },
      in(column: string, values: unknown[]) {
        filters.push((row) => values.includes(row[column]));
        return builder;
      },
      gte(column: string, value: unknown) {
        filters.push((row) => String(row[column] ?? "") >= String(value));
        return builder;
      },
      or(expr: string) {
        const clauses = expr.split(",").map((part) => {
          const match = part.match(/^([a-z_]+)\.eq\.(.*)$/);
          return { column: match?.[1] || "", value: match?.[2] };
        });
        filters.push((row) => clauses.some((clause) => row[clause.column] === clause.value));
        return builder;
      },
      order(column: string, options?: { ascending?: boolean }) {
        sortKey = column;
        ascending = options?.ascending !== false;
        return builder;
      },
      limit(count: number) {
        limited = count;
        return builder;
      },
      maybeSingle() {
        single = true;
        return builder;
      },
      then(onOk: (value: unknown) => unknown, onErr?: (reason: unknown) => unknown) {
        return Promise.resolve(run()).then(onOk, onErr);
      },
    };
    return builder;
  }
  return { admin: { from } as unknown as SupabaseClient, tables, writes };
}

function seed() {
  return memoryAdmin({
    crm_customers: [
      { id: ADA, first_name: "Ada", last_name: "Martin", phone: PHONE_ADA },
      { id: LEO, first_name: "Léo", last_name: "Bernard", phone: PHONE_LEO },
    ],
    crm_bookings: [{ id: DOSSIER, customer_id: ADA, reference: "TB-2026-0042" }],
    crm_whatsapp_threads: [
      { phone: PHONE_ADA, paused_until: "2099-01-01T00:00:00.000Z", staff_read_at: "2026-12-01T08:00:00.000Z" },
      { phone: PHONE_LEO, paused_until: null, staff_read_at: "2026-12-05T18:00:00.000Z" },
    ],
    crm_whatsapp_requests: [],
    crm_concierge_proposals: [{ phone: PHONE_ADA, status: "pending" }],
    crm_concierge_followups: [],
    crm_whatsapp_messages: [
      {
        id: "m-old",
        customer_id: ADA,
        booking_id: DOSSIER,
        direction: "inbound",
        body: `Bonjour, passeport ${PASSPORT}. Carte ${CARD}. Rappel au ${PHONE_ADA}.`,
        status: "received",
        template_key: null,
        created_at: "2026-12-01T09:00:00.000Z",
        phone: PHONE_ADA,
        author_staff_id: null,
        media_path: null,
      },
      {
        id: "m-agency",
        customer_id: ADA,
        booking_id: DOSSIER,
        direction: "outbound",
        body: "Le transfert est confirmé.",
        status: "delivered",
        template_key: "message_libre_texte",
        created_at: "2026-12-02T10:00:00.000Z",
        phone: PHONE_ADA,
        author_staff_id: "staff-1",
        media_path: "customers/ada/whatsapp/transfert.pdf",
      },
      {
        id: "m-model",
        customer_id: ADA,
        booking_id: DOSSIER,
        direction: "outbound",
        body: "Votre séjour est dans l’espace.",
        status: "sent",
        template_key: "sejour_texte",
        created_at: "2026-12-03T11:00:00.000Z",
        phone: PHONE_ADA,
        author_staff_id: null,
        media_path: null,
      },
      {
        id: "m-bot",
        customer_id: ADA,
        booking_id: null,
        direction: "outbound",
        body: "Je regarde.",
        status: "read",
        template_key: null,
        created_at: "2026-12-04T12:00:00.000Z",
        phone: PHONE_ADA,
        author_staff_id: null,
        media_path: "customers/ada/whatsapp/note.ogg?token=secret",
      },
      {
        id: "m-leo",
        customer_id: LEO,
        booking_id: null,
        direction: "outbound",
        body: "Bien reçu.",
        status: "failed",
        template_key: null,
        created_at: "2026-12-05T19:00:00.000Z",
        phone: PHONE_LEO,
        author_staff_id: null,
        media_path: null,
      },
    ],
  });
}

test("le texte masque le passeport, la carte et le téléphone", () => {
  const text = maskWhatsappText(`Passeport ${PASSPORT}, carte ${CARD}, appel ${PHONE_ADA} ou 06 12 34 56 78.`);
  assert.equal(text.includes(PASSPORT), false);
  assert.equal(text.includes(CARD), false);
  assert.equal(text.includes(PHONE_ADA), false);
  assert.equal(text.includes("0612345678"), false);
  assert.match(text, /567/);
  assert.equal(whatsappAuthor({ direction: "inbound" }), "client");
  assert.equal(whatsappAuthor({ direction: "outbound", template_key: "sejour_texte" }), "modèle");
  assert.equal(whatsappAuthor({ direction: "outbound", template_key: "message_libre_texte" }), "agence");
  assert.equal(whatsappAuthor({ direction: "outbound", author_staff_id: "staff-1" }), "agence");
  assert.equal(whatsappAuthor({ direction: "outbound" }), "Concierge");
  assert.equal(whatsappStatut("sent"), "envoyé");
  assert.equal(whatsappStatut("delivered"), "livré");
  assert.equal(whatsappStatut("read"), "lu");
  assert.equal(whatsappStatut("failed"), "échec");
  assert.equal(whatsappStatut("queued"), null);
  assert.equal(whatsappPiece("https://files.example/secret.pdf"), null);
  assert.deepEqual(whatsappPiece("customers/ada/whatsapp/note.ogg?token=secret"), { type: "audio", nom: "note.ogg" });
  const shown = presentWhatsappMessage({
    id: "m",
    customer_id: ADA,
    booking_id: null,
    direction: "inbound",
    body: `Voir ${PASSPORT}`,
    status: "received",
    template_key: null,
    created_at: "2026-12-01T09:00:00.000Z",
    media_path: "customers/ada/whatsapp/photo.jpg",
  });
  assert.equal(JSON.stringify(shown).includes(PASSPORT), false);
  assert.equal(shown.pieces[0]?.nom, "photo.jpg");
  assert.equal(JSON.stringify(shown).includes("http"), false);
  assert.equal("statut" in shown, false);
});

test("la file met les fils à traiter devant, sans écrire ni montrer le numéro", async () => {
  const db = seed();
  const listed = await messagesWhatsapp({}, db.admin);
  assert.equal(listed.mode, "file");
  if (listed.mode !== "file") throw new Error("file attendue");
  assert.equal(db.writes.length, 0);
  assert.equal(db.tables.crm_whatsapp_threads[0]?.staff_read_at, "2026-12-01T08:00:00.000Z");
  assert.equal(listed.lien, "/admin/boite?onglet=whatsapp");
  assert.deepEqual(
    listed.fils.map((row) => row.client),
    ["Ada Martin", "Léo Bernard"]
  );
  const ada = listed.fils[0];
  assert.equal(ada?.client_id, ADA);
  assert.equal(ada?.telephone, "•••5678");
  assert.equal(ada?.tient, "agence");
  assert.equal(ada?.a_traiter, true);
  assert.equal(ada?.non_lus > 0, true);
  assert.equal(ada?.date, "2026-12-04T12:00:00.000Z");
  assert.equal(listed.fils[1]?.tient, "Concierge");
  assert.equal(listed.fils[1]?.a_traiter, false);
  assert.equal(listed.fils[1]?.non_lus, 0);
  assert.equal(listed.fils[1]?.telephone, "•••5432");
  const json = JSON.stringify(listed);
  assert.equal(json.includes(PHONE_ADA), false);
  assert.equal(json.includes(PHONE_LEO), false);
  assert.equal(json.includes(PASSPORT), false);
  assert.equal(json.includes(CARD), false);
  const page = await messagesWhatsapp({ limite: 1, page: 2 }, db.admin);
  if (page.mode !== "file") throw new Error("file attendue");
  assert.equal(page.fils.length, 1);
  assert.equal(page.fils[0]?.client_id, LEO);
  assert.equal(page.suite, false);
  assert.equal(page.page_suivante, null);
  const recent = await messagesWhatsapp({ depuis: "2026-12-05" }, db.admin);
  assert.equal(recent.mode, "file");
  if (recent.mode !== "file") throw new Error("file attendue");
  assert.deepEqual(
    recent.fils.map((row) => row.client_id),
    [LEO]
  );
  db.tables.crm_whatsapp_requests.push({ phone: PHONE_LEO, status: "open" });
  const escalated = await messagesWhatsapp({}, db.admin);
  if (escalated.mode !== "file") throw new Error("file attendue");
  assert.equal(escalated.fils[0]?.client_id, LEO);
  assert.equal(escalated.fils[0]?.a_traiter, true);
  assert.equal(escalated.fils[0]?.tient, "Concierge");
  assert.equal(db.writes.length, 0);
});

test("le fil complet est chronologique et ne change rien", async () => {
  const db = seed();
  const thread = await messagesWhatsapp({ client_id: ADA, limite: 2 }, db.admin);
  assert.equal(thread.mode, "fil");
  if (thread.mode !== "fil") throw new Error("fil attendu");
  assert.equal(db.writes.length, 0);
  assert.equal(thread.client, "Ada Martin");
  assert.equal(thread.telephone, "•••5678");
  assert.equal(thread.tient, "agence");
  assert.equal(thread.messages.length, 2);
  assert.equal(thread.suite, true);
  assert.equal(thread.page_suivante, 2);
  assert.deepEqual(
    thread.messages.map((row) => row.auteur),
    ["client", "agence"]
  );
  assert.equal(thread.messages[0]?.sens, "entrant");
  assert.equal(thread.messages[1]?.sens, "sortant");
  assert.equal(thread.messages[1]?.statut, "livré");
  assert.equal(thread.messages[1]?.pieces[0]?.type, "pdf");
  assert.equal(thread.messages[1]?.pieces[0]?.nom, "transfert.pdf");
  const next = await messagesWhatsapp({ reference: "TB-2026-0042", page: 2, limite: 2 }, db.admin);
  if (next.mode !== "fil") throw new Error("fil attendu");
  assert.deepEqual(
    next.messages.map((row) => row.auteur),
    ["modèle", "Concierge"]
  );
  assert.equal(next.messages[0]?.statut, "envoyé");
  assert.equal(next.messages[1]?.statut, "lu");
  assert.equal(next.messages[1]?.pieces[0]?.type, "audio");
  assert.equal(next.messages[1]?.pieces[0]?.nom, "note.ogg");
  const since = await messagesWhatsapp({ dossier_id: DOSSIER, depuis: "2026-12-03T00:00:00.000Z" }, db.admin);
  if (since.mode !== "fil") throw new Error("fil attendu");
  assert.deepEqual(
    since.messages.map((row) => row.date),
    ["2026-12-03T11:00:00.000Z", "2026-12-04T12:00:00.000Z"]
  );
  const json = JSON.stringify(thread) + JSON.stringify(next);
  assert.equal(json.includes(PASSPORT), false);
  assert.equal(json.includes(CARD), false);
  assert.equal(json.includes(PHONE_ADA), false);
  assert.equal(json.includes("http"), false);
  assert.equal(json.includes("token"), false);
  assert.equal(db.writes.length, 0);
});

test("un filtre invalide est refusé, sans écriture", async () => {
  const db = seed();
  await assert.rejects(() => messagesWhatsapp({ telephone: "12" }, db.admin), McpReadError);
  await assert.rejects(() => messagesWhatsapp({ depuis: "demain" }, db.admin), /Date/);
  await assert.rejects(() => messagesWhatsapp({ client_id: "nope" }, db.admin), /Client/);
  await assert.rejects(() => messagesWhatsapp({ dossier_id: DOSSIER, client_id: LEO }, db.admin), /dossier/);
  await assert.rejects(() => messagesWhatsapp({ reference: "TB-INCONNU" }, db.admin), /introuvable/);
  assert.equal(db.writes.length, 0);
});

test("messages_whatsapp est en lecture, le même droit que file_whatsapp", () => {
  const tool = MCP_TOOLS.find((item) => item.name === "messages_whatsapp");
  assert.equal(tool?.write, undefined);
  assert.equal(tool?.openWorld, undefined);
  assert.equal(MCP_TOOL_GATES.messages_whatsapp, "message_client");
  assert.equal(MCP_TOOL_GATES.messages_whatsapp, MCP_TOOL_GATES.file_whatsapp);
  assert.match(tool?.description || "", /ne marque rien comme lu/);
  assert.match(tool?.description || "", /passeport/);
});
