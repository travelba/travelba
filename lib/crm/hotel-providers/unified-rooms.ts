import "server-only";

import { isValidIsoDate } from "@/lib/crm/dates";
import { loadEcbBoard, parisDay } from "@/lib/crm/eur-fx";
import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { leAgencySearchReservation } from "@/lib/crm/little-emperors-agency";
import { ratehawkBookingEnabled, loadRatehawkConfig } from "@/lib/crm/ratehawk/config";
import { INTERNAL_DUPLICATE_HID_CAP } from "./internal-duplicate";
import { searchLittleEmperorsRates, type LeRateSearchInput, type LeRateSearchResult } from "./little-emperors-provider";
import { attachRatehawkRoomContent, littleEmperorsHotelDescription, preferDeskDescription } from "./desk-content";
import { loadRatehawkCatalogContent, loadRatehawkCatalogFacts, type RatehawkCatalogContent } from "./ratehawk-catalog";
import { fetchRatehawkHotelInfos, RATEHAWK_HOTEL_INFO_ROOMS_CAP, type RatehawkHotelInfo } from "./ratehawk-hotel-info";
import type { RoomGroupStatic } from "@/lib/crm/ratehawk/display";
import { ratehawkReservationState, signRatehawkSearch } from "./ratehawk-reserve";
import { searchRatehawkRates, type RatehawkAdapterDeps, type RatehawkAdapterQuery } from "./ratehawk-search";
import { ratesSortedApart, type NetSortFx } from "./rates";
import { sortRatesByAgencyCompare } from "./ratehawk-agency-markup";
import { unifiedHotelSearchEnabled } from "./search-flag";
import { toUnifiedRate, type UnifiedRate } from "./unified-search";
import type { NormalizedRate } from "./types";

/** Délai d’une fiche hôtel. Les autres identifiants de la même fiche ne l’attendent pas. */
export const UNIFIED_ROOMS_TIMEOUT_MS = 25_000;

export type UnifiedHotelRoomsInput = {
  ratehawkHids: number[];
  littleEmperorsIds: string[];
  expediaPropertyIds: string[];
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  currency: string;
  residency?: string;
};

export type UnifiedHotelRoomsResult = {
  ok: true;
  rates: UnifiedRate[];
  failedHids: string[];
  /** Vrai si le détail Little Emperors a échoué : l’écran garde l’aperçu déjà affiché. */
  leFailed: boolean;
  error: string | null;
  devisesSeparees: boolean;
  /** Description d’hôtel déjà lue. Null si aucun fournisseur ne l’a donnée. */
  description: string | null;
};

export type UnifiedHotelRoomsFailure = { ok: false; message: string; status: number };

export type RatehawkRoomsSearch = (
  query: RatehawkAdapterQuery,
  deps?: RatehawkAdapterDeps
) => Promise<Awaited<ReturnType<typeof searchRatehawkRates>>>;

export type LittleEmperorsRoomsSearch = (input: LeRateSearchInput) => Promise<LeRateSearchResult>;

export type UnifiedHotelRoomsDeps = {
  enabled?: () => boolean;
  searchRatehawk?: RatehawkRoomsSearch;
  searchLittleEmperors?: LittleEmperorsRoomsSearch;
  timeoutMs?: number;
  bookingEnabled?: () => boolean;
  loadRatehawkContent?: (hids: number[]) => Promise<Map<number, RatehawkCatalogContent>>;
  loadRatehawkHotelInfo?: (hids: number[]) => Promise<Map<number, RatehawkHotelInfo>>;
};

function clip(value: string, max: number) {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function nightsBetween(checkIn: string, checkOut: string) {
  const start = Date.parse(`${checkIn}T12:00:00Z`);
  const end = Date.parse(`${checkOut}T12:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

function parseRooms(value: unknown): HotelRoomOccupancy[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return null;
  const rooms: HotelRoomOccupancy[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const row = item as { adults?: unknown; children?: unknown };
    const adults = typeof row.adults === "number" ? row.adults : Number(row.adults);
    if (!Number.isInteger(adults) || adults < 1 || adults > 8) return null;
    const rawChildren = Array.isArray(row.children) ? row.children : [];
    if (rawChildren.length > 6) return null;
    const children: { age: number }[] = [];
    for (const child of rawChildren) {
      const age =
        typeof child === "number"
          ? child
          : child && typeof child === "object"
            ? Number((child as { age?: unknown }).age)
            : Number.NaN;
      if (!Number.isInteger(age) || age < 0 || age > 17) return null;
      children.push({ age });
    }
    rooms.push({ adults, children });
  }
  return rooms;
}

function roomsFromParty(body: Record<string, unknown>): HotelRoomOccupancy[] | null {
  if (body.rooms != null) return parseRooms(body.rooms);
  const adults = typeof body.adults === "number" ? body.adults : Number(body.adults);
  if (!Number.isInteger(adults) || adults < 1 || adults > 8) return null;
  const ages = Array.isArray(body.childrenAges) ? body.childrenAges : Array.isArray(body.children) ? body.children : [];
  if (ages.length > 6) return null;
  const children: { age: number }[] = [];
  for (const age of ages) {
    const value = typeof age === "number" ? age : Number(age);
    if (!Number.isInteger(value) || value < 0 || value > 17) return null;
    children.push({ age: value });
  }
  return [{ adults, children }];
}

function numericIds(value: unknown): number[] {
  const raw = Array.isArray(value) ? value : [];
  const out: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    const id = typeof item === "number" ? item : typeof item === "string" && item.trim() ? Number(item.trim()) : Number.NaN;
    if (!Number.isInteger(id) || id < 1 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= INTERNAL_DUPLICATE_HID_CAP) break;
  }
  return out;
}

function textIds(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const id = typeof item === "number" && Number.isFinite(item) ? String(item) : typeof item === "string" ? item.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function providerBag(body: Record<string, unknown>) {
  const bag = body.providerIds && typeof body.providerIds === "object" ? (body.providerIds as Record<string, unknown>) : {};
  return bag;
}

/** Identifiants de la fiche, dates, occupation. Pas de prix de vente. */
export function parseUnifiedHotelRooms(input: unknown): { ok: true; query: UnifiedHotelRoomsInput } | { ok: false; message: string } {
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const bag = providerBag(body);
  const ratehawkHids = numericIds(body.ratehawkHids ?? body.hids ?? bag.ratehawk);
  const littleEmperorsIds = textIds(body.littleEmperorsIds ?? bag.little_emperors);
  const expediaPropertyIds = textIds(body.expediaPropertyIds ?? bag.expedia);
  if (!ratehawkHids.length && !littleEmperorsIds.length && !expediaPropertyIds.length) {
    return { ok: false, message: "Indiquez les identifiants de la fiche hôtel." };
  }
  const checkIn = typeof body.checkIn === "string" ? body.checkIn.trim() : "";
  const checkOut = typeof body.checkOut === "string" ? body.checkOut.trim() : "";
  if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut)) {
    return { ok: false, message: "Indiquez les dates du séjour." };
  }
  const nights = nightsBetween(checkIn, checkOut);
  if (nights < 1) return { ok: false, message: "Le départ suit l’arrivée." };
  if (nights > 30) return { ok: false, message: "La recherche couvre trente nuits au plus." };
  const rooms = roomsFromParty(body);
  if (!rooms) return { ok: false, message: "Indiquez les chambres, les adultes et l’âge de chaque enfant." };
  const currency = typeof body.currency === "string" && /^[A-Za-z]{3}$/.test(body.currency.trim()) ? body.currency.trim().toUpperCase() : "EUR";
  const residency = typeof body.residency === "string" ? clip(body.residency, 2).toLowerCase() : undefined;
  return {
    ok: true,
    query: { ratehawkHids, littleEmperorsIds, expediaPropertyIds, checkIn, checkOut, rooms, currency, residency },
  };
}

function cancellationKey(rate: Pick<NormalizedRate, "cancellation">) {
  return [rate.cancellation.refundable ? "1" : "0", rate.cancellation.freeUntil || "", foldHotelLabel(rate.cancellation.text || "")].join("|");
}

/** Même chambre, pension, annulation, prix et fournisseur : un seul tarif. */
export function dedupeHotelRoomRates<T extends Pick<NormalizedRate, "provider" | "roomName" | "board" | "cancellation" | "netCents" | "currency">>(
  rates: T[]
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const rate of rates) {
    const key = [
      rate.provider,
      foldHotelLabel(rate.roomName),
      rate.board.code,
      cancellationKey(rate),
      rate.netCents,
      (rate.currency || "").toUpperCase(),
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(rate);
  }
  return out;
}

/**
 * Expedia Rapid se branchera ici. Aucun appel, aucun drapeau touché.
 * Les identifiants Expedia de la fiche sont acceptés et ignorés jusque-là.
 */
export async function loadExpediaHotelRooms(_input: {
  propertyIds: string[];
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  currency: string;
}): Promise<NormalizedRate[]> {
  return [];
}

async function fxBoardFor(rates: NormalizedRate[]): Promise<NetSortFx | null> {
  const foreign = rates.some((rate) => (rate.currency || "EUR").trim().toUpperCase() !== "EUR");
  if (!foreign) return null;
  const day = parisDay();
  try {
    return { board: await loadEcbBoard(day), day };
  } catch {
    return { board: null, day };
  }
}

function reservationOf(
  rate: NormalizedRate,
  stay: { checkIn: string; checkOut: string; rooms: HotelRoomOccupancy[] },
  bookingOn: boolean
) {
  if (rate.provider === "little_emperors") return leAgencySearchReservation(rate, stay);
  if (!bookingOn) return { jeton: null, reservable: false, motif: null };
  const state = ratehawkReservationState(rate, true);
  if (!state.reservable) return { jeton: null, reservable: false, motif: state.motif };
  try {
    const jeton = signRatehawkSearch(rate, loadRatehawkConfig(), stay);
    return { jeton, reservable: Boolean(jeton), motif: jeton ? null : "Ce tarif ne peut pas être pré-réservé." };
  } catch {
    return { jeton: null, reservable: false, motif: null };
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function littleEmperorsNumericIds(ids: string[]) {
  return [...new Set(ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
}

async function loadLittleEmperorsHotelRooms(
  input: UnifiedHotelRoomsInput,
  deps: UnifiedHotelRoomsDeps,
  timeoutMs: number
): Promise<{ rates: NormalizedRate[]; failed: boolean; error: string | null }> {
  const hotelIds = littleEmperorsNumericIds(input.littleEmperorsIds);
  if (!hotelIds.length) return { rates: [], failed: false, error: null };
  const search = deps.searchLittleEmperors ?? searchLittleEmperorsRates;
  try {
    const result = await withTimeout(
      search({
        hotelIds,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        rooms: input.rooms,
        currency: input.currency,
        timeoutMs,
        bounds: { hotelCap: hotelIds.length },
      }),
      timeoutMs,
      { ok: false as const, reason: "timeout" as const, rates: [] as [] }
    );
    if (!result.ok) {
      if (result.reason === "disabled" || result.reason === "unconfigured") {
        return { rates: [], failed: true, error: null };
      }
      const error =
        result.reason === "timeout" ? "Little Emperors n’a pas répondu à temps." : "La fiche Little Emperors a échoué.";
      return { rates: [], failed: true, error };
    }
    return { rates: result.rates, failed: false, error: null };
  } catch {
    return { rates: [], failed: true, error: "La fiche Little Emperors a échoué." };
  }
}

/**
 * Tous les tarifs d’une fiche : hotelpage RateHawk et détail Little Emperors, sans plafond ville.
 * Expedia Rapid reste un branchement vide. Le net RateHawk n’est pas réécrit.
 */
export async function loadUnifiedHotelRooms(
  input: UnifiedHotelRoomsInput,
  deps: UnifiedHotelRoomsDeps = {}
): Promise<UnifiedHotelRoomsResult | UnifiedHotelRoomsFailure> {
  const enabled = deps.enabled ? deps.enabled() : unifiedHotelSearchEnabled();
  if (!enabled) return { ok: false, message: "Introuvable", status: 404 };
  const timeoutMs = deps.timeoutMs ?? UNIFIED_ROOMS_TIMEOUT_MS;
  const search = deps.searchRatehawk ?? searchRatehawkRates;
  const [pages, le] = await Promise.all([
    Promise.all(
      input.ratehawkHids.map(async (hid) => {
        try {
          const result = await withTimeout(
            search(
              {
                checkIn: input.checkIn,
                checkOut: input.checkOut,
                rooms: input.rooms,
                residency: input.residency,
                currency: input.currency,
                hids: [hid],
              },
              { loadCatalogFacts: loadRatehawkCatalogFacts }
            ),
            timeoutMs,
            { ok: false as const, error: "RateHawk n’a pas répondu à temps." }
          );
          if (!result.ok) return { hid, rates: [] as NormalizedRate[], error: result.error };
          if (!result.enabled) return { hid, rates: [] as NormalizedRate[], error: null, disabled: true };
          return { hid, rates: result.rates, error: null };
        } catch {
          return { hid, rates: [] as NormalizedRate[], error: "La fiche RateHawk a échoué." };
        }
      })
    ),
    loadLittleEmperorsHotelRooms(input, deps, timeoutMs),
  ]);
  const disabled = pages.length > 0 && pages.every((page) => "disabled" in page && page.disabled);
  const failedHids = pages.filter((page) => page.error).map((page) => String(page.hid));
  const expediaRates = await loadExpediaHotelRooms({
    propertyIds: input.expediaPropertyIds,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    rooms: input.rooms,
    currency: input.currency,
  });
  const ratehawkRates = disabled ? [] : pages.flatMap((page) => page.rates);
  const collected = [...ratehawkRates, ...le.rates, ...expediaRates];
  const deduped = sortRatesByAgencyCompare(dedupeHotelRoomRates(collected));
  const fx = await fxBoardFor(deduped);
  const sorted = sortRatesByAgencyCompare(deduped, fx);
  const bookingOn = deps.bookingEnabled ? deps.bookingEnabled() : ratehawkBookingEnabled();
  const stay = { checkIn: input.checkIn, checkOut: input.checkOut, rooms: input.rooms };
  const content = await loadDeskRoomContent(input.ratehawkHids, deps);
  const enriched = sorted.map((rate) => {
    if (rate.provider !== "ratehawk") return rate;
    const hid = Number(rate.providerHotelId);
    const groups = content.groups.get(hid) || [];
    return attachRatehawkRoomContent(rate, groups);
  });
  const rates = enriched.map((rate) => toUnifiedRate(rate, fx, reservationOf(rate, stay, bookingOn)));
  const leDescription =
    littleEmperorsHotelDescription({
      description: le.rates.map((rate) => rate.hotelDescription).find((text) => Boolean(text && text.trim())) || "",
      benefits: le.rates.flatMap((rate) => rate.perks || []),
    }) || null;
  const description = preferDeskDescription(leDescription, content.description);
  const rhFailedAll = pages.length > 0 && failedHids.length === pages.length && !ratehawkRates.length;
  const errorParts = [
    failedHids.length
      ? collected.length
        ? "Certains tarifs RateHawk n’ont pas pu être lus."
        : pages.find((page) => page.error)?.error || "La fiche RateHawk a échoué."
      : null,
    le.failed && le.error ? le.error : null,
  ].filter(Boolean);
  const error = errorParts.length ? errorParts.join(" ") : null;
  if (!rates.length && rhFailedAll && (le.failed || !input.littleEmperorsIds.length)) {
    return { ok: false, message: error || "La fiche RateHawk a échoué.", status: 502 };
  }
  if (!rates.length && !input.ratehawkHids.length && le.failed && input.littleEmperorsIds.length) {
    return { ok: true, rates: [], failedHids: [], leFailed: true, error, devisesSeparees: false, description: null };
  }
  return {
    ok: true,
    rates,
    failedHids: disabled ? [] : failedHids,
    leFailed: le.failed,
    error,
    devisesSeparees: ratesSortedApart(sorted, fx),
    description,
  };
}

async function loadDeskRoomContent(
  hids: number[],
  deps: UnifiedHotelRoomsDeps
): Promise<{ groups: Map<number, RoomGroupStatic[]>; description: string | null }> {
  const groups = new Map<number, RoomGroupStatic[]>();
  let description: string | null = null;
  if (!hids.length) return { groups, description };
  const loadContent =
    deps.loadRatehawkContent ?? (deps.searchRatehawk ? async () => new Map<number, RatehawkCatalogContent>() : loadRatehawkCatalogContent);
  let catalog = new Map<number, RatehawkCatalogContent>();
  try {
    catalog = await loadContent(hids);
  } catch {
    catalog = new Map();
  }
  const missing: number[] = [];
  for (const hid of hids) {
    const row = catalog.get(hid);
    if (row) {
      groups.set(hid, row.roomGroups);
      if (!description && row.description) description = row.description;
    }
    if (!row || !row.images.length || !row.roomGroups.length || !row.description) missing.push(hid);
  }
  const loadInfo =
    deps.loadRatehawkHotelInfo ??
    (deps.searchRatehawk
      ? null
      : async (ids: number[]) => fetchRatehawkHotelInfos(ids, { cap: RATEHAWK_HOTEL_INFO_ROOMS_CAP }));
  if (!loadInfo || !missing.length) return { groups, description };
  let infos = new Map<number, RatehawkHotelInfo>();
  try {
    infos = await loadInfo(missing.slice(0, RATEHAWK_HOTEL_INFO_ROOMS_CAP));
  } catch {
    infos = new Map();
  }
  for (const hid of missing) {
    const info = infos.get(hid);
    if (!info) continue;
    if (!(groups.get(hid) || []).length && info.roomGroups.length) groups.set(hid, info.roomGroups);
    if (!description && info.description) description = info.description;
  }
  return { groups, description };
}
