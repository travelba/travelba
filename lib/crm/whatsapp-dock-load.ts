import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { WhatsappThreadMessage } from "@/components/admin/WhatsappThread";
import { createServiceClient } from "@/lib/supabase/admin";
import { stayDestinationLine } from "@/lib/crm/stay-phrase";
import {
  approvedManualTemplates,
  foldThreads,
  messagesOldestFirst,
  pauseStillActive,
  schemaMissesColumn,
  sessionWindowOpenNow,
  threadKey,
  type InboxMessage,
  type InboxThread,
} from "@/lib/crm/whatsapp-inbox";
import { isVercelPreview } from "@/lib/crm/preview-secrets";
import { fillTicketMediaPaths } from "@/lib/crm/whatsapp-ticket-media";

type RawMessage = {
  id: string;
  customer_id: string | null;
  booking_id: string | null;
  direction: string;
  body: string;
  status: string | null;
  error?: string | null;
  template_key: string | null;
  created_at: string;
  phone?: string | null;
  author_staff_id?: string | null;
  media_path?: string | null;
  tools?: string[] | null;
  concierge_mark?: string | null;
  transcript?: string | null;
  payload?: unknown;
};

const RICH =
  "id, customer_id, booking_id, direction, body, status, error, template_key, created_at, phone, author_staff_id, media_path, tools, concierge_mark, transcript, payload";
const RICH_WITHOUT_TRANSCRIPT =
  "id, customer_id, booking_id, direction, body, status, error, template_key, created_at, phone, author_staff_id, media_path, tools, concierge_mark, payload";
const BASE = "id, customer_id, booking_id, direction, body, status, template_key, created_at";

export type DockSnapshot = {
  threads: InboxThread[];
  templates: { key: string; label: string }[];
  previewBlocked: boolean;
};

export function emptyDockSnapshot(): DockSnapshot {
  return { threads: [], templates: approvedManualTemplates(), previewBlocked: isVercelPreview() };
}

/**
 * Les 400 derniers messages, une fois par requête.
 * Le menu (compteur) et le dock lisent la même promesse.
 */
export const loadRecentWhatsappRows = cache(async (): Promise<RawMessage[] | null> => {
  const admin = createServiceClient();
  const full = await admin
    .from("crm_whatsapp_messages")
    .select(RICH)
    .order("created_at", { ascending: false })
    .limit(400);
  if (!full.error) return fillTicketMediaPaths(admin, (full.data || []) as RawMessage[]);
  if (!schemaMissesColumn(full.error, "transcript")) return null;
  const mid = await admin
    .from("crm_whatsapp_messages")
    .select(RICH_WITHOUT_TRANSCRIPT)
    .order("created_at", { ascending: false })
    .limit(400);
  if (mid.error) return null;
  return fillTicketMediaPaths(admin, (mid.data || []) as RawMessage[]);
});

export async function loadDockSnapshot(): Promise<DockSnapshot> {
  try {
    const admin = createServiceClient();
    const folded = await foldRows(admin, null);
    return { threads: folded.threads, templates: approvedManualTemplates(), previewBlocked: isVercelPreview() };
  } catch (err) {
    console.error("[whatsapp-dock]", err instanceof Error ? err.message : "lecture");
    return emptyDockSnapshot();
  }
}

const DOCK_TTL_MS = 45_000;
let dockMemo: { at: number; pending: Promise<DockSnapshot> } | null = null;

/** Fil du quai pendant 45 s. Le layout le lance sans attendre le rendu de la page. */
export function cachedDockSnapshot(): Promise<DockSnapshot> {
  const now = Date.now();
  if (dockMemo && now - dockMemo.at < DOCK_TTL_MS) return dockMemo.pending;
  const pending = loadDockSnapshot();
  dockMemo = { at: now, pending };
  return pending;
}

export async function loadDockThread(fil: string): Promise<{ messages: InboxMessage[]; windowOpen: boolean }> {
  const admin = createServiceClient();
  const folded = await foldRows(admin, fil);
  const lastInbound = [...folded.messages]
    .filter((row) => row.direction === "inbound")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return { messages: folded.messages, windowOpen: sessionWindowOpenNow(lastInbound?.createdAt || null) };
}

async function foldRows(admin: ReturnType<typeof createServiceClient>, fil: string | null) {
  const shared = await loadRecentWhatsappRows();
  const rows = (
    shared ||
    ((await admin.from("crm_whatsapp_messages").select(BASE).order("created_at", { ascending: false }).limit(400)).data || [])
  ) as RawMessage[];
  const customerIds = [...new Set(rows.map((row) => row.customer_id).filter(Boolean))] as string[];
  const bookingIds = [...new Set(rows.map((row) => row.booking_id).filter(Boolean))] as string[];
  const staffIds = [...new Set(rows.map((row) => row.author_staff_id).filter(Boolean))] as string[];
  const [customers, bookings, staff, threads, requests] = await Promise.all([
    customerIds.length
      ? admin.from("crm_customers").select("id, first_name, last_name, phone").in("id", customerIds)
      : Promise.resolve({ data: [] }),
    bookingIds.length
      ? admin.from("crm_bookings").select("id, reference, title, destination").in("id", bookingIds)
      : Promise.resolve({ data: [] }),
    staffIds.length ? admin.from("crm_staff").select("id, full_name").in("id", staffIds) : Promise.resolve({ data: [] }),
    admin.from("crm_whatsapp_threads").select("phone, paused_until, staff_read_at, customer_id"),
    admin.from("crm_whatsapp_requests").select("id, phone, message_id, status").eq("status", "open"),
  ]);
  const names = new Map(
    ((customers.data || []) as { id: string; first_name: string | null; last_name: string | null; phone: string | null }[]).map((row) => [
      row.id,
      { name: [row.first_name, row.last_name].filter(Boolean).join(" "), firstName: row.first_name, phone: row.phone },
    ])
  );
  const stays = new Map(
    ((bookings.data || []) as { id: string; reference: string; title: string | null; destination: string | null }[]).map((row) => [
      row.id,
      `${row.reference}${stayDestinationLine(row) ? ` · ${stayDestinationLine(row)}` : ""}`,
    ])
  );
  const agents = new Map(((staff.data || []) as { id: string; full_name: string | null }[]).map((row) => [row.id, row.full_name || "L’agence"]));
  const openRequests = ((requests.error ? [] : requests.data || []) as { id: string; phone: string | null; message_id: string | null }[]);
  const requestByMessage = new Map(openRequests.filter((row) => row.message_id).map((row) => [row.message_id as string, row.id]));
  const messages: InboxMessage[] = rows.map((row) => {
    const customer = row.customer_id ? names.get(row.customer_id) : null;
    return {
      id: row.id,
      phone: row.phone || customer?.phone || null,
      customerId: row.customer_id,
      customerName: customer?.name || null,
      firstName: customer?.firstName || null,
      bookingId: row.booking_id,
      bookingReference: row.booking_id ? stays.get(row.booking_id) || null : null,
      direction: row.direction === "inbound" ? "inbound" : "outbound",
      body: row.body,
      createdAt: row.created_at,
      status: row.status,
      error: row.error || null,
      templateKey: row.template_key,
      authorName: row.author_staff_id ? agents.get(row.author_staff_id) || "L’agence" : null,
      mediaPath: row.media_path || null,
      transcript: row.transcript || null,
      tools: Array.isArray(row.tools) ? row.tools : [],
      requestId: requestByMessage.get(row.id) || null,
      conciergeMark: row.concierge_mark === "good" || row.concierge_mark === "bad" ? row.concierge_mark : null,
    };
  });
  const threadRows = threads.error
    ? []
    : ((threads.data || []) as { phone: string; paused_until: string | null; staff_read_at?: string | null }[]);
  const paused = threadRows.filter((row) => pauseStillActive(row.paused_until)).map((row) => row.phone);
  const pausedUntil: Record<string, string> = {};
  const readAt: Record<string, string | null> = {};
  for (const row of threadRows) {
    if (row.staff_read_at) readAt[row.phone] = row.staff_read_at;
    if (row.phone && row.paused_until && pauseStillActive(row.paused_until)) pausedUntil[row.phone] = row.paused_until;
  }
  const escalated = openRequests.map((row) => row.phone).filter(Boolean) as string[];
  const folded = foldThreads(messages, { paused, pausedUntil, escalated, readAt });
  if (!fil) return { threads: folded, messages: [] as InboxMessage[] };
  const mine = messagesOldestFirst(messages.filter((row) => threadKey(row) === fil));
  return { threads: folded.filter((row) => row.key === fil), messages: mine };
}

const THREAD_FULL =
  "id, direction, body, status, error, created_at, booking_id, template_key, media_path, concierge_mark, transcript, phone, payload";
const THREAD_MID =
  "id, direction, body, status, error, created_at, booking_id, template_key, media_path, concierge_mark, phone, payload";
const THREAD_BASE = "id, direction, body, status, error, created_at, booking_id";

/** Fil d’un client. Sans la colonne transcript (migration pas encore jouée), le corps et l’audio restent. */
export async function loadCustomerWhatsappMessages(
  supabase: SupabaseClient,
  customerId: string,
  limit?: number,
): Promise<WhatsappThreadMessage[]> {
  const run = (columns: string) => {
    let query = supabase
      .from("crm_whatsapp_messages")
      .select(columns)
      .eq("customer_id", customerId)
      .order("created_at", { ascending: !limit });
    if (limit) query = query.limit(limit);
    return query;
  };
  const rows = async (result: { error: { message?: string } | null; data: unknown }) => {
    const list = await fillTicketMediaPaths(supabase, (result.data || []) as WhatsappThreadMessage[]);
    return limit ? list.reverse() : list;
  };
  const full = await run(THREAD_FULL);
  if (!full.error) return rows(full);
  const mid = schemaMissesColumn(full.error, "transcript") ? await run(THREAD_MID) : full;
  if (!mid.error) return rows(mid);
  const base = await run(THREAD_BASE);
  return rows(base);
}
