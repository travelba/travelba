/** Pièces à échéance : déjà expirées et celles des 90 jours, sans doublon de la même personne. */

export type IdentityDeadlineRow = {
  id: string;
  customer_id: string;
  companion_id?: string | null;
  doc_type: string;
  expires_on: string | null;
  first_name?: string | null;
  last_name?: string | null;
  storage_path?: string | null;
  created_at?: string | null;
};

type DeadlineQuery = PromiseLike<{ data: unknown; error: { message?: string } | null }> & {
  not: (column: string, operator: string, value: null) => DeadlineQuery;
  lte: (column: string, value: string) => DeadlineQuery;
  order: (column: string, options?: { ascending?: boolean }) => DeadlineQuery;
  limit: (count: number) => DeadlineQuery;
};

export type IdentityDeadlineClient = {
  from: (table: string) => { select: (columns: string) => DeadlineQuery };
};

function foldedName(row: Pick<IdentityDeadlineRow, "first_name" | "last_name">) {
  return `${row.first_name || ""} ${row.last_name || ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Même fiche, même personne, même type, même date : une seule ligne. */
export function identityDeadlineKey(row: IdentityDeadlineRow) {
  return [row.customer_id, row.companion_id || "", row.doc_type, row.expires_on || "", foldedName(row)].join("\u0000");
}

function preferDeadline(next: IdentityDeadlineRow, prev: IdentityDeadlineRow) {
  const nextFile = Boolean(next.storage_path);
  const prevFile = Boolean(prev.storage_path);
  if (nextFile !== prevFile) return nextFile;
  return (next.created_at || "") > (prev.created_at || "");
}

export function dedupeIdentityDeadlines<T extends IdentityDeadlineRow>(rows: T[]): T[] {
  const kept = new Map<string, T>();
  for (const row of rows) {
    if (!row.id || !row.customer_id || !row.expires_on || !row.doc_type) continue;
    const key = identityDeadlineKey(row);
    const prev = kept.get(key);
    if (!prev || preferDeadline(row, prev)) kept.set(key, row);
  }
  return [...kept.values()].sort((a, b) => (a.expires_on || "").localeCompare(b.expires_on || "") || a.id.localeCompare(b.id));
}

export function splitIdentityDeadlines<T extends IdentityDeadlineRow>(rows: T[], today: string) {
  const unique = dedupeIdentityDeadlines(rows);
  return {
    rows: unique,
    expired: unique.filter((row) => (row.expires_on || "") < today),
    upcoming: unique.filter((row) => (row.expires_on || "") >= today),
  };
}

/** Nom porté par la pièce. Le nom de la fiche ne sert que s’il manque. */
export function identityHolderLabel(
  row: Pick<IdentityDeadlineRow, "first_name" | "last_name">,
  customerName: string
) {
  const own = [row.first_name, row.last_name]
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(" ");
  return own || customerName || "Client";
}

/** Même lecture pour la pastille et la liste. Le compteur SQL des 90 jours seuls n’est plus la source. */
export async function loadIdentityDeadlines(supabase: IdentityDeadlineClient, today: string, horizon: string) {
  const { data, error } = await supabase
    .from("crm_travel_documents")
    .select("id, customer_id, companion_id, doc_type, expires_on, first_name, last_name, storage_path, created_at")
    .not("expires_on", "is", null)
    .lte("expires_on", horizon)
    .order("expires_on", { ascending: true })
    .limit(500);
  if (error) return { rows: [] as IdentityDeadlineRow[], expired: [] as IdentityDeadlineRow[], upcoming: [] as IdentityDeadlineRow[], error };
  const split = splitIdentityDeadlines((data || []) as IdentityDeadlineRow[], today);
  return { ...split, error: null };
}
