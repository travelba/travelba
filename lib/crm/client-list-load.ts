import type { SupabaseClient } from "@supabase/supabase-js";
import { type ClientFilter, type ClientSort } from "./admin-list";
import { clientDebt, shapeClients } from "./client-list";
import { customerSearchBlob } from "./directory-search";
import { CUSTOMER_LIST_SELECT, type CustomerListRow } from "./customer-search";

export type ShapedCustomer = CustomerListRow & {
  whatsapp_opt_in_at?: string | null;
  whatsapp_opt_out_at?: string | null;
};

type BalanceRow = { customer_id: string; balance: number | string | null; currency: string | null };

const POOL = 2000;

/**
 * Liste clients filtrée et triée, plafonnée. Sert l’écran (tri et filtres nouveaux) et l’export CSV.
 */
export async function loadShapedClients(
  supabase: SupabaseClient,
  input: { q: string; filter: ClientFilter | null; sort: ClientSort }
) {
  const listed = await supabase
    .from("crm_customers")
    .select(`${CUSTOMER_LIST_SELECT}, whatsapp_opt_in_at, whatsapp_opt_out_at`)
    .limit(POOL);
  if (listed.error) throw listed.error;
  const pool = (listed.data || []) as ShapedCustomer[];
  const [balances, stays, companies, companions] = await Promise.all([
    supabase.from("crm_customer_balances").select("customer_id, balance, currency").limit(POOL),
    supabase.from("crm_bookings").select("customer_id, start_date").limit(8000),
    input.q
      ? supabase.from("crm_billing_companies").select("customer_id, company_name").limit(POOL)
      : Promise.resolve({ data: [] as { customer_id: string; company_name: string | null }[], error: null }),
    input.q
      ? supabase.from("crm_travel_companions").select("customer_id, first_name, last_name, usage_name").limit(POOL)
      : Promise.resolve({
          data: [] as { customer_id: string; first_name: string | null; last_name: string | null; usage_name: string | null }[],
          error: null,
        }),
  ]);
  if (balances.error) throw balances.error;
  if (stays.error) throw stays.error;
  const balanceRows = (balances.data || []) as BalanceRow[];
  const debtorIds = new Set<string>();
  const debt = new Map<string, number>();
  const byCustomer = new Map<string, BalanceRow[]>();
  for (const row of balanceRows) {
    if (!row.customer_id) continue;
    const list = byCustomer.get(row.customer_id) || [];
    list.push(row);
    byCustomer.set(row.customer_id, list);
    if ((Number(row.balance) || 0) < 0) debtorIds.add(row.customer_id);
  }
  for (const [id, rows] of byCustomer) debt.set(id, clientDebt(rows));
  const dossierIds = new Set<string>();
  const lastStay = new Map<string, string>();
  for (const row of (stays.data || []) as { customer_id: string | null; start_date: string | null }[]) {
    if (!row.customer_id) continue;
    dossierIds.add(row.customer_id);
    const day = (row.start_date || "").slice(0, 10);
    if (day && day > (lastStay.get(row.customer_id) || "")) lastStay.set(row.customer_id, day);
  }
  const companyNames = new Map<string, string[]>();
  for (const company of (companies.data || []) as { customer_id: string; company_name: string | null }[]) {
    const name = (company.company_name || "").trim();
    if (!name) continue;
    const list = companyNames.get(company.customer_id) || [];
    list.push(name);
    companyNames.set(company.customer_id, list);
  }
  const people = new Map<string, string[]>();
  for (const person of (companions.data || []) as {
    customer_id: string;
    first_name: string | null;
    last_name: string | null;
    usage_name: string | null;
  }[]) {
    const name = [person.first_name, person.last_name, person.usage_name].filter(Boolean).join(" ");
    if (!name) continue;
    const list = people.get(person.customer_id) || [];
    list.push(name);
    people.set(person.customer_id, list);
  }
  const rows = shapeClients(pool, {
    q: input.q,
    filter: input.filter === "echeance" ? null : input.filter,
    sort: input.sort,
    debtorIds,
    dossierIds,
    lastStay,
    debt,
    searchBlob: (row) =>
      customerSearchBlob({
        ...row,
        companies: companyNames.get(row.id),
        people: people.get(row.id),
      }),
  });
  return { rows, balances: balanceRows, dossierIds, lastStay };
}
