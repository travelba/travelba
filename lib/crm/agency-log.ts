/**
 * Écriture du journal et des alertes. Service role uniquement.
 * Les alertes sont informatives : elles n’arrêtent jamais le geste.
 * Si la table n’est pas encore là, l’action métier continue.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/admin";
import { scrubPliantLog } from "@/lib/crm/pliant-tx";
import {
  DEFAULT_FAILED_LOGIN_ALERTS,
  DEFAULT_PAYMENT_ALERT_CENTS,
  FAILED_LOGIN_WINDOW_MS,
  failedLoginAlert,
  paymentAlert,
  refundAlert,
  type AlertKind,
} from "@/lib/crm/agency-access";
import {
  journalCanonical,
  maskJournalTree,
  type JournalAction,
  type JournalEntity,
} from "@/lib/crm/agency-journal";
import { redactPaymentUrlsInText } from "@/lib/crm/payment-url";

export type AgencyJournalInput = {
  staffId: string | null;
  action: JournalAction;
  entityType: JournalEntity;
  entityId?: string | null;
  summary: string;
  diff?: unknown;
  ip?: string | null;
  userAgent?: string | null;
  path?: string | null;
  sensitive?: AlertKind | null;
  amountCents?: number | null;
};

type Settings = {
  paymentAlertCents: number;
  failedLoginAlerts: number;
};

async function readSettings(admin: ReturnType<typeof createServiceClient>): Promise<Settings> {
  const fallback = {
    paymentAlertCents: DEFAULT_PAYMENT_ALERT_CENTS,
    failedLoginAlerts: DEFAULT_FAILED_LOGIN_ALERTS,
  };
  const { data, error } = await admin
    .from("crm_agency_access_settings")
    .select("payment_alert_cents, failed_login_alert_count")
    .eq("id", 1)
    .maybeSingle();
  if (error || !data) return fallback;
  const row = data as { payment_alert_cents?: number; failed_login_alert_count?: number };
  return {
    paymentAlertCents: row.payment_alert_cents || fallback.paymentAlertCents,
    failedLoginAlerts: row.failed_login_alert_count || fallback.failedLoginAlerts,
  };
}

export async function recordAgencyJournal(entry: AgencyJournalInput) {
  try {
    const admin = createServiceClient({ allowPreview: true });
    const diff = entry.diff == null ? null : maskJournalTree(entry.diff);
    const summary = redactPaymentUrlsInText(entry.summary).slice(0, 500);
    const canonical = journalCanonical({
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      summary,
      diff,
    });
    const { error } = await admin.from("crm_agency_journal").insert({
      staff_id: entry.staffId,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      summary,
      diff,
      ip: entry.ip ?? null,
      user_agent: entry.userAgent ? entry.userAgent.slice(0, 300) : null,
      path: entry.path ?? null,
      canonical,
      row_hash: "pending",
    });
    if (error) return;

    const settings = await readSettings(admin);
    let alert: { kind: AlertKind; summary: string } | null = null;
    if (entry.sensitive === "passport_reveal") {
      alert = { kind: "passport_reveal", summary: "Passeport ouvert." };
    } else if (entry.sensitive === "export") {
      alert = { kind: "export", summary: "Export du journal." };
    } else if (entry.sensitive === "card_reveal") {
      alert = { kind: "card_reveal", summary: "Carte ouverte (numéro complet)." };
    } else if (entry.sensitive === "role_change") {
      alert = { kind: "role_change", summary: entry.summary || "Rôle modifié." };
    } else if (entry.sensitive === "refund") {
      alert = refundAlert(entry.amountCents);
    } else if (entry.sensitive === "payment") {
      alert = paymentAlert(entry.amountCents, settings.paymentAlertCents);
    } else if (entry.sensitive === "failed_login" && entry.staffId) {
      const since = new Date(Date.now() - FAILED_LOGIN_WINDOW_MS).toISOString();
      const { count } = await admin
        .from("crm_agency_journal")
        .select("id", { count: "exact", head: true })
        .eq("staff_id", entry.staffId)
        .eq("action", "login_failed")
        .gte("occurred_at", since);
      alert = failedLoginAlert(count ?? 0, settings.failedLoginAlerts);
    }
    if (!alert) return;
    await admin.from("crm_agency_alerts").insert({
      kind: alert.kind,
      summary: alert.summary,
      staff_id: entry.staffId,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
    });
  } catch {
    /* Table absente ou secret de preview : l’action métier n’est pas bloquée. */
  }
}

const PLIANT_ALERT_WINDOW_MS = 6 * 60 * 60 * 1000;

/** Vrai si cette phrase a déjà été écrite dans la fenêtre. Sert au dédoublonnage, pas à la lecture limitée. */
export function pliantAlertSeen(
  rows: { summary?: string | null; created_at?: string | null }[],
  text: string,
  now = Date.now(),
  windowMs = PLIANT_ALERT_WINDOW_MS
) {
  return rows.some((row) => {
    const at = Date.parse(row.created_at || "");
    return row.summary === text && Number.isFinite(at) && now - at < windowMs && now - at >= 0;
  });
}

/** Alerte interne. Le client n’est pas prévenu. Une même phrase n’est pas répétée pendant six heures. */
export async function recordPliantAlert(summary: string, entityId?: string | null, admin?: SupabaseClient) {
  const text = scrubPliantLog(summary, 240);
  if (!text) return;
  try {
    const db = admin ?? createServiceClient({ allowPreview: true });
    const since = new Date(Date.now() - PLIANT_ALERT_WINDOW_MS).toISOString();
    const existing = await db
      .from("crm_agency_alerts")
      .select("summary, created_at")
      .eq("kind", "pliant")
      .eq("summary", text)
      .gte("created_at", since)
      .limit(1);
    if (existing.error) {
      console.error("[pliant] alerte", "non écrite");
      return;
    }
    if (pliantAlertSeen((existing.data || []) as { summary?: string; created_at?: string }[], text)) return;
    const inserted = await db.from("crm_agency_alerts").insert({
      kind: "pliant",
      summary: text,
      staff_id: null,
      entity_type: "card",
      entity_id: entityId ?? null,
      created_at: new Date().toISOString(),
    });
    if (inserted.error) console.error("[pliant] alerte", "non écrite");
  } catch {
    console.error("[pliant] alerte", "non écrite");
  }
}

const PAY_ALERT_WINDOW_MS = 30 * 60 * 1000;

/** Alerte journal : un règlement client qui ne s’encaisse pas seul, ou un prélèvement qui n’a pas démarré. */
export async function recordClientPayAlert(input: { customerId: string; summary: string }) {
  const text = input.summary.replace(/\s+/g, " ").trim().slice(0, 240);
  if (!text || !input.customerId) return false;
  if (/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/i.test(text)) return false;
  try {
    const db = createServiceClient({ allowPreview: true });
    const since = new Date(Date.now() - PAY_ALERT_WINDOW_MS).toISOString();
    const existing = await db
      .from("crm_agency_alerts")
      .select("summary, created_at")
      .eq("kind", "payment")
      .eq("entity_id", input.customerId)
      .gte("created_at", since)
      .limit(10);
    if (!existing.error) {
      const duplicate = ((existing.data || []) as { summary?: string }[]).some((row) => row.summary === text);
      if (duplicate) return true;
    }
    const inserted = await db.from("crm_agency_alerts").insert({
      kind: "payment",
      summary: text,
      staff_id: null,
      entity_type: "client",
      entity_id: input.customerId,
    });
    return !inserted.error;
  } catch {
    return false;
  }
}

export async function loadAgencySettings(): Promise<Settings> {
  const fallback = {
    paymentAlertCents: DEFAULT_PAYMENT_ALERT_CENTS,
    failedLoginAlerts: DEFAULT_FAILED_LOGIN_ALERTS,
  };
  try {
    const admin = createServiceClient({ allowPreview: true });
    return await readSettings(admin);
  } catch {
    return fallback;
  }
}
