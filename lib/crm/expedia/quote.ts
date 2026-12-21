import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import type { ExpediaPropertyContent } from "./content-parse";
import {
  AGENCY_PROFILE_LABEL,
  EMPTY_EXPEDIA_STAY,
  isAgencyExpediaProfile,
  type ExpediaDepositLine,
  type ExpediaDeskCore,
  type ExpediaMoneyLine,
  type ExpediaPropertyFeeLine,
} from "./desk";
import { EXPEDIA_TAX_LEGAL_FR } from "./legal";
import { decimalStringToCents, exactCentsToDecimal, scaleExactDecimal, sumExactDecimals } from "./money";
import type { ExpediaProfileId } from "./profiles";

export { EXPEDIA_TAX_LEGAL_FR };

type RoomCount = HotelRoomOccupancy;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function occupancyToken(room: RoomCount) {
  const ages = room.children.map((child) => child.age).filter((age) => Number.isInteger(age) && age >= 0);
  ages.sort((a, b) => a - b);
  return ages.length ? `${room.adults}-${ages.join(",")}` : String(room.adults);
}

function moneyLine(node: unknown): ExpediaMoneyLine | null {
  const row = record(node);
  if (!row || typeof row.value !== "string") return null;
  const value = row.value.trim();
  if (decimalStringToCents(value) == null) return null;
  const currency = typeof row.currency === "string" && /^[A-Z]{3}$/.test(row.currency) ? row.currency : "";
  if (!currency) return null;
  return { value, currency };
}

function sidesOf(bag: unknown) {
  const row = record(bag);
  if (!row) return { request: null as ExpediaMoneyLine | null, local: null as ExpediaMoneyLine | null };
  return {
    request: moneyLine(row.request_currency),
    local: moneyLine(row.billable_currency) || moneyLine(row.local_currency),
  };
}

const FEE_LABEL: Record<string, string> = {
  mandatory_fee: "Frais obligatoires",
  mandatory_tax: "Taxe obligatoire",
  resort_fee: "Taxe de séjour",
  property_fee: "Frais de l’établissement",
};

function feeLabel(type: string) {
  return FEE_LABEL[type] || "Frais à régler à l’hôtel";
}

function pushFee(lines: ExpediaPropertyFeeLine[], type: string, bag: unknown, count: number) {
  const sides = sidesOf(bag);
  const request = sides.request ? scaleMoney(sides.request, count) : null;
  const local = sides.local ? scaleMoney(sides.local, count) : null;
  if (!request && !local) return;
  lines.push({ label: feeLabel(type), request, local });
}

function scaleMoney(line: ExpediaMoneyLine, count: number): ExpediaMoneyLine | null {
  const value = scaleExactDecimal(line.value, count);
  if (!value) return null;
  return { value, currency: line.currency };
}

function feesOf(pricing: Record<string, unknown>, count: number): ExpediaPropertyFeeLine[] {
  const lines: ExpediaPropertyFeeLine[] = [];
  const fees = pricing.fees;
  if (Array.isArray(fees)) {
    fees.forEach((item, index) => {
      const row = record(item);
      const type = typeof row?.type === "string" ? row.type : `frais-${index + 1}`;
      pushFee(lines, type, row, count);
    });
  } else {
    const bag = record(fees);
    if (bag) {
      for (const [type, value] of Object.entries(bag)) pushFee(lines, type, value, count);
    }
  }
  const totals = record(pricing.totals);
  if (!lines.length && totals?.property_fees) pushFee(lines, "property_fee", totals.property_fees, count);
  return lines;
}

function nightlySum(pricing: Record<string, unknown>, types: Set<string>, count: number): string | null {
  const nights = pricing.nightly;
  if (!Array.isArray(nights)) return null;
  const parts: string[] = [];
  for (const night of nights) {
    if (!Array.isArray(night)) continue;
    for (const row of night) {
      const line = record(row);
      const type = typeof line?.type === "string" ? line.type : "";
      if (!types.has(type) || typeof line?.value !== "string") continue;
      const scaled = scaleExactDecimal(line.value, count);
      if (!scaled) return null;
      parts.push(scaled);
    }
  }
  return parts.length ? sumExactDecimals(parts) : null;
}

function depositsOf(rate: Record<string, unknown>, pricing: Record<string, unknown>): ExpediaDepositLine[] {
  const lines: ExpediaDepositLine[] = [];
  const push = (value: unknown) => {
    if (lines.length >= 8) return;
    if (Array.isArray(value)) {
      for (const item of value) push(item);
      return;
    }
    const row = record(value);
    if (!row) return;
    const direct = typeof row.value === "string" ? row.value.trim() : "";
    const nested = moneyLine(row.request_currency) || moneyLine(row);
    const amount = nested?.value || (decimalStringToCents(direct) != null ? direct : "");
    const currency =
      nested?.currency || (typeof row.currency === "string" && /^[A-Z]{3}$/.test(row.currency) ? row.currency : "");
    if (!amount || !currency) return;
    const due = typeof row.due === "string" ? row.due.slice(0, 40) : null;
    lines.push({ value: amount, currency, due });
  };
  push(rate.deposits);
  push(rate.deposit);
  push(pricing.deposits);
  push(pricing.deposit);
  return lines;
}

function salesTaxOf(pricing: Record<string, unknown>, count: number): ExpediaMoneyLine | null {
  const totals = record(pricing.totals);
  const fromTotals = moneyLine(record(totals?.sales_tax)?.request_currency) || moneyLine(totals?.sales_tax);
  if (fromTotals) return scaleMoney(fromTotals, count);
  const nightly = nightlySum(pricing, new Set(["sales_tax"]), count);
  const sample = moneyLine(firstNightly(pricing, "sales_tax"));
  if (!nightly || !sample) return null;
  return { value: nightly, currency: sample.currency };
}

function firstNightly(pricing: Record<string, unknown>, type: string) {
  const nights = pricing.nightly;
  if (!Array.isArray(nights)) return null;
  for (const night of nights) {
    if (!Array.isArray(night)) continue;
    for (const row of night) {
      const line = record(row);
      if (line?.type === type) return { value: line.value, currency: line.currency };
    }
  }
  return null;
}

export type ExpediaBedToken = { id: string; description: string; priceCheck: string | null };

function hrefOf(bag: unknown) {
  const row = record(bag);
  const node = record(row?.price_check);
  return typeof node?.href === "string" ? node.href : null;
}

export function expediaBedTokens(rate: Record<string, unknown>, roomName: string): ExpediaBedToken[] {
  const groups = rate.bed_groups;
  const list = Array.isArray(groups) ? groups : groups && typeof groups === "object" ? Object.values(groups) : [];
  const tokens: ExpediaBedToken[] = [];
  for (const group of list) {
    const row = record(group);
    if (!row) continue;
    const description = typeof row.description === "string" ? row.description.replace(/\s+/g, " ").trim().slice(0, 160) : "";
    if (!description) continue;
    const id = typeof row.id === "string" && row.id.trim() ? row.id.trim().slice(0, 40) : `lit-${tokens.length + 1}`;
    tokens.push({ id, description, priceCheck: hrefOf(row.links) });
  }
  if (tokens.length) return tokens;
  const fallback = hrefOf(rate.links);
  if (!fallback) return [];
  return [{ id: "chambre", description: roomName.slice(0, 160) || "Chambre", priceCheck: fallback }];
}

type PricedSlice = {
  total: ExpediaMoneyLine;
  room: ExpediaMoneyLine | null;
  taxes: string | null;
  salesTax: ExpediaMoneyLine | null;
  fees: ExpediaPropertyFeeLine[];
  deposits: ExpediaDepositLine[];
};

function priceSlice(pricing: Record<string, unknown>, count: number): PricedSlice | null {
  const totals = record(pricing.totals);
  const inclusive = moneyLine(record(totals?.inclusive)?.request_currency);
  if (!inclusive) return null;
  const total = scaleMoney(inclusive, count);
  if (!total) return null;
  const exclusive = moneyLine(record(totals?.exclusive)?.request_currency);
  const room = exclusive && exclusive.currency === total.currency ? scaleMoney(exclusive, count) : null;
  const nightlyTaxes = nightlySum(pricing, new Set(["tax_and_service_fee", "property_fee"]), count);
  let taxes = nightlyTaxes;
  if (!taxes && room) {
    const inclusiveCents = decimalStringToCents(total.value);
    const roomCents = decimalStringToCents(room.value);
    if (inclusiveCents != null && roomCents != null && inclusiveCents >= roomCents) {
      taxes = exactCentsToDecimal(inclusiveCents - roomCents);
    }
  }
  return {
    total,
    room,
    taxes,
    salesTax: salesTaxOf(pricing, count),
    fees: feesOf(pricing, count),
    deposits: depositsOf({}, pricing),
  };
}

function mergeSlices(parts: PricedSlice[]): PricedSlice | null {
  if (!parts.length) return null;
  const currency = parts[0].total.currency;
  if (parts.some((part) => part.total.currency !== currency)) return null;
  const total = sumExactDecimals(parts.map((part) => part.total.value));
  if (!total) return null;
  const roomValues = parts.map((part) => part.room?.value || "");
  const room =
    roomValues.every(Boolean) && parts.every((part) => part.room?.currency === currency)
      ? sumExactDecimals(roomValues)
      : null;
  const taxValues = parts.map((part) => part.taxes || "");
  const taxes = taxValues.every(Boolean) ? sumExactDecimals(taxValues) : null;
  const salesParts = parts.map((part) => part.salesTax).filter((line): line is ExpediaMoneyLine => Boolean(line));
  const sales =
    salesParts.length && salesParts.every((line) => line.currency === currency)
      ? sumExactDecimals(salesParts.map((line) => line.value))
      : null;
  return {
    total: { value: total, currency },
    room: room ? { value: room, currency } : null,
    taxes,
    salesTax: sales ? { value: sales, currency } : null,
    fees: parts.flatMap((part) => part.fees).slice(0, 12),
    deposits: parts.flatMap((part) => part.deposits).slice(0, 8),
  };
}

function sliceForRooms(rate: Record<string, unknown>, rooms: RoomCount[]): PricedSlice | null {
  const pricing = record(rate.occupancy_pricing);
  if (!pricing) return null;
  const counts = new Map<string, number>();
  for (const room of rooms) {
    const token = occupancyToken(room);
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  const parts: PricedSlice[] = [];
  for (const [token, count] of counts) {
    const row = record(pricing[token]);
    if (!row) return null;
    const priced = priceSlice(row, count);
    if (!priced) return null;
    parts.push(priced);
  }
  const merged = mergeSlices(parts);
  if (!merged) return null;
  const rateDeposits = depositsOf(rate, {});
  return { ...merged, deposits: [...rateDeposits, ...merged.deposits].slice(0, 8) };
}

function requestSum(lines: ExpediaPropertyFeeLine[], currency: string) {
  const values = lines.map((line) => (line.request?.currency === currency ? line.request.value : ""));
  if (!values.some(Boolean)) return null;
  if (values.some((value) => !value)) return null;
  return sumExactDecimals(values);
}

function depositSum(lines: ExpediaDepositLine[], currency: string) {
  if (!lines.length || lines.some((line) => line.currency !== currency)) return null;
  return sumExactDecimals(lines.map((line) => line.value));
}

/**
 * Total hôtel + transport, seulement dans la même devise.
 * Une devise différente reste affichée à part : aucun cours n’est appliqué.
 */
export function combinePackageTotal(
  hotel: ExpediaMoneyLine | null,
  transport: ExpediaMoneyLine | null
): { hotel: ExpediaMoneyLine; transport: ExpediaMoneyLine; total: ExpediaMoneyLine | null } | null {
  if (!hotel || !transport) return null;
  if (decimalStringToCents(hotel.value) == null || decimalStringToCents(transport.value) == null) return null;
  if (hotel.currency !== transport.currency) return { hotel, transport, total: null };
  const value = sumExactDecimals([hotel.value, transport.value]);
  if (!value) return null;
  return { hotel, transport, total: { value, currency: hotel.currency } };
}

const TRANSPORT_KINDS = new Set(["flight", "rail", "transfer"]);

/** Montant transport du dossier, dans la devise demandée. Pas de conversion. */
export function transportTotalFromItems(
  items: Array<{ kind?: string | null; amount?: number | null; currency?: string | null; details?: Record<string, unknown> | null; lifecycle?: string | null }>,
  currency: string,
  amountOf: (item: { kind?: string | null; amount?: number | null; details?: Record<string, unknown> | null }) => number | null
): ExpediaMoneyLine | null {
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return null;
  const parts: string[] = [];
  for (const item of items) {
    if (item.lifecycle === "cancelled" || item.lifecycle === "superseded") continue;
    if (!TRANSPORT_KINDS.has(item.kind || "")) continue;
    const itemCurrency = (item.currency || code).trim().toUpperCase();
    if (itemCurrency !== code) return null;
    const amount = amountOf(item);
    if (amount == null || amount <= 0) continue;
    const cents = Math.round(amount * 100);
    if (!Number.isSafeInteger(cents)) return null;
    const text = `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
    parts.push(text);
  }
  const value = sumExactDecimals(parts);
  return value ? { value, currency: code } : null;
}

/** Détail Rapid pour l’écran agence. Le total inclusif reste la chaîne renvoyée, sans conversion. */
export function expediaDeskCore(input: {
  rate: Record<string, unknown>;
  rooms: RoomCount[];
  profileId: ExpediaProfileId | null | undefined;
  content: ExpediaPropertyContent | null;
  cancellation: string;
  refundable: boolean;
  merchant: "supplier" | "property" | "unknown";
}): ExpediaDeskCore | null {
  if (!isAgencyExpediaProfile(input.profileId)) return null;
  const priced = sliceForRooms(input.rate, input.rooms);
  if (!priced) return null;
  const currency = priced.total.currency;
  const depositNow = depositSum(priced.deposits, currency);
  const feesNow = requestSum(priced.fees, currency);
  const zero = "0.00";
  const payNow =
    input.merchant === "property" ? depositNow || (priced.deposits.length ? null : zero) : priced.total.value;
  const payLater = input.merchant === "property" ? priced.total.value : feesNow || zero;
  const depositPolicy = priced.deposits.length
    ? "Un acompte est exigé. L’hôtel encaisse selon l’échéancier indiqué."
    : null;
  const packageRate = record(input.rate.sale_scenario)?.package === true;
  return {
    profileId: input.profileId,
    profileLabel: AGENCY_PROFILE_LABEL[input.profileId],
    packageRate,
    totalText: priced.total.value,
    currency,
    roomText: priced.room?.value || null,
    taxesText: priced.taxes,
    payNowText: payNow,
    payLaterText: payLater,
    propertyFees: priced.fees,
    salesTax: priced.salesTax,
    deposits: priced.deposits,
    depositPolicy,
    cancellation: input.cancellation,
    refundable: input.refundable,
    merchant: input.merchant,
    stay: input.content?.stay || EMPTY_EXPEDIA_STAY,
  };
}

export function packageRateOf(rateType: string | null | undefined) {
  return (rateType || "").split("+").includes("package");
}
