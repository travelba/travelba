import { COUNTRIES, countryName } from "@/lib/crm/countries";
import { PHOTOGRAPHED_CITIES } from "@/lib/crm/cover-coords";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { hotelCountryCode } from "./country";
import {
  listAgencyDestinationPlaces,
  resolveAgencyCountry,
  resolveAgencyDestination,
} from "./destination-place";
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

const SUGGEST_CAP = 8;
const HOTEL_CAP = 5;
const CITY_CAP = 4;
const COUNTRY_CAP = 3;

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
        subtitle: "Pays",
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

/** Villes connues, alias FR/EN compris (Londres, Milano, Dubaï). */
export function suggestCities(query: string, extra: DeskCityHit[] = [], limit = CITY_CAP): DeskSuggestion[] {
  const needle = foldHotelLabel(query);
  const key = cityMatchKey(query);
  if (needle.length < 2) return [];
  const scored: { score: number; row: DeskSuggestion }[] = [];
  const seen = new Set<string>();
  for (const hit of [...knownCities(), ...extra]) {
    const label = cityLabel(hit.city);
    const folded = foldHotelLabel(label);
    const match = cityMatchKey(hit.city);
    const score = Math.max(
      folded.startsWith(needle) ? (folded === needle ? 100 : 80) : 0,
      match.startsWith(needle) ? (match === needle ? 100 : 80) : 0,
      key && match === key ? 100 : 0
    );
    if (!score) continue;
    const dedupe = `${match}|${(hit.countryCode || "").toUpperCase()}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const country = countrySubtitle(hit.countryCode);
    const count = hit.hotelCount && hit.hotelCount > 0 ? ` · ${hit.hotelCount} hôtel${hit.hotelCount > 1 ? "s" : ""}` : "";
    scored.push({
      score: score + Math.min(20, hit.hotelCount || 0),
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
  scored.sort((a, b) => b.score - a.score || a.row.label.localeCompare(b.row.label, "fr"));
  return scored.slice(0, limit).map((item) => item.row);
}

function hotelScore(query: string, name: string) {
  const needle = foldHotelLabel(query);
  const hay = foldHotelLabel(name);
  return startsOrIncludes(hay, needle);
}

/** Hôtels déjà lus. Les fiches canoniques passent devant le catalogue RateHawk. */
export function suggestHotels(query: string, hotels: DeskHotelHit[], limit = HOTEL_CAP): DeskSuggestion[] {
  const needle = foldHotelLabel(query);
  if (needle.length < 2) return [];
  const scored: { score: number; row: DeskSuggestion }[] = [];
  const seen = new Set<string>();
  const ordered = hotels.slice().sort((a, b) => Number(Boolean(b.canonical)) - Number(Boolean(a.canonical)));
  for (const hotel of ordered) {
    if (/\b(train|orient[- ]express)\b/i.test(hotel.name)) continue;
    const score = hotelScore(query, hotel.name);
    if (!score) continue;
    const key = `${foldHotelLabel(hotel.name)}|${cityMatchKey(hotel.city)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const country = countrySubtitle(hotel.countryCode);
    const stars = hotel.stars && hotel.stars >= 1 ? ` · ${Math.round(hotel.stars)}★` : "";
    scored.push({
      score: score + (hotel.canonical ? 15 : 0) + (hotel.stars || 0),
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
}): DeskSuggestion[] {
  const out: DeskSuggestion[] = [];
  const seen = new Set<string>();
  for (const row of [...(parts.countries || []), ...(parts.cities || []), ...(parts.hotels || [])]) {
    const key = `${row.kind}|${foldHotelLabel(row.label)}|${foldHotelLabel(row.city || row.countryCode || "")}`;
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
  return mergeDeskSuggestions({
    countries: suggestCountries(query),
    cities: suggestCities(query, input.cities || []),
    hotels: suggestHotels(query, input.hotels || []),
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
  if (query.split(" ").length >= 2) {
    return { kind: "hotel", destination: "", hotel: query, city: "", countryCode: "", query };
  }
  return { kind: "city", destination: query, hotel: "", city: query, countryCode: "", query };
}

export function suggestionQueryValue(row: DeskSuggestion) {
  if (row.kind === "hotel") return row.city ? `${row.label}, ${row.city}` : row.label;
  return row.label;
}
