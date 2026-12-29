import "server-only";

import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { hotelStars } from "@/lib/crm/hotel-map";
import { frenchCancellation } from "@/lib/crm/hotel-fr";
import { frenchLeBenefitLine } from "@/lib/crm/ingest-parse";
import {
  coordsOf,
  littleEmperorsProposedPrice,
  parseLePredictive,
  pickLeSearchTarget,
} from "@/lib/crm/little-emperors-availability";
import {
  LittleEmperorsError,
  littleEmperorsConfigured,
  littleEmperorsJson,
} from "@/lib/crm/little-emperors";
import { safeHotelPhoto, supplierRoomOccupancy, type HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import { createServiceClient } from "@/lib/supabase/admin";
import { resolveCanonical, type CanonicalMemory, type CatalogHotel } from "./canonical";
import { hotelCountryCode } from "./country";
import { boardFromText, decimalToCents, sortRatesByNet } from "./rates";
import { citySearchKeys } from "./matching";
import { orderByPreferredIds } from "./search-bounds";
import type { NormalizedRate, PaymentMode, ProviderId, RateCommission } from "./types";

const SEARCH_TIMEOUT_MS = 40_000;
const SUGGEST_TIMEOUT_MS = 8_000;
const HOTEL_CAP = 8;
const RATE_TTL_MS = 15 * 60 * 1000;
const CANCEL_TEXT = /free cancellation|annulation gratuite|fully refundable/i;
const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

/**
 * Recherche multi-tarifs Little Emperors.
 * Coupée tant que HOTEL_PROVIDER_LE_ENABLED n’est pas 1, true ou on.
 * Le parcours client ne lit pas ce module : il garde un seul prix par hôtel.
 */
export function littleEmperorsRatesEnabled(env: Record<string, string | undefined> = process.env) {
  const flag = (env.HOTEL_PROVIDER_LE_ENABLED || "").trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "on";
}

export type LeRateTarget = { kind: "ville" | "hotel"; id: number };

export type LeRateSearchInput = {
  destination?: string;
  city?: string;
  hotelIds?: number[];
  target?: LeRateTarget | null;
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  currency?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  memory?: CanonicalMemory;
  signal?: AbortSignal;
  now?: Date;
  /** Plafonds d’une recherche de ville. Une liste d’hôtels nommés ne les applique pas. */
  bounds?: { hotelCap?: number; rateCap?: number; preferHotelIds?: number[] };
};

export type LeRateFailure = "disabled" | "unconfigured" | "timeout" | "unavailable" | "empty";

export type LeRateSearchResult =
  | { ok: true; rates: NormalizedRate[]; memory: CanonicalMemory }
  | { ok: false; reason: LeRateFailure; rates: [] };

export type HotelRateProvider = {
  readonly id: ProviderId;
  enabled(): boolean;
  search(input: LeRateSearchInput): Promise<LeRateSearchResult>;
};

function emptyMemory(): CanonicalMemory {
  return { canonicals: [], links: [], hotels: [] };
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function numberOf(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function integer(value: unknown) {
  const parsed = numberOf(value);
  return parsed != null && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function stringList(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => text(entry)).filter(Boolean);
}

function listFrom(payload: unknown, keys: string[]) {
  if (Array.isArray(payload)) return payload;
  const row = record(payload);
  if (!row) return [];
  for (const key of keys) {
    if (Array.isArray(row[key])) return row[key] as unknown[];
  }
  return [];
}

function currencyCode(value: unknown, fallback = "EUR") {
  const code = text(value).toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : fallback;
}

function benefitLines(values: string[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const line = frenchLeBenefitLine(raw).replace(/\s+/g, " ").trim();
    if (!line) continue;
    const key = foldHotelLabel(line);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

function imageList(value: unknown) {
  const images = Array.isArray(value) ? value : [];
  const out: string[] = [];
  for (const row of images) {
    const item = record(row);
    const url = safeHotelPhoto(item?.url) || safeHotelPhoto(text(row));
    if (url && !out.includes(url)) out.push(url);
    if (out.length >= 12) break;
  }
  return out;
}

function cityFrom(location: string, fallback: string) {
  const head = location.split(",")[0]?.trim() || "";
  return head || fallback;
}

function countryFromLocation(location: string) {
  const parts = location.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  return hotelCountryCode(parts[parts.length - 1]);
}

/** Date écrite dans le délai fournisseur, sans en inventer une. */
export function frenchDeadline(iso: string | null | undefined) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec((iso || "").trim());
  if (!match) return null;
  const month = MONTHS[Number(match[2]) - 1];
  const day = Number(match[3]);
  if (!month || day < 1 || day > 31) return null;
  const date = `${day} ${month} ${match[1]}`;
  return match[4] ? `${date} à ${match[4]}:${match[5]}` : date;
}

/**
 * Conditions Little Emperors en français, structurées.
 * Gratuite jusqu’au délai connu, ou non remboursable. Le texte anglais n’est pas recopié.
 */
export function leCancellationText(input: { policy: string; refundable: boolean; freeUntil: string | null }) {
  const translated = input.policy ? frenchCancellation(input.policy) : "";
  const nonRefundable = !input.refundable || translated === "Non remboursable";
  if (nonRefundable) return { refundable: false, freeUntil: null, text: "Non remboursable" };
  const when = frenchDeadline(input.freeUntil);
  if (when) return { refundable: true, freeUntil: input.freeUntil, text: `Annulation gratuite jusqu’au ${when}` };
  if (/^gratuite jusqu/i.test(translated)) {
    const phrase = `Annulation ${translated.charAt(0).toLocaleLowerCase("fr")}${translated.slice(1)}`;
    return { refundable: true, freeUntil: input.freeUntil, text: phrase };
  }
  return { refundable: true, freeUntil: input.freeUntil, text: "Annulation gratuite" };
}

function percentOf(value: unknown) {
  const raw = typeof value === "string" ? value.trim().replace(/%$/, "") : value;
  const parsed = numberOf(raw);
  if (parsed == null || parsed < 0 || parsed > 100) return null;
  return Math.round(parsed * 100) / 100;
}

function moneyOf(value: unknown) {
  const parsed = numberOf(value);
  if (parsed == null || parsed < 0) return null;
  return parsed;
}

/**
 * Commission seulement si Little Emperors l’écrit.
 * Un champ `net` ou `net_rate` n’est pas une commission, ni le prix comparé.
 */
function commissionOf(rate: Record<string, unknown>, hotel: Record<string, unknown> | null, bookAmount: number): RateCommission | null {
  const priority = record(rate.priority_rate) || record(hotel?.priority_rate);
  const percent =
    percentOf(rate.commission_percentage) ??
    percentOf(rate.commission_percent) ??
    percentOf(hotel?.commission_percentage) ??
    percentOf(priority?.commission_percentage) ??
    null;
  const amount =
    moneyOf(rate.commission_amount) ??
    moneyOf(rate.hotel_commission) ??
    moneyOf(rate.commission) ??
    moneyOf(record(rate.commission)?.amount) ??
    null;
  if (percent == null && amount == null) return null;
  const amountCents = amount != null ? decimalToCents(amount) : decimalToCents((bookAmount * (percent || 0)) / 100);
  const computedPercent =
    percent != null
      ? percent
      : amount != null && bookAmount > 0
        ? Math.round((amount / bookAmount) * 10000) / 100
        : null;
  return { amountCents, percent: computedPercent };
}

function pushTax(bucket: number[], value: unknown) {
  const cents = decimalToCents(numberOf(value));
  if (cents == null || cents < 0) return;
  bucket.push(cents);
}

function sumBucket(values: number[]) {
  if (!values.length) return null;
  return values.reduce((total, value) => total + value, 0);
}

/** Montants de taxe seulement lorsqu’ils sont écrits. Un booléen seul ne les invente pas. */
function taxesOf(rate: Record<string, unknown>) {
  const included: number[] = [];
  const excluded: number[] = [];
  const rows = Array.isArray(rate.taxes) ? rate.taxes : [];
  for (const row of rows) {
    const item = record(row);
    const amount = item ? (item.amount ?? item.value) : row;
    if (item?.included === false) pushTax(excluded, amount);
    else pushTax(included, amount);
  }
  const extra = Array.isArray(rate.excluded_taxes) ? rate.excluded_taxes : [];
  for (const row of extra) {
    const item = record(row);
    pushTax(excluded, item ? (item.amount ?? item.value) : row);
  }
  if (!rows.length) {
    const single = rate.tax_amount ?? rate.taxes_amount ?? rate.total_tax;
    if (rate.is_tax_included === false) pushTax(excluded, single);
    else if (single != null) pushTax(included, single);
  }
  const due = decimalToCents(numberOf(rate.due_at_property ?? rate.pay_at_property));
  return {
    included: sumBucket(included),
    excluded: sumBucket(excluded),
    due: due != null && due >= 0 ? due : sumBucket(excluded),
  };
}

function paymentMode(description: string, requiresCvc: boolean | null): PaymentMode {
  const folded = foldHotelLabel(description);
  if (/a l hotel|pay at hotel|property/.test(folded)) return "property_collect";
  if (requiresCvc) return "client_card_frame";
  return "supplier_collect";
}

function hotelsFrom(payload: unknown) {
  let rows = listFrom(payload, ["data", "hotels", "results"]);
  if (!rows.length) {
    const row = record(payload);
    if (row && (text(row.hotel_name) || integer(row.hotel_id))) rows = [row];
  }
  return rows;
}

function rateKeyOf(rate: Record<string, unknown>, title: string, amount: number) {
  const index = text(rate.rate_index);
  if (index) return index.slice(0, 80);
  return foldHotelLabel(`${title}-${amount}`).replace(/\s+/g, "-").slice(0, 80);
}

/**
 * Toutes les chambres et tous les tarifs d’une réponse de disponibilité.
 * Le prix comparé est celui que Little Emperors demande pour réserver.
 */
export function ratesFromLeAvailability(
  payload: unknown,
  options?: {
    city?: string;
    memory?: CanonicalMemory;
    now?: Date;
    hotelCap?: number;
    rateCap?: number;
    preferHotelIds?: number[];
  }
): { rates: NormalizedRate[]; memory: CanonicalMemory } {
  let memory = options?.memory ?? emptyMemory();
  const cityHint = options?.city || "";
  const expiresAt = new Date((options?.now ?? new Date()).getTime() + RATE_TTL_MS).toISOString();
  const parsed: { id: string; rates: NormalizedRate[] }[] = [];

  for (const row of hotelsFrom(payload)) {
    const hotel = record(row);
    if (!hotel || hotel.is_available === false) continue;
    const name = text(hotel.hotel_name);
    if (!name) continue;
    const info = record(hotel.hotel_info);
    const location = text(info?.location);
    const city = cityFrom(location, cityHint);
    const hotelId = integer(hotel.hotel_id);
    const coords = coordsOf(info?.coords);
    const stars = hotelStars(info?.star_rating ?? info?.stars ?? hotel.star_rating ?? hotel.stars);
    const address = text(info?.address) || text(info?.address_line) || null;
    const country = hotelCountryCode(text(info?.country_code) || text(info?.country)) || countryFromLocation(location);
    const gallery = imageList(info?.images);
    const hotelBenefits = stringList(info?.benefits);
    const hotelDescription = text(info?.description) || null;
    const sessionId = text(hotel.session_id) || null;
    const footnotes = benefitLines(stringList(info?.benefits_footnotes));
    let canonicalId: string | null = null;
    if (hotelId != null) {
      const facts: CatalogHotel = {
        supplier: "little_emperors",
        id: String(hotelId),
        name,
        city,
        countryCode: country,
        address,
        latitude: coords?.lat ?? null,
        longitude: coords?.lng ?? null,
        stars,
      };
      const resolved = resolveCanonical("little_emperors", String(hotelId), memory, facts);
      memory = resolved.memory;
      canonicalId = resolved.resolution.ok ? resolved.resolution.canonical.id : null;
    }

    const rooms = Array.isArray(hotel.room_types) ? hotel.room_types : [];
    const hotelRates: NormalizedRate[] = [];
    let emitted = false;
    for (const roomRow of rooms) {
      const room = record(roomRow);
      if (!room) continue;
      const roomName = text(room.name);
      const roomImages = imageList(room.images);
      const roomDescription = text(room.description) || null;
      const roomRates = Array.isArray(room.rates) ? room.rates : [];
      for (const rateRow of roomRates) {
        const rate = record(rateRow);
        if (!rate) continue;
        const built = rateFromRow({
          hotel,
          rate,
          name,
          city,
          hotelId,
          canonicalId,
          roomName,
          roomDescription: roomDescription || text(rate.description) || null,
          hotelDescription,
          images: roomImages.length ? roomImages : gallery,
          coords,
          stars,
          address,
          country,
          benefits: benefitLines([...hotelBenefits, ...stringList(rate.benefits), ...stringList(rate.additional_benefits)]),
          footnotes: benefitLines([...footnotes, ...stringList(rate.benefits_footnotes)]),
          sessionId,
          expiresAt,
        });
        if (!built) continue;
        hotelRates.push(built);
        emitted = true;
      }
    }
    if (emitted) {
      parsed.push({ id: hotelId == null ? "" : String(hotelId), rates: hotelRates });
      continue;
    }
    const lowest = record(hotel.lowest_rate);
    const lowestBuilt = lowest
      ? rateFromRow({
          hotel,
          rate: lowest,
          name,
          city,
          hotelId,
          canonicalId,
          roomName: "",
          roomDescription: text(lowest.description) || null,
          hotelDescription,
          images: gallery,
          coords,
          stars,
          address,
          country,
          benefits: benefitLines(hotelBenefits),
          footnotes,
          sessionId,
          expiresAt,
        })
      : null;
    if (lowestBuilt) parsed.push({ id: hotelId == null ? "" : String(hotelId), rates: [lowestBuilt] });
  }

  const ordered = orderByPreferredIds(
    parsed,
    (options?.preferHotelIds || []).map((id) => String(id))
  );
  const kept = options?.hotelCap != null && options.hotelCap >= 0 ? ordered.slice(0, options.hotelCap) : ordered;
  const rates = kept.flatMap((hotel) => {
    const unique = dedupeLeRates(sortRatesByNet(hotel.rates));
    return options?.rateCap != null && options.rateCap >= 0 ? unique.slice(0, options.rateCap) : unique;
  });
  return { rates: sortRatesByNet(rates), memory };
}

function dedupeLeRates(rates: NormalizedRate[]) {
  const seen = new Set<string>();
  const out: NormalizedRate[] = [];
  for (const rate of rates) {
    const key = [
      rate.providerHotelId,
      foldHotelLabel(rate.roomName),
      rate.netCents,
      rate.currency.toUpperCase(),
      rate.board.code,
      rate.cancellation.refundable ? "1" : "0",
      rate.cancellation.freeUntil || "",
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(rate);
  }
  return out;
}

function rateFromRow(input: {
  hotel: Record<string, unknown>;
  rate: Record<string, unknown>;
  name: string;
  city: string;
  hotelId: number | null;
  canonicalId: string | null;
  roomName: string;
  roomDescription?: string | null;
  hotelDescription?: string | null;
  images: string[];
  coords: { lat: number; lng: number } | null;
  stars: number | null;
  address: string | null;
  country: string | null;
  benefits: string[];
  footnotes: string[];
  sessionId: string | null;
  expiresAt: string;
}): NormalizedRate | null {
  const price = littleEmperorsProposedPrice(input.rate);
  if (!price) return null;
  const netCents = decimalToCents(price.amount);
  if (netCents == null || netCents <= 0) return null;
  const title = text(input.rate.title);
  const roomName = input.roomName || title || "Chambre";
  const board = boardFromText([title, roomName, ...input.benefits].filter(Boolean).join(" "));
  const policy = text(input.rate.cancellation_policy);
  const deadline = text(input.rate.cancellation_deadline) || null;
  const refundable = input.rate.can_cancel === true || CANCEL_TEXT.test(policy);
  const cancellation = leCancellationText({ policy, refundable, freeUntil: deadline });
  const requiresCvc = typeof input.rate.requires_cvc === "boolean" ? input.rate.requires_cvc : null;
  const paymentDescription = text(input.rate.payment_description);
  const mode = paymentMode(paymentDescription, requiresCvc);
  const taxes = taxesOf(input.rate);
  const commission = commissionOf(input.rate, input.hotel, price.amount);
  const currency = price.currency;
  return {
    provider: "little_emperors",
    canonicalId: input.canonicalId,
    providerHotelId: input.hotelId == null ? "" : String(input.hotelId),
    providerRateToken: {
      sessionId: input.sessionId,
      rateIndex: text(input.rate.rate_index) || null,
      rateKey: rateKeyOf(input.rate, title || roomName, price.amount),
      hotelId: input.hotelId,
    },
    roomName,
    board,
    cancellation: {
      refundable: cancellation.refundable,
      freeUntil: cancellation.freeUntil,
      penalties: [],
      text: cancellation.text,
    },
    netCents,
    currency,
    taxesIncludedCents: taxes.included,
    taxesExcludedCents: taxes.excluded,
    dueAtPropertyCents: taxes.due,
    commission,
    paymentMode: mode,
    rapidProfile: null,
    rateType: title || null,
    hotel: {
      name: input.name,
      city: input.city,
      stars: input.stars,
      coords: input.coords,
      address: input.address,
      country: input.country || undefined,
    },
    room: { label: roomName, images: input.images, description: input.roomDescription ?? null },
    hotelDescription: input.hotelDescription ?? null,
    price: {
      totalInclusiveCents: netCents,
      totalInclusive: String(price.amount),
      currency,
      baseRateCents: null,
      taxesAndServiceFeesCents: taxes.included,
      dueAtPropertyCents: taxes.due,
      strikethroughCents: null,
      payNowCents: netCents,
      payLaterCents: taxes.due || 0,
    },
    agency: commission
      ? { commissionPct: commission.percent, commissionCents: commission.amountCents }
      : { commissionPct: null, commissionCents: null },
    payment: {
      collect: mode === "property_collect" ? "property" : "supplier",
      merchantOfRecord: mode === "property_collect" ? "property" : "supplier",
      needsCard: requiresCvc === true,
    },
    perks: input.benefits,
    legalLines: input.footnotes,
    expiresAt: input.expiresAt,
  };
}

function failureOf(err: unknown): Exclude<LeRateFailure, "disabled" | "empty"> {
  if (err instanceof LittleEmperorsError && err.code === "not_configured") return "unconfigured";
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) return "timeout";
  return "unavailable";
}

function callSignal(parent: AbortSignal | undefined, timeoutMs: number) {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!parent) return timeout;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([parent, timeout]);
  return parent;
}

function hotelIdsOf(ids: number[] | undefined, cap = HOTEL_CAP) {
  return [...new Set((ids || []).filter((id) => Number.isInteger(id) && id > 0))].slice(0, Math.max(0, cap));
}

/** Le catalogue porte le nom du pays. On le pose sur les tarifs qui n’en ont pas. */
export function assignCatalogCountries(
  rates: NormalizedRate[],
  rows: { le_hotel_id: number; country: string | null }[]
) {
  const codes = new Map<number, string>();
  for (const row of rows) {
    const code = hotelCountryCode(row.country);
    if (code) codes.set(row.le_hotel_id, code);
  }
  for (const rate of rates) {
    if (rate.provider !== "little_emperors" || rate.hotel.country) continue;
    const code = codes.get(Number(rate.providerHotelId));
    if (!code) continue;
    rate.hotel = { ...rate.hotel, country: code };
  }
  return rates;
}

/** Identifiants Little Emperors du catalogue pour une ville. Lecture seule. */
export async function loadLeCityHotelIds(city: string, cap = 200): Promise<number[]> {
  const keys = citySearchKeys(city);
  if (!keys.length) return [];
  try {
    const db = createServiceClient();
    const labels = [...new Set(keys.flatMap((key) => [key, key.replace(/\b\w/g, (letter) => letter.toUpperCase())]))];
    const { data, error } = await db.from("crm_le_hotels").select("le_hotel_id, city").in("city", labels).limit(cap);
    if (error || !data) return [];
    const wanted = new Set(keys);
    const out: number[] = [];
    const seen = new Set<number>();
    for (const row of data) {
      const id = Number(row.le_hotel_id);
      const label = typeof row.city === "string" ? row.city : "";
      if (!Number.isInteger(id) || id < 1 || seen.has(id)) continue;
      const folded = citySearchKeys(label);
      if (label && !folded.some((key) => wanted.has(key))) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= cap) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function fillCatalogCountries(rates: NormalizedRate[]) {
  const ids = [
    ...new Set(
      rates
        .filter((rate) => rate.provider === "little_emperors" && !rate.hotel.country)
        .map((rate) => Number(rate.providerHotelId))
        .filter((id) => Number.isInteger(id) && id > 0)
    ),
  ].slice(0, 200);
  if (!ids.length) return;
  try {
    const db = createServiceClient();
    const { data, error } = await db.from("crm_le_hotels").select("le_hotel_id, country").in("le_hotel_id", ids);
    if (error || !data) return;
    assignCatalogCountries(
      rates,
      data.map((row) => ({
        le_hotel_id: Number(row.le_hotel_id),
        country: typeof row.country === "string" ? row.country : null,
      }))
    );
  } catch {
    /* Le catalogue illisible laisse le pays vide. */
  }
}

function availabilityBody(input: LeRateSearchInput, target: { hotelId?: number; locationId?: number }) {
  return {
    start_date: input.checkIn,
    end_date: input.checkOut,
    currency: currencyCode(input.currency),
    ...(target.hotelId ? { hotel_id: target.hotelId } : { location_id: target.locationId }),
    rooms: supplierRoomOccupancy(input.rooms),
  };
}

async function readAvailability(input: LeRateSearchInput, target: { hotelId?: number; locationId?: number }, signal: AbortSignal) {
  return littleEmperorsJson(
    "/v2/hotels/availability",
    {
      method: "POST",
      body: JSON.stringify(availabilityBody(input, target)),
      signal,
    },
    input.fetchImpl
  );
}

async function predictive(query: string, fetchImpl: typeof fetch | undefined, signal: AbortSignal) {
  const params = new URLSearchParams({ query, limit: "8" });
  params.append("types[]", "location");
  params.append("types[]", "hotel");
  const payload = await littleEmperorsJson(`/v2/search?${params.toString()}`, { method: "GET", signal }, fetchImpl);
  return parseLePredictive(payload);
}

type Slot = { ok: true; payload: unknown } | { ok: false; reason: Exclude<LeRateFailure, "disabled" | "empty"> };

async function readHotel(input: LeRateSearchInput, hotelId: number, timeoutMs: number): Promise<Slot> {
  try {
    const payload = await readAvailability(input, { hotelId }, callSignal(input.signal, timeoutMs));
    return { ok: true, payload };
  } catch (err) {
    const reason = failureOf(err);
    console.error("[hotels] tarifs little emperors", reason);
    return { ok: false, reason };
  }
}

function foldSlots(slots: Slot[], input: LeRateSearchInput): LeRateSearchResult {
  const failures = slots.filter((slot): slot is Extract<Slot, { ok: false }> => !slot.ok);
  const payloads = slots.filter((slot): slot is Extract<Slot, { ok: true }> => slot.ok);
  if (!payloads.length) {
    const reason = failures.some((slot) => slot.reason === "timeout")
      ? "timeout"
      : failures.some((slot) => slot.reason === "unconfigured")
        ? "unconfigured"
        : "unavailable";
    return { ok: false, reason, rates: [] };
  }
  let memory = input.memory ?? emptyMemory();
  const rates: NormalizedRate[] = [];
  for (const slot of payloads) {
    const mapped = ratesFromLeAvailability(slot.payload, {
      city: input.city || input.destination || "",
      memory,
      now: input.now,
      hotelCap: input.bounds?.hotelCap,
      rateCap: input.bounds?.rateCap,
      preferHotelIds: input.bounds?.preferHotelIds,
    });
    memory = mapped.memory;
    rates.push(...mapped.rates);
  }
  return { ok: true, rates: sortRatesByNet(rates), memory };
}

/**
 * Toutes les chambres et tous les tarifs pour une destination ou une liste d’hôtels.
 * Un délai ou une erreur devient un résultat d’échec, jamais une exception.
 */
export async function searchLittleEmperorsRates(input: LeRateSearchInput): Promise<LeRateSearchResult> {
  if (!littleEmperorsRatesEnabled()) return { ok: false, reason: "disabled", rates: [] };
  if (!littleEmperorsConfigured()) return { ok: false, reason: "unconfigured", rates: [] };
  if (!input.checkIn || !input.checkOut || !input.rooms?.length) return { ok: false, reason: "empty", rates: [] };
  const hotelIds = hotelIdsOf(input.hotelIds, input.bounds?.hotelCap ?? HOTEL_CAP);
  const budget = input.timeoutMs && input.timeoutMs > 0 ? Math.min(input.timeoutMs, SEARCH_TIMEOUT_MS) : SEARCH_TIMEOUT_MS;
  const timeoutMs = input.timeoutMs ? Math.max(1_000, budget - 500) : budget;
  if (hotelIds.length) {
    const slots: Slot[] = new Array(hotelIds.length);
    let cursor = 0;
    async function worker() {
      while (cursor < hotelIds.length) {
        const index = cursor;
        cursor += 1;
        slots[index] = await readHotel(input, hotelIds[index], timeoutMs);
      }
    }
    const workers = Math.min(6, hotelIds.length);
    await Promise.all(Array.from({ length: workers }, () => worker()));
    return finish(foldSlots(slots, input));
  }

  try {
    let target = input.target ?? null;
    if (!target) {
      const destination = (input.destination || "").trim();
      if (!destination) return { ok: false, reason: "empty", rates: [] };
      const hits = await predictive(destination, input.fetchImpl, callSignal(input.signal, Math.min(timeoutMs, SUGGEST_TIMEOUT_MS)));
      const picked = pickLeSearchTarget(hits, destination);
      target = picked ? { kind: picked.kind === "hotel" ? "hotel" : "ville", id: picked.id } : null;
    }
    if (!target || !Number.isInteger(target.id) || target.id <= 0) {
      return { ok: true, rates: [], memory: input.memory ?? emptyMemory() };
    }
    const payload = await readAvailability(
      input,
      target.kind === "hotel" ? { hotelId: target.id } : { locationId: target.id },
      callSignal(input.signal, timeoutMs)
    );
    return finish({
      ok: true,
      ...ratesFromLeAvailability(payload, {
        city: input.city || input.destination || "",
        memory: input.memory,
        now: input.now,
        hotelCap: input.bounds?.hotelCap,
        rateCap: input.bounds?.rateCap,
        preferHotelIds: input.bounds?.preferHotelIds,
      }),
    });
  } catch (err) {
    const reason = failureOf(err);
    console.error("[hotels] tarifs little emperors", reason);
    return { ok: false, reason, rates: [] };
  }
}

async function finish(result: LeRateSearchResult): Promise<LeRateSearchResult> {
  if (result.ok && result.rates.length) await fillCatalogCountries(result.rates);
  return result;
}

/** Inscrit dans le registre seulement lorsque l’indicateur et la clé sont présents. */
export function littleEmperorsRateProvider(): HotelRateProvider {
  return {
    id: "little_emperors",
    enabled: () => littleEmperorsRatesEnabled() && littleEmperorsConfigured(),
    search: searchLittleEmperorsRates,
  };
}
