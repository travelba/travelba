import { cache } from "react";
import { createServiceClient } from "@/lib/supabase/admin";
import { countInboxCards } from "@/lib/crm/email-thread";
import { EMAIL_INBOX_QUEUE_STATUSES } from "@/lib/crm/types";
import { isoDateInDays } from "@/lib/crm/money";
import { foldThreads, unreadThreadCount, type InboxMessage } from "@/lib/crm/whatsapp-inbox";
import { loadRecentWhatsappRows } from "@/lib/crm/whatsapp-dock-load";
import { countHotelRepliesToTreat } from "@/lib/crm/dashboard-mails";

export type AdminBadges = {
  /** Virements Revolut reçus, pas encore rapprochés. */
  revolut: number;
  /** Paiements Stripe reçus, pas encore rapprochés. */
  stripe: number;
  /** Mails fournisseurs dans la file de relecture. */
  emails: number;
  /** Réservations Little Emperors sans dossier. */
  le: number;
  /** Pièces d’identité qui expirent entre aujourd’hui et 90 jours. Les déjà expirées n’entrent pas. */
  pieces: number;
  /** Fils WhatsApp avec un message client non lu. */
  whatsapp: number;
  /** Courriers hôtel dont la pastille est « Réponse à traiter ». */
  hotels: number;
  /** Sorties Pliant et débits Revolut pas encore pointés sur un dossier. */
  costs: number;
  /** Fils de l’application avec un message client non lu. */
  messages: number;
};

export const EMPTY_ADMIN_BADGES: AdminBadges = {
  revolut: 0,
  stripe: 0,
  emails: 0,
  le: 0,
  pieces: 0,
  whatsapp: 0,
  hotels: 0,
  costs: 0,
  messages: 0,
};

/**
 * Les compteurs du menu et du tableau de bord, comptés une fois par requête
 * (`cache()` de React, comme `getSessionUser`) : le layout et la page partagent le résultat.
 */
export const adminBadges = cache(async (): Promise<AdminBadges> => {
  try {
    const admin = createServiceClient();
    const [revolut, stripe, emails, le, pieces, whatsappRows, hotels, pliantCosts, revolutCosts, messages] = await Promise.all([
      admin
        .from("crm_revolut_transactions")
        .select("id", { count: "exact", head: true })
        .eq("status", "unmatched")
        .eq("direction", "credit"),
      admin
        .from("crm_stripe_transactions")
        .select("id", { count: "exact", head: true })
        .eq("status", "unmatched")
        .eq("direction", "credit"),
      emailInboxCount(admin),
      admin.from("crm_le_bookings").select("id", { count: "exact", head: true }).eq("status", "unmatched"),
      admin
        .from("crm_travel_documents")
        .select("id", { count: "exact", head: true })
        .not("expires_on", "is", null)
        .gte("expires_on", isoDateInDays(0))
        .lte("expires_on", isoDateInDays(90)),
      loadRecentWhatsappRows(),
      countHotelRepliesToTreat(admin),
      admin
        .from("crm_pliant_transactions")
        .select("id", { count: "exact", head: true })
        .eq("match_status", "unmatched")
        .in("status", ["BOOKED", "CONFIRMED"])
        .in("type", ["PURCHASE", "CASH_WITHDRAWAL", "REFUND", "CHARGEBACK"]),
      admin
        .from("crm_revolut_transactions")
        .select("id", { count: "exact", head: true })
        .eq("status", "unmatched")
        .eq("direction", "debit"),
      admin.from("crm_app_threads").select("id", { count: "exact", head: true }).gt("agency_unread", 0),
    ]);
    const whatsapp = whatsappRows || (await fallbackWhatsappRows(admin));
    return {
      revolut: revolut.error ? 0 : revolut.count ?? 0,
      stripe: stripe.error ? 0 : stripe.count ?? 0,
      emails,
      le: le.error ? 0 : le.count ?? 0,
      pieces: pieces.error ? 0 : pieces.count ?? 0,
      whatsapp: unreadWhatsapp(whatsapp),
      hotels,
      costs: (pliantCosts.error ? 0 : pliantCosts.count ?? 0) + (revolutCosts.error ? 0 : revolutCosts.count ?? 0),
      messages: messages.error ? 0 : messages.count ?? 0,
    };
  } catch (err) {
    console.error("[admin/badges]", err instanceof Error ? err.message : err);
    return EMPTY_ADMIN_BADGES;
  }
});

const BADGE_TTL_MS = 45_000;
let badgeMemo: { at: number; pending: Promise<AdminBadges> } | null = null;

/** Même compteurs pendant 45 s, pour que le menu n’attende pas la base à chaque page. */
export function cachedAdminBadges(): Promise<AdminBadges> {
  const now = Date.now();
  if (badgeMemo && now - badgeMemo.at < BADGE_TTL_MS) return badgeMemo.pending;
  const pending = adminBadges();
  badgeMemo = { at: now, pending };
  return pending;
}

/** Champs du compteur. Pas le JSON `extract` : il pesait le cache pour un simple badge. */
export const EMAIL_INBOX_COUNT_SELECT =
  "id, gmail_thread_id, confirmation_refs, grouped_into, received_at, subject, passenger_keys, has_flight";

/** Avant la colonne des passagers : le sujet et les références suffisent, toujours sans le JSON. */
export const EMAIL_INBOX_COUNT_SELECT_BASE =
  "id, gmail_thread_id, confirmation_refs, grouped_into, received_at, subject";

function inboxColumnMissing(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const message = error.message || "";
  return error.code === "42703" || error.code === "PGRST204" || /passenger_keys|has_flight/.test(message);
}

/** Une carte par fil. Le JSON du mail n’est pas chargé. */
async function emailInboxCount(admin: ReturnType<typeof createServiceClient>) {
  const grouped = await admin
    .from("crm_email_ingest")
    .select(EMAIL_INBOX_COUNT_SELECT)
    .in("status", [...EMAIL_INBOX_QUEUE_STATUSES]);
  if (!grouped.error) return countInboxCards(grouped.data || []);
  if (inboxColumnMissing(grouped.error)) {
    const slim = await admin
      .from("crm_email_ingest")
      .select(EMAIL_INBOX_COUNT_SELECT_BASE)
      .in("status", [...EMAIL_INBOX_QUEUE_STATUSES]);
    if (!slim.error) return countInboxCards(slim.data || []);
  }
  const head = await admin
    .from("crm_email_ingest")
    .select("id", { count: "exact", head: true })
    .in("status", [...EMAIL_INBOX_QUEUE_STATUSES]);
  return head.error ? 0 : head.count ?? 0;
}

async function fallbackWhatsappRows(admin: ReturnType<typeof createServiceClient>) {
  const whatsapp = await admin
    .from("crm_whatsapp_messages")
    .select("id, phone, customer_id, direction, body, created_at, status")
    .order("created_at", { ascending: false })
    .limit(400);
  return whatsapp.error ? [] : whatsapp.data || [];
}

function unreadWhatsapp(
  rows: {
    id: string;
    phone?: string | null;
    customer_id: string | null;
    direction: string;
    body: string;
    created_at: string;
    status: string | null;
  }[]
) {
  const messages: InboxMessage[] = rows.map((row) => ({
    id: row.id,
    phone: row.phone ?? null,
    customerId: row.customer_id,
    customerName: null,
    bookingId: null,
    bookingReference: null,
    direction: row.direction === "inbound" ? "inbound" : "outbound",
    body: row.body,
    createdAt: row.created_at,
    status: row.status,
    templateKey: null,
    authorName: null,
    mediaPath: null,
    tools: [],
    requestId: null,
  }));
  return unreadThreadCount(foldThreads(messages, {}));
}
