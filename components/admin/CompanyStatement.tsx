import { StatementDossiers } from "@/components/account/StatementDossiers";
import { formatMoney } from "@/lib/crm/money";
import type { CompanyStatementView } from "@/lib/crm/company-statement";

export function CompanyStatement({ statement }: { statement: CompanyStatementView }) {
  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
        <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">Relevé société</h2>
        <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-[#9c7c4e]">Total facturé</dt>
            <dd className="mt-1 font-display text-xl font-bold text-[var(--admin-navy)]">
              {formatMoney(statement.billed, statement.currency)}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-[#9c7c4e]">Total payé</dt>
            <dd className="mt-1 font-display text-xl font-bold text-[var(--admin-navy)]">
              {formatMoney(statement.paid, statement.currency)}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-[#9c7c4e]">Solde</dt>
            <dd className="mt-1 font-display text-xl font-bold text-[var(--admin-navy)]">
              {formatMoney(statement.balance, statement.currency)}
            </dd>
          </div>
        </dl>
      </div>
      {statement.sections.map((section) => (
        <div key={section.key} className="space-y-3">
          <h3 className="font-display text-lg font-bold text-[var(--admin-navy)]">{section.label}</h3>
          <StatementDossiers
            movements={section.dossiers.flatMap((dossier) => [...dossier.expenses, ...dossier.payments])}
            bookings={statement.bookings}
            currency={statement.currency}
          />
        </div>
      ))}
      {statement.company.globalPayments.length || statement.company.other.length ? (
        <StatementDossiers
          movements={[...statement.company.globalPayments, ...statement.company.other]}
          bookings={statement.bookings}
          currency={statement.currency}
        />
      ) : null}
      {statement.personal.dossiers.length || statement.personal.globalPayments.length ? (
        <div className="space-y-3">
          <h3 className="font-display text-lg font-bold text-[var(--admin-navy)]">Particulier</h3>
          <StatementDossiers
            movements={[
              ...statement.personal.dossiers.flatMap((dossier) => [...dossier.expenses, ...dossier.payments]),
              ...statement.personal.globalPayments,
              ...statement.personal.other,
            ]}
            bookings={statement.bookings}
            currency={statement.currency}
          />
        </div>
      ) : null}
    </section>
  );
}
