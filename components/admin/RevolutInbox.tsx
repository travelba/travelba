"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CrmRevolutTransaction } from "@/lib/crm/types";
import { formatDateFr, formatMoney } from "@/lib/crm/money";
import { revolutInboxEmptyMessage } from "@/lib/crm/launch-status";
import { revolutInboxCopy, revolutInboxVisible } from "@/lib/crm/revolut-inbox";
import { revolutRowCollectable } from "@/lib/crm/revolut-classify";
import { StatusChip } from "@/components/crm/ui";
import { BusyBar } from "@/components/crm/BusyBar";
import { ConfirmAction } from "@/components/crm/ConfirmAction";
import { CustomerPickDialog } from "@/components/admin/CustomerPickDialog";
import { Icon } from "@/components/crm/icons";
import {
  customerPickLabel,
  type PickableCustomer,
} from "@/lib/crm/customer-search";
import {
  possibleClientsLabel,
  revolutInboxStatus,
  revolutSyncSummary,
} from "@/lib/crm/revolut-labels";
import {
  matchReasonLabel,
  suggestedCustomerId,
  type RevolutMatchCandidate,
} from "@/lib/crm/revolut-match";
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

/** Crédits Revolut reçus : chaque ligne attend le clic Créditer. Les sorties sont dans À pointer. */
export function RevolutInbox({
  rows,
  customers,
  suggestions: suggestionsById,
  companies = [],
  companySuggestions: companySuggestionsById = {},
  pendingCompanies = {},
  /** Clients qui ont crédit et Pro : le virement reçu attend le compte. */
  accounts = {},
  configured,
  connected,
  hasClientId,
  initialMessage = null,
}: {
  rows: CrmRevolutTransaction[];
  customers: PickableCustomer[];
  /** Candidats par ligne, calculés côté serveur (l’IBAN ne quitte pas le serveur). */
  suggestions: Record<string, RevolutMatchCandidate[]>;
  companies?: CreditCompanyOption[];
  companySuggestions?: Record<string, string[]>;
  pendingCompanies?: Record<string, { legalName: string; detail: string }>;
  accounts?: Record<string, { id: string; label: string }[]>;
  configured: boolean;
  connected: boolean;
  hasClientId: boolean;
  initialMessage?: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(initialMessage);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, CreditChoice>>({});
  const [accountFor, setAccountFor] = useState<Record<string, string>>({});
  const [linkFor, setLinkFor] = useState<Record<string, PaymentTargetValue>>({});
  const [pickerRow, setPickerRow] = useState<string | null>(null);
  const [scope, setScope] = useState<"unmatched" | "all">("unmatched");
  const shown = useMemo(() => {
    const visible = rows.filter((row) => revolutInboxVisible(row, rows, scope));
    const rank = (row: CrmRevolutTransaction) =>
      row.category === "frais" ? 3 : row.parent_id && row.category === "remboursement" ? 2 : row.category === "stripe_paiement" ? 1 : 0;
    return [...visible].sort((left, right) => {
      const time = String(right.booked_at || "").localeCompare(String(left.booked_at || ""));
      if (time !== 0) return time;
      const group = String(left.parent_id || left.id).localeCompare(String(right.parent_id || right.id));
      if (group !== 0) return group;
      return rank(left) - rank(right);
    });
  }, [rows, scope]);

  const byId = useMemo(
    () => new Map(customers.map((c) => [c.id, c])),
    [customers]
  );

  const suggestions = useMemo(
    () => new Map<string, RevolutMatchCandidate[]>(Object.entries(suggestionsById)),
    [suggestionsById]
  );

  /** Société partagée d’abord. Sinon l’unique personne fiable, même sans compte société. */
  function chosenFor(rowId: string) {
    return initialCreditChoice({
      picked: choice[rowId],
      companyIds: companySuggestionsById[rowId] || [],
      personId: suggestedCustomerId(suggestions.get(rowId) || []),
    });
  }

  function connect() {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- route API qui redirige vers l’OAuth Revolut : navigation complète voulue, pas une page
    window.location.assign("/api/admin/revolut/oauth");
  }

  async function sync() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/revolut", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Synchronisation impossible. Réessayez.");
        return;
      }
      setMessage(revolutSyncSummary(Number(json.fetched || 0), Number(json.inserted || 0)));
      router.refresh();
    } catch {
      setError("Connexion interrompue. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  async function post(id: string, body: Record<string, unknown>, failure: string) {
    setRowBusy(id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/revolut/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; deja?: boolean };
      if (!res.ok) {
        setError(json.error || failure);
        return null;
      }
      router.refresh();
      return json;
    } catch {
      setError("Connexion interrompue. Réessayez.");
      return null;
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
      const json = await post(
        id,
        {
          shared_company_id: selected.id,
          lier: true,
          booking_id: link.bookingId,
          payer_kind: "company",
        },
        "Crédit impossible. Réessayez."
      );
      if (!json) return "Crédit impossible. Réessayez.";
      setMessage(`Crédit enregistré sur le compte société : ${formatMoney(gross, currency)}.`);
      return null;
    }
    const customerId = selected.id;
    const choices = accounts[customerId] || [];
    const billingCompanyId =
      choices.length > 1 ? accountFor[id] || "" : link.payerKind === "company" ? link.companyId : "";
    if (choices.length > 1 && !choices.some((account) => account.id === billingCompanyId)) {
      setError("Choisissez le compte : crédit ou Pro.");
      return "Choisissez le compte : crédit ou Pro.";
    }
    const targetError = paymentTargetError(link, { bookingOptional: true });
    if (targetError) {
      setError(targetError);
      return targetError;
    }
    const json = await post(
      id,
      {
        customer_id: customerId,
        lier: true,
        booking_id: link.bookingId,
        payer_kind: link.payerKind,
        billing_company_id: billingCompanyId || null,
      },
      "Crédit impossible. Réessayez."
    );
    if (!json) return "Crédit impossible. Réessayez.";
    if (json.deja) {
      setMessage("Virement Stripe (déjà encaissé via Stripe). Aucun second crédit.");
      return null;
    }
    setMessage(`Crédit enregistré : ${formatMoney(gross, currency)}.`);
    return null;
  }

  return (
    <div className="space-y-4">
      {!hasClientId ? (
        <div className="admin-af-card space-y-2 rounded-3xl border border-amber-200/80 bg-amber-50/50 px-5 py-4 text-sm text-[var(--admin-navy)]">
          <p className="font-semibold">Finaliser l’app Revolut Business</p>
          <p className="text-muted">
            Client ID manquant côté serveur. Après connexion, les virements reçus apparaîtront ici.
          </p>
        </div>
      ) : null}
      <BusyBar active={busy} label="Synchronisation…" />
      <div className="flex flex-wrap items-center gap-3">
        {connected ? (
          <p className="rounded-full bg-[var(--admin-sky)] px-4 py-2 text-sm font-semibold text-[var(--admin-navy)]">
            Compte relié
          </p>
        ) : (
          <button
            type="button"
            onClick={connect}
            disabled={!configured}
            className="rounded-full bg-[var(--admin-sky)] px-4 py-2 text-sm font-semibold text-[var(--admin-navy)] disabled:opacity-50"
          >
            Connecter Revolut
          </button>
        )}
        <button
          type="button"
          onClick={sync}
          disabled={busy || !configured || !connected}
          className="admin-af-btn rounded-full px-4 py-2 text-sm"
        >
          {busy ? "Synchronisation…" : "Synchroniser Revolut"}
        </button>
        {configured && connected ? (
          <p className="text-sm text-muted">Paiements reçus : Créditer ou Refuser. Rien n’est crédité sans ce clic.</p>
        ) : null}
        <button
          type="button"
          onClick={() => setScope((current) => (current === "unmatched" ? "all" : "unmatched"))}
          className="rounded-full border border-border px-4 py-2 text-sm font-semibold text-[var(--admin-navy)]"
        >
          {scope === "unmatched" ? "Voir tous les virements" : "Seulement à encaisser"}
        </button>
      </div>
      {message ? <p className="text-sm text-muted">{message}</p> : null}
      {error ? <p className="text-sm text-accent">{error}</p> : null}
      <ul aria-label="Virements Revolut" className="admin-af-card divide-y divide-border rounded-3xl">
        {shown.map((r) => {
          const candidates = suggestions.get(r.id) || [];
          const suggestedId = suggestedCustomerId(candidates);
          const certain = suggestedId ? candidates.find((c) => c.customer_id === suggestedId) : undefined;
          const top =
            r.category === "stripe_paiement"
              ? candidates.find((candidate) =>
                  ["email", "stripe_history", "piece", "metadata", "stripe_customer", "stripe"].includes(candidate.reason)
                ) || certain
              : certain;
          const selected = chosenFor(r.id);
          const chosenCompany = selected?.kind === "company" ? companies.find((company) => company.id === selected.id) : undefined;
          const chosen = selected?.kind === "person" ? byId.get(selected.id) : undefined;
          const companyProposal = (companySuggestionsById[r.id] || [])
            .map((id) => companies.find((company) => company.id === id))
            .find(Boolean);
          const pending = pendingCompanies[r.id];
          const amount = Number(r.amount);
          const signed = `${amount < 0 ? "−" : "+"}${formatMoney(Math.abs(amount), r.currency)}`;
          const { sender, designation } = revolutInboxCopy(r);
          const tone = revolutInboxStatus(r);
          const collect = revolutRowCollectable(r);
          return (
            <li key={r.id} className="px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="break-words font-medium">
                    {sender} · {signed}
                  </p>
                  <p className="text-xs text-muted">
                    {formatDateFr(r.booked_at)}
                    {designation ? ` · ${designation}` : ""}
                    {r.stripe_line?.email ? ` · ${r.stripe_line.email}` : ""}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip tone={tone.tone}>{tone.label}</StatusChip>
                    {r.stripe_line?.booking_id ? (
                      <Link
                        href={`/admin/reservations/${r.stripe_line.booking_id}`}
                        className="text-xs font-semibold text-[var(--admin-navy)] underline"
                      >
                        Dossier {r.stripe_line.dossier_ref || ""}
                      </Link>
                    ) : null}
                    {r.status === "unmatched" && companyProposal ? (
                      <span className="text-xs font-semibold text-[#9e7e51]">
                        Proposition : {companyProposal.label} (compte société)
                      </span>
                    ) : null}
                    {r.status === "unmatched" && pending ? (
                      <span className="text-xs font-semibold text-[#9e7e51]">{pending.detail}</span>
                    ) : null}
                    {r.status === "unmatched" && !companyProposal && top ? (
                      <span className="text-xs font-semibold text-[#9e7e51]">
                        Proposition : {top.label} ({matchReasonLabel(top.reason)})
                      </span>
                    ) : null}
                  </div>
                </div>
                {collect ? (
                  <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
                    <div className="w-full">
                      <BusyBar active={rowBusy === r.id} label="Crédit…" />
                    </div>
                    <button
                      type="button"
                      disabled={rowBusy === r.id}
                      onClick={() => setPickerRow(r.id)}
                      aria-haspopup="dialog"
                      aria-expanded={pickerRow === r.id}
                      aria-label="Choisir le client à créditer"
                      className="inline-flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-white px-3 py-2 text-left text-sm text-[var(--admin-navy)] sm:min-w-[12rem] sm:max-w-xs sm:w-auto"
                    >
                      <span className="min-w-0 truncate">
                        {chosenCompany
                          ? chosenCompany.legalName
                          : chosen
                            ? customerPickLabel(chosen)
                            : candidates.length
                              ? possibleClientsLabel(candidates.length)
                              : "Choisir un client…"}
                      </span>
                      <Icon name="search" className="h-4 w-4 shrink-0 text-muted" />
                    </button>
                    {chosen && (accounts[chosen.id] || []).length > 1 ? (
                      <label className="flex w-full flex-col gap-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted sm:w-auto">
                        Compte
                        <select
                          value={accountFor[r.id] || ""}
                          disabled={rowBusy === r.id}
                          onChange={(event) =>
                            setAccountFor((current) => ({ ...current, [r.id]: event.target.value }))
                          }
                          aria-label="Compte qui reçoit le virement"
                          className="rounded-xl border border-border bg-white px-3 py-2 text-sm font-medium normal-case tracking-normal text-[var(--admin-navy)]"
                        >
                          <option value="">Choisir…</option>
                          {(accounts[chosen.id] || []).map((account) => (
                            <option key={account.id} value={account.id}>
                              {account.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    {chosenCompany || chosen ? (
                      <div className="w-full basis-full">
                        <PaymentTargetFields
                          customerId={chosen?.id || ""}
                          sharedCompany={chosenCompany ? { id: chosenCompany.id, legalName: chosenCompany.legalName } : null}
                          preferredCompanyId={
                            selected?.kind === "person"
                              ? candidates.find((candidate) => candidate.customer_id === selected.id)?.billing_company_id || ""
                              : ""
                          }
                          companyHint={
                            selected?.kind === "person" &&
                            candidates.find((candidate) => candidate.customer_id === selected.id)?.reason === "piece"
                              ? "Facture"
                              : ""
                          }
                          label={`${sender} ${designation}`}
                          value={linkFor[r.id] || emptyPaymentTarget()}
                          onChange={(next) => setLinkFor((current) => ({ ...current, [r.id]: next }))}
                          disabled={rowBusy === r.id}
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
                            ? "Le crédit entre au grand livre de la société, pas sur un compte personnel. Un virement crédité ne se rapproche plus."
                            : "Le crédit entre au grand livre et dans l’espace du client. Un virement crédité ne se rapproche plus."
                        }
                        busyLabel="Crédit…"
                        disabled={rowBusy === r.id}
                        className="admin-af-btn admin-tap inline-flex min-h-11 items-center rounded-full px-4 text-sm"
                        onConfirm={() => match(r.id, Number(r.amount), r.currency)}
                      />
                    ) : (
                      <button
                        type="button"
                        disabled={rowBusy === r.id}
                        className="admin-af-btn admin-tap inline-flex min-h-11 items-center rounded-full px-4 text-sm"
                        onClick={() => void match(r.id, Number(r.amount), r.currency)}
                      >
                        Créditer…
                      </button>
                    )}
                    <ConfirmAction
                      size="sm"
                      tone="danger"
                      label="Refuser"
                      confirmLabel="Refuser le virement"
                      question="Refuser ce virement ? Il sort des crédits à encaisser, sans créditer personne."
                      disabled={rowBusy === r.id}
                      className="admin-tap inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-semibold text-muted"
                      onConfirm={async () =>
                        (await post(r.id, { action: "refuse" }, "Impossible de refuser ce mouvement."))
                          ? null
                          : "Impossible de refuser ce mouvement."
                      }
                    />
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
        {!shown.length ? (
          <li className="space-y-3 px-5 py-8 text-center text-sm text-muted">
            <p>
              {rows.length && scope === "unmatched"
                ? "Aucun virement à encaisser."
                : revolutInboxEmptyMessage({ configured, connected })}
            </p>
            {configured && !connected ? (
              <button
                type="button"
                onClick={connect}
                className="inline-flex rounded-full bg-[var(--admin-navy)] px-4 py-2 text-sm font-semibold text-white"
              >
                Connecter Revolut
              </button>
            ) : null}
          </li>
        ) : null}
      </ul>
      <CustomerPickDialog
        open={Boolean(pickerRow)}
        customers={customers}
        companies={companies}
        suggestedCompanyIds={pickerRow ? companySuggestionsById[pickerRow] || [] : []}
        pendingCompany={pickerRow ? pendingCompanies[pickerRow] || null : null}
        suggestedIds={pickerRow ? (suggestions.get(pickerRow) || []).map((c) => c.customer_id) : []}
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
          setAccountFor((current) => ({ ...current, [pickerRow]: "" }));
          setLinkFor((current) => ({ ...current, [pickerRow]: emptyPaymentTarget() }));
          setError(null);
        }}
        onClose={() => setPickerRow(null)}
      />
    </div>
  );
}
