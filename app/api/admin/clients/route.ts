import { NextResponse } from "next/server";
import { dbError, jsonError, requireStaff } from "@/lib/crm/auth";
import {
  companiesByCustomer,
  countDossiersByCustomer,
  customerPickOr,
  CUSTOMER_PICK_SELECT,
  type PickableCustomer,
} from "@/lib/crm/customer-search";
import { readAllPages } from "@/lib/crm/postgrest-page";
import { searchPattern } from "@/lib/crm/admin-list";
import { CUSTOMER_EMAIL_COPY, customerEmailError, normalizeCustomerEmail } from "@/lib/crm/customer-email";
import { appOrigin, inviteCustomer } from "@/lib/crm/invite";
import type { CrmCustomer } from "@/lib/crm/types";

export const runtime = "nodejs";

async function pageByIds<T>(ids: string[], read: (slice: string[]) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>) {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += 80) {
    const { data, error } = await read(ids.slice(index, index + 80));
    if (error) return { rows, error };
    rows.push(...(data || []));
  }
  return { rows, error: null };
}

export async function GET(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const url = new URL(request.url);
  const pickOnly = url.searchParams.get("pick") === "1";
  if (pickOnly) {
    const q = (url.searchParams.get("q") || "").trim();
    const filter = customerPickOr(q);
    const listed = await readAllPages<PickableCustomer>((from, to) => {
      let query = auth.supabase.from("crm_customers").select(CUSTOMER_PICK_SELECT).order("last_name", { ascending: true }).order("id");
      if (filter) query = query.or(filter);
      return query.range(from, to);
    });
    if (listed.error) return dbError({ message: listed.error }, 500);
    const customers = [...listed.rows];
    const pattern = searchPattern(q);
    if (pattern) {
      const companies = await readAllPages<{ customer_id: string }>((from, to) =>
        auth.supabase
          .from("crm_billing_companies")
          .select("customer_id")
          .ilike("company_name", pattern)
          .order("id")
          .range(from, to)
      );
      if (companies.error) return dbError({ message: companies.error }, 500);
      const have = new Set(customers.map((row) => row.id));
      const missing = [...new Set(companies.rows.map((row) => row.customer_id).filter((id) => id && !have.has(id)))];
      if (missing.length) {
        const extra = await pageByIds<PickableCustomer>(missing, (slice) =>
          auth.supabase.from("crm_customers").select(CUSTOMER_PICK_SELECT).in("id", slice)
        );
        if (extra.error) return dbError(extra.error, 500);
        customers.push(...extra.rows);
      }
    }
    const ids = customers.map((row) => row.id);
    const companyRows = ids.length
      ? await pageByIds<{ customer_id: string; company_name: string | null }>(ids, (slice) =>
          auth.supabase.from("crm_billing_companies").select("customer_id, company_name").in("customer_id", slice)
        )
      : { rows: [], error: null };
    if (companyRows.error) return dbError(companyRows.error, 500);
    const byCustomer = companiesByCustomer(companyRows.rows);
    const stayRows = await readAllPages<{ customer_id: string | null }>((from, to) =>
      auth.supabase.from("crm_bookings").select("customer_id").order("id").range(from, to)
    );
    if (stayRows.error) return dbError({ message: stayRows.error }, 500);
    const dossiers = countDossiersByCustomer(stayRows.rows);
    const wanted = new Set(ids);
    return NextResponse.json({
      customers: customers.map((row) => ({
        ...row,
        companies: byCustomer.get(row.id) || [],
        dossier_count: wanted.has(row.id) ? dossiers.get(row.id) || 0 : 0,
      })),
    });
  }
  const listed = await readAllPages<CrmCustomer>((from, to) =>
    auth.supabase.from("crm_customers").select("*").order("last_name", { ascending: true }).order("id").range(from, to)
  );
  if (listed.error) return dbError({ message: listed.error }, 500);
  return NextResponse.json({ customers: listed.rows });
}

export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  const rawEmail = String(body?.email || "").trim();
  const email = rawEmail ? normalizeCustomerEmail(rawEmail) : null;
  const firstName = String(body?.first_name || "").trim();
  const lastName = String(body?.last_name || "").trim();
  if (!firstName || !lastName) return jsonError("Prénom et nom requis");
  if (email) {
    const invalid = customerEmailError(email);
    if (invalid) return jsonError(invalid);
    const { data: taken, error: takenError } = await auth.supabase
      .from("crm_customers")
      .select("id")
      .eq("email", email)
      .limit(1);
    if (takenError) return dbError(takenError, 400);
    if (taken?.length) return jsonError(CUSTOMER_EMAIL_COPY.taken);
  }
  const { data, error } = await auth.supabase
    .from("crm_customers")
    .insert({
      email,
      first_name: firstName,
      last_name: lastName,
      phone: body?.phone || null,
      language: "fr",
    })
    .select("*")
    .single();
  if (error) return dbError(error, 400);
  const customer = data as CrmCustomer;
  if (!body?.invite || !customer.email) {
    return NextResponse.json({ customer, invited: false });
  }
  try {
    const result = await inviteCustomer(customer, appOrigin(request));
    return NextResponse.json({
      customer: result.customer,
      invited: result.delivered,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invitation impossible";
    return NextResponse.json({
      customer,
      invited: false,
      inviteError: message,
    });
  }
}
