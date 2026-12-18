/**
 * Capteur d’usage de l’espace agence.
 * Les lots vont dans `crm_audit_events` (`entity_type = ui_usage`, `actor_kind = human`).
 * Aucune migration : la colonne existe, sans contrainte de valeur.
 * Aucune donnée client : routes normalisées, libellés nettoyés.
 */

export const UI_USAGE_ENTITY = "ui_usage";
export const USAGE_ENDPOINT = "/api/admin/ui-usage";
export const USAGE_FLUSH_MS = 15_000;
export const USAGE_FLUSH_AT = 20;
export const USAGE_BATCH_MAX = 50;
export const USAGE_LABEL_MAX = 60;

export const CLICK_SELECTOR = 'button, a, [role="button"], [role="tab"], [role="menuitem"], summary';

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONE = /(?:\+\d[\d\s().-]{6,}\d|\b0\d(?:[\s.]?\d{2}){4}\b)/g;
const MONEY =
  /(?:\d{1,3}(?:[ \u00a0]\d{3})+|\d+)(?:[.,]\d{1,2})?\s?(?:€|eur\b|usd\b|\$|£|mad\b|thb\b|aed\b|chf\b)/gi;
const MONEY_PREFIX = /(?:€|\$|£)\s?\d[\d\s\u00a0.,]*/g;
const TB_REF = /\bTB-\d{4}-\d+\b/gi;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_NUM = /\d{5,}/g;
const NAME_WORD = "[\\p{Lu}][\\p{Ll}]+(?:-[\\p{Lu}][\\p{Ll}]+)?";
const NAME = new RegExp(`^(?:${NAME_WORD})(?:\\s+${NAME_WORD}){1,3}$`, "u");
const SINGLE_NAME = new RegExp(`^${NAME_WORD}$`, "u");
const BRAND = new Set([
  "little",
  "emperors",
  "apple",
  "wallet",
  "whatsapp",
  "pliant",
  "stripe",
  "revolut",
  "expedia",
  "amadeus",
  "sncf",
  "ratehawk",
  "travelba",
  "concierge",
]);

function looksLikePerson(value: string) {
  if (!NAME.test(value)) return false;
  return value.split(/\s+/).every((word) => !BRAND.has(word.toLowerCase().split("-")[0] || ""));
}
const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TB_SEGMENT = /^tb-\d{4}-\d+$/i;
const SAFE_SEGMENT = /^[a-z0-9-]{1,40}$/;

/** Segments qui restent tels quels, même sous une ressource. */
const KEPT_SEGMENTS = new Set([
  "admin",
  "reservations",
  "nouveau",
  "clients",
  "boite",
  "argent",
  "reglages",
  "equipe",
  "cles",
  "journal",
  "little-emperors",
  "recherche",
  "restaurants",
  "catalogue",
  "inscriptions",
  "parrainages",
  "hotels",
  "hotel",
  "concierge",
  "whatsapp",
  "propositions",
  "qualite",
  "simulation",
  "revue",
  "facture",
  "depenses",
  "liens-hotels",
  "mails",
  "gmail",
  "billetterie",
  "login",
  "carnet-pdf",
  "client",
  "transactions",
  "ratehawk",
  "messages",
  "outils",
  "devis",
  "dossiers",
  "bookings",
]);

/** Le segment suivant est un identifiant de fiche, de dossier ou de devis. */
const RESOURCE_SEGMENTS = new Set([
  "reservations",
  "clients",
  "hotels",
  "hotel",
  "devis",
  "dossiers",
  "equipe",
  "inscriptions",
  "transactions",
  "qualite",
  "bookings",
  "client",
]);

/** Pages fixes du CRM. Une page absente des mesures est « pas utilisée ». */
export const KNOWN_ADMIN_ROUTES = [
  "/admin",
  "/admin/reservations",
  "/admin/reservations/nouveau",
  "/admin/clients",
  "/admin/boite",
  "/admin/argent",
  "/admin/reglages",
  "/admin/equipe",
  "/admin/cles",
  "/admin/journal",
  "/admin/little-emperors",
  "/admin/recherche",
  "/admin/restaurants",
  "/admin/restaurants/catalogue",
  "/admin/inscriptions",
  "/admin/inscriptions/parrainages",
  "/admin/hotels/recherche",
  "/admin/concierge",
  "/admin/whatsapp/propositions",
  "/admin/whatsapp/qualite",
  "/admin/whatsapp/revue",
  "/admin/reglages/facture",
  "/admin/reglages/depenses",
  "/admin/reglages/hotels",
  "/admin/reglages/liens-hotels",
  "/admin/reglages/whatsapp",
  "/admin/reglages/mails",
  "/admin/reglages/gmail",
  "/admin/reglages/billetterie",
] as const;

export type UsageDevice = "mobile" | "tablet" | "desktop";
export type UsageKind = "ui_page" | "ui_click";

export type UsageEvent = {
  kind: UsageKind;
  route: string;
  target: string;
  zone: string;
  device: UsageDevice;
  width: number;
  touch: boolean;
  standalone: boolean;
  n: number;
};

export type UsageRank = { cible: string; route: string; zone: string; nombre: number };
export type UsagePage = { route: string; nombre: number };

export type UsageSummary = {
  total: number;
  repartition: { mobile: number; tablet: number; desktop: number };
  boutons_mobile: UsageRank[];
  boutons_desktop: UsageRank[];
  pages: { mobile: UsagePage[]; tablet: UsagePage[]; desktop: UsagePage[] };
  peu_utilisees: { route: string; zone: string; nombre: number }[];
};

const TOP = 30;
const LOW_COUNT = 2;

/** Mobile : moins de 768 px. Tablette : 768 à 1023. Ordinateur : 1024 et plus. */
export function deviceFromWidth(width: number): UsageDevice {
  if (!Number.isFinite(width) || width < 768) return "mobile";
  if (width < 1024) return "tablet";
  return "desktop";
}

function hardId(segment: string) {
  if (UUID_SEGMENT.test(segment) || TB_SEGMENT.test(segment)) return true;
  if (/^\d+$/.test(segment)) return true;
  if (segment.includes("@")) return true;
  if (/^[a-z0-9_-]{20,}$/i.test(segment)) return true;
  return false;
}

/**
 * `/admin/dossiers/<uuid>` et `TB-2026-xxxx` deviennent `/admin/dossiers/:id`.
 * Même règle pour clients, hôtels, devis et les autres fiches.
 * La requête (recherche, e-mail) est retirée.
 */
export function normalizeAdminRoute(input: string): string | null {
  const raw = input.trim();
  if (!raw || raw.length > 500) return null;
  let path = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      path = new URL(raw).pathname;
    } catch {
      return null;
    }
  } else {
    path = raw.split(/[?#]/, 1)[0] || "";
  }
  if (!path.startsWith("/admin")) return null;
  const pieces = path.split("/");
  const out: string[] = [];
  for (let i = 0; i < pieces.length; i += 1) {
    const piece = pieces[i] ?? "";
    if (!piece) continue;
    let segment = piece;
    try {
      segment = decodeURIComponent(piece);
    } catch {
      return null;
    }
    if (segment.includes("/") || segment.includes("\\") || segment.includes("..")) return null;
    const parent = out[out.length - 1] || "";
    if (hardId(segment)) {
      out.push(":id");
      continue;
    }
    const lower = segment.toLowerCase();
    if (KEPT_SEGMENTS.has(lower)) {
      out.push(lower);
      continue;
    }
    if (RESOURCE_SEGMENTS.has(parent) || parent === ":id") {
      out.push(":id");
      continue;
    }
    if (SAFE_SEGMENT.test(lower)) {
      out.push(lower);
      continue;
    }
    out.push(":id");
  }
  if (out[0] !== "admin") return null;
  return `/${out.join("/")}`;
}

/** Retire e-mails, téléphones, montants, références et noms propres. 60 caractères maximum. */
export function sanitizeLabel(raw: string, fallback = "action"): string {
  const safeFallback = fallback.replace(/\s+/g, " ").trim().slice(0, USAGE_LABEL_MAX) || "action";
  const cleaned = raw
    .replace(EMAIL, " ")
    .replace(UUID_RE, " ")
    .replace(TB_REF, " ")
    .replace(MONEY, " ")
    .replace(MONEY_PREFIX, " ")
    .replace(PHONE, " ")
    .replace(LONG_NUM, " ")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const namedList = safeFallback === "client" || safeFallback === "dossier" || safeFallback === "ligne" || safeFallback === "hotel" || safeFallback === "devis";
  const single = namedList && SINGLE_NAME.test(cleaned) && !BRAND.has(cleaned.toLowerCase().split("-")[0] || "");
  if (!cleaned || looksLikePerson(cleaned) || single) return safeFallback;
  return cleaned.slice(0, USAGE_LABEL_MAX);
}

export function controlFallback(input: {
  tag: string;
  role: string | null;
  href: string | null;
  inList: boolean;
}) {
  const role = (input.role || "").toLowerCase();
  if (role === "tab") return "onglet";
  if (role === "menuitem") return "menu";
  const tag = input.tag.toLowerCase();
  if (tag === "summary") return "details";
  if (tag === "a") {
    const href = input.href || "";
    if (href.includes("/clients/")) return "client";
    if (href.includes("/reservations/") || href.includes("/dossiers/")) return "dossier";
    if (href.includes("/hotels/") || href.includes("/hotel/")) return "hotel";
    if (href.includes("/devis/")) return "devis";
    return "lien";
  }
  if (input.inList) return "ligne";
  return "bouton";
}

/** `data-track` d’abord, sinon aria-label, title, ou le texte court. */
export function controlLabel(input: {
  dataTrack: string | null;
  ariaLabel: string | null;
  title: string | null;
  text: string | null;
  fallback: string;
}) {
  const tracked = (input.dataTrack || "").trim();
  if (tracked) return sanitizeLabel(tracked, "action");
  const raw = (input.ariaLabel || input.title || input.text || "").replace(/\s+/g, " ").trim();
  return sanitizeLabel(raw, input.fallback || "bouton");
}

export function sanitizeZone(raw: string | null | undefined) {
  const folded = (raw || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return folded || "page";
}

export function zoneFromLandmarks(input: {
  dataZone: string | null;
  dialog: boolean;
  navigation: boolean;
  header: boolean;
  aside: boolean;
  form: boolean;
  main: boolean;
}) {
  if (input.dataZone && input.dataZone.trim()) return sanitizeZone(input.dataZone);
  if (input.dialog) return "dialogue";
  if (input.navigation) return "navigation";
  if (input.header) return "entete";
  if (input.aside) return "panneau";
  if (input.form) return "formulaire";
  if (input.main) return "contenu";
  return "page";
}

const EVENT_KEYS = new Set(["kind", "route", "target", "zone", "device", "width", "touch", "standalone"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseEvent(value: unknown, allowCount: boolean): UsageEvent | null {
  const row = asRecord(value);
  if (!row) return null;
  for (const key of Object.keys(row)) {
    if (EVENT_KEYS.has(key)) continue;
    if (allowCount && key === "n") continue;
    return null;
  }
  if (row.kind !== "ui_page" && row.kind !== "ui_click") return null;
  if (row.device !== "mobile" && row.device !== "tablet" && row.device !== "desktop") return null;
  if (typeof row.route !== "string") return null;
  const route = normalizeAdminRoute(row.route);
  if (!route) return null;
  if (typeof row.width !== "number" || !Number.isInteger(row.width) || row.width < 0 || row.width > 8192) return null;
  if (typeof row.touch !== "boolean" || typeof row.standalone !== "boolean") return null;
  const target = sanitizeLabel(typeof row.target === "string" ? row.target : "", row.kind === "ui_page" ? "page" : "action");
  const zone = sanitizeZone(typeof row.zone === "string" ? row.zone : "page");
  let n = 1;
  if (allowCount && row.n != null) {
    if (typeof row.n !== "number" || !Number.isInteger(row.n) || row.n < 1 || row.n > 10_000) return null;
    n = row.n;
  }
  return {
    kind: row.kind,
    route,
    target: row.kind === "ui_page" ? "page" : target,
    zone: row.kind === "ui_page" ? "page" : zone,
    device: row.device,
    width: row.width,
    touch: row.touch,
    standalone: row.standalone,
    n,
  };
}

/** Schéma strict. Une ligne invalide est écartée. Plus de 50 événements : refus. */
export function parseUsageBatch(
  input: unknown,
  opts?: { allowCount?: boolean }
): { ok: true; events: UsageEvent[] } | { ok: false; error: string } {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "Lot illisible" };
  for (const key of Object.keys(body)) {
    if (key !== "events") return { ok: false, error: "Lot illisible" };
  }
  if (!Array.isArray(body.events)) return { ok: false, error: "Lot illisible" };
  if (body.events.length > USAGE_BATCH_MAX) return { ok: false, error: "Trop d’événements" };
  const events: UsageEvent[] = [];
  for (const entry of body.events) {
    const parsed = parseEvent(entry, opts?.allowCount === true);
    if (parsed) events.push(parsed);
  }
  if (!events.length) return { ok: false, error: "Lot vide" };
  return { ok: true, events };
}

export function eventsFromAuditDetail(detail: unknown): UsageEvent[] {
  const row = asRecord(detail);
  if (!row || !Array.isArray(row.events)) return [];
  const parsed = parseUsageBatch({ events: row.events }, { allowCount: true });
  return parsed.ok ? parsed.events : [];
}

export function compactUsageEvents(events: UsageEvent[]): UsageEvent[] {
  const map = new Map<string, UsageEvent>();
  for (const event of events) {
    const key = [event.kind, event.route, event.target, event.zone, event.device, event.touch, event.standalone].join("\n");
    const prev = map.get(key);
    if (prev) prev.n += event.n;
    else map.set(key, { ...event });
  }
  return [...map.values()];
}

/** Une ligne de journal par lot. Pas de client, pas de dossier, pas d’e-mail. */
export function toUsageAuditRow(staffId: string, userId: string, events: UsageEvent[]) {
  const compact = compactUsageEvents(events);
  const total = compact.reduce((sum, event) => sum + event.n, 0);
  return {
    actor_kind: "human" as const,
    actor_id: staffId,
    actor_staff_id: staffId,
    actor_user_id: userId,
    action: "ui_usage",
    entity_type: UI_USAGE_ENTITY,
    summary: `Usage interface · ${total}`.slice(0, 180),
    detail: { events: compact },
  };
}

export function isBusinessAuditEvent(row: { entity_type?: unknown; action?: unknown }) {
  if (row.entity_type === UI_USAGE_ENTITY) return false;
  const action = typeof row.action === "string" ? row.action : "";
  if (action === "ui_usage" || action === "ui_page" || action === "ui_click") return false;
  return true;
}

export function businessAuditRows<T extends { entity_type?: unknown; action?: unknown }>(rows: T[]): T[] {
  return rows.filter((row) => isBusinessAuditEvent(row));
}

/** Ajoute `entity_type != ui_usage` quand le client SQL le permet. Les doublons de test sans `neq` restent lisibles. */
export function withoutUiUsage<Q>(query: Q): Q {
  const builder = query as { neq?: (column: string, value: string) => Q };
  if (typeof builder.neq === "function") return builder.neq("entity_type", UI_USAGE_ENTITY);
  return query;
}

function rankClicks(events: UsageEvent[], device: UsageDevice): UsageRank[] {
  const counts = new Map<string, UsageRank>();
  for (const event of events) {
    if (event.kind !== "ui_click" || event.device !== device) continue;
    const key = `${event.route}\n${event.zone}\n${event.target}`;
    const prev = counts.get(key);
    if (prev) prev.nombre += event.n;
    else counts.set(key, { cible: event.target, route: event.route, zone: event.zone, nombre: event.n });
  }
  return [...counts.values()].sort((a, b) => b.nombre - a.nombre || a.cible.localeCompare(b.cible, "fr")).slice(0, TOP);
}

function rankPages(events: UsageEvent[], device: UsageDevice): UsagePage[] {
  const counts = new Map<string, number>();
  for (const event of events) {
    if (event.kind !== "ui_page" || event.device !== device) continue;
    counts.set(event.route, (counts.get(event.route) || 0) + event.n);
  }
  return [...counts.entries()]
    .map(([route, nombre]) => ({ route, nombre }))
    .sort((a, b) => b.nombre - a.nombre || a.route.localeCompare(b.route, "fr"))
    .slice(0, TOP);
}

export function aggregateUsage(events: UsageEvent[], catalog: readonly string[] = KNOWN_ADMIN_ROUTES): UsageSummary {
  const repartition = { mobile: 0, tablet: 0, desktop: 0 };
  const routeCount = new Map<string, number>();
  const zoneCount = new Map<string, { route: string; zone: string; nombre: number }>();
  let total = 0;
  for (const event of events) {
    const n = event.n > 0 ? event.n : 0;
    total += n;
    repartition[event.device] += n;
    routeCount.set(event.route, (routeCount.get(event.route) || 0) + n);
    if (event.kind === "ui_click") {
      const key = `${event.route}\n${event.zone}`;
      const prev = zoneCount.get(key);
      if (prev) prev.nombre += n;
      else zoneCount.set(key, { route: event.route, zone: event.zone, nombre: n });
    }
  }
  const unused = catalog
    .filter((route) => (routeCount.get(route) || 0) === 0)
    .map((route) => ({ route, zone: "", nombre: 0 }));
  const rare = [...zoneCount.values()]
    .filter((row) => row.nombre > 0 && row.nombre <= LOW_COUNT)
    .sort((a, b) => a.nombre - b.nombre || a.route.localeCompare(b.route, "fr") || a.zone.localeCompare(b.zone, "fr"))
    .slice(0, TOP);
  return {
    total,
    repartition,
    boutons_mobile: rankClicks(events, "mobile"),
    boutons_desktop: rankClicks(events, "desktop"),
    pages: {
      mobile: rankPages(events, "mobile"),
      tablet: rankPages(events, "tablet"),
      desktop: rankPages(events, "desktop"),
    },
    peu_utilisees: [...unused, ...rare],
  };
}
