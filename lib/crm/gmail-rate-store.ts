import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import {
  emptyGmailBoxRate,
  gmailCooldownSeconds,
  gmailStrikesAfterClean,
  gmailUntilAfterSuccess,
  nextGmailStrike,
  type GmailBoxRate,
} from "@/lib/crm/gmail-rate";
import { createServiceClient } from "@/lib/supabase/admin";

const PROVIDER = "gmail-rate";
const CACHE_MS = 5_000;
const DEFAULT_BOX = "contact@travelba.fr";

const priority = new AsyncLocalStorage<boolean>();

type RateExtra = {
  boxes?: Record<string, { until?: string; strikes?: number; last429At?: string }>;
  until?: string;
  strikes?: number;
};

let cache: { at: number; boxes: Record<string, GmailBoxRate> } | null = null;

function boxKey(mailbox?: string | null) {
  const box = (mailbox || DEFAULT_BOX).trim().toLowerCase();
  return box || DEFAULT_BOX;
}

function parseBox(raw: unknown): GmailBoxRate {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyGmailBoxRate();
  const row = raw as { until?: unknown; strikes?: unknown; last429At?: unknown };
  const until = Date.parse(String(row.until || ""));
  const last429At = Date.parse(String(row.last429At || ""));
  const strikes = Number(row.strikes);
  return {
    until: Number.isFinite(until) ? until : 0,
    strikes: Number.isFinite(strikes) && strikes > 0 ? Math.floor(strikes) : 0,
    last429At: Number.isFinite(last429At) ? last429At : 0,
  };
}

function boxesOf(extra: unknown): Record<string, GmailBoxRate> {
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return {};
  const row = extra as RateExtra;
  const out: Record<string, GmailBoxRate> = {};
  if (row.boxes && typeof row.boxes === "object") {
    for (const [key, value] of Object.entries(row.boxes)) out[boxKey(key)] = parseBox(value);
  }
  if (!out[DEFAULT_BOX] && (row.until || row.strikes)) {
    out[DEFAULT_BOX] = parseBox({ until: row.until, strikes: row.strikes, last429At: row.until });
  }
  return out;
}

function serialize(boxes: Record<string, GmailBoxRate>) {
  const out: Record<string, { until: string; strikes: number; last429At: string }> = {};
  for (const [key, value] of Object.entries(boxes)) {
    out[key] = {
      until: value.until ? new Date(value.until).toISOString() : "",
      strikes: value.strikes,
      last429At: value.last429At ? new Date(value.last429At).toISOString() : "",
    };
  }
  return { boxes: out };
}

async function loadBoxes(now: number) {
  if (cache && now - cache.at < CACHE_MS) return cache.boxes;
  try {
    const admin = createServiceClient();
    const { data, error } = await admin.from("crm_integrations").select("extra").eq("provider", PROVIDER).maybeSingle();
    if (error) return cache?.boxes || {};
    const boxes = boxesOf(data?.extra);
    cache = { at: now, boxes };
    return boxes;
  } catch {
    return cache?.boxes || {};
  }
}

async function saveBoxes(boxes: Record<string, GmailBoxRate>, now: number) {
  cache = { at: now, boxes };
  const extra = serialize(boxes);
  const iso = new Date(now).toISOString();
  try {
    const admin = createServiceClient();
    const { data, error } = await admin.from("crm_integrations").select("id").eq("provider", PROVIDER).maybeSingle();
    if (error) return;
    if (data?.id) await admin.from("crm_integrations").update({ extra, updated_at: iso }).eq("id", data.id);
    else await admin.from("crm_integrations").insert({ provider: PROVIDER, extra });
  } catch (err) {
    console.error("[gmail] délai", err instanceof Error ? err.message : "échec");
  }
}

/** Les gestes staff, le watch et le code ETA-IL passent malgré le délai automatique. */
export function withGmailPriority<T>(run: () => Promise<T>) {
  return priority.run(true, run);
}

export function gmailPriorityActive() {
  return priority.getStore() === true;
}

function coolingInput(nowOrOpts?: number | { mailbox?: string; now?: number }, maybeNow?: number) {
  if (typeof nowOrOpts === "number") return { mailbox: undefined as string | undefined, now: nowOrOpts };
  return { mailbox: nowOrOpts?.mailbox, now: maybeNow ?? nowOrOpts?.now ?? Date.now() };
}

/** Vrai pendant le délai de cette boîte. La mémoire évite une lecture à chaque appel Gmail. */
export async function gmailCoolingDown(nowOrOpts?: number | { mailbox?: string; now?: number }, maybeNow?: number) {
  const { mailbox, now } = coolingInput(nowOrOpts, maybeNow);
  const boxes = await loadBoxes(now);
  const state = boxes[boxKey(mailbox)] || emptyGmailBoxRate();
  return state.until > now;
}

/** Mémorise le délai de cette boîte. Une rafale de 429 ne compte qu’une fois. */
export async function rememberGmailCooldown(retryAfter: number | null, mailbox?: string | null, now = Date.now()) {
  const key = boxKey(mailbox);
  const boxes = { ...(await loadBoxes(now)) };
  const current = boxes[key] || emptyGmailBoxRate();
  const strikes = nextGmailStrike(current, now);
  const until = Math.max(current.until, now + gmailCooldownSeconds(retryAfter, strikes) * 1000);
  boxes[key] = { until, strikes, last429At: now };
  await saveBoxes(boxes, now);
  return until;
}

/**
 * Un succès ne remet pas le compteur à zéro tout de suite, et ne lève pas un délai encore ouvert.
 * Le compteur retombe après une période sans 429.
 */
export async function noteGmailSuccess(mailbox?: string | null, now = Date.now()) {
  const key = boxKey(mailbox);
  const boxes = { ...(await loadBoxes(now)) };
  const current = boxes[key] || emptyGmailBoxRate();
  const strikes = gmailStrikesAfterClean(current, now);
  const until = gmailUntilAfterSuccess(current.until, now);
  if (strikes === current.strikes && until === current.until) return;
  boxes[key] = { ...current, strikes, until };
  await saveBoxes(boxes, now);
}
