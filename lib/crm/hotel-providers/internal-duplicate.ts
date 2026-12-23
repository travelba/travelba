import type { CatalogHotel, CanonicalRecord } from "./canonical";
import { cityDropTokens, cityMatchKey, distanceKm, hotelMatchRefusal, sameCity, type MatchPlace } from "./matching";

/** GPS très proche : même établissement, sauf conflit d’adresse manifeste. */
export const INTERNAL_GPS_METERS = 25;
/** Même rue normalisée : un peu plus large, toujours sans conflit d’adresse. */
export const INTERNAL_GPS_SAME_STREET_METERS = 35;
/** Même adresse : le GPS, s’il est là, doit rester dans ce rayon. */
export const INTERNAL_ADDRESS_GPS_METERS = 100;

const STREET_ABBREV: Record<string, string> = {
  str: "strasse",
  strasse: "strasse",
  street: "street",
  st: "street",
  rd: "road",
  road: "road",
  ave: "avenue",
  av: "avenue",
  avenue: "avenue",
  blvd: "boulevard",
  bd: "boulevard",
  boulevard: "boulevard",
  pl: "platz",
  platz: "platz",
  gasse: "gasse",
  allee: "allee",
  al: "allee",
  rue: "rue",
  via: "via",
  calle: "calle",
};

export type ParsedHotelAddress = {
  street: string;
  start: number | null;
  end: number | null;
};

export type InternalDuplicatePlace = {
  name: string;
  city: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
};

function foldAddress(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/(\d+)\s*[-–—/]\s*(\d+)/g, "$1-$2")
    .replace(/[^a-z0-9-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function expandStreetToken(token: string) {
  return STREET_ABBREV[token] || token;
}

/**
 * Codes région / pays en fin d’adresse RateHawk (`Mi`, `IT`, `Du`, `AE`).
 * Uniquement en suffixe : `di`, `de`, `la` restent dans la rue.
 */
function stripTrailingAdminCodes(tokens: string[]) {
  const kept = tokens.slice();
  while (kept.length > 1 && /^[a-z]{2}$/.test(kept[kept.length - 1] || "")) kept.pop();
  return kept;
}

/**
 * Rue et numéro, plages comprises (`10-12`).
 * Le code postal, la ville et les codes région/pays de fin sortent.
 * Les abréviations de voie sont ramenées à une forme unique.
 */
export function parseHotelAddress(address: string | null | undefined, city = ""): ParsedHotelAddress | null {
  const folded = foldAddress(address || "");
  if (!folded) return null;
  const dropCity = cityDropTokens(city);
  const cityKey = cityMatchKey(city);
  const tokens = folded.split(" ").filter(Boolean);
  let start: number | null = null;
  let end: number | null = null;
  const streetTokens: string[] = [];
  for (const token of tokens) {
    const range = /^(\d+)-(\d+)$/.exec(token);
    if (range) {
      const left = Number(range[1]);
      const right = Number(range[2]);
      if (Number.isInteger(left) && Number.isInteger(right)) {
        start = Math.min(left, right);
        end = Math.max(left, right);
      }
      continue;
    }
    if (/^\d+[a-z]?$/.test(token)) {
      const value = Number.parseInt(token, 10);
      if (start == null && Number.isInteger(value) && String(value).length <= 3) {
        start = value;
        end = value;
      }
      continue;
    }
    if (dropCity.has(token) || token === cityKey) continue;
    streetTokens.push(expandStreetToken(token));
  }
  const street = stripTrailingAdminCodes(streetTokens).join(" ").trim();
  if (!street) return null;
  return { street, start, end };
}

function rangesOverlap(left: ParsedHotelAddress, right: ParsedHotelAddress) {
  if (left.start == null || left.end == null || right.start == null || right.end == null) return true;
  return left.start <= right.end && right.start <= left.end;
}

/** Même rue, numéros égaux ou plages qui se chevauchent. */
export function sameNormalizedAddress(
  left?: string | null,
  right?: string | null,
  cityLeft = "",
  cityRight = ""
) {
  const a = parseHotelAddress(left, cityLeft || cityRight);
  const b = parseHotelAddress(right, cityRight || cityLeft);
  if (!a || !b) return false;
  if (a.street !== b.street) return false;
  return rangesOverlap(a, b);
}

export function sameNormalizedStreet(
  left?: string | null,
  right?: string | null,
  cityLeft = "",
  cityRight = ""
) {
  const a = parseHotelAddress(left, cityLeft || cityRight);
  const b = parseHotelAddress(right, cityRight || cityLeft);
  if (!a || !b) return false;
  return a.street === b.street;
}

/** Rues différentes, ou même rue avec des numéros qui ne se croisent pas. */
export function manifestAddressConflict(
  left?: string | null,
  right?: string | null,
  cityLeft = "",
  cityRight = ""
) {
  const a = parseHotelAddress(left, cityLeft || cityRight);
  const b = parseHotelAddress(right, cityRight || cityLeft);
  if (!a || !b) return false;
  if (a.street !== b.street) return true;
  if (a.start == null || b.start == null) return false;
  return !rangesOverlap(a, b);
}

function metersOf(left: InternalDuplicatePlace, right: InternalDuplicatePlace) {
  if (left.lat == null || left.lng == null || right.lat == null || right.lng == null) return null;
  const km = distanceKm({ lat: left.lat, lng: left.lng }, { lat: right.lat, lng: right.lng });
  return km == null ? null : km * 1000;
}

function placeOf(row: InternalDuplicatePlace): MatchPlace {
  return {
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
  };
}

/**
 * Identité compatible : les refus de matching.ts (marque, type, génériques, quartier).
 * `sans_gps` n’interdit pas un doublon interne : l’adresse peut alors prouver le lieu.
 */
export function internalIdentityCompatible(left: InternalDuplicatePlace, right: InternalDuplicatePlace) {
  const refusal = hotelMatchRefusal(placeOf(left), placeOf(right));
  return !refusal || refusal === "sans_gps";
}

/**
 * Co-localisation physique obligatoire.
 * GPS ≤ 25 m (≤ 35 m si même rue), sans conflit d’adresse.
 * Ou même adresse dans la même ville, GPS absent ou ≤ 100 m.
 * Le nom seul ne suffit jamais.
 */
export function physicallyColocated(left: InternalDuplicatePlace, right: InternalDuplicatePlace) {
  if (left.city && right.city && !sameCity(left.city, right.city)) return false;
  const meters = metersOf(left, right);
  const conflict = manifestAddressConflict(left.address, right.address, left.city, right.city);
  if (conflict) return false;
  if (meters != null && meters <= INTERNAL_GPS_METERS) return true;
  if (
    meters != null &&
    meters <= INTERNAL_GPS_SAME_STREET_METERS &&
    sameNormalizedStreet(left.address, right.address, left.city, right.city)
  ) {
    return true;
  }
  if (sameNormalizedAddress(left.address, right.address, left.city, right.city)) {
    return meters == null || meters <= INTERNAL_ADDRESS_GPS_METERS;
  }
  return false;
}

/** Doublon interne d’un même fournisseur : lieu vérifié et identité stricte. */
export function isInternalProviderDuplicate(left: InternalDuplicatePlace, right: InternalDuplicatePlace) {
  if (!internalIdentityCompatible(left, right)) return false;
  return physicallyColocated(left, right);
}

export function placeOfCatalogHotel(hotel: CatalogHotel): InternalDuplicatePlace {
  return {
    name: hotel.name,
    city: hotel.city,
    address: hotel.address,
    lat: hotel.latitude,
    lng: hotel.longitude,
  };
}

export function placeOfCanonicalRecord(row: CanonicalRecord): InternalDuplicatePlace {
  return {
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.latitude,
    lng: row.longitude,
  };
}

export function catalogHotelDuplicate(left: CatalogHotel, right: CatalogHotel) {
  if (left.supplier !== right.supplier) return false;
  if (left.id === right.id) return true;
  return isInternalProviderDuplicate(placeOfCatalogHotel(left), placeOfCatalogHotel(right));
}

/** Boîte GPS autour d’un hôtel trouvé par nom : ±0,0015° ≈ 150 m. */
export const INTERNAL_DUPLICATE_BOX_DEG = 0.0015;
/** Voisins lus autour d’un hid, avant le filtre strict. */
export const INTERNAL_DUPLICATE_NEIGHBOR_CAP = 24;
/** Hid de départ dont on cherche les doublons : les meilleurs matchs de nom. */
export const INTERNAL_DUPLICATE_SEED_CAP = 8;
/** Plafond des hid RateHawk interrogés après expansion. */
export const INTERNAL_DUPLICATE_HID_CAP = 40;

export type RatehawkDuplicatePlace = {
  hid: number;
  name: string;
  city: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
};

function placeOfRatehawkDuplicate(row: RatehawkDuplicatePlace): InternalDuplicatePlace {
  return {
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
  };
}

/**
 * Ajoute les doublons internes vérifiés des hôtels déjà retenus.
 * Un voisin d’une autre enseigne, une résidence ou un hôtel distant reste dehors.
 */
export function expandInternalDuplicateHids(
  seeds: RatehawkDuplicatePlace[],
  candidates: RatehawkDuplicatePlace[],
  cap = INTERNAL_DUPLICATE_HID_CAP
): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  const add = (hid: number) => {
    if (!Number.isInteger(hid) || hid < 1 || seen.has(hid) || out.length >= cap) return;
    seen.add(hid);
    out.push(hid);
  };
  for (const seed of seeds) add(seed.hid);
  for (const seed of seeds) {
    const left = placeOfRatehawkDuplicate(seed);
    for (const candidate of candidates) {
      if (seen.has(candidate.hid) || candidate.hid === seed.hid) continue;
      if (!isInternalProviderDuplicate(left, placeOfRatehawkDuplicate(candidate))) continue;
      add(candidate.hid);
    }
  }
  return out;
}
