/**
 * Profils Rapid transmis par Clara Ortega le 30 novembre 2026 (ticket 2267726).
 * Deux valeurs sont celles du mail, en attendant confirmation : voir `pending`.
 */

export type ExpediaProfileId = "616818" | "616819" | "616820" | "616821" | "616822";

export type ExpediaProfile = {
  id: ExpediaProfileId;
  code: string;
  audience: "agent" | "client";
  partnerPointOfSale: string;
  paymentTerms: "B2B_VCC" | "PREPAY_VCC" | "B2C_CC";
  salesChannel: "agent_tool" | "website" | "mobile_web" | "mobile_app";
  rateOption: "member";
  salesEnvironment: "hotel_only" | "hotel_package";
  travelPurpose: "business" | "leisure";
  filter: "property_collect" | "expedia_collect";
  paymentType: "virtual_card" | "customer_card";
  /** Null si le mail est cohérent. Sinon, le point à faire confirmer. */
  pending: string | null;
};

export const EXPEDIA_PROFILES: Record<ExpediaProfileId, ExpediaProfile> = {
  "616818": {
    id: "616818",
    code: "B2B_HC_SA_MOD_CORP",
    audience: "agent",
    partnerPointOfSale: "B2B_HC_SA_MOD_CORP",
    paymentTerms: "B2B_VCC",
    salesChannel: "agent_tool",
    rateOption: "member",
    salesEnvironment: "hotel_only",
    travelPurpose: "business",
    filter: "property_collect",
    paymentType: "virtual_card",
    pending: null,
  },
  "616819": {
    id: "616819",
    code: "B2B_HC_SA_MOD_LEISURE",
    audience: "agent",
    partnerPointOfSale: "B2B_HC_SA_MOD_LEISURE",
    paymentTerms: "B2B_VCC",
    salesChannel: "agent_tool",
    rateOption: "member",
    salesEnvironment: "hotel_only",
    travelPurpose: "leisure",
    filter: "property_collect",
    paymentType: "virtual_card",
    pending: null,
  },
  "616820": {
    id: "616820",
    code: "B2B_VCC_SA_PKG_MOD_CORP",
    audience: "agent",
    partnerPointOfSale: "B2B_VCC_SA_PKG_MOD_CORP",
    paymentTerms: "PREPAY_VCC",
    salesChannel: "agent_tool",
    rateOption: "member",
    salesEnvironment: "hotel_package",
    travelPurpose: "leisure",
    filter: "expedia_collect",
    paymentType: "virtual_card",
    pending: "Nommé CORP, le mail impose travel_purpose=leisure.",
  },
  "616821": {
    id: "616821",
    code: "B2C_HC_SA_MOD_MOB_CORP",
    audience: "client",
    partnerPointOfSale: "B2C_HC_SA_MOD_MOB_CORP",
    paymentTerms: "B2C_CC",
    salesChannel: "website",
    rateOption: "member",
    salesEnvironment: "hotel_only",
    travelPurpose: "business",
    filter: "property_collect",
    paymentType: "customer_card",
    pending: null,
  },
  "616822": {
    id: "616822",
    code: "B2C_HC_SA_MOD_MOB_LEISURE",
    audience: "client",
    partnerPointOfSale: "B2C_HC_SA_MOD_MOB_CORP",
    paymentTerms: "B2C_CC",
    salesChannel: "website",
    rateOption: "member",
    salesEnvironment: "hotel_only",
    travelPurpose: "leisure",
    filter: "property_collect",
    paymentType: "customer_card",
    pending: "Le mail recopie le POS de 616821 (…_CORP) pour le profil loisir.",
  },
};

export function expediaProfile(id: ExpediaProfileId): ExpediaProfile {
  return EXPEDIA_PROFILES[id];
}

/** Profil de la barre Hôtels. Le canal mobile B2C bascule 616822 sur mobile_web. */
export function profileForSearch(input: { audience: "client" | "agent"; mobile: boolean }): ExpediaProfile {
  if (input.audience === "agent") return EXPEDIA_PROFILES["616819"];
  const leisure = EXPEDIA_PROFILES["616822"];
  if (!input.mobile) return leisure;
  return { ...leisure, salesChannel: "mobile_web" };
}

export function applyExpediaProfile(query: URLSearchParams, profile: ExpediaProfile) {
  query.set("partner_point_of_sale", profile.partnerPointOfSale);
  query.set("payment_terms", profile.paymentTerms);
  query.set("sales_channel", profile.salesChannel);
  query.set("rate_option", profile.rateOption);
  query.set("sales_environment", profile.salesEnvironment);
  query.set("travel_purpose", profile.travelPurpose);
  query.set("filter", profile.filter);
}
