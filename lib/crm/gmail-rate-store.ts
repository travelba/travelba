import "server-only";

import { gmailCooldownSeconds } from "@/lib/crm/gmail-rate";
import { createServiceClient } from "@/lib/supabase/admin";

const PROVIDER = "gmail-rate";

let memoryUntil = 0;
let memoryStrikes = 0;
let memoryClean = false;

function extraOf(extra: unknown) {
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return {} as { until?: unknown; strikes?: unknown };
  return extra as { until?: unknown; strikes?: unknown };
}

function untilOf(extra: unknown) {
  const parsed = Date.parse(String(extraOf(extra).until || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function strikesOf(extra: unknown) {
  const value = Number(extraOf(extra).strikes);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Vrai pendant le délai partagé. La mémoire évite de relire la base à chaque notification. */
export async function gmailCoolingDown(now = Date.now()) {
  if (memoryUntil > now) return true;
  try {
    const admin = createServiceClient();
    const { data, error } = await admin.from("crm_integrations").select("extra").eq("provider", PROVIDER).maybeSingle();
    if (error) return false;
    const until = untilOf(data?.extra);
    memoryStrikes = strikesOf(data?.extra);
    if (until > now) {
      memoryUntil = until;
      memoryClean = false;
      return true;
    }
    memoryClean = memoryStrikes <= 0;
  } catch {
    return memoryUntil > now;
  }
  return false;
}

/** Mémorise le délai, en base pour les autres instances, et en mémoire pour celle-ci. */
export async function rememberGmailCooldown(retryAfter: number | null, now = Date.now()) {
  let strikes = memoryStrikes;
  try {
    const admin = createServiceClient();
    const { data } = await admin.from("crm_integrations").select("id, extra").eq("provider", PROVIDER).maybeSingle();
    strikes = Math.max(strikes, strikesOf(data?.extra));
  } catch {
    /* la mémoire suffit pour cette instance */
  }
  strikes += 1;
  memoryStrikes = strikes;
  memoryClean = false;
  const until = now + gmailCooldownSeconds(retryAfter, strikes) * 1000;
  memoryUntil = Math.max(memoryUntil, until);
  const iso = new Date(memoryUntil).toISOString();
  try {
    const admin = createServiceClient();
    const { data, error } = await admin.from("crm_integrations").select("id, extra").eq("provider", PROVIDER).maybeSingle();
    if (error) return memoryUntil;
    const extra = {
      ...(data?.extra && typeof data.extra === "object" && !Array.isArray(data.extra) ? data.extra : {}),
      until: iso,
      strikes,
    };
    if (data?.id) await admin.from("crm_integrations").update({ extra, updated_at: iso }).eq("id", data.id);
    else await admin.from("crm_integrations").insert({ provider: PROVIDER, extra });
  } catch (err) {
    console.error("[gmail] délai", err instanceof Error ? err.message : "échec");
  }
  return memoryUntil;
}

/** Un appel Gmail réussi remet le compteur à zéro. Le prochain 429 repart d’une minute. */
export async function noteGmailSuccess(now = Date.now()) {
  if (memoryClean && memoryStrikes <= 0 && memoryUntil <= now) return;
  memoryStrikes = 0;
  memoryUntil = 0;
  memoryClean = true;
  const iso = new Date(now).toISOString();
  try {
    const admin = createServiceClient();
    const { data, error } = await admin.from("crm_integrations").select("id, extra").eq("provider", PROVIDER).maybeSingle();
    if (error || !data?.id) return;
    const previous = data.extra && typeof data.extra === "object" && !Array.isArray(data.extra) ? data.extra : {};
    if (strikesOf(previous) <= 0 && untilOf(previous) <= now) return;
    const extra = { ...previous, until: iso, strikes: 0 };
    await admin.from("crm_integrations").update({ extra, updated_at: iso }).eq("id", data.id);
  } catch (err) {
    memoryClean = false;
    console.error("[gmail] reprise", err instanceof Error ? err.message : "échec");
  }
}
