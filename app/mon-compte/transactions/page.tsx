import { redirect } from "next/navigation";
import { AccountPage } from "@/components/account/AccountPage";
import { ClientTransactionsPanel } from "@/components/account/ClientTransactionsPanel";
import { SharedCompanyEncours } from "@/components/account/SharedCompanyEncours";
import { EncoursPayment } from "@/components/account/EncoursPayment";
import { createClient } from "@/lib/supabase/server";
import { ensureCustomerForUser } from "@/lib/crm/auth";
import { readVerifiedUser } from "@/lib/crm/verified-user";
import { loadClientLedger } from "@/lib/crm/client-ledger-load";
import { ibanLast4 } from "@/lib/crm/billing";
import { stripePublishableKey } from "@/lib/crm/stripe-publishable";
import { siteConfig } from "@/lib/site";
import { CLIENT_MONEY_NOTICE, clientHidesPrices } from "@/lib/crm/client-price-privacy";
import { loadSepaScheduleViews } from "@/lib/crm/sepa-schedule";
import { listSharedForCustomer, loadSharedDesk } from "@/lib/crm/shared-company-store";
import { createServiceClient } from "@/lib/supabase/admin";

export const metadata = { title: `Transactions — ${siteConfig.shortName}` };

export default async function TransactionsPage() {
  const supabase = await createClient();
  const user = await readVerifiedUser(supabase);
  if (!user) redirect("/connexion");
  const customer = await ensureCustomerForUser(user);
  if (!customer) redirect("/connexion");

  const hidePrices = clientHidesPrices(customer);
  console.time("[espace] transactions");
  const admin = hidePrices ? null : createServiceClient();
  const view = hidePrices || !admin ? null : await loadClientLedger(supabase, customer, "client", { reconcile: false });
  const schedules = hidePrices || !admin ? [] : await loadSepaScheduleViews(admin, { customerId: customer.id });
  const shared = hidePrices || !admin
    ? []
    : await Promise.all(
        (await listSharedForCustomer(admin, customer.id)).map((company) =>
          loadSharedDesk(admin, company.id, customer.id)
        )
      );
  console.timeEnd("[espace] transactions");

  return (
    <AccountPage>
    <div className="space-y-4">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#b89768]">Mon espace voyage</p>
        <h1 className="mt-1 font-display text-[1.625rem] font-bold tracking-tight text-[var(--admin-navy)]">
          Transactions
        </h1>
      </div>
      {hidePrices || !view ? (
        <p className="rounded-2xl border border-[#e5e3dc] bg-white px-4 py-4 text-sm text-[var(--admin-navy)]">
          {CLIENT_MONEY_NOTICE}
        </p>
      ) : (
      <>
      {shared.flatMap((desk) =>
        desk
          ? [
              <SharedCompanyEncours
                key={desk.company.id}
                company={desk.company}
                schedules={schedules.filter((item) => item.companyId === desk.company.id)}
              />,
            ]
          : []
      )}
      <ClientTransactionsPanel
        view={view}
        billingHref="/mon-compte/profil/facturation"
        statementEndpoint="/api/client/ledger/releve"
        statementFicheHref="/mon-compte/profil#telephone"
        schedules={schedules.filter(
          (item) => !item.companyId || !shared.some((desk) => desk?.company.id === item.companyId)
        )}
        payments={
          view.member ||
          (view.owed.total <= 0 &&
            !view.pockets?.some((pocket) => pocket.due >= 0.5) &&
            !shared.some((desk) => desk?.company.canManage && (desk.company.encours || 0) >= 0.5)) ? null : (
            <EncoursPayment
              compact
              company={shared.find((desk) => desk?.company.canManage)?.company.encours ?? view.owed.company}
              personal={view.owed.personal}
              pooled={view.owed.pooled}
              total={view.owed.total}
              currency={view.currency}
              soleCompanyName={shared.find((desk) => desk?.company.canManage)?.company.legalName || view.soleCompanyName}
              stripeKey={stripePublishableKey()}
              pockets={view.pockets}
              ibanLast4={shared.find((desk) => desk?.company.canManage)?.company.ibanLast4 || ibanLast4(customer.iban)}
              billingHref="/mon-compte/profil/facturation"
              holds={view.sepaHolds}
            />
          )
        }
      />
      </>
      )}
    </div>
    </AccountPage>
  );
}
