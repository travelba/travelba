import { Ledger } from "@/components/admin/Ledger";
import { LedgerExpenses } from "@/components/admin/LedgerExpenses";
import { TransactionFiles } from "@/components/admin/TransactionFiles";
import { TransactionsPanels } from "@/components/admin/TransactionsPanels";
import { wireAccountChoices } from "@/lib/crm/funding-wallet";
import { loadGrandLivre } from "@/lib/crm/grand-livre-load";
import { formatMoney, postedLedgerTotals } from "@/lib/crm/money";
import { customerFullName } from "@/lib/crm/types";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Grand livre du dossier : mêmes listes, pièces et actions que Argent › Grand livre.
 * Le crédit, le lettrage et le rapprochement restent un clic, comme sur la page.
 */
export async function BookingTransactions({
  supabase,
  bookingId,
}: {
  supabase: SupabaseClient;
  bookingId: string;
}) {
  const book = await loadGrandLivre(supabase, { bookingId });
  if (!book.booking) return null;
  const names = new Map(book.names.map((customer) => [customer.id, customerFullName(customer)]));
  const postedCredits = book.credits.filter((row) => row.status === "posted");
  const postedDebits = book.debits.filter((row) => row.status === "posted");
  const { credits } = postedLedgerTotals(postedCredits);
  const { debits } = postedLedgerTotals(postedDebits);
  const fixed =
    book.payer != null
      ? { customer: book.payer, bookingId: book.booking.id, bookingLabel: book.booking.label }
      : null;

  return (
    <section className="order-6 space-y-4">
      <div className="space-y-1">
        <p className="font-label text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--admin-gold-dark)]">
          Transactions
        </p>
        <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">Grand livre du dossier</h2>
        <p className="text-sm text-muted">
          Même lecture que le grand livre, pour ce dossier. Un virement s’enregistre au clic, rien n’est rapproché tout seul.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        <div className="admin-af-card min-w-0 rounded-2xl px-3 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#9e7e51] sm:tracking-[0.14em]">Encaissements</p>
          <p className="mt-1 font-display text-lg font-bold leading-tight text-[var(--admin-navy)] sm:text-xl">{postedCredits.length}</p>
        </div>
        <div className="min-w-0 rounded-2xl border border-[var(--admin-gold)]/40 bg-[#f8f4ed] px-3 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#9e7e51] sm:tracking-[0.14em]">Total reçu</p>
          <p className="mt-1 break-words font-display text-lg font-bold leading-tight text-[var(--admin-navy)] sm:text-xl">{formatMoney(credits)}</p>
        </div>
        <div className="admin-af-card min-w-0 rounded-2xl px-3 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#9e7e51] sm:tracking-[0.14em]">Dépenses</p>
          <p className="mt-1 font-display text-lg font-bold leading-tight text-[var(--admin-navy)] sm:text-xl">{postedDebits.length}</p>
        </div>
        <div className="min-w-0 rounded-2xl bg-[var(--admin-navy)] px-3 py-2.5 text-white sm:px-4 sm:py-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--admin-gold)] sm:tracking-[0.14em]">Total dépensé</p>
          <p className="mt-1 break-words font-display text-lg font-bold leading-tight sm:text-xl">{formatMoney(debits)}</p>
        </div>
      </div>
      {book.looseFiles.length ? (
        <div className="admin-af-card rounded-3xl p-5">
          <h3 className="mb-3 font-display text-base font-bold text-[var(--admin-navy)]">Factures et reçus</h3>
          <TransactionFiles files={book.looseFiles} />
        </div>
      ) : null}
      <TransactionsPanels
        receipts={
          <>
            <h2 className="mb-3 hidden font-display text-lg font-bold text-[var(--admin-navy)] xl:block">Encaissements</h2>
            <Ledger
              transactions={book.credits}
              names={book.names}
              billingCompanies={book.companies}
              accounts={wireAccountChoices(book.companies)}
              files={book.files}
              showSource
              allCredits
              emptyMessage="Aucun encaissement sur ce dossier."
              fixed={fixed}
            />
          </>
        }
        expenses={
          <LedgerExpenses
            rows={book.debits}
            names={names}
            billingCompanies={book.companies}
            title="Dépenses"
            empty="Aucune dépense sur ce dossier."
            files={book.files}
            showStatus
            showSource
          />
        }
      />
    </section>
  );
}
