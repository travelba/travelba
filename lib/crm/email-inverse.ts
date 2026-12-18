/**
 * Inverse d’un import d’après la coupure.
 * Stocké dans `warnings` et dans `crm_audit_events`. Aucune colonne nouvelle.
 * Pas de limite de temps : l’agence revient en arrière tant que la carte n’a pas bougé.
 */

export const INVERSE_FILE = "inverses";
export const INVERSE_VERSION = 1;

export type InverseAction = "create_item" | "merge_item" | "attach_document" | "cancel_item";

export type InverseSnapshot = {
  title?: string | null;
  supplier?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  amount?: number | null;
  lifecycle?: string | null;
  visible_to_client?: boolean | null;
  include_in_ledger?: boolean | null;
  client_hidden?: boolean | null;
  booking_item_id?: string | null;
};

export type ImportInverse = {
  version: 1;
  id: string;
  action: InverseAction;
  at: string;
  booking_id: string;
  item_id: string | null;
  document_id: string | null;
  avant: InverseSnapshot | null;
  apres: InverseSnapshot | null;
  annule_le?: string | null;
};

const ACTIONS = new Set<InverseAction>(["create_item", "merge_item", "attach_document", "cancel_item"]);

const FIELD_LABEL: Record<string, string> = {
  title: "titre",
  supplier: "fournisseur",
  confirmation_ref: "référence",
  start_at: "départ",
  end_at: "arrivée",
  amount: "prix de vente",
  lifecycle: "statut",
  visible_to_client: "visibilité",
  include_in_ledger: "transactions",
  client_hidden: "masquage",
  booking_item_id: "pièce",
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function money(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function itemSnapshot(row: {
  title?: string | null;
  supplier?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  amount?: number | string | null;
  lifecycle?: string | null;
  visible_to_client?: boolean | null;
  include_in_ledger?: boolean | null;
  details?: Record<string, unknown> | null;
  booking_item_id?: string | null;
}): InverseSnapshot {
  const details = row.details || {};
  return {
    title: text(row.title) || null,
    supplier: text(row.supplier) || null,
    confirmation_ref: text(row.confirmation_ref) || null,
    start_at: text(row.start_at) || null,
    end_at: text(row.end_at) || null,
    amount: money(row.amount),
    lifecycle: text(row.lifecycle) || "active",
    visible_to_client: row.visible_to_client === true,
    include_in_ledger: row.include_in_ledger !== false,
    client_hidden: details.client_hidden === true,
    booking_item_id: text(row.booking_item_id) || null,
  };
}

function same(left: unknown, right: unknown) {
  if (typeof left === "number" || typeof right === "number") return money(left) === money(right);
  if (typeof left === "boolean" || typeof right === "boolean") return Boolean(left) === Boolean(right);
  return text(left) === text(right);
}

export function snapshotDrift(expected: InverseSnapshot | null, current: InverseSnapshot | null) {
  if (!expected || !current) return ["carte"];
  const fields = Object.keys(FIELD_LABEL);
  return fields.filter((key) => !same(expected[key as keyof InverseSnapshot], current[key as keyof InverseSnapshot]));
}

function frenchList(labels: string[]) {
  if (labels.length <= 1) return labels[0] || "un champ";
  return `${labels.slice(0, -1).join(", ")} et ${labels[labels.length - 1]}`;
}

export function driftMessage(fields: string[]) {
  const labels = fields.map((field) => FIELD_LABEL[field] || field);
  const noun = labels.length > 1 ? "ont été modifiés" : "a été modifié";
  return `Le ${frenchList(labels)} ${noun} par l’agence. Rien n’est écrasé.`;
}

function asInverse(value: unknown): ImportInverse | null {
  if (!value || typeof value !== "object") return null;
  const row = value as ImportInverse;
  if (row.version !== INVERSE_VERSION || !ACTIONS.has(row.action) || !text(row.id) || !text(row.booking_id)) return null;
  return row;
}

export function readInverses(warnings: unknown): ImportInverse[] {
  if (!Array.isArray(warnings)) return [];
  const entry = warnings.find(
    (row) => row && typeof row === "object" && (row as { file?: string }).file === INVERSE_FILE
  ) as { message?: string } | undefined;
  if (!entry || typeof entry.message !== "string") return [];
  try {
    const parsed = JSON.parse(entry.message) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map(asInverse).filter((row): row is ImportInverse => Boolean(row));
  } catch {
    return [];
  }
}

export function openInverses(warnings: unknown) {
  return readInverses(warnings).filter((row) => !row.annule_le);
}

export function withInverses(warnings: unknown, additions: ImportInverse[]) {
  const next = (Array.isArray(warnings) ? warnings : []).filter(
    (row) => row && typeof row === "object" && (row as { file?: string }).file !== INVERSE_FILE
  );
  const merged = [...readInverses(warnings), ...additions];
  if (merged.length) next.push({ file: INVERSE_FILE, message: JSON.stringify(merged) });
  return next;
}

export function closeInverse(warnings: unknown, id: string, at: string) {
  const rows = readInverses(warnings).map((row) => (row.id === id ? { ...row, annule_le: at } : row));
  return withInverses(
    (Array.isArray(warnings) ? warnings : []).filter(
      (row) => row && typeof row === "object" && (row as { file?: string }).file !== INVERSE_FILE
    ),
    rows
  );
}

/**
 * Vrai seulement si l’état actuel est encore celui de l’import.
 * L’heure de l’import n’entre pas dans la décision.
 */
export function planRevert(inverse: ImportInverse, current: InverseSnapshot | null): { ok: true } | { ok: false; message: string } {
  if (inverse.annule_le) return { ok: false, message: "Ce geste a déjà été annulé." };
  if (!current) return { ok: false, message: "La carte n’est plus sur le dossier. Rien n’est écrasé." };
  const drift = snapshotDrift(inverse.apres, current);
  if (drift.length) return { ok: false, message: driftMessage(drift) };
  return { ok: true };
}

export function latestOpenInverse(warnings: unknown) {
  const open = openInverses(warnings);
  return open.length ? open[open.length - 1] : null;
}
