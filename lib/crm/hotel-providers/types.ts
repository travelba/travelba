import type { ExpediaDeskView } from "@/lib/crm/expedia/desk";
import type { ExpediaProfileId } from "@/lib/crm/expedia/profiles";
import type { BookOutcome, CancelOutcome } from "@/lib/crm/hotel-supplier";
import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";

export type ProviderId = "little_emperors" | "expedia" | "ratehawk";

/** Libellé quand le fournisseur n’envoie pas de commission. */
export const COMMISSION_NON_COMMUNIQUEE = "non communiquée";

export function commissionLabel(agency: { commissionPct: number | null; commissionCents: number | null }) {
  if (agency.commissionCents == null && agency.commissionPct == null) return COMMISSION_NON_COMMUNIQUEE;
  return null;
}

export type SalesAudience = "client" | "agent";

export type SearchChannel = "client_web" | "client_mobile" | "agent_desktop" | "agent_mobile";

export type ProviderCapabilities = {
  suggest: boolean;
  searchByHotel: boolean;
  searchByCity: boolean;
  priceCheck: boolean;
  bookApi: boolean;
  cancelApi: boolean;
  content: boolean;
  paymentModes: Array<"client_card_frame" | "agency_vcc" | "property_collect" | "supplier_collect" | "deposit">;
};

export type SearchContext = {
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  currency: string;
  channel: SearchChannel;
  residency?: string;
  signal?: AbortSignal;
};

export type LatLng = { lat: number; lng: number };

export type NormalizedMoney = {
  /** Total TTC tel que le fournisseur le donne, en centimes entiers. */
  totalInclusiveCents: number;
  /** Chaîne d’origine quand le fournisseur l’envoie. Expedia : ne pas la réarrondir. */
  totalInclusive?: string;
  /** Prix public recommandé. N’entre pas dans la comparaison. */
  retailCents?: number | null;
  retail?: string;
  currency: string;
  baseRateCents: number | null;
  taxesAndServiceFeesCents: number | null;
  dueAtPropertyCents: number | null;
  strikethroughCents: number | null;
  payNowCents: number;
  payLaterCents: number;
};

export type NormalizedCancellation = {
  refundable: boolean;
  freeUntil: string | null;
  penalties: Array<{
    start: string;
    end: string;
    kind: "amount" | "nights" | "percent";
    value: string;
    currency?: string;
  }>;
  text: string;
};

/** Pension. RO chambre seule, BB petit-déjeuner, HB demi-pension, FB complète, AI tout compris. */
export type BoardCode = "RO" | "BB" | "HB" | "FB" | "AI";

export type BoardPlan = {
  code: BoardCode;
  label: string;
};

export type PaymentMode = "client_card_frame" | "agency_vcc" | "property_collect" | "supplier_collect" | "deposit";

/**
 * Commission fournisseur. `null` : non communiquée.
 * Expedia Rapid : toujours `null`.
 */
export type RateCommission = {
  amountCents: number | null;
  percent: number | null;
};

export type NormalizedRate = {
  provider: ProviderId;
  /** Fiche canonique. Null tant que le rapprochement n’a pas écrit. */
  canonicalId: string | null;
  providerHotelId: string;
  /** Jeton opaque. Serveur seulement : jamais recopié vers le client. */
  providerRateToken: unknown;
  roomName: string;
  board: BoardPlan;
  cancellation: NormalizedCancellation;
  /** Prix net, en centimes. C’est le seul montant de comparaison. */
  netCents: number;
  currency: string;
  taxesIncludedCents: number | null;
  taxesExcludedCents: number | null;
  /** Montant dû à l’hôtel, en centimes. Null si le fournisseur ne le détaille pas. */
  dueAtPropertyCents: number | null;
  /** Commission. Null si le fournisseur ne la communique pas. */
  commission: RateCommission | null;
  paymentMode: PaymentMode;
  /** Un des cinq profils Rapid. Null hors Expedia, ou si l’appel ne l’a pas fixé. */
  rapidProfile: ExpediaProfileId | null;
  /** member, package, deposit… Null si le fournisseur ne le dit pas. */
  rateType: string | null;
  hotel: {
    name: string;
    city: string;
    country?: string;
    stars?: number | null;
    coords?: LatLng | null;
    address?: string | null;
  };
  room: {
    label: string;
    images?: string[];
    description?: string | null;
    amenities?: string[];
    rgExt?: Record<string, number> | null;
  };
  /** Description d’hôtel déjà lue. Absente si le fournisseur ne l’envoie pas. */
  hotelDescription?: string | null;
  price: NormalizedMoney;
  /**
   * Commission fournisseur seulement. Pas de majoration, pas de gain, pas de prix de vente.
   * Les deux champs sont null quand le fournisseur ne la communique pas.
   * Expedia Rapid : toujours null (« non communiquée »).
   */
  agency: {
    commissionPct: number | null;
    commissionCents: number | null;
  };
  payment: {
    collect: "supplier" | "property" | "agency_deposit";
    merchantOfRecord: "supplier" | "property" | "unknown";
    needsCard: boolean;
  };
  perks: string[];
  legalLines: string[];
  expiresAt: string;
  /** Détail Rapid pour l’agence. Absent hors Expedia, et pour un profil carte client. */
  expedia?: ExpediaDeskView | null;
};

export type PriceCheckResult =
  | { ok: true; netCents: number; currency: string }
  | { ok: false; reason: "expired" | "unavailable" | "price_changed" | "not_contracted" | "not_open" };

export type BookInput = {
  idempotencyKey: string;
  hotelName: string;
  checkIn: string;
  checkOut: string;
  /** Montant fournisseur à confirmer. Le port Little Emperors le reçoit tel quel, sans majoration. */
  netCents: number;
  currency: string;
  expiresAt: string;
  partnerRate: boolean;
};

export type BookResult = { ok: true; outcome: BookOutcome } | { ok: false; reason: "not_open" | "not_contracted" };

export type CancelInput = { idempotencyKey: string; confirmation: string | null; paid: boolean };

export type CancelResult = { ok: true; outcome: CancelOutcome } | { ok: false; reason: "not_open" | "not_contracted" };

/**
 * Contrat commun. La recherche Expedia l’implémente en lecture.
 * Réserver et annuler existent pour la suite : Expedia répond `not_open`.
 * Little Emperors reprend les mêmes issues que le port déjà en production.
 */
export interface HotelProvider {
  readonly id: ProviderId;
  readonly capabilities: ProviderCapabilities;
  configured(): boolean;
  priceCheck(input: BookInput, nowIso: string): PriceCheckResult;
  book(input: BookInput): BookResult;
  cancel(input: CancelInput): CancelResult;
}
