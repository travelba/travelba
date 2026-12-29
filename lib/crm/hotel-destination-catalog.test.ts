import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  accentLooseLike,
  destinationCenter,
  groupRatehawkRegionCities,
  mergeCatalogDestinations,
  mergeDeskCityHits,
  pickCanonicalDestination,
  pickRatehawkDestination,
} from "./hotel-providers/destination-catalog";
import { ratesInDestination, resolveAgencyDestination } from "./hotel-providers/destination-place";
import { scopeCanonicalMemory } from "./hotel-providers/destination-scope";
import { detectDeskQuery } from "./hotel-providers/desk-suggest";
import { fillSearchCoords } from "./hotel-providers/unified-search";

const stay = {
  checkIn: "2027-03-10",
  checkOut: "2027-03-12",
  rooms: [{ adults: 2, children: [] }],
};

const acapulcoCanonical = [
  {
    city: "Acapulco",
    cityKey: "acapulco",
    countryCode: "MX",
    latitude: 16.7945632,
    longitude: -99.8558365,
  },
];

const acapulcoRatehawk = Array.from({ length: 6 }, (_, index) => ({
  regionId: 279,
  regionName: "Acapulco",
  countryCode: "MX",
  latitude: 16.80 + index * 0.002,
  longitude: -99.83 - index * 0.002,
  stars: index < 2 ? 5 : 4,
}));

test("Acapulco, hors liste figée, se résout par le catalogue et la région RateHawk 279", () => {
  assert.equal(resolveAgencyDestination("Acapulco"), null);
  const canonical = pickCanonicalDestination("Acapulco", "", acapulcoCanonical);
  const ratehawk = pickRatehawkDestination("Acapulco", "", acapulcoRatehawk);
  const merged = mergeCatalogDestinations("Acapulco", canonical, ratehawk);
  assert.equal(merged?.city, "Acapulco");
  assert.equal(merged?.countryCode, "MX");
  assert.equal(merged?.regionId, 279);
  assert.ok(merged && merged.coords.lat > 16.7 && merged.coords.lat < 16.9);
  assert.ok(merged && merged.coords.lng < -99.7 && merged.coords.lng > -100);
  const filled = fillSearchCoords({ destination: "Acapulco", ...stay, coords: merged!.coords, city: "Acapulco", countryCode: "MX" });
  assert.equal(filled.source, "saisies");
  assert.equal(filled.query.coords?.lat, merged?.coords.lat);
  const kept = ratesInDestination(
    [
      { hotel: { city: "Acapulco", country: "MX", coords: { lat: 16.79, lng: -99.86 } }, providerHotelId: "banyan" },
      { hotel: { city: "Cancun", country: "MX", coords: { lat: 21.12, lng: -86.79 } }, providerHotelId: "cancun" },
    ],
    "Acapulco",
    "Acapulco",
    merged!.coords
  );
  assert.deepEqual(
    kept.map((row) => row.providerHotelId),
    ["banyan"]
  );
});

test("Cancún, Tulum et Zihuatanejo se résolvent malgré l’accent et hors liste figée", () => {
  assert.equal(resolveAgencyDestination("Cancún"), null);
  assert.equal(resolveAgencyDestination("Tulum"), null);
  assert.equal(resolveAgencyDestination("Zihuatanejo"), null);
  assert.equal(accentLooseLike("Cancun"), "c_nc_n");

  const cancun = mergeCatalogDestinations(
    "Cancun",
    pickCanonicalDestination("Cancun", "MX", [
      { city: "Cancun", cityKey: "cancun", countryCode: "MX", latitude: 21.1047, longitude: -86.7894 },
    ]),
    pickRatehawkDestination("Cancun", "MX", [
      { regionId: 935, regionName: "Cancún", countryCode: "MX", latitude: 21.12, longitude: -86.8, stars: 5 },
    ])
  );
  assert.equal(cancun?.countryCode, "MX");
  assert.equal(cancun?.regionId, 935);
  assert.ok(cancun && cancun.coords.lat > 21 && cancun.coords.lat < 21.3);

  const tulum = pickRatehawkDestination("Tulum", "", [
    { regionId: 182189, regionName: "Tulum", countryCode: "MX", latitude: 20.22, longitude: -87.44, stars: 4 },
  ]);
  assert.equal(tulum?.regionId, 182189);
  assert.equal(tulum?.countryCode, "MX");

  const zihua = pickCanonicalDestination("Zihuatanejo", "", [
    { city: "Zihuatanejo", cityKey: "zihuatanejo", countryCode: "MX", latitude: 17.633, longitude: -101.548 },
  ]);
  assert.equal(zihua?.city, "Zihuatanejo");
  assert.ok(zihua && zihua.coords.lng < -101);
});

test("Mexico City n’est plus un nom d’hôtel dès que la ville est au catalogue", () => {
  assert.equal(resolveAgencyDestination("Mexico City"), null);
  const asHotel = detectDeskQuery("Mexico City");
  assert.equal(asHotel.kind, "hotel");
  const asCity = detectDeskQuery("Mexico City", null, [
    {
      kind: "city",
      label: "Mexico City",
      subtitle: "Mexique",
      query: "Mexico City",
      city: "Mexico City",
      countryCode: "MX",
    },
  ]);
  assert.equal(asCity.kind, "city");
  assert.equal(asCity.destination, "Mexico City");
  assert.equal(asCity.hotel, "");

  const canonical = pickCanonicalDestination("Mexico City", "", [
    { city: "Mexico City", cityKey: "mexico city", countryCode: "MX", latitude: 19.414, longitude: -99.18 },
    { city: "Ciudad de Mexico", cityKey: "ciudad de mexico", countryCode: "MX", latitude: 19.419, longitude: -99.195 },
  ]);
  const ratehawk = pickRatehawkDestination("Mexico City", "", [
    { regionId: 2265, regionName: "Mexico", countryCode: "MX", latitude: 19.42, longitude: -99.17, stars: 5 },
    { regionId: 6276020, regionName: "Mexico", countryCode: "PH", latitude: 15.1, longitude: 120.6, stars: 4 },
  ]);
  const merged = mergeCatalogDestinations("Mexico City", canonical, ratehawk);
  assert.equal(merged?.countryCode, "MX");
  assert.equal(merged?.regionId, 2265);
  assert.ok(merged && merged.coords.lat > 19.3 && merged.coords.lat < 19.5);
});

test("une ville uniquement RateHawk, Kuta, entre dans les suggestions et la résolution", () => {
  assert.equal(resolveAgencyDestination("Kuta"), null);
  const ratehawk = pickRatehawkDestination("Kuta", "", [
    { regionId: 8956, regionName: "Kuta", countryCode: "ID", latitude: -8.72, longitude: 115.17, stars: 4 },
    { regionId: 8956, regionName: "Kuta", countryCode: "ID", latitude: -8.73, longitude: 115.18, stars: 5 },
    { regionId: 1, regionName: "Kuta", countryCode: "ID", latitude: -8.7, longitude: 115.16, stars: 3 },
  ]);
  assert.equal(ratehawk?.regionId, 8956);
  assert.equal(ratehawk?.countryCode, "ID");
  assert.equal(ratehawk?.hotelCount, 2);
  const suggested = groupRatehawkRegionCities(
    [
      { regionId: 8956, regionName: "Kuta", countryCode: "ID", stars: 5 },
      { regionId: 8956, regionName: "Kuta", countryCode: "ID", stars: 4 },
    ],
    "kut"
  );
  assert.equal(suggested[0]?.city, "Kuta");
  assert.equal(suggested[0]?.hotelCount, 2);
  const merged = mergeDeskCityHits(
    [{ city: "Cancun", countryCode: "MX", hotelCount: 14 }],
    [{ city: "Cancún", countryCode: "MX", hotelCount: 260 }]
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.hotelCount, 260);
});

test("le centre GPS est la médiane, et le périmètre garde Acapulco sans élargir au pays entier", () => {
  const center = destinationCenter([
    { latitude: 16.79, longitude: -99.85 },
    { latitude: 16.81, longitude: -99.83 },
    { latitude: 16.8, longitude: -99.84 },
    { latitude: null, longitude: null },
  ]);
  assert.equal(center?.lat, 16.8);
  assert.equal(center?.lng, -99.84);
  const scoped = scopeCanonicalMemory(
    {
      canonicals: [
        {
          id: "a",
          name: "Banyan Tree Cabo Marques",
          nameKey: "banyan tree cabo marques",
          city: "Acapulco",
          cityKey: "acapulco",
          countryCode: "MX",
          address: null,
          latitude: 16.7946,
          longitude: -99.8558,
          stars: 5,
        },
        {
          id: "b",
          name: "Hotel Cancun",
          nameKey: "hotel cancun",
          city: "Cancun",
          cityKey: "cancun",
          countryCode: "MX",
          address: null,
          latitude: 21.12,
          longitude: -86.79,
          stars: 5,
        },
      ],
      links: [],
      hotels: [],
    },
    { city: "Acapulco", coords: { lat: 16.8, lng: -99.85 }, countryCode: "MX" }
  );
  assert.deepEqual(
    scoped.canonicals.map((row) => row.city),
    ["Acapulco"]
  );
});

test("Aucune destination trouvée n’est plus affichée deux fois", () => {
  const search = readFileSync(join(process.cwd(), "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  assert.match(search, /if \(json\?\.unresolved\) \{\s*setResult\(json\);\s*setNote\(""\);/);
  assert.equal(search.includes('setNote(json.message || "Aucune destination trouvée.")'), false);
  const unresolvedBlock = search.slice(search.indexOf("if (json?.unresolved)"), search.indexOf("if (json?.unresolved)") + 180);
  assert.equal(unresolvedBlock.includes("setNote(json.message"), false);
  assert.match(search, /result\.unresolved \? "Aucune destination trouvée."/);
  const route = readFileSync(join(process.cwd(), "app/api/admin/hotels/recherche/route.ts"), "utf8");
  assert.match(route, /prepareDeskHotelSearch/);
  assert.match(route, /fillSearchCoords\(prepared\.query\)/);
  const suggest = readFileSync(join(process.cwd(), "lib/crm/hotel-providers/desk-suggest-store.ts"), "utf8");
  assert.match(suggest, /readRatehawkSuggestCities/);
  for (const file of [
    "app/api/client/hotels/search/route.ts",
    "components/account/HotelSearch.tsx",
    "lib/crm/city-names.ts",
    "components/admin/WhatsappDock.tsx",
  ]) {
    const src = readFileSync(join(process.cwd(), file), "utf8");
    assert.equal(src.includes("destination-catalog"), false, file);
    assert.equal(src.includes("prepareDeskHotelSearch"), false, file);
  }
});
