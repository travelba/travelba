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
  archived_at?: string | null;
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

/**
 * Même fiche, même personne, même type, même jour : une seule ligne.
 * Le compagnon n’entre pas dans la clé : un titulaire et un accompagnateur du même nom,
 * ou « Raphaël » et « Raphael », sont la même pièce. Deux accompagnateurs différents
 * restent deux lignes, à condition que leur nom soit déjà posé sur la ligne.
 */
export function identityDeadlineKey(row: IdentityDeadlineRow) {
  const type = (row.doc_type || "").trim().toLowerCase();
  const day = (row.expires_on || "").slice(0, 10);
  return [row.customer_id, type, day, foldedName(row)].join("\u0000");
}

export type DeadlinePerson = { id: string; first_name?: string | null; last_name?: string | null };

/**
 * Une pièce sans nom reprend l’accompagnateur. Sinon l’écran répète le titulaire
 * et deux voyageurs distincts ont l’air d’un doublon.
 */
export function nameDeadlinesFromCompanions<T extends IdentityDeadlineRow>(rows: T[], people: DeadlinePerson[]): T[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  return rows.map((row) => {
    if (foldedName(row) || !row.companion_id) return row;
    const person = byId.get(row.companion_id);
    if (!person || !foldedName(person)) return row;
    return { ...row, first_name: person.first_name || null, last_name: person.last_name || null };
  });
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
  const columns =
    "id, customer_id, companion_id, doc_type, expires_on, first_name, last_name, storage_path, created_at";
  const read = (select: string) =>
    supabase
      .from("crm_travel_documents")
      .select(select)
      .not("expires_on", "is", null)
      .lte("expires_on", horizon)
      .order("expires_on", { ascending: true })
      .limit(500);
  let { data, error } = await read(`${columns}, archived_at`);
  if (error && /archived_at/i.test(error.message || "")) {
    ({ data, error } = await read(columns));
  }
  if (error) return { rows: [] as IdentityDeadlineRow[], expired: [] as IdentityDeadlineRow[], upcoming: [] as IdentityDeadlineRow[], error };
  const active = ((data || []) as IdentityDeadlineRow[]).filter((row) => !row.archived_at);
  const named = await withCompanionNames(supabase, active);
  const split = splitIdentityDeadlines(named, today);
  return { ...split, error: null };
}

async function withCompanionNames(supabase: IdentityDeadlineClient, rows: IdentityDeadlineRow[]) {
  const ids = [...new Set(rows.map((row) => row.companion_id).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return rows;
  const people: DeadlinePerson[] = [];
  const reader = supabase as unknown as {
    from: (table: string) => {
      select: (columns: string) => {
        in: (column: string, values: string[]) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
      };
    };
  };
  try {
    for (let index = 0; index < ids.length; index += 100) {
      const slice = ids.slice(index, index + 100);
      const { data, error } = await reader.from("crm_travel_companions").select("id, first_name, last_name").in("id", slice);
      if (error || !data) continue;
      people.push(...(data as DeadlinePerson[]));
    }
  } catch {
    return rows;
  }
  return nameDeadlinesFromCompanions(rows, people);
}
