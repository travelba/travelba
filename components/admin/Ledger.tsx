"use client";

import { FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { companyLabelForTransaction } from "@/lib/crm/billing-companies";
import { clientLedgerAdminHref } from "@/lib/crm/client-ledger";
import type { CrmBillingCompany, CrmTransaction } from "@/lib/crm/types";
import { TX_KIND_LABELS, customerFullName, isAgencyReceipt } from "@/lib/crm/types";
import type { CustomerNameRow, PickableCustomer } from "@/lib/crm/customer-search";
import { CustomerPickField } from "@/components/admin/CustomerPickField";
import { TransactionFiles } from "@/components/admin/TransactionFiles";
import { ledgerSourceLabel } from "@/lib/crm/ledger-files";
import { formatDateFr, formatMoney } from "@/lib/crm/money";
import type { FilePreviewModel } from "@/lib/crm/preview-files";
import { StatusChip } from "@/components/crm/ui";
import { DateFrInput, MoneyInput } from "@/components/crm/fields";
import { BusyBar } from "@/components/crm/BusyBar";
import { UnmatchCreditButton } from "@/components/admin/UnmatchCreditButton";
import { AttachCreditButton, UnattachedPaymentAlert } from "@/components/admin/AttachCreditButton";
import {
  emptyPaymentTarget,
  paymentTargetReady,
  PaymentTargetFields,
  type PaymentTargetValue,
} from "@/components/admin/PaymentTargetFields";
import { isLooseCredit } from "@/lib/crm/attach-credit";
import { ledgerEmptyMessage } from "@/lib/crm/launch-status";
import { isReleasableCredit } from "@/lib/crm/releasable-credit";
import { isPendingSepaRow, sepaHoldBadge } from "@/lib/crm/sepa-hold";

const STATUS_LABELS: Record<CrmTransaction["status"], string> = {
  pending: "En attente",
  posted: "Comptabilisé",
  void: "Annulé",
};

function statusLabel(row: CrmTransaction) {
  if (isPendingSepaRow(row)) return "Prélèvement SEPA en cours";
  return STATUS_LABELS[row.status];
}

function sepaBadge(row: CrmTransaction) {
  if (!isPendingSepaRow(row)) return null;
  return sepaHoldBadge({
    amount: Number(row.amount),
    currency: row.currency,
    launchedAt: row.created_at || `${row.occurred_on}T12:00:00.000Z`,
  });
}

export function Ledger({
  transactions,
  names,
  billingCompanies = [],
  accounts = {},
  files = {},
  showSource = false,
  allCredits = false,
  emptyMessage,
  fixed = null,
}: {
  transactions: CrmTransaction[];
  /** Seulement les clients des lignes affichées : nom, pas la fiche. */
  names: CustomerNameRow[];
  billingCompanies?: Pick<CrmBillingCompany, "id" | "customer_id" | "company_name">[];
  /** Clients avec crédit et Pro : la saisie d’un virement demande le compte. */
  accounts?: Record<string, { id: string; label: string }[]>;
  /** Reçus et justificatifs, par écriture. Rien ne part tout seul. */
  files?: Record<string, FilePreviewModel[]>;
  showSource?: boolean;
  /** Dossier : crédits de toute source, pas seulement virement et carte. */
  allCredits?: boolean;
  emptyMessage?: string;
  /** Saisie déjà posée sur ce dossier et ce client. Le clic reste manuel. */
  fixed?: { customer: PickableCustomer; bookingId: string; bookingLabel: string } | null;
}) {
  const router = useRouter();
  const [filterCustomer, setFilterCustomer] = useState<PickableCustomer | null>(null);
  const customerId = filterCustomer?.id || "";
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState("all");
  const [saving, setSaving] = useState(false);
  const [entryOpen, setEntryOpen] = useState(false);
  const [entryCustomer, setEntryCustomer] = useState<PickableCustomer | null>(fixed?.customer ?? null);
  const [entryAccount, setEntryAccount] = useState("");
  const [entryLabel, setEntryLabel] = useState("");
  const [entryTarget, setEntryTarget] = useState<PaymentTargetValue>(
    fixed ? { ...emptyPaymentTarget(), bookingId: fixed.bookingId } : emptyPaymentTarget()
  );
  const [entryKey, setEntryKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const byId = useMemo(
    () => new Map(names.map((c) => [c.id, customerFullName(c)])),
    [names]
  );

  const filtered = useMemo(() => {
    return transactions.filter((t) => {
      if (!allCredits && !isAgencyReceipt(t)) return false;
      if (customerId && t.customer_id !== customerId) return false;
      if (status !== "all" && t.status !== status) return false;
      if (from && t.occurred_on < from) return false;
      if (to && t.occurred_on > to) return false;
      return true;
    });
  }, [transactions, customerId, from, to, status, allCredits]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form).entries());
    if (!paymentTargetReady(entryTarget)) {
      setError("Choisissez le dossier et le payeur.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          label: entryLabel,
          booking_id: entryTarget.bookingId,
          payer_kind: entryTarget.payerKind,
          billing_company_id: entryTarget.payerKind === "company" ? entryTarget.companyId : entryAccount || null,
          direction: "credit",
          kind: "transfer",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Virement impossible. Réessayez.");
        return;
      }
      form.reset();
      setEntryCustomer(fixed?.customer ?? null);
      setEntryAccount("");
      setEntryLabel("");
      setEntryTarget(fixed ? { ...emptyPaymentTarget(), bookingId: fixed.bookingId } : emptyPaymentTarget());
      setEntryKey((key) => key + 1);
      setNotice("Virement enregistré.");
      router.refresh();
    } catch {
      setError("Connexion interrompue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  const fieldClass = "rounded-xl border border-border bg-white px-3 py-2.5";
  const labelClass = "flex flex-col gap-1 text-xs font-semibold text-muted";

  const spanClass = "min-w-0 sm:col-span-2 xl:col-span-3";

  const loose = filtered.filter((row) => isLooseCredit(row));

  return (
    <div className="min-w-0 space-y-4 sm:space-y-6">
      <UnattachedPaymentAlert count={loose.length} />
      <div>
        <button
          type="button"
          aria-expanded={entryOpen}
          onClick={() => setEntryOpen((open) => !open)}
          className="admin-af-btn admin-tap mb-3 w-full rounded-full px-4 text-sm lg:hidden"
        >
          {entryOpen ? "Fermer la saisie" : "Saisir un virement"}
        </button>
        <form
          onSubmit={onSubmit}
          className={`${entryOpen ? "grid" : "hidden"} admin-af-card min-w-0 gap-3 rounded-3xl p-4 sm:grid-cols-2 sm:p-5 lg:grid xl:grid-cols-3`}
        >
          {fixed ? (
            <label className={labelClass}>
              Client
              <input type="hidden" name="customer_id" value={fixed.customer.id} />
              <span className={`${fieldClass} flex items-center text-sm text-[var(--admin-navy)]`}>
                {customerFullName(fixed.customer)}
              </span>
            </label>
          ) : (
            <CustomerPickField
              key={entryKey}
              name="customer_id"
              label="Client"
              title="Client crédité"
              selected={entryCustomer}
              onPick={(customer) => {
                setEntryCustomer(customer);
                setEntryAccount("");
                setEntryTarget(emptyPaymentTarget());
              }}
              controlClass={`${fieldClass} w-full min-w-0`}
            />
          )}
          {(entryCustomer && (accounts[entryCustomer.id] || []).length > 1) ? (
            <label className={labelClass}>
              Compte
              <select
                name="billing_company_id"
                required
                value={entryAccount}
                disabled={saving}
                onChange={(event) => setEntryAccount(event.target.value)}
                aria-label="Compte qui reçoit le virement"
                className={`${fieldClass} w-full min-w-0`}
              >
                <option value="">Choisir…</option>
                {(accounts[entryCustomer.id] || []).map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className={labelClass}>
            Montant (€)
            <MoneyInput
              name="amount"
              required
              disabled={saving}
              aria-label="Montant"
              className={`${fieldClass} w-full min-w-0`}
            />
          </label>
          <label className={`${labelClass} sm:col-span-2 xl:col-span-1`}>
            Libellé
            <input
              name="label"
              value={entryLabel}
              onChange={(event) => setEntryLabel(event.target.value)}
              disabled={saving}
              placeholder="Ex. Acompte TB-2026-0142 ou nom de société"
              className={`${fieldClass} w-full min-w-0`}
            />
          </label>
          {entryCustomer ? (
            <div className={spanClass}>
              <PaymentTargetFields
                customerId={entryCustomer.id}
                label={entryLabel}
                value={entryTarget}
                onChange={setEntryTarget}
                disabled={saving}
                fixedBooking={fixed ? { id: fixed.bookingId, label: fixed.bookingLabel } : null}
              />
            </div>
          ) : null}
          <div className={spanClass}>
            <BusyBar active={saving} label="Enregistrement…" />
          </div>
          <button
            type="submit"
            disabled={saving}
            className={`admin-af-btn admin-tap h-12 rounded-full px-4 text-sm ${spanClass}`}
          >
            {saving ? "Enregistrement…" : "Enregistrer le virement"}
          </button>
          {error ? <p className={`text-sm text-accent ${spanClass}`}>{error}</p> : null}
          {notice ? <p className={`text-sm text-muted ${spanClass}`}>{notice}</p> : null}
        </form>
      </div>

      <div className="grid min-w-0 grid-cols-2 gap-2 lg:flex lg:flex-row lg:items-end">
        {fixed ? null : (
          <div className="col-span-2 min-w-0 lg:min-w-48 lg:flex-1">
            <CustomerPickField
              name="filter_customer_id"
              label="Filtrer par client"
              title="Filtrer par client"
              selected={filterCustomer}
              placeholder="Tous les clients"
              onPick={setFilterCustomer}
              onClear={() => setFilterCustomer(null)}
              controlClass="w-full min-w-0 rounded-xl border border-border bg-white px-3 py-2.5 text-sm"
            />
          </div>
        )}
        <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-muted [&>div]:min-w-0 [&>div]:w-full">
          Du
          <DateFrInput
            value={from}
            onChange={setFrom}
            aria-label="Du (jj/mm/aaaa)"
            className="w-full min-w-0 rounded-xl border border-border bg-white px-3 py-2.5 text-sm"
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-muted [&>div]:min-w-0 [&>div]:w-full">
          Au
          <DateFrInput
            value={to}
            onChange={setTo}
            aria-label="Au (jj/mm/aaaa)"
            className="w-full min-w-0 rounded-xl border border-border bg-white px-3 py-2.5 text-sm"
          />
        </label>
        <label className="col-span-2 flex min-w-0 flex-col gap-1 text-xs font-semibold text-muted lg:col-auto">
          Statut
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="Filtrer par statut"
            className="w-full min-w-0 rounded-xl border border-border bg-white px-3 py-2.5 text-sm lg:w-auto"
          >
            <option value="all">Tous les statuts</option>
            <option value="posted">Comptabilisé</option>
            <option value="pending">En attente</option>
            <option value="void">Annulé</option>
          </select>
        </label>
        {customerId ? (
          <Link
            href={clientLedgerAdminHref(customerId)}
            className="admin-tap col-span-2 inline-flex items-center justify-center rounded-xl border border-[var(--admin-gold)]/40 bg-[#f8f4ed] px-4 py-2.5 text-sm font-semibold text-[var(--admin-navy)] lg:col-auto"
          >
            Vue client
          </Link>
        ) : null}
      </div>

      <div className="admin-af-card overflow-hidden rounded-2xl">
        <ul className="divide-y divide-border lg:hidden">
          {filtered.map((t) => (
            <li key={t.id} className="min-w-0 space-y-1 px-3.5 py-3.5 text-sm sm:px-4 sm:py-4">
              <div className="flex min-w-0 items-start justify-between gap-3">
                <Link
                  href={clientLedgerAdminHref(t.customer_id)}
                  className="min-w-0 break-words font-medium text-[var(--admin-navy)] underline-offset-2 hover:underline"
                  title="Transactions vues par ce client"
                >
                  {byId.get(t.customer_id) || "—"}
                </Link>
                <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-[var(--admin-navy)]">
                  {formatMoney(Number(t.amount), t.currency)}
                </span>
              </div>
              <p className="break-words font-medium text-[var(--admin-navy)]">{t.label}</p>
              <p className="break-words text-xs text-muted">
                {formatDateFr(t.occurred_on)} · {TX_KIND_LABELS[t.kind]}
                {companyLabelForTransaction(t, billingCompanies)
                  ? ` · ${companyLabelForTransaction(t, billingCompanies)}`
                  : ""}
                {showSource && ledgerSourceLabel(t.source) ? ` · ${ledgerSourceLabel(t.source)}` : ""}
              </p>
              <TransactionFiles files={files[t.id] || []} />
              <StatusChip tone={t.status === "posted" ? "gold" : t.status === "void" ? "red" : "amber"}>
                {statusLabel(t)}
              </StatusChip>
              {sepaBadge(t) ? <p className="text-xs font-semibold text-[var(--admin-navy)]">{sepaBadge(t)}</p> : null}
              {isLooseCredit(t) ? (
                <AttachCreditButton
                  transactionId={t.id}
                  customerId={t.customer_id}
                  label={t.label || ""}
                  amountLabel={formatMoney(Number(t.amount), t.currency)}
                />
              ) : null}
              {isReleasableCredit(t) ? (
                <UnmatchCreditButton
                  transactionId={t.id}
                  amountLabel={formatMoney(Number(t.amount), t.currency)}
                  source={t.source}
                />
              ) : null}
            </li>
          ))}
          {!filtered.length ? (
            <li className="px-4 py-8 text-center text-sm text-muted">
              {emptyMessage || ledgerEmptyMessage(transactions.length > 0)}
            </li>
          ) : null}
        </ul>
        <div className="hidden overflow-x-auto lg:block">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-[var(--admin-sky)]/70 font-label text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
              <tr>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Client</th>
                <th className="px-5 py-3">Libellé</th>
                <th className="px-5 py-3 text-right">Crédit</th>
                <th className="px-5 py-3">Statut</th>
                <th className="px-5 py-3">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((t) => (
                <tr key={t.id} className="align-top">
                  <td className="whitespace-nowrap px-5 py-3 text-muted">{formatDateFr(t.occurred_on)}</td>
                  <td className="px-5 py-3 font-medium text-[var(--admin-navy)]">
                    <Link
                      href={clientLedgerAdminHref(t.customer_id)}
                      className="underline-offset-2 hover:underline"
                      title="Transactions vues par ce client"
                    >
                      {byId.get(t.customer_id) || "—"}
                    </Link>
                  </td>
                  <td className="px-5 py-3">
                    <p className="font-medium text-[var(--admin-navy)]">{t.label}</p>
                    {sepaBadge(t) ? <p className="text-xs font-semibold text-[var(--admin-navy)]">{sepaBadge(t)}</p> : null}
                    <p className="text-xs text-muted">
                      {TX_KIND_LABELS[t.kind]}
                      {companyLabelForTransaction(t, billingCompanies)
                        ? ` · ${companyLabelForTransaction(t, billingCompanies)}`
                        : ""}
                      {showSource && ledgerSourceLabel(t.source) ? ` · ${ledgerSourceLabel(t.source)}` : ""}
                    </p>
                    <TransactionFiles files={files[t.id] || []} />
                  </td>
                  <td className="px-5 py-3 text-right font-semibold text-[var(--admin-navy)]">
                    {formatMoney(Number(t.amount), t.currency)}
                  </td>
                  <td className="px-5 py-3">
                    <StatusChip
                      tone={t.status === "posted" ? "gold" : t.status === "void" ? "red" : "amber"}
                    >
                      {statusLabel(t)}
                    </StatusChip>
                  </td>
                  <td className="px-5 py-3">
                    {isLooseCredit(t) ? (
                      <AttachCreditButton
                        transactionId={t.id}
                        customerId={t.customer_id}
                        label={t.label || ""}
                        amountLabel={formatMoney(Number(t.amount), t.currency)}
                      />
                    ) : null}
                    {isReleasableCredit(t) ? (
                      <UnmatchCreditButton
                        transactionId={t.id}
                        amountLabel={formatMoney(Number(t.amount), t.currency)}
                        source={t.source}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
              {!filtered.length ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-muted">
                    {emptyMessage || ledgerEmptyMessage(transactions.length > 0)}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
