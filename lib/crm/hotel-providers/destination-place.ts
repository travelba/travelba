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

/** Au-delà, un hôtel RateHawk n’appartient plus à la ville demandée. */
export const DESTINATION_KEEP_RADIUS_KM = 80;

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
  if (!photo.coords) return null;
  return {
    city: photo.city,
    countryCode: "",
    coords: photo.coords,
    ratehawkQuery: photo.city,
  };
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
 * Écarte un hôtel d’un autre pays, ou trop loin du point de la ville.
 * Sans pays ni GPS, la fiche reste : on n’invente pas une exclusion.
 */
export function rateFitsDestination(
  rate: PlaceRate,
  place: Pick<AgencyDestinationPlace, "countryCode" | "coords"> | null
) {
  if (!place) return true;
  const country = (rate.hotel.country || "").trim().toUpperCase();
  if (place.countryCode && /^[A-Z]{2}$/.test(country) && country !== place.countryCode) return false;
  const coords = rate.hotel.coords;
  if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
    const km = distanceKm(place.coords, coords);
    if (km != null && km > DESTINATION_KEEP_RADIUS_KM) return false;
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
    ? { countryCode: resolved.countryCode, coords: coords ?? resolved.coords }
    : coords
      ? { countryCode: "", coords }
      : null;
  if (!place) return rates;
  return rates.filter((rate) => rateFitsDestination(rate, place));
}
