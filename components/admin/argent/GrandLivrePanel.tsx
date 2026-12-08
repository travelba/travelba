import { SepaEcheancier } from "@/components/account/SepaEcheancier";
import { Ledger } from "@/components/admin/Ledger";
import { LedgerExpenses } from "@/components/admin/LedgerExpenses";
import { TransactionsPanels } from "@/components/admin/TransactionsPanels";
import { wireAccountChoices } from "@/lib/crm/funding-wallet";
import { loadGrandLivre } from "@/lib/crm/grand-livre-load";
import { formatMoney, postedLedgerTotals } from "@/lib/crm/money";
import { loadSepaScheduleViews } from "@/lib/crm/sepa-schedule";
import { listCompanyEncours } from "@/lib/crm/shared-company-store";
import { createServiceClient } from "@/lib/supabase/admin";
import { stripeConfigured, stripeWebhookConfigured } from "@/lib/crm/stripe";
import { customerFullName } from "@/lib/crm/types";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Grand livre : encaissements comptabilisés, dépenses des dossiers, saisie d’un virement. Lit avec le client du staff (RLS). */
export async function GrandLivrePanel({ supabase }: { supabase: SupabaseClient }) {
  const book = await loadGrandLivre(supabase);
  const companies = book.companies;
  const stripeReady = stripeConfigured() && stripeWebhookConfigured();
  const sepaSchedules = await loadSepaScheduleViews(createServiceClient());
  const rows = book.credits;
  const expenseRows = book.debits;
  const nameRows = book.names;
  const posted = rows.filter((row) => row.status === "posted");
  const { credits } = postedLedgerTotals(posted);
  const { debits } = postedLedgerTotals(expenseRows);
  const names = new Map(nameRows.map((customer) => [customer.id, customerFullName(customer)]));
  const companiesEncours = await listCompanyEncours(supabase).catch(() => []);

  return (
    <div className="min-w-0">
      <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        <div className="admin-af-card min-w-0 rounded-2xl px-3 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#9e7e51] sm:tracking-[0.14em]">Encaissements</p>
          <p className="mt-1 font-display text-lg font-bold leading-tight text-[var(--admin-navy)] sm:text-xl">{posted.length}</p>
        </div>
        <div className="min-w-0 rounded-2xl border border-[var(--admin-gold)]/40 bg-[#f8f4ed] px-3 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#9e7e51] sm:tracking-[0.14em]">Total reçu</p>
          <p className="mt-1 break-words font-display text-lg font-bold leading-tight text-[var(--admin-navy)] sm:text-xl">{formatMoney(credits)}</p>
        </div>
        <div className="admin-af-card min-w-0 rounded-2xl px-3 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#9e7e51] sm:tracking-[0.14em]">Dépenses</p>
          <p className="mt-1 font-display text-lg font-bold leading-tight text-[var(--admin-navy)] sm:text-xl">{expenseRows.length}</p>
        </div>
        <div className="min-w-0 rounded-2xl bg-[var(--admin-navy)] px-3 py-2.5 text-white sm:px-4 sm:py-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--admin-gold)] sm:tracking-[0.14em]">Total dépensé</p>
          <p className="mt-1 break-words font-display text-lg font-bold leading-tight sm:text-xl">{formatMoney(debits)}</p>
        </div>
      </div>
      {sepaSchedules.length ? (
        <div className="mt-4">
          <SepaEcheancier schedules={sepaSchedules} tone="admin" />
        </div>
      ) : null}
      {companiesEncours.length ? (
        <section className="mt-4">
          <h2 className="mb-2 font-display text-lg font-bold text-[var(--admin-navy)]">Encours par société</h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {companiesEncours.map((company) => (
              <li key={company.id} className="rounded-2xl border border-[#e5e3dc] bg-white px-4 py-3">
                <p className="text-sm font-semibold text-[var(--admin-navy)]">{company.legalName}</p>
                <p className="mt-1 font-display text-xl font-bold text-[var(--admin-navy)]">{formatMoney(company.balance, company.currency)}</p>
                <p className="mt-1 text-xs text-muted">
                  {company.mandateLabel}
                  {company.ibanLast4 ? ` · ····${company.ibanLast4}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {!stripeReady ? (
        <p className="mt-4 rounded-2xl border border-dashed border-[var(--border)] bg-white/70 px-4 py-3 text-sm text-muted">
          Cartes Stripe non ouvertes. Les virements Revolut et la saisie d’un virement suffisent.
        </p>
      ) : null}
      <TransactionsPanels
        receipts={
          <>
            <h2 className="mb-3 hidden font-display text-lg font-bold text-[var(--admin-navy)] xl:block">Encaissements</h2>
            <Ledger transactions={rows} names={nameRows} billingCompanies={companies} accounts={wireAccountChoices(companies)} files={book.files} />
          </>
        }
        expenses={<LedgerExpenses rows={expenseRows} names={names} billingCompanies={companies} files={book.files} />}
      />
    </div>
  );
}
