import { countryName } from "@/lib/crm/countries";
import { PHOTOGRAPHED_CITIES } from "@/lib/crm/cover-coords";
import { isCatalogCity } from "@/lib/crm/cover-catalog";
import { searchPlace } from "@/lib/crm/expedia/places";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { hotelCountryCode } from "./country";
import { cityMatchKey, distanceKm } from "./matching";

export type AgencyDestinationPlace = {
  city: string;
  countryCode: string;
  coords: { lat: number; lng: number };
  /** Texte RateHawk : la graphie locale évite l’homonyme (Milano, pas Milan Ohio). */
  ratehawkQuery: string;
};

type PlaceRow = AgencyDestinationPlace & { keys: string[] };

/**
 * Points agence pour les villes absentes du catalogue photo, et homonymes.
 * `city-names.ts` et le catalogue photo restent inchangés : le client les lit.
 */
const AGENCY_PLACES: PlaceRow[] = [
  { keys: ["milan", "milano"], city: "Milan", countryCode: "IT", coords: { lat: 45.4642, lng: 9.19 }, ratehawkQuery: "Milano" },
  { keys: ["rome", "roma"], city: "Rome", countryCode: "IT", coords: { lat: 41.89193, lng: 12.51133 }, ratehawkQuery: "Roma" },
  { keys: ["naples", "napoli"], city: "Naples", countryCode: "IT", coords: { lat: 40.8518, lng: 14.2681 }, ratehawkQuery: "Napoli" },
  { keys: ["venice", "venise", "venezia"], city: "Venise", countryCode: "IT", coords: { lat: 45.43719, lng: 12.33459 }, ratehawkQuery: "Venezia" },
  { keys: ["florence", "firenze"], city: "Florence", countryCode: "IT", coords: { lat: 43.7696, lng: 11.2558 }, ratehawkQuery: "Firenze" },
  { keys: ["athens", "athenes", "athina"], city: "Athènes", countryCode: "GR", coords: { lat: 37.9838, lng: 23.7275 }, ratehawkQuery: "Athens" },
  { keys: ["vienna", "vienne", "wien"], city: "Vienne", countryCode: "AT", coords: { lat: 48.20835, lng: 16.3725 }, ratehawkQuery: "Wien" },
  { keys: ["paris"], city: "Paris", countryCode: "FR", coords: { lat: 48.85341, lng: 2.3488 }, ratehawkQuery: "Paris" },
  { keys: ["london", "londres"], city: "Londres", countryCode: "GB", coords: { lat: 51.50853, lng: -0.12574 }, ratehawkQuery: "London" },
  { keys: ["dubai"], city: "Dubaï", countryCode: "AE", coords: { lat: 25.07725, lng: 55.30927 }, ratehawkQuery: "Dubai" },
  { keys: ["new york", "nyc"], city: "New York", countryCode: "US", coords: { lat: 40.71427, lng: -74.00597 }, ratehawkQuery: "New York" },
  { keys: ["marrakech", "marrakesh"], city: "Marrakech", countryCode: "MA", coords: { lat: 31.62583, lng: -7.98916 }, ratehawkQuery: "Marrakech" },
  { keys: ["tel aviv", "telaviv", "tel aviv yafo", "tel aviv jaffa"], city: "Tel Aviv", countryCode: "IL", coords: { lat: 32.08088, lng: 34.78057 }, ratehawkQuery: "Tel Aviv" },
  { keys: ["jerusalem", "yerushalayim"], city: "Jérusalem", countryCode: "IL", coords: { lat: 31.7683, lng: 35.2137 }, ratehawkQuery: "Jerusalem" },
];

const US_HINT =
  /\b(ohio|oh|texas|tx|usa|united states|etats unis|etats-unis|florida|fl|sandusky|norwalk|cedar point)\b/;

const US_PLACES: PlaceRow[] = [
  { keys: ["milan"], city: "Milan", countryCode: "US", coords: { lat: 41.2976, lng: -82.6055 }, ratehawkQuery: "Milan, Ohio" },
  { keys: ["paris"], city: "Paris", countryCode: "US", coords: { lat: 33.6609, lng: -95.5555 }, ratehawkQuery: "Paris, Texas" },
  { keys: ["naples"], city: "Naples", countryCode: "US", coords: { lat: 26.142, lng: -81.7948 }, ratehawkQuery: "Naples, Florida" },
  { keys: ["athens"], city: "Athens", countryCode: "US", coords: { lat: 33.9519, lng: -83.3576 }, ratehawkQuery: "Athens, Georgia" },
  { keys: ["florence"], city: "Florence", countryCode: "US", coords: { lat: 34.7998, lng: -87.6773 }, ratehawkQuery: "Florence, Alabama" },
  { keys: ["rome"], city: "Rome", countryCode: "US", coords: { lat: 34.257, lng: -85.1647 }, ratehawkQuery: "Rome, Georgia" },
  { keys: ["venice"], city: "Venice", countryCode: "US", coords: { lat: 27.0998, lng: -82.4543 }, ratehawkQuery: "Venice, Florida" },
  { keys: ["vienna"], city: "Vienna", countryCode: "US", coords: { lat: 38.9012, lng: -77.2653 }, ratehawkQuery: "Vienna, Virginia" },
];

/** Au-delà, un hôtel n’appartient plus à la ville demandée. Jérusalem (~54 km) sort de Tel Aviv. */
export const DESTINATION_KEEP_RADIUS_KM = 25;
/** Une autre commune n’entre que si elle est collée au centre. */
export const DESTINATION_NEARBY_CITY_KM = 8;

/**
 * Faux voisins : une station ou une commune distincte, même à moins de 8 km.
 * Les clés sont pliées (sans accent ni casse). Le filtre porte sur `hotelCity`, jamais sur le nom.
 */
const EXCLUDED_NEARBY_CITIES: Record<string, readonly string[]> = {
  courchevel: ["meribel", "meribel mottaret", "les allues", "brides les bains", "bozel", "tania", "la tania"],
  paris: [
    "bagnolet",
    "montreuil",
    "saint ouen",
    "clichy",
    "levallois perret",
    "ivry sur seine",
    "vincennes",
    "issy les moulineaux",
    "boulogne billancourt",
    "neuilly sur seine",
    "courbevoie",
    "puteaux",
  ],
};

function foldedQuery(value: string) {
  return foldHotelLabel((value.split(",")[0] || value).trim());
}

function cityKeyOf(value: string) {
  const folded = foldHotelLabel(value);
  const stripped = folded
    .replace(US_HINT, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cityMatchKey(stripped || value) || stripped || foldedQuery(value);
}

function wantsUnitedStates(value: string) {
  return US_HINT.test(foldHotelLabel(value));
}

function rowFor(rows: PlaceRow[], key: string) {
  return rows.find((row) => row.keys.includes(key) || row.keys.includes(cityMatchKey(key))) ?? null;
}

function asPlace(row: PlaceRow): AgencyDestinationPlace {
  return { city: row.city, countryCode: row.countryCode, coords: row.coords, ratehawkQuery: row.ratehawkQuery };
}

/**
 * Ville agence : GPS, pays, et requête RateHawk.
 * « Milan » sans précision = Italie. « Milan, Ohio » reste aux États-Unis.
 */
function editDistance(left: string, right: string) {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  const prev = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const nextDiag = prev[j]!;
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + cost);
      diag = nextDiag;
    }
  }
  return prev[right.length]!;
}

function fuzzyCityLimit(value: string) {
  if (value.length >= 8) return 2;
  if (value.length >= 5) return 1;
  return 0;
}

/** Ville connue, alias, ou faute de frappe proche (« Tel Avivv » → Tel Aviv). */
export function resolveAgencyDestination(destination: string, city = ""): AgencyDestinationPlace | null {
  const source = (city || destination).trim();
  if (source.length < 2) return null;
  const folded = foldedQuery(source);
  const key = cityKeyOf(source) || cityMatchKey(source) || folded;
  if (wantsUnitedStates(source) || wantsUnitedStates(destination)) {
    const us = rowFor(US_PLACES, key) || rowFor(US_PLACES, folded);
    if (us) return asPlace(us);
  }
  const agency = rowFor(AGENCY_PLACES, folded) || rowFor(AGENCY_PLACES, key);
  if (agency) return asPlace(agency);
  const photo = searchPlace(source, city);
  if (photo.coords) {
    return {
      city: photo.city,
      countryCode: "",
      coords: photo.coords,
      ratehawkQuery: photo.city,
    };
  }
  const limit = fuzzyCityLimit(folded);
  if (!limit) return null;
  let best: { row: PlaceRow; distance: number } | null = null;
  for (const row of AGENCY_PLACES) {
    for (const alias of row.keys) {
      const distance = editDistance(folded, alias);
      if (distance > 0 && distance <= limit && (!best || distance < best.distance)) best = { row, distance };
    }
  }
  for (const row of PHOTOGRAPHED_CITIES) {
    const alias = foldHotelLabel(row.key);
    const distance = editDistance(folded, alias);
    if (distance > 0 && distance <= limit && (!best || distance < best.distance)) {
      best = {
        row: {
          keys: [alias],
          city: row.key.replace(/\b\w/g, (letter) => letter.toUpperCase()),
          countryCode: row.country.toUpperCase(),
          coords: { lat: row.lat, lng: row.lon },
          ratehawkQuery: row.key,
        },
        distance,
      };
    }
  }
  return best ? asPlace(best.row) : null;
}

export function suggestAgencyDestination(destination: string, city = "") {
  return resolveAgencyDestination(destination, city);
}

export function destinationCountryCode(destination: string, city = "") {
  return resolveAgencyDestination(destination, city)?.countryCode || "";
}

export type AgencyCountryPlace = {
  countryCode: string;
  name: string;
  englishName: string;
  city: string;
  coords: { lat: number; lng: number };
  ratehawkQuery: string;
};

/** Capitales et points d’entrée pour une recherche pays. */
const COUNTRY_HUBS: Record<string, { city: string; coords: { lat: number; lng: number }; ratehawkQuery: string }> = {
  FR: { city: "Paris", coords: { lat: 48.85341, lng: 2.3488 }, ratehawkQuery: "France" },
  IT: { city: "Rome", coords: { lat: 41.89193, lng: 12.51133 }, ratehawkQuery: "Italy" },
  CH: { city: "Zurich", coords: { lat: 47.3769, lng: 8.5417 }, ratehawkQuery: "Switzerland" },
  ES: { city: "Madrid", coords: { lat: 40.4168, lng: -3.7038 }, ratehawkQuery: "Spain" },
  PT: { city: "Lisbonne", coords: { lat: 38.70775, lng: -9.13659 }, ratehawkQuery: "Portugal" },
  GB: { city: "Londres", coords: { lat: 51.50853, lng: -0.12574 }, ratehawkQuery: "United Kingdom" },
  DE: { city: "Berlin", coords: { lat: 52.52, lng: 13.405 }, ratehawkQuery: "Germany" },
  AT: { city: "Vienne", coords: { lat: 48.20835, lng: 16.3725 }, ratehawkQuery: "Austria" },
  GR: { city: "Athènes", coords: { lat: 37.9838, lng: 23.7275 }, ratehawkQuery: "Greece" },
  NL: { city: "Amsterdam", coords: { lat: 52.37403, lng: 4.88969 }, ratehawkQuery: "Netherlands" },
  BE: { city: "Bruxelles", coords: { lat: 50.8503, lng: 4.3517 }, ratehawkQuery: "Belgium" },
  US: { city: "New York", coords: { lat: 40.71427, lng: -74.00597 }, ratehawkQuery: "United States" },
  AE: { city: "Dubaï", coords: { lat: 25.07725, lng: 55.30927 }, ratehawkQuery: "United Arab Emirates" },
  MA: { city: "Marrakech", coords: { lat: 31.62583, lng: -7.98916 }, ratehawkQuery: "Morocco" },
  SC: { city: "Mahé", coords: { lat: -4.6796, lng: 55.492 }, ratehawkQuery: "Seychelles" },
  MV: { city: "Malé", coords: { lat: 4.17521, lng: 73.50916 }, ratehawkQuery: "Maldives" },
  TH: { city: "Bangkok", coords: { lat: 13.7563, lng: 100.5018 }, ratehawkQuery: "Thailand" },
  JP: { city: "Tokyo", coords: { lat: 35.6895, lng: 139.69171 }, ratehawkQuery: "Japan" },
  ID: { city: "Bali", coords: { lat: -8.22713, lng: 115.19192 }, ratehawkQuery: "Indonesia" },
  MU: { city: "Maurice", coords: { lat: -20.1609, lng: 57.5012 }, ratehawkQuery: "Mauritius" },
  TR: { city: "Istanbul", coords: { lat: 41.01384, lng: 28.94966 }, ratehawkQuery: "Turkey" },
  HR: { city: "Dubrovnik", coords: { lat: 42.64125, lng: 18.10909 }, ratehawkQuery: "Croatia" },
  MC: { city: "Monaco", coords: { lat: 43.7384, lng: 7.4246 }, ratehawkQuery: "Monaco" },
};

function englishCountryName(iso2: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(iso2) || iso2;
  } catch {
    return iso2;
  }
}

function photographedHub(countryCode: string) {
  const row = PHOTOGRAPHED_CITIES.find((city) => city.country.toUpperCase() === countryCode);
  if (!row) return null;
  return {
    city: row.key.replace(/\b\w/g, (letter) => letter.toUpperCase()),
    coords: { lat: row.lat, lng: row.lon },
    ratehawkQuery: englishCountryName(countryCode),
  };
}

function countryQueryIsExact(value: string, countryCode: string) {
  const folded = foldHotelLabel(value);
  if (!folded) return false;
  if (folded === countryCode.toLowerCase() && value.trim().length === 2) return true;
  const french = foldHotelLabel(countryName(countryCode));
  const english = foldHotelLabel(englishCountryName(countryCode));
  return folded === french || folded === english;
}

/**
 * Pays saisi tel quel (« Italie », « Italy », « Suisse », « Seychelles »).
 * Une ville du catalogue (Paris, Singapour) reste une ville.
 */
export function resolveAgencyCountry(value: string): AgencyCountryPlace | null {
  const source = (value.split(",")[0] || value).trim();
  if (source.length < 2) return null;
  if (resolveAgencyDestination(source)) return null;
  const folded = foldHotelLabel(source);
  if (isCatalogCity(folded) || isCatalogCity(cityMatchKey(source))) return null;
  const countryCode = hotelCountryCode(source);
  if (!countryCode || !countryQueryIsExact(source, countryCode)) return null;
  const hub = COUNTRY_HUBS[countryCode] || photographedHub(countryCode);
  if (!hub) return null;
  return {
    countryCode,
    name: countryName(countryCode) || source,
    englishName: englishCountryName(countryCode),
    city: hub.city,
    coords: hub.coords,
    ratehawkQuery: hub.ratehawkQuery,
  };
}

export function listAgencyDestinationPlaces() {
  return AGENCY_PLACES.map(asPlace);
}

export function ratehawkQueryForDestination(destination: string, city = "") {
  const country = resolveAgencyCountry(city || destination);
  if (country) return country.ratehawkQuery;
  const place = resolveAgencyDestination(destination, city);
  return place?.ratehawkQuery || (city || destination).trim();
}

type PlaceRate = {
  hotel: {
    city?: string;
    country?: string;
    coords?: { lat: number; lng: number } | null;
  };
};

/**
 * Écarte un hôtel d’un autre pays, trop loin, ou d’une commune voisine hors tolérance.
 * Une autre commune n’entre que si le GPS est connu et à 8 km au plus, hors faux voisins.
 * Sans ville d’hôtel, la fiche reste : on n’invente pas une exclusion.
 */
function cityLooksLike(hotelCity: string, placeCity: string) {
  const left = cityMatchKey(hotelCity) || foldHotelLabel(hotelCity);
  const right = cityMatchKey(placeCity) || foldHotelLabel(placeCity);
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
}

function destinationExclusionKey(placeCity: string) {
  const folded = foldHotelLabel(placeCity);
  const key = cityMatchKey(placeCity) || folded;
  if (key === "paris" || folded === "paris" || folded.startsWith("paris ")) return "paris";
  if (key.includes("courchevel") || folded.includes("courchevel")) return "courchevel";
  return key;
}

function cityNameListed(hotelCity: string, names: readonly string[]) {
  const folded = foldHotelLabel(hotelCity);
  if (!folded) return false;
  return names.some(
    (name) =>
      folded === name ||
      folded.startsWith(`${name} `) ||
      folded.endsWith(` ${name}`) ||
      folded.includes(` ${name} `)
  );
}

/** Voisin connu à écarter pour cette destination. Un hôtel dont la ville est Paris reste. */
function nearbyCityExcluded(hotelCity: string, placeCity: string) {
  if (cityLooksLike(hotelCity, placeCity)) return false;
  const names = EXCLUDED_NEARBY_CITIES[destinationExclusionKey(placeCity)];
  return Boolean(names && cityNameListed(hotelCity, names));
}

export function rateFitsDestination(
  rate: PlaceRate,
  place: Pick<AgencyDestinationPlace, "countryCode" | "coords" | "city"> | null
) {
  if (!place) return true;
  const country = (rate.hotel.country || "").trim().toUpperCase();
  if (place.countryCode && /^[A-Z]{2}$/.test(country) && country !== place.countryCode) return false;
  const coords = rate.hotel.coords;
  const km =
    coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng) ? distanceKm(place.coords, coords) : null;
  if (km != null && km > DESTINATION_KEEP_RADIUS_KM) return false;
  const hotelCity = (rate.hotel.city || "").trim();
  if (hotelCity && place.city && !cityLooksLike(hotelCity, place.city)) {
    if (nearbyCityExcluded(hotelCity, place.city)) return false;
    if (km == null || km > DESTINATION_NEARBY_CITY_KM) return false;
  }
  return true;
}

export function ratesInDestination<T extends PlaceRate>(
  rates: T[],
  destination: string,
  city = "",
  coords?: { lat: number; lng: number } | null,
  countryCode = ""
) {
  const country = (countryCode || resolveAgencyCountry(city || destination)?.countryCode || "").toUpperCase();
  if (/^[A-Z]{2}$/.test(country)) {
    return rates.filter((rate) => {
      const hotelCountry = (rate.hotel.country || "").trim().toUpperCase();
      if (/^[A-Z]{2}$/.test(hotelCountry) && hotelCountry !== country) return false;
      return true;
    });
  }
  const resolved = resolveAgencyDestination(destination, city);
  const place = resolved
    ? { countryCode: resolved.countryCode, coords: coords ?? resolved.coords, city: resolved.city }
    : coords
      ? { countryCode: countryCode || "", coords, city: city || destination }
      : null;
  if (!place) {
    const text = (city || destination).trim();
    return text.length >= 2 ? [] : rates;
  }
  return rates.filter((rate) => rateFitsDestination(rate, place));
}
