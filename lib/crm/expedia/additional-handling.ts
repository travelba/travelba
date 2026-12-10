import { addIsoDays } from "@/lib/crm/dates";
import type { ExpediaProfile } from "./profiles";

export const INCIDENTAL_EXPENSES = [
  "breakfast",
  "parking",
  "wifi",
  "internet",
  "shuttle",
  "cleaning",
  "pet",
  "other",
] as const;

export type AuthorizedExpenses = "prestay_expenses_only" | "total_booking_amount" | "total_plus_incidentals" | "see_authorization_form";

export type AdditionalHandling = {
  authorized_expenses: AuthorizedExpenses;
  total_charges_allowed: { value: string; currency: string };
  is_cvc_required: boolean;
  authorizing_company: string;
  card_contact: {
    email: string;
    phone: { country_code: string; area_code: string; number: string };
  };
  payment_allowable_period_start: string;
  payment_allowable_period_end: string;
  specified_incidental_expenses?: string[];
};

type HandlingInput = {
  total: string;
  currency: string;
  checkIn: string;
  checkOut: string;
  authorized_expenses?: AuthorizedExpenses;
  specified_incidental_expenses?: string[];
  authorizingCompany?: string;
};

/** Hôtel collect + carte virtuelle seulement (616818, 616819). Absent ailleurs. */
export function buildAdditionalHandling(
  profile: Pick<ExpediaProfile, "paymentType" | "filter">,
  input: HandlingInput,
): AdditionalHandling | undefined {
  if (!(profile.paymentType === "virtual_card" && profile.filter === "property_collect")) return undefined;
  const authorized = input.authorized_expenses || "total_booking_amount";
  const incidentals = (input.specified_incidental_expenses || []).map((item) => item.trim()).filter(Boolean);
  if (authorized === "total_plus_incidentals" && incidentals.length < 1) {
    throw new Error("total_plus_incidentals exige au moins une dépense accessoire.");
  }
  if (incidentals.some((item) => !INCIDENTAL_EXPENSES.includes(item as (typeof INCIDENTAL_EXPENSES)[number]))) {
    throw new Error("Dépense accessoire inconnue.");
  }
  const company = (input.authorizingCompany ?? process.env.EXPEDIA_VCC_AUTHORIZING_COMPANY ?? "Travel Business Agency").trim() || "Travel Business Agency";
  const handling: AdditionalHandling = {
    authorized_expenses: authorized,
    total_charges_allowed: { value: input.total, currency: input.currency },
    is_cvc_required: true,
    authorizing_company: company,
    card_contact: {
      email: "reservations@travelba.fr",
      phone: { country_code: "33", area_code: "1", number: "756841315" },
    },
    payment_allowable_period_start: input.checkIn.slice(0, 10),
    payment_allowable_period_end: addIsoDays(input.checkOut, 7),
  };
  if (authorized === "total_plus_incidentals") handling.specified_incidental_expenses = incidentals;
  return handling;
}
