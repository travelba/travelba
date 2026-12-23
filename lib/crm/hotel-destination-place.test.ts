import assert from "node:assert/strict";
import test from "node:test";
import {
  ratehawkQueryForDestination,
  ratesInDestination,
  resolveAgencyCountry,
  resolveAgencyDestination,
} from "./hotel-providers/destination-place";
import { fillSearchCoords } from "./hotel-providers/unified-search";
import {
  DESTINATION_EXTRA_HOTEL_CAP,
  DESTINATION_LINKED_CAP,
  DESTINATION_PAIRED_CAP,
  LE_CITY_HOTEL_CAP,
  LE_CITY_RATE_CAP,
  LE_CITY_SHORT_RESULT,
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

test("les plafonds ville couvrent Londres, Paris et le lot jumelé n’est plus le seul repli", () => {
  assert.ok(LE_CITY_HOTEL_CAP >= 164);
  assert.ok(LE_CITY_HOTEL_CAP > 80);
  assert.ok(LE_CITY_RATE_CAP >= 6);
  assert.ok(DESTINATION_PAIRED_CAP > 16);
  assert.ok(LE_CITY_SHORT_RESULT < LE_CITY_HOTEL_CAP);
  assert.ok(DESTINATION_LINKED_CAP >= 80);
  assert.ok(DESTINATION_EXTRA_HOTEL_CAP >= 40);
});
