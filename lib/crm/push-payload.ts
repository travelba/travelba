/**
 * Charge utile APNs d’une notification client : texte, image de la destination,
 * boutons (catégorie), pastille et niveau d’interruption.
 * Pure : testée sans réseau. Les catégories sont déclarées dans AppDelegate.swift.
 */

export type PushCategory = "TBA_TRIP" | "TBA_MESSAGE" | "TBA_PAYMENT";
export type PushInterruption = "passive" | "active" | "time-sensitive";

/** Identifiants des boutons, lus par l’application (lib/native/push-client.ts). */
export const PUSH_ACTIONS = {
  ticket: "OPEN_TICKET",
  trip: "OPEN_TRIP",
  reply: "REPLY_ADVISOR",
  pay: "OPEN_PAYMENT",
} as const;

export type PushPayloadInput = {
  title: string;
  body: string;
  url: string;
  category?: PushCategory | null;
  imageUrl?: string | null;
  badge?: number | null;
  interruption?: PushInterruption | null;
  threadId?: string | null;
  /** Lien du bouton « Voir mon billet ». Chemin du portail seulement. */
  ticketUrl?: string | null;
};

const IMAGE_HOSTS = new Set(["travelba.fr", "www.travelba.fr", "images.unsplash.com"]);

/** HTTPS, hôte connu, sans identifiants : l’extension de notification ne télécharge rien d’autre. */
export function safePushImageUrl(value: string | null | undefined) {
  const raw = (value || "").trim();
  if (!raw || raw.length > 600) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (!IMAGE_HOSTS.has(url.hostname.toLowerCase())) return null;
  return url.toString();
}

function portalPath(value: string | null | undefined) {
  const raw = (value || "").trim();
  if (!raw.startsWith("/mon-compte") || raw.startsWith("//") || raw.includes("..") || raw.includes("\\")) return null;
  return raw.slice(0, 300);
}

/** Catégorie par type de notification. Les boutons dépendent de la catégorie. */
export function pushCategoryFor(kind: "travel" | "documents" | "payment" | "messages"): PushCategory {
  if (kind === "messages") return "TBA_MESSAGE";
  if (kind === "payment") return "TBA_PAYMENT";
  return "TBA_TRIP";
}

export function buildApnsAlertPayload(input: PushPayloadInput) {
  const image = safePushImageUrl(input.imageUrl);
  const ticket = portalPath(input.ticketUrl);
  const aps: Record<string, unknown> = {
    alert: { title: input.title, body: input.body },
    sound: "default",
  };
  if (input.category) aps.category = input.category;
  if (image) aps["mutable-content"] = 1;
  if (typeof input.badge === "number" && Number.isFinite(input.badge) && input.badge >= 0) {
    aps.badge = Math.min(999, Math.floor(input.badge));
  }
  if (input.interruption && input.interruption !== "active") {
    aps["interruption-level"] = input.interruption;
    if (input.interruption === "time-sensitive") aps["relevance-score"] = 1;
  }
  const thread = (input.threadId || "").replace(/[^\w:.-]/g, "").slice(0, 64);
  if (thread) aps["thread-id"] = thread;
  const payload: Record<string, unknown> = { aps, url: input.url };
  if (image) payload.image = image;
  if (ticket) payload.ticketUrl = ticket;
  return payload;
}

/** Version marketing propre (« 1.6 », « 1.6.1 »), sinon null. */
export function cleanAppVersion(value: unknown) {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  return /^\d{1,3}(\.\d{1,3}){0,2}$/.test(raw) ? raw : null;
}

/** La pastille ne part qu’aux binaires 1.6 et plus : ils la remettent à zéro à l’ouverture. */
export function appSupportsBadge(appVersion: unknown) {
  const clean = cleanAppVersion(appVersion);
  if (!clean) return false;
  const [major = 0, minor = 0] = clean.split(".").map((part) => Number(part));
  return major > 1 || (major === 1 && minor >= 6);
}
