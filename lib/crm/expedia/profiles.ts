/**
 * Profils Rapid. Clara Ortega, ticket 2267726 : mail du 30 novembre,
 * confirmation du 1er décembre pour 616820 et 616822.
 */

export type ExpediaProfileId = "616818" | "616819" | "616820" | "616821" | "616822";

export type ExpediaTravelPurpose = "business" | "leisure";
export type ExpediaSalesEnvironment = "hotel_only" | "hotel_package";

export type ExpediaProfile = {
  id: ExpediaProfileId;
  code: string;
  audience: "agent" | "client";
  partnerPointOfSale: string;
  paymentTerms: "B2B_VCC" | "PREPAY_VCC" | "B2C_CC";
  salesChannel: "agent_tool" | "website" | "mobile_web" | "mobile_app";
  rateOption: "member";
  salesEnvironment: ExpediaSalesEnvironment;
  /** Environnements admis. Le premier est celui du shop par défaut. */
  salesEnvironments: ExpediaSalesEnvironment[];
  travelPurpose: ExpediaTravelPurpose;
  /** Motifs admis. Hors dossier société, le premier sert. */
  travelPurposes: ExpediaTravelPurpose[];
  filter: "property_collect" | "expedia_collect";
  paymentType: "virtual_card" | "customer_card";
  /** Null si Clara a confirmé le profil. */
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
    salesEnvironments: ["hotel_only"],
    travelPurpose: "business",
    travelPurposes: ["business"],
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
    salesEnvironments: ["hotel_only"],
    travelPurpose: "leisure",
    travelPurposes: ["leisure"],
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
    salesEnvironments: ["hotel_package", "hotel_only"],
    travelPurpose: "leisure",
    travelPurposes: ["leisure", "business"],
    filter: "expedia_collect",
    paymentType: "virtual_card",
    pending: null,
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
    salesEnvironments: ["hotel_only"],
    travelPurpose: "business",
    travelPurposes: ["business"],
    filter: "property_collect",
    paymentType: "customer_card",
    pending: null,
  },
  "616822": {
    id: "616822",
    code: "B2C_HC_SA_MOD_MOB_LEISURE",
    audience: "client",
    partnerPointOfSale: "B2C_HC_SA_MOD_MOB_LEISURE",
    paymentTerms: "B2C_CC",
    salesChannel: "website",
    rateOption: "member",
    salesEnvironment: "hotel_only",
    salesEnvironments: ["hotel_only"],
    travelPurpose: "leisure",
    travelPurposes: ["leisure"],
    filter: "property_collect",
    paymentType: "customer_card",
    pending: null,
  },
};

export function expediaProfile(id: ExpediaProfileId): ExpediaProfile {
  return EXPEDIA_PROFILES[id];
}

export type AgentTripPurpose = "affaires" | "loisirs";
export type AgentPaymentChoice = "hotel" | "prepaye";

/** Affaires + hôtel = 616818, loisirs + hôtel = 616819, prépayé ou package = 616820. */
export function agentDeskProfile(input: { purpose: AgentTripPurpose; payment: AgentPaymentChoice; packaged: boolean }): ExpediaProfile {
  if (input.packaged || input.payment === "prepaye") {
    const profile = EXPEDIA_PROFILES["616820"];
    return { ...profile, salesEnvironment: input.packaged ? "hotel_package" : "hotel_only" };
  }
  return input.purpose === "affaires" ? EXPEDIA_PROFILES["616818"] : EXPEDIA_PROFILES["616819"];
}

/** L’agence ne réserve jamais sur les profils site ou application. */
export function agentMayBook(id: string): id is ExpediaProfileId {
  return id === "616818" || id === "616819" || id === "616820";
}

/** Profil de la barre Hôtels. Le canal mobile B2C bascule 616822 sur mobile_web. */
export function profileForSearch(input: { audience: "client" | "agent"; mobile: boolean }): ExpediaProfile {
  if (input.audience === "agent") return EXPEDIA_PROFILES["616819"];
  const leisure = EXPEDIA_PROFILES["616822"];
  if (!input.mobile) return leisure;
  return { ...leisure, salesChannel: "mobile_web" };
}

/** 616820 : business si le dossier est au nom d’une société, sinon leisure. Les autres profils ont un seul motif. */
export function expediaTravelPurpose(profile: ExpediaProfile, corporate = false): ExpediaTravelPurpose {
  if (corporate && profile.travelPurposes.includes("business")) return "business";
  if (!corporate && profile.travelPurposes.includes("leisure")) return "leisure";
  return profile.travelPurpose;
}

export function applyExpediaProfile(
  query: URLSearchParams,
  profile: ExpediaProfile,
  options?: { corporate?: boolean; travelPurpose?: ExpediaTravelPurpose }
) {
  const requested = options?.travelPurpose;
  const purpose =
    requested && profile.travelPurposes.includes(requested)
      ? requested
      : expediaTravelPurpose(profile, Boolean(options?.corporate));
  query.set("partner_point_of_sale", profile.partnerPointOfSale);
  query.set("payment_terms", profile.paymentTerms);
  query.set("sales_channel", profile.salesChannel);
  query.set("rate_option", profile.rateOption);
  query.set("sales_environment", profile.salesEnvironment);
  query.set("travel_purpose", purpose);
  query.set("filter", profile.filter);
}
