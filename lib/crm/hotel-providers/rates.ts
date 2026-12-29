import { quoteFromBoard, type FxBoard } from "@/lib/crm/eur-fx";
import { EXPEDIA_PROFILES, type ExpediaProfileId } from "@/lib/crm/expedia/profiles";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import type { HotelOffer } from "@/lib/crm/hotel-search";
import type { CancellationPolicy } from "@/lib/crm/ratehawk/display";
import type { BoardCode, BoardPlan, NormalizedRate, PaymentMode, RateCommission } from "./types";

const BOARD_LABEL: Record<BoardCode, string> = {
  RO: "Sans repas",
  BB: "Petit-déjeuner",
  HB: "Demi-pension",
  FB: "Pension complète",
  AI: "Tout compris",
};

const MEAL_CODE: Record<string, BoardCode> = {
  nomeal: "RO",
  "room-only": "RO",
  roomonly: "RO",
  breakfast: "BB",
  "american-breakfast": "BB",
  "asian-breakfast": "BB",
  "breakfast-buffet": "BB",
  "chinese-breakfast": "BB",
  "continental-breakfast": "BB",
  "english-breakfast": "BB",
  "irish-breakfast": "BB",
  "israeli-breakfast": "BB",
  "japanese-breakfast": "BB",
  "scandinavian-breakfast": "BB",
  "scottish-breakfast": "BB",
  "half-board": "HB",
  "half-board-lunch": "HB",
  "half-board-dinner": "HB",
  "full-board": "FB",
  "all-inclusive": "AI",
  "soft-all-inclusive": "AI",
  "super-all-inclusive": "AI",
  "ultra-all-inclusive": "AI",
};

/** Pension à partir d’un code repas ou d’un libellé. Sans indice : chambre seule. */
export function boardFromText(value: string | null | undefined): BoardPlan {
  const raw = (value || "").trim().toLowerCase();
  const coded = MEAL_CODE[raw];
  if (coded) return { code: coded, label: BOARD_LABEL[coded] };
  const text = foldHotelLabel(value || "");
  if (/tout compris|all inclusive|ultra all|soft all/.test(text)) return { code: "AI", label: BOARD_LABEL.AI };
  if (/pension complete|full board/.test(text)) return { code: "FB", label: BOARD_LABEL.FB };
  if (/demi pension|half board/.test(text)) return { code: "HB", label: BOARD_LABEL.HB };
  if (/petit dejeuner|breakfast/.test(text)) return { code: "BB", label: BOARD_LABEL.BB };
  return { code: "RO", label: BOARD_LABEL.RO };
}

export function decimalToCents(value: string | number | null | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value * 100);
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * 100);
}

function sumCents(values: Array<number | null | undefined>) {
  let total = 0;
  let seen = false;
  for (const value of values) {
    if (value == null) continue;
    total += value;
    seen = true;
  }
  return seen ? total : null;
}

export type ShownRateLike = {
  book_hash: string;
  room_name: string;
  meal_code: string;
  meal_label: string;
  payment_type: string;
  net_amount?: string;
  net_currency_code?: string;
  amount: string;
  currency_code: string;
  show_amount?: string;
  sell_amount?: string | null;
  commission_info?: {
    charge?: { amount_gross?: string | number; amount_net?: string | number; amount_commission?: string | number };
    show?: { amount_gross?: string | number; amount_net?: string | number; amount_commission?: string | number };
  };
  excluded_taxes?: { amount: string; currency_code?: string }[];
  taxes?: { amount: string; included: boolean; currency_code?: string }[];
  free_cancellation_before: string | null;
  penalties?: { text: string }[];
  cancellation_policies?: CancellationPolicy[];
  needs_card?: boolean;
  room_images?: string[];
  room_amenities?: string[];
  rg_ext?: Record<string, number> | null;
};

export type RatePlace = {
  hotelId: string;
  name: string;
  city: string;
  stars?: number | null;
  address?: string | null;
  country?: string;
  coords?: { lat: number; lng: number } | null;
  images?: string[];
  canonicalId?: string | null;
  checkIn?: string;
  checkOut?: string;
};

function commissionOf(info: ShownRateLike["commission_info"]): RateCommission | null {
  const charge =
    info?.charge?.amount_commission != null && info.charge.amount_commission !== "" ? info.charge : info?.show;
  const amount = decimalToCents(charge?.amount_commission);
  if (amount == null) return null;
  const gross = decimalToCents(charge?.amount_gross);
  const percent = gross && gross > 0 ? Math.round((amount / gross) * 10000) / 100 : null;
  return { amountCents: amount, percent };
}

function penaltyText(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim()) return value.trim();
  return "";
}

function penaltiesOf(rate: ShownRateLike): NormalizedRate["cancellation"]["penalties"] {
  const penalties: NormalizedRate["cancellation"]["penalties"] = [];
  for (const policy of rate.cancellation_policies || []) {
    const nights = penaltyText(policy.nights);
    const percent = penaltyText(policy.percent);
    const amount = penaltyText(policy.amount_charge) || penaltyText(policy.amount_show);
    const kind = nights ? "nights" : percent ? "percent" : "amount";
    const value = kind === "nights" ? nights : kind === "percent" ? percent : amount;
    if (!value) continue;
    penalties.push({
      start: policy.start_at || "",
      end: policy.end_at || "",
      kind,
      value,
      ...(policy.currency_code ? { currency: policy.currency_code } : {}),
    });
  }
  return penalties;
}

function agencyOf(commission: RateCommission | null): NormalizedRate["agency"] {
  if (!commission) return { commissionPct: null, commissionCents: null };
  return { commissionPct: commission.percent, commissionCents: commission.amountCents };
}

/**
 * Tarif RateHawk. Le net vient de `net_amount`, sinon du montant contrat.
 * `sell_amount` et `show_amount` ne sont pas le prix comparé.
 */
export function rateFromShownRate(rate: ShownRateLike, place: RatePlace): NormalizedRate | null {
  const net = decimalToCents(rate.net_amount) ?? decimalToCents(rate.amount);
  if (net == null || net <= 0) return null;
  const currency = (rate.net_currency_code || rate.currency_code || "EUR").toUpperCase();
  const included = sumCents((rate.taxes || []).filter((tax) => tax.included).map((tax) => decimalToCents(tax.amount)));
  const excludedListed = (rate.excluded_taxes || []).map((tax) => decimalToCents(tax.amount));
  const excluded = excludedListed.length
    ? sumCents(excludedListed)
    : sumCents((rate.taxes || []).filter((tax) => !tax.included).map((tax) => decimalToCents(tax.amount)));
  const due = excluded;
  const commission = commissionOf(rate.commission_info);
  const board = MEAL_CODE[rate.meal_code] ? boardFromText(rate.meal_code) : boardFromText(rate.meal_label || rate.meal_code);
  const refundable = Boolean(rate.free_cancellation_before);
  return {
    provider: "ratehawk",
    canonicalId: place.canonicalId ?? null,
    providerHotelId: place.hotelId,
    providerRateToken: {
      bookHash: rate.book_hash,
      checkIn: place.checkIn,
      checkOut: place.checkOut,
    },
    roomName: rate.room_name || "Chambre",
    board,
    cancellation: {
      refundable,
      freeUntil: rate.free_cancellation_before,
      penalties: penaltiesOf(rate),
      text: refundable
        ? `Annulation gratuite jusqu’au ${rate.free_cancellation_before}.`
        : rate.penalties?.map((row) => row.text).filter(Boolean).join(" ") || "Non remboursable.",
    },
    netCents: net,
    currency,
    taxesIncludedCents: included,
    taxesExcludedCents: excluded,
    dueAtPropertyCents: due,
    commission,
    paymentMode: "deposit",
    rapidProfile: null,
    rateType: rate.payment_type || null,
    hotel: {
      name: place.name,
      city: place.city,
      country: place.country,
      stars: place.stars ?? null,
      address: place.address ?? null,
      coords: place.coords ?? null,
    },
    room: {
      label: rate.room_name || "Chambre",
      images: rate.room_images?.length ? rate.room_images : place.images,
      amenities: rate.room_amenities,
      rgExt: rate.rg_ext ?? null,
    },
    price: {
      totalInclusiveCents: net,
      totalInclusive: rate.net_amount || rate.amount,
      retailCents: decimalToCents(rate.show_amount),
      retail: rate.show_amount,
      currency,
      baseRateCents: null,
      taxesAndServiceFeesCents: included,
      dueAtPropertyCents: due,
      strikethroughCents: null,
      payNowCents: net,
      payLaterCents: due || 0,
    },
    agency: agencyOf(commission),
    payment: { collect: "supplier", merchantOfRecord: "unknown", needsCard: Boolean(rate.needs_card) },
    perks: [],
    legalLines: [],
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  };
}

export function expediaPaymentMode(
  merchant: "supplier" | "property" | "unknown",
  profileId: ExpediaProfileId | null | undefined
): PaymentMode {
  if (merchant === "property") return "property_collect";
  if (profileId && EXPEDIA_PROFILES[profileId]) {
    if (EXPEDIA_PROFILES[profileId].paymentType === "virtual_card") return "agency_vcc";
    if (EXPEDIA_PROFILES[profileId].paymentType === "customer_card") return "client_card_frame";
  }
  return "supplier_collect";
}

/**
 * Tarif Expedia déjà normalisé. La commission Rapid n’est jamais reprise.
 * Le prix comparé est le total TTC fournisseur.
 */
export function rateFromExpediaNormalized(
  rate: NormalizedRate,
  extra?: { profileId?: ExpediaProfileId | null; boardText?: string; rateType?: string | null }
): NormalizedRate {
  const board = extra?.boardText ? boardFromText(extra.boardText) : rate.board;
  const netCents = rate.price.totalInclusiveCents;
  return {
    ...rate,
    canonicalId: rate.canonicalId ?? null,
    roomName: rate.roomName || rate.room.label,
    board,
    netCents,
    currency: rate.currency || rate.price.currency,
    taxesIncludedCents: rate.price.taxesAndServiceFeesCents,
    taxesExcludedCents: rate.price.dueAtPropertyCents,
    dueAtPropertyCents: rate.price.dueAtPropertyCents,
    commission: null,
    paymentMode: rate.payment.collect === "property" ? "property_collect" : expediaPaymentMode(rate.payment.merchantOfRecord, extra?.profileId),
    rapidProfile: extra?.profileId ?? rate.rapidProfile ?? null,
    rateType: extra?.rateType ?? rate.rateType ?? null,
    agency: { commissionPct: null, commissionCents: null },
  };
}

function leAmountCents(offer: Pick<HotelOffer, "net" | "proposed">) {
  if (typeof offer.net === "number" && Number.isFinite(offer.net) && offer.net > 0) return decimalToCents(offer.net);
  if (typeof offer.proposed === "number" && Number.isFinite(offer.proposed) && offer.proposed > 0) return decimalToCents(offer.proposed);
  return null;
}

function lePaymentMode(offer: Pick<HotelOffer, "paymentDescription" | "requiresCvc">): PaymentMode {
  const text = foldHotelLabel(offer.paymentDescription || "");
  if (/a l hotel|pay at hotel|property/.test(text)) return "property_collect";
  if (offer.requiresCvc) return "client_card_frame";
  return "supplier_collect";
}

function leCommission(offer: Pick<HotelOffer, "hotelCommission">): RateCommission | null {
  if (typeof offer.hotelCommission !== "number" || !Number.isFinite(offer.hotelCommission)) return null;
  const amountCents = decimalToCents(offer.hotelCommission);
  if (amountCents == null) return null;
  return { amountCents, percent: null };
}

/**
 * Tarif Little Emperors lu sur une offre déjà construite.
 * Le montant est celui demandé pour réserver, sans majoration ajoutée ici.
 */
export function rateFromHotelOffer(
  offer: HotelOffer,
  extra?: { canonicalId?: string | null }
): NormalizedRate | null {
  const netCents = leAmountCents(offer);
  if (netCents == null || !offer.hotelName) return null;
  const currency = (offer.currency || "EUR").toUpperCase();
  const board = boardFromText([offer.rateTitle, offer.roomLabel, ...(offer.benefits || [])].filter(Boolean).join(" "));
  const commission = leCommission(offer);
  const refundable = Boolean(offer.freeCancellation || offer.cancellationDeadline);
  return {
    provider: "little_emperors",
    canonicalId: extra?.canonicalId ?? null,
    providerHotelId: offer.hotelId == null ? "" : String(offer.hotelId),
    providerRateToken: {
      sessionId: offer.sessionId ?? null,
      rateIndex: offer.rateIndex ?? null,
      rateKey: offer.rateKey || null,
    },
    roomName: offer.roomLabel || offer.rateTitle || "Chambre",
    board,
    cancellation: {
      refundable,
      freeUntil: offer.cancellationDeadline || null,
      penalties: [],
      text: offer.cancellation || (refundable ? "Annulation gratuite." : "Non remboursable."),
    },
    netCents,
    currency,
    taxesIncludedCents: null,
    taxesExcludedCents: null,
    dueAtPropertyCents: null,
    commission,
    paymentMode: lePaymentMode(offer),
    rapidProfile: null,
    rateType: offer.rateTitle || null,
    hotel: {
      name: offer.hotelName,
      city: offer.city,
      stars: offer.stars ?? null,
      coords: offer.coords ?? null,
    },
    room: { label: offer.roomLabel || offer.rateTitle || "Chambre", images: offer.images },
    price: {
      totalInclusiveCents: netCents,
      currency,
      baseRateCents: null,
      taxesAndServiceFeesCents: null,
      dueAtPropertyCents: null,
      strikethroughCents: null,
      payNowCents: netCents,
      payLaterCents: 0,
    },
    agency: agencyOf(commission),
    payment: {
      collect: lePaymentMode(offer) === "property_collect" ? "property" : "supplier",
      merchantOfRecord: "supplier",
      needsCard: Boolean(offer.requiresCvc),
    },
    perks: offer.benefits || [],
    legalLines: offer.footnotes || [],
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  };
}

export type NetSortFx = {
  board: FxBoard | null;
  day: string;
};

function currencyOf(rate: { currency?: string }) {
  const code = (rate.currency || "EUR").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : "EUR";
}

/** Centimes d’euro pour comparer. Null si la devise n’a pas de cours. */
export function eurSortCents(netCents: number, currency: string, fx?: NetSortFx | null): number | null {
  const code = currency.trim().toUpperCase() || "EUR";
  if (code === "EUR") return netCents;
  if (!fx?.board) return null;
  const quote = quoteFromBoard(netCents / 100, code, fx.day, fx.board);
  if (quote.eur == null) return null;
  return Math.round(quote.eur * 100);
}

/**
 * Du moins cher au plus cher. Les devises différentes passent par l’euro.
 * Sans cours, chaque devise reste dans son groupe : l’euro d’abord, puis l’ordre alphabétique.
 * À prix égal, l’ordre d’entrée reste.
 */
export function sortRatesByNet<T extends { netCents: number; currency?: string }>(rates: T[], fx?: NetSortFx | null): T[] {
  const tagged = rates.map((rate, index) => {
    const currency = currencyOf(rate);
    return { rate, index, currency, eur: eurSortCents(rate.netCents, currency, fx) };
  });
  const separated = tagged.some((row) => row.eur == null);
  tagged.sort((a, b) => {
    if (separated && a.currency !== b.currency) {
      if (a.currency === "EUR") return -1;
      if (b.currency === "EUR") return 1;
      return a.currency.localeCompare(b.currency) || a.rate.netCents - b.rate.netCents || a.index - b.index;
    }
    const left = a.eur ?? a.rate.netCents;
    const right = b.eur ?? b.rate.netCents;
    return left - right || a.index - b.index;
  });
  return tagged.map((row) => row.rate);
}

/** Vrai quand au moins une devise n’a pas pu être ramenée en euros. */
export function ratesSortedApart(rates: { netCents: number; currency?: string }[], fx?: NetSortFx | null) {
  return rates.some((rate) => eurSortCents(rate.netCents, currencyOf(rate), fx) == null);
}
