import { CITY_ALIASES } from "@/lib/crm/city-names";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";

/**
 * Alias français → clé `city_key` du référentiel agence.
 * `city-names.ts` reste inchangé : le carnet client le lit.
 * Les graphies déjà identiques après pliage (florence, crete, dubai) n’y figurent pas.
 */
export const AGENCY_CITY_ALIASES: Record<string, string> = {
  barcelone: "barcelona",
  vienne: "vienna",
  santorin: "santorini",
  "le caire": "cairo",
  caire: "cairo",
  "la havane": "havana",
  havane: "havana",
  rio: "rio de janeiro",
  athenes: "athens",
  majorque: "mallorca",
  "ile maurice": "mauritius",
  maurice: "mauritius",
  copenhague: "copenhagen",
  edimbourg: "edinburgh",
  varsovie: "warsaw",
  cracovie: "krakow",
  anvers: "antwerp",
  gand: "ghent",
  tanger: "tangier",
  bale: "basel",
  seville: "seville",
  "saint barthelemy": "saint barthelemy",
  "st barts": "saint barthelemy",
  "saint barth": "saint barthelemy",
};

const NAME_DROP = new Set([
  "hotel",
  "hotels",
  "the",
  "le",
  "la",
  "les",
  "de",
  "du",
  "des",
  "and",
  "resort",
  "resorts",
  "spa",
  "suites",
  "a",
  "an",
  "of",
  "by",
  "at",
]);

export type MatchPlace = {
  name: string;
  city: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
};

export type MatchDecision = {
  status: "confirmed" | "proposed" | "none";
  method: "geo_name" | "name_city";
  confidence: number;
  distanceKm: number | null;
};

/** Distance en kilomètres. Coordonnées hors bornes : null. */
export function distanceKm(
  left: { lat: number; lng: number },
  right: { lat: number; lng: number }
): number | null {
  if (![left.lat, left.lng, right.lat, right.lng].every((value) => Number.isFinite(value))) return null;
  if (Math.abs(left.lat) > 90 || Math.abs(right.lat) > 90 || Math.abs(left.lng) > 180 || Math.abs(right.lng) > 180) {
    return null;
  }
  const radius = 6371;
  const dLat = ((right.lat - left.lat) * Math.PI) / 180;
  const dLng = ((right.lng - left.lng) * Math.PI) / 180;
  const lat1 = (left.lat * Math.PI) / 180;
  const lat2 = (right.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Ville pliée, avec les alias agence puis les alias déjà partagés (Milano = Milan). */
export function cityMatchKey(city: string) {
  const folded = foldHotelLabel((city.split(",")[0] || city).trim());
  return AGENCY_CITY_ALIASES[folded] || CITY_ALIASES[folded] || folded;
}

/** Clés `city_key` à lire : alias, graphie saisie, et l’autre orthographe connue. */
export function citySearchKeys(city: string) {
  const folded = foldHotelLabel((city.split(",")[0] || city).trim());
  const matched = cityMatchKey(city);
  const keys = new Set<string>();
  if (matched) keys.add(matched);
  if (folded) keys.add(folded);
  for (const [alias, target] of Object.entries(AGENCY_CITY_ALIASES)) {
    if (target === matched || alias === folded || alias === matched) {
      keys.add(alias);
      keys.add(target);
    }
  }
  return [...keys];
}

export function sameCity(left: string, right: string) {
  const a = cityMatchKey(left);
  const b = cityMatchKey(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const words = (value: string) => value.split(" ").filter((token) => token.length >= 4);
  return words(a).some((token) => words(b).includes(token));
}

function tokens(name: string, city: string) {
  const drop = new Set(NAME_DROP);
  for (const token of cityMatchKey(city).split(" ")) if (token) drop.add(token);
  return foldHotelLabel(name)
    .split(" ")
    .filter((token) => token && !drop.has(token));
}

function containedName(left: string, right: string, city: string) {
  const a = tokens(left, city);
  const b = tokens(right, city);
  if (a.length < 1 || b.length < 1 || a.length === b.length) return false;
  const [small, big] = a.length < b.length ? [a, b] : [b, a];
  if (small.join(" ").length < 4) return false;
  const set = new Set(big);
  return small.every((token) => set.has(token));
}

/** Similarité de Jaccard sur les mots du nom, sans la ville ni les mots vides. */
export function hotelNameScore(left: string, right: string, city = "") {
  const a = tokens(left, city);
  const b = tokens(right, city);
  if (!a.length || !b.length) return 0;
  const rightSet = new Set(b);
  let shared = 0;
  for (const token of new Set(a)) if (rightSet.has(token)) shared += 1;
  const union = new Set([...a, ...b]).size;
  return union ? shared / union : 0;
}

function addressAgrees(left?: string | null, right?: string | null) {
  const a = foldHotelLabel(left || "");
  const b = foldHotelLabel(right || "");
  if (a.length < 8 || b.length < 8) return false;
  return a.includes(b) || b.includes(a);
}

export type HotelMatch = {
  status: "confirmed" | "proposed" | "none";
  method: "geo_name" | "name_city";
  /** 0 à 1. */
  score: number;
  distanceMeters: number | null;
};

/**
 * Une seule décision pour les deux catalogues.
 * Confirmé : même nom (ou nom très proche) et les deux points à 150 m ou moins.
 * À revoir : nom contenu, nom moyen dans le rayon, ou nom proche sans GPS.
 * Sans GPS, le statut n’est jamais confirmé. Au-delà de 400 m, les hôtels restent séparés.
 * Un rejet déjà enregistré n’est pas recalculé ici.
 */
export function matchHotels(left: MatchPlace, right: MatchPlace): HotelMatch {
  const city = left.city || right.city;
  const name = hotelNameScore(left.name, right.name, city);
  const contained = containedName(left.name, right.name, city);
  const distance =
    left.lat != null && left.lng != null && right.lat != null && right.lng != null
      ? distanceKm({ lat: left.lat, lng: left.lng }, { lat: right.lat, lng: right.lng })
      : null;
  const score = roundScore(name);
  const distanceMeters = distance == null ? null : distance * 1000;
  const citiesAgree = !left.city || !right.city || sameCity(left.city, right.city);
  if (distance != null && distance <= 0.15 && name >= 0.72) {
    return { status: "confirmed", method: "geo_name", score, distanceMeters };
  }
  if (distance != null && distance <= 0.15 && (name >= 0.55 || contained)) {
    return { status: "proposed", method: "geo_name", score, distanceMeters };
  }
  if (distance != null && distance <= 0.4 && name >= 0.8) {
    return { status: "proposed", method: "geo_name", score, distanceMeters };
  }
  if (distance != null) {
    return { status: "none", method: "geo_name", score, distanceMeters };
  }
  if (citiesAgree && (name >= 0.85 || contained || (addressAgrees(left.address, right.address) && name >= 0.85))) {
    return { status: "proposed", method: "name_city", score, distanceMeters: null };
  }
  return { status: "none", method: "name_city", score, distanceMeters: null };
}

/** Plusieurs confirmations dans le rayon : la meilleure redevient à revoir. */
export function chooseMatch<T extends { status: "confirmed" | "proposed" | "none"; score: number }>(rows: T[]): T | null {
  const alive = rows.filter((row) => row.status !== "none");
  if (!alive.length) return null;
  const confirmed = alive.filter((row) => row.status === "confirmed");
  const best = (list: T[]) => list.reduce((top, row) => (row.score > top.score ? row : top));
  if (confirmed.length > 1) {
    const picked = best(confirmed);
    return { ...picked, status: "proposed" };
  }
  if (confirmed.length === 1) return confirmed[0];
  return best(alive);
}

export function decideHotelMatch(left: MatchPlace, right: MatchPlace): MatchDecision {
  const match = matchHotels(left, right);
  return {
    status: match.status,
    method: match.method,
    confidence: match.score,
    distanceKm: match.distanceMeters == null ? null : match.distanceMeters / 1000,
  };
}

function roundScore(value: number) {
  return Math.round(value * 1000) / 1000;
}
