import { ClientTransactionsPanel } from "@/components/account/ClientTransactionsPanel";
import { boukrisStatementView, nilosStatementView } from "@/lib/crm/statement-preview-fixture";
import { formatMoney } from "@/lib/crm/money";

/** Même panneau que la fiche. Données de lecture, hors production. */
export function StatementPreview() {
  const nilos = nilosStatementView();
  const client = boukrisStatementView();
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-10">
      <section id="releve-societe" className="space-y-3">
        <h1 className="font-display text-2xl font-bold text-[var(--admin-navy)]">Relevé société Nilos</h1>
        <p className="text-sm text-[var(--admin-navy)]">
          Encours société {formatMoney(nilos.shared?.company.wallet.balanceValue ?? nilos.balanceValue, "EUR")}
        </p>
        <div className="max-w-3xl">
          <ClientTransactionsPanel view={nilos} statementAudience="staff" />
        </div>
      </section>
      <section id="releve-client" className="space-y-3">
        <h1 className="font-display text-2xl font-bold text-[var(--admin-navy)]">Relevé client</h1>
        <p className="text-sm text-[var(--admin-navy)]">Encours {formatMoney(client.balanceValue, "EUR")}</p>
        <div className="max-w-3xl">
          <ClientTransactionsPanel view={client} statementAudience="staff" />
        </div>
      </section>
    </div>
  );
}
