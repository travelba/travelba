import { eurSortCents, type NetSortFx } from "./rates";

/**
 * Majoration d’affichage agence sur les tarifs RateHawk de `/admin/hotels/recherche`.
 * `prix_affiché = prix_net × 1,10`, arrondi au centime.
 * Le net fournisseur (`netCents`) n’est jamais réécrit : la réservation, le jeton
 * et le coût enregistré restent le montant API.
 */
export const RATEHAWK_AGENCY_MARKUP_RATE = 0.1;
export const RATEHAWK_AGENCY_MARKUP_MULTIPLIER = 1.1;

export type AgencyComparedRate = {
  source?: string | null;
  provider?: string | null;
  netCents: number;
  currency?: string | null;
  eurCents?: number | null;
  /** Vrai quand `displayCents` porte déjà la majoration. Empêche un second × 1,10. */
  agencyMarkupApplied?: boolean;
  displayCents?: number | null;
  displayEurCents?: number | null;
  supplierNetCents?: number | null;
};

export type RatehawkAgencyMarkup = {
  supplierNetCents: number;
  displayCents: number;
  commissionCents: number;
  agencyMarkupApplied: boolean;
};

function providerOf(rate: Pick<AgencyComparedRate, "source" | "provider">) {
  return (rate.source || rate.provider || "").trim();
}

function finiteCents(value: number) {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/** Arrondi au centime de `net × 1,10`. 100,00 € → 110,00 € ; 808,00 € → 888,80 €. */
export function ratehawkAgencyDisplayCents(netCents: number) {
  return Math.round((finiteCents(netCents) * 110) / 100);
}

export function ratehawkAgencyCommissionCents(netCents: number, displayCents = ratehawkAgencyDisplayCents(netCents)) {
  return finiteCents(displayCents) - finiteCents(netCents);
}

/**
 * Pose la majoration une seule fois. Un tarif déjà marqué, ou hors RateHawk,
 * ressort inchangé. `netCents` reste le net fournisseur.
 */
export function applyRatehawkAgencyMarkup<T extends AgencyComparedRate>(
  rate: T
): T & RatehawkAgencyMarkup & { displayEurCents: number | null } {
  const supplierNetCents = finiteCents(rate.supplierNetCents ?? rate.netCents);
  if (providerOf(rate) !== "ratehawk") {
    return {
      ...rate,
      supplierNetCents,
      displayCents: rate.displayCents ?? supplierNetCents,
      displayEurCents: rate.displayEurCents ?? rate.eurCents ?? null,
      commissionCents: 0,
      agencyMarkupApplied: false,
    };
  }
  if (rate.agencyMarkupApplied) {
    const displayCents = finiteCents(rate.displayCents ?? supplierNetCents);
    return {
      ...rate,
      netCents: supplierNetCents,
      supplierNetCents,
      displayCents,
      displayEurCents: rate.displayEurCents ?? (rate.eurCents == null ? null : ratehawkAgencyDisplayCents(rate.eurCents)),
      commissionCents: ratehawkAgencyCommissionCents(supplierNetCents, displayCents),
      agencyMarkupApplied: true,
    };
  }
  const displayCents = ratehawkAgencyDisplayCents(supplierNetCents);
  return {
    ...rate,
    netCents: supplierNetCents,
    supplierNetCents,
    displayCents,
    displayEurCents: rate.eurCents == null ? null : ratehawkAgencyDisplayCents(rate.eurCents),
    commissionCents: ratehawkAgencyCommissionCents(supplierNetCents, displayCents),
    agencyMarkupApplied: true,
  };
}

/** Centimes du prix principal, dans la devise du tarif. */
export function agencyComparedCents(rate: AgencyComparedRate) {
  if (rate.agencyMarkupApplied && rate.displayCents != null && Number.isFinite(rate.displayCents)) {
    return finiteCents(rate.displayCents);
  }
  if (providerOf(rate) === "ratehawk") return ratehawkAgencyDisplayCents(rate.supplierNetCents ?? rate.netCents);
  return finiteCents(rate.netCents);
}

/** Équivalent euro du prix comparé. Null si la devise n’a pas de cours. */
export function agencyComparedEurCents(rate: AgencyComparedRate) {
  const code = (rate.currency || "EUR").trim().toUpperCase() || "EUR";
  if (rate.agencyMarkupApplied) {
    if (rate.displayEurCents != null && Number.isFinite(rate.displayEurCents)) return finiteCents(rate.displayEurCents);
    if (code === "EUR") return agencyComparedCents(rate);
  }
  if (code === "EUR") return agencyComparedCents(rate);
  if (rate.eurCents == null || !Number.isFinite(rate.eurCents)) return null;
  if (providerOf(rate) === "ratehawk") return ratehawkAgencyDisplayCents(rate.eurCents);
  return finiteCents(rate.eurCents);
}

function currencyOf(rate: { currency?: string | null }) {
  const code = (rate.currency || "EUR").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : "EUR";
}

/**
 * Tri agence : RateHawk compte pour le prix affiché × 1,10.
 * Les devises suivent la même règle que le tri par net.
 */
export function sortRatesByAgencyCompare<T extends AgencyComparedRate>(rates: T[], fx?: NetSortFx | null): T[] {
  const tagged = rates.map((rate, index) => {
    const currency = currencyOf(rate);
    const supplierNet = finiteCents(rate.supplierNetCents ?? rate.netCents);
    const eurNet = eurSortCents(supplierNet, currency, fx);
    const compared =
      eurNet == null ? null : providerOf(rate) === "ratehawk" ? ratehawkAgencyDisplayCents(eurNet) : eurNet;
    return { rate, index, currency, compared, supplierNet };
  });
  const separated = tagged.some((row) => row.compared == null);
  tagged.sort((a, b) => {
    if (separated && a.currency !== b.currency) {
      if (a.currency === "EUR") return -1;
      if (b.currency === "EUR") return 1;
      return a.currency.localeCompare(b.currency) || agencyComparedCents(a.rate) - agencyComparedCents(b.rate) || a.index - b.index;
    }
    const left = a.compared ?? agencyComparedCents(a.rate);
    const right = b.compared ?? agencyComparedCents(b.rate);
    return left - right || a.index - b.index;
  });
  return tagged.map((row) => row.rate);
}
