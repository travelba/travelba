import { joinOrFilters, orSearchFilter, phoneSearchFilter, searchPattern } from "./admin-list";
import { attachSearchFold } from "./attach-search";
import { customerSearchBlob, directoryRank, sortByDirectoryRank } from "./directory-search";
import { formatDateFr } from "./dates";
import { normalizeGivenNames } from "./identity";
import { customerFullName, type CrmCustomer } from "./types";

export type PickableCustomer = Pick<
  CrmCustomer,
  "id" | "first_name" | "last_name" | "company_name" | "email" | "phone"
> &
  Partial<Pick<CrmCustomer, "usage_name" | "company_role" | "billing_parent_id" | "birth_date">> & {
    /** Autres sociétés de la fiche, en plus de `company_name`. */
    companies?: string[] | null;
    /** Dossiers dont cette fiche est le client. Absent : pas encore compté. */
    dossier_count?: number | null;
  };

/** Colonnes du sélecteur — pas de `select("*")` (IBAN, adresse, etc.). */
export const CUSTOMER_PICK_SELECT =
  "id, first_name, last_name, usage_name, company_name, email, phone, birth_date, company_role, billing_parent_id";

/** Ligne de la liste Clients : ce que la table affiche, rien de plus (A-06). */
export type CustomerListRow = PickableCustomer & Pick<CrmCustomer, "on_hold" | "created_at">;

export const CUSTOMER_LIST_SELECT = `${CUSTOMER_PICK_SELECT}, on_hold, created_at`;

/** Juste le nom : listes et grand livre. */
export type CustomerNameRow = Pick<CrmCustomer, "id" | "first_name" | "last_name">;

export const CUSTOMER_NAME_SELECT = "id, first_name, last_name";

/** Plafond d’un écran qui charge encore sa liste d’un coup (boîte fournisseurs). Le sélecteur interroge `q`. */
export const CUSTOMER_PICK_LIMIT = 300;

/** Filtre PostgREST du sélecteur. Vide : toute la liste, paginée par l’appelant. */
export function customerPickOr(query: string) {
  const pattern = searchPattern(query);
  const text = pattern
    ? orSearchFilter(pattern, ["first_name", "last_name", "usage_name", "company_name", "email"])
    : "";
  return joinOrFilters(text, phoneSearchFilter(query, ["phone", "phone_secondary"]));
}

/** Annuaire : nom de famille d’abord, pour que la liste se lise de A à Z. */
export function customerDirectoryName(c: Pick<CrmCustomer, "first_name" | "last_name">) {
  const last = (c.last_name || "").trim();
  const first = normalizeGivenNames(c.first_name) || "";
  return [last, first].filter(Boolean).join(" ") || "Client";
}

export function customerPickLabel(c: PickableCustomer) {
  const name = customerFullName(c);
  const company = c.company_name?.trim() || "";
  const extra = (c.companies || []).find((item) => item.trim() && attachSearchFold(item) !== attachSearchFold(company));
  const shown = [company, extra?.trim()].filter(Boolean).join(" · ");
  return shown ? `${name} · ${shown}` : name;
}

/** Sociétés de facturation, groupées par client, sans doublon de nom. */
export function companiesByCustomer(rows: { customer_id: string; company_name: string | null }[]) {
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const name = (row.company_name || "").trim();
    const key = attachSearchFold(name);
    if (!name || !key) continue;
    const list = map.get(row.customer_id) || [];
    if (list.some((item) => attachSearchFold(item) === key)) continue;
    list.push(name);
    map.set(row.customer_id, list);
  }
  return map;
}

export function countDossiersByCustomer(rows: { customer_id?: string | null }[]) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const id = row.customer_id;
    if (!id) continue;
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}

export function dossierCountLabel(count: number) {
  return `${count} dossier${count > 1 ? "s" : ""}`;
}

/** E-mail, téléphone, société, naissance et nombre de dossiers : deux homonymes ne se confondent pas. */
export function customerPickDetail(c: PickableCustomer) {
  const companies = [c.company_name, ...(c.companies || [])]
    .map((name) => (name || "").trim())
    .filter(Boolean);
  const unique: string[] = [];
  for (const name of companies) {
    if (unique.some((item) => attachSearchFold(item) === attachSearchFold(name))) continue;
    unique.push(name);
  }
  const birth = c.birth_date ? `né(e) le ${formatDateFr(c.birth_date)}` : "";
  const dossiers = typeof c.dossier_count === "number" ? dossierCountLabel(c.dossier_count) : "";
  const role = c.company_role === "admin" ? "admin société" : c.company_role === "spouse_admin" ? "conjoint admin" : c.company_role === "member" ? "rattaché" : "";
  return [c.email, c.phone, unique.join(", "), birth, dossiers, role].filter(Boolean).join(" · ") || "—";
}

export function customerRoleSuffix(c: PickableCustomer) {
  if (c.company_role === "member") return " · rattaché";
  if (c.company_role === "admin") return " · admin société";
  if (c.company_role === "spouse_admin") return " · conjoint admin";
  return "";
}

export function customerTravelerPickLabel(c: PickableCustomer) {
  return `${customerFullName(c)} — ${c.email || "—"}${customerRoleSuffix(c)}`;
}

export function customerBillingPickLabel(c: PickableCustomer) {
  const company = c.company_name?.trim();
  return `${customerFullName(c)}${company ? ` · ${company}` : ""}${customerRoleSuffix(c)}`;
}

export function customerMatchesQuery(c: PickableCustomer, query: string) {
  const trimmed = query.trim();
  if (!trimmed) return true;
  return directoryRank(query, customerSearchBlob(c)) != null;
}

/** Propositions d’abord, puis le reste filtré par nom / société / e-mail / téléphone. */
export function filterCustomersForPick(
  customers: PickableCustomer[],
  query: string,
  suggestedIds: string[] = []
): { suggested: PickableCustomer[]; rest: PickableCustomer[] } {
  const filtered = customers.filter((c) => customerMatchesQuery(c, query));
  const byId = new Map(filtered.map((c) => [c.id, c]));
  const suggested: PickableCustomer[] = [];
  const seen = new Set<string>();
  for (const id of suggestedIds) {
    const hit = byId.get(id);
    if (hit) {
      suggested.push(hit);
      seen.add(hit.id);
    }
  }
  return {
    suggested,
    rest: sortByDirectoryRank(
      filtered.filter((c) => !seen.has(c.id)),
      query,
      customerSearchBlob
    ),
  };
}
