/**
 * TB-04 — Contrôle serveur du mode de connexion d’une session agence.
 * Journalise une session agence ouverte sans Google (mot de passe, lien e-mail, invitation),
 * une fois par session et par instance. Ne bloque rien ici : l’appelant décide selon le verdict.
 */

import { recordAgencyJournal } from "@/lib/crm/agency-log";
import {
  agencySessionDecision,
  authMethodsFromClaims,
  type AgencySessionDecision,
} from "@/lib/crm/agency-auth-policy";

const logged = new Map<string, number>();
const LOG_TTL_MS = 12 * 60 * 60 * 1000;

export function shouldLogOnce(key: string, now = Date.now()) {
  const at = logged.get(key);
  if (at != null && now - at < LOG_TTL_MS) return false;
  if (logged.size > 5000) logged.clear();
  logged.set(key, now);
  return true;
}

export async function checkAgencySession(input: {
  role: unknown;
  claims: { amr?: unknown; session_id?: unknown } | null | undefined;
  appMetadata?: Record<string, unknown> | null;
  userId: string;
  staffId?: string | null;
  path: string;
}): Promise<AgencySessionDecision> {
  const decision = agencySessionDecision({
    role: input.role,
    amr: authMethodsFromClaims(input.claims),
    appMetadata: input.appMetadata,
    path: input.path,
  });
  if (decision.reason === "non_google") {
    const sessionId = typeof input.claims?.session_id === "string" ? input.claims.session_id : "none";
    if (shouldLogOnce(`${input.userId}:${sessionId}`)) {
      const methods = authMethodsFromClaims(input.claims).map((entry) => entry.method);
      try {
        await recordAgencyJournal({
          staffId: input.staffId ?? null,
          action: "login",
          entityType: "session",
          summary:
            decision.verdict === "block"
              ? "Session agence sans Google refusée."
              : "Session agence ouverte sans Google (mot de passe ou lien e-mail). Journal seul, rien n’est bloqué.",
          diff: { methodes: methods, mode: decision.verdict === "block" ? "enforce" : "log" },
          path: input.path,
        });
      } catch {
        /* Le journal ne bloque jamais la navigation. */
      }
    }
  }
  return decision;
}
