"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { CrmStripeTransaction } from "@/lib/crm/types";
import { formatDateFr, formatMoney } from "@/lib/crm/money";
import { stripeInboxEmptyMessage } from "@/lib/crm/launch-status";
import { stripeInboxCopy, stripeShownCandidate, stripeSuggestedCustomerId } from "@/lib/crm/stripe-inbox";
import { StatusChip } from "@/components/crm/ui";
import { BusyBar } from "@/components/crm/BusyBar";
import { ConfirmAction } from "@/components/crm/ConfirmAction";
import { CustomerPickDialog } from "@/components/admin/CustomerPickDialog";
import { Icon } from "@/components/crm/icons";
import { customerPickLabel, type PickableCustomer } from "@/lib/crm/customer-search";
import {
  initialCreditChoice,
  type CreditChoice,
  type CreditCompanyOption,
} from "@/lib/crm/shared-company-credit";
import {
  emptyPaymentTarget,
  paymentTargetError,
  PaymentTargetFields,
  type PaymentTargetValue,
} from "@/components/admin/PaymentTargetFields";
import {
  matchStripeReasonLabel,
  stripeInboxMethodCaption,
  stripePossibleClientsLabel,
  stripeStatusLabel,
  stripeStatusTone,
  stripeSyncSummary,
} from "@/lib/crm/stripe-labels";

type StripeSuggestion = {
  customer_id: string;
  score: number;
  reason: string;
  label: string;
};

export function StripeInbox({
  rows,
  customers,
  suggestions: suggestionsById,
  companies = [],
  companySuggestions: companySuggestionsById = {},
  pendingCompanies = {},
  configured,
  canBackfill = false,
}: {
  rows: CrmStripeTransaction[];
  customers: PickableCustomer[];
  suggestions: Record<string, StripeSuggestion[]>;
  companies?: CreditCompanyOption[];
  companySuggestions?: Record<string, string[]>;
  pendingCompanies?: Record<string, { legalName: string; detail: string }>;
  configured: boolean;
  canBackfill?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, CreditChoice>>({});
  const [pickerRow, setPickerRow] = useState<string | null>(null);
  const [linkFor, setLinkFor] = useState<Record<string, PaymentTargetValue>>({});
  const [scope, setScope] = useState<"unmatched" | "all">("unmatched");
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const shown = scope === "unmatched" ? rows.filter((row) => row.status === "unmatched") : rows;

  const byId = useMemo(() => new Map(customers.map((customer) => [customer.id, customer])), [customers]);
  const suggestions = useMemo(
    () => new Map<string, StripeSuggestion[]>(Object.entries(suggestionsById)),
    [suggestionsById]
  );

  function chosenFor(rowId: string) {
    return initialCreditChoice({
      picked: choice[rowId],
      companyIds: companySuggestionsById[rowId] || [],
      personId: stripeSuggestedCustomerId(suggestions.get(rowId) || []),
      pending: Boolean(pendingCompanies[rowId]),
    });
  }

  async function sync() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/stripe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Synchronisation impossible. Réessayez.");
        return;
      }
      setMessage(
        stripeSyncSummary(Number(json.fetched || 0), Number(json.inserted || 0))
      );
      router.refresh();
    } catch {
      setError("Connexion interrompue. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  async function backfill(confirm: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/stripe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "backfill", confirmer: confirm }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "La relecture Stripe n’a pas abouti. Réessayez.");
        return null;
      }
      const count = Array.isArray(json.lignes) ? json.lignes.length : 0;
      setPreviewCount(count);
      if (!confirm) {
        setMessage(
          count
            ? `${count} paiement${count > 1 ? "s" : ""} peuvent recevoir un nom ou un e-mail. Rien n’est crédité.`
            : "Chaque paiement en attente a déjà un nom et un e-mail."
        );
        return null;
      }
      setPreviewCount(null);
      setMessage(`${Number(json.ecrit || 0)} paiement${Number(json.ecrit || 0) > 1 ? "s" : ""} complété${Number(json.ecrit || 0) > 1 ? "s" : ""}. Aucun crédit.`);
      router.refresh();
      return null;
    } catch {
      setError("Connexion interrompue. Réessayez.");
      return "Connexion interrompue. Réessayez.";
    } finally {
      setBusy(false);
    }
  }

  async function post(id: string, body: Record<string, unknown>, failure: string) {
    setRowBusy(id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/stripe/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || failure);
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setError("Connexion interrompue. Réessayez.");
    } finally {
      setRowBusy(null);
    }
  }

  /** Crédite le client : seulement au clic de confirmation. Renvoie l’erreur à afficher, sinon null. */
  async function match(id: string, gross: number, currency: string) {
    const selected = chosenFor(id);
    if (!selected) {
      setError("Choisissez le client ou la société à créditer.");
      setPickerRow(id);
      return "Choisissez le client ou la société à créditer.";
    }
    const link = linkFor[id] || emptyPaymentTarget();
    if (selected.kind === "company") {
      const targetError = paymentTargetError(
        { ...link, payerKind: "company", sharedCompanyId: selected.id },
        { bookingOptional: true }
      );
      if (targetError) {
        setError(targetError);
        return targetError;
      }
      const ok = await post(
        id,
        { shared_company_id: selected.id, lier: true, booking_id: link.bookingId, payer_kind: "company" },
        "Crédit impossible. Réessayez."
      );
      if (!ok) return "Crédit impossible. Réessayez.";
      setMessage(`Crédit enregistré sur le compte société : ${formatMoney(gross, currency)}.`);
      return null;
    }
    const customerId = selected.id;
    const targetError = paymentTargetError(link, { bookingOptional: true });
    if (targetError) {
      setError(targetError);
      return targetError;
    }
    const ok = await post(
      id,
      {
        customer_id: customerId,
        lier: true,
        booking_id: link.bookingId,
        payer_kind: link.payerKind,
        billing_company_id: link.payerKind === "company" ? link.companyId : null,
      },
      "Crédit impossible. Réessayez."
    );
    if (!ok) return "Crédit impossible. Réessayez.";
    setMessage(`Crédit enregistré : ${formatMoney(gross, currency)}.`);
    return null;
  }

  return (
    <div className="space-y-4">
      <BusyBar active={busy} label="Synchronisation…" />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={sync}
          disabled={busy || !configured}
          className="admin-af-btn rounded-full px-4 py-2 text-sm"
        >
          {busy ? "Synchronisation…" : "Synchroniser Stripe"}
        </button>
        {configured ? (
          <p className="text-sm text-muted">Paiements reçus : Créditer ou Refuser. Un paiement dont le client est dans la fiche est crédité tout seul. L’e-mail reste une proposition.</p>
        ) : null}
        {canBackfill && configured ? (
          <button
            type="button"
            onClick={() => void backfill(false)}
            disabled={busy}
            className="rounded-full border border-border px-4 py-2 text-sm font-semibold text-[var(--admin-navy)]"
          >
            Compléter les payeurs
          </button>
        ) : null}
        {canBackfill && previewCount ? (
          <ConfirmAction
            size="sm"
            label="Écrire les noms et les e-mails"
            confirmLabel="Compléter"
            question="Compléter le nom et l’e-mail des paiements encore ouverts ? Aucun montant n’est crédité."
            busyLabel="Relecture…"
            disabled={busy}
            className="admin-af-btn rounded-full px-4 py-2 text-sm"
            onConfirm={() => backfill(true)}
          />
        ) : null}
        <button
          type="button"
          onClick={() => setScope((current) => (current === "unmatched" ? "all" : "unmatched"))}
          className="rounded-full border border-border px-4 py-2 text-sm font-semibold text-[var(--admin-navy)]"
        >
          {scope === "unmatched" ? "Voir tous les crédits" : "Seulement à rapprocher"}
        </button>
      </div>
      {message ? <p className="text-sm text-muted">{message}</p> : null}
      {error ? <p className="text-sm text-accent">{error}</p> : null}
      <ul className="admin-af-card divide-y divide-border rounded-3xl">
        {shown.map((row) => {
          const candidates = suggestions.get(row.id) || [];
          const top = stripeShownCandidate(candidates);
          const selected = chosenFor(row.id);
          const chosenCompany = selected?.kind === "company" ? companies.find((company) => company.id === selected.id) : undefined;
          const chosen = selected?.kind === "person" ? byId.get(selected.id) : undefined;
          const companyProposal = (companySuggestionsById[row.id] || [])
            .map((id) => companies.find((company) => company.id === id))
            .find((company) => company);
          const pending = pendingCompanies[row.id];
          const signed = `+${formatMoney(Number(row.amount), row.currency)}`;
          const { sender, designation } = stripeInboxCopy(row);
          const method = stripeInboxMethodCaption(row.method, row.last4);
          return (
            <li key={row.id} className="px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-medium">
                    {sender} · {signed}
                  </p>
                  <p className="text-xs text-muted">
                    {formatDateFr(row.booked_at)} · {method}
                    {designation ? ` · ${designation}` : ""}
                    {row.payer_email ? ` · ${row.payer_email}` : ""}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip tone={stripeStatusTone(row.status)}>{stripeStatusLabel(row.status)}</StatusChip>
                    {row.status === "unmatched" && companyProposal ? (
                      <span className="text-xs font-semibold text-[#9e7e51]">
                        Proposition : {companyProposal.label} (compte société)
                      </span>
                    ) : null}
                    {row.status === "unmatched" && pending ? (
                      <span className="text-xs font-semibold text-[#9e7e51]">{pending.detail}</span>
                    ) : null}
                    {row.status === "unmatched" && !companyProposal && top ? (
                      <span className="text-xs font-semibold text-[#9e7e51]">
                        Proposition : {top.label} ({matchStripeReasonLabel(top.reason)})
                      </span>
                    ) : null}
                  </div>
                </div>
                {row.status === "unmatched" ? (
                  <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
                    <div className="w-full">
                      <BusyBar active={rowBusy === row.id} label="Crédit…" />
                    </div>
                    <button
                      type="button"
                      disabled={rowBusy === row.id}
                      onClick={() => setPickerRow(row.id)}
                      aria-haspopup="dialog"
                      aria-expanded={pickerRow === row.id}
                      aria-label="Choisir le client à créditer"
                      className="inline-flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-white px-3 py-2 text-left text-sm text-[var(--admin-navy)] sm:min-w-[12rem] sm:max-w-xs sm:w-auto"
                    >
                      <span className="min-w-0 truncate">
                        {chosenCompany
                          ? chosenCompany.legalName
                          : chosen
                            ? customerPickLabel(chosen)
                            : candidates.length
                              ? stripePossibleClientsLabel(candidates.length)
                              : "Choisir un client…"}
                      </span>
                      <Icon name="search" className="h-4 w-4 shrink-0 text-muted" />
                    </button>
                    {chosenCompany || chosen ? (
                      <div className="w-full basis-full">
                        <PaymentTargetFields
                          customerId={chosen?.id || ""}
                          sharedCompany={chosenCompany ? { id: chosenCompany.id, legalName: chosenCompany.legalName } : null}
                          label={`${row.payer_name || ""} ${row.reference || ""}`}
                          value={linkFor[row.id] || emptyPaymentTarget()}
                          onChange={(next) => setLinkFor((current) => ({ ...current, [row.id]: next }))}
                          disabled={rowBusy === row.id}
                          bookingOptional
                        />
                      </div>
                    ) : null}
                    {chosenCompany || chosen ? (
                      <ConfirmAction
                        size="sm"
                        label={`Créditer ${chosenCompany ? chosenCompany.legalName : customerPickLabel(chosen!)}`}
                        confirmLabel="Créditer"
                        question={
                          chosenCompany
                            ? `Créditer ${signed} au compte société ${chosenCompany.legalName} ? Les admins et les co-admins le voient.`
                            : `Créditer ${signed} au compte de ${customerPickLabel(chosen!)} ?`
                        }
                        hint={
                          chosenCompany
                            ? "Le crédit entre au grand livre de la société, pas sur un compte personnel. Un paiement crédité ne se rapproche plus."
                            : "Le crédit entre au grand livre et dans l’espace du client. Un paiement crédité ne se rapproche plus."
                        }
                        busyLabel="Crédit…"
                        disabled={rowBusy === row.id}
                        className="admin-af-btn rounded-full px-3 py-1 text-sm"
                        onConfirm={() => match(row.id, Number(row.amount), row.currency)}
                      />
                    ) : (
                      <button
                        type="button"
                        disabled={rowBusy === row.id}
                        className="admin-af-btn rounded-full px-3 py-1 text-sm"
                        onClick={() => void match(row.id, Number(row.amount), row.currency)}
                      >
                        Créditer…
                      </button>
                    )}
                    <ConfirmAction
                      size="sm"
                      tone="danger"
                      label="Refuser"
                      confirmLabel="Refuser le paiement"
                      question="Refuser ce paiement ? Il sort des crédits à encaisser, sans créditer personne."
                      disabled={rowBusy === row.id}
                      className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted"
                      onConfirm={async () =>
                        (await post(row.id, { action: "refuse" }, "Impossible de refuser ce paiement.")) ? null : "Impossible de refuser ce paiement."
                      }
                    />
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
        {!shown.length ? (
          <li className="px-5 py-8 text-center text-sm text-muted">
            {rows.length && scope === "unmatched"
              ? "Aucun crédit à rapprocher."
              : stripeInboxEmptyMessage({ configured })}
          </li>
        ) : null}
      </ul>
      <CustomerPickDialog
        open={Boolean(pickerRow)}
        customers={customers}
        companies={companies}
        suggestedCompanyIds={pickerRow ? companySuggestionsById[pickerRow] || [] : []}
        pendingCompany={pickerRow ? pendingCompanies[pickerRow] || null : null}
        suggestedIds={pickerRow ? (suggestions.get(pickerRow) || []).map((candidate) => candidate.customer_id) : []}
        selectedId={pickerRow ? chosenFor(pickerRow)?.id || "" : ""}
        title="Créditer un client"
        onSelectCompany={(company) => {
          if (!pickerRow) return;
          setChoice((current) => ({ ...current, [pickerRow]: { kind: "company", id: company.id } }));
          setLinkFor((current) => ({
            ...current,
            [pickerRow]: { bookingId: "", payerKind: "company", companyId: "", sharedCompanyId: company.id },
          }));
          setError(null);
        }}
        onSelect={(customer) => {
          if (!pickerRow) return;
          setChoice((current) => ({ ...current, [pickerRow]: { kind: "person", id: customer.id } }));
          setLinkFor((current) => ({ ...current, [pickerRow]: emptyPaymentTarget() }));
          setError(null);
        }}
        onClose={() => setPickerRow(null)}
      />
    </div>
  );
}
