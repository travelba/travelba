import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  currentHistoryId,
  GmailHistoryTooOldError,
  listMailboxArrivals,
  listMessageIdsByQuery,
  messageArrivedAt,
} from "@/lib/crm/gmail";
import {
  BENJAMIN_LABEL,
  BENJAMIN_MAILBOX,
  BENJAMIN_SYNC_PROVIDER,
  CANCELLATION_REPLY_LABEL,
  WAVE1_SYNC_PROVIDER,
  mailUsesWave1,
  mailboxMessageId,
} from "@/lib/crm/email-wave1";

type Admin = SupabaseClient;

/** Horodatage de coupure, écrit une seule fois. Les mails déjà en base restent avant. */
export async function ensureWave1Cutoff(admin: Admin, now = new Date()): Promise<string> {
  const read = async () => {
    const { data } = await admin.from("crm_email_sync").select("history_id").eq("provider", WAVE1_SYNC_PROVIDER).maybeSingle();
    return typeof data?.history_id === "string" ? data.history_id : "";
  };
  const existing = await read();
  if (existing && Number.isFinite(Date.parse(existing))) return existing;
  const stamp = now.toISOString();
  await admin.from("crm_email_sync").upsert(
    { provider: WAVE1_SYNC_PROVIDER, history_id: stamp },
    { onConflict: "provider", ignoreDuplicates: true }
  );
  const stored = await read();
  return stored && Number.isFinite(Date.parse(stored)) ? stored : stamp;
}

async function rememberCursor(admin: Admin, provider: string, historyId: string) {
  if (!historyId) return;
  await admin.from("crm_email_sync").upsert({ provider, history_id: historyId }, { onConflict: "provider" });
}

/**
 * Prochains messages de benjamin@ seulement.
 * Le premier passage aligne le curseur sur l’historique courant et n’importe rien.
 */
export async function captureBenjaminArrivals(admin: Admin, limit = 30) {
  const { data } = await admin.from("crm_email_sync").select("history_id").eq("provider", BENJAMIN_SYNC_PROVIDER).maybeSingle();
  const cursor = typeof data?.history_id === "string" ? data.history_id : "";
  if (!cursor) {
    await rememberCursor(admin, BENJAMIN_SYNC_PROVIDER, await currentHistoryId(BENJAMIN_MAILBOX));
    return { captured: 0, initialized: true, pending: false };
  }
  let listed: { messageIds: string[]; historyId: string };
  try {
    listed = await listMailboxArrivals(cursor, BENJAMIN_MAILBOX);
  } catch (err) {
    if (err instanceof GmailHistoryTooOldError) {
      await rememberCursor(admin, BENJAMIN_SYNC_PROVIDER, await currentHistoryId(BENJAMIN_MAILBOX));
      return { captured: 0, initialized: false, pending: false };
    }
    throw err;
  }
  const keys = listed.messageIds.map((id) => mailboxMessageId(BENJAMIN_MAILBOX, id)).filter(Boolean);
  const known = new Set<string>();
  if (keys.length) {
    const { data: rows } = await admin.from("crm_email_ingest").select("gmail_message_id").in("gmail_message_id", keys);
    for (const row of rows || []) known.add(String(row.gmail_message_id || ""));
  }
  let captured = 0;
  let pending = false;
  for (const id of listed.messageIds) {
    const key = mailboxMessageId(BENJAMIN_MAILBOX, id);
    if (!key || known.has(key)) continue;
    if (captured >= limit) {
      pending = true;
      break;
    }
    const { error } = await admin.from("crm_email_ingest").upsert(
      { gmail_message_id: key, label: BENJAMIN_LABEL, status: "received" },
      { onConflict: "gmail_message_id", ignoreDuplicates: true }
    );
    if (error) break;
    captured += 1;
    known.add(key);
  }
  if (!pending) await rememberCursor(admin, BENJAMIN_SYNC_PROVIDER, listed.historyId || cursor);
  return { captured, initialized: false, pending };
}

/**
 * Réponses d’annulation sans label suivi, arrivées après la coupure, sur contact@.
 * La recherche part de l’horodatage : rien avant.
 */
export async function captureUnlabeledCancellations(admin: Admin, cutoff: string, limit = 25) {
  const after = Math.floor(Date.parse(cutoff) / 1000);
  if (!Number.isFinite(after)) return { captured: 0, scanned: 0 };
  const query = `after:${after} (subject:annulation OR subject:annulé OR subject:annulee OR subject:cancelled OR subject:cancellation)`;
  const ids = await listMessageIdsByQuery(query, limit);
  const known = new Set<string>();
  if (ids.length) {
    const { data: rows } = await admin.from("crm_email_ingest").select("gmail_message_id").in("gmail_message_id", ids);
    for (const row of rows || []) known.add(String(row.gmail_message_id || ""));
  }
  let captured = 0;
  for (const id of ids) {
    if (known.has(id)) continue;
    const arrived = await messageArrivedAt(id);
    if (!mailUsesWave1(arrived, cutoff)) continue;
    const { error } = await admin.from("crm_email_ingest").upsert(
      {
        gmail_message_id: id,
        label: CANCELLATION_REPLY_LABEL,
        status: "received",
        received_at: arrived,
      },
      { onConflict: "gmail_message_id", ignoreDuplicates: true }
    );
    if (error) break;
    captured += 1;
  }
  return { captured, scanned: ids.length };
}
