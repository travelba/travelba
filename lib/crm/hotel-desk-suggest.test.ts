import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { classifyAgencyRoute } from "./agency-routes";
import {
  buildDeskSuggestions,
  deskSuggestHotelAllowed,
  detectDeskQuery,
  suggestCities,
  suggestCountries,
  suggestHotels,
} from "./hotel-providers/desk-suggest";
import { parseUnifiedHotelSearch } from "./hotel-providers/unified-search";

const root = process.cwd();

test("l’autocomplétion distingue hôtel, ville et pays, accents et alias compris", () => {
  const countries = suggestCountries("ita");
  assert.equal(countries[0]?.kind, "country");
  assert.equal(countries[0]?.label, "Italie");
  assert.ok(suggestCountries("united").some((row) => row.countryCode === "US"));
  assert.ok(suggestCountries("etats").some((row) => row.countryCode === "US"));

  const cities = suggestCities("lond");
  assert.ok(cities.some((row) => row.label === "Londres" || row.city === "Londres"));
  assert.ok(suggestCities("milano").some((row) => row.kind === "city"));
  assert.ok(suggestCities("dubai").some((row) => /duba/i.test(row.label)));

  const hotels = suggestHotels("ritz", [
    { id: "c1", name: "Ritz Paris", city: "Paris", countryCode: "FR", stars: 5, canonical: true },
    { id: "c2", name: "Ritz Paris Hotel", city: "Paris", countryCode: "FR", stars: 5, canonical: true },
    { id: "99", name: "Hotel Ritz Madrid", city: "Madrid", countryCode: "ES", stars: 5, canonical: false },
    { id: "88", name: "Ritz Sofia", city: "Sofia", countryCode: "BG", stars: 4, canonical: false },
  ]);
  assert.equal(hotels[0]?.kind, "hotel");
  assert.equal(hotels[0]?.canonicalId, "c1");
  assert.match(hotels[0]?.subtitle || "", /Paris/);
  assert.equal(hotels.filter((row) => /ritz paris/i.test(row.label)).length, 1);
  assert.ok(hotels.findIndex((row) => /sofia/i.test(row.label)) > 0);

  const soho = suggestHotels("Soho House", [
    { id: "le1", name: "Soho House Tel Aviv", city: "Tel Aviv", countryCode: "IL", stars: null, canonical: false },
  ]);
  assert.equal(soho[0]?.label, "Soho House Tel Aviv");
  assert.match(soho[0]?.subtitle || "", /Tel Aviv/);

  const george = suggestHotels("george v", [
    { id: "c1", name: "Georges Blanc Parc & Spa", city: "Vonnas", countryCode: "FR", stars: 5, canonical: true },
    { id: "rh1", name: "Georgette Hotel", city: "Paris", countryCode: "FR", stars: 4, canonical: false },
    { id: "c2", name: "Four Seasons Hotel George V, Paris", city: "Paris", countryCode: "FR", stars: 5, canonical: true },
    { id: "rh2", name: "Four Seasons George V Hotel", city: "Paris", countryCode: "FR", stars: 5, canonical: false },
  ]);
  assert.equal(george[0]?.label, "Four Seasons Hotel George V, Paris");
  assert.equal(george.some((row) => /blanc|georgette/i.test(row.label)), false);

  const israel = suggestCountries("Israel");
  assert.equal(israel[0]?.label, "Israël");
  assert.equal(israel[0]?.subtitle, "IL");
  assert.ok(suggestCountries("Israël").some((row) => row.countryCode === "IL"));

  const mixed = buildDeskSuggestions({
    query: "paris",
    hotels: [{ id: "c1", name: "Ritz Paris", city: "Paris", countryCode: "FR", stars: 5, canonical: true }],
  });
  assert.ok(mixed.some((row) => row.kind === "city" && /paris/i.test(row.label)));
  assert.ok(mixed.some((row) => row.kind === "hotel"));
});

test("Paris place la grande destination avant les homonymes", () => {
  const homonyms = [
    { city: "Paris", countryCode: "CA", hotelCount: 1 },
    { city: "Paris", countryCode: "US", hotelCount: 1 },
    { city: "Paris", countryCode: "FR", hotelCount: 367 },
  ];
  const cities = suggestCities("Paris", homonyms);
  assert.equal(cities[0]?.countryCode, "FR");
  assert.match(cities[0]?.subtitle || "", /France/);
  assert.match(cities[0]?.subtitle || "", /367/);
  assert.ok(cities.some((row) => row.countryCode === "CA"));
  assert.ok(cities.some((row) => row.countryCode === "US"));

  const mixed = buildDeskSuggestions({ query: "Paris", cities: homonyms });
  const cityRows = mixed.filter((row) => row.kind === "city");
  assert.equal(cityRows[0]?.countryCode, "FR");
  assert.ok(cityRows.some((row) => row.countryCode === "CA"));

  const majors: { query: string; country: string; label: string }[] = [
    { query: "Nice", country: "FR", label: "Nice" },
    { query: "Rome", country: "IT", label: "Rome" },
    { query: "London", country: "GB", label: "Londres" },
    { query: "Milan", country: "IT", label: "Milan" },
  ];
  for (const row of majors) {
    const rows = suggestCities(row.query, [
      { city: row.label, countryCode: row.country, hotelCount: 80 },
      { city: row.label, countryCode: "US", hotelCount: 1 },
    ]);
    assert.equal(rows[0]?.countryCode, row.country, row.query);
  }
});

test("Entrée sans clic détecte un pays, une ville ou un hôtel", () => {
  const italy = detectDeskQuery("Italie");
  assert.equal(italy.kind, "country");
  assert.equal(italy.countryCode, "IT");
  assert.equal(italy.hotel, "");
  const paris = detectDeskQuery("Paris");
  assert.equal(paris.kind, "city");
  assert.equal(paris.destination, "Paris");
  const typo = detectDeskQuery("Tel Avivv");
  assert.equal(typo.kind, "city");
  assert.equal(typo.destination, "Tel Aviv");
  const hotel = detectDeskQuery("Ritz Paris", null, [
    {
      kind: "hotel",
      label: "Ritz Paris",
      subtitle: "Paris, France · 5★",
      query: "Ritz Paris",
      city: "Paris",
      countryCode: "FR",
      canonicalId: "c1",
    },
  ]);
  assert.equal(hotel.kind, "hotel");
  assert.equal(hotel.hotel, "Ritz Paris");
  assert.equal(hotel.destination, "Paris");
});

test("la recherche par pays est acceptée et le parcours client ne lit pas les suggestions", () => {
  const parsed = parseUnifiedHotelSearch({
    destination: "Italie",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, children: [] }],
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.query.countryCode, "IT");

  const route = readFileSync(join(root, "app/api/admin/hotels/recherche/suggest/route.ts"), "utf8");
  assert.match(route, /requireStaff/);
  assert.match(route, /unifiedHotelSearchEnabled/);
  assert.match(route, /loadDeskSuggestions/);
  const classified = classifyAgencyRoute("GET", "/api/admin/hotels/recherche/suggest");
  assert.equal(classified?.permission, "edit_dossiers");
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  assert.match(search, /UnifiedHotelOmnibox/);
  assert.match(search, /\/api\/admin\/hotels\/recherche\/suggest|detectDeskQuery/);
  assert.match(search, /setDatesOpen\(false\)/);
  assert.equal(search.includes("onPicked={() => {\n              setDateNote(\"\");\n              setDatesOpen(true);"), false);
  const omnibox = readFileSync(join(root, "components/admin/UnifiedHotelOmnibox.tsx"), "utf8");
  assert.match(omnibox, /onMouseDown=\{\(event\) => event.preventDefault\(\)\}/);
  assert.equal(search.toLowerCase().includes("marge"), false);
  for (const file of [
    "app/api/client/hotels/search/route.ts",
    "app/mon-compte/hotels/page.tsx",
    "lib/crm/hotel-search.ts",
    "components/account/HotelSearch.tsx",
    "lib/crm/city-names.ts",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("desk-suggest"), false, file);
    assert.equal(src.includes("recherche/suggest"), false, file);
  }
});

test("Acapulco privilégie la ville et écarte campings, appartements et homonymes hors ville", () => {
  assert.equal(deskSuggestHotelAllowed({ name: "Camping Acapulco", stars: 5 }), false);
  assert.equal(deskSuggestHotelAllowed({ name: "Auberge de jeunesse Acapulco", stars: 2 }), false);
  assert.equal(deskSuggestHotelAllowed({ name: "Residence Acapulco", stars: 3 }), false);
  assert.equal(deskSuggestHotelAllowed({ name: "Las Brisas Acapulco", stars: 5 }), true);
  assert.equal(deskSuggestHotelAllowed({ name: "Auberge du Soleil", stars: 5 }), true);

  const hotels = suggestHotels("Acapulco", [
    { id: "camp", name: "Camping Acapulco", city: "Saint-Jean-de-Monts", countryCode: "FR", stars: 5, canonical: false },
    { id: "girne", name: "Acapulco Resort Convention SPA Hotel", city: "Girne", countryCode: "CY", stars: 5, canonical: false },
    { id: "apt", name: "Acapulco Apartment", city: "Fuengirola", countryCode: "ES", stars: 4, canonical: false },
    { id: "brisas", name: "Las Brisas Acapulco", city: "Acapulco", countryCode: "MX", stars: 5, canonical: false },
    { id: "banyan", name: "Banyan Tree Cabo Marqués", city: "Acapulco", countryCode: "MX", stars: 5, canonical: true },
  ]);
  assert.equal(hotels.some((row) => /camping|apartment/i.test(row.label)), false);
  assert.equal(hotels[0]?.city, "Acapulco");

  const mixed = buildDeskSuggestions({
    query: "Acapulco",
    cities: [{ city: "Acapulco", countryCode: "MX", hotelCount: 54 }],
    hotels: [
      { id: "camp", name: "Camping Acapulco", city: "Saint-Jean-de-Monts", countryCode: "FR", stars: 5 },
      { id: "girne", name: "Acapulco Resort Convention SPA Hotel", city: "Girne", countryCode: "CY", stars: 5 },
      { id: "brisas", name: "Las Brisas Acapulco", city: "Acapulco", countryCode: "MX", stars: 5 },
      { id: "banyan", name: "Banyan Tree Cabo Marqués", city: "Acapulco", countryCode: "MX", stars: 5, canonical: true },
    ],
  });
  assert.equal(mixed[0]?.kind, "city");
  assert.equal(mixed[0]?.label, "Acapulco");
  assert.match(mixed[0]?.subtitle || "", /Mexique/);
  assert.equal(mixed.some((row) => /camping/i.test(row.label)), false);
  assert.equal(mixed.some((row) => /convention spa|girne/i.test(`${row.label} ${row.subtitle}`)), false);
  assert.ok(mixed.some((row) => row.kind === "hotel" && /brisas|banyan/i.test(row.label)));
});
