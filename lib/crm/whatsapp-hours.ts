/** Fenêtre d’envoi WhatsApp client : 9 h 00 – 20 h 30, heure locale du voyageur. */

export const WHATSAPP_WINDOW_START_MINUTES = 9 * 60;
export const WHATSAPP_WINDOW_END_MINUTES = 20 * 60 + 30;
export const WHATSAPP_FALLBACK_ZONE = "Europe/Paris";
export const WHATSAPP_URGENT_LEAD_MS = 12 * 60 * 60 * 1000;

export function whatsappZone(zone: string | null | undefined) {
  const value = (zone || "").trim();
  if (!value) return WHATSAPP_FALLBACK_ZONE;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value }).format(new Date());
    return value;
  } catch {
    return WHATSAPP_FALLBACK_ZONE;
  }
}

function zoneParts(now: Date, zone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(now);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value || "0");
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
  };
}

export function localMinutes(now: Date, zone?: string | null) {
  const parts = zoneParts(now, whatsappZone(zone));
  return parts.hour * 60 + parts.minute;
}

export function inWhatsappWindow(now: Date, zone?: string | null) {
  const minutes = localMinutes(now, zone);
  return minutes >= WHATSAPP_WINDOW_START_MINUTES && minutes <= WHATSAPP_WINDOW_END_MINUTES;
}

/** Prochain 9 h 00 locales. Si on est déjà dans la fenêtre, l’instant courant. */
export function nextWhatsappWindowOpen(now: Date, zone?: string | null) {
  const tz = whatsappZone(zone);
  if (inWhatsappWindow(now, tz)) return now;
  const parts = zoneParts(now, tz);
  const minutes = parts.hour * 60 + parts.minute;
  const dayOffset = minutes > WHATSAPP_WINDOW_END_MINUTES ? 1 : 0;
  const target = zonedLocalToUtc(parts.year, parts.month, parts.day + dayOffset, 9, 0, tz);
  return target.getTime() <= now.getTime() ? new Date(now.getTime() + 60_000) : target;
}

function zonedLocalToUtc(year: number, month: number, day: number, hour: number, minute: number, zone: string) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const shown = zoneParts(new Date(utcGuess), zone);
  const shownUtc = Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute, 0);
  return new Date(utcGuess - (shownUtc - utcGuess));
}

export function departureIsUrgent(departureAt: string | Date | null | undefined, now: Date) {
  if (!departureAt) return false;
  const instant = departureAt instanceof Date ? departureAt.getTime() : Date.parse(String(departureAt));
  if (!Number.isFinite(instant)) return false;
  const lead = instant - now.getTime();
  return lead > 0 && lead < WHATSAPP_URGENT_LEAD_MS;
}

export function whatsappSendAllowed(input: {
  now: Date;
  zone?: string | null;
  urgent?: boolean;
  departureAt?: string | Date | null;
  skipWindow?: boolean;
}) {
  if (input.skipWindow || input.urgent) return true;
  if (departureIsUrgent(input.departureAt, input.now)) return true;
  return inWhatsappWindow(input.now, input.zone);
}
