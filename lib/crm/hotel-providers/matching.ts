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
  athina: "athens",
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
  cologne: "cologne",
  koln: "cologne",
  zurich: "zurich",
  "saint barthelemy": "saint barthelemy",
  "st barts": "saint barthelemy",
  "saint barth": "saint barthelemy",
};

/** Variantes de langue retirées du nom, en plus des alias déjà connus. */
export const CITY_NAME_VARIANTS: Record<string, string[]> = {
  milan: ["milan", "milano"],
  rome: ["rome", "roma"],
  london: ["london", "londres"],
  geneva: ["geneva", "geneve"],
  venice: ["venice", "venise", "venezia"],
  florence: ["florence", "firenze"],
  munich: ["munich", "munchen", "muenchen"],
  vienna: ["vienna", "vienne", "wien"],
  barcelona: ["barcelona", "barcelone"],
  seville: ["seville", "sevilla"],
  athens: ["athens", "athenes", "athina"],
  brussels: ["brussels", "bruxelles"],
  lisbon: ["lisbon", "lisboa", "lisbonne"],
  copenhagen: ["copenhagen", "copenhague"],
  prague: ["prague", "praha"],
  moscow: ["moscow", "moscou"],
  beijing: ["beijing", "pekin"],
  singapore: ["singapore", "singapour"],
  mallorca: ["mallorca", "majorca", "majorque"],
  cologne: ["cologne", "koln", "koeln"],
  zurich: ["zurich"],
  warsaw: ["warsaw", "varsovie"],
  "hong kong": ["hong kong"],
  phuket: ["phuket"],
  hawaii: ["hawaii", "hawai"],
  crete: ["crete", "kreta", "kriti"],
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
  "suite",
  "a",
  "an",
  "of",
  "by",
  "at",
]);

/** Adjectifs et mots de standing : jamais suffisants pour rapprocher deux hôtels. */
export const GENERIC_HOTEL_TOKENS = new Set([
  "grand",
  "palace",
  "royal",
  "luxury",
  "boutique",
  "central",
  "city",
  "center",
  "centre",
  "park",
  "plaza",
  "premier",
  "select",
  "collection",
  "international",
  "continental",
]);

const COLLECTION_PHRASES = [
  "small luxury hotels of the world",
  "small luxury hotels",
  "leading hotels of the world",
  "leading hotels",
  "the unbound collection by hyatt",
  "the unbound collection",
  "unbound collection",
  "autograph collection",
  "curio collection by hilton",
  "curio collection",
  "a tribute portfolio hotel",
  "tribute portfolio",
  "luxury collection",
  "preferred hotels and resorts",
  "preferred hotels",
  "design hotels",
  "auberge resorts collection",
  "dorchester collection",
  "relais and chateaux",
  "relais chateaux",
  "oetker collection",
  "oetker hotels",
  "member of leading hotels of the world",
  "member of small luxury hotels",
  "member of",
  "newly renovated",
  "mgallery",
  "maybourne",
  "by ihg",
  "by hilton",
  "by marriott",
  "by hyatt",
].sort((a, b) => b.length - a.length);

/**
 * Enseignes et sous-marques. L’ordre n’importe pas : la plus longue phrase gagne.
 * Deux signatures différentes, ou une enseigne d’un seul côté, refusent le rapprochement.
 */
const BRAND_PHRASES: { phrase: string; id: string }[] = [
  { phrase: "four seasons", id: "four_seasons" },
  { phrase: "ritz carlton", id: "ritz_carlton" },
  { phrase: "st regis", id: "st_regis" },
  { phrase: "saint regis", id: "st_regis" },
  { phrase: "park hyatt", id: "park_hyatt" },
  { phrase: "grand hyatt", id: "grand_hyatt" },
  { phrase: "hyatt regency", id: "hyatt_regency" },
  { phrase: "hyatt place", id: "hyatt_place" },
  { phrase: "hyatt house", id: "hyatt_house" },
  { phrase: "andaz", id: "andaz" },
  { phrase: "waldorf astoria", id: "waldorf" },
  { phrase: "conrad", id: "conrad" },
  { phrase: "hilton", id: "hilton" },
  { phrase: "jw marriott", id: "jw_marriott" },
  { phrase: "marriott", id: "marriott" },
  { phrase: "sheraton", id: "sheraton" },
  { phrase: "westin", id: "westin" },
  { phrase: "le meridien", id: "le_meridien" },
  { phrase: "renaissance", id: "renaissance" },
  { phrase: "courtyard", id: "courtyard" },
  { phrase: "sofitel", id: "sofitel" },
  { phrase: "pullman", id: "pullman" },
  { phrase: "novotel", id: "novotel" },
  { phrase: "mercure", id: "mercure" },
  { phrase: "ibis", id: "ibis" },
  { phrase: "mgallery", id: "mgallery" },
  { phrase: "fairmont", id: "fairmont" },
  { phrase: "raffles", id: "raffles" },
  { phrase: "swissotel", id: "swissotel" },
  { phrase: "movenpick", id: "movenpick" },
  { phrase: "mandarin oriental", id: "mandarin_oriental" },
  { phrase: "intercontinental", id: "intercontinental" },
  { phrase: "crowne plaza", id: "crowne_plaza" },
  { phrase: "holiday inn", id: "holiday_inn" },
  { phrase: "kimpton", id: "kimpton" },
  { phrase: "rosewood", id: "rosewood" },
  { phrase: "aman", id: "aman" },
  { phrase: "bulgari", id: "bulgari" },
  { phrase: "bvlgari", id: "bulgari" },
  { phrase: "six senses", id: "six_senses" },
  { phrase: "anantara", id: "anantara" },
  { phrase: "tivoli", id: "tivoli" },
  { phrase: "avani", id: "avani" },
  { phrase: "bellagio", id: "bellagio" },
  { phrase: "paris las vegas", id: "paris_las_vegas" },
  { phrase: "radisson blu", id: "radisson_blu" },
  { phrase: "radisson", id: "radisson" },
  { phrase: "hyatt", id: "hyatt" },
  { phrase: "w", id: "w" },
].sort((a, b) => b.phrase.length - a.phrase.length);

const LODGING_TOKENS = new Set([
  "residence",
  "residences",
  "apartment",
  "apartments",
  "appartement",
  "appartements",
  "bnb",
  "hostel",
  "hostels",
  "getaway",
  "studio",
  "studios",
  "condo",
  "condos",
  "villa",
  "villas",
]);

const PRIVATE_RENTAL_TOKENS = new Set(["bnb", "getaway", "hostel", "hostels"]);

const NEIGHBORHOOD_HINTS = new Set([
  "airport",
  "aeroport",
  "downtown",
  "otemachi",
  "marunouchi",
  "shinjuku",
  "shibuya",
  "ginza",
  "roppongi",
  "left",
  "right",
  "bank",
  "rive",
  "gauche",
  "droite",
  "beach",
  "harbour",
  "harbor",
  "marina",
  "station",
  "gare",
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

function cityCanonical(city: string) {
  const folded = foldHotelLabel((city.split(",")[0] || city).trim());
  if (!folded) return "";
  if (AGENCY_CITY_ALIASES[folded]) return AGENCY_CITY_ALIASES[folded];
  if (CITY_ALIASES[folded]) return CITY_ALIASES[folded];
  for (const [canonical, variants] of Object.entries(CITY_NAME_VARIANTS)) {
    if (variants.includes(folded) || canonical === folded) return canonical;
  }
  return folded;
}

/** Ville pliée, avec les alias agence puis les alias déjà partagés (Milano = Milan). */
export function cityMatchKey(city: string) {
  return cityCanonical(city);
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
  for (const variant of CITY_NAME_VARIANTS[matched] || []) keys.add(variant);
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

function stripParentheticals(name: string) {
  return name.replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ");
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

export function cityDropTokens(city: string) {
  const drop = new Set<string>();
  const canonical = cityCanonical(city);
  const variants = new Set<string>([foldHotelLabel(city), canonical, ...(CITY_NAME_VARIANTS[canonical] || [])]);
  for (const [alias, target] of Object.entries(CITY_ALIASES)) {
    if (target === canonical || alias === canonical) {
      variants.add(alias);
      variants.add(target);
    }
  }
  for (const [alias, target] of Object.entries(AGENCY_CITY_ALIASES)) {
    if (target === canonical || alias === canonical) {
      variants.add(alias);
      variants.add(target);
    }
  }
  for (const variant of variants) {
    for (const token of variant.split(" ")) if (token) drop.add(token);
  }
  return drop;
}

function rawTokens(name: string) {
  return stripCollections(foldHotelLabel(stripParentheticals(name)))
    .split(" ")
    .filter(Boolean);
}

/** Mots du nom, sans collection, mots vides, ni variantes de ville. */
export function hotelNameTokens(name: string, city: string) {
  const dropCity = cityDropTokens(city);
  const kept = rawTokens(name).filter((token) => !NAME_DROP.has(token));
  const withoutCity = kept.filter((token) => !dropCity.has(token));
  return withoutCity.length ? withoutCity : kept;
}

/** Tokens distinctifs : les génériques sortent s’il reste un vrai nom. */
export function distinctiveHotelTokens(name: string, city: string) {
  const tokens = hotelNameTokens(name, city);
  const distinctive = tokens.filter((token) => !GENERIC_HOTEL_TOKENS.has(token));
  return distinctive.length ? distinctive : tokens;
}

function tokenKey(tokens: string[]) {
  return [...new Set(tokens)].sort().join(" ");
}

function levenshteinSimilarity(left: string, right: string) {
  if (left === right) return 1;
  if (!left.length || !right.length) return 0;
  const prev = new Array<number>(right.length + 1);
  const curr = new Array<number>(right.length + 1);
  for (let j = 0; j <= right.length; j += 1) prev[j] = j;
  for (let i = 1; i <= left.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= right.length; j += 1) prev[j] = curr[j];
  }
  return 1 - prev[right.length] / Math.max(left.length, right.length);
}

export function distinctiveHotelKey(name: string, city: string) {
  return tokenKey(distinctiveHotelTokens(name, city));
}

function brandSignature(name: string) {
  const folded = ` ${stripCollections(foldHotelLabel(stripParentheticals(name)))} `;
  for (const brand of BRAND_PHRASES) {
    if (folded.includes(` ${brand.phrase} `)) return brand.id;
  }
  return null;
}

function lodgingKind(name: string) {
  const folded = foldHotelLabel(stripParentheticals(name));
  const tokens = folded.split(" ").filter(Boolean);
  const lodging = tokens.some((token) => LODGING_TOKENS.has(token)) || /\b\d+\s*(b|bd|br|bed|beds)\b/.test(folded);
  const privateRental =
    tokens.some((token) => PRIVATE_RENTAL_TOKENS.has(token)) ||
    folded.includes("b and b") ||
    /\b\d+\s*(b|bd|br)\b/.test(folded);
  return { lodging, privateRental };
}

function neighborhoodTokens(name: string, city: string) {
  return distinctiveHotelTokens(name, city).filter((token) => NEIGHBORHOOD_HINTS.has(token) || token.length >= 6);
}

function gpsMetersOf(left: MatchPlace, right: MatchPlace) {
  if (left.lat == null || left.lng == null || right.lat == null || right.lng == null) return null;
  const km = distanceKm({ lat: left.lat, lng: left.lng }, { lat: right.lat, lng: right.lng });
  return km == null ? null : km * 1000;
}

export function namesStrictlyEqual(left: MatchPlace, right: MatchPlace) {
  const city = left.city || right.city;
  const a = tokenKey(hotelNameTokens(left.name, city));
  const b = tokenKey(hotelNameTokens(right.name, city));
  if (a && a === b) return true;
  const aAlt = tokenKey(hotelNameTokens(left.name, right.city));
  const bAlt = tokenKey(hotelNameTokens(right.name, left.city));
  return Boolean(aAlt && aAlt === bAlt);
}

/**
 * Refus immédiat : aucun match, ni proposed ni confirmed.
 * Marque, quartier, type d’hébergement, génériques seuls, inclusion sans GPS.
 */
export function hotelMatchRefusal(left: MatchPlace, right: MatchPlace): string | null {
  const city = left.city || right.city;
  const leftBrand = brandSignature(left.name);
  const rightBrand = brandSignature(right.name);
  if (leftBrand && rightBrand && leftBrand !== rightBrand) return "marque";
  if ((leftBrand && !rightBrand) || (!leftBrand && rightBrand)) return "marque";

  const leftLodging = lodgingKind(left.name);
  const rightLodging = lodgingKind(right.name);
  const meters = gpsMetersOf(left, right);
  if (leftLodging.lodging !== rightLodging.lodging) {
    const identical = namesStrictlyEqual(left, right);
    const close = meters != null && meters < 50;
    const rental = leftLodging.privateRental || rightLodging.privateRental;
    if (!identical || !close || rental) return "type";
  }

  const leftDist = distinctiveHotelTokens(left.name, city);
  const rightDist = distinctiveHotelTokens(right.name, city);
  const sharedDistinctive = leftDist.filter((token) => rightDist.includes(token) && !GENERIC_HOTEL_TOKENS.has(token));
  const leftKey = distinctiveHotelKey(left.name, city).replace(/ /g, "");
  const rightKey = distinctiveHotelKey(right.name, city).replace(/ /g, "");
  const spellingClose = leftKey && rightKey && levenshteinSimilarity(leftKey, rightKey) >= 0.85;
  if (!sharedDistinctive.length && !spellingClose) return "generique";

  const leftHood = neighborhoodTokens(left.name, city);
  const rightHood = neighborhoodTokens(right.name, city);
  const leftOnly = leftHood.filter((token) => !rightHood.includes(token) && !rightDist.includes(token));
  const rightOnly = rightHood.filter((token) => !leftHood.includes(token) && !leftDist.includes(token));
  if (leftOnly.length && rightOnly.length) {
    if (meters == null || meters > 150) return "quartier";
  }
  const airportConflict =
    (leftDist.includes("airport") || leftDist.includes("aeroport")) !==
    (rightDist.includes("airport") || rightDist.includes("aeroport"));
  if (airportConflict && (meters == null || meters > 150)) return "quartier";

  if (meters == null && !namesStrictlyEqual(left, right)) return "sans_gps";
  return null;
}

function containedName(left: string, right: string, city: string) {
  const a = hotelNameTokens(left, city);
  const b = hotelNameTokens(right, city);
  if (a.length < 1 || b.length < 1 || a.length === b.length) return false;
  const [small, big] = a.length < b.length ? [a, b] : [b, a];
  if (small.every((token) => GENERIC_HOTEL_TOKENS.has(token))) return false;
  if (small.join(" ").length < 4) return false;
  const set = new Set(big);
  return small.every((token) => set.has(token));
}

/** Similarité de Jaccard sur les mots du nom, génériques compris, ville et collections retirées. */
export function hotelNameScore(left: string, right: string, city = "") {
  const a = hotelNameTokens(left, city);
  const b = hotelNameTokens(right, city);
  if (!a.length || !b.length) return 0;
  const rightSet = new Set(b);
  let shared = 0;
  for (const token of new Set(a)) if (rightSet.has(token)) shared += 1;
  const union = new Set([...a, ...b]).size;
  return union ? shared / union : 0;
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
 * À revoir : nom proche dans le rayon, ou égalité stricte sans GPS.
 * Un refus (marque, quartier, type, génériques, inclusion sans GPS) rend aucun match.
 * Sans GPS, le statut n’est jamais confirmé. Au-delà de 400 m, les hôtels restent séparés.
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
  const refusal = hotelMatchRefusal(left, right);
  if (refusal) {
    return { status: "none", method: distance != null ? "geo_name" : "name_city", score, distanceMeters };
  }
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
  if (citiesAgree && namesStrictlyEqual(left, right)) {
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
