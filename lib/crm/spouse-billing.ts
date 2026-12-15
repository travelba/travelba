import type { SupabaseClient } from "@supabase/supabase-js";
import { syncInheritedAgencyFees } from "./bookings";
import { readBillingCompanies, saveCustomerBillingCompanies, type BillingCompanyInput } from "./billing-companies";
import { twinIdsOf } from "./customer-twins";
import { spouseBillingWrite } from "./spouse-admin";
import { applyCustomerZeroFees } from "./zero-fees";

const BILLING_KEYS = ["zero_fees", "agency_fee_rate", "company_role", "billing_parent_id", "iban"] as const;

export function patchTouchesSpouseBilling(patch: Record<string, unknown>, companies: boolean) {
  if (companies) return true;
  return BILLING_KEYS.some((key) => key in patch);
}

function columnMissing(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  return error.code === "42703" || error.code === "PGRST204";
}

/**
 * Recopie le principe de facturation sur les fiches liées.
 * Taux, zéro frais, payeur, société, IBAN. Pas un second échéancier SEPA :
 * une tranche recopiée débiterait deux fois. Le mandat déjà en place se lit
 * sur la fiche qui le porte.
 */
export async function mirrorSpouseBilling(admin: SupabaseClient, customerId: string) {
  const targets = (await twinIdsOf(admin, customerId)).filter((id) => id !== customerId);
  if (!targets.length) return;
  const { data, error } = await admin
    .from("crm_customers")
    .select("zero_fees, agency_fee_rate, company_role, billing_parent_id, iban")
    .eq("id", customerId)
    .maybeSingle();
  if (error || !data) return;
  const source = data as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const key of BILLING_KEYS) patch[key] = source[key] ?? null;
  for (const twinId of targets) {
    const before = await admin.from("crm_customers").select("zero_fees, company_role").eq("id", twinId).maybeSingle();
    if (before.error && !columnMissing(before.error)) continue;
    const targetRole = (before.data as { company_role?: string | null } | null)?.company_role ?? null;
    let next = spouseBillingWrite(patch, targetRole);
    let write = await admin.from("crm_customers").update(next).eq("id", twinId);
    if (columnMissing(write.error)) {
      next = spouseBillingWrite(
        { company_role: patch.company_role, billing_parent_id: patch.billing_parent_id, iban: patch.iban },
        targetRole
      );
      write = await admin.from("crm_customers").update(next).eq("id", twinId);
    }
    if (write.error) continue;
    const wasOff = (before.data as { zero_fees?: boolean | null } | null)?.zero_fees !== true;
    if (source.zero_fees === true && wasOff) {
      try {
        await applyCustomerZeroFees(admin, twinId);
      } catch {
        /* le principe est écrit ; les lignes déjà là restent */
      }
    }
    if (source.agency_fee_rate !== undefined) {
      try {
        await syncInheritedAgencyFees(admin, twinId);
      } catch {
        /* le taux de la fiche est écrit */
      }
    }
  }
  await mirrorSpouseCompanies(admin, customerId, targets);
}

async function mirrorSpouseCompanies(admin: SupabaseClient, customerId: string, twinIds: string[]) {
  const saved = await readBillingCompanies(admin, customerId);
  if ("error" in saved) return;
  const payload = saved.companies.map((company) => {
    const input = companyInput(company);
    delete input.id;
    return input;
  });
  for (const twinId of twinIds) {
    const existing = await readBillingCompanies(admin, twinId);
    if ("error" in existing) continue;
    const matched = new Set<string>();
    const merged: BillingCompanyInput[] = payload.map((company) => {
      const found = existing.companies.find((row) => {
        if (matched.has(row.id)) return false;
        if (company.siret && row.siret && row.siret === company.siret) return true;
        const left = String(company.company_name || "").trim().toLowerCase();
        const right = (row.company_name || "").trim().toLowerCase();
        return Boolean(left) && left === right;
      });
      if (!found) return company;
      matched.add(found.id);
      return { ...company, id: found.id };
    });
    const kept = existing.companies.filter((row) => !matched.has(row.id)).map(companyInput);
    const result = await saveCustomerBillingCompanies(admin, twinId, [...merged, ...kept]);
    if ("error" in result) continue;
  }
}

function companyInput(company: {
  id?: string;
  company_name: string | null;
  siret: string | null;
  vat_number: string | null;
  registration_number?: string | null;
  billing_email: string | null;
  billing_address_line: string | null;
  billing_postal_code: string | null;
  billing_city: string | null;
  billing_country: string | null;
}): BillingCompanyInput {
  return {
    id: company.id,
    company_name: company.company_name,
    siret: company.siret,
    vat_number: company.vat_number,
    registration_number: company.registration_number,
    billing_email: company.billing_email,
    billing_address_line: company.billing_address_line,
    billing_postal_code: company.billing_postal_code,
    billing_city: company.billing_city,
    billing_country: company.billing_country,
  };
}
