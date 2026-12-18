import type { SupabaseClient } from "@supabase/supabase-js";
import { formatSiretInput } from "./billing";
import { scanDirectory } from "./directory-search-run";
import { loadStaffNames } from "./dossier-responsables";
import { shownPersonName } from "./identity";
import { formatDateRangeShort } from "./money";
import { staffGivenName } from "./staff-name";
import { fold } from "./text";

/** Même délai que les champs ville et société (`PlaceField`, `CompanyLookup`). */
export const OMNIBAR_DEBOUNCE_MS = 280;
export const OMNIBAR_MIN_CHARS = 2;
export const OMNIBAR_LIMIT = 5;

export const OMNIBAR_GROUPS = [
  { id: "clients", label: "Clients" },
  { id: "dossiers", label: "Dossiers" },
  { id: "voyageurs", label: "Voyageurs" },
  { id: "hotels", label: "Hôtels" },
] as const;

/** Au-delà, la fonction SQL laisse la place à une lecture indexée. Le premier appel ne reste pas à 3 s. */
export const OMNIBAR_RPC_BUDGET_MS = 1_200;

export type OmnibarGroupId = (typeof OMNIBAR_GROUPS)[number]["id"];

export type OmnibarHit = {
  id: string;
  group: OmnibarGroupId;
  href: string;
  title: string;
  subtitle: string;
};

export type OmnibarPayload = Record<OmnibarGroupId, OmnibarHit[]>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Même repli que `crm_private.fold_search` : minuscules, sans accent, ponctuation en espace,
 * puis la forme collée (« TB-2026-0088 » → « tb 2026 0088 tb20260088 »).
 */
export function foldSearch(value: string | null | undefined) {
  const prepared = (value || "")
    .replaceAll("Œ", "oe")
    .replaceAll("œ", "oe")
    .replaceAll("Æ", "ae")
    .replaceAll("æ", "ae");
  const folded = fold(prepared);
  const spaced = folded.replace(/[^a-z0-9]+/g, " ").trim();
  const compact = spaced.replace(/ /g, "");
  if (!spaced) return "";
  return `${spaced} ${compact}`;
}

/** Texte envoyé à la fonction SQL, ou vide sous deux signes utiles. */
export function omnibarNeedle(query: string | null | undefined) {
  const trimmed = (query || "").trim().slice(0, 80);
  const compact = foldSearch(trimmed).split(" ").at(-1) || "";
  return compact.length >= OMNIBAR_MIN_CHARS ? trimmed : "";
}

export function emptyOmnibar(): OmnibarPayload {
  return { clients: [], dossiers: [], voyageurs: [], hotels: [] };
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function uuid(value: unknown) {
  const id = text(value);
  return UUID.test(id) ? id : "";
}

function clientSubtitle(company: string, siret: string) {
  const parts = [company, siret ? `SIRET ${formatSiretInput(siret)}` : ""].filter(Boolean);
  return parts.join(" · ") || "Client";
}

function dossierSubtitle(row: {
  title: string;
  destination: string;
  start_date: string;
  end_date: string;
  archived: boolean;
}) {
  const destination =
    row.destination && fold(row.destination) !== fold(row.title) ? row.destination : "";
  const dates =
    row.start_date || row.end_date ? formatDateRangeShort(row.start_date, row.end_date) : "";
  return [destination, dates, row.archived ? "Archivée" : ""].filter(Boolean).join(" · ");
}

function asRows(value: unknown) {
  return Array.isArray(value) ? value : [];
}

/** Met en forme la réponse SQL : libellés, liens admin, plafond par groupe. */
export function shapeOmnibar(data: unknown, limit = OMNIBAR_LIMIT): OmnibarPayload {
  const cap = Math.min(50, Math.max(1, limit));
  const source = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const clients: OmnibarHit[] = [];
  for (const raw of asRows(source.clients)) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const id = uuid(row.id);
    if (!id) continue;
    const person = shownPersonName({
      first_name: text(row.first_name),
      last_name: text(row.last_name),
    });
    clients.push({
      id,
      group: "clients",
      href: `/admin/clients/${id}`,
      title: person || "Client",
      subtitle: clientSubtitle(text(row.company_name), text(row.siret)),
    });
    if (clients.length >= cap) break;
  }

  const dossiers: OmnibarHit[] = [];
  for (const raw of asRows(source.dossiers)) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const id = uuid(row.id);
    if (!id) continue;
    const reference = text(row.reference);
    const title = text(row.title);
    const destination = text(row.destination);
    const headline = title || destination || "Dossier";
    dossiers.push({
      id,
      group: "dossiers",
      href: `/admin/reservations/${id}`,
      title: reference ? `${reference} · ${headline}` : headline,
      subtitle: dossierSubtitle({
        title,
        destination,
        start_date: text(row.start_date),
        end_date: text(row.end_date),
        archived: Boolean(row.archived_at),
      }),
    });
    if (dossiers.length >= cap) break;
  }

  const voyageurs: OmnibarHit[] = [];
  for (const raw of asRows(source.voyageurs)) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const id = uuid(row.id);
    const customerId = uuid(row.customer_id);
    const bookingId = uuid(row.booking_id);
    const sourceKind = text(row.source);
    const href =
      sourceKind === "companion" && customerId
        ? `/admin/clients/${customerId}#accompagnateurs`
        : bookingId
          ? `/admin/reservations/${bookingId}`
          : customerId
            ? `/admin/clients/${customerId}#accompagnateurs`
            : "";
    if (!id || !href) continue;
    const person = shownPersonName({
      first_name: text(row.first_name),
      last_name: text(row.last_name),
    });
    if (!person) continue;
    const relationship = text(row.relationship);
    const context = text(row.context);
    const bookingTitle = text(row.booking_title);
    const reference = text(row.reference);
    const subtitle =
      sourceKind === "traveler"
        ? [reference, bookingTitle].filter(Boolean).join(" · ") || "Voyageur"
        : [relationship || "Voyageur", context].filter(Boolean).join(" · ");
    voyageurs.push({
      id,
      group: "voyageurs",
      href,
      title: person,
      subtitle,
    });
    if (voyageurs.length >= cap) break;
  }

  const hotels = omnibarHotelHits(hotelSources(asRows(source.hotels)), cap);

  return { clients, dossiers, voyageurs, hotels };
}

export type OmnibarHotelSource = {
  id: string;
  name: string;
  city?: string;
  bookingId?: string;
  reference?: string;
  kind: "dossier" | "annuaire";
};

function hotelSources(rows: unknown[]): OmnibarHotelSource[] {
  const sources: OmnibarHotelSource[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const name = text(row.name) || text(row.title) || text(row.hotel_name);
    const id = text(row.id) || (row.le_hotel_id != null ? `le-${row.le_hotel_id}` : "");
    if (!name || !id) continue;
    const bookingId = uuid(row.booking_id) || uuid(row.bookingId);
    sources.push({
      id,
      name,
      city: text(row.city),
      bookingId,
      reference: text(row.reference),
      kind: bookingId || text(row.kind) === "dossier" ? "dossier" : "annuaire",
    });
  }
  return sources;
}

/** Dossier d’abord. Le même nom d’annuaire ne revient pas à côté. */
export function omnibarHotelHits(rows: OmnibarHotelSource[], limit = OMNIBAR_LIMIT): OmnibarHit[] {
  const ordered = [...rows].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "dossier" ? -1 : 1));
  const seen = new Set<string>();
  const hits: OmnibarHit[] = [];
  const cap = Math.min(50, Math.max(1, limit));
  for (const row of ordered) {
    const name = row.name.trim();
    if (!name) continue;
    const key = fold(name);
    if (seen.has(key)) continue;
    seen.add(key);
    const href = row.bookingId
      ? `/admin/reservations/${row.bookingId}?tab=voyage`
      : `/admin/reservations?q=${encodeURIComponent(name)}`;
    if (!isAdminHref(href)) continue;
    const place = (row.city || "").trim();
    const subtitle =
      row.kind === "dossier"
        ? [row.reference, place, "Dossier"].filter(Boolean).join(" · ")
        : [place, "Annuaire"].filter(Boolean).join(" · ");
    hits.push({ id: row.id, group: "hotels", href, title: name, subtitle });
    if (hits.length >= cap) break;
  }
  return hits;
}

export function raceOmnibarRpc<T>(rpc: Promise<T>, budget: Promise<void>) {
  return Promise.race([
    rpc.then((result) => ({ late: false as const, result })),
    budget.then(() => ({ late: true as const, result: null as T | null })),
  ]);
}

function isAdminHref(value: string) {
  return value.startsWith("/admin/") && !value.includes("://") && !value.includes("\\");
}

/** Réponse JSON du endpoint : on ne garde qu’un lien interne d’admin. */
export function readOmnibarPayload(data: unknown): OmnibarPayload {
  const source = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const group = (id: OmnibarGroupId): OmnibarHit[] => {
    const rows = Array.isArray(source[id]) ? source[id] : [];
    const hits: OmnibarHit[] = [];
    for (const item of rows) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const href = typeof row.href === "string" ? row.href : "";
      const title = typeof row.title === "string" ? row.title.trim() : "";
      const idValue = typeof row.id === "string" ? row.id : "";
      if (!idValue || !title || !isAdminHref(href)) continue;
      hits.push({
        id: idValue,
        group: id,
        href,
        title,
        subtitle: typeof row.subtitle === "string" ? row.subtitle : "",
      });
      if (hits.length >= OMNIBAR_LIMIT) break;
    }
    return hits;
  };
  return {
    clients: group("clients"),
    dossiers: group("dossiers"),
    voyageurs: group("voyageurs"),
    hotels: group("hotels"),
  };
}

export function flattenOmnibar(payload: OmnibarPayload) {
  return OMNIBAR_GROUPS.flatMap((group) => payload[group.id]);
}

export function omnibarCount(payload: OmnibarPayload) {
  return flattenOmnibar(payload).length;
}

export type OmnibarKeyAction =
  | { type: "move"; index: number }
  | { type: "pick"; index: number }
  | { type: "submit" }
  | { type: "close" }
  | { type: "noop" };

/** Flèches, Entrée, Échap. Entrée sans ligne active laisse la recherche complète. */
export function omnibarOnKey(
  key: string,
  state: { open: boolean; count: number; index: number }
): OmnibarKeyAction {
  const { open, count, index } = state;
  if (key === "ArrowDown" && count > 0) {
    const next = !open || index < 0 ? 0 : (index + 1) % count;
    return { type: "move", index: next };
  }
  if (key === "ArrowUp" && count > 0) {
    const next = !open || index < 0 ? count - 1 : (index - 1 + count) % count;
    return { type: "move", index: next };
  }
  if (key === "Enter") {
    if (open && index >= 0 && index < count) return { type: "pick", index };
    return { type: "submit" };
  }
  if (key === "Escape") return open ? { type: "close" } : { type: "noop" };
  return { type: "noop" };
}

type OmnibarRpc = {
  rpc: (
    fn: "crm_omnibar_suggest",
    args: { q: string }
  ) => PromiseLike<{ data: unknown; error: { message?: string | null; code?: string | null } | null }>;
  from?: (table: string) => {
    select: (columns: string) => OmnibarQuery;
  };
};

type OmnibarQuery = PromiseLike<{ data: unknown; error: { message?: string | null } | null }> & {
  eq?: (column: string, value: string) => OmnibarQuery;
  ilike?: (column: string, pattern: string) => OmnibarQuery;
  in?: (column: string, values: string[]) => OmnibarQuery;
  limit?: (count: number) => OmnibarQuery;
};

/** La migration `20261119143000_omnibar_rank` marque la réponse. Sans ça, l’ancienne fonction coupait à cinq noms. */
export function omnibarIsRanked(data: unknown) {
  return Boolean(data && typeof data === "object" && (data as { v?: unknown }).v === 2);
}

/**
 * Suggestions de la barre. La fonction v2 classe (mot entier, préfixe, fragment).
 * Tant qu’elle n’est pas en base, le même classement est fait sur les fiches lues.
 */
function likeToken(value: string) {
  return value.replace(/[%_,.()]/g, " ").trim().slice(0, 40);
}

async function readHotelRows(
  supabase: OmnibarRpc,
  table: string,
  columns: string,
  refine: (query: OmnibarQuery) => OmnibarQuery
) {
  if (typeof supabase.from !== "function") return [];
  try {
    let query = supabase.from(table).select(columns);
    query = refine(query);
    const { data, error } = await query;
    if (error || !Array.isArray(data)) return [];
    return data;
  } catch {
    return [];
  }
}

function withFilter(query: OmnibarQuery, kind: "eq" | "ilike", column: string, value: string) {
  const fn = query[kind];
  if (typeof fn !== "function") return query;
  return fn.call(query, column, value);
}

/** Annuaire Little Emperors et hôtels déjà posés sur un dossier. */
export async function searchOmnibarHotels(supabase: OmnibarRpc, query: string, limit = OMNIBAR_LIMIT) {
  const token = likeToken(query);
  if (token.length < OMNIBAR_MIN_CHARS) return [] as OmnibarHit[];
  const pattern = `%${token}%`;
  const stays = await readHotelRows(
    supabase,
    "crm_booking_items",
    "id, title, booking_id, start_at",
    (row) => {
      let next = withFilter(row, "eq", "kind", "hotel");
      next = withFilter(next, "ilike", "title", pattern);
      return typeof next.limit === "function" ? next.limit(limit) : next;
    }
  );
  const bookingIds = [...new Set(stays.map((row) => text((row as { booking_id?: unknown }).booking_id)).filter((id) => UUID.test(id)))];
  const bookings = bookingIds.length
    ? await readHotelRows(supabase, "crm_bookings", "id, reference, destination", (row) => {
        const fn = row.in;
        const next = typeof fn === "function" ? fn.call(row, "id", bookingIds) : row;
        return next;
      })
    : [];
  const bookingById = new Map(
    (bookings as { id?: unknown; reference?: unknown; destination?: unknown }[]).map((row) => [text(row.id), row])
  );
  const directory = await readHotelRows(supabase, "crm_le_hotels", "le_hotel_id, hotel_name, city", (row) => {
    const next = withFilter(row, "ilike", "hotel_name", pattern);
    return typeof next.limit === "function" ? next.limit(limit) : next;
  });
  const profiles = await readHotelRows(supabase, "crm_hotel_profiles", "id, hotel_name, city", (row) => {
    const next = withFilter(row, "ilike", "hotel_name", pattern);
    return typeof next.limit === "function" ? next.limit(limit) : next;
  });
  const sources: OmnibarHotelSource[] = [];
  for (const raw of stays) {
    const row = raw as { id?: unknown; title?: unknown; booking_id?: unknown };
    const bookingId = text(row.booking_id);
    const booking = bookingById.get(bookingId);
    sources.push({
      id: text(row.id),
      name: text(row.title),
      city: text(booking?.destination),
      bookingId,
      reference: text(booking?.reference),
      kind: "dossier",
    });
  }
  for (const raw of directory) {
    const row = raw as { le_hotel_id?: unknown; hotel_name?: unknown; city?: unknown };
    sources.push({
      id: `le-${row.le_hotel_id}`,
      name: text(row.hotel_name),
      city: text(row.city),
      kind: "annuaire",
    });
  }
  for (const raw of profiles) {
    const row = raw as { id?: unknown; hotel_name?: unknown; city?: unknown };
    sources.push({
      id: text(row.id) || `fiche-${text(row.hotel_name)}`,
      name: text(row.hotel_name),
      city: text(row.city),
      kind: "annuaire",
    });
  }
  return omnibarHotelHits(sources, limit);
}

async function fastOmnibar(supabase: OmnibarRpc, needle: string, limit: number): Promise<OmnibarPayload> {
  const token = likeToken(needle);
  const pattern = `%${token}%`;
  const [customers, bookings, companions] = await Promise.all([
    readHotelRows(supabase, "crm_customers", "id, first_name, last_name, company_name, siret", (row) => {
      const next = withFilter(row, "ilike", "last_name", pattern);
      return typeof next.limit === "function" ? next.limit(limit) : next;
    }),
    readHotelRows(supabase, "crm_bookings", "id, reference, title, destination, start_date, end_date, archived_at", (row) => {
      const next = withFilter(row, "ilike", "title", pattern);
      return typeof next.limit === "function" ? next.limit(limit) : next;
    }),
    readHotelRows(supabase, "crm_travel_companions", "id, customer_id, first_name, last_name, relationship", (row) => {
      const next = withFilter(row, "ilike", "last_name", pattern);
      return typeof next.limit === "function" ? next.limit(limit) : next;
    }),
  ]);
  return shapeOmnibar(
    {
      clients: customers,
      dossiers: bookings,
      voyageurs: (companions as Record<string, unknown>[]).map((row) => ({ ...row, source: "companion" })),
    },
    limit
  );
}

export async function loadOmnibar(supabase: OmnibarRpc, query: string, limit = OMNIBAR_LIMIT): Promise<OmnibarPayload> {
  const needle = omnibarNeedle(query);
  if (!needle) return emptyOmnibar();
  const hotelsPromise = searchOmnibarHotels(supabase, needle, limit);
  type RpcResult = { data: unknown; error: { message?: string | null; code?: string | null } | null };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, OMNIBAR_RPC_BUDGET_MS);
  });
  const raced = await raceOmnibarRpc(
    Promise.resolve(supabase.rpc("crm_omnibar_suggest", { q: needle })) as Promise<RpcResult>,
    budget
  );
  if (timer) clearTimeout(timer);
  let base: OmnibarPayload;
  if (raced.late || !raced.result) {
    base = await fastOmnibar(supabase, needle, limit);
  } else {
    if (raced.result.error) throw raced.result.error;
    if (omnibarIsRanked(raced.result.data)) base = shapeOmnibar(raced.result.data, limit);
    else base = shapeOmnibar(await scanDirectory(supabase as unknown as SupabaseClient, needle, limit), limit);
  }
  const hotels = await hotelsPromise;
  if (!hotels.length) return base;
  return { ...base, hotels };
}

/**
 * Ajoute le prénom en charge au sous-titre des dossiers, en une lecture.
 * Un échec laisse la suggestion telle quelle : la barre ne doit pas attendre ni échouer.
 */
export async function withOmnibarCharge(supabase: SupabaseClient, payload: OmnibarPayload): Promise<OmnibarPayload> {
  if (!payload.dossiers.length) return payload;
  try {
    const { data, error } = await supabase
      .from("crm_bookings")
      .select("id, owner_staff_id")
      .in(
        "id",
        payload.dossiers.map((row) => row.id)
      );
    if (error || !data) return payload;
    const rows = data as { id: string; owner_staff_id: string | null }[];
    const names = await loadStaffNames(
      supabase,
      rows.map((row) => row.owner_staff_id)
    );
    const byId = new Map(rows.map((row) => [row.id, row.owner_staff_id]));
    return {
      ...payload,
      dossiers: payload.dossiers.map((hit) => {
        if (!byId.has(hit.id)) return hit;
        const ownerId = byId.get(hit.id);
        const full = ownerId ? names.get(ownerId) : "";
        const mark = full ? staffGivenName(full) : "À prendre";
        return { ...hit, subtitle: hit.subtitle ? `${hit.subtitle} · ${mark}` : mark };
      }),
    };
  } catch {
    return payload;
  }
}
