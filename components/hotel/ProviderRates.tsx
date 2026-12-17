import { ExpediaFacts } from "@/components/hotel/ExpediaFacts";
import { stayFacts } from "@/lib/crm/expedia/facts";
import { formatMoney } from "@/lib/crm/money";
import type { ClientCompareRate } from "@/lib/crm/hotel-search";

function money(cents: number, currency: string) {
  return formatMoney(cents / 100, currency);
}

/** Deux tarifs du même hôtel, côte à côte. Le total affiché est celui du fournisseur. */
export function ProviderRates({
  rates,
  onBook,
  audience,
}: {
  rates: ClientCompareRate[];
  onBook?: (rate: ClientCompareRate & { hold?: string }) => void;
  audience: "client" | "agent";
}) {
  const ordered = [...rates].sort((left, right) => left.sellCents - right.sellCents);
  const cheapest = ordered[0]?.sellCents;
  const sideBySide = ordered.length > 1;
  return (
    <div
      className={
        ordered.length > 2
          ? "grid grid-cols-1 gap-2 px-4 py-3 sm:grid-cols-3"
          : sideBySide
            ? "grid grid-cols-2 gap-2 px-4 py-3"
            : "px-4 pb-3"
      }
      data-provider-rates="1"
    >
      {ordered.map((rate) => (
        <div key={`${rate.kind}-${rate.label}-${rate.sellCents}`} className="min-w-0 rounded-2xl border border-[#e5e3dc] bg-[#fbf8f2] p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8c7352]">{rate.label}</p>
          {ordered.length > 1 && rate.sellCents === cheapest ? (
            <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8c7352]">Le moins cher</p>
          ) : null}
          <p className="mt-1 text-base font-semibold leading-tight text-[#0B192C]">{money(rate.sellCents, rate.currency)} TTC</p>
          <p className="text-xs text-[#5c5348]">{money(rate.perNightCents, rate.currency)} / nuit</p>
          {rate.taxesCents != null ? (
            <p className="mt-2 text-xs text-[#0B192C]">Taxes et frais {money(rate.taxesCents, rate.currency)}</p>
          ) : null}
          {rate.dueAtPropertyLabel ? (
            <p className="mt-1 text-xs text-[#0B192C]">À régler à l’hôtel {rate.dueAtPropertyLabel}</p>
          ) : rate.dueAtPropertyCents != null && rate.dueAtPropertyCents > 0 ? (
            <p className="mt-1 text-xs text-[#0B192C]">À régler à l’hôtel {money(rate.dueAtPropertyCents, rate.currency)}</p>
          ) : null}
          {rate.refundable ? null : (
            <p className="mt-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8c7352]">Non remboursable</p>
          )}
          {rate.beds && rate.beds.length ? (
            <ul className="mt-2 space-y-1 text-xs text-[#3d3428]" data-expedia-beds="1">
              {rate.beds.map((bed) => (
                <li key={bed.label}>{bed.label}. Demande soumise à disponibilité.</li>
              ))}
            </ul>
          ) : null}
          {rate.cancellation ? <p className="mt-1 text-xs leading-snug text-[#3d3428]">{rate.cancellation}</p> : null}
          {rate.detailHref ? (
            <a href={rate.detailHref} className="mt-2 inline-block text-xs font-semibold text-[#0B192C] underline">
              Voir la fiche
            </a>
          ) : null}
          {(rate as { bookable?: boolean; hold?: string }).bookable && (rate as { hold?: string }).hold && onBook ? (
            <button
              type="button"
              className="mt-3 h-9 rounded-full bg-[#0B192C] px-4 text-xs font-semibold text-[#C5A880]"
              onClick={(event) => {
                event.stopPropagation();
                onBook(rate as ClientCompareRate & { hold?: string });
              }}
            >
              Réserver
            </button>
          ) : null}
          {rate.label === "Expedia" || rate.label === "Partenaire" ? (
            <div className="mt-2">
              <ExpediaFacts
                audience={audience}
                facts={stayFacts({
                  total: (rate.sellCents / 100).toFixed(2),
                  currency: rate.currency,
                  baseCents: rate.baseCents,
                  taxesCents: rate.taxesCents,
                  salesTaxCents: rate.salesTaxCents,
                  dueCents: rate.dueAtPropertyCents,
                  dueLabel: rate.dueAtPropertyLabel,
                  payNowCents: rate.payNowCents,
                  payLaterCents: rate.payLaterCents,
                  bed: rate.bed,
                  checkIn: rate.checkIn,
                  packaged: rate.packaged,
                  merchant: rate.merchant,
                  cancellation: rate.cancellation,
                })}
              />
            </div>
          ) : null}
          {rate.legalLines.map((line) => (
            <p key={line} className="mt-2 text-[11px] leading-snug text-[#6d6458]">
              {line}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}
