import { COUNTRIES, countryName } from "@/lib/crm/countries";
import { PHOTOGRAPHED_CITIES } from "@/lib/crm/cover-coords";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { hotelCountryCode } from "./country";
import {
  listAgencyDestinationPlaces,
  resolveAgencyCountry,
  resolveAgencyDestination,
} from "./destination-place";
import { deskLodgingAllowed } from "./desk-lodging";
import { distinctiveHotelKey } from "./matching";
import { cityMatchKey } from "./matching";

export type DeskSuggestKind = "hotel" | "city" | "country";

export type DeskSuggestion = {
  kind: DeskSuggestKind;
  label: string;
  subtitle: string;
  query: string;
  stars?: number | null;
  hotelId?: string;
  canonicalId?: string;
  city?: string;
  countryCode?: string;
  hotelCount?: number;
};

export type DeskHotelHit = {
  id: string;
  name: string;
  city: string;
  countryCode?: string | null;
  stars?: number | null;
  canonical?: boolean;
  kind?: string | null;
};

export type DeskCityHit = {
  city: string;
  countryCode?: string | null;
  hotelCount?: number;
};

export type DeskQueryIntent = {
  kind: DeskSuggestKind;
  destination: string;
  hotel: string;
  city: string;
  countryCode: string;
  query: string;
};

const SUGGEST_CAP = 12;
const HOTEL_CAP = 6;
const CITY_CAP = 4;
const COUNTRY_CAP = 3;

const MAJOR_CITIES = new Set([
  "paris",
  "london",
  "londres",
  "dubai",
  "new york",
  "milan",
  "milano",
  "rome",
  "roma",
  "tel aviv",
  "madrid",
  "barcelona",
  "barcelone",
  "lisbon",
  "lisbonne",
]);

function englishCountryName(iso2: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(iso2) || iso2;
  } catch {
    return iso2;
  }
}

function startsOrIncludes(hay: string, needle: string) {
  if (!hay || !needle) return 0;
  if (hay === needle) return 100;
  if (hay.startsWith(needle)) return 80;
  if (hay.includes(needle)) return 50;
  const words = hay.split(" ");
  if (words.some((word) => word.startsWith(needle))) return 70;
  return 0;
}

const QUERY_STOP = /^(hotel|hotels|the|and|le|la|les)$/i;

/** Mots de la saisie. Un jeton d’une lettre (`v`) reste dès qu’il y a un autre mot. */
export function deskQueryTokens(query: string) {
  const tokens = foldHotelLabel(query)
    .split(" ")
    .map((token) => token.trim())
    .filter((token) => token && !QUERY_STOP.test(token));
  if (tokens.length >= 2) return tokens.filter((token) => token.length >= 1);
  return tokens.filter((token) => token.length >= 2);
}

function hotelNameKey(name: string) {
  return foldHotelLabel(name)
    .replace(/\b(hotel|hotels|the|resort)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hayWords(hay: string) {
  return hay.split(" ").filter(Boolean);
}

function hasExactPhrase(hay: string, phrase: string) {
  if (!hay || !phrase) return false;
  return hay === phrase || ` ${hay} `.includes(` ${phrase} `);
}

function wordHit(word: string, token: string) {
  if (word === token) return 2;
  if (token.length >= 2 && word.startsWith(token)) return 1;
  return 0;
}

function tokensMatch(hay: string, tokens: string[]) {
  if (!tokens.length) return 0;
  const words = hayWords(hay);
  const hits = tokens.map((token) => Math.max(0, ...words.map((word) => wordHit(word, token))));
  if (!hits.every((hit) => hit > 0)) return 0;
  const phrase = tokens.join(" ");
  if (hasExactPhrase(hay, phrase)) return 160;
  if (hits.every((hit) => hit === 2)) return 130;
  return 88;
}

function cityLabel(city: string) {
  const folded = foldHotelLabel(city);
  if (folded === "london") return "Londres";
  if (folded === "dubai") return "Dubaï";
  if (folded === "milan" || folded === "milano") return "Milan";
  return city;
}

function countrySubtitle(countryCode?: string | null) {
  return countryCode ? countryName(countryCode) : "";
}

/** Pays dont le nom FR, EN ou ISO commence par la saisie. */
export function suggestCountries(query: string, limit = COUNTRY_CAP): DeskSuggestion[] {
  const needle = foldHotelLabel(query);
  if (needle.length < 2) return [];
  const scored: { score: number; row: DeskSuggestion }[] = [];
  for (const country of COUNTRIES) {
    const french = foldHotelLabel(country.name);
    const english = foldHotelLabel(englishCountryName(country.iso2));
    const iso = country.iso2.toLowerCase();
    const score = Math.max(startsOrIncludes(french, needle), startsOrIncludes(english, needle), needle === iso ? 100 : 0);
    if (!score) continue;
    scored.push({
      score,
      row: {
        kind: "country",
        label: country.name,
        subtitle: country.iso2,
        query: country.name,
        countryCode: country.iso2,
      },
    });
  }
  scored.sort((a, b) => b.score - a.score || a.row.label.localeCompare(b.row.label, "fr"));
  return scored.slice(0, limit).map((item) => item.row);
}

function knownCities(): DeskCityHit[] {
  const rows: DeskCityHit[] = [];
  const seen = new Set<string>();
  function push(city: string, countryCode?: string | null) {
    const key = `${cityMatchKey(city)}|${(countryCode || "").toUpperCase()}`;
    if (!city.trim() || seen.has(key)) return;
    seen.add(key);
    rows.push({ city: cityLabel(city), countryCode: countryCode || null });
  }
  for (const place of listAgencyDestinationPlaces()) push(place.city, place.countryCode);
  for (const place of PHOTOGRAPHED_CITIES) push(place.key, place.country.toUpperCase());
  return rows;
}

function cityHitKey(hit: DeskCityHit) {
  return `${cityMatchKey(hit.city)}|${(hit.countryCode || "").toUpperCase()}`;
}

/** Fusionne les villes connues et le catalogue : le volume d’hôtels reste, même si la ville est déjà connue. */
function mergedCityHits(extra: DeskCityHit[]): DeskCityHit[] {
  const merged = new Map<string, DeskCityHit>();
  for (const hit of [...knownCities(), ...extra]) {
    if (!hit.city.trim()) continue;
    const key = cityHitKey(hit);
    const current = merged.get(key);
    if (!current) {
      merged.set(key, { city: hit.city, countryCode: hit.countryCode || null, hotelCount: hit.hotelCount });
      continue;
    }
    merged.set(key, {
      city: current.city || hit.city,
      countryCode: current.countryCode || hit.countryCode || null,
      hotelCount: Math.max(current.hotelCount || 0, hit.hotelCount || 0) || current.hotelCount || hit.hotelCount,
    });
  }
  return [...merged.values()];
}

function cityVolumeScore(hotelCount?: number) {
  if (!hotelCount || hotelCount < 1) return 0;
  return Math.min(40, Math.round(Math.log10(hotelCount + 1) * 16));
}

function agencyCityBoost(query: string, hit: DeskCityHit) {
  const place = resolveAgencyDestination(query);
  if (!place) return 0;
  if (cityMatchKey(hit.city) !== cityMatchKey(place.city) && foldHotelLabel(hit.city) !== foldHotelLabel(place.city)) {
    return 0;
  }
  const country = (hit.countryCode || "").toUpperCase();
  if (place.countryCode && country && country !== place.countryCode) return 0;
  return 50;
}

/** Villes connues, alias FR/EN compris (Londres, Milano, Dubaï). */
export function suggestCities(query: string, extra: DeskCityHit[] = [], limit = CITY_CAP): DeskSuggestion[] {
  const needle = foldHotelLabel(query);
  const key = cityMatchKey(query);
  if (needle.length < 2) return [];
  const scored: { score: number; row: DeskSuggestion }[] = [];
  for (const hit of mergedCityHits(extra)) {
    const label = cityLabel(hit.city);
    const folded = foldHotelLabel(label);
    const match = cityMatchKey(hit.city);
    const score = Math.max(
      folded.startsWith(needle) ? (folded === needle ? 100 : 80) : 0,
      match.startsWith(needle) ? (match === needle ? 100 : 80) : 0,
      key && match === key ? 100 : 0
    );
    if (!score) continue;
    const country = countrySubtitle(hit.countryCode);
    const count = hit.hotelCount && hit.hotelCount > 0 ? ` · ${hit.hotelCount} hôtel${hit.hotelCount > 1 ? "s" : ""}` : "";
    scored.push({
      score: score + cityVolumeScore(hit.hotelCount) + agencyCityBoost(query, hit),
      row: {
        kind: "city",
        label,
        subtitle: `${country || "Ville"}${count}`,
        query: label,
        city: label,
        countryCode: hit.countryCode || undefined,
        hotelCount: hit.hotelCount,
      },
    });
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      (b.row.hotelCount || 0) - (a.row.hotelCount || 0) ||
      a.row.label.localeCompare(b.row.label, "fr")
  );
  return scored.slice(0, limit).map((item) => item.row);
}

/**
 * Hébergements hors positionnement agence 4–5★.
 * Un camping noté 5★ chez RateHawk reste un camping.
 */
export function deskSuggestHotelAllowed(hotel: { name: string; stars?: number | null; kind?: string | null }) {
  return deskLodgingAllowed(hotel);
}

function hotelInCity(hotelCity: string, city: string) {
  const left = cityMatchKey(hotelCity) || foldHotelLabel(hotelCity);
  const right = cityMatchKey(city) || foldHotelLabel(city);
  return Boolean(left && right && left === right);
}

function cityMatchesQuery(city: DeskSuggestion, query: string) {
  const needle = foldHotelLabel(query);
  const key = cityMatchKey(query);
  const label = foldHotelLabel(city.label);
  const cityKey = cityMatchKey(city.city || city.label);
  if (!needle) return false;
  if (label === needle || cityKey === key) return true;
  if (needle.length >= 4 && (label.startsWith(needle) || cityKey.startsWith(needle))) return true;
  return false;
}

function hotelScore(query: string, name: string, city: string) {
  const tokens = deskQueryTokens(query);
  const hay = foldHotelLabel(`${name} ${city}`);
  const nameHay = foldHotelLabel(name);
  const phrase = foldHotelLabel(query);
  const multi = tokensMatch(hay, tokens);
  const named = tokensMatch(nameHay, tokens);
  let score = Math.max(multi, named);
  if (hasExactPhrase(nameHay, phrase) || hasExactPhrase(hay, phrase)) score = Math.max(score, 180);
  if (score) return score;
  return Math.max(startsOrIncludes(nameHay, phrase), startsOrIncludes(hay, phrase));
}

/** Hôtels déjà lus. Les fiches canoniques passent devant le catalogue RateHawk. */
export function suggestHotels(query: string, hotels: DeskHotelHit[], limit = HOTEL_CAP): DeskSuggestion[] {
  const needle = foldHotelLabel(query);
  if (needle.length < 2) return [];
  const scored: { score: number; row: DeskSuggestion }[] = [];
  const seen = new Set<string>();
  const starsByKey = new Map<string, number>();
  for (const hotel of hotels) {
    if (hotel.stars == null || hotel.stars < 1) continue;
    const key = `${distinctiveHotelKey(hotel.name, hotel.city) || hotelNameKey(hotel.name)}|${cityMatchKey(hotel.city)}`;
    const prev = starsByKey.get(key);
    if (prev == null || hotel.stars > prev) starsByKey.set(key, hotel.stars);
  }
  const enriched = hotels.map((hotel) => {
    if (hotel.stars != null && hotel.stars >= 1) return hotel;
    const key = `${distinctiveHotelKey(hotel.name, hotel.city) || hotelNameKey(hotel.name)}|${cityMatchKey(hotel.city)}`;
    const stars = starsByKey.get(key);
    return stars != null ? { ...hotel, stars } : hotel;
  });
  const ordered = enriched.slice().sort((a, b) => Number(Boolean(b.canonical)) - Number(Boolean(a.canonical)));
  for (const hotel of ordered) {
    if (/\b(train|orient[- ]express)\b/i.test(hotel.name)) continue;
    if (!deskSuggestHotelAllowed(hotel)) continue;
    const score = hotelScore(query, hotel.name, hotel.city);
    if (!score) continue;
    const key = `${distinctiveHotelKey(hotel.name, hotel.city) || hotelNameKey(hotel.name)}|${cityMatchKey(hotel.city)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const country = countrySubtitle(hotel.countryCode);
    const stars = hotel.stars && hotel.stars >= 1 ? ` · ${Math.round(hotel.stars)}★` : "";
    const cityKey = cityMatchKey(hotel.city) || foldHotelLabel(hotel.city);
    const queryCity = foldHotelLabel(query);
    const located =
      cityMatchKey(hotel.city) === cityMatchKey(query) || foldHotelLabel(hotel.city) === queryCity ? 70 : 0;
    const hotelQuery = deskQueryTokens(query).length >= 2 || /^(hotel|the)\b/i.test(query.trim());
    const namedElsewhere =
      !hotelQuery && located === 0 && hasExactPhrase(foldHotelLabel(hotel.name), queryCity) && queryCity.length >= 4
        ? -50
        : 0;
    const exactName = hasExactPhrase(foldHotelLabel(hotel.name), foldHotelLabel(query)) ? 40 : 0;
    scored.push({
      score:
        score +
        located +
        namedElsewhere +
        exactName +

        (hotel.canonical ? 15 : 0) +
        (hotel.stars || 0) * 3 +
        (hotel.stars != null && hotel.stars >= 5 ? 24 : 0) +
        (MAJOR_CITIES.has(cityKey) || MAJOR_CITIES.has(foldHotelLabel(hotel.city)) ? 18 : 0),
      row: {
        kind: "hotel",
        label: hotel.name,
        subtitle: [hotel.city, country].filter(Boolean).join(", ") + stars,
        query: hotel.name,
        stars: hotel.stars ?? null,
        hotelId: hotel.canonical ? undefined : hotel.id,
        canonicalId: hotel.canonical ? hotel.id : undefined,
        city: hotel.city,
        countryCode: hotel.countryCode || undefined,
      },
    });
  }
  scored.sort((a, b) => b.score - a.score || a.row.label.localeCompare(b.row.label, "fr"));
  return scored.slice(0, limit).map((item) => item.row);
}

export function mergeDeskSuggestions(parts: {
  hotels?: DeskSuggestion[];
  cities?: DeskSuggestion[];
  countries?: DeskSuggestion[];
  hotelFirst?: boolean;
}): DeskSuggestion[] {
  const out: DeskSuggestion[] = [];
  const seen = new Set<string>();
  const ordered = parts.hotelFirst
    ? [...(parts.hotels || []), ...(parts.cities || []), ...(parts.countries || [])]
    : [...(parts.cities || []), ...(parts.countries || []), ...(parts.hotels || [])];
  for (const row of ordered) {
    const key =
      row.kind === "city"
        ? `city|${foldHotelLabel(row.label)}|${(row.countryCode || "").toUpperCase()}`
        : `${row.kind}|${foldHotelLabel(row.label)}|${foldHotelLabel(row.city || row.countryCode || "")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
    if (out.length >= SUGGEST_CAP) break;
  }
  return out;
}

export function buildDeskSuggestions(input: {
  query: string;
  hotels?: DeskHotelHit[];
  cities?: DeskCityHit[];
}): DeskSuggestion[] {
  const query = input.query.replace(/\s+/g, " ").trim();
  if (query.length < 2) return [];
  const cities = suggestCities(query, input.cities || []);
  const hotels = suggestHotels(query, input.hotels || []);
  const cityHit = cities.find((row) => cityMatchesQuery(row, query));
  const located = cityHit
    ? hotels.filter((row) => hotelInCity(row.city || "", cityHit.city || cityHit.label))
    : hotels;
  const tokens = deskQueryTokens(query);
  const hotelFirst = tokens.length >= 2 || /^(hotel|the)\b/i.test(query.trim());
  return mergeDeskSuggestions({
    countries: suggestCountries(query),
    cities,
    hotels: located,
    hotelFirst,
  });
}

function intentFromSuggestion(row: DeskSuggestion, typed: string): DeskQueryIntent {
  if (row.kind === "hotel") {
    return {
      kind: "hotel",
      destination: row.city || "",
      hotel: row.label,
      city: row.city || "",
      countryCode: row.countryCode || "",
      query: typed,
    };
  }
  if (row.kind === "country") {
    return {
      kind: "country",
      destination: row.label,
      hotel: "",
      city: "",
      countryCode: row.countryCode || hotelCountryCode(row.label) || "",
      query: typed,
    };
  }
  return {
    kind: "city",
    destination: row.label,
    hotel: "",
    city: row.city || row.label,
    countryCode: row.countryCode || "",
    query: typed,
  };
}

/**
 * Saisie libre : pays exact, puis ville connue, puis nom d’hôtel.
 * Une suggestion déjà choisie l’emporte.
 */
export function detectDeskQuery(
  typed: string,
  picked?: DeskSuggestion | null,
  suggestions: DeskSuggestion[] = []
): DeskQueryIntent {
  const query = typed.replace(/\s+/g, " ").trim();
  if (picked) return intentFromSuggestion(picked, query || picked.query);
  const country = resolveAgencyCountry(query);
  if (country) {
    return {
      kind: "country",
      destination: country.name,
      hotel: "",
      city: "",
      countryCode: country.countryCode,
      query,
    };
  }
  const city = resolveAgencyDestination(query);
  if (city) {
    return {
      kind: "city",
      destination: city.city,
      hotel: "",
      city: city.city,
      countryCode: city.countryCode,
      query,
    };
  }
  const exactCity = suggestions.find((row) => row.kind === "city" && foldHotelLabel(row.label) === foldHotelLabel(query));
  if (exactCity) return intentFromSuggestion(exactCity, query);
  const cityAlias = suggestions.find(
    (row) => row.kind === "city" && foldHotelLabel(row.city || row.label) === foldHotelLabel(query)
  );
  if (cityAlias) return intentFromSuggestion(cityAlias, query);
  const hotel = suggestions.find((row) => row.kind === "hotel");
  if (hotel && foldHotelLabel(hotel.label).includes(foldHotelLabel(query))) {
    return intentFromSuggestion(hotel, query);
  }
  const cityHit = suggestions.find((row) => row.kind === "city");
  if (cityHit) return intentFromSuggestion(cityHit, query);
  const countryHit = suggestions.find((row) => row.kind === "country");
  if (countryHit && foldHotelLabel(countryHit.label).startsWith(foldHotelLabel(query))) {
    return intentFromSuggestion(countryHit, query);
  }
  const fuzzy = resolveAgencyDestination(query);
  if (fuzzy) {
    return {
      kind: "city",
      destination: fuzzy.city,
      hotel: "",
      city: fuzzy.city,
      countryCode: fuzzy.countryCode,
      query,
    };
  }
  if (query.split(" ").length >= 2) {
    return { kind: "hotel", destination: "", hotel: query, city: "", countryCode: "", query };
  }
  return { kind: "city", destination: query, hotel: "", city: query, countryCode: "", query };
}

export function suggestionQueryValue(row: DeskSuggestion) {
  if (row.kind === "hotel") return row.city ? `${row.label}, ${row.city}` : row.label;
  return row.label;
}

/** Texte libre sans ville, pays ni hôtel reconnu. */
export function deskQueryUnresolved(typed: string, suggestions: DeskSuggestion[] = []) {
  const query = typed.replace(/\s+/g, " ").trim();
  if (query.length < 2) return true;
  if (resolveAgencyCountry(query) || resolveAgencyDestination(query)) return false;
  if (suggestions.some((row) => row.kind === "city" || row.kind === "country")) return false;
  if (suggestions.some((row) => row.kind === "hotel" && foldHotelLabel(row.label).includes(foldHotelLabel(query)))) return false;
  const intent = detectDeskQuery(query, null, suggestions);
  if (intent.kind === "hotel" && intent.hotel) return false;
  return intent.kind === "city" && !resolveAgencyDestination(intent.city || intent.destination);
}
