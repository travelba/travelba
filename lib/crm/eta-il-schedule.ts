import "server-only";
import { after } from "next/server";
import { cronSecret } from "@/lib/crm/cron-auth";
import { continueEtaIlRequest } from "@/lib/crm/eta-il-continue";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function workerOrigin() {
  if (process.env.VERCEL !== "1") return "";
  const host = (process.env.VERCEL_URL || "").replace(/^https?:\/\//, "").replace(/\/$/, "").trim();
  return host ? `https://${host}` : "";
}

/** Déclenche la route longue. Faux si ce n’est pas Vercel ou si le secret cron manque. */
export async function kickEtaIlFill(bookingId: string, travelerIds?: string[]) {
  const secret = cronSecret();
  const origin = workerOrigin();
  if (!secret || !origin || !UUID.test(bookingId)) return false;
  const ids = (travelerIds || []).map((id) => id.trim()).filter((id) => UUID.test(id));
  const bypass = (process.env.VERCEL_AUTOMATION_BYPASS_SECRET || "").trim();
  const res = await fetch(`${origin}/api/cron/eta-il-fill`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
      ...(bypass ? { "x-vercel-protection-bypass": bypass } : {}),
    },
    body: JSON.stringify({ bookingId, travelerIds: ids.length ? ids : null }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    console.error("[eta-il] lancement", res.status);
    return false;
  }
  return true;
}

/**
 * Après la réponse. En production le remplissage part sur `/api/cron/eta-il-fill` (800 s).
 * Si l’appel échoue, le cron reprend les lignes « à lancer ». Hors Vercel, le travail reste dans cette requête.
 */
export function scheduleEtaIlFill(bookingId: string, travelerIds?: string[]) {
  if (!bookingId || process.env.NODE_ENV === "test") return;
  const delegated = Boolean(cronSecret() && workerOrigin());
  const inline = () =>
    continueEtaIlRequest(bookingId, travelerIds).catch((error) => {
      console.error("[eta-il]", error instanceof Error ? error.message : "échec");
    });
  try {
    after(async () => {
      try {
        const kicked = await kickEtaIlFill(bookingId, travelerIds);
        if (!kicked && !delegated) await inline();
      } catch (error) {
        console.error("[eta-il] planification", error instanceof Error ? error.message : "échec");
        if (!delegated) await inline();
      }
    });
  } catch {
    // Hors requête : le cron reprend les lignes à lancer.
  }
}
