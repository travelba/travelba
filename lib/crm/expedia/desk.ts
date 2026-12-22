import type { ExpediaOccupancyRoom } from "./occupancy";
import type { ExpediaProfileId } from "./profiles";

/** Profils ouverts à la réservation agence. Jamais les cartes client 616821 et 616822. */
export const AGENCY_EXPEDIA_PROFILE_IDS = ["616818", "616819", "616820"] as const;

export type AgencyExpediaProfileId = (typeof AGENCY_EXPEDIA_PROFILE_IDS)[number];

export type AgencyTravelPurpose = "business" | "leisure";
export type AgencyPaymentTiming = "hotel" | "prepaid";

export type ExpediaStayCopy = {
  checkinInstructions: string;
  checkinSpecial: string;
  checkout: string;
  fees: string;
  policies: string;
};

export const EMPTY_EXPEDIA_STAY: ExpediaStayCopy = {
  checkinInstructions: "",
  checkinSpecial: "",
  checkout: "",
  fees: "",
  policies: "",
};

export type ExpediaMoneyLine = { value: string; currency: string };

export type ExpediaPropertyFeeLine = {
  label: string;
  request: ExpediaMoneyLine | null;
  local: ExpediaMoneyLine | null;
};

export type ExpediaDepositLine = { value: string; currency: string; due: string | null };

/** Détail montré à l’agence. Aucune URL Rapid, aucun jeton. */
export type ExpediaDeskCore = {
  profileId: AgencyExpediaProfileId;
  profileLabel: string;
  packageRate: boolean;
  totalText: string;
  currency: string;
  roomText: string | null;
  taxesText: string | null;
  payNowText: string | null;
  payLaterText: string | null;
  propertyFees: ExpediaPropertyFeeLine[];
  salesTax: ExpediaMoneyLine | null;
  deposits: ExpediaDepositLine[];
  depositPolicy: string | null;
  cancellation: string;
  refundable: boolean;
  merchant: "supplier" | "property" | "unknown";
  stay: ExpediaStayCopy;
};

export type ExpediaBedChoice = { id: string; description: string; hold: string | null };

export type ExpediaDeskView = ExpediaDeskCore & {
  beds: ExpediaBedChoice[];
  /** Occupation de la recherche. Les âges des enfants y sont rappelés. */
  occupancy?: ExpediaOccupancyRoom[];
};

export const AGENCY_PROFILE_LABEL: Record<AgencyExpediaProfileId, string> = {
  "616818": "Affaires · paiement à l’hôtel",
  "616819": "Loisirs · paiement à l’hôtel",
  "616820": "Prépayé · package",
};

export function isAgencyExpediaProfile(id: string | null | undefined): id is AgencyExpediaProfileId {
  return id === "616818" || id === "616819" || id === "616820";
}

export function agencyProfileLabel(id: ExpediaProfileId | AgencyExpediaProfileId | null | undefined) {
  if (!isAgencyExpediaProfile(id)) return "";
  return AGENCY_PROFILE_LABEL[id];
}

/**
 * Affaires + hôtel → 616818. Loisirs + hôtel → 616819. Prépayé ou package → 616820.
 * Le bouton « Inclure les tarifs package » ajoute 616820 à une recherche hôtel.
 * Ce n’est pas la case d’engagement, qui reste sur l’étape de réservation.
 */
export function agencyProfilesForChoice(input: {
  purpose: AgencyTravelPurpose;
  payment: AgencyPaymentTiming;
  includePackage: boolean;
}): AgencyExpediaProfileId[] {
  if (input.payment === "prepaid") return ["616820"];
  const hotel: AgencyExpediaProfileId = input.purpose === "business" ? "616818" : "616819";
  return input.includePackage ? [hotel, "616820"] : [hotel];
}

export function stayHasCopy(stay: ExpediaStayCopy | null | undefined) {
  if (!stay) return false;
  return Boolean(stay.checkinInstructions || stay.checkinSpecial || stay.checkout || stay.fees || stay.policies);
}
