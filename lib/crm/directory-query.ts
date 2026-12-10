import { directoryTokens } from "@/lib/crm/directory-search";

type DbError = { code?: string; message?: string } | null;

export type DirectoryDb = {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: DbError }>;
  from: (table: string) => {
    select: (columns: string, options?: { count?: "exact" }) => DirectoryFilter;
  };
};

type DirectoryFilter = {
  eq: (column: string, value: unknown) => DirectoryFilter;
  ilike: (column: string, pattern: string) => DirectoryFilter;
  in: (column: string, values: string[]) => PromiseLike<{ data: unknown; error: DbError }>;
  order: (column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) => DirectoryFilter;
  range: (from: number, to: number) => PromiseLike<{ data: unknown; error: DbError; count: number | null }>;
};

export type DirectoryHit = { id: string; rank: number };

/** La fonction ou la colonne n’est pas encore en base : l’écran reprend l’ancien parcours. */
export function searchSurfaceMissing(error: DbError) {
  if (!error) return false;
  const code = error.code || "";
  const message = (error.message || "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "42703" ||
    code === "42883" ||
    message.includes("could not find the function") ||
    message.includes("search_text") ||
    message.includes("list_text") ||
    message.includes("crm_customer_directory") ||
    message.includes("crm_booking_directory")
  );
}

export function parseDirectoryPage(data: unknown): { total: number; hits: DirectoryHit[] } | null {
  if (!data || typeof data !== "object") return null;
  const body = data as { total?: unknown; rows?: unknown };
  const total = Number(body.total);
  if (!Number.isFinite(total) || !Array.isArray(body.rows)) return null;
  const hits: DirectoryHit[] = [];
  for (const item of body.rows) {
    if (!item || typeof item !== "object") continue;
    const id = String((item as { id?: unknown }).id || "");
    if (!id) continue;
    const rank = Number((item as { rank?: unknown }).rank);
    hits.push({ id, rank: Number.isFinite(rank) ? rank : 9 });
  }
  return { total, hits };
}

/** Chaque mot, dans l’ordre, sur la colonne déjà repliée. */
export function directoryIlike<T extends { ilike: (column: string, pattern: string) => T }>(query: T, column: string, q: string) {
  let next = query;
  for (const token of directoryTokens(q)) next = next.ilike(column, `%${token}%`);
  return next;
}

function orderRows<T extends { id: string }>(rows: T[], hits: DirectoryHit[]) {
  const order = new Map(hits.map((hit, index) => [hit.id, index]));
  return rows.slice().sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

async function rowsFor<T extends { id: string }>(
  supabase: DirectoryDb,
  table: string,
  columns: string,
  hits: DirectoryHit[]
) {
  if (!hits.length) return [] as T[];
  const listed = await supabase.from(table).select(columns).in(
    "id",
    hits.map((hit) => hit.id)
  );
  if (listed.error) throw listed.error;
  return orderRows((listed.data || []) as T[], hits);
}

/** Page de clients. Null si la migration n’est pas encore là. */
export async function loadCustomerDirectory<T extends { id: string }>(
  supabase: DirectoryDb,
  input: { q: string; onHold: boolean; from: number; to: number; columns: string }
): Promise<{ rows: T[]; count: number } | null> {
  const rpc = await supabase.rpc("crm_customer_directory", {
    q: input.q,
    on_hold: input.onHold,
    page_from: input.from,
    page_to: input.to,
  });
  if (!rpc.error) {
    const page = parseDirectoryPage(rpc.data);
    if (!page) return { rows: [], count: 0 };
    const rows = await rowsFor<T>(supabase, "crm_customers", input.columns, page.hits);
    return { rows, count: page.total };
  }
  if (!searchSurfaceMissing(rpc.error)) throw rpc.error;
  let query = supabase.from("crm_customers").select(input.columns, { count: "exact" });
  if (input.onHold) query = query.eq("on_hold", true);
  query = directoryIlike(query, "search_text", input.q);
  const listed = await query
    .order("last_name", { ascending: true, nullsFirst: false })
    .order("first_name", { ascending: true, nullsFirst: false })
    .order("id")
    .range(input.from, input.to);
  if (listed.error) {
    if (searchSurfaceMissing(listed.error)) return null;
    throw listed.error;
  }
  const data = (listed.data || []) as T[];
  return { rows: data, count: listed.count ?? data.length };
}

/** Page de dossiers, et le nombre encore dans l’archive. Null si la migration n’est pas encore là. */
export async function loadBookingDirectory<T extends { id: string }>(
  supabase: DirectoryDb,
  input: {
    q: string;
    archived: boolean;
    state: string | null;
    ownerId: string | null;
    unassigned: boolean;
    today: string;
    from: number;
    to: number;
    columns: string;
  }
): Promise<{ rows: T[]; count: number; archivedCount: number } | null> {
  const args = {
    q: input.q,
    archived: input.archived,
    state: input.archived ? "" : input.state || "",
    owner_id: input.ownerId,
    unassigned: input.unassigned,
    today: input.today,
    page_from: input.from,
    page_to: input.to,
  };
  const rpc = await supabase.rpc("crm_booking_directory", args);
  if (rpc.error) {
    if (!searchSurfaceMissing(rpc.error)) throw rpc.error;
    return null;
  }
  const page = parseDirectoryPage(rpc.data);
  if (!page) return { rows: [], count: 0, archivedCount: 0 };
  const rows = await rowsFor<T>(supabase, "crm_bookings", input.columns, page.hits);
  if (input.archived) return { rows, count: page.total, archivedCount: 0 };
  const archived = await supabase.rpc("crm_booking_directory", {
    ...args,
    archived: true,
    state: "",
    page_from: 0,
    page_to: -1,
  });
  if (archived.error) {
    if (searchSurfaceMissing(archived.error)) return { rows, count: page.total, archivedCount: 0 };
    throw archived.error;
  }
  return { rows, count: page.total, archivedCount: parseDirectoryPage(archived.data)?.total ?? 0 };
}
