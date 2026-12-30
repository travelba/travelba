import "server-only";

import {
  GMAIL_THREAD_404_SKIP_MS,
  gmailStampDue,
  missingThreadKey,
  pruneTimedMap,
} from "@/lib/crm/gmail-cadence";
import { createServiceClient } from "@/lib/supabase/admin";

const PROVIDER = "gmail-quota";
const SEARCH_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

type QuotaExtra = {
  missingThreads?: Record<string, string>;
  hotelSearchAt?: Record<string, string>;
  lastSafetyNetAt?: string;
  lastNightRunAt?: string;
  lastCancellationAt?: string;
};

let memory: QuotaExtra | null = null;

function asMap(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {} as Record<string, string>;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === "string" && item) out[key] = item;
  }
  return out;
}

function parseExtra(extra: unknown): QuotaExtra {
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return {};
  const row = extra as QuotaExtra;
  return {
    missingThreads: asMap(row.missingThreads),
    hotelSearchAt: asMap(row.hotelSearchAt),
    lastSafetyNetAt: typeof row.lastSafetyNetAt === "string" ? row.lastSafetyNetAt : undefined,
    lastNightRunAt: typeof row.lastNightRunAt === "string" ? row.lastNightRunAt : undefined,
    lastCancellationAt: typeof row.lastCancellationAt === "string" ? row.lastCancellationAt : undefined,
  };
}

function stampMs(iso: string | undefined) {
  const at = Date.parse(iso || "");
  return Number.isFinite(at) ? at : null;
}

async function readExtra(): Promise<QuotaExtra> {
  if (memory) return memory;
  try {
    const admin = createServiceClient();
    const { data, error } = await admin.from("crm_integrations").select("extra").eq("provider", PROVIDER).maybeSingle();
    if (error) return {};
    memory = parseExtra(data?.extra);
    return memory;
  } catch {
    return memory || {};
  }
}

async function writeExtra(patch: QuotaExtra, nowMs = Date.now()) {
  const current = await readExtra();
  const next: QuotaExtra = {
    missingThreads: pruneTimedMap({ ...(current.missingThreads || {}), ...(patch.missingThreads || {}) }, nowMs, GMAIL_THREAD_404_SKIP_MS),
    hotelSearchAt: pruneTimedMap({ ...(current.hotelSearchAt || {}), ...(patch.hotelSearchAt || {}) }, nowMs, SEARCH_KEEP_MS),
    lastSafetyNetAt: patch.lastSafetyNetAt || current.lastSafetyNetAt,
    lastNightRunAt: patch.lastNightRunAt || current.lastNightRunAt,
    lastCancellationAt: patch.lastCancellationAt || current.lastCancellationAt,
  };
  memory = next;
  const iso = new Date(nowMs).toISOString();
  try {
    const admin = createServiceClient();
    const { data, error } = await admin.from("crm_integrations").select("id, extra").eq("provider", PROVIDER).maybeSingle();
    if (error) return next;
    if (data?.id) await admin.from("crm_integrations").update({ extra: next, updated_at: iso }).eq("id", data.id);
    else await admin.from("crm_integrations").insert({ provider: PROVIDER, extra: next });
  } catch (err) {
    console.error("[gmail] quota", err instanceof Error ? err.message : "échec");
  }
  return next;
}

export async function gmailLastNightRunMs() {
  return stampMs((await readExtra()).lastNightRunAt);
}

export async function rememberGmailNightRun(nowMs = Date.now()) {
  await writeExtra({ lastNightRunAt: new Date(nowMs).toISOString() }, nowMs);
}

export async function gmailSafetyNetDue(nowMs = Date.now(), gapMs: number) {
  const last = stampMs((await readExtra()).lastSafetyNetAt);
  return gmailStampDue(last, nowMs, gapMs);
}

export async function rememberGmailSafetyNet(nowMs = Date.now()) {
  await writeExtra({ lastSafetyNetAt: new Date(nowMs).toISOString() }, nowMs);
}

export async function gmailCancellationScanDue(nowMs = Date.now(), gapMs: number) {
  const last = stampMs((await readExtra()).lastCancellationAt);
  return gmailStampDue(last, nowMs, gapMs);
}

export async function rememberGmailCancellationScan(nowMs = Date.now()) {
  await writeExtra({ lastCancellationAt: new Date(nowMs).toISOString() }, nowMs);
}

export async function gmailThreadMissing(threadId: string, mailbox: string | undefined, nowMs = Date.now()) {
  const key = missingThreadKey(threadId, mailbox);
  const at = stampMs((await readExtra()).missingThreads?.[key]);
  return at != null && nowMs - at < GMAIL_THREAD_404_SKIP_MS;
}

export async function rememberMissingGmailThread(threadId: string, mailbox: string | undefined, nowMs = Date.now()) {
  const key = missingThreadKey(threadId, mailbox);
  await writeExtra({ missingThreads: { [key]: new Date(nowMs).toISOString() } }, nowMs);
}

export async function hotelSearchLastMs(stampKey: string) {
  return stampMs((await readExtra()).hotelSearchAt?.[stampKey]);
}

export async function rememberHotelSearch(stampKey: string, nowMs = Date.now()) {
  await writeExtra({ hotelSearchAt: { [stampKey]: new Date(nowMs).toISOString() } }, nowMs);
}
