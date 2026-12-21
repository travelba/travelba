import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { hotelCountryCode } from "./country";
import { chooseMatch, cityMatchKey, matchHotels, type MatchPlace } from "./matching";

export const CANONICAL_SUPPLIERS = ["little_emperors", "ratehawk", "expedia"] as const;
export type CanonicalSupplier = (typeof CANONICAL_SUPPLIERS)[number];

export type CatalogHotel = {
  supplier: CanonicalSupplier;
  id: string;
  name: string;
  city: string;
  countryCode?: string | null;
  address?: string | null;
  latitude: number | null;
  longitude: number | null;
  stars?: number | null;
};

export type StoredPair = {
  supplierA: string;
  hotelIdA: string;
  supplierB: string;
  hotelIdB: string;
  status: string;
  score: number;
  method: string;
};

export type CanonicalRecord = {
  id: string;
  name: string;
  nameKey: string;
  city: string;
  cityKey: string;
  countryCode: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  stars: number | null;
};

export type SupplierLinkRecord = {
  canonicalId: string;
  provider: CanonicalSupplier;
  providerHotelId: string;
  providerName: string | null;
  confidence: number;
  method: "geo_name" | "name_city" | "manual" | "import";
  status: "proposed" | "confirmed" | "rejected";
};

export type CanonicalMemory = {
  canonicals: CanonicalRecord[];
  links: SupplierLinkRecord[];
  hotels: CatalogHotel[];
};

export type CanonicalResolution =
  | { ok: true; created: boolean; canonical: CanonicalRecord; link: SupplierLinkRecord }
  | { ok: false; reason: "inconnu" | "rejete" };

export type CanonicalSeedPlan = {
  canonicals: CanonicalRecord[];
  links: SupplierLinkRecord[];
};

function isSupplier(value: string): value is CanonicalSupplier {
  return (CANONICAL_SUPPLIERS as readonly string[]).includes(value);
}

function hotelKey(supplier: string, id: string) {
  return `${supplier}|${id}`;
}

function countryOf(value: string | null | undefined) {
  return hotelCountryCode(value);
}

function starsOf(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value < 1 || value > 5) return null;
  return Math.round(value * 10) / 10;
}

function confidenceOf(score: number) {
  if (!Number.isFinite(score)) return 1;
  const value = score > 1 ? score / 100 : score;
  return Math.min(1, Math.max(0, Math.round(value * 1000) / 1000));
}

function methodOf(method: string): "geo_name" | "name_city" {
  return method === "name_city" ? "name_city" : "geo_name";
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

function genericCanonName(name: string, id: string) {
  const folded = foldHotelLabel(name);
  return !folded || folded === "hotel" || folded === "hotels" || folded === `hotel ${id}`;
}

function slotFor(hotel: CatalogHotel, suffix: string) {
  const generic = genericCanonName(hotel.name, hotel.id);
  const base = generic ? `rh ${hotel.id}` : foldHotelLabel(hotel.name).slice(0, 150);
  const nameKey = `${base}${generic ? "" : suffix}`.trim().slice(0, 180);
  const cityKey = cityMatchKey(hotel.city).slice(0, 80);
  return { nameKey, cityKey, id: `canon:${nameKey}|${cityKey}` };
}

function recordFrom(hotel: CatalogHotel, slot: { nameKey: string; cityKey: string; id: string }): CanonicalRecord {
  return {
    id: slot.id,
    name: (hotel.name || "Hôtel").slice(0, 160),
    nameKey: slot.nameKey,
    city: (hotel.city || "").slice(0, 80),
    cityKey: slot.cityKey,
    countryCode: countryOf(hotel.countryCode),
    address: hotel.address ? hotel.address.slice(0, 240) : null,
    latitude: hotel.latitude,
    longitude: hotel.longitude,
    stars: starsOf(hotel.stars),
  };
}

/**
 * Remplissage idempotent.
 * Une fiche par paire auto ou confirmed, une fiche par hôtel Little Emperors isolé.
 * Les hôtels RateHawk sans paire ne créent rien. Expedia se rattache seulement s’il y a un candidat.
 */
export function planCanonicalSeed(input: {
  pairs: StoredPair[];
  hotels: CatalogHotel[];
  existing: { canonicals: CanonicalRecord[]; links: SupplierLinkRecord[] };
}): CanonicalSeedPlan {
  const hotels = new Map(input.hotels.map((hotel) => [hotelKey(hotel.supplier, hotel.id), hotel]));
  const canonicalById = new Map(input.existing.canonicals.map((row) => [row.id, row]));
  const bySlot = new Map(input.existing.canonicals.map((row) => [`${row.nameKey}|${row.cityKey}`, row]));
  const linkIndex = new Map(input.existing.links.map((link) => [hotelKey(link.provider, link.providerHotelId), link]));
  const freshCanonicals: CanonicalRecord[] = [];
  const freshLinks: SupplierLinkRecord[] = [];

  function claim(hotel: CatalogHotel): CanonicalRecord {
    const already = linkIndex.get(hotelKey(hotel.supplier, hotel.id));
    if (already) {
      const found = canonicalById.get(already.canonicalId);
      if (found) return found;
    }
    let slot = slotFor(hotel, "");
    let occupant = bySlot.get(`${slot.nameKey}|${slot.cityKey}`);
    if (occupant && !owns(occupant.id, hotel)) {
      slot = slotFor(hotel, ` ${hotel.id}`);
      occupant = bySlot.get(`${slot.nameKey}|${slot.cityKey}`);
    }
    if (occupant) return occupant;
    const created = recordFrom(hotel, slot);
    bySlot.set(`${slot.nameKey}|${slot.cityKey}`, created);
    canonicalById.set(created.id, created);
    freshCanonicals.push(created);
    return created;
  }

  function owns(canonicalId: string, hotel: CatalogHotel) {
    const link = linkIndex.get(hotelKey(hotel.supplier, hotel.id));
    return link?.canonicalId === canonicalId;
  }

  function queue(link: SupplierLinkRecord) {
    const key = hotelKey(link.provider, link.providerHotelId);
    const prev = linkIndex.get(key);
    if (prev?.status === "rejected" || prev?.status === "confirmed") return;
    if (prev && prev.status === link.status && prev.canonicalId === link.canonicalId) return;
    linkIndex.set(key, link);
    freshLinks.push(link);
  }

  for (const pair of input.pairs) {
    if (pair.status !== "auto" && pair.status !== "confirmed") continue;
    if (!isSupplier(pair.supplierA) || !isSupplier(pair.supplierB)) continue;
    const leftKey = hotelKey(pair.supplierA, pair.hotelIdA);
    const rightKey = hotelKey(pair.supplierB, pair.hotelIdB);
    const left = hotels.get(leftKey);
    const right = hotels.get(rightKey);
    const leftLink = linkIndex.get(leftKey);
    const rightLink = linkIndex.get(rightKey);
    if (leftLink?.status === "rejected" || rightLink?.status === "rejected") continue;
    if (
      leftLink?.status === "confirmed" &&
      rightLink?.status === "confirmed" &&
      leftLink.canonicalId !== rightLink.canonicalId
    ) {
      continue;
    }
    const anchored =
      (leftLink?.status === "confirmed" ? canonicalById.get(leftLink.canonicalId) : null) ||
      (rightLink?.status === "confirmed" ? canonicalById.get(rightLink.canonicalId) : null) ||
      null;
    const source = left?.supplier === "little_emperors" ? left : right?.supplier === "little_emperors" ? right : left || right;
    const canonical = anchored || (source ? claim(source) : null);
    if (!canonical) continue;
    const confidence = pair.status === "auto" ? Math.max(confidenceOf(pair.score), 0.9) : confidenceOf(pair.score);
    const method = methodOf(pair.method);
    queue({
      canonicalId: canonical.id,
      provider: pair.supplierA,
      providerHotelId: pair.hotelIdA,
      providerName: left?.name?.slice(0, 160) || null,
      confidence,
      method,
      status: "confirmed",
    });
    queue({
      canonicalId: canonical.id,
      provider: pair.supplierB,
      providerHotelId: pair.hotelIdB,
      providerName: right?.name?.slice(0, 160) || null,
      confidence,
      method,
      status: "confirmed",
    });
  }

  for (const hotel of input.hotels) {
    if (hotel.supplier !== "little_emperors") continue;
    if (linkIndex.has(hotelKey(hotel.supplier, hotel.id))) continue;
    const canonical = claim(hotel);
    queue({
      canonicalId: canonical.id,
      provider: "little_emperors",
      providerHotelId: hotel.id,
      providerName: hotel.name.slice(0, 160),
      confidence: 1,
      method: "import",
      status: "confirmed",
    });
  }

  for (const hotel of input.hotels) {
    if (hotel.supplier !== "expedia") continue;
    if (linkIndex.has(hotelKey(hotel.supplier, hotel.id))) continue;
    const scored = [...canonicalById.values()].map((canonical) => ({
      canonical,
      ...matchHotels(placeOfHotel(hotel), placeOfCanonical(canonical)),
    }));
    const best = chooseMatch(scored);
    if (!best || best.status === "none") continue;
    queue({
      canonicalId: best.canonical.id,
      provider: "expedia",
      providerHotelId: hotel.id,
      providerName: hotel.name.slice(0, 160),
      confidence: best.score,
      method: best.method,
      status: best.status,
    });
  }

  return { canonicals: freshCanonicals, links: freshLinks };
}

/**
 * Retrouve la fiche d’un hôtel fournisseur, ou la crée.
 * Un candidat proche reçoit un lien proposed (ou confirmed s’il est sûr).
 * Un lien rejeté n’est pas réécrit.
 */
export function resolveCanonical(
  supplier: CanonicalSupplier,
  supplierHotelId: string,
  memory: CanonicalMemory,
  hotel?: CatalogHotel | null
): { memory: CanonicalMemory; resolution: CanonicalResolution } {
  const prev = memory.links.find((link) => link.provider === supplier && link.providerHotelId === supplierHotelId);
  if (prev?.status === "rejected") return { memory, resolution: { ok: false, reason: "rejete" } };
  if (prev) {
    const canonical = memory.canonicals.find((row) => row.id === prev.canonicalId);
    if (canonical) return { memory, resolution: { ok: true, created: false, canonical, link: prev } };
  }
  const facts =
    hotel && hotel.supplier === supplier && hotel.id === supplierHotelId
      ? hotel
      : memory.hotels.find((row) => row.supplier === supplier && row.id === supplierHotelId) || null;
  if (!facts) return { memory, resolution: { ok: false, reason: "inconnu" } };

  const canonicals = memory.canonicals.slice();
  const links = memory.links.slice();
  const hotels = memory.hotels.some((row) => row.supplier === facts.supplier && row.id === facts.id)
    ? memory.hotels
    : [...memory.hotels, facts];
  const scored = canonicals.map((canonical) => ({
    canonical,
    ...matchHotels(placeOfHotel(facts), placeOfCanonical(canonical)),
  }));
  const best = chooseMatch(scored);
  if (best && best.status !== "none") {
    const link: SupplierLinkRecord = {
      canonicalId: best.canonical.id,
      provider: supplier,
      providerHotelId: supplierHotelId,
      providerName: facts.name.slice(0, 160),
      confidence: best.score,
      method: best.method,
      status: best.status,
    };
    links.push(link);
    return { memory: { canonicals, links, hotels }, resolution: { ok: true, created: false, canonical: best.canonical, link } };
  }

  let slot = slotFor(facts, "");
  if (canonicals.some((row) => row.nameKey === slot.nameKey && row.cityKey === slot.cityKey)) {
    slot = slotFor(facts, ` ${facts.id}`);
  }
  const canonical = recordFrom(facts, slot);
  const link: SupplierLinkRecord = {
    canonicalId: canonical.id,
    provider: supplier,
    providerHotelId: supplierHotelId,
    providerName: facts.name.slice(0, 160),
    confidence: 1,
    method: "import",
    status: "confirmed",
  };
  canonicals.push(canonical);
  links.push(link);
  return { memory: { canonicals, links, hotels }, resolution: { ok: true, created: true, canonical, link } };
}
