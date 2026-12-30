/**
 * Cadence Gmail du CRM. Fonctions pures : le cron, le bureau hôtel et les tests
 * partagent les mêmes fenêtres, sans lire Gmail.
 */

export const GMAIL_NIGHT_START_HOUR = 22;
export const GMAIL_NIGHT_END_HOUR = 7;
export const GMAIL_NIGHT_GAP_MS = 15 * 60 * 1000;
export const GMAIL_SAFETY_NET_MS = 60 * 60 * 1000;
export const GMAIL_CANCELLATION_SCAN_MS = 15 * 60 * 1000;
export const GMAIL_THREAD_404_SKIP_MS = 24 * 60 * 60 * 1000;
/** Le cron peut partir quelques secondes trop tôt : 15 min ne doit pas devenir 20. */
export const GMAIL_GAP_SLACK_MS = 90_000;

export const HOTEL_THREAD_WAIT_MS = 15 * 60 * 1000;
export const HOTEL_THREAD_REPLIED_MS = 60 * 60 * 1000;
export const HOTEL_THREAD_SEARCH_MS = 60 * 60 * 1000;
export const HOTEL_ARRIVAL_SOON_DAYS = 2;

export function parisHour(now: Date | number = Date.now()) {
  const date = typeof now === "number" ? new Date(now) : now;
  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hour: "numeric",
    hourCycle: "h23",
  }).format(date);
  return Number(hour);
}

export function parisIsoDateAt(nowMs: number) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

/** Nuit à Paris : 22 h inclus jusqu’à 7 h exclus. */
export function gmailNightQuiet(now: Date | number = Date.now()) {
  const hour = parisHour(now);
  return hour >= GMAIL_NIGHT_START_HOUR || hour < GMAIL_NIGHT_END_HOUR;
}

/**
 * Le cron Vercel reste toutes les 5 minutes. La nuit, un passage trop proche
 * du précédent est sauté : le suivant reprend le travail.
 */
export function gmailCronShouldRun(nowMs: number, lastNightRunMs: number | null) {
  if (!gmailNightQuiet(nowMs)) return true;
  if (lastNightRunMs == null || !Number.isFinite(lastNightRunMs)) return true;
  return gmailStampDue(lastNightRunMs, nowMs, GMAIL_NIGHT_GAP_MS);
}

export function gmailStampDue(lastMs: number | null | undefined, nowMs: number, gapMs: number, slackMs = GMAIL_GAP_SLACK_MS) {
  if (lastMs == null || !Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= Math.max(0, gapMs - slackMs);
}

export function addIsoDays(isoDate: string, days: number) {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return "";
  const utc = Date.UTC(year, month - 1, day + days);
  return new Date(utc).toISOString().slice(0, 10);
}

/** Arrivée aujourd’hui, demain, ou dans les deux jours : le fil reste relu souvent. */
export function hotelArrivalSoon(checkIn: string | null | undefined, nowMs: number, days = HOTEL_ARRIVAL_SOON_DAYS) {
  const day = (checkIn || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const today = parisIsoDateAt(nowMs);
  if (!today) return false;
  const last = addIsoDays(today, days);
  return day >= today && day <= last;
}

/** Client déjà arrivé, pas encore parti : le fil reste relu au quart d’heure. */
export function hotelGuestInHouse(checkIn: string | null | undefined, checkOut: string | null | undefined, nowMs: number) {
  const inn = (checkIn || "").slice(0, 10);
  const out = (checkOut || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inn)) return false;
  const today = parisIsoDateAt(nowMs);
  if (!today || inn >= today) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(out)) return today < out;
  return true;
}

export function hotelStayNeedsFastSync(
  checkIn: string | null | undefined,
  checkOut: string | null | undefined,
  nowMs: number
) {
  return hotelArrivalSoon(checkIn, nowMs) || hotelGuestInHouse(checkIn, checkOut, nowMs);
}

export function hotelThreadResyncWindowMs(input: {
  status?: string | null;
  kind?: string | null;
  checkIn?: string | null;
  checkOut?: string | null;
  nowMs: number;
}) {
  if (hotelStayNeedsFastSync(input.checkIn, input.checkOut, input.nowMs)) return HOTEL_THREAD_WAIT_MS;
  if (input.kind === "payment_link" && input.status !== "replied") return HOTEL_THREAD_WAIT_MS;
  if (input.status === "replied") return HOTEL_THREAD_REPLIED_MS;
  return HOTEL_THREAD_WAIT_MS;
}

export function hotelThreadSearchUrgent(input: {
  status?: string | null;
  kind?: string | null;
  checkIn?: string | null;
  checkOut?: string | null;
  nowMs: number;
}) {
  if (hotelStayNeedsFastSync(input.checkIn, input.checkOut, input.nowMs)) return true;
  return input.kind === "payment_link" && input.status !== "replied";
}

/**
 * Un fil déjà lié n’a pas besoin des recherches larges à chaque relecture.
 * Sans fil connu, on cherche tout de suite. Sinon : 15 min si c’est urgent,
 * une heure sinon, pour retrouver une réponse arrivée dans un nouveau fil.
 */
export function hotelThreadSearchDue(input: {
  knownThreadCount: number;
  lastSearchMs: number | null;
  nowMs: number;
  urgent: boolean;
}) {
  if (input.knownThreadCount <= 0) return true;
  const gap = input.urgent ? HOTEL_THREAD_WAIT_MS : HOTEL_THREAD_SEARCH_MS;
  return gmailStampDue(input.lastSearchMs, input.nowMs, gap);
}

export function hotelSearchStampKey(bookingItemId: string, subjectKey: string) {
  return `${bookingItemId}:${subjectKey}`.slice(0, 180);
}

export function missingThreadKey(threadId: string, mailbox?: string | null) {
  const box = (mailbox || "contact@travelba.fr").trim().toLowerCase();
  return `${box}:${threadId.trim()}`.slice(0, 220);
}

export function isGmailNotFound(err: unknown) {
  if (!err || typeof err !== "object") return false;
  const status = "status" in err ? Number((err as { status?: unknown }).status) : NaN;
  if (status === 404) return true;
  const message = err instanceof Error ? err.message : String((err as { message?: unknown }).message || "");
  return /\b404\b/.test(message);
}

export function pruneTimedMap(map: Record<string, string>, nowMs: number, keepMs: number) {
  const next: Record<string, string> = {};
  for (const [key, iso] of Object.entries(map)) {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) continue;
    if (nowMs - at <= keepMs) next[key] = iso;
  }
  return next;
}
