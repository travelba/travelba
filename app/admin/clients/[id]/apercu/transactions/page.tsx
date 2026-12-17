import Link from "next/link";
import { AccountPage } from "@/components/account/AccountPage";
import { openClientPreview } from "@/lib/crm/client-preview-open";
import { previewClientHref, previewHidesMoney } from "@/lib/crm/client-preview";
import { CLIENT_MONEY_NOTICE } from "@/lib/crm/client-price-privacy";
import { isCompanyMember } from "@/lib/crm/company-role";
import { loadClientLedger } from "@/lib/crm/client-ledger-load";
import { encoursCaption, formatMoney } from "@/lib/crm/money";
import { createServiceClient } from "@/lib/supabase/admin";

export default async function ClientPreviewTransactions({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { customer, basePath } = await openClientPreview(id);
  const hide = previewHidesMoney(customer, customer.id, new Set());
  const member = isCompanyMember(customer);
  const view = hide ? null : await loadClientLedger(createServiceClient(), customer, "client", { reconcile: false });

  return (
    <AccountPage>
      <div className="space-y-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#b89768]">Mon espace voyage</p>
          <h1 className="mt-1 font-display text-[1.625rem] font-bold tracking-tight text-[var(--admin-navy)]">
            Transactions
          </h1>
        </div>
        {hide || !view ? (
          <p className="rounded-2xl border border-[#e5e3dc] bg-white px-4 py-4 text-sm text-[var(--admin-navy)]">
            {CLIENT_MONEY_NOTICE}
          </p>
        ) : (
          <div className="space-y-3">
            {member ? (
              <p className="text-sm text-muted">Les frais de vos voyages.</p>
            ) : (
              <ul className="space-y-2">
                {view.wallets.map((wallet) => (
                  <li key={wallet.currency} className="rounded-2xl border border-[#e5e3dc] bg-white px-4 py-3">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Encours</p>
                    <p className="mt-1 font-display text-2xl font-bold text-[var(--admin-navy)]">
                      {formatMoney(wallet.balanceValue, wallet.currency)}
                    </p>
                    <p className="text-xs text-muted">{encoursCaption(wallet.balanceValue)}</p>
                  </li>
                ))}
              </ul>
            )}
            <ul className="divide-y divide-[#e5e3dc] overflow-hidden rounded-2xl border border-[#e5e3dc] bg-white">
              {view.movements.length ? (
                view.movements.map((row) => {
                  const href = previewClientHref(basePath, row.carnetHref);
                  const body = (
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-[var(--admin-navy)]">{row.title}</span>
                        <span className="text-xs text-muted">{row.occurredLabel}</span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--admin-navy)]">
                        {row.amountLabel}
                      </span>
                    </span>
                  );
                  return (
                    <li key={row.id} className="px-4 py-3">
                      {href ? (
                        <Link href={href} className="block">
                          {body}
                        </Link>
                      ) : (
                        body
                      )}
                    </li>
                  );
                })
              ) : (
                <li className="px-4 py-4 text-sm text-muted">Aucun mouvement.</li>
              )}
            </ul>
          </div>
        )}
      </div>
    </AccountPage>
  );
}
