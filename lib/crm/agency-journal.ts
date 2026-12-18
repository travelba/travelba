/**
 * Journal d’agence : masque, chaîne de hash, CSV.
 * Le hash est le même calcul que le trigger Postgres (SHA-256 de prev|canonical, UTF-8).
 * Aucun secret n’entre dans le résumé ni dans le diff.
 */

import { redactPaymentUrlsInText } from "./payment-url";

const SECRET_KEY = /password|secret|token|api[_-]?key|authorization|cvv|cvc|pan|card_number|hashed|service_role/i;
const KEEP_LAST_KEY = /passport|document_number|mrz|personal_number|iban|card_last|card_number/i;
const LONG_DIGITS = /^[0-9]{13,19}$/;

export const JOURNAL_ACTIONS = [
  "view",
  "create",
  "update",
  "delete",
  "send",
  "export",
  "login",
  "logout",
  "login_failed",
  "reveal",
] as const;

export type JournalAction = (typeof JOURNAL_ACTIONS)[number];

export const JOURNAL_ENTITIES = [
  "dossier",
  "client",
  "card",
  "message",
  "setting",
  "user",
  "finance",
  "document",
  "session",
] as const;

export type JournalEntity = (typeof JOURNAL_ENTITIES)[number];

export const JOURNAL_ACTION_LABELS: Record<JournalAction, string> = {
  view: "Consultation",
  create: "Création",
  update: "Modification",
  delete: "Archivage",
  send: "Envoi",
  export: "Export",
  login: "Connexion",
  logout: "Déconnexion",
  login_failed: "Connexion refusée",
  reveal: "Révélation",
};

export const JOURNAL_ENTITY_LABELS: Record<JournalEntity, string> = {
  dossier: "Dossier",
  client: "Client",
  card: "Carte",
  message: "Message",
  setting: "Réglage",
  user: "Utilisateur",
  finance: "Finance",
  document: "Pièce",
  session: "Session",
};

export function maskKeepLast(value: string, keep = 3) {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  if (trimmed.length <= keep) return "•".repeat(trimmed.length);
  return `${"•".repeat(trimmed.length - keep)}${trimmed.slice(-keep)}`;
}

export function maskJournalValue(key: string, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => maskJournalValue(key, item));
  if (value && typeof value === "object") return maskJournalTree(value as Record<string, unknown>);
  if (typeof value !== "string" && typeof value !== "number") return value;
  const text = String(value);
  if (SECRET_KEY.test(key)) return "[masqué]";
  if (KEEP_LAST_KEY.test(key) || LONG_DIGITS.test(text)) return maskKeepLast(text);
  if (typeof value === "string" && /https?:\/\//i.test(text)) {
    const redacted = redactPaymentUrlsInText(text);
    if (redacted !== text) return redacted;
  }
  return value;
}

export function maskJournalTree(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => maskJournalTree(item));
  if (!value || typeof value !== "object") return value;
  const next: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    next[key] = maskJournalValue(key, item);
  }
  return next;
}

/** Webhook Stripe sans requête appelante : ce n’est pas un collègue ni le client. */
export const STRIPE_SYSTEM_ACTOR = "Système / Stripe";

export function journalActorName(staffId: string | null | undefined, staffName: string | null | undefined, summary: string) {
  if (staffId && staffName) return staffName;
  if (!staffId && /^Prélèvement SEPA (reçu|rejeté)/.test(summary)) return STRIPE_SYSTEM_ACTOR;
  return staffName || "Agence";
}

export function journalCanonical(input: {
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  diff: unknown;
}) {
  const diff = input.diff == null ? "" : JSON.stringify(input.diff);
  return [input.action, input.entityType, input.entityId ?? "", input.summary, diff].join("|");
}

export async function journalRowHash(prev: string | null, canonical: string) {
  const data = new TextEncoder().encode(`${prev ?? ""}|${canonical}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function journalChainIntact(
  rows: readonly { prev_hash: string | null; row_hash: string; canonical: string }[]
) {
  let prev: string | null = null;
  for (const row of rows) {
    if ((row.prev_hash ?? null) !== prev) return false;
    const hash = await journalRowHash(prev, row.canonical);
    if (hash !== row.row_hash) return false;
    prev = row.row_hash;
  }
  return true;
}

/** Chaque ligne colle à son prev_hash stocké. Une tranche filtrée n’a pas à commencer à zéro. */
export async function journalRowsMatch(
  rows: readonly { prev_hash: string | null; row_hash: string; canonical: string }[]
) {
  for (const row of rows) {
    const hash = await journalRowHash(row.prev_hash, row.canonical);
    if (hash !== row.row_hash) return false;
  }
  return true;
}

function csvCell(value: string) {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function journalCsv(
  rows: readonly {
    occurred_at: string;
    actor: string;
    action: string;
    entity_type: string;
    entity_id: string;
    summary: string;
  }[]
) {
  const header = ["Quand", "Qui", "Action", "Entité", "Identifiant", "Résumé"];
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(
      [row.occurred_at, row.actor, row.action, row.entity_type, row.entity_id, row.summary]
        .map((cell) => csvCell(cell))
        .join(",")
    );
  }
  return `${lines.join("\n")}\n`;
}

export function auditSummary(action: JournalAction, entity: JournalEntity) {
  return `${JOURNAL_ACTION_LABELS[action]} · ${JOURNAL_ENTITY_LABELS[entity]}`;
}

export type JournalDiffLine = { key: string; label: string; before: string | null; after: string };

const DIFF_LABELS: Record<string, string> = {
  title: "Titre",
  cartes: "Cartes",
  cards: "Cartes",
  items: "Étapes",
  amount: "Montant",
  visible_to_client: "Visible au client",
  status: "Statut",
  first_name: "Prénom",
  last_name: "Nom",
  reference: "Référence",
};

function diffScalar(value: unknown, depth = 0): string {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "oui" : "non";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
      const date = new Date(value);
      if (!Number.isNaN(date.getTime())) {
        return date.toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" });
      }
    }
    return value.length > 180 ? `${value.slice(0, 180)}…` : value;
  }
  if (depth > 2) return "…";
  if (Array.isArray(value)) {
    const parts = value.slice(0, 6).map((item) => diffScalar(item, depth + 1)).filter((item) => item && item !== "—");
    return parts.join(", ") || "—";
  }
  const entries = Object.entries(value as Record<string, unknown>).slice(0, 6);
  if (!entries.length) return "—";
  return entries.map(([key, item]) => `${diffLabel(key)} ${diffScalar(item, depth + 1)}`).join(" · ");
}

function diffLabel(key: string) {
  return DIFF_LABELS[key] || key.replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase());
}

/** Ligne générique « Création · Client » sans contenu : le bruit d’un enregistrement. */
export function isEmptyGenericJournal(row: { action: string; entity_type: string; summary: string; diff?: unknown }) {
  const generic = `${JOURNAL_ACTION_LABELS[row.action as JournalAction] || ""} · ${JOURNAL_ENTITY_LABELS[row.entity_type as JournalEntity] || ""}`;
  if (row.summary.trim() !== generic) return false;
  const lines = journalDiffLines(row.diff);
  return lines.length === 0 || lines.every((line) => (line.before == null || line.before === "—") && (line.after === "—" || line.after === ""));
}

/**
 * Le diff d’une ligne, lisible : `{ champ: { avant, apres } }` devient « Champ : avant → après » ;
 * une valeur simple devient « Champ : valeur ». Le diff a déjà été masqué à l’écriture.
 */
export function journalDiffLines(diff: unknown): JournalDiffLine[] {
  if (!diff || typeof diff !== "object" || Array.isArray(diff)) return [];
  const lines: JournalDiffLine[] = [];
  for (const [key, value] of Object.entries(diff as Record<string, unknown>)) {
    if (key === "masked") continue;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const pair = value as Record<string, unknown>;
      const hasBefore = "avant" in pair || "before" in pair || "from" in pair;
      const hasAfter = "apres" in pair || "after" in pair || "to" in pair;
      if (hasBefore || hasAfter) {
        lines.push({
          key,
          label: diffLabel(key),
          before: hasBefore ? diffScalar(pair.avant ?? pair.before ?? pair.from) : null,
          after: diffScalar(pair.apres ?? pair.after ?? pair.to),
        });
        continue;
      }
    }
    lines.push({ key, label: diffLabel(key), before: null, after: diffScalar(value) });
  }
  return lines.slice(0, 12);
}
