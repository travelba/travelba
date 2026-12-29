"use client";

import { useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { UnmatchCreditButton } from "@/components/admin/UnmatchCreditButton";
import { VoidMovementButton } from "@/components/admin/VoidMovementButton";
import type { LedgerMovementRow } from "@/lib/crm/ledger-movement";
import { ledgerTravelerLabel } from "@/lib/crm/ledger-travelers";

export type { LedgerMovementRow };

export function LedgerMovements({ rows }: { rows: LedgerMovementRow[] }) {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <ul className="m-0 list-none space-y-2 p-0 marker:content-none">
      {rows.map((row) => {
        const open = openId === row.id;
        const travelers = ledgerTravelerLabel(row.travelerNames);
        const travelersFull = ledgerTravelerLabel(row.travelerNames, 0);
        return (
          <li
            key={row.id}
            className="rounded-xl border border-[#e9e8e5]/60 bg-white shadow-sm"
          >
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpenId(open ? null : row.id)}
              className="flex w-full items-start justify-between gap-3 p-4 text-left"
            >
              <span className="flex min-w-0 items-start gap-3">
                <span
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                    row.credit
                      ? "bg-[var(--admin-gold)]/15 text-[var(--admin-navy)]"
                      : "bg-[#efeeeb] text-[var(--admin-navy)]"
                  }`}
                >
                  <Icon
                    name={row.credit ? "south_west" : "receipt_long"}
                    className="h-[22px] w-[22px]"
                  />
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold leading-snug text-[var(--admin-navy)]">
                    {row.title}
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-muted">
                    {row.occurredLabel}
                  </span>
                  {row.whenWhere ? (
                    <span className="mt-0.5 block text-[13px] leading-snug text-muted">{row.whenWhere}</span>
                  ) : null}
                  {travelers ? (
                    <span className="mt-0.5 block break-words text-[13px] leading-snug text-muted">{travelers}</span>
                  ) : null}
                  {row.reference && !row.title.includes(row.reference) ? (
                    <span className="mt-0.5 block text-[13px] leading-snug text-muted">{row.reference}</span>
                  ) : null}
                  {row.companyLabel ? (
                    <span className="mt-0.5 block text-[13px] leading-snug text-[var(--admin-navy)]">
                      Facturé à {row.companyLabel}
                    </span>
                  ) : null}
                  {row.tripPurposeLabel ? (
                    <span className="mt-0.5 block text-[13px] leading-snug text-muted">{row.tripPurposeLabel}</span>
                  ) : null}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end">
                <span className="whitespace-nowrap text-[16px] font-bold tracking-tight text-[var(--admin-navy)]">
                  {row.amountLabel}
                </span>
                <span
                  className={`mt-1 inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                    row.badge === "En cours"
                      ? "border-[#e5d3b3] bg-[#fbf7ec] text-[#7a6240]"
                      : row.badge === "Refusé"
                        ? "border-[#e7c8c4] bg-[#fdf6f5] text-[#7a3b36]"
                        : row.credit
                          ? "border-[var(--admin-gold)]/30 bg-[var(--admin-gold)]/15 text-[var(--admin-navy)]"
                          : "border-[#e5e3dc] bg-[#efeeeb] text-[#44474c]"
                  }`}
                >
                  {row.badge || (row.credit ? "Encaissé" : "Posté")}
                </span>
                <Icon
                  name="expand_more"
                  className={`mt-1 h-4 w-4 text-muted transition ${open ? "rotate-180" : ""}`}
                />
              </span>
            </button>
            {row.mb3mLabel ? (
              <div className="px-4 pb-3 pl-[4.25rem]">
                {row.mb3mHref ? (
                  <Link
                    href={row.mb3mHref}
                    target="_blank"
                    className="text-[13px] font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
                  >
                    {row.mb3mLabel}
                  </Link>
                ) : (
                  <p className="m-0 text-[13px] leading-snug text-muted">{row.mb3mLabel}</p>
                )}
              </div>
            ) : null}
            {open ? (
              <div className="space-y-1 border-t border-[#e9e8e5] px-4 py-3 text-[13px] text-[var(--admin-navy)]">
                {row.whenWhere ? (
                  <p>
                    <span className="text-muted">Mouvement du </span>
                    {row.occurredLabel}
                  </p>
                ) : null}
                {travelersFull ? <p className="break-words">{travelersFull}</p> : null}
                <p>
                  <span className="text-muted">Type · </span>
                  {row.kindLabel}
                </p>
                {row.reference ? (
                  <p>
                    <span className="text-muted">Référence · </span>
                    {row.reference}
                  </p>
                ) : null}
                {row.companyLabel ? (
                  <p>
                    <span className="text-muted">Société · </span>
                    {row.companyLabel}
                  </p>
                ) : null}
                {row.carnetHref ? (
                  <Link
                    href={row.carnetHref}
                    className="inline-flex pt-1 text-sm font-semibold text-[var(--admin-navy)]"
                  >
                    {row.carnetLabel || "Accéder à ma réservation"}
                  </Link>
                ) : null}
              </div>
            ) : null}
            {row.unmatchable ? (
              <div className="px-4 pb-3">
                <UnmatchCreditButton
                  transactionId={row.id}
                  amountLabel={row.amountLabel.replace(/^[+−-]/, "")}
                  source={row.source}
                />
              </div>
            ) : null}
            {row.cancellable ? (
              <VoidMovementButton transactionId={row.id} amountLabel={row.amountLabel.replace(/^[+−-]/, "")} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
