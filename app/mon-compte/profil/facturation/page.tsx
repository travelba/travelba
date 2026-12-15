import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ensureCustomerForUser } from "@/lib/crm/auth";
import { readVerifiedUser } from "@/lib/crm/verified-user";
import { isCompanyMember } from "@/lib/crm/company-role";
import { customerFullName, type CrmBillingCompany, type CrmCustomer } from "@/lib/crm/types";
import { BillingForm } from "@/components/account/BillingForm";
import { SharedCompanyRib } from "@/components/account/SharedCompanyRib";
import { AccountPage } from "@/components/account/AccountPage";
import { SepaEcheancier } from "@/components/account/SepaEcheancier";
import { SepaInFlight } from "@/components/account/SepaInFlight";
import { clientTwinIds } from "@/lib/crm/company-peers";
import { loadCustomerSepaState } from "@/lib/crm/sepa-ledger";
import { listSharedForCustomer } from "@/lib/crm/shared-company-store";
import { createServiceClient } from "@/lib/supabase/admin";

async function loadFamilySepa(customerId: string) {
  const own = await loadCustomerSepaState({ id: customerId });
  const schedules = "schedules" in own ? own.schedules || [] : [];
  if (schedules.length) return own;
  const twins = await clientTwinIds(customerId);
  if (!twins[0]) return own;
  const other = await loadCustomerSepaState({ id: twins[0] });
  const shared = "schedules" in other ? other.schedules || [] : [];
  if (!shared.length) return own;
  return { ...own, holds: own.holds.length ? own.holds : other.holds, failures: own.failures, schedules: shared };
}

export default async function FacturationPage() {
  const supabase = await createClient();
  const user = await readVerifiedUser(supabase);
  if (!user) redirect("/connexion");
  const customer = await ensureCustomerForUser(user);
  if (!customer) redirect("/connexion");

  const { data: companyRows } = await supabase
    .from("crm_billing_companies")
    .select("*")
    .eq("customer_id", customer.id)
    .order("sort_order");
  const companies = (companyRows || []) as CrmBillingCompany[];
  const shared = await listSharedForCustomer(createServiceClient(), customer.id);
  const sepa = isCompanyMember(customer) ? { holds: [], failures: [] } : await loadFamilySepa(customer.id);

  let billingParent: CrmCustomer | null = null;
  if (isCompanyMember(customer) && customer.billing_parent_id) {
    const { data } = await supabase
      .from("crm_customers")
      .select("id, first_name, last_name, company_name, email")
      .eq("id", customer.billing_parent_id)
      .maybeSingle();
    billingParent = (data as CrmCustomer | null) || null;
  }

  return (
    <AccountPage motion="fade">
    <div className="space-y-4">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Société</p>
        <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--admin-navy)]">Facturation</h2>
      </div>
      <SharedCompanyRib companies={shared} />
      {isCompanyMember(customer) ? (
        <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#9c7c4e]">
            Collaborateur rattaché
          </p>
          <p className="mt-2 text-sm text-[var(--admin-navy)]">
            Vos voyages sont facturés à{" "}
            <strong>
              {billingParent?.company_name ||
                (billingParent ? customerFullName(billingParent) : "votre société")}
            </strong>
            . Vous voyez uniquement les frais liés à vos dossiers — pas les versements ni le crédit
            disponible de la société.
          </p>
          <p className="mt-3 text-xs text-muted">
            Pour modifier la facturation société, contactez l’agence ou l’admin société.
          </p>
        </section>
      ) : (
        <>
          <SepaEcheancier schedules={"schedules" in sepa ? sepa.schedules || [] : []} />
          <SepaInFlight holds={sepa.holds} failures={sepa.failures} />
          <BillingForm customer={customer} companies={companies} />
        </>
      )}
    </div>
    </AccountPage>
  );
}
