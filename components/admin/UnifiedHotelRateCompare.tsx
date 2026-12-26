"use client";

import {
  deskCommissionCaption,
  deskRateDeltaLabel,
  deskStartingPriceMeta,
  deskVipPerkBadges,
  formatDeskRateCancellation,
  type DeskComparedRate,
} from "@/lib/crm/hotel-providers/desk-rate-compare";
import { deskTaxesOnSiteLabel } from "@/lib/crm/hotel-providers/rate-dedupe";
import {
  formatComparedNet,
  formatComparedNightly,
  ratehawkAgencyPriceNote,
} from "@/lib/crm/hotel-providers/desk-view";

export function DeskStartingPrice({
  rate,
  nights,
  refreshed,
}: {
  rate: DeskComparedRate;
  nights: number;
  refreshed?: boolean;
}) {
  const meta = deskStartingPriceMeta(rate);
  return (
    <div className="shrink-0 sm:text-right" data-desk-starting-price="1">
      <p className="text-xs uppercase tracking-wide text-muted">À partir de</p>
      <p className="font-display text-xl font-bold text-[var(--admin-navy)]">{formatComparedNet(rate)}</p>
      {formatComparedNightly(rate, nights) ? (
        <p className="text-xs text-muted">{formatComparedNightly(rate, nights)} / nuit</p>
      ) : null}
      {meta.provider ? <p className="text-xs font-semibold text-[var(--admin-navy)]">{meta.provider}</p> : null}
      {meta.netLine ? (
        <p className="text-sm font-medium text-[var(--admin-navy)]/80 md:text-xs md:font-normal md:text-muted">{meta.netLine}</p>
      ) : null}
      {meta.commissionLine ? (
        <p className="text-sm font-medium text-[var(--admin-navy)]/80 md:text-xs md:font-normal md:text-muted">{meta.commissionLine}</p>
      ) : null}
      {refreshed ? <p className="text-xs text-muted">Tarif actualisé</p> : null}
    </div>
  );
}

export function DeskRatePerkPills({ perks }: { perks?: string[] }) {
  const badges = deskVipPerkBadges(perks);
  if (!badges.length) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-1" data-desk-vip-perks="1">
      {badges.map((badge) => (
        <li
          key={badge}
          className="max-w-full whitespace-normal rounded-full border border-[var(--admin-gold)]/50 bg-[#f6f1e8] px-2 py-0.5 text-[11px] font-semibold leading-snug text-[var(--admin-navy)]"
        >
          {badge}
        </li>
      ))}
    </ul>
  );
}

export function DeskRateCancelLine({
  rate,
}: {
  rate: { source?: string | null; cancellation?: { text?: string | null; refundable?: boolean; freeUntil?: string | null } | null };
}) {
  return <p className="text-sm text-muted">{formatDeskRateCancellation(rate)}</p>;
}

export function DeskRateTaxLine({
  rate,
}: {
  rate: { currency?: string | null; dueAtPropertyCents?: number | null; taxesExcludedCents?: number | null };
}) {
  const label = deskTaxesOnSiteLabel({
    currency: rate.currency || "EUR",
    dueAtPropertyCents: rate.dueAtPropertyCents,
    taxesExcludedCents: rate.taxesExcludedCents,
  });
  if (!label) return null;
  return (
    <p className="text-sm font-medium text-[var(--admin-navy)]" data-desk-taxes-on-site="1">
      {label}
    </p>
  );
}

export function DeskRatePriceBlock({
  rate,
  cheapest,
  nights,
  showDelta,
}: {
  rate: DeskComparedRate;
  cheapest: DeskComparedRate;
  nights: number;
  showDelta: boolean;
}) {
  const delta = showDelta ? deskRateDeltaLabel(rate, cheapest) : null;
  return (
    <div className="w-full sm:w-auto sm:text-right">
      <p className="font-display text-lg font-bold text-[var(--admin-navy)]">{formatComparedNet(rate)}</p>
      {delta ? (
        <p className="text-xs font-semibold text-[var(--admin-navy)]" data-desk-rate-delta="1">
          {delta}
        </p>
      ) : null}
      {formatComparedNightly(rate, nights) ? (
        <p className="text-xs text-muted">{formatComparedNightly(rate, nights)} / nuit</p>
      ) : null}
      {ratehawkAgencyPriceNote(rate) ? (
        <p className="text-sm font-medium text-[var(--admin-navy)]/80 md:text-xs md:font-normal md:text-muted">
          {ratehawkAgencyPriceNote(rate)}
        </p>
      ) : (
        <p className="text-sm font-medium text-[var(--admin-navy)]/80 md:text-xs md:font-normal md:text-muted">
          {deskCommissionCaption(rate)}
        </p>
      )}
    </div>
  );
}

export function DeskCheapestBadge() {
  return (
    <span className="rounded-full border border-[var(--admin-gold)]/60 bg-[#f6f1e8] px-2 py-0.5 text-[11px] font-semibold text-[var(--admin-navy)]">
      Le moins cher
    </span>
  );
}

export function DeskRateCriteriaPills({
  boardLabel,
  cancellationLabel,
  taxesLabel,
}: {
  boardLabel: string;
  cancellationLabel: string;
  taxesLabel?: string | null;
}) {
  return (
    <ul className="mt-1 flex flex-wrap gap-1" data-desk-rate-criteria="1">
      <li className="max-w-full whitespace-normal rounded-full border border-[var(--admin-navy)]/15 bg-white px-2 py-0.5 text-[11px] font-semibold leading-snug text-[var(--admin-navy)]">
        {boardLabel}
      </li>
      <li className="max-w-full whitespace-normal rounded-full border border-[var(--admin-navy)]/15 bg-white px-2 py-0.5 text-[11px] font-semibold leading-snug text-[var(--admin-navy)]">
        {cancellationLabel}
      </li>
      {taxesLabel ? (
        <li className="max-w-full whitespace-normal rounded-full border border-[var(--admin-navy)]/15 bg-white px-2 py-0.5 text-[11px] font-semibold leading-snug text-[var(--admin-navy)]">
          {taxesLabel}
        </li>
      ) : null}
    </ul>
  );
}
