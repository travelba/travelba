import type { SupabaseClient } from "@supabase/supabase-js";
import { redactEmailReadText } from "@/lib/crm/mcp-email";
import { maskPhone } from "@/lib/crm/mcp-messages";
import { mcpSlice, mcpWindow } from "@/lib/crm/mcp-page";
import { McpReadError } from "@/lib/crm/mcp-passport";
import { toE164 } from "@/lib/crm/phone";
import {
  agencyWroteTemplate,
  foldThreads,
  pauseStillActive,
  schemaMissesColumn,
  type InboxMessage,
} from "@/lib/crm/whatsapp-inbox";
import { fillTicketMediaPaths } from "@/lib/crm/whatsapp-ticket-media";

/** La file de la boîte tient dans les messages récents. Le fil ouvert, lui, se pagine en entier. */
export const WHATSAPP_QUEUE_SCAN = 2000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PREVIEW = 180;
const LIEN = "/admin/boite?onglet=whatsapp";

const COLUMNS = [
  "id, customer_id, booking_id, direction, body, status, template_key, created_at, phone, author_staff_id, media_path, transcript, payload",
  "id, customer_id, booking_id, direction, body, status, template_key, created_at, phone, author_staff_id, media_path, payload",
  "id, customer_id, booking_id, direction, body, status, template_key, created_at, phone, author_staff_id, media_path, transcript",
  "id, customer_id, booking_id, direction, body, status, template_key, created_at, phone, author_staff_id, media_path",
  "id, customer_id, booking_id, direction, body, status, template_key, created_at",
] as const;

const IMAGE = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic"]);
const AUDIO = new Set(["ogg", "opus", "mp3", "m4a", "aac", "wav", "amr", "webm"]);

type Admin = SupabaseClient;
type QueryError = { message?: string } | null;
type QueryResult = { data: unknown; error: QueryError };

export type WhatsappReadInput = {
  client_id?: string;
  dossier_id?: string;
  reference?: string;
  telephone?: string;
  depuis?: string;
  page?: number;
  limite?: number;
};

type Raw = {
  id: string;
  customer_id: string | null;
  booking_id: string | null;
  direction: string;
  body: string | null;
  status: string | null;
  template_key: string | null;
  created_at: string;
  phone?: string | null;
  author_staff_id?: string | null;
  media_path?: string | null;
  payload?: unknown;
  transcript?: string | null;
};

type Customer = { id: string; first_name: string | null; last_name: string | null; phone: string | null };

type Target = { customerId: string | null; phone: string | null; name: string | null };

type ThreadState = {
  readAt: Record<string, string | null>;
  paused: Set<string>;
  escalated: Set<string>;
  pending: Map<string, number>;
};

function text(value: string | undefined) {
  return (value || "").trim();
}

/** Date ISO, minuit UTC si seul le jour est donné. */
export function whatsappSince(raw: string | undefined) {
  const value = text(raw);
  if (!value) return null;
  if (DAY.test(value)) {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) throw new McpReadError("Date invalide.");
    return date.toISOString();
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) throw new McpReadError("Date invalide.");
  const zoned = /[zZ]|[+-]\d{2}:\d{2}$/.test(value) ? value : `${value}Z`;
  const date = new Date(zoned);
  if (Number.isNaN(date.getTime())) throw new McpReadError("Date invalide.");
  return date.toISOString();
}

export function canonicalPhone(value: string | null | undefined) {
  const raw = (value || "").trim();
  if (!raw) return null;
  return toE164(raw, "FR");
}

/** Corps affiché : passeport, carte et téléphone masqués. Un horaire ou un PNR reste lisible. */
export function maskWhatsappText(value: string) {
  const redacted = redactEmailReadText(value || "");
  return redacted
    .replace(/\+\d{8,15}/g, (token) => maskPhone(token))
    .replace(/\b0[1-9](?:[\s.]?\d{2}){4}\b/g, (token) => maskPhone(token));
}

function preview(value: string) {
  const clean = maskWhatsappText(value).replace(/\s+/g, " ").trim();
  if (clean.length <= PREVIEW) return clean;
  return `${clean.slice(0, PREVIEW - 1).trimEnd()}…`;
}

export function whatsappAuthor(row: { direction?: string | null; template_key?: string | null; author_staff_id?: string | null }) {
  if (row.direction === "inbound") return "client" as const;
  if (row.author_staff_id || agencyWroteTemplate(row.template_key)) return "agence" as const;
  if (row.template_key) return "modèle" as const;
  return "Concierge" as const;
}

export function whatsappStatut(status: string | null | undefined) {
  switch ((status || "").toLowerCase()) {
    case "sent":
      return "envoyé" as const;
    case "delivered":
      return "livré" as const;
    case "read":
      return "lu" as const;
    case "failed":
    case "undelivered":
      return "échec" as const;
    default:
      return null;
  }
}

export function whatsappPiece(path: string | null | undefined) {
  const clean = (path || "").split("?")[0].trim();
  if (!clean || /^https?:/i.test(clean)) return null;
  let base = "";
  try {
    base = decodeURIComponent(clean.split("/").pop() || "").trim();
  } catch {
    base = (clean.split("/").pop() || "").trim();
  }
  if (!base || base === "." || base === ".." || /^https?:/i.test(base)) return null;
  const nom = base.replace(/[^\w.\- ()+]/g, "") || "piece";
  const ext = nom.includes(".") ? (nom.split(".").pop() || "").toLowerCase() : "";
  const type = IMAGE.has(ext) ? "image" : AUDIO.has(ext) ? "audio" : ext === "pdf" ? "pdf" : "document";
  return { type, nom };
}

function messageText(row: Raw) {
  const body = (row.body || "").trim();
  if (body) return row.body || "";
  return row.transcript || "";
}

export function presentWhatsappMessage(row: Raw) {
  const statut = whatsappStatut(row.status);
  const piece = whatsappPiece(row.media_path);
  const message: {
    sens: "entrant" | "sortant";
    date: string;
    texte: string;
    auteur: ReturnType<typeof whatsappAuthor>;
    statut?: string;
    pieces: { type: string; nom: string }[];
  } = {
    sens: row.direction === "inbound" ? "entrant" : "sortant",
    date: row.created_at,
    texte: maskWhatsappText(messageText(row)),
    auteur: whatsappAuthor(row),
    pieces: piece ? [piece] : [],
  };
  if (statut) message.statut = statut;
  return message;
}

function customerName(row: Customer | null | undefined) {
  if (!row) return null;
  const name = [row.first_name, row.last_name].filter(Boolean).join(" ").trim();
  return name || null;
}

function pageMeta<T>(rows: T[], input: WhatsappReadInput) {
  const window = mcpWindow(input);
  const sliced = mcpSlice(rows, window);
  return {
    rows: sliced.rows,
    page: sliced.page,
    limite: sliced.limite,
    suite: sliced.suite,
    page_suivante: sliced.page_suivante,
  };
}

async function database(admin?: Admin) {
  if (admin) return admin;
  const { createServiceClient } = await import("@/lib/supabase/admin");
  return createServiceClient();
}

async function optionalRows(query: PromiseLike<QueryResult>) {
  const result = await query;
  if (result.error) return [] as Record<string, unknown>[];
  return (result.data || []) as Record<string, unknown>[];
}

async function readMessages(admin: Admin, load: (columns: string) => PromiseLike<QueryResult>) {
  let last: QueryError = null;
  for (const columns of COLUMNS) {
    const result = await load(columns);
    if (!result.error) return fillTicketMediaPaths(admin, (result.data || []) as Raw[]);
    last = result.error;
    const probe = columns.includes("payload")
      ? "payload"
      : columns.includes("transcript")
        ? "transcript"
        : columns.includes("phone")
          ? "phone"
          : "";
    if (!probe || !schemaMissesColumn(result.error, probe)) break;
  }
  if (last?.message && /column|schema cache/i.test(last.message)) throw new McpReadError("Lecture impossible.");
  throw new McpReadError("Lecture impossible.");
}

async function loadState(admin: Admin): Promise<ThreadState> {
  const [threads, requests, proposals, followups] = await Promise.all([
    optionalRows(admin.from("crm_whatsapp_threads").select("phone, paused_until, staff_read_at")),
    optionalRows(admin.from("crm_whatsapp_requests").select("phone").eq("status", "open")),
    optionalRows(admin.from("crm_concierge_proposals").select("phone").eq("status", "pending")),
    optionalRows(admin.from("crm_concierge_followups").select("phone").eq("status", "planned")),
  ]);
  const readAt: Record<string, string | null> = {};
  const paused = new Set<string>();
  for (const row of threads) {
    const phone = typeof row.phone === "string" ? row.phone : "";
    if (!phone) continue;
    if (typeof row.staff_read_at === "string" && row.staff_read_at) readAt[phone] = row.staff_read_at;
    if (pauseStillActive(typeof row.paused_until === "string" ? row.paused_until : null)) paused.add(phone);
  }
  const escalated = new Set(
    requests.map((row) => (typeof row.phone === "string" ? row.phone : "")).filter(Boolean)
  );
  const pending = new Map<string, number>();
  for (const row of [...proposals, ...followups]) {
    const phone = typeof row.phone === "string" ? row.phone : "";
    if (!phone) continue;
    pending.set(phone, (pending.get(phone) || 0) + 1);
  }
  return { readAt, paused, escalated, pending };
}

async function loadCustomers(admin: Admin, ids: string[]) {
  if (!ids.length) return new Map<string, Customer>();
  const rows = (await optionalRows(
    admin.from("crm_customers").select("id, first_name, last_name, phone").in("id", ids)
  )) as Customer[];
  return new Map(rows.map((row) => [row.id, row]));
}

function toInbox(row: Raw, customer: Customer | undefined): InboxMessage {
  const phone = row.phone || canonicalPhone(customer?.phone) || null;
  return {
    id: row.id,
    phone,
    customerId: row.customer_id,
    customerName: customerName(customer),
    bookingId: row.booking_id,
    bookingReference: null,
    direction: row.direction === "inbound" ? "inbound" : "outbound",
    body: messageText(row),
    createdAt: row.created_at,
    status: row.status,
    templateKey: row.template_key,
    authorName: row.author_staff_id ? "L’agence" : null,
    mediaPath: row.media_path || null,
    tools: [],
    requestId: null,
  };
}

function withPending(threads: ReturnType<typeof foldThreads>, state: ThreadState) {
  return threads.map((thread) => ({
    ...thread,
    pending: thread.phone ? state.pending.get(thread.phone) || 0 : 0,
  }));
}

function untreated(thread: { unread: number; pending?: number; status: string }) {
  return thread.unread > 0 || (thread.pending || 0) > 0 || thread.status === "escalated";
}

/** À traiter d’abord, puis le dernier message le plus récent. */
export function sortWhatsappThreads<T extends { unread: number; pending?: number; status: string; lastAt: string }>(rows: T[]) {
  return [...rows].sort((a, b) => Number(untreated(b)) - Number(untreated(a)) || b.lastAt.localeCompare(a.lastAt));
}

function presentThread(thread: ReturnType<typeof withPending>[number]) {
  return {
    client_id: thread.customerId,
    client: thread.customerName?.trim() || null,
    telephone: thread.phone ? maskPhone(thread.phone) : null,
    apercu: preview(thread.lastBody),
    date: thread.lastAt,
    non_lus: thread.unread,
    a_traiter: untreated(thread),
    tient: thread.held ? "agence" : "Concierge",
  };
}

async function listThreads(admin: Admin, depuis: string | null, input: WhatsappReadInput) {
  const [raws, state] = await Promise.all([
    readMessages(admin, (columns) => {
      let query = admin.from("crm_whatsapp_messages").select(columns);
      if (depuis) query = query.gte("created_at", depuis);
      return query.order("created_at", { ascending: false }).limit(WHATSAPP_QUEUE_SCAN);
    }),
    loadState(admin),
  ]);
  const ids = [...new Set(raws.map((row) => row.customer_id).filter(Boolean))] as string[];
  const customers = await loadCustomers(admin, ids);
  const folded = sortWhatsappThreads(
    withPending(
      foldThreads(
        raws.map((row) => toInbox(row, row.customer_id ? customers.get(row.customer_id) : undefined)),
        {
          readAt: state.readAt,
          paused: [...state.paused],
          escalated: [...state.escalated],
        }
      ),
      state
    )
  );
  const page = pageMeta(folded, input);
  return {
    mode: "file" as const,
    lien: LIEN,
    fils: page.rows.map(presentThread),
    page: page.page,
    limite: page.limite,
    suite: page.suite,
    page_suivante: page.page_suivante,
  };
}

async function customerById(admin: Admin, id: string) {
  const result = await admin.from("crm_customers").select("id, first_name, last_name, phone").eq("id", id).maybeSingle();
  if (result.error) throw new McpReadError("Lecture impossible.");
  return (result.data || null) as Customer | null;
}

async function customerByPhone(admin: Admin, phone: string) {
  const result = await admin.from("crm_customers").select("id, first_name, last_name, phone").eq("phone", phone).limit(2);
  if (result.error) return null;
  const rows = (result.data || []) as Customer[];
  return rows.length === 1 ? rows[0] : null;
}

async function bookingOf(admin: Admin, dossierId: string, reference: string) {
  const column = dossierId ? "id" : "reference";
  const value = dossierId || reference;
  const result = await admin.from("crm_bookings").select("id, customer_id, reference").eq(column, value).maybeSingle();
  if (result.error) throw new McpReadError("Lecture impossible.");
  const row = result.data as { id: string; customer_id: string; reference: string } | null;
  if (!row?.customer_id) throw new McpReadError("Dossier introuvable.");
  return row;
}

async function resolveTarget(admin: Admin, input: WhatsappReadInput): Promise<Target> {
  const clientId = text(input.client_id);
  const dossierId = text(input.dossier_id);
  const reference = text(input.reference);
  const telephone = text(input.telephone);
  if (clientId && !UUID.test(clientId)) throw new McpReadError("Client invalide.");
  if (dossierId && !UUID.test(dossierId)) throw new McpReadError("Dossier invalide.");
  let phone = telephone ? canonicalPhone(telephone) : null;
  if (telephone && !phone) throw new McpReadError("Téléphone invalide.");

  let customerId = clientId || null;
  if (dossierId || reference) {
    const booking = await bookingOf(admin, dossierId, reference);
    if (customerId && customerId !== booking.customer_id) throw new McpReadError("Ce dossier n’est pas celui de ce client.");
    customerId = booking.customer_id;
  }

  let customer: Customer | null = null;
  if (customerId) {
    customer = await customerById(admin, customerId);
    if (!customer) throw new McpReadError("Client introuvable.");
  } else if (phone) {
    customer = await customerByPhone(admin, phone);
    customerId = customer?.id || null;
  }

  const customerPhone = canonicalPhone(customer?.phone);
  if (phone && customerPhone && phone !== customerPhone) throw new McpReadError("Ce téléphone n’est pas celui du client.");
  if (!phone) phone = customerPhone;
  return { customerId, phone, name: customerName(customer) };
}

type Chain = {
  eq(column: string, value: string): Chain;
  or(filters: string): Chain;
  gte(column: string, value: string): Chain;
  order(column: string, options: { ascending: boolean }): Chain;
  limit(count: number): PromiseLike<QueryResult>;
};

function scope(query: Chain, target: Target, depuis: string | null) {
  let next = query;
  if (target.customerId && target.phone) next = next.or(`customer_id.eq.${target.customerId},phone.eq.${target.phone}`);
  else if (target.customerId) next = next.eq("customer_id", target.customerId);
  else if (target.phone) next = next.eq("phone", target.phone);
  if (depuis) next = next.gte("created_at", depuis);
  return next;
}

async function readThread(admin: Admin, input: WhatsappReadInput, depuis: string | null) {
  const target = await resolveTarget(admin, input);
  const window = mcpWindow(input);
  const [raws, stubs, state] = await Promise.all([
    readMessages(admin, (columns) =>
      scope(admin.from("crm_whatsapp_messages").select(columns) as unknown as Chain, target, depuis)
        .order("created_at", { ascending: true })
        .limit(window.from + window.limite + 1)
    ),
    readMessages(admin, (columns) =>
      scope(admin.from("crm_whatsapp_messages").select(columns) as unknown as Chain, target, null)
        .order("created_at", { ascending: false })
        .limit(WHATSAPP_QUEUE_SCAN)
    ),
    loadState(admin),
  ]);
  const customers = await loadCustomers(admin, target.customerId ? [target.customerId] : []);
  const known = target.customerId ? customers.get(target.customerId) : undefined;
  const folded = withPending(
    foldThreads(
      stubs.map((row) => toInbox(row, known)),
      { readAt: state.readAt, paused: [...state.paused], escalated: [...state.escalated] }
    ),
    state
  );
  const mine = target.phone ? folded.filter((thread) => thread.phone === target.phone || thread.customerId === target.customerId) : folded;
  const nonLus = mine.reduce((sum, thread) => sum + thread.unread, 0);
  const pending = target.phone ? state.pending.get(target.phone) || 0 : 0;
  const escalated = Boolean(target.phone && state.escalated.has(target.phone));
  const ordered = [...raws].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const page = mcpSlice(ordered, window);
  return {
    mode: "fil" as const,
    lien: LIEN,
    client_id: target.customerId,
    client: target.name,
    telephone: target.phone ? maskPhone(target.phone) : null,
    tient: target.phone && state.paused.has(target.phone) ? "agence" : "Concierge",
    non_lus: nonLus,
    a_traiter: nonLus > 0 || pending > 0 || escalated,
    messages: page.rows.map(presentWhatsappMessage),
    page: page.page,
    limite: page.limite,
    suite: page.suite,
    page_suivante: page.page_suivante,
  };
}

/** File WhatsApp, ou fil complet. Lecture seule : aucun envoi, aucun lu, aucun changement de main. */
export async function messagesWhatsapp(input: WhatsappReadInput, admin?: Admin) {
  const depuis = whatsappSince(input.depuis);
  const db = await database(admin);
  const targeted = Boolean(text(input.client_id) || text(input.dossier_id) || text(input.reference) || text(input.telephone));
  if (!targeted) return listThreads(db, depuis, input);
  return readThread(db, input, depuis);
}
