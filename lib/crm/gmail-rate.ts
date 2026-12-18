/** Plancher et plafond du délai partagé après un 429 Gmail, en secondes. */
export const GMAIL_COOLDOWN_FLOOR_S = 60;
export const GMAIL_COOLDOWN_CAP_S = 15 * 60;

export function isGmailRateLimit(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = "status" in err ? Number((err as { status?: unknown }).status) : NaN;
  if (status === 429) return true;
  const message = err instanceof Error ? err.message : String((err as { message?: unknown }).message || "");
  return /\b429\b/.test(message);
}

export function gmailRetryAfter(err: unknown): number | null {
  if (!err || typeof err !== "object" || !("retryAfter" in err)) return null;
  const value = (err as { retryAfter?: unknown }).retryAfter;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Durée du délai, bornée. Un Retry-After absent attend une minute. */
export function gmailCooldownSeconds(retryAfter: number | null | undefined) {
  const asked = retryAfter == null || !Number.isFinite(retryAfter) ? GMAIL_COOLDOWN_FLOOR_S : retryAfter;
  return Math.min(GMAIL_COOLDOWN_CAP_S, Math.max(GMAIL_COOLDOWN_FLOOR_S, Math.ceil(asked)));
}

/**
 * Pub/Sub réessaie tout statut hors 2xx, et un 429 repart tout de suite.
 * On accuse réception : le cron reprend après le délai, le curseur d’historique ne bouge pas.
 */
export function gmailPushStatus(gmailStatus: number): 204 | 500 {
  return gmailStatus === 429 ? 204 : 500;
}
