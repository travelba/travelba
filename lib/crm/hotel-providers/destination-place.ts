import { searchPlace } from "@/lib/crm/expedia/places";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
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

export function ratehawkQueryForDestination(destination: string, city = "") {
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
  coords?: { lat: number; lng: number } | null
) {
  const resolved = resolveAgencyDestination(destination, city);
  const place = resolved
    ? { countryCode: resolved.countryCode, coords: coords ?? resolved.coords }
    : coords
      ? { countryCode: "", coords }
      : null;
  if (!place) return rates;
  return rates.filter((rate) => rateFitsDestination(rate, place));
}
