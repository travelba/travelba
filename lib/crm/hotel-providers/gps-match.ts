import { CITY_ALIASES } from "@/lib/crm/city-names";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import {
  CITY_NAME_VARIANTS,
  cityDropTokens,
  distinctiveHotelKey,
  distanceKm,
  hotelMatchRefusal,
  type MatchPlace,
} from "./matching";

/** Rayon de recherche des candidats RateHawk. Aucun filtre de libellé de ville. */
export const GPS_CANDIDATE_METERS = 500;
export const GPS_AUTO_A_METERS = 150;
export const GPS_AUTO_B_METERS = 300;
export const GPS_AUTO_C_METERS = 100;
export const GPS_EXACT_CLEAR_METERS = 50;
export const GPS_AMBIGUITY_GAP = 0.15;
export const GPS_RUNNER_FARTHER_METERS = 100;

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
  "at",
  "by",
  "a",
  "an",
  "of",
  "resort",
  "resorts",
  "spa",
  "suites",
  "suite",
]);

/** Enseignes conservées : deux marques au même endroit restent distinctes. */
export const HOTEL_BRANDS = [
  "marriott",
  "hilton",
  "hyatt",
  "four seasons",
  "ritz carlton",
  "ritz-carlton",
  "mandarin oriental",
  "waldorf astoria",
  "intercontinental",
  "fairmont",
  "rosewood",
  "aman",
  "bulgari",
  "bvlgari",
  "w",
  "andaz",
  "kimpton",
  "six senses",
  "anantara",
] as const;

const COLLECTION_PHRASES = [
  "small luxury hotels of the world",
  "small luxury hotels",
  "leading hotels of the world",
  "leading hotels",
  "the unbound collection by hyatt",
  "the unbound collection",
  "unbound collection",
  "auberge resorts collection",
  "dorchester collection",
  "autograph collection",
  "curio collection by hilton",
  "curio collection",
  "tribute portfolio",
  "luxury collection",
  "preferred hotels and resorts",
  "preferred hotels",
  "design hotels",
  "relais and chateaux",
  "relais chateaux",
  "oetker collection",
  "oetker hotels",
  "member of",
  "newly renovated",
  "mgallery",
  "maybourne",
  "by ihg",
  "by hilton",
  "by marriott",
  "by hyatt",
].sort((a, b) => b.length - a.length);

const RESIDENCE_TOKENS = new Set([
  "residence",
  "residences",
  "apartment",
  "apartments",
  "appartement",
  "appartements",
  "serviced",
  "condo",
  "condos",
  "villa",
  "villas",
]);

/** Variantes de langue, en plus des alias déjà connus (Milano = Milan). */
const CITY_VARIANTS = CITY_NAME_VARIANTS;

export type GpsMatchHotel = {
  supplier: "little_emperors" | "ratehawk";
  id: string;
  name: string;
  city: string;
  latitude: number | null;
  longitude: number | null;
};

export type GpsMatchCategory =
  | "auto_A"
  | "auto_B"
  | "auto_C"
  | "proposed_residence"
  | "proposed_inclusion"
  | "proposed_ambiguity"
  | "proposed_uniqueness"
  | "proposed_no_gps"
  | "proposed_review"
  | "no_candidate"
  | "no_gps";

export type GpsMatchDecision = {
  littleEmperorsId: string;
  ratehawkId: string | null;
  category: GpsMatchCategory;
  status: "confirmed" | "proposed" | "none";
  method: "geo_name" | "name_city";
  confidence: number;
  distanceMeters: number | null;
  city: string;
  littleEmperorsName: string;
  ratehawkName: string | null;
  reason: string;
};

export type ExistingSupplierLink = {
  provider: string;
  providerHotelId: string;
  canonicalId: string;
  status: string;
  method: string;
};

export type GpsLinkWrite = {
  littleEmperorsId: string;
  ratehawkId: string;
  status: "confirmed" | "proposed";
  method: "geo_name" | "name_city";
  confidence: number;
  distanceMeters: number | null;
  category: GpsMatchCategory;
};

export type GpsMatchReport = {
  decisions: GpsMatchDecision[];
  writes: GpsLinkWrite[];
  skippedLocked: number;
  totals: Record<string, number>;
  topCities: { city: string; count: number }[];
};

function fold(value: string) {
  return foldHotelLabel(value);
}

function cityCanonical(city: string) {
  const folded = fold(city.split(",")[0] || city);
  if (!folded) return "";
  if (CITY_ALIASES[folded]) return CITY_ALIASES[folded];
  for (const [canonical, variants] of Object.entries(CITY_VARIANTS)) {
    if (variants.includes(folded) || canonical === folded) return canonical;
  }
  return folded;
}

export function gpsCityKey(city: string) {
  return cityCanonical(city);
}

export function gpsSameCity(left: string, right: string) {
  const a = cityCanonical(left);
  const b = cityCanonical(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const words = (value: string) => value.split(" ").filter((token) => token.length >= 4);
  return words(a).some((token) => words(b).includes(token));
}

function stripCollections(folded: string) {
  let value = ` ${folded} `;
  for (const phrase of COLLECTION_PHRASES) {
    value = value.replaceAll(` ${phrase} `, " ");
  }
  value = value.replace(/\bmember of\b(?:\s+[a-z0-9]+){0,8}/g, " ");
  value = value.replace(/\bex\b(?:\s+[a-z0-9]+){0,6}/g, " ");
  return value.replace(/\s+/g, " ").trim();
}

function placeOf(hotel: GpsMatchHotel): MatchPlace {
  return {
    name: hotel.name,
    city: hotel.city,
    lat: hotel.latitude,
    lng: hotel.longitude,
  };
}

function stripParentheticals(name: string) {
  return name.replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ");
}

function tokensOf(folded: string) {
  return folded.split(" ").filter(Boolean);
}

function lodgingResidence(name: string) {
  return tokensOf(fold(stripParentheticals(name))).some((token) => RESIDENCE_TOKENS.has(token));
}

/**
 * Nom plié pour le rapprochement GPS.
 * Suffixes de collection retirés, ville et variantes retirées, enseignes conservées.
 * Si le retrait de la ville vide le nom, le nom sans ville est conservé.
 */
export function normalizeGpsHotelName(name: string, city: string) {
  const folded = stripCollections(fold(stripParentheticals(name)));
  const dropCity = cityDropTokens(city);
  const kept = tokensOf(folded).filter((token) => !NAME_DROP.has(token));
  const withoutCity = kept.filter((token) => !dropCity.has(token));
  const chosen = withoutCity.length ? withoutCity : kept;
  return chosen.join(" ");
}

export function levenshteinDistance(left: string, right: string) {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  const rows = left.length + 1;
  const cols = right.length + 1;
  const prev = new Array<number>(cols);
  const curr = new Array<number>(cols);
  for (let j = 0; j < cols; j += 1) prev[j] = j;
  for (let i = 1; i < rows; i += 1) {
    curr[0] = i;
    for (let j = 1; j < cols; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j < cols; j += 1) prev[j] = curr[j];
  }
  return prev[right.length];
}

export function levenshteinSimilarity(left: string, right: string) {
  if (!left && !right) return 1;
  const max = Math.max(left.length, right.length);
  if (!max) return 1;
  return 1 - levenshteinDistance(left, right) / max;
}

export function jaccardTokens(left: string, right: string) {
  const a = new Set(tokensOf(left));
  const b = new Set(tokensOf(right));
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / new Set([...a, ...b]).size;
}

export function gpsNameScore(leftName: string, rightName: string) {
  if (!leftName || !rightName) return 0;
  if (leftName === rightName) return 1;
  const jac = jaccardTokens(leftName, rightName);
  const compactLeft = leftName.replace(/ /g, "");
  const compactRight = rightName.replace(/ /g, "");
  const lev = levenshteinSimilarity(compactLeft, compactRight);
  const leftTokens = tokensOf(leftName);
  const rightTokens = tokensOf(rightName);
  let tokenLev = 0;
  if (leftTokens.length && rightTokens.length) {
    const used = new Set<number>();
    let sum = 0;
    for (const token of leftTokens) {
      let best = 0;
      let bestIndex = -1;
      rightTokens.forEach((other, index) => {
        if (used.has(index)) return;
        const score = levenshteinSimilarity(token, other);
        if (score > best) {
          best = score;
          bestIndex = index;
        }
      });
      if (bestIndex >= 0) used.add(bestIndex);
      sum += best;
    }
    tokenLev = sum / Math.max(leftTokens.length, rightTokens.length);
  }
  return Math.max(jac, lev, tokenLev);
}

function namesIdentical(left: string, right: string) {
  if (!left || !right) return false;
  if (left === right) return true;
  return jaccardTokens(left, right) >= 0.95 && levenshteinSimilarity(left.replace(/ /g, ""), right.replace(/ /g, "")) >= 0.95;
}

function namesVeryClose(left: string, right: string) {
  if (namesIdentical(left, right)) return true;
  const jac = jaccardTokens(left, right);
  const lev = levenshteinSimilarity(left.replace(/ /g, ""), right.replace(/ /g, ""));
  const score = gpsNameScore(left, right);
  return jac >= 0.8 || lev >= 0.85 || score >= 0.85;
}

function nameInclusion(left: string, right: string) {
  const a = tokensOf(left);
  const b = tokensOf(right);
  if (!a.length || !b.length || a.length === b.length) return false;
  const [small, big] = a.length < b.length ? [a, b] : [b, a];
  const set = new Set(big);
  return small.every((token) => set.has(token));
}

function hasGps(hotel: GpsMatchHotel): hotel is GpsMatchHotel & { latitude: number; longitude: number } {
  return (
    hotel.latitude != null &&
    hotel.longitude != null &&
    Number.isFinite(hotel.latitude) &&
    Number.isFinite(hotel.longitude) &&
    Math.abs(hotel.latitude) <= 90 &&
    Math.abs(hotel.longitude) <= 180
  );
}

export function gpsMeters(left: GpsMatchHotel, right: GpsMatchHotel) {
  if (!hasGps(left) || !hasGps(right)) return null;
  const km = distanceKm({ lat: left.latitude, lng: left.longitude }, { lat: right.latitude, lng: right.longitude });
  return km == null ? null : km * 1000;
}

const CELL = 0.005;

function cellKey(lat: number, lng: number) {
  return `${Math.floor(lat / CELL)}:${Math.floor(lng / CELL)}`;
}

function neighborKeys(lat: number, lng: number) {
  const lat0 = Math.floor(lat / CELL);
  const lng0 = Math.floor(lng / CELL);
  const keys: string[] = [];
  for (let dLat = -2; dLat <= 2; dLat += 1) {
    for (let dLng = -2; dLng <= 2; dLng += 1) keys.push(`${lat0 + dLat}:${lng0 + dLng}`);
  }
  return keys;
}

type IndexedRatehawk = GpsMatchHotel & { latitude: number; longitude: number; norm: string };

function indexRatehawk(hotels: GpsMatchHotel[]) {
  const grid = new Map<string, IndexedRatehawk[]>();
  const byNameCity = new Map<string, GpsMatchHotel[]>();
  for (const hotel of hotels) {
    if (hotel.supplier !== "ratehawk") continue;
    const norm = normalizeGpsHotelName(hotel.name, hotel.city);
    const cityKey = gpsCityKey(hotel.city);
    if (norm && cityKey) {
      const key = `${norm}|${cityKey}`;
      const list = byNameCity.get(key) || [];
      list.push(hotel);
      byNameCity.set(key, list);
    }
    if (!hasGps(hotel)) continue;
    const indexed = { ...hotel, norm };
    const key = cellKey(hotel.latitude, hotel.longitude);
    const bucket = grid.get(key) || [];
    bucket.push(indexed);
    grid.set(key, bucket);
  }
  return { grid, byNameCity };
}

type ScoredCandidate = {
  hotel: GpsMatchHotel;
  meters: number | null;
  leftNorm: string;
  rightNorm: string;
  score: number;
  identical: boolean;
  close: boolean;
  inclusion: boolean;
  residenceConflict: boolean;
  refusal: string | null;
};

function scoreCandidate(left: GpsMatchHotel, right: GpsMatchHotel, meters: number | null): ScoredCandidate {
  const leftNorm = normalizeGpsHotelName(left.name, left.city || right.city);
  const rightNorm = normalizeGpsHotelName(right.name, right.city || left.city);
  const leftAlt = normalizeGpsHotelName(left.name, right.city);
  const rightAlt = normalizeGpsHotelName(right.name, left.city);
  const identical =
    namesIdentical(leftNorm, rightNorm) || namesIdentical(leftAlt, rightAlt) || namesIdentical(leftNorm, rightAlt);
  const close = identical || namesVeryClose(leftNorm, rightNorm) || namesVeryClose(leftAlt, rightAlt);
  const inclusion = !identical && (nameInclusion(leftNorm, rightNorm) || nameInclusion(leftAlt, rightAlt));
  const score = Math.max(gpsNameScore(leftNorm, rightNorm), gpsNameScore(leftAlt, rightAlt), identical ? 1 : 0);
  return {
    hotel: right,
    meters,
    leftNorm,
    rightNorm,
    score,
    identical,
    close,
    inclusion,
    residenceConflict: lodgingResidence(left.name) !== lodgingResidence(right.name),
    refusal: hotelMatchRefusal(placeOf(left), placeOf(right)),
  };
}

function candidateWorthKeeping(row: ScoredCandidate) {
  if (row.refusal) return false;
  return row.identical || row.close || row.inclusion || row.score >= 0.55;
}

function classifyBest(
  left: GpsMatchHotel,
  ranked: ScoredCandidate[],
  uniquenessHit: boolean
): Omit<GpsMatchDecision, "littleEmperorsId" | "city" | "littleEmperorsName"> {
  const best = ranked[0];
  if (!best) {
    return {
      ratehawkId: null,
      category: hasGps(left) ? "no_candidate" : "no_gps",
      status: "none",
      method: hasGps(left) ? "geo_name" : "name_city",
      confidence: 0,
      distanceMeters: null,
      ratehawkName: null,
      reason: hasGps(left) ? "Aucun candidat RateHawk dans le rayon." : "Hôtel Little Emperors sans GPS.",
    };
  }
  const second = ranked[1];
  const meters = best.meters;
  const method: "geo_name" | "name_city" = meters == null ? "name_city" : "geo_name";
  const confidence = Math.round(Math.min(1, Math.max(0, best.score)) * 1000) / 1000;
  const base = {
    ratehawkId: best.hotel.id,
    method,
    confidence,
    distanceMeters: meters == null ? null : Math.round(meters * 10) / 10,
    ratehawkName: best.hotel.name,
  };

  if (best.refusal) {
    return {
      ratehawkId: null,
      category: hasGps(left) ? "no_candidate" : "no_gps",
      status: "none",
      method,
      confidence: 0,
      distanceMeters: meters,
      ratehawkName: null,
      reason: "Refus automatique du rapprochement.",
    };
  }

  if (!hasGps(left) || best.meters == null) {
    const same =
      distinctiveHotelKey(left.name, left.city) === distinctiveHotelKey(best.hotel.name, best.hotel.city) || best.identical;
    if (same && gpsSameCity(left.city, best.hotel.city)) {
      return {
        ...base,
        category: "proposed_no_gps",
        status: "proposed",
        reason: "Sans GPS : tokens distinctifs identiques, ville cohérente.",
      };
    }
    return {
      ratehawkId: null,
      category: "no_gps",
      status: "none",
      method: "name_city",
      confidence: 0,
      distanceMeters: null,
      ratehawkName: null,
      reason: "Sans GPS, les tokens distinctifs ne sont pas identiques.",
    };
  }

  if (best.residenceConflict) {
    return {
      ratehawkId: null,
      category: "no_candidate",
      status: "none",
      method: "geo_name",
      confidence: 0,
      distanceMeters: meters,
      ratehawkName: null,
      reason: "Résidence, appartements ou villas d’un seul côté.",
    };
  }
  if (best.inclusion) {
    return {
      ratehawkId: null,
      category: "no_candidate",
      status: "none",
      method: "geo_name",
      confidence: 0,
      distanceMeters: meters,
      ratehawkName: null,
      reason: "Un nom est seulement contenu dans l’autre.",
    };
  }
  if (uniquenessHit) {
    return { ...base, category: "proposed_uniqueness", status: "proposed", reason: "Identifiant RateHawk déjà pris ou réclamé par plusieurs hôtels." };
  }
  if (second && best.score - second.score < GPS_AMBIGUITY_GAP) {
    const exactClear =
      best.identical &&
      meters != null &&
      meters <= GPS_EXACT_CLEAR_METERS &&
      second.meters != null &&
      second.meters > meters + GPS_RUNNER_FARTHER_METERS;
    if (!exactClear) {
      return { ...base, category: "proposed_ambiguity", status: "proposed", reason: "Deux candidats RateHawk trop proches en score." };
    }
  }

  if (best.identical && meters != null && meters <= GPS_AUTO_A_METERS) {
    return { ...base, category: "auto_A", status: "confirmed", confidence: Math.max(confidence, 0.98), reason: "Nom identique à 150 m ou moins." };
  }
  if (best.identical && meters != null && meters <= GPS_AUTO_B_METERS) {
    return { ...base, category: "auto_B", status: "confirmed", confidence: Math.max(confidence, 0.92), reason: "Nom identique entre 150 m et 300 m." };
  }
  if (best.close && !best.identical && meters != null && meters <= GPS_AUTO_C_METERS) {
    return { ...base, category: "auto_C", status: "confirmed", confidence: Math.max(confidence, 0.88), reason: "Nom très proche à 100 m ou moins." };
  }
  if (meters != null && meters <= GPS_CANDIDATE_METERS && (best.identical || best.close)) {
    return { ...base, category: "proposed_review", status: "proposed", reason: "Candidat dans le rayon, hors critères automatiques." };
  }
  return {
    ratehawkId: null,
    category: "no_candidate",
    status: "none",
    method: "geo_name",
    confidence: 0,
    distanceMeters: meters,
    ratehawkName: null,
    reason: "Aucun candidat assez proche.",
  };
}

function gpsCandidates(left: GpsMatchHotel, grid: Map<string, IndexedRatehawk[]>) {
  if (!hasGps(left)) return [];
  const found: ScoredCandidate[] = [];
  const seen = new Set<string>();
  for (const key of neighborKeys(left.latitude, left.longitude)) {
    for (const right of grid.get(key) || []) {
      if (seen.has(right.id)) continue;
      seen.add(right.id);
      const meters = gpsMeters(left, right);
      if (meters == null || meters > GPS_CANDIDATE_METERS) continue;
      const scored = scoreCandidate(left, right, meters);
      if (candidateWorthKeeping(scored)) found.push(scored);
    }
  }
  found.sort((a, b) => b.score - a.score || (a.meters ?? 9e9) - (b.meters ?? 9e9));
  return found;
}

function nameCityCandidates(left: GpsMatchHotel, byNameCity: Map<string, GpsMatchHotel[]>) {
  const norm = normalizeGpsHotelName(left.name, left.city);
  const key = `${norm}|${gpsCityKey(left.city)}`;
  const rows = byNameCity.get(key) || [];
  return rows
    .filter((hotel) => hotel.id)
    .map((hotel) => scoreCandidate(left, hotel, gpsMeters(left, hotel)))
    .filter(candidateWorthKeeping)
    .sort((a, b) => b.score - a.score);
}

function linkKey(provider: string, id: string) {
  return `${provider}|${id}`;
}

function lockedLink(link: ExistingSupplierLink | undefined) {
  if (!link) return false;
  return link.status === "confirmed" || link.status === "rejected" || link.method === "manual";
}

function gpsWriteDistanceRank(meters: number | null) {
  return meters == null || !Number.isFinite(meters) ? Number.POSITIVE_INFINITY : meters;
}

/** confirmed avant proposed, puis confiance, distance connue la plus courte, littleEmperorsId. */
function compareGpsLinkWrites(left: GpsLinkWrite, right: GpsLinkWrite) {
  if (left.status !== right.status) return left.status === "confirmed" ? -1 : 1;
  if (left.confidence !== right.confidence) return right.confidence - left.confidence;
  const leftDistance = gpsWriteDistanceRank(left.distanceMeters);
  const rightDistance = gpsWriteDistanceRank(right.distanceMeters);
  if (leftDistance !== rightDistance) return leftDistance - rightDistance;
  return left.littleEmperorsId.localeCompare(right.littleEmperorsId, "en", { numeric: true });
}

function dedupeGpsLinkWrites(writes: GpsLinkWrite[]) {
  const winners = new Map<string, GpsLinkWrite>();
  for (const write of writes) {
    const current = winners.get(write.ratehawkId);
    if (!current || compareGpsLinkWrites(write, current) < 0) winners.set(write.ratehawkId, write);
  }
  return writes.filter((write) => winners.get(write.ratehawkId) === write);
}

/**
 * Rapproche Little Emperors → RateHawk par GPS, sans regrouper par ville.
 * Auto A/B/C confirment. Les garde-fous restent en proposed.
 */
export function matchLittleEmperorsToRatehawk(
  little: GpsMatchHotel[],
  ratehawk: GpsMatchHotel[],
  existing: ExistingSupplierLink[] = []
): GpsMatchDecision[] {
  const { grid, byNameCity } = indexRatehawk(ratehawk);
  const existingByHotel = new Map(existing.map((row) => [linkKey(row.provider, row.providerHotelId), row]));
  const confirmedRatehawk = new Map<string, string>();
  const leCanonical = new Map<string, string>();
  for (const link of existing) {
    if (link.provider === "little_emperors" && link.status === "confirmed") leCanonical.set(link.providerHotelId, link.canonicalId);
    if (link.provider === "ratehawk" && link.status === "confirmed") confirmedRatehawk.set(link.providerHotelId, link.canonicalId);
  }

  type Draft = { left: GpsMatchHotel; ranked: ScoredCandidate[] };
  const drafts: Draft[] = [];
  const claims = new Map<string, string[]>();

  for (const left of little) {
    if (left.supplier !== "little_emperors" || !left.id.trim()) continue;
    const ranked = hasGps(left) ? gpsCandidates(left, grid) : nameCityCandidates(left, byNameCity);
    drafts.push({ left, ranked });
    const best = ranked[0];
    if (best) {
      const list = claims.get(best.hotel.id) || [];
      list.push(left.id);
      claims.set(best.hotel.id, list);
    }
  }

  return drafts.map(({ left, ranked }) => {
    const best = ranked[0];
    let uniquenessHit = false;
    if (best) {
      const claimed = claims.get(best.hotel.id) || [];
      if (claimed.length > 1) uniquenessHit = true;
      const confirmedCanonical = confirmedRatehawk.get(best.hotel.id);
      const leCanon = leCanonical.get(left.id);
      if (confirmedCanonical && leCanon && confirmedCanonical !== leCanon) uniquenessHit = true;
      if (confirmedCanonical && !leCanon) uniquenessHit = true;
      const existingRh = existingByHotel.get(linkKey("ratehawk", best.hotel.id));
      if (existingRh?.status === "confirmed" && existingRh.canonicalId !== leCanon) uniquenessHit = true;
    }
    const classified = classifyBest(left, ranked, uniquenessHit);
    return {
      littleEmperorsId: left.id,
      city: left.city,
      littleEmperorsName: left.name,
      ...classified,
    };
  });
}

/**
 * N’écrit jamais par-dessus un lien RateHawk confirmed, rejected ou manuel.
 * Le lien Little Emperors d’import (confirmed) ne verrouille pas l’écriture RateHawk.
 * Un ratehawkId n’apparaît qu’une fois : confirmed, puis confiance, puis distance.
 */
export function planGpsLinkWrites(decisions: GpsMatchDecision[], existing: ExistingSupplierLink[]) {
  const existingByHotel = new Map(existing.map((row) => [linkKey(row.provider, row.providerHotelId), row]));
  const canonicalByLe = new Map<string, string>();
  const lockedRatehawkCanonicals = new Set<string>();
  for (const row of existing) {
    if (row.provider === "little_emperors") canonicalByLe.set(row.providerHotelId, row.canonicalId);
    if (row.provider === "ratehawk" && lockedLink(row)) lockedRatehawkCanonicals.add(row.canonicalId);
  }
  const writes: GpsLinkWrite[] = [];
  let skippedLocked = 0;
  for (const decision of decisions) {
    if (!decision.ratehawkId || (decision.status !== "confirmed" && decision.status !== "proposed")) continue;
    const current = existingByHotel.get(linkKey("ratehawk", decision.ratehawkId));
    const canonicalId = canonicalByLe.get(decision.littleEmperorsId);
    const canonicalLocked = Boolean(canonicalId && lockedRatehawkCanonicals.has(canonicalId));
    if (lockedLink(current) || canonicalLocked) {
      skippedLocked += 1;
      continue;
    }
    writes.push({
      littleEmperorsId: decision.littleEmperorsId,
      ratehawkId: decision.ratehawkId,
      status: decision.status,
      method: decision.method,
      confidence: decision.confidence,
      distanceMeters: decision.distanceMeters,
      category: decision.category,
    });
  }
  return { writes: dedupeGpsLinkWrites(writes), skippedLocked };
}

export function summarizeGpsMatches(decisions: GpsMatchDecision[], writes: GpsLinkWrite[], skippedLocked: number): GpsMatchReport {
  const totals: Record<string, number> = {
    auto_A: 0,
    auto_B: 0,
    auto_C: 0,
    proposed_residence: 0,
    proposed_inclusion: 0,
    proposed_ambiguity: 0,
    proposed_uniqueness: 0,
    proposed_no_gps: 0,
    proposed_review: 0,
    no_candidate: 0,
    no_gps: 0,
  };
  const cities = new Map<string, number>();
  for (const decision of decisions) {
    totals[decision.category] = (totals[decision.category] || 0) + 1;
    if (decision.status === "confirmed" || decision.status === "proposed") {
      const city = decision.city.trim() || "Ville inconnue";
      cities.set(city, (cities.get(city) || 0) + 1);
    }
  }
  const topCities = [...cities.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr"))
    .slice(0, 12)
    .map(([city, count]) => ({ city, count }));
  return { decisions, writes, skippedLocked, totals, topCities };
}

export function sampleGpsDecisions(decisions: GpsMatchDecision[], status: "confirmed" | "proposed", limit = 8) {
  return decisions
    .filter((row) => row.status === status)
    .slice(0, limit)
    .map((row) => ({
      categorie: row.category,
      little_emperors: `${row.littleEmperorsId} · ${row.littleEmperorsName}`,
      ratehawk: row.ratehawkId ? `${row.ratehawkId} · ${row.ratehawkName}` : null,
      ville: row.city,
      distance_m: row.distanceMeters,
      score: row.confidence,
      raison: row.reason,
    }));
}
