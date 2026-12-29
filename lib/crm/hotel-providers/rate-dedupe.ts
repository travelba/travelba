import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { deskDeadlineInstant, deskVipPerkBadges } from "./desk-rate-compare";
import { formatNet, providerLabel } from "./desk-view";
import {
  rateBoardKind,
  rateBoardLabel,
  rateCancellationKind,
  rateCancellationLabel,
  type GroupableRoomRate,
  type RateBoardKind,
  type RateCancellationKind,
} from "./room-grouping";
import { sortShownHotelRates } from "./unified-rooms-view";

/** Un second tarif remboursable n’est gardé que si l’échéance recule d’au moins 24 h. */
export const REFUNDABLE_DEADLINE_KEEP_MS = 24 * 60 * 60 * 1000;

export type TaxesOnSiteKind = "included" | "on_site" | "unknown";

export type ComparableHotelRate = GroupableRoomRate & {
  perks?: string[];
  taxesExcludedCents?: number | null;
  dueAtPropertyCents?: number | null;
  taxesIncludedCents?: number | null;
};

export type ComparableRateGroup<T extends ComparableHotelRate> = {
  key: string;
  board: RateBoardKind;
  cancellation: RateCancellationKind;
  taxes: TaxesOnSiteKind;
  taxesOnSiteCents: number | null;
  perksSignature: string;
  boardLabel: string;
  cancellationLabel: string;
  taxesLabel: string;
  perks: string[];
  visible: T[];
  hidden: T[];
  best: T;
  providers: string[];
  hiddenByProvider: Record<string, number>;
};

export type RoomRateCounters = {
  comparable: number;
  hidden: number;
  total: number;
};

function finiteCents(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
}

/** Montant dû à l’hôtel. Null si le fournisseur ne l’a pas écrit. */
export function taxesOnSiteCents(rate: Pick<ComparableHotelRate, "dueAtPropertyCents" | "taxesExcludedCents">) {
  const due = finiteCents(rate.dueAtPropertyCents);
  if (due != null) return due;
  return finiteCents(rate.taxesExcludedCents);
}

export function taxesOnSiteKind(rate: Pick<ComparableHotelRate, "dueAtPropertyCents" | "taxesExcludedCents">): TaxesOnSiteKind {
  const due = taxesOnSiteCents(rate);
  if (due == null) return "unknown";
  if (due <= 0) return "included";
  return "on_site";
}

/** Bucket comparable : inclus, inconnu, ou le montant exact à régler sur place. */
export function taxesOnSiteBucket(rate: Pick<ComparableHotelRate, "dueAtPropertyCents" | "taxesExcludedCents">) {
  const kind = taxesOnSiteKind(rate);
  if (kind !== "on_site") return kind;
  return `on_site:${taxesOnSiteCents(rate)}`;
}

export function deskTaxesOnSiteLabel(
  rate: Pick<ComparableHotelRate, "dueAtPropertyCents" | "taxesExcludedCents" | "currency">
) {
  const due = taxesOnSiteCents(rate);
  if (due == null) return null;
  if (due <= 0) return "Taxes incluses";
  return `+ ${formatNet(due, rate.currency || "EUR")} sur place`;
}

export function perksSignature(rate: Pick<ComparableHotelRate, "perks">) {
  return deskVipPerkBadges(rate.perks)
    .map((label) => foldHotelLabel(label))
    .filter(Boolean)
    .sort()
    .join("|");
}

export function comparableRateKey(rate: ComparableHotelRate) {
  return [rateBoardKind(rate), rateCancellationKind(rate), taxesOnSiteBucket(rate), perksSignature(rate)].join("|");
}

function deadlineMs(rate: ComparableHotelRate) {
  const instant = deskDeadlineInstant(rate.cancellation?.freeUntil, rate.source);
  return instant ? instant.getTime() : null;
}

function laterDeadlineKept(rate: ComparableHotelRate, kept: ComparableHotelRate[]) {
  if (rateCancellationKind(rate) !== "refundable") return false;
  const deadline = deadlineMs(rate);
  if (deadline == null) return false;
  const keptDeadlines = kept.map(deadlineMs).filter((value): value is number => value != null);
  if (!keptDeadlines.length) return false;
  return deadline - Math.max(...keptDeadlines) >= REFUNDABLE_DEADLINE_KEEP_MS;
}

/**
 * Dans un fournisseur : le moins cher, plus un remboursable seulement
 * si l’annulation gratuite recule d’au moins 24 h. Les autres restent en mémoire.
 */
export function pickVisibleSupplierRates<T extends ComparableHotelRate>(rates: T[]): { visible: T[]; hidden: T[] } {
  const sorted = sortShownHotelRates(rates);
  const visible: T[] = [];
  const hidden: T[] = [];
  for (const rate of sorted) {
    if (!visible.length || laterDeadlineKept(rate, visible)) visible.push(rate);
    else hidden.push(rate);
  }
  return { visible, hidden };
}

function taxesHeading(kind: TaxesOnSiteKind, cents: number | null, currency: string) {
  if (kind === "included") return "Taxes incluses";
  if (kind === "on_site" && cents != null && cents > 0) return `+ ${formatNet(cents, currency)} sur place`;
  return "";
}

function providersOf(rates: ComparableHotelRate[]) {
  return [...new Set(rates.map((rate) => rate.source).filter(Boolean))];
}

/**
 * Dans une chambre : une catégorie par critères comparables.
 * Chaque fournisseur n’y montre que ses tarifs utiles. Rien n’est jeté.
 */
export function groupComparableRates<T extends ComparableHotelRate>(rates: T[]): ComparableRateGroup<T>[] {
  const buckets = new Map<string, T[]>();
  for (const rate of rates) {
    const key = comparableRateKey(rate);
    const list = buckets.get(key);
    if (list) list.push(rate);
    else buckets.set(key, [rate]);
  }

  const grouped = [...buckets.entries()].map(([key, rows]) => {
    const bySupplier = new Map<string, T[]>();
    for (const rate of rows) {
      const source = rate.source || "";
      const list = bySupplier.get(source);
      if (list) list.push(rate);
      else bySupplier.set(source, [rate]);
    }
    const visible: T[] = [];
    const hidden: T[] = [];
    const hiddenByProvider: Record<string, number> = {};
    for (const [source, supplierRates] of bySupplier) {
      const picked = pickVisibleSupplierRates(supplierRates);
      visible.push(...picked.visible);
      hidden.push(...picked.hidden);
      if (picked.hidden.length) hiddenByProvider[source] = picked.hidden.length;
    }
    const shown = sortShownHotelRates(visible);
    const folded = sortShownHotelRates(hidden);
    const sample = shown[0] || folded[0]!;
    const taxes = taxesOnSiteKind(sample);
    const cents = taxesOnSiteCents(sample);
    return {
      key,
      board: rateBoardKind(sample),
      cancellation: rateCancellationKind(sample),
      taxes,
      taxesOnSiteCents: cents,
      perksSignature: perksSignature(sample),
      boardLabel: rateBoardLabel(rateBoardKind(sample)),
      cancellationLabel: rateCancellationLabel(rateCancellationKind(sample)),
      taxesLabel: taxesHeading(taxes, cents, sample.currency || "EUR"),
      perks: deskVipPerkBadges(sample.perks),
      visible: shown,
      hidden: folded,
      best: shown[0]!,
      providers: providersOf(shown),
      hiddenByProvider,
    };
  });

  grouped.sort((left, right) => {
    const order = sortShownHotelRates([left.best, right.best]);
    if (order[0] === left.best && order[1] === right.best) {
      return left.best === right.best ? 0 : -1;
    }
    return 1;
  });

  const kept = grouped.reduce((count, group) => count + group.visible.length + group.hidden.length, 0);
  if (kept !== rates.length) {
    throw new Error("Le dédoublonnage des tarifs a perdu un tarif.");
  }
  return grouped;
}

export function roomRateCounters<T extends ComparableHotelRate>(groups: ComparableRateGroup<T>[]): RoomRateCounters {
  const comparable = groups.reduce((count, group) => count + group.visible.length, 0);
  const hidden = groups.reduce((count, group) => count + group.hidden.length, 0);
  return { comparable, hidden, total: comparable + hidden };
}

export function comparableOffersLabel(counters: RoomRateCounters) {
  const offers = `${counters.comparable} offre${counters.comparable > 1 ? "s" : ""} comparable${counters.comparable > 1 ? "s" : ""}`;
  if (!counters.hidden) return offers;
  return `${offers} · ${counters.hidden} tarif${counters.hidden > 1 ? "s" : ""} replié${counters.hidden > 1 ? "s" : ""}`;
}

export function hiddenRatesToggleLabel(count: number, source?: string | null) {
  const n = Math.max(0, Math.round(count));
  const noun = n > 1 ? "autres tarifs" : "autre tarif";
  const provider = source ? ` ${providerLabel(source)}` : "";
  return `+ ${n} ${noun}${provider}`;
}

export function comparableGroupHeading(
  group: Pick<
    ComparableRateGroup<ComparableHotelRate>,
    "boardLabel" | "cancellationLabel" | "taxesLabel" | "providers" | "perks"
  >,
  priceLabel: string
) {
  const bits = [group.boardLabel, group.cancellationLabel, group.taxesLabel].filter(Boolean);
  if (group.perks.length) bits.push("Avantages inclus");
  const providers = group.providers.length > 1 ? `${group.providers.length} fournisseurs` : "";
  return [...bits, `dès ${priceLabel}`, providers].filter(Boolean).join(" · ");
}

export function isCheapestVisibleRate<T>(rates: T[], rate: T) {
  return rates.length >= 1 && rates[0] === rate;
}
