import { createHmac } from "node:crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { customerFullName } from "./types";
import { listedPersonName } from "./identity";
import { agencyWroteTemplate, pauseStillActive } from "./whatsapp-inbox";
import { HANDOFF_TEMPLATE_KEY } from "./whatsapp-takeover";
import { siteConfig } from "@/lib/site";

export const WHATSAPP_BOT_WEBHOOK_TIMEOUT_MS = 5_000;

export type WhatsappBotEvent = "whatsapp.message.received" | "whatsapp.message.sent";
export type WhatsappBotDirection = "inbound" | "outbound";
export type WhatsappBotSenderKind = "client" | "concierge" | "agence" | "system";

export type WhatsappBotPayload = {
  event: WhatsappBotEvent;
  direction: WhatsappBotDirection;
  sender_kind: WhatsappBotSenderKind;
  sender_name: string | null;
  message: {
    id: string;
    body: string | null;
    media_url: string | null;
    content_sid: string | null;
    created_at: string | null;
  };
  conversation: {
    id: string | null;
    phone: string | null;
    escalated: boolean;
    concierge_active: boolean;
    crm_url: string;
  };
  client: {
    id: string;
    full_name: string | null;
    phone: string | null;
    email: string | null;
    company_name: string | null;
  } | null;
  dossier: {
    id: string;
    reference: string | null;
    title: string | null;
    destination: string | null;
    date_depart: string | null;
    date_retour: string | null;
  } | null;
};

export type WhatsappBotMessageRow = {
  id: string;
  customer_id?: string | null;
  booking_id?: string | null;
  direction?: string | null;
  body?: string | null;
  status?: string | null;
  template_key?: string | null;
  created_at?: string | null;
  phone?: string | null;
  author_staff_id?: string | null;
  media_path?: string | null;
  twilio_sid?: string | null;
  payload?: unknown;
};

type Admin = Pick<SupabaseClient, "from">;

const notified = new Set<string>();
const NOTIFIED_CAP = 2_000;

type EnvMap = Record<string, string | undefined>;

export function whatsappBotWebhookUrl(env: EnvMap = process.env) {
  return (env.WHATSAPP_BOT_WEBHOOK_URL || "").trim();
}

export function whatsappBotWebhookSecret(env: EnvMap = process.env) {
  return (env.WHATSAPP_BOT_WEBHOOK_SECRET || "").trim();
}

export function whatsappBotShouldNotify(row: {
  direction?: string | null;
  status?: string | null;
  template_key?: string | null;
  twilio_sid?: string | null;
}) {
  if ((row.template_key || "") === HANDOFF_TEMPLATE_KEY) return false;
  const status = (row.status || "").toLowerCase();
  const direction = row.direction === "inbound" ? "inbound" : "outbound";
  if (direction === "inbound") return status === "received" || status === "delivered" || status === "read";
  return status === "sent" || status === "delivered" || status === "read";
}

export function whatsappBotSenderKind(row: {
  direction?: string | null;
  template_key?: string | null;
  author_staff_id?: string | null;
}): WhatsappBotSenderKind {
  if (row.direction === "inbound") return "client";
  if (row.author_staff_id || agencyWroteTemplate(row.template_key)) return "agence";
  const template = (row.template_key || "").trim();
  if (!template || template === "chat") return "concierge";
  return "system";
}

export function signWhatsappBotBody(raw: string, secret: string) {
  return createHmac("sha256", secret).update(raw, "utf8").digest("hex");
}

export function whatsappBotHeaders(raw: string, secret: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (!secret) return headers;
  headers.authorization = `Bearer ${secret}`;
  headers["x-webhook-signature"] = `sha256=${signWhatsappBotBody(raw, secret)}`;
  return headers;
}

function originOf(env: EnvMap = process.env) {
  return (env.NEXT_PUBLIC_SITE_URL || siteConfig.url).trim().replace(/\/$/, "") || siteConfig.url;
}

function conversationUrl(phone: string | null, env: EnvMap = process.env) {
  const base = `${originOf(env)}/admin/boite?onglet=whatsapp`;
  return phone ? `${base}&fil=${encodeURIComponent(phone)}` : base;
}

function payloadRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function contentSidOf(row: WhatsappBotMessageRow) {
  const payload = payloadRecord(row.payload);
  const sid = payload?.content_sid ?? payload?.contentSid;
  return typeof sid === "string" && sid.trim() ? sid.trim() : null;
}

function mediaPathOf(path: string | null | undefined) {
  const clean = (path || "").split("?")[0].trim();
  if (!clean || /^https?:/i.test(clean)) return /^https?:/i.test(clean) ? clean : null;
  return clean;
}

export function buildWhatsappBotPayload(input: {
  row: WhatsappBotMessageRow;
  mediaUrl?: string | null;
  senderName?: string | null;
  thread?: { paused_until?: string | null } | null;
  client?: {
    id: string;
    first_name?: string | null;
    middle_name?: string | null;
    last_name?: string | null;
    phone?: string | null;
    email?: string | null;
    company_name?: string | null;
  } | null;
  dossier?: {
    id: string;
    reference?: string | null;
    title?: string | null;
    destination?: string | null;
    start_date?: string | null;
    end_date?: string | null;
  } | null;
  env?: EnvMap;
}): WhatsappBotPayload {
  const direction: WhatsappBotDirection = input.row.direction === "inbound" ? "inbound" : "outbound";
  const phone = (input.row.phone || input.client?.phone || "").trim() || null;
  const escalated = pauseStillActive(input.thread?.paused_until);
  const senderKind = whatsappBotSenderKind(input.row);
  const clientName = input.client
    ? listedPersonName(input.client) ||
      customerFullName({
        first_name: input.client.first_name || "",
        last_name: input.client.last_name || "",
        middle_name: input.client.middle_name,
      })
    : null;
  const senderName =
    (input.senderName || "").trim() ||
    (senderKind === "client" ? clientName : senderKind === "concierge" ? "Le Concierge" : null);
  return {
    event: direction === "inbound" ? "whatsapp.message.received" : "whatsapp.message.sent",
    direction,
    sender_kind: senderKind,
    sender_name: senderName,
    message: {
      id: input.row.id,
      body: input.row.body ?? null,
      media_url: input.mediaUrl ?? null,
      content_sid: contentSidOf(input.row),
      created_at: input.row.created_at ?? null,
    },
    conversation: {
      id: phone,
      phone,
      escalated,
      concierge_active: !escalated,
      crm_url: conversationUrl(phone, input.env),
    },
    client: input.client
      ? {
          id: input.client.id,
          full_name: clientName,
          phone: input.client.phone ?? phone,
          email: input.client.email ?? null,
          company_name: input.client.company_name ?? null,
        }
      : null,
    dossier: input.dossier
      ? {
          id: input.dossier.id,
          reference: input.dossier.reference ?? null,
          title: input.dossier.title ?? null,
          destination: input.dossier.destination ?? null,
          date_depart: input.dossier.start_date ?? null,
          date_retour: input.dossier.end_date ?? null,
        }
      : null,
  };
}

export async function postWhatsappBotWebhook(
  payload: WhatsappBotPayload,
  deps?: {
    fetchImpl?: typeof fetch;
    env?: EnvMap;
    timeoutMs?: number;
  }
) {
  const env = deps?.env || process.env;
  const url = whatsappBotWebhookUrl(env);
  if (!url) return { envoye: false as const, raison: "WHATSAPP_BOT_WEBHOOK_URL absent" };
  const raw = JSON.stringify(payload);
  const secret = whatsappBotWebhookSecret(env);
  const fetchImpl = deps?.fetchImpl || fetch;
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: whatsappBotHeaders(raw, secret),
      body: raw,
      signal: AbortSignal.timeout(deps?.timeoutMs ?? WHATSAPP_BOT_WEBHOOK_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.info("[whatsapp-bot] webhook refusé", response.status);
      return { envoye: false as const, raison: `HTTP ${response.status}` };
    }
    return { envoye: true as const };
  } catch (err) {
    const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    console.info("[whatsapp-bot] webhook injoignable", timeout ? "délai" : err instanceof Error ? err.name : "error");
    return { envoye: false as const, raison: timeout ? "délai" : "webhook injoignable" };
  }
}

async function mediaPathFromDocument(admin: Admin, payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const documentId = (payload as { document_id?: unknown }).document_id;
  if (typeof documentId !== "string" || !/^[0-9a-f-]{36}$/i.test(documentId)) return null;
  try {
    const loaded = await admin.from("crm_booking_documents").select("storage_path").eq("id", documentId).maybeSingle();
    const path = String((loaded.data as { storage_path?: string | null } | null)?.storage_path || "").trim();
    return path || null;
  } catch {
    return null;
  }
}

async function signedMediaUrl(path: string | null) {
  if (!path) return null;
  if (/^https?:/i.test(path)) return path;
  try {
    const { signedCrmUrl } = await import("./files");
    return await signedCrmUrl(path, 600);
  } catch {
    return null;
  }
}

async function loadAdmin(): Promise<Admin | null> {
  try {
    const { createServiceClient } = await import("@/lib/supabase/admin");
    return createServiceClient();
  } catch {
    return null;
  }
}

async function loadPayload(admin: Admin, id: string): Promise<WhatsappBotPayload | null> {
  const columns =
    "id, customer_id, booking_id, direction, body, status, template_key, created_at, phone, author_staff_id, media_path, twilio_sid, payload";
  let loaded = await admin.from("crm_whatsapp_messages").select(columns).eq("id", id).maybeSingle();
  if (loaded.error && /column|schema cache/i.test(loaded.error.message || "")) {
    loaded = await admin
      .from("crm_whatsapp_messages")
      .select("id, customer_id, booking_id, direction, body, status, template_key, created_at, phone, twilio_sid")
      .eq("id", id)
      .maybeSingle();
  }
  const row = (loaded.data || null) as WhatsappBotMessageRow | null;
  if (!row?.id || !whatsappBotShouldNotify(row)) return null;

  const phone = (row.phone || "").trim() || null;
  const [customer, booking, staff, thread] = await Promise.all([
    row.customer_id
      ? admin
          .from("crm_customers")
          .select("id, first_name, last_name, phone, email, company_name")
          .eq("id", row.customer_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    row.booking_id
      ? admin
          .from("crm_bookings")
          .select("id, reference, title, destination, start_date, end_date")
          .eq("id", row.booking_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    row.author_staff_id
      ? admin.from("crm_staff").select("full_name").eq("id", row.author_staff_id).maybeSingle()
      : Promise.resolve({ data: null }),
    phone
      ? admin.from("crm_whatsapp_threads").select("paused_until").eq("phone", phone).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const client = (customer.data || null) as {
    id: string;
    first_name?: string | null;
    middle_name?: string | null;
    last_name?: string | null;
    phone?: string | null;
    email?: string | null;
    company_name?: string | null;
  } | null;
  const dossier = (booking.data || null) as {
    id: string;
    reference?: string | null;
    title?: string | null;
    destination?: string | null;
    start_date?: string | null;
    end_date?: string | null;
  } | null;
  const staffName = ((staff.data as { full_name?: string | null } | null)?.full_name || "").trim() || null;
  const media = mediaPathOf(row.media_path) || (await mediaPathFromDocument(admin, row.payload));
  return buildWhatsappBotPayload({
    row,
    mediaUrl: await signedMediaUrl(media),
    senderName: staffName,
    thread: (thread.data || null) as { paused_until?: string | null } | null,
    client,
    dossier,
  });
}

export async function deliverWhatsappBotMessage(
  id: string,
  deps?: { admin?: Admin | null; fetchImpl?: typeof fetch; env?: EnvMap }
) {
  try {
    if (!whatsappBotWebhookUrl(deps?.env || process.env)) {
      return { envoye: false as const, raison: "WHATSAPP_BOT_WEBHOOK_URL absent" };
    }
    const admin = deps?.admin === undefined ? await loadAdmin() : deps.admin;
    if (!admin) return { envoye: false as const, raison: "base indisponible" };
    const payload = await loadPayload(admin, id);
    if (!payload) return { envoye: false as const, raison: "message ignoré" };
    return await postWhatsappBotWebhook(payload, { fetchImpl: deps?.fetchImpl, env: deps?.env });
  } catch (err) {
    console.info("[whatsapp-bot] notification", err instanceof Error ? err.name : "error");
    return { envoye: false as const, raison: "notification impossible" };
  }
}

function rememberNotified(id: string) {
  if (notified.has(id)) return false;
  notified.add(id);
  if (notified.size > NOTIFIED_CAP) {
    const first = notified.values().next().value;
    if (first) notified.delete(first);
  }
  return true;
}

/** Jamais bloquant, jamais d’exception. Sans URL, rien ne part. */
export function noteWhatsappBotMessage(id: string | null | undefined) {
  const clean = (id || "").trim();
  if (!clean || !whatsappBotWebhookUrl()) return;
  if (!rememberNotified(clean)) return;
  const run = () =>
    deliverWhatsappBotMessage(clean).catch((err) => {
      console.info("[whatsapp-bot] notification", err instanceof Error ? err.name : "error");
    });
  try {
    after(run);
  } catch {
    void run();
  }
}

export function resetWhatsappBotNotifyForTests() {
  notified.clear();
}
