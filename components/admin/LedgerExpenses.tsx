import { TransactionFiles } from "@/components/admin/TransactionFiles";
import { StatusChip } from "@/components/crm/ui";
import { companyLabelForTransaction } from "@/lib/crm/billing-companies";
import { ledgerSourceLabel } from "@/lib/crm/ledger-files";
import { formatDateFr, formatMoney } from "@/lib/crm/money";
import type { FilePreviewModel } from "@/lib/crm/preview-files";
import { visibleServiceCopy, type CrmBillingCompany, type CrmTransaction } from "@/lib/crm/types";

const STATUS_LABELS: Record<CrmTransaction["status"], string> = {
  pending: "En attente",
  posted: "Comptabilisé",
  void: "Annulé",
};

/** Dépenses du grand livre. La page Transactions et l’onglet Argent du dossier s’en servent. */
export function LedgerExpenses({
  rows,
  names,
  billingCompanies,
  title = "Dépenses des dossiers",
  empty = "Aucune dépense postée.",
  files = {},
  showStatus = false,
  showSource = false,
}: {
  rows: CrmTransaction[];
  names: Map<string, string>;
  billingCompanies: Pick<CrmBillingCompany, "id" | "customer_id" | "company_name">[];
  title?: string;
  empty?: string;
  files?: Record<string, FilePreviewModel[]>;
  showStatus?: boolean;
  showSource?: boolean;
}) {
  return (
    <section className="admin-af-card min-w-0 overflow-hidden rounded-2xl">
      <div className="border-b border-[var(--border)] px-4 py-3 xl:px-5 xl:py-4">
        <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">{title}</h2>
      </div>
      <ul className="divide-y divide-border text-sm">
        {rows.map((row) => {
          const company = companyLabelForTransaction(row, billingCompanies);
          const source = showSource ? ledgerSourceLabel(row.source) : "";
          return (
            <li key={row.id} className="flex min-w-0 flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-3 xl:px-5">
              <span className="min-w-0">
                <span className="block break-words font-medium text-[var(--admin-navy)]">{visibleServiceCopy(row.label || "")}</span>
                <span className="block break-words text-xs text-muted">
                  {names.get(row.customer_id) || "Client"} · {formatDateFr(row.occurred_on)}
                  {company ? ` · ${company}` : ""}
                  {source ? ` · ${source}` : ""}
                </span>
                {showStatus ? (
                  <span className="mt-1 inline-flex">
                    <StatusChip tone={row.status === "posted" ? "gold" : row.status === "void" ? "red" : "amber"}>
                      {STATUS_LABELS[row.status]}
                    </StatusChip>
                  </span>
                ) : null}
                <TransactionFiles files={files[row.id] || []} />
              </span>
              <span className="shrink-0 self-end font-semibold tabular-nums text-[var(--admin-navy)] sm:self-start">
                {formatMoney(Number(row.amount), row.currency)}
              </span>
            </li>
          );
        })}
        {!rows.length ? <li className="px-4 py-8 text-center text-muted">{empty}</li> : null}
      </ul>
    </section>
  );
}
