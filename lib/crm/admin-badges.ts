import { cache } from "react";
import { createServiceClient } from "@/lib/supabase/admin";
import { countInboxCards } from "@/lib/crm/email-thread";
import { EMAIL_INBOX_QUEUE_STATUSES } from "@/lib/crm/types";
import { isoDateInDays } from "@/lib/crm/money";
import { foldThreads, unreadThreadCount, type InboxMessage } from "@/lib/crm/whatsapp-inbox";
import { loadRecentWhatsappRows } from "@/lib/crm/whatsapp-dock-load";
import { countHotelRepliesToTreat } from "@/lib/crm/dashboard-mails";
import { readAllPages } from "@/lib/crm/postgrest-page";
import { loadIdentityDeadlines } from "@/lib/crm/identity-deadlines";
import { isFixedCostParty } from "@/lib/crm/trip-costs";

export type AdminBadges = {
  /** Virements Revolut reçus, pas encore rapprochés. */
  revolut: number;
  /** Paiements Stripe reçus, pas encore rapprochés. */
  stripe: number;
  /** Mails fournisseurs dans la file de relecture. */
  emails: number;
  /** Réservations Little Emperors sans dossier. */
  le: number;
  /** Pièces à échéance : déjà expirées et celles des 90 jours, sans doublon. Même nombre que la liste. */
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
/** Lectures du chemin rapide : un appel pour les comptes, un pour les mails, un pour WhatsApp, un pour l’hôtel. */
export const ADMIN_BADGE_ROUND_TRIPS = 4;

type BadgeClient = {
  rpc: (fn: string, args: { today: string }) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
  from: (table: string) => {
    select: (
      columns: string,
      options?: { count?: "exact"; head?: boolean }
    ) => {
      eq: (column: string, value: string) => BadgeQuery;
      gt: (column: string, value: number) => BadgeQuery;
      not: (column: string, operator: string, value: null) => BadgeQuery;
    };
  };
};

type BadgeQuery = {
  eq: (column: string, value: string) => BadgeQuery;
  gte: (column: string, value: string) => BadgeQuery;
  lte: (column: string, value: string) => BadgeQuery;
  in: (column: string, values: string[]) => BadgeQuery;
  then: Promise<{ count: number | null; error: { message?: string } | null }>["then"];
};

function counterMissing(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const message = (error.message || "").toLowerCase();
  return error.code === "PGRST202" || error.code === "42883" || message.includes("crm_admin_counters");
}

function counterNumber(data: unknown, key: string) {
  if (!data || typeof data !== "object") return null;
  const value = (data as Record<string, unknown>)[key];
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Comptes chiffrés. Une lecture si la fonction est en base, sinon les comptes d’aujourd’hui. */
async function loadSharedBadgeParts(admin: BadgeClient) {
  const today = isoDateInDays(0);
  const [packed, emails, whatsappRows, hotels, deadlines] = await Promise.all([
    admin.rpc("crm_admin_counters", { today }),
    emailInboxCount(admin as unknown as ReturnType<typeof createServiceClient>),
    loadRecentWhatsappRows(),
    countHotelRepliesToTreat(admin as unknown as ReturnType<typeof createServiceClient>),
    loadIdentityDeadlines(admin as unknown as Parameters<typeof loadIdentityDeadlines>[0], today, isoDateInDays(90)),
  ]);
  const whatsapp = whatsappRows || (await fallbackWhatsappRows(admin as unknown as ReturnType<typeof createServiceClient>));
  const numbers = packed.error || counterNumber(packed.data, "revolut") == null ? null : packed.data;
  if (!numbers && packed.error && !counterMissing(packed.error)) {
    console.error("[admin/badges]", packed.error.code || packed.error.message || "");
  }
  const legacy = numbers ? null : await legacyBadgeCounts(admin);
  return {
    revolut: numbers ? counterNumber(numbers, "revolut") || 0 : legacy?.revolut || 0,
    stripe: numbers ? counterNumber(numbers, "stripe") || 0 : legacy?.stripe || 0,
    emails,
    le: numbers ? counterNumber(numbers, "le") || 0 : legacy?.le || 0,
    pieces: deadlines.error ? (numbers ? counterNumber(numbers, "pieces") || 0 : legacy?.pieces || 0) : deadlines.rows.length,
    whatsapp: unreadWhatsapp(whatsapp),
    hotels,
    costs: numbers
      ? (counterNumber(numbers, "pliant_costs") || 0) + (counterNumber(numbers, "revolut_debits") || 0)
      : legacy?.costs || 0,
    messages: numbers ? counterNumber(numbers, "messages") || 0 : legacy?.messages || 0,
  };
}

async function legacyBadgeCounts(admin: BadgeClient) {
  const [revolut, stripe, le, pieces, pliantCosts, revolutCosts, messages] = await Promise.all([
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
    admin.from("crm_le_bookings").select("id", { count: "exact", head: true }).eq("status", "unmatched"),
    admin
      .from("crm_travel_documents")
      .select("id", { count: "exact", head: true })
      .not("expires_on", "is", null)
      .gte("expires_on", isoDateInDays(0))
      .lte("expires_on", isoDateInDays(90)),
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
  const count = (row: { count?: number | null; error?: { message?: string } | null }) => (row.error ? 0 : row.count ?? 0);
  return {
    revolut: count(revolut as { count: number | null; error: { message?: string } | null }),
    stripe: count(stripe as { count: number | null; error: { message?: string } | null }),
    le: count(le as { count: number | null; error: { message?: string } | null }),
    pieces: count(pieces as { count: number | null; error: { message?: string } | null }),
    costs:
      count(pliantCosts as { count: number | null; error: { message?: string } | null }) +
      count(revolutCosts as { count: number | null; error: { message?: string } | null }),
    messages: count(messages as { count: number | null; error: { message?: string } | null }),
  };
}

/** Même filtre que la file À pointer : un coût fixe ou un virement interne ne compte pas. */
async function countAlignedCosts(admin: ReturnType<typeof createServiceClient>) {
  const [pliant, revolut] = await Promise.all([
    admin
      .from("crm_pliant_transactions")
      .select("merchant")
      .eq("match_status", "unmatched")
      .in("status", ["BOOKED", "CONFIRMED"])
      .in("type", ["PURCHASE", "CASH_WITHDRAWAL", "REFUND", "CHARGEBACK"])
      .limit(2000),
    admin
      .from("crm_revolut_transactions")
      .select("counterparty_name, reference")
      .eq("direction", "debit")
      .eq("status", "unmatched")
      .limit(2000),
  ]);
  if (pliant.error || revolut.error) return null;
  const pliantRows = (pliant.data || []) as { merchant: string | null }[];
  const revolutRows = (revolut.data || []) as { counterparty_name: string | null; reference: string | null }[];
  if (pliantRows.length >= 2000 || revolutRows.length >= 2000) return null;
  const pliantCount = pliantRows.filter((row) => !isFixedCostParty(row.merchant)).length;
  const revolutCount = revolutRows.filter((row) => !isFixedCostParty(row.counterparty_name) && !isFixedCostParty(row.reference)).length;
  return pliantCount + revolutCount;
}

export const adminBadges = cache(async (): Promise<AdminBadges> => {
  try {
    const admin = createServiceClient();
    const badges = await loadSharedBadgeParts(admin as unknown as BadgeClient);
    const costs = await countAlignedCosts(admin).catch(() => null);
    if (costs != null) badges.costs = costs;
    return badges;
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

async function readInboxRows(admin: ReturnType<typeof createServiceClient>, columns: string) {
  return readAllPages<{
    id: string;
    gmail_thread_id?: string | null;
    subject?: string | null;
    received_at?: string | null;
    grouped_into?: string | null;
    confirmation_refs?: string[] | null;
    passenger_keys?: string[] | null;
    has_flight?: boolean | null;
  }>((from, to) => {
    const query = admin
      .from("crm_email_ingest")
      .select(columns)
      .in("status", [...EMAIL_INBOX_QUEUE_STATUSES])
      .order("id")
      .range(from, to);
    return query as unknown as PromiseLike<{
      data: {
        id: string;
        gmail_thread_id?: string | null;
        subject?: string | null;
        received_at?: string | null;
        grouped_into?: string | null;
        confirmation_refs?: string[] | null;
        passenger_keys?: string[] | null;
        has_flight?: boolean | null;
      }[] | null;
      error: { message?: string } | null;
    }>;
  });
}

/** Une carte par fil. Le JSON du mail n’est pas chargé. Au-delà de 1 000 lignes, on continue. */
async function emailInboxCount(admin: ReturnType<typeof createServiceClient>) {
  const grouped = await readInboxRows(admin, EMAIL_INBOX_COUNT_SELECT);
  if (!grouped.error) return countInboxCards(grouped.rows);
  if (inboxColumnMissing({ message: grouped.error })) {
    const slim = await readInboxRows(admin, EMAIL_INBOX_COUNT_SELECT_BASE);
    if (!slim.error) return countInboxCards(slim.rows);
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
