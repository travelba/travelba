/** Plancher et plafond du délai partagé après un 429 Gmail, en secondes. */
export const GMAIL_COOLDOWN_FLOOR_S = 60;
export const GMAIL_COOLDOWN_CAP_S = 15 * 60;
/** Plusieurs 429 dans cette fenêtre comptent pour une seule fois. */
export const GMAIL_BURST_MS = 45_000;
/** Sans nouveau 429 pendant ce délai, le compteur repart de zéro. */
export const GMAIL_CLEAN_MS = 15 * 60 * 1000;

export type GmailBoxRate = {
  until: number;
  strikes: number;
  last429At: number;
};

export function emptyGmailBoxRate(): GmailBoxRate {
  return { until: 0, strikes: 0, last429At: 0 };
}

/** Un 429 de plus. Dans la même rafale, le compteur ne bouge pas. */
export function nextGmailStrike(state: GmailBoxRate, now: number, burstMs = GMAIL_BURST_MS) {
  if (state.last429At > 0 && now - state.last429At < burstMs) return Math.max(1, state.strikes);
  return Math.max(0, state.strikes) + 1;
}

/** Le compteur ne retombe qu’après une période propre, pas au premier succès. */
export function gmailStrikesAfterClean(state: GmailBoxRate, now: number, cleanMs = GMAIL_CLEAN_MS) {
  if (state.strikes <= 0) return 0;
  if (state.last429At > 0 && now - state.last429At < cleanMs) return state.strikes;
  if (state.until > now) return state.strikes;
  return 0;
}

/** Un succès tardif ne raccourcit pas un délai encore ouvert. */
export function gmailUntilAfterSuccess(until: number, now: number) {
  return until > now ? until : 0;
}

export function isGmailRateLimit(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  if ("cooldown" in err && (err as { cooldown?: unknown }).cooldown === true) return true;
  const status = "status" in err ? Number((err as { status?: unknown }).status) : NaN;
  if (status === 429) return true;
  const message = err instanceof Error ? err.message : String((err as { message?: unknown }).message || "");
  return /\b429\b/.test(message);
}

export function isGmailCooldownSkip(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { cooldown?: unknown }).cooldown === true);
}

export function gmailRetryAfter(err: unknown): number | null {
  if (!err || typeof err !== "object" || !("retryAfter" in err)) return null;
  const value = (err as { retryAfter?: unknown }).retryAfter;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function gmailCooldownError(retryAfter: number | null = null) {
  const err = new Error("Gmail 429 cooldown") as Error & {
    status: number;
    retryAfter: number | null;
    cooldown: true;
  };
  err.status = 429;
  err.retryAfter = retryAfter;
  err.cooldown = true;
  return err;
}

/**
 * Durée du délai, bornée. Un Retry-After absent attend une minute.
 * Les 429 qui se répètent allongent l’attente : 1, 2, 4, 8, puis 15 minutes.
 */
export function gmailCooldownSeconds(retryAfter: number | null | undefined, strikes = 1) {
  const asked = retryAfter == null || !Number.isFinite(retryAfter) ? GMAIL_COOLDOWN_FLOOR_S : retryAfter;
  const n = Math.max(1, Math.floor(Number(strikes) || 1));
  const progressive = GMAIL_COOLDOWN_FLOOR_S * 2 ** Math.min(8, n - 1);
  return Math.min(GMAIL_COOLDOWN_CAP_S, Math.max(GMAIL_COOLDOWN_FLOOR_S, Math.ceil(asked), progressive));
}

/**
 * Pub/Sub réessaie tout statut hors 2xx, et un 429 repart tout de suite.
 * On accuse réception : le cron reprend après le délai, le curseur d’historique ne bouge pas.
 */
export function gmailPushStatus(gmailStatus: number): 204 | 500 {
  return gmailStatus === 429 ? 204 : 500;
}
