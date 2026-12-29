"use client";

import { useState } from "react";
import { LedgerMovements } from "@/components/account/LedgerMovements";
import { Icon } from "@/components/crm/icons";
import type { LedgerMovementRow } from "@/lib/crm/ledger-movement";
import { formatMoney } from "@/lib/crm/money";
import {
  groupLedgerByDossier,
  type StatementBookingMeta,
  type StatementDossierGroup,
} from "@/lib/crm/statement-groups";

function travelerLine(names: string[]) {
  if (!names.length) return null;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]}, ${names[1]}`;
  return `${names[0]}, ${names[1]} +${names.length - 2}`;
}

function DossierCard({
  dossier,
  currency,
  defaultOpen,
}: {
  dossier: StatementDossierGroup;
  currency: string;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const travelers = travelerLine(dossier.travelers);
  return (
    <li
      className={`rounded-2xl border shadow-sm ${
        dossier.settled
          ? "border-[#d7e4d4] bg-[#f4f7f3]"
          : "border-[#e9e8e5] bg-white"
      }`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start justify-between gap-3 p-4 text-left"
      >
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-semibold leading-snug text-[var(--admin-navy)]">
              {dossier.reference || "Dossier"}
            </span>
            {dossier.statusLabel ? (
              <span className="rounded-full bg-[#efeeeb] px-2 py-0.5 text-[10px] font-semibold text-[var(--admin-navy)]">
                {dossier.statusLabel}
              </span>
            ) : null}
            {dossier.settled ? (
              <span className="rounded-full bg-[#dce8d8] px-2 py-0.5 text-[10px] font-semibold text-[#2f5d32]">
                Soldé
              </span>
            ) : null}
          </span>
          <span className="mt-1 block text-[14px] font-semibold leading-snug text-[var(--admin-navy)]">
            {dossier.destination}
          </span>
          {dossier.dates ? <span className="mt-0.5 block text-[13px] text-muted">{dossier.dates}</span> : null}
          {travelers ? <span className="mt-0.5 block break-words text-[13px] text-muted">{travelers}</span> : null}
          {dossier.holder && !dossier.travelers.some((name) => name.localeCompare(dossier.holder || "", "fr", { sensitivity: "accent" }) === 0) ? (
            <span className="mt-0.5 block text-[13px] text-muted">{dossier.holder}</span>
          ) : null}
          {dossier.tripPurposeLabel ? (
            <span className="mt-0.5 block text-[13px] text-muted">{dossier.tripPurposeLabel}</span>
          ) : null}
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <span className="whitespace-nowrap text-[15px] font-bold tracking-tight text-[var(--admin-navy)]">
            {dossier.settled ? "Soldé" : formatMoney(dossier.remaining, currency)}
          </span>
          <span className="mt-0.5 text-[11px] text-muted">
            {dossier.settled ? formatMoney(0, currency) : "Reste à payer"}
          </span>
          <Icon name="expand_more" className={`mt-1 h-4 w-4 text-muted transition ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      {open ? (
        <div className="space-y-3 border-t border-[#e9e8e5] bg-[#faf9f6] px-3 py-3">
          {dossier.expenses.length ? (
            <LedgerMovements rows={dossier.expenses} />
          ) : (
            <p className="px-1 text-[13px] text-muted">Aucune dépense sur ce dossier.</p>
          )}
          <p className="flex items-center justify-between px-1 text-[13px] font-semibold text-[var(--admin-navy)]">
            <span>Sous-total</span>
            <span>{formatMoney(dossier.billed, currency)}</span>
          </p>
          {dossier.payments.length ? (
            <>
              <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[#9c7c4e]">
                Paiements reçus
              </p>
              <LedgerMovements rows={dossier.payments} />
            </>
          ) : (
            <p className="px-1 text-[13px] text-muted">Aucun paiement rattaché à ce dossier.</p>
          )}
          <p className="flex items-center justify-between px-1 text-[13px] font-semibold text-[var(--admin-navy)]">
            <span>Reste à payer</span>
            <span>{formatMoney(dossier.remaining, currency)}</span>
          </p>
        </div>
      ) : null}
    </li>
  );
}

export function StatementDossiers({
  movements,
  bookings = [],
  currency = "EUR",
  emptyTitle = "Aucun mouvement",
  emptyDescription = "Les dépenses des séjours et les virements reçus apparaîtront ici.",
}: {
  movements: LedgerMovementRow[];
  bookings?: StatementBookingMeta[];
  currency?: string;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  const groups = groupLedgerByDossier(movements, bookings);
  if (!groups.dossiers.length && !groups.globalPayments.length && !groups.other.length) {
    return (
      <div className="rounded-2xl border border-dashed border-[#e5e3dc] bg-white px-4 py-6 text-center">
        <p className="font-semibold text-[var(--admin-navy)]">{emptyTitle}</p>
        <p className="mt-1 text-sm text-muted">{emptyDescription}</p>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {groups.dossiers.length ? (
        <ul className="m-0 list-none space-y-3 p-0">
          {groups.dossiers.map((dossier, index) => (
            <DossierCard key={dossier.bookingId} dossier={dossier} currency={currency} defaultOpen={index === 0} />
          ))}
        </ul>
      ) : null}
      {groups.globalPayments.length ? (
        <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
          <h3 className="font-display text-lg font-bold text-[var(--admin-navy)]">Paiements globaux</h3>
          <p className="mt-1 text-[13px] text-muted">Virements et crédits sans dossier.</p>
          <div className="mt-3">
            <LedgerMovements rows={groups.globalPayments} />
          </div>
        </section>
      ) : null}
      {groups.other.length ? (
        <section className="space-y-2">
          <h3 className="font-display text-lg font-bold text-[var(--admin-navy)]">Autres écritures</h3>
          <LedgerMovements rows={groups.other} />
        </section>
      ) : null}
    </div>
  );
}
