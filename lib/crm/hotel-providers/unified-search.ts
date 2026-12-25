import "server-only";

import { isValidIsoDate } from "@/lib/crm/dates";
import { agencyProfileIds } from "@/lib/crm/expedia/agency";
import { attachAgencyBedHolds } from "@/lib/crm/expedia/agency-hold";
import { expediaSearchEnabled, loadExpediaConfig } from "@/lib/crm/expedia/config";
import type { AgencyExpediaProfileId, ExpediaDeskView } from "@/lib/crm/expedia/desk";
import { searchPlace } from "@/lib/crm/expedia/places";
import { rateFitsDestination, ratehawkQueryForDestination, ratesInDestination, resolveAgencyCountry, resolveAgencyDestination } from "./destination-place";
import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import { littleEmperorsConfigured } from "@/lib/crm/little-emperors";
import { deskHotelIsLuxury } from "./desk-filters";
import { deskLodgingAllowed } from "./desk-lodging";
import { frenchRoomAmenities, littleEmperorsHotelDescription, preferDeskDescription } from "./desk-content";
import { ratehawkSearchEnabled, ratehawkBookingEnabled, loadRatehawkConfig } from "@/lib/crm/ratehawk/config";
import { completeQuery } from "@/lib/crm/ratehawk/search";
import { resolveCanonical, type CanonicalMemory, type CanonicalRecord, type CatalogHotel, type SupplierLinkRecord } from "./canonical";
import { applyHotelName, hotelNameMatchesAny, matchCanonicalByName } from "./hotel-name-search";
import { scopeCanonicalMemory } from "./destination-scope";
import { searchExpediaCatalog } from "./expedia-search";
import { littleEmperorsRatesEnabled, loadLeCityHotelIds, searchLittleEmperorsRates } from "./little-emperors-provider";
import { catalogHotelDuplicate } from "./internal-duplicate";
import {
  chooseMatch,
  cityMatchKey,
  distinctiveHotelKey,
  matchHotels,
  namesStrictlyEqual,
  sameCity,
  type MatchPlace,
} from "./matching";
import { hotelCountryCode } from "./country";
import {
  littleEmperorsImagesFromRates,
  pickDeskHotelPhotos,
  ratehawkImagesFromRates,
} from "./desk-photos";
import {
  expandRatehawkHidsWithInternalDuplicates,
  loadRatehawkCatalogFacts,
  loadRatehawkCatalogImages,
  lookupRatehawkHotelsByName,
} from "./ratehawk-catalog";
import { fetchRatehawkHotelInfos } from "./ratehawk-hotel-info";
import { leAgencySearchReservation } from "@/lib/crm/little-emperors-agency";
import { ratehawkReservationState, signRatehawkSearch } from "./ratehawk-reserve";
import { searchRatehawkRates, type RatehawkAdapterQuery, type RatehawkListedFact } from "./ratehawk-search";
import { unifiedHotelSearchEnabled } from "./search-flag";
import {
  DESTINATION_EXTRA_HOTEL_CAP,
  DESTINATION_EXTRA_RADIUS_M,
  DESTINATION_HID_CHUNK,
  DESTINATION_LINKED_CAP,
  DESTINATION_PAIRED_CAP,
  DESTINATION_RATE_CAP,
  LE_CITY_HOTEL_CAP,
  LE_CITY_RATE_CAP,
  LE_CITY_SHORT_RESULT,
  PRECISE_HOTEL_CAP,
  RATEHAWK_DESTINATION_TIMEOUT_SECONDS,
  RATEHAWK_EXTRA_TIMEOUT_SECONDS,
  canonicalStarsFromFacts,
  chunkNumbers,
  dedupeRateRows,
  linkedNumericIds,
  littleEmperorsCityPreferIds,
  mergeBoundedRates,
} from "./search-bounds";
import { loadEcbBoard, parisDay } from "@/lib/crm/eur-fx";
import { eurSortCents, ratesSortedApart, type NetSortFx } from "./rates";
import { agencyComparedCents, agencyComparedEurCents, sortRatesByAgencyCompare } from "./ratehawk-agency-markup";
import {
  COMMISSION_NON_COMMUNIQUEE,
  type BoardPlan,
  type NormalizedCancellation,
  type NormalizedRate,
  type PaymentMode,
  type ProviderId,
  type RateCommission,
} from "./types";

/** Coupé tant que UNIFIED_HOTEL_SEARCH_ENABLED n’est pas 1, true ou on. */
export { unifiedHotelSearchEnabled };

/** Délai d’un fournisseur. Les autres ne l’attendent pas. */
export const UNIFIED_PROVIDER_TIMEOUT_MS = 45_000;

const PROVIDER_ORDER: ProviderId[] = ["little_emperors", "ratehawk", "expedia"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type UnifiedHotelSearchInput = {
  destination?: string;
  hotelName?: string;
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  currency?: string;
  city?: string;
  countryCode?: string;
  coords?: { lat: number; lng: number } | null;
  residency?: string;
  corporate?: boolean;
  /** Région RateHawk déjà connue. Sinon le nom est résolu dans le délai du fournisseur. */
  regionId?: number | null;
  hids?: number[];
  expediaPropertyIds?: string[];
  /** Absent : les trois profils B2B. Une liste vide refuse les profils carte client. */
  expediaProfiles?: AgencyExpediaProfileId[];
  leHotelIds?: number[];
  /** Le nom d’hôtel a trouvé des fiches : ne pas élargir à toute la ville. */
  restrictToIds?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Fiches déjà lues. Sert à interroger d’abord les hôtels reliés. */
  memory?: CanonicalMemory;
};

export type ProviderSearchStatus = {
  provider: ProviderId;
  status: "ok" | "desactive" | "erreur" | "delai";
  message: string | null;
  rateCount: number;
  /** Durée de cet appel, en millisecondes. Les fournisseurs partent ensemble. */
  durationMs: number;
};

export type UnifiedRate = {
  source: ProviderId;
  providerHotelId: string;
  roomName: string;
  board: BoardPlan;
  cancellation: Pick<NormalizedCancellation, "refundable" | "freeUntil" | "text" | "penalties">;
  /** Prix fournisseur, en centimes, dans `currency`. */
  netCents: number;
  currency: string;
  /** Équivalent en euros pour le tri. Null si le cours manque ou si le tarif est déjà en euros. */
  eurCents: number | null;
  /** Null : le fournisseur ne la communique pas. Expedia Rapid : toujours null. */
  commission: RateCommission | null;
  /** « non communiquée » quand `commission` est null. */
  commissionLabel: string | null;
  paymentMode: PaymentMode;
  rapidProfile: NormalizedRate["rapidProfile"];
  /** Photos de la chambre, https seulement. */
  roomImages?: string[];
  roomDescription?: string | null;
  roomAmenities?: string[];
  perks?: string[];
  rgExt?: Record<string, number> | null;
  /** Taxes déjà dans le net. Null si le fournisseur ne les détaille pas. */
  taxesIncludedCents?: number | null;
  /** Taxes à régler sur place. Null si le fournisseur ne les détaille pas. */
  taxesExcludedCents?: number | null;
  /** Montant dû à l’hôtel. Null si le fournisseur ne le détaille pas. */
  dueAtPropertyCents?: number | null;
  /** Détail Expedia pour l’agence. Null hors Expedia. */
  expedia?: ExpediaDeskView | null;
  /** Jeton de recherche RateHawk, quand la réservation est ouverte et le tarif est en euros. */
  jeton?: string | null;
  reservable?: boolean;
  reservationMotif?: string | null;
  /** Statut du lien fournisseur. Seul `confirmed` regroupe. */
  linkStatus?: "confirmed" | "proposed" | null;
  aVerifier?: boolean;
};

export type UnifiedHotel = {
  canonical: CanonicalRecord;
  /** Nom affiché et noms des fiches fusionnées, pour le filtre par nom. */
  names?: string[];
  /** Fournisseurs qui ont au moins un tarif sur cette fiche. */
  providers: ProviderId[];
  /** Identifiants fournisseurs de la fiche, y compris les doublons internes fusionnés. */
  providerIds: Record<ProviderId, string[]>;
  /**
   * Vrai quand RateHawk a déjà rendu tous les tarifs (hotelpage).
   * Une recherche ville ne garde qu’un aperçu : la fiche recharge alors les chambres.
   */
  ratehawkRoomsComplete: boolean;
  /**
   * Vrai quand Little Emperors a déjà rendu tous les tarifs de la fiche.
   * Une recherche ville plafonne les tarifs : la fiche recharge alors le détail.
   */
  littleEmperorsRoomsComplete: boolean;
  /** Première photo https. RateHawk `640x400`, sinon Little Emperors. */
  imageUrl?: string | null;
  images?: string[];
  /** Description déjà lue, propre et lisible. */
  description?: string | null;
  rates: UnifiedRate[];
  /**
   * confirme : fiche canonique, tarifs regroupés.
   * aucun : pas de candidat, lien proposed, ou lien rejeté.
   */
  lien: "confirme" | "propose" | "aucun";
  aVerifier: boolean;
};

export type UnifiedSearchResult = {
  enabled: boolean;
  hotels: UnifiedHotel[];
  providers: ProviderSearchStatus[];
  proposedLinks: SupplierLinkRecord[];
  confirmedLinks: SupplierLinkRecord[];
  consignation: string | null;
  /** Vrai quand une devise n’a pas de cours : ces tarifs ne sont pas mélangés aux euros. */
  devisesSeparees: boolean;
};

export type ProviderSearchHit = {
  rates: NormalizedRate[];
  disabled?: boolean;
  error?: string | null;
  timedOut?: boolean;
  durationMs?: number;
};

export type UnifiedProviderRunner = {
  id: ProviderId;
  enabled: () => boolean;
  search: (input: UnifiedHotelSearchInput) => Promise<ProviderSearchHit>;
};

export type UnifiedSearchDeps = {
  enabled?: () => boolean;
  providers?: UnifiedProviderRunner[];
  memory?: CanonicalMemory;
  timeoutMs?: number;
  persist?: (links: SupplierLinkRecord[]) => Promise<void>;
  /** Catalogue RateHawk par nom, quand aucune fiche canonique n’est rapprochée. */
  lookupRatehawkByName?: (
    hotelName: string,
    scope: { city?: string; coords?: { lat: number; lng: number } | null }
  ) => Promise<number[]>;
  /** Doublons internes RateHawk des hid déjà retenus par nom. Lecture seule. */
  expandRatehawkDuplicates?: (hids: number[]) => Promise<number[]>;
  /** Photos catalogue RateHawk des fiches déjà regroupées. Lecture seule. */
  loadRatehawkImages?: (hids: number[]) => Promise<Map<number, string[]>>;
  /** Étoiles catalogue, pour écarter un RateHawk sans classement avant hotel/info. */
  loadRatehawkStars?: (hids: number[]) => Promise<Map<number, number | null>>;
  /** Repli `hotel/info`. Absent avec des fournisseurs de test : aucun appel live. */
  loadRatehawkHotelInfo?: (hids: number[]) => Promise<Map<number, { stars: number | null; images: string[]; description: string }>>;
};

/** Hid RateHawk reliés aux fiches de la destination, quelle que soit la graphie. */
export function destinationLinkedHids(
  memory: CanonicalMemory,
  scope: { city?: string; destination?: string; coords?: { lat: number; lng: number } | null }
) {
  const scoped = scopeCanonicalMemory(memory, {
    city: scope.city || scope.destination || "",
    coords: scope.coords,
  });
  return linkedNumericIds(scoped.links, "ratehawk", DESTINATION_LINKED_CAP, scoped.canonicals);
}

/** Un lien ne s’écrit que vers une fiche déjà en base (identifiant uuid). */
export function supplierLinkCanBeStored(link: SupplierLinkRecord) {
  return UUID.test(link.canonicalId);
}

export function emptyCanonicalMemory(): CanonicalMemory {
  return { canonicals: [], links: [], hotels: [] };
}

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

function parseCoords(value: unknown): { lat: number; lng: number } | null | undefined {
  if (value == null) return null;
  if (typeof value !== "object") return undefined;
  const row = value as { lat?: unknown; lng?: unknown };
  const lat = typeof row.lat === "number" ? row.lat : Number(row.lat);
  const lng = typeof row.lng === "number" ? row.lng : Number(row.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return { lat, lng };
}

/** Destination ou nom d’hôtel, dates, occupation. Pas de prix de vente. */
export function parseUnifiedHotelSearch(input: unknown): { ok: true; query: UnifiedHotelSearchInput } | { ok: false; message: string } {
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const destination = typeof body.destination === "string" ? clip(body.destination, 80) : "";
  const hotelName = typeof body.hotel === "string" ? clip(body.hotel, 80) : typeof body.hotelName === "string" ? clip(body.hotelName, 80) : "";
  if (destination.length < 2 && hotelName.length < 2) {
    return { ok: false, message: "Indiquez une destination ou un hôtel." };
  }
  const checkIn = typeof body.checkIn === "string" ? body.checkIn.trim() : "";
  const checkOut = typeof body.checkOut === "string" ? body.checkOut.trim() : "";
  if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut)) {
    return { ok: false, message: "Indiquez les dates du séjour." };
  }
  const nights = nightsBetween(checkIn, checkOut);
  if (nights < 1) return { ok: false, message: "Le départ suit l’arrivée." };
  if (nights > 30) return { ok: false, message: "La recherche couvre trente nuits au plus." };
  const rooms = parseRooms(body.rooms);
  if (!rooms) return { ok: false, message: "Indiquez les chambres, les adultes et l’âge de chaque enfant." };
  const coords = parseCoords(body.coords);
  if (coords === undefined) return { ok: false, message: "Les coordonnées sont illisibles." };
  const currency = typeof body.currency === "string" && /^[A-Za-z]{3}$/.test(body.currency.trim()) ? body.currency.trim().toUpperCase() : "EUR";
  const city = typeof body.city === "string" ? clip(body.city, 80) : "";
  const rawCountry = typeof body.countryCode === "string" ? body.countryCode.trim().toUpperCase() : "";
  const countryCode = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : resolveAgencyCountry(destination)?.countryCode || "";
  const expediaProfiles = Array.isArray(body.expediaProfiles)
    ? agencyProfileIds(body.expediaProfiles.filter((item): item is string => typeof item === "string"))
    : undefined;
  return {
    ok: true,
    query: {
      destination,
      hotelName,
      checkIn,
      checkOut,
      rooms,
      currency,
      city,
      countryCode: countryCode || undefined,
      coords,
      expediaProfiles,
    },
  };
}

/**
 * Coordonnées saisies, sinon une ville du catalogue photo.
 * Expedia en a besoin. Little Emperors et RateHawk cherchent aussi par le texte.
 */
export function fillSearchCoords(query: UnifiedHotelSearchInput): {
  query: UnifiedHotelSearchInput;
  source: "saisies" | "catalogue" | "absentes";
} {
  if (query.coords) return { query, source: "saisies" };
  const country = !((query.hotelName || "").trim())
    ? resolveAgencyCountry(query.destination || query.city || "")
    : null;
  if (country) {
    return {
      query: {
        ...query,
        coords: country.coords,
        city: "",
        countryCode: country.countryCode,
        destination: query.destination || country.name,
      },
      source: "catalogue",
    };
  }
  const agency = resolveAgencyDestination(query.destination || query.city || "", query.city || "");
  if (agency) {
    return {
      query: { ...query, coords: agency.coords, city: query.city || agency.city },
      source: "catalogue",
    };
  }
  const typed = searchPlace(query.destination || query.city || "", query.city || "");
  const place = typed.coords ? typed : searchPlace(query.hotelName || "", "");
  if (!place.coords) return { query, source: "absentes" };
  return {
    query: { ...query, coords: place.coords, city: query.city || place.city },
    source: "catalogue",
  };
}

function countryOf(value: string | null | undefined) {
  return hotelCountryCode(value);
}

function starsOf(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value < 1 || value > 5) return null;
  return Math.round(value * 10) / 10;
}

function factsOf(rate: NormalizedRate): CatalogHotel {
  return {
    supplier: rate.provider,
    id: rate.providerHotelId,
    name: rate.hotel.name,
    city: rate.hotel.city || "",
    countryCode: countryOf(rate.hotel.country),
    address: rate.hotel.address ?? null,
    latitude: rate.hotel.coords?.lat ?? null,
    longitude: rate.hotel.coords?.lng ?? null,
    stars: rate.hotel.stars ?? null,
  };
}

function placeOfHotel(hotel: CatalogHotel): MatchPlace {
  return {
    name: hotel.name,
    city: hotel.city,
    address: hotel.address,
    lat: hotel.latitude,
    lng: hotel.longitude,
  };
}

function placeOfCanonical(row: CanonicalRecord): MatchPlace {
  return {
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.latitude,
    lng: row.longitude,
  };
}

function soloCanonical(hotel: CatalogHotel): CanonicalRecord {
  return {
    id: `seul:${hotel.supplier}:${hotel.id}`,
    name: (hotel.name || "Hôtel").slice(0, 160),
    nameKey: hotel.name.slice(0, 180),
    city: (hotel.city || "").slice(0, 80),
    cityKey: cityMatchKey(hotel.city).slice(0, 80),
    countryCode: countryOf(hotel.countryCode),
    address: hotel.address ? hotel.address.slice(0, 240) : null,
    latitude: hotel.latitude,
    longitude: hotel.longitude,
    stars: starsOf(hotel.stars),
  };
}

function linkFor(
  canonicalId: string,
  hotel: CatalogHotel,
  score: number,
  method: "geo_name" | "name_city",
  status: "confirmed" | "proposed"
): SupplierLinkRecord {
  return {
    canonicalId,
    provider: hotel.supplier,
    providerHotelId: hotel.id,
    providerName: hotel.name.slice(0, 160),
    confidence: score,
    method,
    status,
  };
}

function providerIdsOf(group: Group, links: CanonicalMemory["links"]): Record<ProviderId, string[]> {
  const bag: Record<ProviderId, string[]> = { little_emperors: [], ratehawk: [], expedia: [] };
  const seen = new Set<string>();
  const add = (provider: ProviderId, id: string) => {
    const value = id.trim();
    const key = `${provider}|${value}`;
    if (!value || seen.has(key)) return;
    seen.add(key);
    bag[provider].push(value);
  };
  for (const hotel of group.hotels) add(hotel.supplier, hotel.id);
  if (UUID.test(group.canonical.id)) {
    for (const link of links) {
      if (link.canonicalId !== group.canonical.id || link.status === "rejected") continue;
      add(link.provider, link.providerHotelId);
    }
  }
  return bag;
}

/** Hotelpage : un à trois hid, sans plafond de ville. Au-delà, l’aperçu serp. */
export function ratehawkSearchUsedHotelPage(query: Pick<UnifiedHotelSearchInput, "hids" | "restrictToIds">) {
  const hids = [...new Set((query.hids || []).filter((id) => Number.isInteger(id) && id > 0))];
  return Boolean(query.restrictToIds && hids.length >= 1 && hids.length <= PRECISE_HOTEL_CAP);
}

/** Détail Little Emperors d’hôtels nommés : pas de plafond ville. */
export function littleEmperorsSearchUsedHotelDetail(
  query: Pick<UnifiedHotelSearchInput, "leHotelIds" | "restrictToIds">
) {
  const ids = [...new Set((query.leHotelIds || []).filter((id) => Number.isInteger(id) && id > 0))];
  return Boolean(query.restrictToIds && ids.length >= 1);
}

function hotelSortKey(hotel: UnifiedHotel) {
  const rate = hotel.rates[0];
  if (!rate) return { group: 2, currency: "EUR", cents: 0 };
  const eur = agencyComparedEurCents(rate);
  if (eur != null) return { group: 0, currency: rate.currency, cents: eur };
  return { group: 1, currency: rate.currency, cents: agencyComparedCents(rate) };
}

function compareHotels(a: UnifiedHotel, b: UnifiedHotel) {
  const left = hotelSortKey(a);
  const right = hotelSortKey(b);
  return (
    left.group - right.group ||
    (left.group === 1 ? left.currency.localeCompare(right.currency) : 0) ||
    left.cents - right.cents ||
    a.canonical.name.localeCompare(b.canonical.name, "fr")
  );
}

function commissionLabelOf(rate: NormalizedRate) {
  if (rate.commission == null || (rate.commission.amountCents == null && rate.commission.percent == null)) {
    return COMMISSION_NON_COMMUNIQUEE;
  }
  return null;
}

export function toUnifiedRate(
  rate: NormalizedRate,
  fx?: NetSortFx | null,
  reservation?: { jeton: string | null; reservable: boolean; motif: string | null },
  link?: { status: "confirmed" | "proposed" | null }
): UnifiedRate {
  const code = (rate.currency || "EUR").trim().toUpperCase() || "EUR";
  const eur = code === "EUR" ? null : eurSortCents(rate.netCents, code, fx);
  return {
    source: rate.provider,
    providerHotelId: rate.providerHotelId,
    roomName: rate.roomName,
    board: rate.board,
    cancellation: {
      refundable: rate.cancellation.refundable,
      freeUntil: rate.cancellation.freeUntil,
      text: rate.cancellation.text,
      penalties: rate.cancellation.penalties,
    },
    netCents: rate.netCents,
    currency: code,
    eurCents: eur,
    commission: rate.commission,
    commissionLabel: commissionLabelOf(rate),
    paymentMode: rate.paymentMode,
    rapidProfile: rate.rapidProfile,
    expedia: rate.expedia ?? null,
    roomImages: rate.room.images?.length ? rate.room.images : undefined,
    roomDescription: rate.room.description ?? null,
    roomAmenities: rate.room.amenities?.length ? frenchRoomAmenities(rate.room.amenities) : undefined,
    perks: rate.perks?.length ? rate.perks : undefined,
    rgExt: rate.room.rgExt ?? null,
    taxesIncludedCents: rate.taxesIncludedCents,
    taxesExcludedCents: rate.taxesExcludedCents,
    dueAtPropertyCents: rate.dueAtPropertyCents,
    jeton: reservation?.jeton ?? null,
    reservable: reservation?.reservable ?? false,
    reservationMotif: reservation?.motif ?? null,
    linkStatus: link?.status === "confirmed" ? "confirmed" : null,
    aVerifier: false,
  };
}

type Group = {
  canonical: CanonicalRecord;
  rates: NormalizedRate[];
  lien: UnifiedHotel["lien"];
  hotels: CatalogHotel[];
  /** Lien proposed ou rejected : la fiche reste séparée. */
  locked: boolean;
};

function mergeLien(current: UnifiedHotel["lien"], incoming: UnifiedHotel["lien"]): UnifiedHotel["lien"] {
  if (current === "confirme" || incoming === "confirme") return "confirme";
  return incoming;
}

function storedCanonicalId(id: string) {
  return UUID.test(id);
}

function canonicalCompleteness(row: CanonicalRecord) {
  return (row.address ? 1 : 0) + (row.stars != null ? 1 : 0) + (row.latitude != null && row.longitude != null ? 1 : 0);
}

function enrichCanonical(base: CanonicalRecord, extra: CanonicalRecord): CanonicalRecord {
  return {
    ...base,
    countryCode: base.countryCode || extra.countryCode,
    address: base.address || extra.address,
    latitude: base.latitude ?? extra.latitude,
    longitude: base.longitude ?? extra.longitude,
    stars: base.stars ?? extra.stars,
  };
}

function preferCanonical(left: CanonicalRecord, right: CanonicalRecord) {
  const leftStored = storedCanonicalId(left.id);
  const rightStored = storedCanonicalId(right.id);
  if (leftStored && !rightStored) return enrichCanonical(left, right);
  if (rightStored && !leftStored) return enrichCanonical(right, left);
  if (canonicalCompleteness(right) > canonicalCompleteness(left)) return enrichCanonical(right, left);
  return enrichCanonical(left, right);
}

function locatedHotel(group: Group, hotel: CatalogHotel): CatalogHotel {
  return {
    ...hotel,
    city: hotel.city || group.canonical.city,
    address: hotel.address || group.canonical.address,
    latitude: hotel.latitude ?? group.canonical.latitude,
    longitude: hotel.longitude ?? group.canonical.longitude,
  };
}

function canJoinCanonical(group: Group | undefined, hotel: CatalogHotel) {
  if (!group) return true;
  const same = group.hotels.filter((row) => row.supplier === hotel.supplier);
  if (!same.length) return true;
  if (same.some((row) => row.id === hotel.id)) return true;
  const incoming = locatedHotel(group, hotel);
  return same.some((row) => catalogHotelDuplicate(locatedHotel(group, row), incoming));
}

function groupsAreInternalDuplicates(left: Group, right: Group) {
  if (left.locked || right.locked) return false;
  if (
    storedCanonicalId(left.canonical.id) &&
    storedCanonicalId(right.canonical.id) &&
    left.canonical.id !== right.canonical.id
  ) {
    return false;
  }
  for (const hotel of left.hotels) {
    for (const other of right.hotels) {
      if (
        hotel.supplier === other.supplier &&
        catalogHotelDuplicate(locatedHotel(left, hotel), locatedHotel(right, other))
      ) {
        return true;
      }
    }
  }
  return false;
}

function mergeGroupPair(left: Group, right: Group): Group {
  return {
    canonical: preferCanonical(left.canonical, right.canonical),
    rates: [...left.rates, ...right.rates],
    lien: mergeLien(left.lien, right.lien),
    hotels: [...left.hotels, ...right.hotels],
    locked: false,
  };
}

function hotelNameCityKey(hotel: CatalogHotel) {
  return distinctiveHotelKey(hotel.name, hotel.city);
}

function countriesAgree(left?: string | null, right?: string | null) {
  const a = countryOf(left);
  const b = countryOf(right);
  return !a || !b || a === b;
}

function uniqueNameCityKeys(groups: Map<string, Group>) {
  const counts = new Map<string, Map<string, number>>();
  for (const group of groups.values()) {
    if (group.locked) continue;
    for (const hotel of group.hotels) {
      const key = hotelNameCityKey(hotel);
      if (!key) continue;
      const bySupplier = counts.get(key) || new Map<string, number>();
      bySupplier.set(hotel.supplier, (bySupplier.get(hotel.supplier) || 0) + 1);
      counts.set(key, bySupplier);
    }
  }
  const unique = new Set<string>();
  for (const [key, bySupplier] of counts) {
    if ([...bySupplier.values()].every((count) => count === 1)) unique.add(key);
  }
  return unique;
}

function hotelsShareStrictNameCity(left: CatalogHotel, right: CatalogHotel, unique: Set<string>) {
  if (left.supplier === right.supplier) return false;
  if (!countriesAgree(left.countryCode, right.countryCode)) return false;
  if (left.city && right.city && !sameCity(left.city, right.city)) return false;
  const key = hotelNameCityKey(left);
  if (!key || key !== hotelNameCityKey(right) || !unique.has(key)) return false;
  if (!namesStrictlyEqual(placeOfHotel(left), placeOfHotel(right))) return false;
  const match = matchHotels(placeOfHotel(left), placeOfHotel(right));
  if (match.status === "none") return false;
  if (match.status === "confirmed") return true;
  return match.status === "proposed" && match.method === "name_city";
}

function groupNameKeys(group: Group) {
  return [...new Set(group.hotels.map((hotel) => hotelNameCityKey(hotel)).filter(Boolean))];
}

function groupsShareStrictNameCity(left: Group, right: Group, unique: Set<string>) {
  if (left.locked || right.locked) return false;
  if (
    storedCanonicalId(left.canonical.id) &&
    storedCanonicalId(right.canonical.id) &&
    left.canonical.id !== right.canonical.id
  ) {
    return false;
  }
  const leftKeys = groupNameKeys(left);
  const rightKeys = groupNameKeys(right);
  if (leftKeys.length !== 1 || rightKeys.length !== 1 || leftKeys[0] !== rightKeys[0]) return false;
  for (const hotel of left.hotels) {
    for (const other of right.hotels) {
      if (hotelsShareStrictNameCity(locatedHotel(left, hotel), locatedHotel(right, other), unique)) return true;
    }
  }
  return false;
}

/**
 * Sans GPS, un nom strictement identique dans la même ville reste proposed.
 * La recherche agence réunit alors les fournisseurs, seulement si ce nom est unique.
 * Un lien proposed ou rejected déjà stocké reste séparé. Aucune écriture.
 */
function mergeUniqueNameCityGroups(groups: Map<string, Group>) {
  const unique = uniqueNameCityKeys(groups);
  let merged = true;
  while (merged) {
    merged = false;
    const entries = [...groups.entries()];
    outer: for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const left = entries[i];
        const right = entries[j];
        if (!left || !right) continue;
        if (!groupsShareStrictNameCity(left[1], right[1], unique)) continue;
        const next = mergeGroupPair(left[1], right[1]);
        const keepKey = storedCanonicalId(left[1].canonical.id)
          ? left[0]
          : storedCanonicalId(right[1].canonical.id)
            ? right[0]
            : canonicalCompleteness(right[1].canonical) > canonicalCompleteness(left[1].canonical)
              ? right[0]
              : left[0];
        const dropKey = keepKey === left[0] ? right[0] : left[0];
        groups.set(keepKey, next);
        groups.delete(dropKey);
        merged = true;
        break outer;
      }
    }
  }
}

/** Fusion en mémoire des doublons internes. Aucune écriture de lien. */
function mergeInternalDuplicateGroups(groups: Map<string, Group>) {
  let merged = true;
  while (merged) {
    merged = false;
    const entries = [...groups.entries()];
    outer: for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const left = entries[i];
        const right = entries[j];
        if (!left || !right) continue;
        if (!groupsAreInternalDuplicates(left[1], right[1])) continue;
        const next = mergeGroupPair(left[1], right[1]);
        const keepKey = storedCanonicalId(left[1].canonical.id)
          ? left[0]
          : storedCanonicalId(right[1].canonical.id)
            ? right[0]
            : canonicalCompleteness(right[1].canonical) > canonicalCompleteness(left[1].canonical)
              ? right[0]
              : left[0];
        const dropKey = keepKey === left[0] ? right[0] : left[0];
        groups.set(keepKey, next);
        groups.delete(dropKey);
        merged = true;
        break outer;
      }
    }
  }
}

/**
 * Garde les tarifs des identifiants demandés.
 * En recherche par nom, un fournisseur sans identifiant ne ramène pas la ville.
 */
export function ratesRestrictedToIds(rates: NormalizedRate[], input: UnifiedHotelSearchInput) {
  if (!input.restrictToIds) return rates;
  const le = new Set((input.leHotelIds || []).filter((id) => Number.isInteger(id) && id > 0).map(String));
  const rh = new Set((input.hids || []).filter((id) => Number.isInteger(id) && id > 0).map(String));
  const expedia = new Set((input.expediaPropertyIds || []).map((id) => id.trim()).filter(Boolean));
  return rates.filter((rate) => {
    if (rate.provider === "little_emperors") return le.has(rate.providerHotelId);
    if (rate.provider === "ratehawk") return rh.has(rate.providerHotelId);
    if (rate.provider === "expedia") return expedia.has(rate.providerHotelId);
    return false;
  });
}

/**
 * Fiches finales : jamais un hôtel sans tarif.
 * Un nom d’hôtel, dès qu’un résultat correspond, écarte les voisins de la destination.
 */
export function presentUnifiedHotels(
  hotels: UnifiedHotel[],
  query: Pick<UnifiedHotelSearchInput, "hotelName" | "city" | "destination" | "coords" | "restrictToIds">,
  canonicals: CanonicalRecord[] = [],
  links: CanonicalMemory["links"] = []
) {
  const priced = hotels.filter((hotel) => hotel.rates.length > 0);
  const hotelName = (query.hotelName || "").trim();
  if (hotelName.length < 2) return priced;
  const city = query.city || query.destination || "";
  const matchedIds = new Set(matchCanonicalByName(hotelName, canonicals, city, query.coords, links).map((row) => row.id));
  const named = priced.filter(
    (hotel) =>
      matchedIds.has(hotel.canonical.id) ||
      hotelNameMatchesAny(hotelName, [hotel.canonical.name, ...(hotel.names || [])])
  );
  return named.length ? named : priced;
}

/**
 * Regroupe les tarifs par fiche canonique.
 * Seul un lien confirmé, ou un rapprochement auto-confirmé, réunit les fournisseurs.
 * Un lien proposed ou rejeté reste séparé. Un second identifiant du même fournisseur
 * ne rejoint la fiche que s’il s’agit d’un doublon interne (lieu vérifié, identité stricte).
 * Les doublons internes orphelins sont fusionnés ensuite, en mémoire seulement.
 */
export function groupRatesByCanonical(
  rates: NormalizedRate[],
  source: CanonicalMemory = emptyCanonicalMemory(),
  fx?: NetSortFx | null,
  reservationOf?: (rate: NormalizedRate) => { jeton: string | null; reservable: boolean; motif: string | null }
) {
  let memory: CanonicalMemory = {
    canonicals: source.canonicals.slice(),
    links: source.links.slice(),
    hotels: source.hotels.slice(),
  };
  const proposedLinks: SupplierLinkRecord[] = [];
  const confirmedLinks: SupplierLinkRecord[] = [];
  const buckets = new Map<string, { facts: CatalogHotel; rates: NormalizedRate[] }>();
  for (const rate of rates) {
    if (!rate.providerHotelId || !rate.hotel?.name || !Number.isFinite(rate.netCents)) continue;
    const key = `${rate.provider}|${rate.providerHotelId}`;
    const found = buckets.get(key);
    if (found) found.rates.push(rate);
    else buckets.set(key, { facts: factsOf(rate), rates: [rate] });
  }
  const groups = new Map<string, Group>();
  const ordered = [...buckets.values()].sort(
    (a, b) => PROVIDER_ORDER.indexOf(a.facts.supplier) - PROVIDER_ORDER.indexOf(b.facts.supplier) || a.facts.id.localeCompare(b.facts.id)
  );

  function fillCanonical(canonical: CanonicalRecord, hotel: CatalogHotel): CanonicalRecord {
    const country = canonical.countryCode || countryOf(hotel.countryCode);
    const address = canonical.address || (hotel.address ? hotel.address.slice(0, 240) : null);
    const latitude = canonical.latitude ?? hotel.latitude;
    const longitude = canonical.longitude ?? hotel.longitude;
    const hotelStars = starsOf(hotel.stars);
    const stars =
      canonical.stars == null ? hotelStars : hotelStars == null ? canonical.stars : Math.max(canonical.stars, hotelStars);
    if (
      country === canonical.countryCode &&
      address === canonical.address &&
      latitude === canonical.latitude &&
      longitude === canonical.longitude &&
      stars === canonical.stars
    ) {
      return canonical;
    }
    return { ...canonical, countryCode: country, address, latitude, longitude, stars };
  }

  function soloKey(hotel: CatalogHotel) {
    return `seul:${hotel.supplier}:${hotel.id}`;
  }

  function push(
    key: string,
    canonical: CanonicalRecord,
    bucketRates: NormalizedRate[],
    lien: UnifiedHotel["lien"],
    hotel: CatalogHotel,
    locked = false
  ) {
    const shown = fillCanonical(canonical, hotel);
    const group = groups.get(key);
    if (group && !canJoinCanonical(group, hotel)) {
      push(soloKey(hotel), soloCanonical(hotel), bucketRates, "aucun", hotel, locked);
      return;
    }
    if (group) {
      group.rates.push(...bucketRates);
      group.canonical = fillCanonical(group.canonical, hotel);
      group.lien = mergeLien(group.lien, lien);
      group.hotels.push(hotel);
      group.locked = group.locked || locked;
      return;
    }
    groups.set(key, { canonical: shown, rates: [...bucketRates], lien, hotels: [hotel], locked });
  }

  for (const bucket of ordered) {
    const hotel = bucket.facts;
    const prev = memory.links.find((link) => link.provider === hotel.supplier && link.providerHotelId === hotel.id);
    if (prev?.status === "rejected" || prev?.status === "proposed") {
      push(soloKey(hotel), soloCanonical(hotel), bucket.rates, "aucun", hotel, true);
      continue;
    }
    if (prev?.status === "confirmed") {
      const canonical = memory.canonicals.find((row) => row.id === prev.canonicalId);
      if (canonical) {
        push(canonical.id, canonical, bucket.rates, "confirme", hotel);
        continue;
      }
    }

    const scored = memory.canonicals.map((canonical) => ({
      canonical,
      ...matchHotels(placeOfHotel(hotel), placeOfCanonical(canonical)),
    }));
    const best = chooseMatch(scored);
    if (best && best.status === "confirmed" && canJoinCanonical(groups.get(best.canonical.id), hotel)) {
      const link = linkFor(best.canonical.id, hotel, best.score, best.method, "confirmed");
      memory = { ...memory, links: [...memory.links, link] };
      confirmedLinks.push(link);
      push(best.canonical.id, best.canonical, bucket.rates, "confirme", hotel);
      continue;
    }

    const resolved = resolveCanonical(hotel.supplier, hotel.id, memory, hotel);
    memory = resolved.memory;
    if (!resolved.resolution.ok) {
      push(soloKey(hotel), soloCanonical(hotel), bucket.rates, "aucun", hotel);
      continue;
    }
    if (resolved.resolution.link.status !== "confirmed") {
      push(soloKey(hotel), soloCanonical(hotel), bucket.rates, "aucun", hotel);
      continue;
    }
    push(resolved.resolution.canonical.id, resolved.resolution.canonical, bucket.rates, "confirme", hotel);
  }

  mergeInternalDuplicateGroups(groups);
  mergeUniqueNameCityGroups(groups);

  const hotels: UnifiedHotel[] = [...groups.values()].map((group) => {
    const sorted = sortRatesByAgencyCompare(group.rates, fx);
    const names = [...new Set([group.canonical.name, ...group.hotels.map((hotel) => hotel.name)].filter(Boolean))];
    const photos = pickDeskHotelPhotos({
      ratehawkImages: ratehawkImagesFromRates(sorted),
      littleEmperorsImages: littleEmperorsImagesFromRates(sorted),
    });
    return {
      canonical: group.canonical,
      names,
      providers: PROVIDER_ORDER.filter((id) => sorted.some((rate) => rate.provider === id)),
      providerIds: providerIdsOf(group, source.links),
      ratehawkRoomsComplete: false,
      littleEmperorsRoomsComplete: false,
      imageUrl: photos.imageUrl,
      images: photos.images,
      description: preferDeskDescription(
        littleEmperorsHotelDescription({
          description: sorted.map((rate) => rate.hotelDescription).find((text) => Boolean(text && text.trim())) || "",
          benefits: sorted.filter((rate) => rate.provider === "little_emperors").flatMap((rate) => rate.perks || []),
        }) || null,
        null
      ),
      rates: sorted.map((rate) =>
        toUnifiedRate(rate, fx, reservationOf?.(rate), {
          status: group.lien === "confirme" ? "confirmed" : null,
        })
      ),
      lien: group.lien,
      aVerifier: false,
    };
  });
  hotels.sort((a, b) => compareHotels(a, b));
  return { hotels, memory, proposedLinks, confirmedLinks };
}

class ProviderTimeout extends Error {
  constructor() {
    super("timeout");
    this.name = "ProviderTimeout";
  }
}

function statusOf(provider: ProviderId, hit: ProviderSearchHit): ProviderSearchStatus {
  const rateCount = hit.rates.length;
  const durationMs = hit.durationMs ?? 0;
  if (hit.disabled) return { provider, status: "desactive", message: null, rateCount: 0, durationMs };
  if (hit.timedOut) return { provider, status: "delai", message: hit.error || "Délai dépassé.", rateCount, durationMs };
  if (hit.error && rateCount === 0) return { provider, status: "erreur", message: hit.error, rateCount: 0, durationMs };
  if (hit.error) return { provider, status: "erreur", message: hit.error, rateCount, durationMs };
  return { provider, status: "ok", message: null, rateCount, durationMs };
}

async function runBounded(runner: UnifiedProviderRunner, input: UnifiedHotelSearchInput, timeoutMs: number): Promise<ProviderSearchHit> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const stamp = (hit: ProviderSearchHit): ProviderSearchHit => ({ ...hit, durationMs: Date.now() - started });
  try {
    const hit = await Promise.race([
      runner.search({ ...input, signal, timeoutMs }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new ProviderTimeout()), timeoutMs);
      }),
    ]);
    return stamp(hit);
  } catch (err) {
    const timedOut = err instanceof ProviderTimeout || (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError"));
    return stamp({
      rates: [],
      timedOut,
      error: timedOut ? "Délai dépassé." : "La recherche a échoué.",
    });
  } finally {
    clearTimeout(timer);
    if (timeout) clearTimeout(timeout);
  }
}

export function mergeLeResults(
  city: Awaited<ReturnType<typeof searchLittleEmperorsRates>>,
  paired: Awaited<ReturnType<typeof searchLittleEmperorsRates>> | null,
  catalog: Awaited<ReturnType<typeof searchLittleEmperorsRates>> | null = null
) {
  const found = [city, catalog, paired].filter((row): row is Extract<typeof city, { ok: true }> => Boolean(row?.ok));
  if (!found.length) return city;
  return { ok: true as const, rates: dedupeRateRows(found.flatMap((row) => row.rates)), memory: found[0].memory };
}

export function uniqueLeHotelCount(rates: { providerHotelId: string }[]) {
  return new Set(rates.map((rate) => rate.providerHotelId).filter(Boolean)).size;
}

function placeText(input: UnifiedHotelSearchInput) {
  return (input.hotelName || input.destination || "").trim();
}

/**
 * Ordre Little Emperors d’une ville : 5 étoiles du catalogue RateHawk, puis bi-fournisseur.
 * Sans catalogue, le lien confirmé des deux côtés reste devant.
 */
async function leCityPreferredIds(input: UnifiedHotelSearchInput): Promise<number[]> {
  const scoped = scopeCanonicalMemory(input.memory ?? emptyCanonicalMemory(), {
    city: input.city || input.destination || "",
    coords: input.coords,
  });
  const links = scoped.links;
  const canonicals = scoped.canonicals;
  const stars = new Map<number, number | null>();
  const hids = linkedNumericIds(links, "ratehawk", Number.POSITIVE_INFINITY);
  if (hids.length) {
    try {
      const facts = await loadRatehawkCatalogFacts(hids);
      for (const [hid, fact] of facts) stars.set(hid, fact.stars ?? null);
    } catch {
      /* Le catalogue illisible laisse le classement sur les liens. */
    }
  }
  return littleEmperorsCityPreferIds(links, canonicals, stars);
}

async function searchLittle(input: UnifiedHotelSearchInput): Promise<ProviderSearchHit> {
  if (input.restrictToIds && !(input.leHotelIds || []).some((id) => Number.isInteger(id) && id > 0)) {
    return { rates: [] };
  }
  const named = (input.leHotelIds || []).some((id) => Number.isInteger(id) && id > 0);
  const destination = !input.restrictToIds && !named;
  const preferred = destination ? await leCityPreferredIds(input) : [];
  const paired = preferred.slice(0, DESTINATION_PAIRED_CAP);
  const shared = {
    city: input.city || input.destination || "",
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    rooms: input.rooms,
    currency: input.currency,
    timeoutMs: input.timeoutMs,
    signal: input.signal,
  };
  const cityTimeout = Math.max(input.timeoutMs ?? UNIFIED_PROVIDER_TIMEOUT_MS, UNIFIED_PROVIDER_TIMEOUT_MS);
  const cityCall = searchLittleEmperorsRates({
    ...shared,
    timeoutMs: cityTimeout,
    destination: placeText(input),
    hotelIds: input.leHotelIds,
    bounds: destination
      ? { hotelCap: LE_CITY_HOTEL_CAP, rateCap: LE_CITY_RATE_CAP, preferHotelIds: preferred }
      : input.restrictToIds
        ? { hotelCap: (input.leHotelIds || []).filter((id) => Number.isInteger(id) && id > 0).length }
        : undefined,
  });
  const pairedCall = paired.length
    ? searchLittleEmperorsRates({
        ...shared,
        hotelIds: paired,
        bounds: { hotelCap: paired.length, rateCap: LE_CITY_RATE_CAP },
      })
    : null;
  const [firstCity, pairedResult] = await Promise.all([cityCall, pairedCall]);
  let cityResult = firstCity;
  if (destination && (!cityResult.ok || uniqueLeHotelCount(cityResult.rates) < LE_CITY_SHORT_RESULT)) {
    const retry = await searchLittleEmperorsRates({
      ...shared,
      timeoutMs: cityTimeout,
      destination: placeText(input),
      bounds: { hotelCap: LE_CITY_HOTEL_CAP, rateCap: LE_CITY_RATE_CAP, preferHotelIds: preferred },
    });
    if (retry.ok && uniqueLeHotelCount(retry.rates) > (cityResult.ok ? uniqueLeHotelCount(cityResult.rates) : 0)) {
      cityResult = retry;
    }
  }
  let catalogResult: Awaited<ReturnType<typeof searchLittleEmperorsRates>> | null = null;
  const cityHotels = cityResult.ok ? uniqueLeHotelCount(cityResult.rates) : 0;
  if (destination && cityHotels < LE_CITY_SHORT_RESULT) {
    try {
      const seen = new Set([
        ...(cityResult.ok ? cityResult.rates.map((rate) => Number(rate.providerHotelId)) : []),
        ...paired,
      ]);
      const catalogIds = (await loadLeCityHotelIds(shared.city, LE_CITY_HOTEL_CAP)).filter((id) => !seen.has(id));
      if (catalogIds.length) {
        catalogResult = await searchLittleEmperorsRates({
          ...shared,
          timeoutMs: cityTimeout,
          hotelIds: catalogIds.slice(0, LE_CITY_HOTEL_CAP),
          bounds: { hotelCap: Math.min(catalogIds.length, LE_CITY_HOTEL_CAP), rateCap: LE_CITY_RATE_CAP, preferHotelIds: preferred },
        });
      }
    } catch {
      catalogResult = null;
    }
  }
  const result = mergeLeResults(cityResult, pairedResult, catalogResult);
  if (result.ok) return { rates: result.rates };
  if (result.reason === "disabled" || result.reason === "unconfigured") return { rates: [], disabled: true };
  if (result.reason === "timeout") return { rates: [], timedOut: true, error: "Délai dépassé." };
  if (result.reason === "empty") return { rates: [], error: "Recherche incomplète." };
  return { rates: [], error: "Little Emperors est indisponible." };
}

type RatehawkLeg = { rates: NormalizedRate[]; error: string | null; disabled?: boolean; timedOut?: boolean };

function ratehawkTimeoutSeconds(timeoutMs: number | undefined) {
  return Math.min(100, Math.max(1, Math.ceil((timeoutMs ?? UNIFIED_PROVIDER_TIMEOUT_MS) / 1000)));
}

async function searchRatehawkOnce(query: RatehawkAdapterQuery, timeoutSeconds: number): Promise<RatehawkLeg> {
  const result = await searchRatehawkRates(query, {
    timeoutSeconds,
    loadCatalogFacts: loadRatehawkCatalogFacts,
  });
  if (!result.ok) return { rates: [], error: result.error, timedOut: /pas répondu/.test(result.error) };
  if (!result.enabled) return { rates: [], error: null, disabled: true };
  return { rates: result.rates, error: null };
}

/**
 * Recherche de destination : d’abord les hôtels déjà reliés, puis un lot borné.
 * Chaque lot a son propre délai. L’un n’empêche pas l’autre de revenir.
 */
export async function collectRatehawkDestination(
  input: {
    linkedHids: number[];
    regionId: number | null;
    coords: { lat: number; lng: number } | null;
    checkIn: string;
    checkOut: string;
    rooms: UnifiedHotelSearchInput["rooms"];
    city: string;
    residency?: string;
    currency?: string;
    signal?: AbortSignal;
    memory?: CanonicalMemory;
    facts?: RatehawkAdapterQuery["facts"];
  },
  search: (query: RatehawkAdapterQuery, timeoutSeconds: number) => Promise<RatehawkLeg> = searchRatehawkOnce,
  options?: { guardMs?: (seconds: number) => number }
): Promise<RatehawkLeg> {
  const guardMs = options?.guardMs ?? ((seconds: number) => (seconds + 6) * 1000);
  const base: RatehawkAdapterQuery = {
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    rooms: input.rooms,
    city: input.city,
    residency: input.residency,
    currency: input.currency,
    signal: input.signal,
    memory: input.memory,
    facts: input.facts,
  };
  async function leg(query: RatehawkAdapterQuery, seconds: number): Promise<RatehawkLeg> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<RatehawkLeg>((resolve) => {
      timer = setTimeout(() => resolve({ rates: [], error: "RateHawk n’a pas répondu à temps." }), guardMs(seconds));
    });
    try {
      return await Promise.race([
        search(query, seconds).catch(() => ({ rates: [], error: "La recherche RateHawk a échoué." }) satisfies RatehawkLeg),
        timeout,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  const tasks: Promise<RatehawkLeg & { primary: boolean }>[] = [];
  for (const hids of chunkNumbers(input.linkedHids, DESTINATION_HID_CHUNK)) {
    tasks.push(
      leg(
        {
          ...base,
          hids,
          hotelCap: hids.length,
          rateLimit: DESTINATION_RATE_CAP,
        },
        RATEHAWK_DESTINATION_TIMEOUT_SECONDS
      ).then((row) => ({ ...row, primary: true }))
    );
  }
  const extra =
    input.regionId != null && input.regionId > 0
      ? { regionId: input.regionId }
      : input.coords
        ? { coords: input.coords, radius: DESTINATION_EXTRA_RADIUS_M }
        : null;
  if (extra) {
    tasks.push(
      leg(
        { ...base, ...extra, hotelCap: DESTINATION_EXTRA_HOTEL_CAP, rateLimit: DESTINATION_RATE_CAP },
        RATEHAWK_EXTRA_TIMEOUT_SECONDS
      ).then((row) => ({ ...row, primary: false }))
    );
  }
  if (!tasks.length) return { rates: [], error: "Recherche incomplète." };
  const legs = await Promise.all(tasks);
  const primary = legs.filter((row) => row.primary).flatMap((row) => row.rates);
  const rest = legs.filter((row) => !row.primary).flatMap((row) => row.rates);
  const rates = mergeBoundedRates(primary, rest, input.linkedHids.length + DESTINATION_EXTRA_HOTEL_CAP);
  if (rates.length) return { rates, error: null };
  if (legs.every((row) => row.disabled)) return { rates: [], error: null, disabled: true };
  return { rates: [], error: legs.find((row) => row.error)?.error || "La recherche RateHawk a échoué." };
}

async function searchRatehawk(input: UnifiedHotelSearchInput): Promise<ProviderSearchHit> {
  let regionId = input.regionId ?? null;
  let hids = (input.hids || []).filter((id) => Number.isInteger(id) && id > 0);
  const coords = input.coords && Number.isFinite(input.coords.lat) && Number.isFinite(input.coords.lng) ? input.coords : null;
  if (input.restrictToIds && !hids.length) return { rates: [] };
  const destination = !input.restrictToIds && !hids.length;
  if (!destination) {
    if (regionId == null && !hids.length && (!coords || input.countryCode)) {
      const text = placeText(input);
      if (!text) return { rates: [], error: "Recherche incomplète." };
      try {
        const done = await completeQuery(ratehawkQueryForDestination(text, input.city || ""), loadRatehawkConfig());
        if (!done.choice) return { rates: [], error: "Destination introuvable." };
        if (done.choice.kind === "hotel") hids = [done.choice.hid];
        else regionId = done.choice.id;
      } catch {
        return { rates: [], error: "La recherche RateHawk a échoué." };
      }
    }
    return searchRatehawkOnce(
      {
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        rooms: input.rooms,
        city: input.city || input.destination || "",
        residency: input.residency,
        currency: input.currency,
        regionId,
        coords,
        hids,
        hotelCap: input.restrictToIds && hids.length ? hids.length : undefined,
        signal: input.signal,
        memory: input.memory,
      },
      ratehawkTimeoutSeconds(input.timeoutMs)
    );
  }

  const countryQuery = Boolean(resolveAgencyCountry(input.destination || "") && !(input.city || "").trim());
  const scopedMemory = scopeCanonicalMemory(input.memory ?? emptyCanonicalMemory(), {
    city: countryQuery ? "" : input.city || input.destination || "",
    coords: countryQuery ? null : coords,
    countryCode: input.countryCode,
  });
  const memoryLinks = scopedMemory.links;
  const memoryCanonicals = scopedMemory.canonicals;
  let rankedCanonicals: { id: string; stars: number | null }[] = memoryCanonicals;
  let knownFacts: Map<number, RatehawkListedFact> | undefined;
  const everyHid = linkedNumericIds(memoryLinks, "ratehawk", Number.POSITIVE_INFINITY);
  if (everyHid.length) {
    try {
      knownFacts = await loadRatehawkCatalogFacts(everyHid);
      const stars = new Map<number, number | null>();
      for (const [hid, fact] of knownFacts) stars.set(hid, fact.stars ?? null);
      rankedCanonicals = canonicalStarsFromFacts(memoryCanonicals, memoryLinks, stars);
    } catch {
      knownFacts = undefined;
    }
  }
  const linked = linkedNumericIds(memoryLinks, "ratehawk", DESTINATION_LINKED_CAP, rankedCanonicals);
  if (regionId == null && (!coords || input.countryCode)) {
    const text = placeText(input);
    if (!text && !linked.length) return { rates: [], error: "Recherche incomplète." };
    if (text) {
      try {
        const done = await completeQuery(ratehawkQueryForDestination(text, input.city || ""), loadRatehawkConfig());
        if (!done.choice && !linked.length) return { rates: [], error: "Destination introuvable." };
        if (done.choice?.kind === "hotel" && !linked.length) {
          return searchRatehawkOnce(
            {
              checkIn: input.checkIn,
              checkOut: input.checkOut,
              rooms: input.rooms,
              city: input.city || input.destination || "",
              residency: input.residency,
              currency: input.currency,
              hids: [done.choice.hid],
              signal: input.signal,
              memory: input.memory,
            },
            ratehawkTimeoutSeconds(input.timeoutMs)
          );
        }
        if (done.choice && done.choice.kind !== "hotel") regionId = done.choice.id;
      } catch {
        if (!linked.length) return { rates: [], error: "La recherche RateHawk a échoué." };
      }
    }
  }
  const collected = await collectRatehawkDestination({
    linkedHids: linked,
    regionId,
    coords,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    rooms: input.rooms,
    city: input.city || input.destination || "",
    residency: input.residency,
    currency: input.currency,
    signal: input.signal,
    memory: input.memory,
    facts: knownFacts,
  });
  if (collected.disabled) return { rates: [], disabled: true };
  if (!collected.rates.length && collected.error) {
    return { rates: [], error: collected.error, timedOut: collected.timedOut || /pas répondu/.test(collected.error) };
  }
  return { rates: collected.rates };
}

async function searchExpedia(input: UnifiedHotelSearchInput): Promise<ProviderSearchHit> {
  if (input.restrictToIds && !(input.expediaPropertyIds || []).some((id) => id.trim())) {
    return { rates: [] };
  }
  const result = await searchExpediaCatalog({
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    rooms: input.rooms,
    propertyIds: input.expediaPropertyIds,
    destination: placeText(input),
    city: input.city || input.destination || "",
    coords: input.coords,
    corporate: input.corporate,
    profiles: input.expediaProfiles,
    withStay: true,
    signal: input.signal,
    timeoutMs: input.timeoutMs,
  });
  if (result.disabled) return { rates: [], disabled: true };
  const message = result.failures[0]?.message || null;
  if (!result.rates.length && !result.ok) return { rates: [], error: message || "Expedia a échoué." };
  let rates = result.rates;
  try {
    const secret = loadExpediaConfig().sharedSecret;
    if (secret) {
      rates = rates.map((rate) =>
        attachAgencyBedHolds(rate, secret, { checkIn: input.checkIn, checkOut: input.checkOut, rooms: input.rooms })
      );
    }
  } catch {
    rates = result.rates;
  }
  return { rates, error: result.failures.length ? message : null };
}

function defaultRunners(): UnifiedProviderRunner[] {
  return [
    {
      id: "little_emperors",
      enabled: () => littleEmperorsRatesEnabled() && littleEmperorsConfigured(),
      search: searchLittle,
    },
    {
      id: "ratehawk",
      enabled: () => ratehawkSearchEnabled(),
      search: searchRatehawk,
    },
    {
      id: "expedia",
      enabled: () => expediaSearchEnabled(),
      search: searchExpedia,
    },
  ];
}

/**
 * Interroge les fournisseurs activés en parallèle, puis regroupe par hôtel.
 * L’échec ou le délai de l’un laisse les autres s’afficher.
 * Le net fournisseur reste le montant API. L’écran agence compare RateHawk à × 1,10.
 */
export async function searchUnifiedHotels(input: UnifiedHotelSearchInput, deps: UnifiedSearchDeps = {}): Promise<UnifiedSearchResult> {
  const enabled = deps.enabled ? deps.enabled() : unifiedHotelSearchEnabled();
  const runners = deps.providers ?? defaultRunners();
  if (!enabled) {
    return {
      enabled: false,
      hotels: [],
      providers: runners.map((runner) => ({ provider: runner.id, status: "desactive" as const, message: null, rateCount: 0, durationMs: 0 })),
      proposedLinks: [],
      confirmedLinks: [],
      consignation: null,
      devisesSeparees: false,
    };
  }

  const loaded = deps.memory ?? emptyCanonicalMemory();
  const country = input.countryCode || resolveAgencyCountry(input.destination || input.city || "")?.countryCode || "";
  const countryQuery = Boolean(!input.hotelName && resolveAgencyCountry(input.destination || "") && !(input.city || "").trim());
  const memory = scopeCanonicalMemory(loaded, {
    city: countryQuery ? "" : input.city || input.destination || "",
    coords: countryQuery ? null : input.coords,
    countryCode: country || undefined,
  });
  const scopedInput = country
    ? {
        ...input,
        countryCode: country,
        city: "",
        destination: resolveAgencyCountry(input.destination || "")?.englishName || input.destination,
      }
    : input;
  let named = applyHotelName(scopedInput, memory);
  const hotelName = (input.hotelName || "").trim();
  if (hotelName.length >= 2 && !named.restrictToIds) {
    try {
      const lookup = deps.lookupRatehawkByName ?? lookupRatehawkHotelsByName;
      const hids = await lookup(hotelName, {
        city: input.city || input.destination || "",
        coords: input.coords,
      });
      if (hids.length) named = { ...named, hids, restrictToIds: true };
    } catch {
      /* Le catalogue RateHawk illisible laisse la recherche ville. */
    }
  }
  if (hotelName.length >= 2 && (named.hids || []).some((id) => Number.isInteger(id) && id > 0)) {
    const expand =
      deps.expandRatehawkDuplicates ?? (deps.providers ? null : expandRatehawkHidsWithInternalDuplicates);
    if (expand) {
      try {
        const hids = await expand(named.hids || []);
        if (hids.length) named = { ...named, hids, restrictToIds: true };
      } catch {
        /* Le catalogue illisible garde les hid déjà retenus. */
      }
    }
  }
  const query = { ...named, memory };
  const timeoutMs = deps.timeoutMs ?? query.timeoutMs ?? UNIFIED_PROVIDER_TIMEOUT_MS;
  const active = runners.filter((runner) => runner.enabled());
  const settled = await Promise.allSettled(active.map((runner) => runBounded(runner, query, timeoutMs)));
  const byId = new Map<ProviderId, ProviderSearchStatus>();
  const rates: NormalizedRate[] = [];
  for (const runner of runners) {
    if (!runner.enabled()) byId.set(runner.id, { provider: runner.id, status: "desactive", message: null, rateCount: 0, durationMs: 0 });
  }
  settled.forEach((result, index) => {
    const runner = active[index];
    if (!runner) return;
    if (result.status === "rejected") {
      byId.set(runner.id, { provider: runner.id, status: "erreur", message: "La recherche a échoué.", rateCount: 0, durationMs: 0 });
      return;
    }
    const kept = ratesInDestination(
      ratesRestrictedToIds(result.value.rates, query),
      query.destination || "",
      query.city || "",
      query.coords,
      query.countryCode || country
    ).filter((rate) => deskLodgingAllowed({ name: rate.hotel.name, stars: rate.hotel.stars }));
    byId.set(runner.id, statusOf(runner.id, { ...result.value, rates: kept }));
    if (!result.value.disabled) rates.push(...kept);
  });

  if (!deps.providers) {
    const rhIds = [...new Set(rates.filter((rate) => rate.provider === "ratehawk").map((rate) => Number(rate.providerHotelId)))].filter(
      (hid) => Number.isInteger(hid) && hid > 0
    );
    if (rhIds.length) {
      try {
        const facts = await loadRatehawkCatalogFacts(rhIds);
        for (let index = rates.length - 1; index >= 0; index -= 1) {
          const rate = rates[index]!;
          if (rate.provider !== "ratehawk") continue;
          const fact = facts.get(Number(rate.providerHotelId));
          if (!fact) continue;
          if (fact.city) rate.hotel.city = fact.city;
          if (fact.stars != null) rate.hotel.stars = fact.stars;
          if (fact.latitude != null && fact.longitude != null) rate.hotel.coords = { lat: fact.latitude, lng: fact.longitude };
          if (fact.countryCode) rate.hotel.country = fact.countryCode;
          if (!deskLodgingAllowed({ name: fact.name || rate.hotel.name, stars: rate.hotel.stars, kind: fact.kind })) {
            rates.splice(index, 1);
          }
        }
      } catch {
        /* Le catalogue illisible laisse le filtre sur le nom. */
      }
    }
    const missingLe = [
      ...new Set(
        rates
          .filter((rate) => rate.provider === "little_emperors" && (rate.hotel.coords?.lat == null || rate.hotel.coords?.lng == null))
          .map((rate) => Number(rate.providerHotelId))
      ),
    ].filter((id) => Number.isInteger(id) && id > 0);
    if (missingLe.length) {
      try {
        const { createServiceClient } = await import("@/lib/supabase/admin");
        const db = createServiceClient();
        const { data } = await db.from("crm_le_hotels").select("le_hotel_id, latitude, longitude, city").in("le_hotel_id", missingLe);
        const byId = new Map(
          (data || []).map((row) => [
            Number(row.le_hotel_id),
            {
              lat: typeof row.latitude === "number" ? row.latitude : Number(row.latitude),
              lng: typeof row.longitude === "number" ? row.longitude : Number(row.longitude),
              city: typeof row.city === "string" ? row.city : "",
            },
          ])
        );
        for (const rate of rates) {
          if (rate.provider !== "little_emperors") continue;
          const point = byId.get(Number(rate.providerHotelId));
          if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) continue;
          rate.hotel.coords = { lat: point.lat, lng: point.lng };
          if (point.city) rate.hotel.city = point.city;
        }
      } catch {
        /* Sans GPS catalogue, le nom et la ville restent. */
      }
    }
    const relocated = ratesInDestination(
      rates,
      query.destination || "",
      query.city || "",
      query.coords,
      query.countryCode || country
    );
    rates.length = 0;
    rates.push(...relocated);
  }

  const fx = await fxBoardFor(rates);
  function reservationOf(rate: NormalizedRate) {
    if (rate.provider === "little_emperors") {
      return leAgencySearchReservation(rate, {
        checkIn: query.checkIn,
        checkOut: query.checkOut,
        rooms: query.rooms,
      });
    }
    if (!ratehawkBookingEnabled()) return { jeton: null, reservable: false, motif: null };
    const state = ratehawkReservationState(rate, true);
    if (!state.reservable) return { jeton: null, reservable: false, motif: state.motif };
    try {
      const jeton = signRatehawkSearch(rate, loadRatehawkConfig(), {
        checkIn: query.checkIn,
        checkOut: query.checkOut,
        rooms: query.rooms,
      });
      return { jeton, reservable: Boolean(jeton), motif: jeton ? null : "Ce tarif ne peut pas être pré-réservé." };
    } catch {
      return { jeton: null, reservable: false, motif: null };
    }
  }
  const grouped = groupRatesByCanonical(rates, memory, fx, reservationOf);
  const hotelPage = ratehawkSearchUsedHotelPage(query);
  const leDetail = littleEmperorsSearchUsedHotelDetail(query);
  const presented = presentUnifiedHotels(grouped.hotels, query, memory.canonicals, memory.links).map((hotel) => ({
    ...hotel,
    ratehawkRoomsComplete: !hotel.providers.includes("ratehawk") || hotelPage,
    littleEmperorsRoomsComplete: !hotel.providers.includes("little_emperors") || leDetail,
  }));
  const enriched = await enrichUnifiedHotelPhotos(presented, deps);
  const luxury = enriched.filter(deskHotelIsLuxury);
  const frozenPlace = query.hotelName
    ? null
    : resolveAgencyDestination(query.destination || query.city || "", query.city || "");
  const place =
    frozenPlace ||
    (!query.hotelName && query.coords
      ? {
          city: query.city || query.destination || "",
          countryCode: query.countryCode || "",
          coords: query.coords,
          ratehawkQuery: query.city || query.destination || "",
        }
      : null);
  const hotels = place
    ? luxury.filter((hotel) =>
        rateFitsDestination(
          {
            hotel: {
              city: hotel.canonical.city,
              country: hotel.canonical.countryCode || undefined,
              coords:
                hotel.canonical.latitude != null && hotel.canonical.longitude != null
                  ? { lat: hotel.canonical.latitude, lng: hotel.canonical.longitude }
                  : null,
            },
          },
          place
        )
      )
    : luxury;
  const remembered = grouped.confirmedLinks.filter(supplierLinkCanBeStored);
  let consignation: string | null = null;
  if (remembered.length && deps.persist) {
    try {
      await deps.persist(remembered);
    } catch {
      consignation = "Le lien confirmé n’a pas été enregistré.";
    }
  }

  const providers = PROVIDER_ORDER.map((id) => byId.get(id)).filter((row): row is ProviderSearchStatus => Boolean(row));
  return {
    enabled: true,
    hotels,
    providers,
    proposedLinks: grouped.proposedLinks,
    confirmedLinks: grouped.confirmedLinks,
    consignation,
    devisesSeparees: ratesSortedApart(rates, fx),
  };
}

function ratehawkHidsOf(hotel: UnifiedHotel) {
  return [...new Set((hotel.providerIds.ratehawk || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
}

/**
 * Photos catalogue RateHawk, en un lot, seulement pour les fiches renvoyées.
 * Sans photo RateHawk, la vignette Little Emperors déjà lue reste.
 */
export async function enrichUnifiedHotelPhotos(
  hotels: UnifiedHotel[],
  deps: Pick<UnifiedSearchDeps, "loadRatehawkImages" | "loadRatehawkStars" | "loadRatehawkHotelInfo" | "providers"> = {}
): Promise<UnifiedHotel[]> {
  const hids = [...new Set(hotels.flatMap((hotel) => ratehawkHidsOf(hotel)))];
  if (!hids.length) return hotels;
  const load =
    deps.loadRatehawkImages ?? (deps.providers ? async () => new Map<number, string[]>() : loadRatehawkCatalogImages);
  let catalog = new Map<number, string[]>();
  try {
    catalog = await load(hids);
  } catch {
    catalog = new Map();
  }
  let stars = new Map<number, number | null>();
  const loadStars =
    deps.loadRatehawkStars ??
    (deps.providers
      ? async () => new Map<number, number | null>()
      : async (ids: number[]) => {
          const facts = await loadRatehawkCatalogFacts(ids);
          return new Map([...facts].map(([hid, fact]) => [hid, fact.stars ?? null]));
        });
  try {
    stars = await loadStars(hids);
  } catch {
    stars = new Map();
  }
  const pictured = hotels.map((hotel) => {
    const fromCatalog: string[] = [];
    let catalogStars: number | null = hotel.canonical.stars ?? null;
    for (const hid of ratehawkHidsOf(hotel)) {
      for (const url of catalog.get(hid) || []) {
        if (!fromCatalog.includes(url)) fromCatalog.push(url);
      }
      const hidStars = stars.get(hid);
      if (hidStars != null && (catalogStars == null || hidStars > catalogStars)) catalogStars = hidStars;
    }
    const photos = pickDeskHotelPhotos({
      ratehawkImages: fromCatalog.length ? fromCatalog : hotel.images,
      littleEmperorsImages: hotel.images,
    });
    const next = {
      ...hotel,
      canonical:
        catalogStars != null && (hotel.canonical.stars == null || catalogStars > hotel.canonical.stars)
          ? { ...hotel.canonical, stars: catalogStars }
          : hotel.canonical,
    };
    if (!fromCatalog.length) {
      return {
        ...next,
        imageUrl: next.imageUrl ?? photos.imageUrl,
        images: next.images?.length ? next.images : photos.images,
      };
    }
    return { ...next, imageUrl: photos.imageUrl, images: photos.images };
  });

  const missing = pictured
    .filter((hotel) => ratehawkHidsOf(hotel).length && (!hotel.imageUrl || hotel.canonical.stars == null))
    .flatMap((hotel) => ratehawkHidsOf(hotel));
  const loadInfo =
    deps.loadRatehawkHotelInfo ??
    (deps.providers
      ? null
      : async (ids: number[]) => {
          const found = await fetchRatehawkHotelInfos(ids);
          return new Map(
            [...found].map(([hid, info]) => [hid, { stars: info.stars, images: info.images, description: info.description }])
          );
        });
  if (!loadInfo || !missing.length) return pictured;
  let infos = new Map<number, { stars: number | null; images: string[]; description: string }>();
  try {
    infos = await loadInfo(missing);
  } catch {
    infos = new Map();
  }
  if (!infos.size) return pictured;
  return pictured.map((hotel) => {
    let images = hotel.images || [];
    let starCount = hotel.canonical.stars ?? null;
    let description = hotel.description || null;
    for (const hid of ratehawkHidsOf(hotel)) {
      const info = infos.get(hid);
      if (!info) continue;
      if (!images.length && info.images.length) images = info.images;
      if (starCount == null && info.stars != null) starCount = info.stars;
      if (info.description) description = preferDeskDescription(description, info.description);
    }
    const photos = pickDeskHotelPhotos({
      ratehawkImages: images,
      littleEmperorsImages: hotel.images,
    });
    return {
      ...hotel,
      canonical: starCount != null && hotel.canonical.stars == null ? { ...hotel.canonical, stars: starCount } : hotel.canonical,
      imageUrl: hotel.imageUrl || photos.imageUrl,
      images: hotel.images?.length ? hotel.images : photos.images,
      description,
    };
  });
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
