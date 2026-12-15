import "server-only";
import {
  loadClientLedger as loadLedger,
  loadClientLedgerViews as loadLedgerViews,
  type ClientLedgerAudience,
  type ClientLedgerView,
} from "@/lib/crm/client-ledger";
import { reconcileCustomerSepa } from "@/lib/crm/sepa-ledger";
import { isSpouseAdmin, linkedCompanyWallet } from "@/lib/crm/spouse-admin";
import { createServiceClient } from "@/lib/supabase/admin";
import type { CrmCustomer } from "@/lib/crm/types";
import type { SupabaseClient } from "@supabase/supabase-js";

type LedgerCustomer = Pick<CrmCustomer, "id" | "company_role"> &
  Partial<Pick<CrmCustomer, "first_name" | "last_name" | "spending_allowance" | "billing_parent_id" | "stripe_customer_id">>;

/** Relit Stripe avant le grand livre, pour un prélèvement déjà lancé dont le webhook a manqué. */
export async function reconcileLedgerSepa(customer: LedgerCustomer) {
  if (customer.company_role === "member") return;
  let target = customer;
  if (isSpouseAdmin(customer.company_role)) {
    const wallet = await linkedCompanyWallet(customer.id);
    if (!wallet?.stripe_customer_id) return;
    target = {
      id: wallet.id,
      company_role: "admin",
      stripe_customer_id: wallet.stripe_customer_id,
    };
  }
  const stripeCustomerId = target.stripe_customer_id || null;
  if (!stripeCustomerId) return;
  try {
    await reconcileCustomerSepa(createServiceClient(), { id: target.id, stripeCustomerId });
  } catch (error) {
    console.error("[sepa]", error instanceof Error ? error.message : "rapprochement");
  }
}

export type LedgerLoadOptions = {
  /** Faux : le grand livre déjà en base, sans relire Stripe. Défaut : rapprochement. */
  reconcile?: boolean;
};

export async function loadClientLedger(
  supabase: SupabaseClient,
  customer: LedgerCustomer,
  audience: ClientLedgerAudience,
  options?: LedgerLoadOptions
): Promise<ClientLedgerView> {
  if (options?.reconcile !== false) await reconcileLedgerSepa(customer);
  return loadLedger(supabase, customer, audience);
}

export async function loadClientLedgerViews(
  supabase: SupabaseClient,
  customer: LedgerCustomer,
  audiences: ClientLedgerAudience[],
  options?: LedgerLoadOptions
) {
  if (options?.reconcile !== false) await reconcileLedgerSepa(customer);
  return loadLedgerViews(supabase, customer, audiences);
}
