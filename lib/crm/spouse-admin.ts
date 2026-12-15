import type { SupabaseClient } from "@supabase/supabase-js";
import { twinIdsOf } from "@/lib/crm/customer-twins";
import { isUuid } from "@/lib/crm/ids";
import type { CompanyRole } from "@/lib/crm/types";
import { createServiceClient } from "@/lib/supabase/admin";

/** Rôle stocké. Le libellé affiché est « Conjoint admin ». */
export const SPOUSE_ADMIN = "spouse_admin" as const;

export function isSpouseAdmin(role: CompanyRole | string | null | undefined) {
  return role === SPOUSE_ADMIN;
}

export type CompanyWallet = {
  id: string;
  company_role: "admin";
  billing_parent_id: string | null;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  stripe_customer_id: string | null;
  spending_allowance: number | null;
};

type WalletRow = {
  id?: string | null;
  company_role?: string | null;
  billing_parent_id?: string | null;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  stripe_customer_id?: string | null;
  spending_allowance?: number | string | null;
};

/** L’admin société du wallet, pas un admin rattaché à un autre wallet. */
export function pickCompanyWallet(rows: WalletRow[]): CompanyWallet | null {
  const admins = rows.filter((row): row is WalletRow & { id: string } => Boolean(row.id) && row.company_role === "admin");
  if (!admins.length) return null;
  const wallet = admins.find((row) => !row.billing_parent_id) || admins[0];
  const allowance = wallet.spending_allowance;
  return {
    id: wallet.id,
    company_role: "admin",
    billing_parent_id: wallet.billing_parent_id || null,
    email: wallet.email || null,
    first_name: wallet.first_name || null,
    last_name: wallet.last_name || null,
    stripe_customer_id: wallet.stripe_customer_id || null,
    spending_allowance: allowance == null || allowance === "" ? null : Number(allowance),
  };
}

/**
 * Sujet du grand livre. Conjoint admin lié : le wallet de l’admin société.
 * Sans liaison, la fiche reste elle-même : les droits société ne s’appliquent pas.
 * Le nom et le plafond ne sont pas recopiés : la lecture les reprend sur le wallet.
 */
export function companyWalletSubject<
  T extends {
    id: string;
    company_role: CompanyRole | null;
    billing_parent_id?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    spending_allowance?: number | null;
  },
>(viewer: T, wallet: CompanyWallet | null): T {
  if (!isSpouseAdmin(viewer.company_role) || !wallet || wallet.id === viewer.id) return viewer;
  return {
    ...viewer,
    id: wallet.id,
    company_role: "admin",
    billing_parent_id: wallet.billing_parent_id,
    first_name: undefined,
    last_name: undefined,
    spending_allowance: undefined,
  };
}

/**
 * La recopie de facturation ne change pas le rôle.
 * Un conjoint admin ne devient pas admin société, et l’admin ne devient pas conjoint.
 */
export function spouseBillingWrite(source: Record<string, unknown>, targetRole: string | null) {
  if (source.company_role !== SPOUSE_ADMIN && targetRole !== SPOUSE_ADMIN) return source;
  const next = { ...source };
  delete next.company_role;
  delete next.billing_parent_id;
  return next;
}

/** Admin société lié. Null si la liaison n’existe pas, ou si le jumeau n’est pas admin. */
export async function linkedCompanyWallet(customerId: string, admin?: SupabaseClient): Promise<CompanyWallet | null> {
  if (!isUuid(customerId)) return null;
  let db = admin;
  if (!db) {
    try {
      db = createServiceClient();
    } catch {
      return null;
    }
  }
  let ids: string[] = [];
  try {
    ids = (await twinIdsOf(db, customerId)).filter((id) => id !== customerId && isUuid(id));
  } catch {
    return null;
  }
  if (!ids.length) return null;
  const { data, error } = await db
    .from("crm_customers")
    .select("id, company_role, billing_parent_id, email, first_name, last_name, stripe_customer_id, spending_allowance")
    .in("id", ids);
  if (error || !data) return null;
  return pickCompanyWallet(data as WalletRow[]);
}

/** Compte dont l’espace lit l’encours. Le conjoint admin lié lit le wallet ; sinon le sien. */
export async function companyLedgerOwnerId(customer: { id: string; company_role: CompanyRole | null }) {
  if (!isSpouseAdmin(customer.company_role)) return customer.id;
  const wallet = await linkedCompanyWallet(customer.id);
  return wallet?.id || customer.id;
}
