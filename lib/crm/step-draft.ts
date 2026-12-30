/** Identifiant d’une étape pas encore écrite en base. */
export const DRAFT_STEP_PREFIX = "draft:";

export type StepSnapshot = {
  id: string;
  kind: string;
  title: string;
  supplier: string | null;
  confirmation_ref: string | null;
  start_at: string | null;
  end_at: string | null;
  amount: number | null;
  include_in_ledger: boolean;
  visible_to_client: boolean;
  details: Record<string, unknown> | null;
};

export type StepCommitPlan = {
  pending: boolean;
  deleted: string[];
  updated: StepSnapshot[];
  created: StepSnapshot[];
  /** Ordre voulu, ids brouillon compris. Vide si l’ordre n’a pas changé. */
  order: string[];
};

export function isDraftStepId(id: string) {
  return id.startsWith(DRAFT_STEP_PREFIX);
}

/** Carte à forcer après un refus. Une nouvelle carte n’a pas encore d’id serveur : l’éditeur peut déjà être fermé. */
export function duplicateForceTarget(carteForce: string | null | undefined, editingId: string | null | undefined) {
  const forced = (carteForce || "").trim();
  if (forced) return forced;
  if (editingId && editingId !== "new") return editingId;
  return null;
}

function money(value: number | null | undefined) {
  if (value == null) return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100) / 100;
}

function text(value: string | null | undefined) {
  const trimmed = (value || "").trim();
  return trimmed || null;
}

/** Minuit UTC et une date seule sont le même jour. Le fuseau collé au timestamptz ne compte pas. */
export function stampKey(value: string | null | undefined) {
  const raw = (value || "").trim();
  if (!raw) return null;
  const date = raw.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return raw;
  const time = raw.match(/[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!time || (time[1] === "00" && time[2] === "00" && (!time[3] || time[3] === "00"))) return date;
  return `${date}T${time[1]}:${time[2]}:${time[3] || "00"}`;
}

function stableDetails(value: unknown): string {
  if (value == null) return "null";
  if (Array.isArray(value)) return `[${value.map((item) => stableDetails(item)).join(",")}]`;
  if (typeof value === "object") {
    const row = value as Record<string, unknown>;
    return `{${Object.keys(row)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableDetails(row[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function sameStep(left: StepSnapshot, right: StepSnapshot) {
  return (
    left.kind === right.kind &&
    left.title.trim() === right.title.trim() &&
    text(left.supplier) === text(right.supplier) &&
    text(left.confirmation_ref) === text(right.confirmation_ref) &&
    stampKey(left.start_at) === stampKey(right.start_at) &&
    stampKey(left.end_at) === stampKey(right.end_at) &&
    money(left.amount) === money(right.amount) &&
    Boolean(left.include_in_ledger) === Boolean(right.include_in_ledger) &&
    Boolean(left.visible_to_client) === Boolean(right.visible_to_client) &&
    stableDetails(left.details || {}) === stableDetails(right.details || {})
  );
}

/**
 * Ce qui doit partir en base quand le séjour est enregistré.
 * Tant que ce plan est vide, une suppression ou une modification d’étape n’a pas lieu.
 */
export function stepCommitPlan(server: StepSnapshot[], local: StepSnapshot[]): StepCommitPlan {
  const serverById = new Map(server.map((step) => [step.id, step]));
  const localIds = new Set(local.map((step) => step.id));
  const serverIds = new Set(server.map((step) => step.id));
  const deleted = server.filter((step) => !localIds.has(step.id) && !isDraftStepId(step.id)).map((step) => step.id);
  const created = local.filter((step) => isDraftStepId(step.id) && !serverIds.has(step.id));
  const updated = local.filter((step) => {
    if (isDraftStepId(step.id)) return false;
    const previous = serverById.get(step.id);
    if (!previous) return false;
    return !sameStep(previous, step);
  });
  const orderChanged = server.map((step) => step.id).join("\0") !== local.map((step) => step.id).join("\0");
  const pending = deleted.length > 0 || updated.length > 0 || created.length > 0 || orderChanged;
  return {
    pending,
    deleted,
    updated,
    created,
    order: orderChanged ? local.map((step) => step.id) : [],
  };
}
