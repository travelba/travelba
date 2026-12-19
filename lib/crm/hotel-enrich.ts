import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchLePublicHotelJson, hotelCatalogFromLePayload } from "@/lib/crm/hotel-contact";
import { presentationFromLeHotel } from "@/lib/crm/hotel-gallery";
import { isStoredHotelPhoto } from "@/lib/crm/hotel-photos";
import {
  foldHotelLabel,
  hotelMatchToken,
  hotelNameIsOnlyPlace,
  matchHotelLabel,
  supplierIsPrivateRental,
} from "@/lib/crm/hotel-catalog";
import {
  acceptHotelEmail,
  acceptHotelPhone,
  acceptHotelWebsite,
  emptyHotelWebFacts,
  factsFromCatalogueContacts,
  factsFromCatalogueHotel,
  catalogueSearchTokens,
  hotelCacheKey,
  hotelCityKey,
  hotelNameKey,
  hotelSearchIdentity,
  hotelWebGaps,
  verifyChosenHotelPhoto,
  loadOfficialHotelPhotos,
  loadPerplexityHotel,
  mergeHotelWebFacts,
  HOTEL_WEB_REVIEW_REASON,
  officialSiteHost,
  parseHotelWebPayload,
  PERPLEXITY_HOTEL_MODEL,
  pickCatalogueHotel,
  pickRatehawkHotel,
  ratehawkRowAgrees,
  realLeHotelId,
  shouldAutoEnrichHotel,
  type CatalogueContactRow,
  type CatalogueHotelRow,
  type HotelWebFacts,
  type HotelWebItem,
} from "@/lib/crm/hotel-web";
import {
  factsFromHotelProfile,
  factsReadyForProfile,
  hotelPhotoGapReason,
  mergeHotelProfile,
  publicHotelProfile,
  readHotelProfile,
  readHotelProfileById,
  saveHotelProfile,
  splitHotelKey,
  storeHotelPhotoBytes,
  storeHotelPhotos,
  verifyHotelProfile,
  type HotelProfile,
  type HotelProfileContact,
  type HotelProfilePublic,
} from "@/lib/crm/hotel-profile";

export type HotelWebStatus =
  | "complete"
  | "ignore"
  | "cle_absente"
  | "deja_complet"
  | "ville_absente"
  | "introuvable"
  | "pas_hotel"
  | "reponse_invalide";

export type HotelWebRunResult = {
  ok: boolean;
  statut: HotelWebStatus;
  rempli: string[];
  cache: boolean;
  depuis_fiche: boolean;
  modele: string | null;
  message: string;
  fiche: HotelProfilePublic | null;
};

type ItemRow = HotelWebItem & {
  id: string;
  booking_id?: string;
  confirmation_ref?: string | null;
  start_at?: string | null;
  details: Record<string, unknown> | null;
};

type FetchLike = typeof fetch;

function messageFor(statut: HotelWebStatus, filled: string[], depuisFiche: boolean) {
  if (statut === "deja_complet") return "Tous les champs sont déjà renseignés.";
  if (statut === "cle_absente") {
    return filled.length
      ? `Champs complétés : ${filled.join(", ")}. Recherche web non lancée : clé Perplexity absente.`
      : "Recherche non lancée : clé Perplexity absente.";
  }
  if (statut === "ville_absente") return "Indiquez la ville de l’hôtel.";
  if (statut === "introuvable") return "Carte introuvable.";
  if (statut === "pas_hotel") return "Ce n’est pas une carte hôtel.";
  if (statut === "ignore") return "Cette carte a déjà les informations de l’hôtel.";
  if (statut === "reponse_invalide") return "La recherche n’a pas donné d’informations utilisables.";
  if (filled.length && depuisFiche) return `Champs complétés depuis la fiche : ${filled.join(", ")}.`;
  if (filled.length) return `Champs complétés : ${filled.join(", ")}. À vérifier.`;
  return "Aucun champ vide n’a été trouvé.";
}

function result(
  statut: HotelWebStatus,
  filled: string[] = [],
  extra?: Partial<HotelWebRunResult>
): HotelWebRunResult {
  const depuisFiche = extra?.depuis_fiche === true;
  return {
    ok: statut === "complete" || statut === "deja_complet" || statut === "ignore",
    statut,
    rempli: filled,
    cache: extra?.cache === true,
    depuis_fiche: depuisFiche,
    modele: extra?.modele || null,
    fiche: extra?.fiche || null,
    message: extra?.message || messageFor(statut, filled, depuisFiche),
  };
}

async function loadItem(admin: SupabaseClient, itemId: string): Promise<ItemRow | null> {
  const { data, error } = await admin
    .from("crm_booking_items")
    .select("id, booking_id, kind, title, supplier, lifecycle, confirmation_ref, start_at, details")
    .eq("id", itemId)
    .maybeSingle();
  if (error || !data) return null;
  return data as ItemRow;
}

const LITTLE_MESSAGE = "Informations Little Emperors. Aucune recherche web.";
const RATEHAWK_CATALOG_COLUMNS =
  "hid, name, address, region_name, country_code, check_in_time, check_out_time, images";

type LeHotelHit = {
  le_hotel_id: number;
  hotel_name: string;
  city: string;
  country: string;
};

function leHotelHit(row: { le_hotel_id?: unknown; hotel_name?: unknown; city?: unknown; country?: unknown }): LeHotelHit | null {
  const id = typeof row.le_hotel_id === "number" ? row.le_hotel_id : Number(row.le_hotel_id);
  const name = typeof row.hotel_name === "string" ? row.hotel_name.trim() : "";
  if (!Number.isInteger(id) || id <= 0 || !name) return null;
  return {
    le_hotel_id: id,
    hotel_name: name,
    city: typeof row.city === "string" ? row.city : "",
    country: typeof row.country === "string" ? row.country : "",
  };
}

async function listLittleHotels(admin: SupabaseClient, token: string) {
  const rows: LeHotelHit[] = [];
  for (let from = 0; from < 1000; from += 100) {
    const listed = await admin
      .from("crm_le_hotels")
      .select("le_hotel_id, hotel_name, city, country")
      .ilike("hotel_name", `%${token}%`)
      .order("le_hotel_id", { ascending: true })
      .range(from, from + 99);
    if (listed.error || !listed.data) break;
    const batch = listed.data as { le_hotel_id?: unknown; hotel_name?: unknown; city?: unknown; country?: unknown }[];
    for (const row of batch) {
      const hit = leHotelHit(row);
      if (hit) rows.push(hit);
    }
    if (batch.length < 100) break;
  }
  return rows;
}

/** Correspondance souple avec une seule fiche Little Emperors. N’écrit rien. */
export async function littleEmperorsCatalogMatch(admin: SupabaseClient, name: string, city: string, country = "") {
  const token = hotelMatchToken(name, city).replace(/[%_\\]/g, "");
  if (!token || !city) return null;
  const rows = await listLittleHotels(admin, token);
  const match = matchHotelLabel(
    { name, city, country },
    rows.map((row) => ({ ...row, name: row.hotel_name }))
  );
  return match;
}

async function readWebCache(admin: SupabaseClient, key: string, itemId: string): Promise<HotelWebFacts | null> {
  const stored = await admin.from("crm_hotel_web_profiles").select("payload").eq("cache_key", key).maybeSingle();
  if (!stored.error && stored.data?.payload) {
    const parsed = parseHotelWebPayload(stored.data.payload);
    if ("facts" in parsed) return parsed.facts;
  }
  const siblings = await admin
    .from("crm_booking_items")
    .select("id, details")
    .eq("kind", "hotel")
    .contains("details", { web_cache_key: key })
    .limit(5);
  if (siblings.error || !siblings.data) return null;
  for (const row of siblings.data) {
    if (row.id === itemId) continue;
    const details = row.details && typeof row.details === "object" ? (row.details as Record<string, unknown>) : null;
    const parsed = parseHotelWebPayload(details?.web_facts);
    if ("facts" in parsed) return parsed.facts;
  }
  return null;
}

async function writeWebCache(admin: SupabaseClient, key: string, name: string, city: string, facts: HotelWebFacts) {
  const { error } = await admin.from("crm_hotel_web_profiles").upsert({
    cache_key: key,
    hotel_name: name.slice(0, 180),
    city: city.slice(0, 80),
    payload: facts,
    model: PERPLEXITY_HOTEL_MODEL,
    updated_at: new Date().toISOString(),
  });
  if (error) console.warn("[hotel-web] cache non écrit");
}

type RatehawkCatalogRow = CatalogueHotelRow & { hid?: number };

async function listRatehawkHotels(
  admin: SupabaseClient,
  token: string,
  city: string,
  limit: number
): Promise<RatehawkCatalogRow[]> {
  let query = admin.from("crm_ratehawk_hotels").select(RATEHAWK_CATALOG_COLUMNS).ilike("name", `%${token}%`);
  if (city) query = query.ilike("region_name", `%${city}%`);
  const listed = await query.limit(limit);
  return (listed.data || []) as RatehawkCatalogRow[];
}

function absorbRatehawkRows(pool: RatehawkCatalogRow[], rows: RatehawkCatalogRow[]) {
  const seen = new Set(pool.map((row) => Number(row.hid) || 0).filter((hid) => hid > 0));
  for (const row of rows) {
    const hid = Number(row.hid) || 0;
    if (hid > 0 && seen.has(hid)) continue;
    if (hid > 0) seen.add(hid);
    pool.push(row);
  }
}

async function findRatehawkHotel(admin: SupabaseClient, name: string, city: string, country: string) {
  const tokens = catalogueSearchTokens(name, city);
  if (!tokens.length) return null;
  const pool: RatehawkCatalogRow[] = [];
  if (city) {
    for (const token of tokens) {
      absorbRatehawkRows(pool, await listRatehawkHotels(admin, token, city, 40));
      const hit = pickRatehawkHotel(pool, name, city, country);
      if (hit) return hit;
    }
  }
  for (const token of tokens) {
    absorbRatehawkRows(pool, await listRatehawkHotels(admin, token, "", 80));
    const hit = pickRatehawkHotel(pool, name, city, country);
    if (hit) return hit;
  }
  return pickRatehawkHotel(pool, name, city, country);
}

async function catalogueFacts(admin: SupabaseClient, item: ItemRow, name: string, city: string) {
  const details = item.details || {};
  let hotel: CatalogueHotelRow | null = null;
  const hid = Number(details.hid);
  if (Number.isInteger(hid) && hid > 0) {
    const byId = await admin
      .from("crm_ratehawk_hotels")
      .select(RATEHAWK_CATALOG_COLUMNS)
      .eq("hid", hid)
      .maybeSingle();
    const row = byId.data as CatalogueHotelRow | null;
    if (row && ratehawkRowAgrees(name, row.name || "")) hotel = row;
  }
  if (!hotel) hotel = await findRatehawkHotel(admin, name, city, countryOf(details));
  const matchedHid = hotel && typeof (hotel as { hid?: unknown }).hid === "number" ? (hotel as { hid: number }).hid : 0;
  if (hotel && matchedHid > 0 && !Array.isArray(hotel.images)) {
    const photo = await admin.from("crm_ratehawk_hotels").select("images").eq("hid", matchedHid).maybeSingle();
    if (photo.data && "images" in photo.data) hotel.images = photo.data.images;
  }
  return {
    hotel: factsFromCatalogueHotel(hotel),
    contacts: null as HotelWebFacts | null,
  };
}

async function searchCity(admin: SupabaseClient, item: ItemRow, name: string, city: string) {
  if (city) return city;
  const hid = Number(item.details?.hid);
  if (!Number.isInteger(hid) || hid <= 0) return "";
  const byId = await admin.from("crm_ratehawk_hotels").select("name, region_name").eq("hid", hid).maybeSingle();
  const row = byId.data as { name?: string | null; region_name?: string | null } | null;
  if (!row || !ratehawkRowAgrees(name, row.name || "")) return "";
  return typeof row.region_name === "string" ? row.region_name.trim() : "";
}

function countryOf(details: Record<string, unknown> | null | undefined) {
  const value = details?.country;
  return typeof value === "string" ? value.trim() : "";
}

async function rememberProfile(
  admin: SupabaseClient,
  current: HotelProfile | null,
  facts: HotelWebFacts,
  input: { name: string; city: string; country: string; searched: boolean; key?: string; fetchImpl?: FetchLike; supabaseUrl?: string }
) {
  const parts = splitHotelKey(input.key || hotelCacheKey(input.name, input.city));
  if (!parts) return current;
  let storedPhotos = current?.photos || [];
  if (!storedPhotos.length && facts.photos.length) {
    storedPhotos = await storeHotelPhotos(facts.photos, parts.name_key, parts.city_key, {
      admin,
      fetchImpl: input.fetchImpl,
      supabaseUrl: input.supabaseUrl,
    });
  }
  const ready = factsReadyForProfile(facts, storedPhotos);
  const next = mergeHotelProfile(current, ready, {
    name: input.name,
    city: input.city,
    country: input.country,
    searched: input.searched,
    key: input.key,
  });
  if (storedPhotos.length && !next.photos.length) next.photos = storedPhotos;
  await saveHotelProfile(admin, next);
  const saved = await readHotelProfile(admin, parts.name_key, parts.city_key);
  return saved || next;
}

function profileHasStoredPhoto(profile: HotelProfile) {
  return profile.photos.some((photo) => isStoredHotelPhoto(photo.url));
}

function cardPhotosFromProfile(photos: HotelProfile["photos"]) {
  return photos
    .filter((photo) => isStoredHotelPhoto(photo.url))
    .slice(0, 8)
    .map((photo) => ({
      url: photo.url,
      thumb: photo.url,
      caption: photo.caption,
      kind: "hotel" as const,
    }));
}

/**
 * Photos manquantes : catalogue ou fournisseur par identifiant, puis la page du site officiel.
 * Seules les images déposées dans le bucket restent. Le statut de la fiche ne change pas.
 */
async function fillMissingProfilePhotos(
  admin: SupabaseClient,
  profile: HotelProfile | null,
  opts?: {
    catalogue?: HotelWebFacts | null;
    fetchImpl?: FetchLike;
    supabaseUrl?: string;
    /** Remplace les photos déjà là. Les images sous le seuil ne sont pas reprises. */
    replace?: boolean;
  }
) {
  if (!profile || (!opts?.replace && profileHasStoredPhoto(profile))) return profile;
  const fetchImpl = opts?.fetchImpl;
  const catalogue = (opts?.catalogue?.photos || []).map((photo) => ({
    url: photo.url,
    caption: photo.caption,
    source: photo.source || ("fournisseur" as const),
  }));
  let stored = catalogue.length
    ? await storeHotelPhotos(catalogue, profile.name_key, profile.city_key, {
        admin,
        fetchImpl,
        supabaseUrl: opts?.supabaseUrl,
      })
    : [];
  if (!stored.length && profile.website) {
    const page = await loadOfficialHotelPhotos(profile.website, fetchImpl || fetch);
    if (page.length) {
      stored = await storeHotelPhotos(
        page.map((photo) => ({ url: photo.url, caption: photo.caption, source: "site" as const })),
        profile.name_key,
        profile.city_key,
        { admin, fetchImpl, supabaseUrl: opts?.supabaseUrl }
      );
    }
  }
  if (!stored.length) return profile;
  const next = { ...profile, photos: stored };
  await saveHotelProfile(admin, next);
  return (await readHotelProfile(admin, profile.name_key, profile.city_key)) || next;
}

function unwrapLeHotel(payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const row = payload as Record<string, unknown>;
  const data = row.data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const nested = data as Record<string, unknown>;
    if ("name" in nested || "images_gallery" in nested || "description" in nested) return nested;
  }
  return row;
}

function usableDescription(value: unknown) {
  const description = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (description.length < 40 || description.length > 700) return null;
  if (/https?:|<|>/.test(description)) return null;
  if (!description.includes(" ")) return null;
  return description;
}

function roomNamesOf(details: Record<string, unknown>) {
  const names: string[] = [];
  if (typeof details.room === "string" && details.room.trim()) names.push(details.room.trim());
  const rooms = Array.isArray(details.rooms) ? details.rooms : [];
  for (const room of rooms) {
    if (!room || typeof room !== "object") continue;
    const row = room as { type?: unknown; room?: unknown };
    const type = typeof row.type === "string" ? row.type.trim() : "";
    const label = typeof row.room === "string" ? row.room.trim() : "";
    if (type) names.push(type);
    else if (label) names.push(label);
  }
  return names;
}

function cardHasPhotos(details: Record<string, unknown>) {
  const raw = details.photos;
  return Array.isArray(raw) && raw.length > 0;
}

async function resolveLittleHotel(admin: SupabaseClient, item: ItemRow, name: string, city: string) {
  const known = realLeHotelId(item.details);
  if (known) {
    const byId = await admin
      .from("crm_le_hotels")
      .select("le_hotel_id, hotel_name, city, country")
      .eq("le_hotel_id", Number(known))
      .maybeSingle();
    const hit = byId.data ? leHotelHit(byId.data as { le_hotel_id?: unknown; hotel_name?: unknown }) : null;
    if (hit) return hit;
    return {
      le_hotel_id: Number(known),
      hotel_name: name,
      city,
      country: countryOf(item.details),
    } satisfies LeHotelHit;
  }
  if (!name || !city) return null;
  return littleEmperorsCatalogMatch(admin, name, city, countryOf(item.details));
}

/**
 * Reprend contacts, photos et description Little Emperors.
 * N’appelle pas Perplexity et n’écrit pas `le_hotel_id` s’il n’était pas déjà sur la carte.
 */
async function applyLittleHotel(
  admin: SupabaseClient,
  item: ItemRow,
  hotel: LeHotelHit,
  fetchImpl?: FetchLike,
  replacePhotos = false,
  supabaseUrl?: string
): Promise<HotelWebRunResult> {
  const people = await admin
    .from("crm_hotel_contacts")
    .select("contact_type, email, phone")
    .eq("le_hotel_id", hotel.le_hotel_id);
  const stored = ((people.data || []) as CatalogueContactRow[]).map((row) => ({
    contact_type: row.contact_type,
    email: row.email,
    phone: row.phone,
  }));
  let payload: unknown = null;
  try {
    payload = await fetchLePublicHotelJson(hotel.le_hotel_id, fetchImpl);
  } catch {
    payload = null;
  }
  const body = unwrapLeHotel(payload);
  const catalog = body ? hotelCatalogFromLePayload(body) : null;
  const fromPayload = (catalog?.contacts || []).map((person) => ({
    contact_type: person.type,
    email: person.email,
    phone: person.phone,
  }));
  const contactFacts = factsFromCatalogueContacts([...stored, ...fromPayload], hotel.hotel_name, hotel.city);
  const presentation = body ? presentationFromLeHotel(body, roomNamesOf(item.details || {})) : null;
  const facts = emptyHotelWebFacts();
  if (contactFacts) {
    facts.reception = contactFacts.reception;
    facts.reservations = contactFacts.reservations;
    facts.concierge = contactFacts.concierge;
  }
  facts.description = usableDescription(body?.description);
  facts.address = presentation?.address || null;
  facts.check_in_time = presentation?.check_in_time || null;
  facts.check_out_time = presentation?.check_out_time || null;
  facts.website = acceptHotelWebsite(body?.website) || null;
  let details = { ...(item.details || {}) };
  const merged = mergeHotelWebFacts(details, facts, { markReview: false });
  details = merged.details;
  const filled = [...merged.filled];
  let changed = merged.changed;
  if ((replacePhotos || !cardHasPhotos(details)) && presentation?.photos.length) {
    const nameKey = hotelNameKey(hotel.hotel_name);
    const cityKey = hotelCityKey(hotel.city);
    const report = { small: 0 };
    const stored =
      nameKey && cityKey
        ? await storeHotelPhotos(
            presentation.photos.map((photo) => ({ url: photo.url, caption: photo.caption, source: "fournisseur" as const })),
            nameKey,
            cityKey,
            { admin, fetchImpl, report, supabaseUrl }
          )
        : [];
    if (stored.length) {
      details.photos = cardPhotosFromProfile(stored);
      if (!filled.includes("photos")) filled.push("photos");
      changed = true;
      const current = await readHotelProfile(admin, nameKey, cityKey);
      if (current) await saveHotelProfile(admin, { ...current, photos: stored });
    } else if (!cardHasPhotos(details) && report.small === 0) {
      details.photos = presentation.photos;
      if (!filled.includes("photos")) filled.push("photos");
      changed = true;
    }
  }
  if (changed) await admin.from("crm_booking_items").update({ details }).eq("id", item.id);
  return result(filled.length ? "complete" : "ignore", filled, { message: LITTLE_MESSAGE });
}

/**
 * Complète une carte hôtel. N’écrit que `details` : la visibilité reste celle de la carte.
 * Little Emperors d’abord (identifiant ou correspondance). Sinon la fiche, puis Perplexity.
 * Aucun e-mail n’est envoyé.
 */
export async function runHotelEnrichment(
  admin: SupabaseClient,
  itemId: string,
  opts?: {
    force?: boolean;
    nomSeul?: boolean;
    forcePhotos?: boolean;
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
  }
): Promise<HotelWebRunResult> {
  const item = await loadItem(admin, itemId);
  if (!item) return result("introuvable");
  if (item.kind !== "hotel") return result("pas_hotel");
  if (item.lifecycle === "cancelled" || item.lifecycle === "superseded") return result("ignore");
  const identity = hotelSearchIdentity(item);
  const name = identity.name;
  const cityHint = await searchCity(admin, item, name, identity.city);
  const little = await resolveLittleHotel(admin, item, name, cityHint || identity.city);
  if (little) {
    return applyLittleHotel(
      admin,
      item,
      little,
      opts?.fetchImpl,
      opts?.forcePhotos === true,
      opts?.env?.NEXT_PUBLIC_SUPABASE_URL
    );
  }
  const nameOnly = Boolean(opts?.nomSeul) && !cityHint;
  if (!opts?.force && !nameOnly && !shouldAutoEnrichHotel(item)) {
    if (!hotelWebGaps(item.details).length) return result("deja_complet");
    return result("ville_absente");
  }
  const city = cityHint;
  const named = hotelNameKey(name);
  const key = identity.key || hotelCacheKey(name, city) || (nameOnly && named ? `${named}|sans-ville` : "");
  if (!name || !key || (!city && !nameOnly)) return result("ville_absente");
  const photosOnly = opts?.forcePhotos === true && !hotelWebGaps(item.details).length;
  if (!hotelWebGaps(item.details).length && !photosOnly) return result("deja_complet");

  const parts = splitHotelKey(key);
  const catalogue = await catalogueFacts(admin, item, name, city);

  let profile = parts ? await readHotelProfile(admin, parts.name_key, parts.city_key) : null;
  let profileFacts = factsFromHotelProfile(profile);
  const preview = [catalogue.hotel, catalogue.contacts, profileFacts].reduce<Record<string, unknown>>(
    (details, facts) => (facts ? mergeHotelWebFacts(details, facts, { markReview: false }).details : details),
    { ...(item.details || {}) }
  );

  let fromCache = false;
  let fromProfile = Boolean(profileFacts);
  let webFacts: HotelWebFacts | null = null;
  let model: string | null = null;
  let webError: "cle_absente" | "reponse_invalide" | null = null;
  const gapsAfterProfile = hotelWebGaps(preview);
  if (!photosOnly && (opts?.force || gapsAfterProfile.length)) {
    if (!opts?.force) {
      webFacts = await readWebCache(admin, key, itemId);
      fromCache = Boolean(webFacts);
    }
    if (!webFacts) {
      const loaded = await loadPerplexityHotel(name, city, { env: opts?.env, fetchImpl: opts?.fetchImpl });
      if ("error" in loaded) webError = loaded.error === "cle_absente" ? "cle_absente" : "reponse_invalide";
      else {
        webFacts = loaded.facts;
        model = loaded.model;
        await writeWebCache(admin, key, name, city, loaded.facts);
      }
    }
  }

  if (webFacts) {
    profile = await rememberProfile(admin, profile, webFacts, {
      name,
      city,
      country: countryOf(item.details),
      searched: !fromCache,
      key,
      fetchImpl: opts?.fetchImpl,
      supabaseUrl: opts?.env?.NEXT_PUBLIC_SUPABASE_URL,
    });
    profileFacts = factsFromHotelProfile(profile) || profileFacts;
    if (profile) fromProfile = true;
  } else if (profile && profileFacts && !fromCache) {
    fromProfile = true;
  }

  profile = await fillMissingProfilePhotos(admin, profile, {
    catalogue: catalogue.hotel,
    fetchImpl: opts?.fetchImpl,
    supabaseUrl: opts?.env?.NEXT_PUBLIC_SUPABASE_URL,
    replace: opts?.forcePhotos === true,
  });
  profileFacts = factsFromHotelProfile(profile) || profileFacts;

  const fresh = await loadItem(admin, itemId);
  if (!fresh) return result("introuvable");
  let details = { ...(fresh.details || {}) };
  const filled: string[] = [];
  let changed = false;
  const apply = (facts: HotelWebFacts | null, mode: { review?: boolean; remember?: boolean }) => {
    if (!facts) return;
    const merged = mergeHotelWebFacts(details, facts, {
      markReview: mode.review === true && profile?.status !== "verified",
      cacheKey: key,
      model: mode.remember ? model || PERPLEXITY_HOTEL_MODEL : undefined,
      remember: mode.remember === true,
      confirmationRef: fresh.confirmation_ref,
      startAt: fresh.start_at,
      title: fresh.title,
    });
    details = merged.details;
    changed = changed || merged.changed;
    for (const label of merged.filled) if (!filled.includes(label)) filled.push(label);
  };
  apply(catalogue.hotel ? { ...catalogue.hotel, photos: [] } : null, {});
  apply(catalogue.contacts, {});
  apply(profileFacts, { review: profile?.status !== "verified", remember: Boolean(webFacts) && !fromCache });
  if (profile) {
    if (details.hotel_profile_key !== key || details.hotel_profile_status !== profile.status) {
      details.hotel_profile_key = key;
      details.hotel_profile_status = profile.status;
      changed = true;
    }
  }
  if (opts?.forcePhotos && profile?.photos.length) {
    details.photos = cardPhotosFromProfile(profile.photos);
    changed = true;
    if (!filled.includes("photos")) filled.push("photos");
  }
  if (changed) await admin.from("crm_booking_items").update({ details }).eq("id", itemId);
  const fiche = profile ? publicHotelProfile(profile) : null;
  if (webError && !webFacts && !profileFacts) return result(webError, filled, { fiche });
  const usedProfileOnly = fromProfile && !webFacts;
  return result(filled.length ? "complete" : "deja_complet", filled, {
    cache: fromCache,
    depuis_fiche: usedProfileOnly,
    modele: model || (fromCache ? PERPLEXITY_HOTEL_MODEL : null),
    fiche,
  });
}

/** Recopie la fiche sur les champs vides. Ne lance pas de recherche et n’envoie rien. */
export async function fillCardFromProfile(
  admin: SupabaseClient,
  itemId: string,
  sourceKey?: string
): Promise<HotelWebRunResult> {
  const item = await loadItem(admin, itemId);
  if (!item) return result("introuvable");
  if (item.kind !== "hotel") return result("pas_hotel");
  const identity = hotelSearchIdentity(item);
  const key = sourceKey || identity.key;
  const parts = splitHotelKey(key);
  if (!parts) return result("ville_absente");
  const profile = await readHotelProfile(admin, parts.name_key, parts.city_key);
  const facts = factsFromHotelProfile(profile);
  if (!profile || !facts) return result("deja_complet", [], { message: "Pas de fiche pour cet hôtel." });
  const merged = mergeHotelWebFacts(item.details, facts, {
    markReview: profile.status !== "verified",
    cacheKey: key,
    confirmationRef: item.confirmation_ref,
    startAt: item.start_at,
    title: item.title,
  });
  const details = merged.details;
  details.hotel_profile_key = key;
  details.hotel_profile_status = profile.status;
  const changed = merged.changed || item.details?.hotel_profile_status !== profile.status;
  if (changed) await admin.from("crm_booking_items").update({ details }).eq("id", itemId);
  return result(merged.filled.length ? "complete" : "deja_complet", merged.filled, {
    depuis_fiche: true,
    fiche: publicHotelProfile(profile),
  });
}

export type HotelBackfillCard = {
  id: string;
  kind?: string | null;
  title?: string | null;
  supplier?: string | null;
  lifecycle?: string | null;
  details?: Record<string, unknown> | null;
};

type BackfillGroup = {
  key: string;
  name: string;
  city: string;
  ids: string[];
  gaps: string[];
  nameKey: string;
  sites: Set<string>;
  addresses: Set<string>;
  ville_absente: boolean;
};

function hostOf(value: unknown) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  const official = officialSiteHost(raw);
  if (official) return official;
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    return url.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

function addressAnchor(value: unknown) {
  const folded = foldHotelLabel(typeof value === "string" ? value : "");
  return folded.length >= 8 ? folded : "";
}

function sharesAnchor(left: BackfillGroup, right: BackfillGroup) {
  if (!left.nameKey || left.nameKey !== right.nameKey) return false;
  for (const site of left.sites) if (site && right.sites.has(site)) return true;
  for (const address of left.addresses) if (address && right.addresses.has(address)) return true;
  return false;
}

function mergeBackfillGroups(groups: BackfillGroup[]) {
  const parent = groups.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index])));
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      if (sharesAnchor(groups[i], groups[j])) parent[find(j)] = find(i);
    }
  }
  const merged = new Map<number, BackfillGroup>();
  for (let i = 0; i < groups.length; i++) {
    const root = find(i);
    const group = groups[i];
    const current = merged.get(root);
    if (!current) {
      merged.set(root, {
        ...group,
        ids: [...group.ids],
        gaps: [...group.gaps],
        sites: new Set(group.sites),
        addresses: new Set(group.addresses),
      });
      continue;
    }
    for (const id of group.ids) if (!current.ids.includes(id)) current.ids.push(id);
    for (const gap of group.gaps) if (!current.gaps.includes(gap)) current.gaps.push(gap);
    for (const site of group.sites) if (site) current.sites.add(site);
    for (const address of group.addresses) if (address) current.addresses.add(address);
    if (group.city && !current.city) {
      current.city = group.city;
      current.key = group.key;
    }
    if (!group.ville_absente) current.ville_absente = false;
  }
  return [...merged.values()].map(({ key, name, city, ids, gaps, ville_absente }) => ({
    key,
    name,
    city,
    ids,
    gaps,
    ville_absente,
  }));
}

/** Ligne du script de rattrapage. Une carte sans ville est dite, pas passée sous silence. */
export function hotelBackfillLine(group: { name: string; city: string; ids: string[]; gaps: string[]; ville_absente?: boolean }) {
  const where = group.ville_absente ? "ville absente, recherche par le nom" : group.city;
  const cards = `${group.ids.length} carte${group.ids.length > 1 ? "s" : ""}`;
  return `${group.name} · ${where} · ${cards} · ${group.gaps.join(", ") || "complet"}`;
}

/**
 * Cartes actives à rechercher : hors Little Emperors, hors ville ou pays seuls,
 * hors Airbnb et location de villa. Une carte sans ville reste, signalée, pour une recherche au nom.
 * Même hôtel, autre ville : une ligne si le site ou l’adresse est le même.
 */
export function planHotelBackfill(
  cards: HotelBackfillCard[],
  leRows: { hotel_name?: string | null; city?: string | null; country?: string | null }[]
) {
  const catalogue = leRows.map((row) => ({
    name: row.hotel_name,
    city: row.city,
    country: row.country,
  }));
  const groups: BackfillGroup[] = [];
  const byKey = new Map<string, BackfillGroup>();
  for (const card of cards) {
    if (card.lifecycle === "cancelled" || card.lifecycle === "superseded") continue;
    if (realLeHotelId(card.details)) continue;
    if (supplierIsPrivateRental(card.supplier)) continue;
    const identity = hotelSearchIdentity(card);
    const named = hotelNameKey(identity.name);
    if (!named) continue;
    const key = identity.key || `${named}|sans-ville`;
    if (hotelNameIsOnlyPlace(identity.name, identity.city)) continue;
    const country = countryOf(card.details);
    if (pickCatalogueHotel(catalogue, identity.name, identity.city, { loose: true, country })) continue;
    const gaps = hotelWebGaps(card.details);
    const site = hostOf(card.details?.website);
    const address = addressAnchor(card.details?.address);
    const current = byKey.get(key);
    if (!current) {
      const created: BackfillGroup = {
        key,
        name: identity.name,
        city: identity.city,
        ids: [card.id],
        gaps,
        nameKey: named,
        sites: new Set(site ? [site] : []),
        addresses: new Set(address ? [address] : []),
        ville_absente: !identity.key,
      };
      byKey.set(key, created);
      groups.push(created);
      continue;
    }
    current.ids.push(card.id);
    for (const gap of gaps) if (!current.gaps.includes(gap)) current.gaps.push(gap);
    if (site) current.sites.add(site);
    if (address) current.addresses.add(address);
    if (identity.city && !current.city) {
      current.city = identity.city;
      current.key = key;
    }
    if (identity.key) current.ville_absente = false;
  }
  return mergeBackfillGroups(groups);
}

export async function lireFicheHotel(admin: SupabaseClient, input: Record<string, unknown>) {
  let name = typeof input.nom === "string" ? input.nom.trim() : "";
  let city = typeof input.ville === "string" ? input.ville.trim() : "";
  const carteId = typeof input.carte_id === "string" ? input.carte_id.trim() : "";
  if (carteId) {
    const item = await loadItem(admin, carteId);
    if (!item || item.kind !== "hotel") return { fiche: null, message: "Carte hôtel introuvable." };
    const identity = hotelSearchIdentity(item);
    name = name || identity.name;
    city = city || identity.city;
  }
  const parts = splitHotelKey(hotelCacheKey(name, city));
  if (!parts) return { fiche: null, message: "Nom et ville requis." };
  const profile = await readHotelProfile(admin, parts.name_key, parts.city_key);
  if (!profile) return { fiche: null, message: "Pas de fiche pour cet hôtel." };
  return {
    fiche: publicHotelProfile(profile),
    message:
      profile.status === "verified"
        ? "Fiche vérifiée."
        : "Fiche à vérifier. Aucun message n’est envoyé.",
  };
}

const HOTEL_CONTACT_ROLES = ["reception", "reservations", "concierge"] as const;
type HotelContactRole = (typeof HOTEL_CONTACT_ROLES)[number];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function inputText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function contactRole(value: string): HotelContactRole | null {
  const key = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  if (key === "reception" || key === "front" || key === "front desk") return "reception";
  if (key.startsWith("reserv")) return "reservations";
  if (key === "concierge") return "concierge";
  return null;
}

/** Même écriture que le bouton Valider : statut vérifié, visibilité de la carte inchangée. */
async function stampVerifiedHotelCard(
  admin: SupabaseClient,
  item: ItemRow,
  profileKey: string,
  photos: HotelProfile["photos"] = []
) {
  const details: Record<string, unknown> = {
    ...(item.details || {}),
    hotel_profile_key: profileKey,
    hotel_profile_status: "verified",
  };
  if (!cardHasPhotos(details)) {
    const copied = cardPhotosFromProfile(photos);
    if (copied.length) details.photos = copied;
  }
  if (details.review_reason === HOTEL_WEB_REVIEW_REASON) {
    delete details.needs_review;
    delete details.review_reason;
    delete details.review_findings;
  }
  await admin.from("crm_booking_items").update({ details }).eq("id", item.id);
}

/** Passe la fiche en vérifiée. Ne change pas la visibilité de la carte et n’envoie rien. */
export async function validerFicheHotel(
  admin: SupabaseClient,
  itemId: string,
  opts?: { fetchImpl?: FetchLike; supabaseUrl?: string }
) {
  const item = await loadItem(admin, itemId);
  if (!item || item.kind !== "hotel") return { ok: false as const, message: "Carte hôtel introuvable." };
  const identity = hotelSearchIdentity(item);
  const parts = splitHotelKey(identity.key);
  if (!parts) return { ok: false as const, message: "Indiquez la ville de l’hôtel." };
  let profile = await readHotelProfile(admin, parts.name_key, parts.city_key);
  if (!profile) return { ok: false as const, message: "Pas de fiche à valider." };
  const catalogue = await catalogueFacts(admin, item, identity.name, identity.city || profile.city);
  profile =
    (await fillMissingProfilePhotos(admin, profile, {
      catalogue: catalogue.hotel,
      fetchImpl: opts?.fetchImpl,
      supabaseUrl: opts?.supabaseUrl,
    })) || profile;
  const next = verifyHotelProfile(profile);
  await saveHotelProfile(admin, next);
  await stampVerifiedHotelCard(admin, item, identity.key, next.photos);
  const notice = hotelValidationNotice(next);
  return {
    ok: true as const,
    fiche: publicHotelProfile(next),
    avertissement: notice.avertissement,
    message: notice.message,
  };
}

/** La validation rattache les photos. Sans photo, l’agent voit l’avertissement. */
export function hotelValidationNotice(profile: HotelProfile) {
  const gap = hotelPhotoGapReason(profile);
  if (!gap) {
    return {
      avertissement: null as string | null,
      message: "Fiche validée. Aucun message n’est envoyé. La visibilité de la carte ne change pas.",
    };
  }
  return {
    avertissement: gap,
    message: `Fiche validée, sans photo. ${gap} Aucun message n’est envoyé. La visibilité de la carte ne change pas.`,
  };
}

type ContactPatch = { email?: string; phone?: string };

function contactPatches(input: Record<string, unknown>): { error: string } | Partial<Record<HotelContactRole, ContactPatch>> {
  const raw = input.contacts;
  if (raw == null) return {};
  const entries: { role: string; email?: unknown; telephone?: unknown; phone?: unknown }[] = [];
  if (Array.isArray(raw)) {
    for (const row of raw) {
      if (!row || typeof row !== "object") return { error: "Contact illisible." };
      const record = row as { role?: unknown; email?: unknown; telephone?: unknown; phone?: unknown };
      entries.push({
        role: inputText(record.role),
        email: record.email,
        telephone: record.telephone,
        phone: record.phone,
      });
    }
  } else if (typeof raw === "object") {
    for (const [role, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!value || typeof value !== "object") return { error: "Contact illisible." };
      const record = value as { email?: unknown; telephone?: unknown; phone?: unknown };
      entries.push({ role, email: record.email, telephone: record.telephone, phone: record.phone });
    }
  } else {
    return { error: "Contacts illisibles." };
  }
  const patches: Partial<Record<HotelContactRole, ContactPatch>> = {};
  for (const entry of entries) {
    const role = contactRole(entry.role);
    if (!role) return { error: "Rôle inconnu. Réception, réservations ou concierge." };
    const patch: ContactPatch = { ...patches[role] };
    if (entry.email != null && inputText(entry.email)) {
      const email = acceptHotelEmail(entry.email);
      if (!email) return { error: "E-mail invalide." };
      patch.email = email;
    }
    const phoneRaw = entry.telephone ?? entry.phone;
    if (phoneRaw != null && inputText(phoneRaw)) {
      const phone = acceptHotelPhone(phoneRaw);
      if (!phone) return { error: "Téléphone invalide." };
      patch.phone = phone;
    }
    if (patch.email || patch.phone) patches[role] = patch;
  }
  return patches;
}

function applyContact(current: HotelProfileContact, patch: ContactPatch): HotelProfileContact {
  const email = patch.email ?? current.email;
  const phone = patch.phone ?? current.phone;
  const emailChanged = patch.email != null && patch.email !== current.email;
  return {
    email,
    phone,
    email_status: email ? (emailChanged ? "a_verifier" : current.email_status || "a_verifier") : null,
  };
}

async function resolveBookingId(admin: SupabaseClient, input: Record<string, unknown>) {
  const dossier = inputText(input.dossier_id);
  const reference = inputText(input.reference);
  if (dossier && UUID.test(dossier)) return { id: dossier, error: "" };
  const value = reference || dossier;
  if (!value) return { id: "", error: "" };
  const column = reference ? "reference" : "id";
  const { data, error } = await admin.from("crm_bookings").select("id").eq(column, value).limit(2);
  if (error) return { id: "", error: "Dossier introuvable." };
  const rows = (data || []) as { id?: string }[];
  if (rows.length > 1) return { id: "", error: "Plusieurs dossiers portent cette référence. Indiquez l’identifiant." };
  if (!rows.length || !rows[0]?.id) return { id: "", error: "Dossier introuvable." };
  return { id: rows[0].id, error: "" };
}

/**
 * Corrige les contacts de la fiche réutilisable, par rôle, et peut la passer en vérifiée.
 * Mêmes contrôles que le bouton Valider : la visibilité de la carte ne change pas, rien n’est envoyé.
 */
export async function corrigerFicheHotel(admin: SupabaseClient, input: Record<string, unknown>) {
  const valider = input.valider === true;
  if (input.valider != null && input.valider !== true && input.valider !== false) {
    return { ok: false as const, message: "valider est vrai ou faux." };
  }
  const patches = contactPatches(input);
  if ("error" in patches) return { ok: false as const, message: patches.error };
  const pays = inputText(input.pays).slice(0, 80);
  if ("pays" in input && input.pays != null && input.pays !== "" && !pays) {
    return { ok: false as const, message: "Pays vide." };
  }
  const hasContact = HOTEL_CONTACT_ROLES.some((role) => patches[role]);
  if (!hasContact && !valider && !pays) return { ok: false as const, message: "Rien à modifier." };

  const ficheId = inputText(input.fiche_id);
  const carteId = inputText(input.carte_id);
  const booking = await resolveBookingId(admin, input);
  if (booking.error) return { ok: false as const, message: booking.error };

  let item: ItemRow | null = null;
  if (carteId) {
    item = await loadItem(admin, carteId);
    if (!item || item.kind !== "hotel") return { ok: false as const, message: "Carte hôtel introuvable." };
    if (booking.id && item.booking_id && item.booking_id !== booking.id) {
      return { ok: false as const, message: "Cet hôtel n’est pas sur le dossier." };
    }
  } else if (!ficheId && booking.id) {
    const hotelName = inputText(input.hotel).toLocaleLowerCase("fr");
    const { data, error } = await admin
      .from("crm_booking_items")
      .select("id, booking_id, kind, title, supplier, lifecycle, details")
      .eq("booking_id", booking.id)
      .eq("kind", "hotel")
      .limit(20);
    if (error) return { ok: false as const, message: "Carte hôtel introuvable." };
    let hotels = ((data || []) as ItemRow[]).filter((row) => row.kind === "hotel");
    if (hotelName) {
      hotels = hotels.filter((row) => hotelSearchIdentity(row).name.toLocaleLowerCase("fr").includes(hotelName));
    }
    if (!hotels.length) return { ok: false as const, message: "Cet hôtel n’est pas sur le dossier." };
    if (hotels.length > 1) return { ok: false as const, message: "Plusieurs hôtels. Indiquez la carte." };
    item = hotels[0];
  }

  let profile: HotelProfile | null = null;
  let profileKey = "";
  if (ficheId) {
    profile = await readHotelProfileById(admin, ficheId);
    if (!profile) return { ok: false as const, message: valider ? "Pas de fiche à valider." : "Pas de fiche pour cet hôtel." };
    profileKey = `${profile.name_key}|${profile.city_key}`;
  }
  if (item) {
    const identity = hotelSearchIdentity(item);
    const parts = splitHotelKey(identity.key);
    if (!parts) return { ok: false as const, message: "Indiquez la ville de l’hôtel." };
    const fromCard = await readHotelProfile(admin, parts.name_key, parts.city_key);
    if (profile && (profile.name_key !== parts.name_key || profile.city_key !== parts.city_key)) {
      return { ok: false as const, message: "Cette carte ne correspond pas à cette fiche." };
    }
    profile = fromCard || profile;
    profileKey = identity.key;
  }
  if (!profile) return { ok: false as const, message: valider ? "Pas de fiche à valider." : "Pas de fiche pour cet hôtel." };

  const contacts = {
    reception: { ...profile.contacts.reception },
    reservations: { ...profile.contacts.reservations },
    concierge: { ...profile.contacts.concierge },
  };
  let emailChanged = false;
  for (const role of HOTEL_CONTACT_ROLES) {
    const patch = patches[role];
    if (!patch) continue;
    const before = contacts[role].email;
    contacts[role] = applyContact(contacts[role], patch);
    if (contacts[role].email !== before) emailChanged = true;
  }
  let next: HotelProfile = { ...profile, contacts, ...(pays ? { country: pays } : {}) };
  if (emailChanged && profile.status === "verified" && !valider) next = { ...next, status: "auto" };
  if (valider && item) {
    const identity = hotelSearchIdentity(item);
    const catalogue = await catalogueFacts(admin, item, identity.name, identity.city || next.city);
    next = (await fillMissingProfilePhotos(admin, next, { catalogue: catalogue.hotel })) || next;
  }
  if (valider) next = verifyHotelProfile(next);
  await saveHotelProfile(admin, next);
  if (valider && item && profileKey) await stampVerifiedHotelCard(admin, item, profileKey, next.photos);
  const notice = valider ? hotelValidationNotice(next) : null;
  return {
    ok: true as const,
    fiche: publicHotelProfile(next),
    validee: next.status === "verified",
    avertissement: notice?.avertissement ?? null,
    message: notice
      ? notice.message
      : pays && !hasContact
        ? "Pays enregistré. Aucun message n’est envoyé. La visibilité ne change pas."
        : "Contacts enregistrés. Aucun message n’est envoyé. La visibilité ne change pas.",
  };
}

function photoAlreadyListed(list: unknown, url: string) {
  if (!Array.isArray(list)) return false;
  return list.some((entry) => {
    if (typeof entry === "string") return entry === url;
    return Boolean(entry && typeof entry === "object" && (entry as { url?: unknown }).url === url);
  });
}

/**
 * Pose une photo choisie, URL https qui répond 200 avec une image.
 * carte_id écrit la carte. fiche_id écrit la fiche réutilisable. Les deux peuvent être indiqués.
 * La visibilité ne change pas. Aucun message.
 */
export async function poserPhotoHotel(
  admin: SupabaseClient,
  input: Record<string, unknown>,
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
) {
  const verified = await verifyChosenHotelPhoto(input.url ?? input.photo, fetchImpl);
  if ("error" in verified) return { ok: false as const, message: verified.error };
  const url = verified.url;
  const carteId = inputText(input.carte_id);
  const ficheId = inputText(input.fiche_id);
  if (!carteId && !ficheId) return { ok: false as const, message: "Indiquez la carte ou la fiche." };
  const booking = await resolveBookingId(admin, input);
  if (booking.error) return { ok: false as const, message: booking.error };

  const item = carteId ? await loadItem(admin, carteId) : null;
  if (carteId && (!item || item.kind !== "hotel")) return { ok: false as const, message: "Carte hôtel introuvable." };
  if (item && booking.id && item.booking_id && item.booking_id !== booking.id) {
    return { ok: false as const, message: "Cet hôtel n’est pas sur le dossier." };
  }
  const profile = ficheId ? await readHotelProfileById(admin, ficheId) : null;
  if (ficheId && !profile) return { ok: false as const, message: "Pas de fiche pour cet hôtel." };

  let added = false;
  if (item) {
    const details = { ...(item.details || {}) };
    if (!photoAlreadyListed(details.photos, url)) {
      const photos = Array.isArray(details.photos) ? [...details.photos] : [];
      photos.push({ url, thumb: url, caption: "", kind: "hotel", source: "ajout" });
      details.photos = photos.slice(0, 12);
      const saved = await admin.from("crm_booking_items").update({ details }).eq("id", item.id);
      if (saved.error) return { ok: false as const, message: "La photo n’a pas été enregistrée." };
      added = true;
    }
  }
  if (profile && !photoAlreadyListed(profile.photos, url)) {
    const photos = [...profile.photos, { path: "", url, caption: "", source: "ajout" as const }].slice(0, 8);
    await saveHotelProfile(admin, { ...profile, photos });
    added = true;
  }
  return {
    ok: true as const,
    url,
    carte_id: item?.id || null,
    fiche_id: profile?.id || null,
    message: added
      ? "Photo posée. Aucun message n’est envoyé. La visibilité ne change pas."
      : "Cette photo est déjà en place. Aucun message n’est envoyé. La visibilité ne change pas.",
  };
}

/** Photo déposée par l’agence. Le fichier est sniffé, puis rangé dans le bucket. Aucun message. */
export async function ajouterPhotoFicheHotel(
  admin: SupabaseClient,
  itemId: string,
  bytes: Uint8Array,
  opts?: { supabaseUrl?: string }
) {
  const item = await loadItem(admin, itemId);
  if (!item || item.kind !== "hotel") return { ok: false as const, message: "Carte hôtel introuvable." };
  const identity = hotelSearchIdentity(item);
  const parts = splitHotelKey(identity.key);
  if (!parts) return { ok: false as const, message: "Indiquez la ville de l’hôtel." };
  const profile = await readHotelProfile(admin, parts.name_key, parts.city_key);
  if (!profile) return { ok: false as const, message: "Pas de fiche pour cet hôtel. La recherche en crée une." };
  const saved = await storeHotelPhotoBytes(bytes, profile.name_key, profile.city_key, {
    admin,
    supabaseUrl: opts?.supabaseUrl,
    source: "ajout",
  });
  if (!saved) return { ok: false as const, message: "Cette image n’a pas pu être enregistrée. JPEG, PNG, WebP ou AVIF, 5 Mo maximum." };
  const photos = [...profile.photos.filter((photo) => isStoredHotelPhoto(photo.url)), saved].slice(0, 8);
  const next = { ...profile, photos };
  await saveHotelProfile(admin, next);
  if (!cardHasPhotos(item.details || {})) {
    const details = { ...(item.details || {}), photos: cardPhotosFromProfile(photos) };
    await admin.from("crm_booking_items").update({ details }).eq("id", item.id);
  }
  return {
    ok: true as const,
    fiche: publicHotelProfile(next),
    message: "Photo ajoutée. Aucun message n’est envoyé.",
  };
}

/** Dépose les photos manquantes d’une fiche déjà lue. Ne change pas le statut. Aucun message. */
export async function completerPhotosFiche(
  admin: SupabaseClient,
  profile: HotelProfile,
  opts?: { fetchImpl?: FetchLike; supabaseUrl?: string; item?: ItemRow | null }
) {
  const item = opts?.item;
  const catalogue = item ? (await catalogueFacts(admin, item, profile.hotel_name, profile.city)).hotel : null;
  const next = await fillMissingProfilePhotos(admin, profile, {
    catalogue,
    fetchImpl: opts?.fetchImpl,
    supabaseUrl: opts?.supabaseUrl,
  });
  if (next) await attachProfilePhotosToOpenCards(admin, next);
  return next;
}

/** Recopie les photos du bucket sur les cartes de cette fiche qui n’en ont pas. La visibilité ne change pas. */
async function attachProfilePhotosToOpenCards(admin: SupabaseClient, profile: HotelProfile) {
  const photos = cardPhotosFromProfile(profile.photos);
  if (!photos.length) return 0;
  const key = `${profile.name_key}|${profile.city_key}`;
  const listed = await admin
    .from("crm_booking_items")
    .select("id, lifecycle, details")
    .eq("kind", "hotel")
    .contains("details", { hotel_profile_key: key });
  if (listed.error || !listed.data) return 0;
  let attached = 0;
  for (const row of listed.data as { id?: string; lifecycle?: string | null; details?: Record<string, unknown> | null }[]) {
    if (!row.id || row.lifecycle === "cancelled" || row.lifecycle === "superseded") continue;
    const details = row.details || {};
    if (cardHasPhotos(details)) continue;
    const saved = await admin.from("crm_booking_items").update({ details: { ...details, photos } }).eq("id", row.id);
    if (!saved.error) attached += 1;
  }
  return attached;
}

/** Lecture seule : fiches vérifiées qui n’ont aucune photo dans le bucket. */
export async function detecterFichesVerifieesSansPhoto(admin: SupabaseClient) {
  const listed = await admin.from("crm_hotel_profiles").select("hotel_name, city, status, website, photos").in("status", ["verified", "prete"]);
  if (listed.error) return { nombre: 0, fiches: [] as { nom: string; ville: string }[], erreur: "Lecture impossible." };
  const plan = planVerifiedHotelPhotoBackfill((listed.data || []) as { hotel_name?: string; city?: string; status?: string; website?: string; photos?: unknown }[]);
  return {
    nombre: plan.length,
    fiches: plan.map((line) => ({ nom: line.nom, ville: line.ville })),
    erreur: "",
  };
}

/** Phrase exigée pour écrire le rattrapage sur la production. Toute autre valeur refuse. */
export const HOTEL_PHOTO_BACKFILL_CONFIRM = "JE_CONFIRME_LE_RATTRAPAGE_PRODUCTION";

/**
 * Écriture du rattrapage. Hors production, --ecrire suffit.
 * En production, la phrase exacte est exigée. Sans elle, rien n’est écrit.
 */
export function hotelPhotoBackfillDecision(input: {
  write: boolean;
  confirm: string;
  siteUrl?: string;
  vercelEnv?: string;
  supabaseUrl?: string;
}) {
  if (!input.write) return { ecrire: false, motif: "simulation" };
  const blocked = verifiedHotelPhotoBackfillBlocked({
    siteUrl: input.siteUrl,
    vercelEnv: input.vercelEnv,
    supabaseUrl: input.supabaseUrl,
  });
  if (!blocked) return { ecrire: true, motif: "" };
  if (input.confirm !== HOTEL_PHOTO_BACKFILL_CONFIRM) {
    return { ecrire: false, motif: `production (${blocked})` };
  }
  return { ecrire: true, motif: "" };
}

/** Le rattrapage reconnaît la production. L’écriture y exige la phrase de confirmation. */
export function verifiedHotelPhotoBackfillBlocked(env: { siteUrl?: string; vercelEnv?: string; supabaseUrl?: string }) {
  if ((env.vercelEnv || "") === "production") return "environnement de production";
  if (/travelba\.fr/i.test(env.siteUrl || "")) return "site de production";
  if ((env.supabaseUrl || "").includes("fsmfozxgujskluxakeoq")) return "base de production";
  return "";
}

/** Fiches déjà vérifiées qui n’ont aucune photo dans le bucket. */
export function planVerifiedHotelPhotoBackfill(
  rows: { hotel_name?: string | null; city?: string | null; status?: string | null; website?: string | null; photos?: unknown }[]
) {
  const lines: { nom: string; ville: string; site: string }[] = [];
  for (const row of rows) {
    if (row.status !== "verified" && row.status !== "prete") continue;
    const photos = Array.isArray(row.photos) ? row.photos : [];
    const stored = photos.some((entry) => {
      if (!entry || typeof entry !== "object") return false;
      return isStoredHotelPhoto(String((entry as { url?: unknown }).url || ""));
    });
    if (stored) continue;
    lines.push({
      nom: String(row.hotel_name || "").trim(),
      ville: String(row.city || "").trim(),
      site: typeof row.website === "string" ? row.website : "",
    });
  }
  return lines;
}

export async function enrichirHotelFromInput(
  admin: SupabaseClient,
  input: Record<string, unknown>,
  opts?: { env?: Record<string, string | undefined>; fetchImpl?: FetchLike }
) {
  const carteId = typeof input.carte_id === "string" ? input.carte_id.trim() : "";
  if (!carteId) return result("introuvable", [], { message: "Carte requise." });
  return runHotelEnrichment(admin, carteId, {
    force: true,
    forcePhotos: input.forcer_photos === true,
    env: opts?.env,
    fetchImpl: opts?.fetchImpl,
  });
}
