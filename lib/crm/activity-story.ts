/**
 * Phrases du journal d’activité.
 * Une ligne dit qui, le rôle, le geste, l’objet et l’origine.
 * Les anciennes phrases (« A ouvert les hôtels ») restent lisibles.
 * Aucun numéro de pièce, de carte, mot de passe, jeton, ni IP brute.
 */

import { createHash } from "node:crypto";

export const ACTIVITY_KINDS = [
  "consultation",
  "recherche",
  "modification",
  "envoi",
  "validation",
  "document",
  "paiement",
  "connexion",
  "bot",
  "autre",
] as const;

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = {
  consultation: "Consultation",
  recherche: "Recherche",
  modification: "Modification",
  envoi: "Envoi",
  validation: "Validation",
  document: "Document",
  paiement: "Paiement",
  connexion: "Connexion",
  bot: "Bot ou système",
  autre: "Autre",
};

export const ACTIVITY_ROLES = ["client", "agent", "partenaire", "système", "bot"] as const;
export type ActivityRole = (typeof ACTIVITY_ROLES)[number];

export type ActivityDevice = "mobile" | "desktop" | "tablette";
export type ActivitySurface = "espace_client" | "agence";

export type ActivityChange = { field: string; before: string; after: string };

export type ActivityContext = {
  role?: ActivityRole | null;
  surface?: ActivitySurface | null;
  device?: ActivityDevice | null;
  changes?: ActivityChange[] | null;
  search?: { term?: string | null; count?: number | null } | null;
};

export type StorySegment = { kind: "text"; text: string } | { kind: "link"; text: string; href: string };

export type ActivityStory = {
  text: string;
  segments: StorySegment[];
  changes: ActivityChange[];
  kind: ActivityKind;
  count: number;
  times: string[];
  aside: string | null;
};

const DEVICE_LABEL: Record<ActivityDevice, string> = {
  mobile: "mobile",
  desktop: "ordinateur",
  tablette: "tablette",
};

const FIELD_LABELS: Record<string, string> = {
  first_name: "prénom",
  last_name: "nom",
  usage_name: "nom d’usage",
  email: "e-mail",
  phone: "téléphone",
  phone_secondary: "second téléphone",
  birth_date: "date de naissance",
  sex: "sexe",
  nationality: "nationalité",
  flying_blue: "Flying Blue",
  address_line: "adresse",
  postal_code: "code postal",
  city: "ville",
  country: "pays",
  iban: "IBAN",
};

const SECRET_KEY = /iban|passport|document_number|mrz|personal_number|password|token|pan|cvv|cvc|secret|authorization/i;

/** Empreinte d’une IP déjà tronquée. La valeur stockée n’est pas une adresse. */
export function hashJournalIp(ip: string | null | undefined): string | null {
  const raw = (ip || "").trim();
  if (!raw) return null;
  if (/^h:[a-f0-9]{16}$/.test(raw)) return raw;
  const digest = createHash("sha256").update(`travelba:journal-ip:v1:${truncateIp(raw)}`).digest("hex").slice(0, 16);
  return `h:${digest}`;
}

/** IPv4 au /24, IPv6 aux quatre premiers groupes. Sert uniquement au hachage. */
export function truncateIp(ip: string) {
  const clean = ip.trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) {
    const parts = clean.split(".");
    return `${parts[0]}.${parts[1]}.${parts[2]}.0`;
  }
  if (clean.includes(":")) {
    const parts = clean.split(":").filter((part, index) => part || index === 0).slice(0, 4);
    return `${parts.join(":")}::`;
  }
  return clean.slice(0, 32);
}

export function activityDevice(userAgent: string | null | undefined): ActivityDevice | null {
  const ua = (userAgent || "").toLowerCase();
  if (!ua || ua.length < 5) return null;
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/.test(ua)) return "tablette";
  if (/mobile|iphone|ipod|android|phone/.test(ua)) return "mobile";
  return "desktop";
}

/** Retire pièce, carte, jeton et mot de passe. Le texte utile reste. */
export function scrubActivityText(value: string, max = 180) {
  return value
    .replace(/[A-Z0-9<]{20,}/gi, " ")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, " ")
    .replace(/\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{8,12}\b/gi, " ")
    .replace(/\b(?:sk|pk|rk|tbk|eyJ)_[A-Za-z0-9._-]{8,}/g, " ")
    .replace(/\b(password|mot de passe|bearer)\b\s*[:=]?\s*\S+/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function sensitiveSearchTerm(term: string) {
  const text = term.trim();
  if (!text) return true;
  if (text.includes("@")) return true;
  if (/\d{6,}/.test(text.replace(/[\s-]/g, ""))) return true;
  if (/[A-Z0-9<]{12,}/.test(text)) return true;
  if (/passeport|passport|iban|cvv|cvc|token|secret|password|mot de passe/i.test(text)) return true;
  return false;
}

export function profileFieldChanges(
  before: Record<string, unknown>,
  patch: Record<string, unknown>
): ActivityChange[] {
  const changes: ActivityChange[] = [];
  for (const key of Object.keys(patch)) {
    const label = FIELD_LABELS[key];
    if (!label) continue;
    if (SECRET_KEY.test(key)) {
      changes.push({ field: label, before: "masqué", after: "masqué" });
      continue;
    }
    const previous = fieldText(key, before[key]);
    const next = fieldText(key, patch[key]);
    if (previous === next) continue;
    changes.push({
      field: label,
      before: scrubActivityText(previous || "—", 80) || "—",
      after: scrubActivityText(next || "—", 80) || "—",
    });
  }
  return changes.slice(0, 12);
}

function fieldText(key: string, value: unknown) {
  if (value == null || value === "") return "";
  if (key === "sex") return value === "F" ? "femme" : value === "M" ? "homme" : String(value);
  if (typeof value === "string" || typeof value === "number") return String(value).replace(/\s+/g, " ").trim();
  return "";
}

export function sanitizeActivityContext(value: ActivityContext | null | undefined): ActivityContext | null {
  if (!value) return null;
  const next: ActivityContext = {};
  if (value.role && (ACTIVITY_ROLES as readonly string[]).includes(value.role)) next.role = value.role;
  if (value.surface === "espace_client" || value.surface === "agence") next.surface = value.surface;
  if (value.device === "mobile" || value.device === "desktop" || value.device === "tablette") next.device = value.device;
  const changes = (value.changes || [])
    .map((change) => ({
      field: scrubActivityText(change.field || "", 40),
      before: scrubActivityText(change.before || "—", 80) || "—",
      after: scrubActivityText(change.after || "—", 80) || "—",
    }))
    .filter((change) => change.field)
    .slice(0, 12);
  if (changes.length) next.changes = changes;
  const term = scrubActivityText(value.search?.term || "", 80);
  const count = value.search?.count;
  if (term || (typeof count === "number" && Number.isFinite(count))) {
    next.search = {
      term: term && !sensitiveSearchTerm(term) ? term : term ? "" : null,
      count: typeof count === "number" && Number.isFinite(count) ? Math.max(0, Math.min(500, Math.floor(count))) : null,
    };
  }
  return next.role || next.surface || next.device || next.changes || next.search ? next : null;
}

/** Détail lisible, appareil et avant/après compris. Tient dans la colonne actuelle. */
export function activityDetailWithContext(detail: string | null | undefined, context: ActivityContext | null | undefined) {
  const safe = sanitizeActivityContext(context);
  const parts: string[] = [];
  const human = scrubActivityText(detail || "", 280);
  if (human) parts.push(human);
  if (safe?.device && !/sur (mobile|ordinateur|tablette)/.test(human)) parts.push(`sur ${DEVICE_LABEL[safe.device]}`);
  for (const change of safe?.changes || []) {
    const line = `${change.field} : ${change.before} → ${change.after}`;
    if (!human.includes(line)) parts.push(line);
  }
  const text = parts.join(" · ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 400) : null;
}

export function activityKind(action: string, summary: string): ActivityKind {
  if (action === "login" || action === "logout" || action === "sign-out" || action === "login_failed") return "connexion";
  if (action === "concierge" || /^Le concierge/i.test(summary)) return "bot";
  if (action.startsWith("whatsapp") || action === "send" || /^A envoyé/.test(summary)) return "envoi";
  if (action === "stripe_sepa" || action.startsWith("pay") || /règlement|paiement reçu|prélèvement/i.test(summary)) return "paiement";
  if (action === "download" || action === "scan" || /^A (ajouté|retiré|repris) (un |une )?/.test(summary)) return "document";
  if (action === "hotel_search" || /^A cherché\b/.test(summary)) return "recherche";
  if (action === "profile" || /^A (mis à jour|modifié)/.test(summary)) return "modification";
  if (/^A validé\b/.test(summary)) return "validation";
  if (action === "view" || action.startsWith("hotel_") || /^A ouvert\b/.test(summary)) return "consultation";
  return "autre";
}

type StoryInput = {
  name: string;
  action: string;
  summary: string;
  detail?: string | null;
  path?: string | null;
  context?: ActivityContext | null;
  clientHref?: string | null;
  booking?: { label: string; href: string } | null;
  count?: number;
  times?: string[];
};

export function tellActivity(input: StoryInput): ActivityStory {
  const summary = scrubActivityText(stripName(input.name, input.summary), 180);
  const detail = scrubActivityText(input.detail || "", 400);
  const context = readContext(detail, input.context);
  const kind = activityKind(input.action, summary);
  const role = context.role || inferRole(input.action, summary);
  const count = Math.max(1, input.count || 1);
  const times = (input.times || []).filter(Boolean);
  const device = context.device || null;
  const surface = context.surface || inferSurface(input.path, role);
  const changes = context.changes || parseChanges(detail);
  const { verb, links } = verbOf({ ...input, summary, detail, context, role, count });
  const who = actorOf(input.name, role, input.action, summary);
  const segments: StorySegment[] = [];
  pushActor(segments, who, role, who.name === input.name.trim() ? input.clientHref : null);
  segments.push({ kind: "text", text: ` ${withCount(verb, count, kind)}` });
  for (const link of links) {
    if (link.href) segments.push({ kind: "link", text: link.label, href: link.href });
    else segments.push({ kind: "text", text: link.label });
  }
  const origin = originClause(surface, device, role, input.action, summary);
  if (origin) segments.push({ kind: "text", text: origin });
  const text = segments.map((part) => part.text).join("").replace(/\s+/g, " ").trim();
  return {
    text,
    segments,
    changes,
    kind,
    count,
    times,
    aside: asideOf(detail, device, changes),
  };
}

export function groupConsultations<T extends { id: string; action: string; summary: string; path?: string | null; time: string; bookingId?: string | null }>(
  events: T[]
): Array<T & { count: number; times: string[]; ids: string[] }> {
  const grouped: Array<T & { count: number; times: string[]; ids: string[] }> = [];
  const index = new Map<string, number>();
  for (const event of events) {
    const key = consultationKey(event);
    if (!key) {
      grouped.push({ ...event, count: 1, times: [event.time].filter(Boolean), ids: [event.id] });
      continue;
    }
    const at = index.get(key);
    if (at == null) {
      index.set(key, grouped.length);
      grouped.push({ ...event, count: 1, times: event.time ? [event.time] : [], ids: [event.id] });
      continue;
    }
    const current = grouped[at];
    current.count += 1;
    if (event.time && !current.times.includes(event.time)) current.times.push(event.time);
    current.ids.push(event.id);
  }
  return grouped;
}

export type ActivitySession<T> = { id: string; title: string; events: T[] };

/** Parcours dans l’ordre : une session commence à la connexion et se ferme à la déconnexion. */
export function activitySessions<T extends { id: string; action: string; time: string }>(events: T[]): ActivitySession<T>[] {
  const sessions: ActivitySession<T>[] = [];
  let current: ActivitySession<T> | null = null;
  for (const event of events) {
    if (event.action === "login") {
      current = { id: event.id, title: event.time ? `Connexion à ${event.time}` : "Connexion", events: [event] };
      sessions.push(current);
      continue;
    }
    if (!current) {
      current = { id: `ouvert-${event.id}`, title: "Session déjà ouverte", events: [] };
      sessions.push(current);
    }
    current.events.push(event);
    if (event.action === "sign-out" || event.action === "logout") current = null;
  }
  return sessions;
}

function consultationKey(event: { action: string; summary: string; path?: string | null; bookingId?: string | null }) {
  if (event.action !== "view" && event.action !== "hotel_view" && event.action !== "hotel_room") return null;
  return [event.action, event.path || "", event.summary, event.bookingId || ""].join("|");
}

function stripName(name: string, summary: string) {
  const who = name.trim();
  const text = summary.replace(/\s+/g, " ").trim();
  if (who && text.toLowerCase().startsWith(`${who.toLowerCase()} a `)) return `A ${text.slice(who.length + 2)}`;
  return text;
}

function readContext(detail: string, explicit?: ActivityContext | null): ActivityContext {
  const safe = sanitizeActivityContext(explicit) || {};
  if (!safe.device) {
    if (/sur tablette/.test(detail)) safe.device = "tablette";
    else if (/sur mobile/.test(detail)) safe.device = "mobile";
    else if (/sur ordinateur/.test(detail)) safe.device = "desktop";
  }
  if (!safe.changes?.length) {
    const parsed = parseChanges(detail);
    if (parsed.length) safe.changes = parsed;
  }
  return safe;
}

function parseChanges(detail: string): ActivityChange[] {
  const changes: ActivityChange[] = [];
  for (const part of detail.split("·")) {
    const match = part.trim().match(/^([^:]{2,40})\s*:\s*(.+?)\s*→\s*(.+)$/);
    if (!match) continue;
    changes.push({
      field: scrubActivityText(match[1], 40),
      before: scrubActivityText(match[2], 80) || "—",
      after: scrubActivityText(match[3], 80) || "—",
    });
  }
  return changes.slice(0, 12);
}

function inferRole(action: string, summary: string): ActivityRole {
  if (action === "concierge" || /^Le concierge/i.test(summary)) return "bot";
  if (action.startsWith("whatsapp") || action === "stripe_sepa") return "système";
  return "client";
}

function inferSurface(path: string | null | undefined, role: ActivityRole): ActivitySurface | null {
  const clean = (path || "").split("?")[0];
  if (clean.startsWith("/mon-compte")) return "espace_client";
  if (clean.startsWith("/admin")) return "agence";
  if (role === "client") return "espace_client";
  if (role === "agent" || role === "partenaire") return "agence";
  return null;
}

function actorOf(name: string, role: ActivityRole, action: string, summary: string) {
  if (role === "bot") return { name: "Le concierge", role, target: tidyName(name) };
  if (role === "système" && (action.startsWith("whatsapp") || !/^A /.test(summary))) {
    return { name: "L’agence", role, target: tidyName(name) };
  }
  return { name: tidyName(name) || "Quelqu’un", role, target: "" };
}

function tidyName(value: string) {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text || text.length > 80) return "";
  return text;
}

function pushActor(segments: StorySegment[], who: { name: string; role: ActivityRole }, role: ActivityRole, href?: string | null) {
  if (href) segments.push({ kind: "link", text: who.name, href });
  else segments.push({ kind: "text", text: who.name });
  segments.push({ kind: "text", text: ` (${role})` });
}

function withCount(verb: string, count: number, kind: ActivityKind) {
  if (count <= 1 || kind !== "consultation") return verb;
  return verb.replace(/^a (ouvert|consulté)/, `a consulté ${count} fois`);
}

function cleanPath(path: string | null | undefined) {
  return (path || "").split("?")[0].replace(/\/+$/, "");
}

function pushBooking(links: { label: string; href: string | null }[], booking: { label: string; href: string } | null) {
  if (!booking) return;
  links.push({ label: " du dossier ", href: null });
  links.push({ label: booking.label, href: booking.href });
}

function verbOf(input: StoryInput & { summary: string; detail: string; context: ActivityContext; role: ActivityRole; count: number }) {
  const summary = input.summary;
  const links: { label: string; href: string | null }[] = [];
  const booking = input.booking?.label
    ? { label: input.booking.label, href: input.booking.href }
    : null;

  if (input.action === "login" || /^Connexion ·/.test(summary)) {
    const method = summary.replace(/^Connexion ·\s*/, "").trim();
    return { verb: method && method !== "Connexion" ? `s’est connecté par ${method.toLowerCase()}` : "s’est connecté", links };
  }
  if (input.action === "sign-out" || input.action === "logout" || /^S’est déconnecté/.test(summary)) {
    return { verb: "s’est déconnecté", links };
  }
  if (input.role === "bot") {
    const rest = summary.replace(/^Le concierge\s*:\s*/i, "").replace(/^A /, "a ");
    const verb = rest.charAt(0).toLowerCase() + rest.slice(1);
    if (input.name.trim()) links.push({ label: input.name.trim(), href: input.clientHref || null });
    return { verb: `${verb || "a agi"} pour `, links };
  }
  if (input.action.startsWith("whatsapp") || (input.role === "système" && !/^A /.test(summary))) {
    const body = summary.replace(/^WhatsApp ·\s*/i, "");
    if (input.name.trim()) links.push({ label: input.name.trim(), href: input.clientHref || null });
    links.push({ label: body ? ` : ${body}` : "", href: null });
    pushBooking(links, booking);
    return { verb: "a envoyé un WhatsApp à ", links };
  }

  const hotel = summary.match(/^A ouvert l’hôtel (.+)$/);
  if (input.action === "hotel_view" || hotel) {
    const name = hotel?.[1] || summary.replace(/^A ouvert l’hôtel\s*/, "");
    const city = cityOf(input.detail);
    let verb = `a consulté la fiche hôtel ${name}`;
    if (city) verb += ` à ${city}`;
    pushBooking(links, booking);
    return { verb, links };
  }
  if (summary === "A ouvert les hôtels" || (input.action === "view" && cleanPath(input.path) === "/mon-compte/hotels")) {
    return { verb: "a ouvert la rubrique Hôtels", links };
  }
  if (/^A cherché\b/.test(summary) || input.action === "hotel_search") {
    return { verb: searchVerb(summary, input.detail, input.context), links };
  }
  const stay = summary.match(/^A ouvert le séjour (.+)$/);
  if (stay) {
    if (booking) return { verb: "a consulté le séjour ", links: [{ label: booking.label, href: booking.href }] };
    return { verb: `a consulté le séjour ${stay[1]}`, links };
  }
  const page = PAGE_VERBS[summary];
  if (page) return { verb: page, links };
  if (/^A téléchargé/.test(summary)) {
    const what = summary.replace(/^A téléchargé\s*:?\s*/, "");
    const verb = `a téléchargé ${what}`;
    if (booking && !verb.includes(booking.label)) pushBooking(links, booking);
    return { verb, links };
  }
  if (/^A mis à jour sa fiche/.test(summary) || input.action === "profile") {
    return { verb: "a modifié sa fiche", links };
  }
  if (/^A validé\b/.test(summary)) {
    const verb = summary.replace(/^A /, "a ");
    if (booking && !verb.includes(booking.label)) pushBooking(links, booking);
    return { verb, links };
  }
  if (/^A /.test(summary)) return { verb: summary.replace(/^A /, "a "), links };
  if (summary) return { verb: summary.charAt(0).toLowerCase() + summary.slice(1), links };
  return { verb: "a fait un geste", links };
}

const PAGE_VERBS: Record<string, string> = {
  "A ouvert l’accueil": "a ouvert l’accueil de son espace",
  "A ouvert ses séjours": "a consulté la liste de ses séjours",
  "A ouvert sa fiche": "a consulté sa fiche",
  "A ouvert ses pièces": "a consulté ses pièces",
  "A ouvert ses voyageurs": "a consulté ses voyageurs",
  "A ouvert sa facturation": "a consulté sa facturation",
  "A ouvert ses transactions": "a consulté ses transactions",
  "A ouvert ses messages": "a consulté ses messages",
  "A ouvert la bienvenue": "a ouvert la page de bienvenue",
  "A ouvert son carnet": "a consulté son carnet",
};

function searchVerb(summary: string, detail: string, context: ActivityContext) {
  const raw = summary.replace(/^A cherché\s*/, "").trim();
  const fromContext = (context.search?.term || "").trim();
  const term = fromContext || raw.split(",")[0]?.trim() || "";
  const rest = raw.includes(",") ? raw.slice(raw.indexOf(",")) : "";
  const hidden = !term || sensitiveSearchTerm(term);
  const count = resultCount(detail, context);
  const countLabel = count == null ? "" : count === 0 ? " · aucun résultat" : count === 1 ? " · 1 résultat" : ` · ${count} résultats`;
  if (hidden) return `a lancé une recherche${countLabel}`;
  return `a cherché « ${term} »${rest}${countLabel}`;
}

function resultCount(detail: string, context: ActivityContext) {
  if (typeof context.search?.count === "number") return context.search.count;
  if (/aucun hôtel/i.test(detail)) return 0;
  const match = detail.match(/(\d+)\s+hôtels?/i);
  if (match) return Number(match[1]);
  if (/\b1 hôtel\b/i.test(detail)) return 1;
  return null;
}

function cityOf(detail: string) {
  const text = detail.split("·")[0]?.trim() || "";
  if (!text || text.length > 40) return "";
  if (/\d|hôtel|résultat|réel|essai|sur mobile|sur ordinateur|sur tablette|→/i.test(text)) return "";
  return text;
}

function originClause(
  surface: ActivitySurface | null,
  device: ActivityDevice | null,
  role: ActivityRole,
  action: string,
  summary: string
) {
  const bits: string[] = [];
  const agencySend = role === "système" && (action.startsWith("whatsapp") || !/^A /.test(summary));
  if (!agencySend && role !== "bot") {
    if (surface === "espace_client") bits.push("depuis son espace client");
    else if (surface === "agence") bits.push("depuis l’agence");
  }
  if (device) bits.push(`sur ${DEVICE_LABEL[device]}`);
  if (!bits.length) return "";
  if (bits.length === 1 && bits[0].startsWith("sur ")) return `, ${bits[0]}`;
  return ` ${bits.join(", ")}`;
}

function asideOf(detail: string, device: ActivityDevice | null, changes: ActivityChange[]) {
  let text = detail
    .replace(/sur (mobile|ordinateur|tablette)/g, " ")
    .replace(/\d+\s+hôtels?/gi, " ")
    .replace(/\baucun hôtel\b/gi, " ")
    .replace(/\b1 hôtel\b/gi, " ");
  for (const change of changes) {
    text = text.replace(`${change.field} : ${change.before} → ${change.after}`, " ");
  }
  text = text
    .replace(/\s*·\s*/g, " · ")
    .replace(/(?:\s*·\s*){2,}/g, " · ")
    .replace(/^(?:\s*·\s*)+|(?:\s*·\s*)+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text === "·") return null;
  if (text === "réel") return "Mode réel";
  if (text === "essai") return "Mode essai";
  if (device && text === `sur ${DEVICE_LABEL[device]}`) return null;
  return text;
}
