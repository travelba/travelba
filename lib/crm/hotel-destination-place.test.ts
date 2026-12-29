import assert from "node:assert/strict";
import test from "node:test";
import {
  DESTINATION_NEARBY_CITY_KM,
  ratehawkQueryForDestination,
  ratesInDestination,
  resolveAgencyCountry,
  resolveAgencyDestination,
} from "./hotel-providers/destination-place";
import { distanceKm } from "./hotel-providers/matching";
import { fillSearchCoords } from "./hotel-providers/unified-search";
import {
  DESTINATION_EXTRA_HOTEL_CAP,
  DESTINATION_LINKED_CAP,
  DESTINATION_PAIRED_CAP,
  LE_CITY_HOTEL_CAP,
  LE_CITY_RATE_CAP,
  LE_CITY_SHORT_RESULT,
  leCatalogFallbackIds,
} from "./hotel-providers/search-bounds";
import { pickCompletion } from "./ratehawk/search";

const stay = {
  checkIn: "2027-03-10",
  checkOut: "2027-03-12",
  rooms: [{ adults: 2, children: [] }],
};

test("Milan et les homonymes européens prennent le GPS et le pays de la grande ville", () => {
  const milan = resolveAgencyDestination("Milan");
  assert.equal(milan?.countryCode, "IT");
  assert.ok(milan && milan.coords.lat > 45 && milan.coords.lat < 46);
  assert.ok(milan && milan.coords.lng > 9 && milan.coords.lng < 10);
  assert.equal(ratehawkQueryForDestination("Milan"), "Milano");
  assert.equal(resolveAgencyDestination("Milano")?.countryCode, "IT");
  assert.equal(resolveAgencyDestination("Rome")?.countryCode, "IT");
  assert.equal(resolveAgencyDestination("Naples")?.countryCode, "IT");
  assert.equal(resolveAgencyDestination("Venise")?.countryCode, "IT");
  assert.equal(resolveAgencyDestination("Florence")?.countryCode, "IT");
  assert.equal(resolveAgencyDestination("Athènes")?.countryCode, "GR");
  assert.equal(resolveAgencyDestination("Vienne")?.countryCode, "AT");
  assert.equal(resolveAgencyDestination("Paris")?.countryCode, "FR");
  assert.equal(resolveAgencyDestination("Tel Aviv")?.city, "Tel Aviv");
  assert.equal(resolveAgencyDestination("Tel Avivv")?.city, "Tel Aviv");
});

test("un homonyme américain explicite reste aux États-Unis", () => {
  const ohio = resolveAgencyDestination("Milan, Ohio");
  assert.equal(ohio?.countryCode, "US");
  assert.ok(ohio && ohio.coords.lat > 41 && ohio.coords.lat < 42);
  assert.ok(ohio && ohio.coords.lng < -80);
  assert.equal(resolveAgencyDestination("Paris, Texas")?.countryCode, "US");
  assert.equal(resolveAgencyDestination("Naples Florida")?.countryCode, "US");
});

test("la recherche unifiée donne un point catalogue à Milan, contrairement à une ville inconnue", () => {
  const milan = fillSearchCoords({ destination: "Milan", ...stay, coords: null });
  assert.equal(milan.source, "catalogue");
  assert.ok(milan.query.coords);
  assert.ok((milan.query.coords?.lat || 0) > 45);
  const unknown = fillSearchCoords({ destination: "Zzzvilleqq", ...stay, coords: null });
  assert.equal(unknown.source, "absentes");
});

test("RateHawk seul, « Milan » désigne l’Ohio : la requête agence envoie Milano", () => {
  const ohioFirst = pickCompletion("Milan", {
    regions: [
      { id: 1, name: "Milan", type: "City" },
      { id: 2, name: "Milano", type: "City" },
    ],
  });
  assert.equal(ohioFirst?.kind, "region");
  if (ohioFirst?.kind === "region") assert.equal(ohioFirst.id, 1);
  const italy = pickCompletion(ratehawkQueryForDestination("Milan"), {
    regions: [
      { id: 1, name: "Milan", type: "City" },
      { id: 2, name: "Milano", type: "City" },
    ],
  });
  assert.equal(italy?.kind, "region");
  if (italy?.kind === "region") assert.equal(italy.id, 2);
});

test("Tel Aviv écarte Jérusalem et une destination inconnue ne garde aucun hôtel", () => {
  const kept = ratesInDestination(
    [
      { hotel: { city: "Tel Aviv", country: "IL", coords: { lat: 32.08, lng: 34.78 } }, providerHotelId: "norman" },
      { hotel: { city: "Jerusalem", country: "IL", coords: { lat: 31.77, lng: 35.21 } }, providerHotelId: "mamilla" },
      { hotel: { city: "Herzliya", country: "IL", coords: { lat: 32.16, lng: 34.84 } }, providerHotelId: "herzliya" },
    ],
    "Tel Aviv"
  );
  assert.deepEqual(
    kept.map((row) => row.providerHotelId),
    ["norman"]
  );
  assert.equal(ratesInDestination([{ hotel: { city: "Shanghai", country: "CN" }, providerHotelId: "cn" }], "Tel Avivv").length, 0);
  assert.equal(ratesInDestination([{ hotel: { city: "Porto", country: "PT" }, providerHotelId: "pt" }], "Xyzzyville").length, 0);
});

test("un hôtel RateHawk de l’Ohio sort d’une recherche Milan Italie", () => {
  const kept = ratesInDestination(
    [
      {
        hotel: { city: "Milan", country: "US", coords: { lat: 41.29, lng: -82.6 } },
        providerHotelId: "ohio",
      },
      {
        hotel: { city: "Milan", country: "IT", coords: { lat: 45.46, lng: 9.19 } },
        providerHotelId: "bulgari",
      },
    ],
    "Milan"
  );
  assert.deepEqual(
    kept.map((row) => row.providerHotelId),
    ["bulgari"]
  );
});

test("un pays donne un point et une requête RateHawk, une ville reste une ville", () => {
  const italy = resolveAgencyCountry("Italie");
  assert.equal(italy?.countryCode, "IT");
  assert.equal(italy?.ratehawkQuery, "Italy");
  assert.ok(italy && italy.coords.lat > 41 && italy.coords.lat < 42);
  assert.equal(resolveAgencyCountry("Italy")?.countryCode, "IT");
  assert.equal(resolveAgencyCountry("Suisse")?.countryCode, "CH");
  assert.equal(resolveAgencyCountry("France")?.countryCode, "FR");
  assert.equal(resolveAgencyCountry("Seychelles")?.countryCode, "SC");
  assert.equal(resolveAgencyCountry("États-Unis")?.countryCode, "US");
  assert.equal(resolveAgencyCountry("United States")?.countryCode, "US");
  assert.equal(resolveAgencyCountry("Paris"), null);
  assert.equal(resolveAgencyDestination("Paris")?.city, "Paris");
  assert.equal(ratehawkQueryForDestination("Italie"), "Italy");
  const filled = fillSearchCoords({ destination: "Italie", ...stay, coords: null });
  assert.equal(filled.source, "catalogue");
  assert.equal(filled.query.countryCode, "IT");
  const kept = ratesInDestination(
    [
      { hotel: { city: "Rome", country: "IT", coords: { lat: 41.89, lng: 12.51 } }, providerHotelId: "rome" },
      { hotel: { city: "Paris", country: "FR", coords: { lat: 48.85, lng: 2.35 } }, providerHotelId: "paris" },
    ],
    "Italie",
    "",
    italy?.coords,
    "IT"
  );
  assert.deepEqual(
    kept.map((row) => row.providerHotelId),
    ["rome"]
  );
});

const deauville = { lat: 49.3594, lng: 0.0749 };

test("Deauville garde Trouville-sur-Mer et Canapville, écarte Honfleur et Cabourg", () => {
  assert.equal(DESTINATION_NEARBY_CITY_KM, 8);
  const trouville = { lat: 49.3672, lng: 0.0811 };
  const canapville = { lat: 49.3265, lng: 0.1418 };
  const honfleur = { lat: 49.4187, lng: 0.2329 };
  const cabourg = { lat: 49.2875, lng: -0.1147 };
  assert.ok((distanceKm(deauville, trouville) || 99) <= 1.2);
  assert.ok((distanceKm(deauville, canapville) || 99) <= 6.3);
  assert.ok((distanceKm(deauville, honfleur) || 0) > 8);
  assert.ok((distanceKm(deauville, cabourg) || 0) > 8);
  const kept = ratesInDestination(
    [
      { hotel: { city: "Deauville", country: "FR", coords: deauville }, providerHotelId: "10559" },
      { hotel: { city: "Deauville", country: "FR", coords: { lat: 49.358, lng: 0.076 } }, providerHotelId: "7391" },
      { hotel: { city: "Trouville Sur Mer", country: "FR", coords: trouville }, providerHotelId: "cures" },
      { hotel: { city: "Canapville", country: "FR", coords: canapville }, providerHotelId: "manoirs" },
      { hotel: { city: "Normandy", country: "FR", coords: { lat: 49.361, lng: 0.078 } }, providerHotelId: "region" },
      { hotel: { city: "Honfleur", country: "FR", coords: honfleur }, providerHotelId: "honfleur" },
      { hotel: { city: "Cabourg", country: "FR", coords: cabourg }, providerHotelId: "cabourg" },
    ],
    "Deauville",
    "Deauville",
    deauville
  );
  assert.deepEqual(
    kept.map((row) => row.providerHotelId),
    ["10559", "7391", "cures", "manoirs", "region"]
  );
});

test("Courchevel écarte encore Méribel, Paris écarte Bagnolet sans toucher un hôtel de Paris", () => {
  const courchevel = ratesInDestination(
    [
      { hotel: { city: "Courchevel", country: "FR", coords: { lat: 45.415, lng: 6.634 } }, providerHotelId: "lana" },
      { hotel: { city: "Méribel-les-Allues", country: "FR", coords: { lat: 45.394, lng: 6.567 } }, providerHotelId: "kaila" },
      { hotel: { city: "Meribel", country: "FR", coords: { lat: 45.395, lng: 6.574 } }, providerHotelId: "coucou" },
      { hotel: { city: "La Tania", country: "FR", coords: { lat: 45.432, lng: 6.595 } }, providerHotelId: "tania" },
    ],
    "Courchevel",
    "Courchevel",
    { lat: 45.415, lng: 6.634 }
  );
  assert.deepEqual(
    courchevel.map((row) => row.providerHotelId),
    ["lana"]
  );
  const paris = ratesInDestination(
    [
      { hotel: { city: "Paris", country: "FR", coords: { lat: 48.869, lng: 2.313 } }, providerHotelId: "reserve" },
      {
        hotel: { city: "Paris", country: "FR", coords: { lat: 48.863, lng: 2.398 } },
        providerHotelId: "novotel-paris-montreuil-vincennes",
      },
      { hotel: { city: "Bagnolet", country: "FR", coords: { lat: 48.867, lng: 2.418 } }, providerHotelId: "bagnolet" },
      { hotel: { city: "Montreuil", country: "FR", coords: { lat: 48.861, lng: 2.443 } }, providerHotelId: "montreuil" },
    ],
    "Paris"
  );
  assert.deepEqual(
    paris.map((row) => row.providerHotelId),
    ["reserve", "novotel-paris-montreuil-vincennes"]
  );
});

test("le repli catalogue Little Emperors retente un jumelé sans tarif et ne double pas un succès", () => {
  const catalog = [10559, 7391, 8801, 8802];
  assert.deepEqual(
    leCatalogFallbackIds(catalog, {
      cityRates: [{ providerHotelId: "8801" }],
      pairedResult: { ok: false, rates: [] },
    }),
    [10559, 7391, 8802]
  );
  assert.deepEqual(
    leCatalogFallbackIds(catalog, {
      cityRates: [],
      pairedResult: { ok: true, rates: [{ providerHotelId: "10559" }] },
    }),
    [7391, 8801, 8802]
  );
  assert.deepEqual(
    leCatalogFallbackIds(catalog, {
      cityRates: [{ providerHotelId: "8801" }],
      pairedResult: { ok: true, rates: [{ providerHotelId: "10559" }, { providerHotelId: "7391" }] },
    }),
    [8802]
  );
});

test("les plafonds ville couvrent Londres, Paris et le lot jumelé n’est plus le seul repli", () => {
  assert.ok(LE_CITY_HOTEL_CAP >= 164);
  assert.ok(LE_CITY_HOTEL_CAP > 80);
  assert.ok(LE_CITY_RATE_CAP >= 6);
  assert.ok(DESTINATION_PAIRED_CAP > 16);
  assert.ok(LE_CITY_SHORT_RESULT < LE_CITY_HOTEL_CAP);
  assert.ok(DESTINATION_LINKED_CAP >= 80);
  assert.ok(DESTINATION_EXTRA_HOTEL_CAP >= 40);
});
