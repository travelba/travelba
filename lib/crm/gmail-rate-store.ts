import "server-only";

import { gmailCooldownSeconds } from "@/lib/crm/gmail-rate";
import { createServiceClient } from "@/lib/supabase/admin";

const PROVIDER = "gmail-rate";

let memoryUntil = 0;

function untilOf(extra: unknown) {
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return 0;
  const parsed = Date.parse(String((extra as { until?: unknown }).until || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Vrai pendant le délai partagé. La mémoire évite de relire la base à chaque notification. */
export async function gmailCoolingDown(now = Date.now()) {
  if (memoryUntil > now) return true;
  try {
    const admin = createServiceClient();
    const { data, error } = await admin.from("crm_integrations").select("extra").eq("provider", PROVIDER).maybeSingle();
    if (error) return false;
    const until = untilOf(data?.extra);
    if (until > now) {
      memoryUntil = until;
      return true;
    }
  } catch {
    return memoryUntil > now;
  }
  return false;
}

/** Mémorise le délai, en base pour les autres instances, et en mémoire pour celle-ci. */
export async function rememberGmailCooldown(retryAfter: number | null, now = Date.now()) {
  const until = now + gmailCooldownSeconds(retryAfter) * 1000;
  memoryUntil = Math.max(memoryUntil, until);
  const iso = new Date(memoryUntil).toISOString();
  try {
    const admin = createServiceClient();
    const { data, error } = await admin.from("crm_integrations").select("id, extra").eq("provider", PROVIDER).maybeSingle();
    if (error) return memoryUntil;
    const extra = {
      ...(data?.extra && typeof data.extra === "object" && !Array.isArray(data.extra) ? data.extra : {}),
      until: iso,
    };
    if (data?.id) await admin.from("crm_integrations").update({ extra, updated_at: iso }).eq("id", data.id);
    else await admin.from("crm_integrations").insert({ provider: PROVIDER, extra });
  } catch (err) {
    console.error("[gmail] délai", err instanceof Error ? err.message : "échec");
  }
  return memoryUntil;
}
