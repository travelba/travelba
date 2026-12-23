import "server-only";

import type { HotelRoomOccupancy } from "@/lib/crm/hotel-search";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { eanGet, expediaFailureCode, expediaFailureText } from "@/lib/crm/expedia/client";
import { expediaSearchEnabled, loadExpediaConfig, type ExpediaConfig } from "@/lib/crm/expedia/config";
import { agencyProfileIds } from "@/lib/crm/expedia/agency";
import { parseExpediaContent, parseExpediaRegions, type ExpediaPropertyContent } from "@/lib/crm/expedia/content-parse";
import { stayHasCopy } from "@/lib/crm/expedia/desk";
import { dedupeExpediaProfileRates, normalizeExpediaRates } from "@/lib/crm/expedia/normalize";
import { EXPEDIA_PROFILES, applyExpediaProfile, type ExpediaProfile, type ExpediaProfileId } from "@/lib/crm/expedia/profiles";
import { chunkPropertyIds, EXPEDIA_PROPERTY_BATCH } from "@/lib/crm/expedia/search";
import { sortRatesByNet } from "@/lib/crm/hotel-providers/rates";
import {
  resolveCanonical,
  type CanonicalMemory,
  type CanonicalRecord,
  type CatalogHotel,
  type SupplierLinkRecord,
} from "@/lib/crm/hotel-providers/canonical";
import type { NormalizedRate } from "@/lib/crm/hotel-providers/types";

/** Un appel Rapid par profil. Au-delà, le profil est un échec, les autres restent. */
export const EXPEDIA_PROFILE_TIMEOUT_MS = 12_000;

/** Plafond Rapid du nombre de tarifs renvoyés par hôtel. */
export const EXPEDIA_SHOP_RATE_PLANS = 250;

const TEST_PREFIX = "https://test.ean.com/";

export type ExpediaCachedProperty = {
  propertyId: string;
  name: string;
  city: string;
  countryCode?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  stars?: number | null;
  imageUrl?: string | null;
};

export type ExpediaCatalogSnapshot = {
  properties: ExpediaCachedProperty[];
  memory: CanonicalMemory;
};

export type ExpediaShopFailure = {
  ok: false;
  profileId: ExpediaProfileId | null;
  code: string;
  message: string;
};

export type ExpediaCatalogResult = {
  ok: boolean;
  disabled: boolean;
  rates: NormalizedRate[];
  failures: ExpediaShopFailure[];
};

export type ExpediaCatalogQuery = {
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  /** Identifiants Expedia. Sinon la destination et ses coordonnées. */
  propertyIds?: string[];
  destination?: string;
  city?: string;
  coords?: { lat: number; lng: number } | null;
  /** Dossier au nom d’une société : le profil 616820 part en business. */
  corporate?: boolean;
  /**
   * Profils agence à interroger. Absent : les trois profils B2B.
   * 616821 et 616822 sont ignorés.
   */
  profiles?: ExpediaProfileId[] | null;
  /** Lit les consignes Content API et les pose sur les tarifs. */
  withStay?: boolean;
  customerIp?: string | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  now?: Date;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  /** Fiches déjà lues. Les tests n’ouvrent pas Supabase. */
  catalog?: { properties: ExpediaCachedProperty[]; memory?: CanonicalMemory };
  loadCatalog?: (ids: string[]) => Promise<ExpediaCatalogSnapshot>;
};

const AGENCY_SHOP_IDS: ExpediaProfileId[] = ["616818", "616819", "616820"];

/** Profils B2B seulement. Une liste vide après filtre veut dire que l’appel ne part pas. */
export function agencyShopProfiles(ids?: readonly string[] | null): ExpediaProfile[] {
  const picked = ids ? agencyProfileIds(ids) : agencyProfileIds(AGENCY_SHOP_IDS);
  return picked.map((id) => EXPEDIA_PROFILES[id]);
}

function failure(profileId: ExpediaProfileId | null, code: string, message: string): ExpediaShopFailure {
  return { ok: false, profileId, code, message };
}

function emptyMemory(): CanonicalMemory {
  return { canonicals: [], links: [], hotels: [] };
}

function occupancyToken(room: HotelRoomOccupancy) {
  const ages = room.children.map((child) => child.age).filter((age) => Number.isInteger(age) && age >= 0);
  ages.sort((a, b) => a - b);
  return ages.length ? `${room.adults}-${ages.join(",")}` : String(room.adults);
}

function validRooms(rooms: HotelRoomOccupancy[]) {
  if (!Array.isArray(rooms) || !rooms.length) return false;
  return rooms.every(
    (room) =>
      Number.isInteger(room.adults) &&
      room.adults >= 1 &&
      room.adults <= 8 &&
      Array.isArray(room.children) &&
      room.children.every((child) => Number.isInteger(child.age) && child.age >= 0 && child.age <= 17)
  );
}

function validDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function validPropertyId(value: string) {
  return /^[A-Za-z0-9_-]{1,40}$/.test(value);
}

/** Paramètres Shopping. Aucun paiement, aucune réservation. */
export function expediaAvailabilityQuery(input: {
  profile: ExpediaProfile;
  propertyIds: string[];
  checkIn: string;
  checkOut: string;
  rooms: HotelRoomOccupancy[];
  corporate?: boolean;
}) {
  const query = new URLSearchParams();
  query.set("checkin", input.checkIn);
  query.set("checkout", input.checkOut);
  query.set("currency", "EUR");
  query.set("country_code", "FR");
  query.set("language", "fr-FR");
  query.set("rate_plan_count", String(EXPEDIA_SHOP_RATE_PLANS));
  applyExpediaProfile(query, input.profile, { corporate: input.corporate });
  for (const room of input.rooms) query.append("occupancy", occupancyToken(room));
  for (const id of input.propertyIds) query.append("property_id", id);
  return query;
}

function textOf(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numberOrNull(value: unknown) {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function starsOrNull(value: unknown) {
  const parsed = numberOrNull(value);
  if (parsed == null || parsed < 1 || parsed > 5) return null;
  return Math.round(parsed);
}

const LINK_METHODS = new Set(["geo_name", "name_city", "manual", "import"]);
const LINK_STATUS = new Set(["proposed", "confirmed", "rejected"]);

/** Lignes `crm_expedia_properties` et liens canoniques, sans appel réseau. */
export function snapshotFromExpediaRows(input: { properties: unknown; links: unknown; canonicals: unknown }): ExpediaCatalogSnapshot {
  const properties: ExpediaCachedProperty[] = [];
  for (const item of Array.isArray(input.properties) ? input.properties : []) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const propertyId = textOf(row.property_id);
    const name = textOf(row.name).replace(/\s+/g, " ").slice(0, 160);
    if (!validPropertyId(propertyId) || !name) continue;
    const image = textOf(row.image_url);
    properties.push({
      propertyId,
      name,
      city: textOf(row.city).slice(0, 80),
      countryCode: /^[A-Z]{2}$/.test(textOf(row.country_code)) ? textOf(row.country_code) : null,
      address: textOf(row.address).slice(0, 240) || null,
      latitude: numberOrNull(row.latitude),
      longitude: numberOrNull(row.longitude),
      stars: starsOrNull(row.stars),
      imageUrl: image.startsWith("https://") && image.length <= 500 ? image : null,
    });
  }
  const canonicals: CanonicalRecord[] = [];
  for (const item of Array.isArray(input.canonicals) ? input.canonicals : []) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = textOf(row.id);
    const name = textOf(row.name);
    const nameKey = textOf(row.name_key);
    if (!id || !name || !nameKey) continue;
    canonicals.push({
      id,
      name: name.slice(0, 160),
      nameKey: nameKey.slice(0, 180),
      city: textOf(row.city).slice(0, 80),
      cityKey: textOf(row.city_key).slice(0, 80),
      countryCode: /^[A-Z]{2}$/.test(textOf(row.country_code)) ? textOf(row.country_code) : null,
      address: textOf(row.address).slice(0, 240) || null,
      latitude: numberOrNull(row.latitude),
      longitude: numberOrNull(row.longitude),
      stars: starsOrNull(row.stars),
    });
  }
  const links: SupplierLinkRecord[] = [];
  for (const item of Array.isArray(input.links) ? input.links : []) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.provider !== "expedia") continue;
    const providerHotelId = textOf(row.provider_hotel_id);
    const canonicalId = textOf(row.canonical_id);
    const method = textOf(row.method);
    const status = textOf(row.status);
    if (!validPropertyId(providerHotelId) || !canonicalId || !LINK_METHODS.has(method) || !LINK_STATUS.has(status)) continue;
    const confidence = numberOrNull(row.confidence) ?? 0;
    links.push({
      canonicalId,
      provider: "expedia",
      providerHotelId,
      providerName: textOf(row.provider_name).slice(0, 160) || null,
      confidence: Math.min(1, Math.max(0, confidence)),
      method: method as SupplierLinkRecord["method"],
      status: status as SupplierLinkRecord["status"],
    });
  }
  const hotels: CatalogHotel[] = properties.map((row) => ({
    supplier: "expedia",
    id: row.propertyId,
    name: row.name,
    city: row.city,
    countryCode: row.countryCode,
    address: row.address,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    stars: row.stars,
  }));
  return { properties, memory: { canonicals, links, hotels } };
}

function contentOf(row: ExpediaCachedProperty): ExpediaPropertyContent {
  const image = row.imageUrl && row.imageUrl.startsWith("https://") ? row.imageUrl : null;
  return {
    propertyId: row.propertyId,
    name: row.name,
    city: row.city,
    countryCode: row.countryCode ?? null,
    address: row.address ?? null,
    lat: row.latitude ?? null,
    lng: row.longitude ?? null,
    stars: row.stars ?? null,
    image,
    checkInText: null,
    stay: {
      checkinInstructions: "",
      checkinSpecial: "",
      checkout: "",
      fees: "",
      policies: "",
    },
  };
}

function hotelOf(row: ExpediaCachedProperty): CatalogHotel {
  return {
    supplier: "expedia",
    id: row.propertyId,
    name: row.name,
    city: row.city,
    countryCode: row.countryCode ?? null,
    address: row.address ?? null,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    stars: row.stars ?? null,
  };
}

async function readExpediaCatalog(ids: string[]): Promise<ExpediaCatalogSnapshot> {
  if (!ids.length) return { properties: [], memory: emptyMemory() };
  const { createServiceClient } = await import("@/lib/supabase/admin");
  const db = createServiceClient();
  const properties: unknown[] = [];
  const links: unknown[] = [];
  for (const batch of chunkPropertyIds(ids, 100)) {
    const props = await db
      .from("crm_expedia_properties")
      .select("property_id, name, city, country_code, address, latitude, longitude, stars, image_url")
      .in("property_id", batch);
    if (props.error) throw new Error("catalogue");
    properties.push(...((props.data || []) as unknown[]));
    const linked = await db
      .from("crm_hotel_supplier_links")
      .select("canonical_id, provider, provider_hotel_id, provider_name, confidence, method, status")
      .eq("provider", "expedia")
      .in("provider_hotel_id", batch);
    if (linked.error) throw new Error("catalogue");
    links.push(...((linked.data || []) as unknown[]));
  }
  const canonicalIds = [
    ...new Set(
      links
        .map((row) => (row && typeof row === "object" ? (row as { canonical_id?: unknown }).canonical_id : ""))
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    ),
  ];
  const canonicals: unknown[] = [];
  for (const batch of chunkPropertyIds(canonicalIds, 100)) {
    const rows = await db
      .from("crm_hotels_canonical")
      .select("id, name, name_key, city, city_key, country_code, address, latitude, longitude, stars")
      .in("id", batch);
    if (rows.error) throw new Error("catalogue");
    canonicals.push(...((rows.data || []) as unknown[]));
  }
  return snapshotFromExpediaRows({ properties, links, canonicals });
}

type CallOptions = {
  config: ExpediaConfig;
  customerIp: string | null;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  profileId: ExpediaProfileId | null;
};

async function readRapid(
  path: string,
  query: URLSearchParams,
  options: CallOptions
): Promise<{ ok: true; data: unknown } | { ok: false; failure: ExpediaShopFailure }> {
  try {
    const { data } = await eanGet(
      path,
      query,
      {
        signal: options.signal,
        customerIp: options.customerIp,
        fetchImpl: options.fetchImpl,
        journal: !options.fetchImpl,
      },
      options.config
    );
    return { ok: true, data };
  } catch (err) {
    const code = expediaFailureCode(err);
    return { ok: false, failure: failure(options.profileId, code, expediaFailureText(code)) };
  }
}

function pickRegion(regions: { id: string; name: string; type: string; propertyIds: string[] }[], place: string) {
  const cities = regions.filter((region) => region.type === "city" || !region.type);
  const list = cities.length ? cities : regions;
  const needle = foldHotelLabel(place);
  const named = list.find((region) => {
    const name = foldHotelLabel(region.name);
    return Boolean(needle && (name === needle || name.includes(needle) || needle.includes(name)));
  });
  return named || list[0] || null;
}

async function propertyIdsForPlace(
  input: { coords: { lat: number; lng: number }; place: string },
  options: CallOptions
): Promise<{ ok: true; ids: string[] } | { ok: false; failure: ExpediaShopFailure }> {
  const query = new URLSearchParams();
  query.set("language", "fr-FR");
  query.set("include", "details");
  query.set("supply_source", "expedia");
  query.set("type", "city");
  query.set("limit", "5");
  query.set("area", `25,${input.coords.lat.toFixed(5)},${input.coords.lng.toFixed(5)}`);
  const listed = await readRapid("/regions", query, options);
  if (!listed.ok) return listed;
  const picked = pickRegion(parseExpediaRegions(listed.data), input.place);
  if (!picked) return { ok: true, ids: [] };
  let ids = picked.propertyIds.filter(validPropertyId);
  if (!ids.length && validPropertyId(picked.id)) {
    const detail = new URLSearchParams();
    detail.set("language", "fr-FR");
    detail.set("include", "property_ids");
    const full = await readRapid(`/regions/${picked.id}`, detail, options);
    if (!full.ok) return full;
    const parsed = parseExpediaRegions(full.data);
    const row = parsed.find((region) => region.id === picked.id) || parsed[0];
    ids = (row?.propertyIds || []).filter(validPropertyId);
  }
  return { ok: true, ids: [...new Set(ids)].slice(0, EXPEDIA_PROPERTY_BATCH) };
}

function propertyIdOf(property: unknown) {
  if (!property || typeof property !== "object") return "";
  const id = (property as { property_id?: unknown }).property_id;
  return typeof id === "string" && validPropertyId(id) ? id : "";
}

function closed(config: ExpediaConfig): ExpediaShopFailure | null {
  if (config.environment !== "test" || !config.baseUrl.startsWith(TEST_PREFIX)) {
    return failure(
      null,
      "production_fermee",
      "Expedia Rapid reste sur l’environnement de test tant que la clé de production n’est pas en place."
    );
  }
  return null;
}

function ficheMessage(count: number) {
  if (count === 1) return "Un hôtel Expedia n’a pas de fiche en cache.";
  return `${count} hôtels Expedia n’ont pas de fiche en cache.`;
}

function attachCanonical(rates: NormalizedRate[], snapshot: ExpediaCatalogSnapshot) {
  const byId = new Map(snapshot.properties.map((row) => [row.propertyId, row]));
  let memory = snapshot.memory;
  return rates.map((rate) => {
    const row = byId.get(rate.providerHotelId);
    if (!row) return rate;
    const resolved = resolveCanonical("expedia", row.propertyId, memory, hotelOf(row));
    memory = resolved.memory;
    const canonicalId = resolved.resolution.ok ? resolved.resolution.canonical.id : null;
    return {
      ...rate,
      canonicalId,
      hotel: {
        ...rate.hotel,
        name: row.name,
        city: row.city || rate.hotel.city,
        country: row.countryCode || rate.hotel.country,
        address: row.address ?? rate.hotel.address,
        stars: row.stars ?? rate.hotel.stars,
        coords:
          row.latitude != null && row.longitude != null ? { lat: row.latitude, lng: row.longitude } : rate.hotel.coords,
      },
    };
  });
}

async function stayMapFor(ids: string[], call: CallOptions) {
  const query = new URLSearchParams();
  query.set("language", "fr-FR");
  query.set("supply_source", "expedia");
  query.set("include", "details");
  for (const id of ids.slice(0, 250)) query.append("property_id", id);
  try {
    const result = await readRapid("/properties/content", query, call);
    if (!result.ok) return new Map<string, ExpediaPropertyContent["stay"]>();
    return new Map(parseExpediaContent(result.data).map((row) => [row.propertyId, row.stay]));
  } catch {
    return new Map<string, ExpediaPropertyContent["stay"]>();
  }
}

/**
 * Shopping Rapid pour les profils agence (616818, 616819, 616820).
 * Les profils carte client ne sont ni listés ni appelés.
 * Lecture seule : pas de price check, pas de hold, pas de réservation.
 * Désactivé sans EXPEDIA_RAPID_ENABLED. test.ean.com seulement.
 */
export async function searchExpediaCatalog(input: ExpediaCatalogQuery): Promise<ExpediaCatalogResult> {
  const env = input.env || process.env;
  if (!expediaSearchEnabled(env)) {
    return {
      ok: false,
      disabled: true,
      rates: [],
      failures: [failure(null, "disabled", "Expedia Rapid est désactivé.")],
    };
  }
  let config: ExpediaConfig;
  try {
    config = loadExpediaConfig(env);
  } catch {
    return {
      ok: false,
      disabled: true,
      rates: [],
      failures: [failure(null, "disabled", "Expedia Rapid est désactivé.")],
    };
  }
  const blocked = closed(config);
  if (blocked) return { ok: false, disabled: false, rates: [], failures: [blocked] };
  if (!validDay(input.checkIn) || !validDay(input.checkOut) || input.checkIn >= input.checkOut || !validRooms(input.rooms)) {
    return {
      ok: false,
      disabled: false,
      rates: [],
      failures: [failure(null, "recherche_incomplete", "La recherche a besoin d’une destination ou d’hôtels, de dates et d’une occupation.")],
    };
  }

  const timeout = AbortSignal.timeout(input.timeoutMs ?? EXPEDIA_PROFILE_TIMEOUT_MS);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  const call: CallOptions = {
    config,
    customerIp: input.customerIp || null,
    signal,
    fetchImpl: input.fetchImpl,
    profileId: null,
  };
  const explicit = (input.propertyIds || []).map((id) => id.trim()).filter(validPropertyId);
  let propertyIds = [...new Set(explicit)];
  if (!propertyIds.length) {
    if (!input.coords || !Number.isFinite(input.coords.lat) || !Number.isFinite(input.coords.lng)) {
      return {
        ok: false,
        disabled: false,
        rates: [],
        failures: [failure(null, "recherche_incomplete", "La recherche a besoin d’une destination ou d’hôtels, de dates et d’une occupation.")],
      };
    }
    const place = (input.city || input.destination || "").trim();
    const resolved = await propertyIdsForPlace({ coords: input.coords, place }, call);
    if (!resolved.ok) return { ok: false, disabled: false, rates: [], failures: [resolved.failure] };
    propertyIds = resolved.ids;
  }
  if (!propertyIds.length) return { ok: true, disabled: false, rates: [], failures: [] };

  const profiles = agencyShopProfiles(input.profiles);
  if (input.profiles && !profiles.length) {
    return {
      ok: false,
      disabled: false,
      rates: [],
      failures: [failure(null, "profil_refuse", "Les profils carte client ne sont pas ouverts pour l’agence.")],
    };
  }
  if (!profiles.length) {
    return { ok: true, disabled: false, rates: [], failures: [] };
  }

  const chunks = chunkPropertyIds(propertyIds);
  const stayTask = input.withStay ? stayMapFor(propertyIds, call) : Promise.resolve(new Map<string, ExpediaPropertyContent["stay"]>());
  const shops = await Promise.all(
    profiles.map(async (profile) => {
      const results = await Promise.all(
        chunks.map((batch) =>
          readRapid(
            "/properties/availability",
            expediaAvailabilityQuery({
              profile,
              propertyIds: batch,
              checkIn: input.checkIn,
              checkOut: input.checkOut,
              rooms: input.rooms,
              corporate: input.corporate,
            }),
            { ...call, profileId: profile.id }
          )
        )
      );
      const hits: unknown[] = [];
      let profileFailure: ExpediaShopFailure | null = null;
      for (const result of results) {
        if (!result.ok) {
          profileFailure = profileFailure || { ...result.failure, profileId: profile.id };
          continue;
        }
        if (!Array.isArray(result.data)) {
          profileFailure =
            profileFailure ||
            failure(profile.id, "reponse_illisible", "Expedia a renvoyé une réponse illisible.");
          continue;
        }
        hits.push(...result.data);
      }
      return { profileId: profile.id, hits, failure: profileFailure };
    })
  );

  const profileFailures = shops.flatMap((shop) => (shop.failure ? [shop.failure] : []));
  if (!shops.some((shop) => shop.hits.length)) {
    return { ok: shops.some((shop) => !shop.failure), disabled: false, rates: [], failures: profileFailures };
  }

  let snapshot: ExpediaCatalogSnapshot;
  try {
    if (input.catalog) snapshot = { properties: input.catalog.properties, memory: input.catalog.memory || emptyMemory() };
    else if (input.loadCatalog) snapshot = await input.loadCatalog(propertyIds);
    else snapshot = await readExpediaCatalog(propertyIds);
  } catch {
    const failures = profileFailures.slice();
    failures.push(failure(null, "catalogue_indisponible", "Les fiches Expedia ne sont pas lisibles."));
    return { ok: false, disabled: false, rates: [], failures };
  }

  const byId = new Map(snapshot.properties.map((row) => [row.propertyId, row]));
  const stayById = await stayTask;
  const missing = new Set<string>();
  const priced: NormalizedRate[] = [];
  for (const shop of shops) {
    for (const property of shop.hits) {
      const id = propertyIdOf(property);
      if (!id) continue;
      const row = byId.get(id);
      if (!row) {
        missing.add(id);
        continue;
      }
      const cached = contentOf(row);
      const stay = stayById.get(id);
      const content = stay && stayHasCopy(stay) ? { ...cached, stay } : cached;
      for (const rate of normalizeExpediaRates({
        property,
        content,
        rooms: input.rooms,
        now: input.now,
        profileId: shop.profileId,
      })) {
        if (rate.currency !== "EUR" || rate.price.currency !== "EUR") continue;
        priced.push(rate.rateType ? rate : { ...rate, rateType: "standard" });
      }
    }
  }
  const failures = profileFailures.slice();
  if (missing.size) failures.push(failure(null, "fiche_absente", ficheMessage(missing.size)));
  const agencyRates = priced.filter((rate) => rate.rapidProfile === "616818" || rate.rapidProfile === "616819" || rate.rapidProfile === "616820");
  const rates = sortRatesByNet(attachCanonical(dedupeExpediaProfileRates(agencyRates), snapshot));
  const httpOk = shops.some((shop) => !shop.failure);
  return { ok: httpOk, disabled: false, rates, failures };
}
