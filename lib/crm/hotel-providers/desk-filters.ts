import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { deskLodgingAllowed } from "./desk-lodging";
import { agencyComparedCents, agencyComparedEurCents } from "./ratehawk-agency-markup";

/** Pension avec petit-déjeuner, demi-pension, pension complète ou tout compris. */
export const DESK_BREAKFAST_BOARDS = ["BB", "HB", "FB", "AI"] as const;

export type DeskStarFilter = "all" | "5" | "4";
export type DeskProviderFilter = "all" | "compared" | "ratehawk" | "little_emperors" | "expedia";

export type DeskProviderFilterOption = { value: DeskProviderFilter; label: string };

/** Options du filtre fournisseur. Expedia n’apparaît que si Rapid est ouvert. */
export function deskProviderFilterOptions(expediaEnabled: boolean): DeskProviderFilterOption[] {
  const options: DeskProviderFilterOption[] = [
    { value: "all", label: "Tous" },
    { value: "compared", label: "Comparés multi-fournisseurs" },
    { value: "ratehawk", label: "RateHawk" },
    { value: "little_emperors", label: "Little Emperors" },
  ];
  if (expediaEnabled) options.push({ value: "expedia", label: "Expedia" });
  return options;
}
export type DeskSort = "price_asc" | "price_desc" | "stars_desc" | "rates_desc" | "commission_desc";

export type DeskFilters = {
  name: string;
  stars: DeskStarFilter;
  refundableOnly: boolean;
  breakfastOnly: boolean;
  provider: DeskProviderFilter;
  sort: DeskSort;
  priceMin: string;
  priceMax: string;
};

export const DEFAULT_DESK_FILTERS: DeskFilters = {
  name: "",
  stars: "all",
  refundableOnly: false,
  breakfastOnly: false,
  provider: "all",
  sort: "price_asc",
  priceMin: "",
  priceMax: "",
};

export type DeskFilterRate = {
  source: string;
  board: { code?: string; label?: string };
  cancellation: { refundable: boolean };
  netCents: number;
  currency: string;
  eurCents?: number | null;
  commission?: { amountCents: number | null; percent: number | null } | null;
};

export type DeskFilterHotel = {
  canonical: {
    id: string;
    name: string;
    stars?: number | null;
    latitude?: number | null;
    longitude?: number | null;
  };
  names?: string[];
  providers: string[];
  rates: DeskFilterRate[];
};

export function deskAdvancedFilterCount(filters: DeskFilters) {
  let count = 0;
  if (filters.stars !== "all") count += 1;
  if (filters.provider !== "all" && filters.provider !== "compared") count += 1;
  if (filters.priceMin.trim()) count += 1;
  if (filters.priceMax.trim()) count += 1;
  if (filters.refundableOnly) count += 1;
  if (filters.breakfastOnly) count += 1;
  return count;
}

export function deskFiltersAreDefault(filters: DeskFilters) {
  return (
    !filters.name.trim() &&
    filters.stars === "all" &&
    !filters.refundableOnly &&
    !filters.breakfastOnly &&
    filters.provider === "all" &&
    filters.sort === DEFAULT_DESK_FILTERS.sort &&
    !filters.priceMin.trim() &&
    !filters.priceMax.trim()
  );
}

function eurosOf(value: string) {
  const text = value.replace(",", ".").trim();
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function rateHasBreakfast(rate: Pick<DeskFilterRate, "board">) {
  const code = (rate.board.code || "").trim().toUpperCase();
  return (DESK_BREAKFAST_BOARDS as readonly string[]).includes(code);
}

export function rateMatchesDeskFilters(rate: DeskFilterRate, filters: Pick<DeskFilters, "refundableOnly" | "breakfastOnly">) {
  if (filters.refundableOnly && rate.cancellation.refundable !== true) return false;
  if (filters.breakfastOnly && !rateHasBreakfast(rate)) return false;
  return true;
}

export function visibleDeskRates<T extends DeskFilterRate>(rates: T[], filters: Pick<DeskFilters, "refundableOnly" | "breakfastOnly">): T[] {
  if (!filters.refundableOnly && !filters.breakfastOnly) return rates;
  return rates.filter((rate) => rateMatchesDeskFilters(rate, filters));
}

function hotelNameHaystack(hotel: DeskFilterHotel) {
  return foldHotelLabel([hotel.canonical.name, ...(hotel.names || [])].filter(Boolean).join(" "));
}

/**
 * 4★ et 5★ seulement. Little Emperors sans classement reste, tant que les étoiles
 * ne sont pas explicitement sous 4. RateHawk sans étoiles est écarté.
 */
export function deskHotelIsLuxury(hotel: {
  canonical: { name?: string; stars?: number | null };
  providers: string[];
  names?: string[];
  kind?: string | null;
}) {
  const names = [hotel.canonical.name, ...(hotel.names || [])].filter((name): name is string => Boolean(name && name.trim()));
  if (names.length && names.every((name) => !deskLodgingAllowed({ name, stars: hotel.canonical.stars, kind: hotel.kind }))) {
    return false;
  }
  if (hotel.canonical.name && !deskLodgingAllowed({ name: hotel.canonical.name, stars: hotel.canonical.stars, kind: hotel.kind })) {
    return false;
  }
  const stars = hotel.canonical.stars;
  if (stars != null && Number.isFinite(stars)) return stars >= 4;
  return hotel.providers.includes("little_emperors");
}

function starsMatch(stars: number | null | undefined, filter: DeskStarFilter) {
  if (filter === "all") return true;
  if (stars == null || !Number.isFinite(stars)) return false;
  if (filter === "5") return stars >= 5;
  return stars >= 4 && stars < 5;
}

function providerMatch(hotel: DeskFilterHotel, filter: DeskProviderFilter) {
  if (filter === "all") return true;
  if (filter === "compared") return hotel.providers.length >= 2;
  return hotel.providers.includes(filter);
}

export function hotelMatchesDeskFilters(hotel: DeskFilterHotel, filters: DeskFilters) {
  const needle = foldHotelLabel(filters.name);
  if (needle && !hotelNameHaystack(hotel).includes(needle)) return false;
  if (!deskHotelIsLuxury(hotel)) return false;
  if (!starsMatch(hotel.canonical.stars, filters.stars)) return false;
  if (!providerMatch(hotel, filters.provider)) return false;
  const visible = visibleDeskRates(hotel.rates, filters);
  if ((filters.refundableOnly || filters.breakfastOnly) && !visible.length) return false;
  const best = bestDeskRate(visible);
  const min = eurosOf(filters.priceMin);
  const max = eurosOf(filters.priceMax);
  if (best && (min != null || max != null)) {
    const euros = agencyComparedEurCents(best) ?? agencyComparedCents(best);
    const amount = euros / 100;
    if (min != null && amount < min) return false;
    if (max != null && amount > max) return false;
  }
  return true;
}

function rateSortCents(rate: DeskFilterRate) {
  const code = (rate.currency || "EUR").trim().toUpperCase() || "EUR";
  const eur = agencyComparedEurCents(rate);
  if (eur != null) return { group: 0, currency: code, cents: eur };
  return { group: 1, currency: code, cents: agencyComparedCents(rate) };
}

export function bestDeskRate<T extends DeskFilterRate>(rates: T[]): T | null {
  if (!rates.length) return null;
  return rates
    .map((rate, index) => ({ rate, index, key: rateSortCents(rate) }))
    .sort((a, b) => {
      if (a.key.group !== b.key.group) return a.key.group - b.key.group;
      if (a.key.group === 1 && a.key.currency !== b.key.currency) return a.key.currency.localeCompare(b.key.currency);
      return a.key.cents - b.key.cents || a.index - b.index;
    })[0]!.rate;
}

function comparePrice(a: DeskFilterHotel, b: DeskFilterHotel, direction: 1 | -1) {
  const left = bestDeskRate(a.rates);
  const right = bestDeskRate(b.rates);
  if (!left && !right) return a.canonical.name.localeCompare(b.canonical.name, "fr");
  if (!left) return 1;
  if (!right) return -1;
  const leftKey = rateSortCents(left);
  const rightKey = rateSortCents(right);
  const byPrice =
    leftKey.group - rightKey.group ||
    (leftKey.group === 1 ? leftKey.currency.localeCompare(rightKey.currency) : 0) ||
    leftKey.cents - rightKey.cents;
  return byPrice * direction || a.canonical.name.localeCompare(b.canonical.name, "fr");
}

/** Commission d’un tarif, en pourcentage. RateHawk compte le +10 % d’affichage. */
export function deskRateCommissionPct(rate: DeskFilterRate): number | null {
  const source = (rate.source || "").trim();
  if (source === "ratehawk") return 10;
  const percent = rate.commission?.percent;
  if (percent != null && Number.isFinite(percent)) return percent;
  const amount = rate.commission?.amountCents;
  if (amount != null && Number.isFinite(amount) && rate.netCents > 0) return (amount / rate.netCents) * 100;
  return null;
}

function ratesForCommission(hotel: DeskFilterHotel) {
  const visible = (hotel as DeskFilterHotel & { visibleRates?: DeskFilterRate[] }).visibleRates;
  return visible?.length ? visible : hotel.rates;
}

/** Meilleure commission communiquée parmi les tarifs. Null si aucune n’est connue. */
export function deskHotelCommissionPct(hotel: DeskFilterHotel): number | null {
  let best: number | null = null;
  for (const rate of ratesForCommission(hotel)) {
    const pct = deskRateCommissionPct(rate);
    if (pct == null) continue;
    if (best == null || pct > best) best = pct;
  }
  return best;
}

function compareCommission(a: DeskFilterHotel, b: DeskFilterHotel) {
  const left = deskHotelCommissionPct(a);
  const right = deskHotelCommissionPct(b);
  if (left == null && right == null) return comparePrice(a, b, 1);
  if (left == null) return 1;
  if (right == null) return -1;
  return right - left || comparePrice(a, b, 1);
}

export function sortDeskHotels<T extends DeskFilterHotel>(hotels: T[], sort: DeskSort): T[] {
  const rows = hotels.slice();
  rows.sort((a, b) => {
    if (sort === "price_desc") return comparePrice(a, b, -1);
    if (sort === "commission_desc") return compareCommission(a, b);
    if (sort === "stars_desc") {
      const left = a.canonical.stars ?? -1;
      const right = b.canonical.stars ?? -1;
      return right - left || comparePrice(a, b, 1);
    }
    if (sort === "rates_desc") {
      const byProviders = b.providers.length - a.providers.length;
      if (byProviders) return byProviders;
      const byRates = b.rates.length - a.rates.length;
      return byRates || comparePrice(a, b, 1);
    }
    return comparePrice(a, b, 1);
  });
  return rows;
}

export type FilteredDeskHotel<T extends DeskFilterHotel> = T & {
  visibleRates: T["rates"];
  bestRate: T["rates"][number] | null;
};

/** Filtre et trie en mémoire. RateHawk compte pour le prix affiché × 1,10. Aucun appel fournisseur. */
export function applyDeskFilters<T extends DeskFilterHotel>(hotels: T[], filters: DeskFilters): FilteredDeskHotel<T>[] {
  const kept = hotels.filter((hotel) => hotelMatchesDeskFilters(hotel, filters)).map((hotel) => {
    const visibleRates = visibleDeskRates(hotel.rates, filters);
    return { ...hotel, visibleRates, bestRate: bestDeskRate(visibleRates) };
  });
  return sortDeskHotels(kept, filters.sort) as FilteredDeskHotel<T>[];
}

export function deskFilterCountLabel(shown: number, total: number) {
  return `${shown} sur ${total} hôtel${total > 1 ? "s" : ""}`;
}

export function deskStarsLabel(stars: number | null | undefined) {
  if (stars == null || !Number.isFinite(stars) || stars < 1) return "";
  const filled = Math.max(1, Math.min(5, Math.round(stars)));
  return "★".repeat(filled);
}

/** Étoiles si on les a, sinon le badge Little Emperors sans classement. */
export function deskStarBadge(
  stars: number | null | undefined,
  providers: string[] = []
): { kind: "stars" | "luxury"; label: string } | null {
  const label = deskStarsLabel(stars);
  if (label) return { kind: "stars", label };
  if (providers.includes("little_emperors")) return { kind: "luxury", label: "Sélection luxe" };
  return null;
}
