import assert from "node:assert/strict";
import test from "node:test";
import { deskHotelIsLuxury } from "./hotel-providers/desk-filters";
import { deskLodgingAllowed } from "./hotel-providers/desk-lodging";
import { buildDeskSuggestions, deskSuggestHotelAllowed, suggestHotels } from "./hotel-providers/desk-suggest";
import { ratesInDestination } from "./hotel-providers/destination-place";
import { matchHotels } from "./hotel-providers/matching";
import { groupEquivalentRooms, parseRoomIdentity } from "./hotel-providers/room-grouping";
import { groupRatesByCanonical } from "./hotel-providers/unified-search";
import { rateFromShownRate, type ShownRateLike } from "./hotel-providers/rates";
import type { NormalizedRate, ProviderId } from "./hotel-providers/types";

function shown(net: string): ShownRateLike {
  return {
    book_hash: `h-${net}`,
    room_name: "Suite",
    meal_code: "breakfast",
    meal_label: "Petit-déjeuner",
    payment_type: "deposit",
    net_amount: net,
    net_currency_code: "EUR",
    amount: net,
    currency_code: "EUR",
    free_cancellation_before: "2027-02-01T18:00:00Z",
    commission_info: { charge: { amount_gross: net, amount_commission: "10.00" } },
  };
}

function rate(input: {
  provider: ProviderId;
  id: string;
  name: string;
  city: string;
  net: string;
  lat?: number;
  lng?: number;
  stars?: number | null;
}): NormalizedRate {
  const built = rateFromShownRate(shown(input.net), {
    hotelId: input.id,
    name: input.name,
    city: input.city,
    stars: input.stars ?? 5,
    coords: input.lat != null && input.lng != null ? { lat: input.lat, lng: input.lng } : undefined,
  });
  assert.ok(built);
  return { ...built, provider: input.provider, providerHotelId: input.id };
}

test("appartements, résidences de tourisme, chalets et guest houses sortent même en 5★", () => {
  assert.equal(deskLodgingAllowed({ name: "bnbmehomes | Modern Luxury Studio Apartments", stars: 5, kind: "Apartment" }), false);
  assert.equal(deskLodgingAllowed({ name: "Résidence Pierre & Vacances", stars: 5, kind: "Hotel" }), false);
  assert.equal(deskLodgingAllowed({ name: "Chalet Courchevel 1550, 6 pièces, 10 personnes - FR-1-562-11", stars: 5, kind: "Cottages_and_Houses" }), false);
  assert.equal(deskLodgingAllowed({ name: "Norman Guest House", stars: 4, kind: "Guesthouse" }), false);
  assert.equal(deskLodgingAllowed({ name: "Sunset Central - Lake Norman Getaway With Dock", stars: 4, kind: "Apartment" }), false);
  assert.equal(deskLodgingAllowed({ name: "Make a Big Splash in 7BR Lake Norman Home!", stars: 4, kind: "Hotel" }), false);
  assert.equal(deskSuggestHotelAllowed({ name: "Camping Acapulco", stars: 5 }), false);
  assert.equal(deskLodgingAllowed({ name: "La Reserve Paris Hotel and Spa", stars: 5, kind: "Resort" }), true);
  assert.equal(deskLodgingAllowed({ name: "La Réserve Paris - Apartments", stars: 4, kind: "Apartment" }), false);
  assert.equal(deskLodgingAllowed({ name: "Six Senses Residences & Spa Courchevel", stars: 4, kind: "Hotel" }), true);
  assert.equal(deskLodgingAllowed({ name: "L'Apogée Courchevel", stars: 5, kind: "Villas_and_Bungalows" }), true);
  assert.equal(deskLodgingAllowed({ name: "Fouquet's Courchevel", stars: 5, kind: "Villas_and_Bungalows" }), true);
  assert.equal(deskLodgingAllowed({ name: "Superbe Villa Normande", stars: 5, kind: "Villas_and_Bungalows" }), false);
  assert.equal(deskHotelIsLuxury({ canonical: { name: "Résidence Pierre & Vacances", stars: 5 }, providers: ["ratehawk"] }), false);
});

test("Hotel Saint Roch et Saint Roch à Courchevel sont le même hôtel", () => {
  const match = matchHotels(
    { name: "Hotel Saint Roch", city: "Courchevel 1850", lat: 45.4122, lng: 6.6372 },
    { name: "Saint Roch", city: "Courchevel", lat: 45.41223, lng: 6.637232 }
  );
  assert.equal(match.status, "confirmed");
  const grouped = groupRatesByCanonical([
    rate({
      provider: "little_emperors",
      id: "9001",
      name: "Hotel Saint Roch",
      city: "Courchevel 1850",
      net: "820.00",
      lat: 45.4122,
      lng: 6.6372,
    }),
    rate({
      provider: "ratehawk",
      id: "8852284",
      name: "Saint Roch",
      city: "Courchevel",
      net: "790.00",
      lat: 45.41223,
      lng: 6.637232,
    }),
  ]);
  assert.equal(grouped.hotels.length, 1);
  assert.deepEqual(grouped.hotels[0]?.providers, ["little_emperors", "ratehawk"]);

  const withoutGps = groupRatesByCanonical([
    rate({
      provider: "little_emperors",
      id: "9001",
      name: "Hotel Saint Roch",
      city: "Courchevel 1850",
      net: "820.00",
      stars: null,
    }),
    rate({
      provider: "ratehawk",
      id: "8852284",
      name: "Saint Roch",
      city: "Courchevel",
      net: "790.00",
      lat: 45.41223,
      lng: 6.637232,
    }),
  ]);
  assert.equal(withoutGps.hotels.length, 1);
  assert.deepEqual(withoutGps.hotels[0]?.providers, ["little_emperors", "ratehawk"]);
  assert.equal(withoutGps.confirmedLinks.length, 0);

  const ambiguous = groupRatesByCanonical([
    rate({
      provider: "little_emperors",
      id: "9001",
      name: "Hotel Saint Roch",
      city: "Courchevel 1850",
      net: "820.00",
      stars: null,
    }),
    rate({
      provider: "ratehawk",
      id: "8852284",
      name: "Saint Roch",
      city: "Courchevel",
      net: "790.00",
      lat: 45.41223,
      lng: 6.637232,
    }),
    rate({
      provider: "ratehawk",
      id: "8852285",
      name: "Saint Roch",
      city: "Courchevel",
      net: "810.00",
      lat: 45.42,
      lng: 6.64,
    }),
  ]);
  assert.equal(ambiguous.hotels.length, 3);

  const otherCity = groupRatesByCanonical([
    rate({
      provider: "little_emperors",
      id: "9001",
      name: "Hotel Saint Roch",
      city: "Courchevel 1850",
      net: "820.00",
      stars: null,
    }),
    rate({
      provider: "ratehawk",
      id: "8333916",
      name: "Hotel Saint Roch",
      city: "Puy-Saint-Vincent",
      net: "210.00",
      lat: 44.82699,
      lng: 6.497051,
    }),
  ]);
  assert.equal(otherCity.hotels.length, 2);
});

test("Hotel Norman Paris et Norman Hotel ne font qu’une suggestion", () => {
  const hotels = suggestHotels("The Norman", [
    { id: "le1", name: "Hotel Norman Paris", city: "Paris", countryCode: "FR", stars: 5, canonical: false },
    { id: "rh1", name: "Norman Hotel", city: "Paris", countryCode: "FR", stars: 5, canonical: false },
    { id: "c1", name: "The Norman Tel Aviv", city: "Tel Aviv", countryCode: "IL", stars: 5, canonical: true },
    { id: "apt", name: "Sunset Central - Lake Norman Getaway With Dock", city: "Mooresville", countryCode: "US", stars: 4, kind: "Apartment" },
    { id: "gh", name: "Norman Guest House", city: "West Cliff", countryCode: "GB", stars: 4, kind: "Guesthouse" },
  ]);
  assert.equal(hotels.filter((row) => /norman paris|norman hotel/i.test(row.label)).length, 1);
  assert.equal(hotels.some((row) => /lake norman|guest house|getaway/i.test(row.label)), false);
  assert.equal(hotels[0]?.label, "The Norman Tel Aviv");
});

test("Courchevel écarte Méribel, Paris écarte Bagnolet et Montreuil", () => {
  const courchevel = ratesInDestination(
    [
      { hotel: { city: "Courchevel", country: "FR", coords: { lat: 45.415, lng: 6.634 } }, providerHotelId: "lana" },
      { hotel: { city: "Méribel-les-Allues", country: "FR", coords: { lat: 45.394, lng: 6.567 } }, providerHotelId: "kaila" },
      { hotel: { city: "Meribel", country: "FR", coords: { lat: 45.395, lng: 6.574 } }, providerHotelId: "coucou" },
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
      { hotel: { city: "Paris", country: "FR", coords: { lat: 48.863, lng: 2.398 } }, providerHotelId: "novotel-paris" },
      { hotel: { city: "Bagnolet", country: "FR", coords: { lat: 48.867, lng: 2.418 } }, providerHotelId: "bagnolet" },
      { hotel: { city: "Montreuil", country: "FR", coords: { lat: 48.861, lng: 2.443 } }, providerHotelId: "montreuil" },
    ],
    "Paris"
  );
  assert.deepEqual(
    paris.map((row) => row.providerHotelId),
    ["reserve", "novotel-paris"]
  );
  const acapulco = ratesInDestination(
    [{ hotel: { city: "Acapulco", country: "MX", coords: { lat: 16.79, lng: -99.86 } }, providerHotelId: "banyan" }],
    "Acapulco",
    "Acapulco",
    { lat: 16.8, lng: -99.85 }
  );
  assert.equal(acapulco.length, 1);
});

test("Garden Suite et Corner Suite se regroupent avec les libellés RateHawk", () => {
  assert.equal(parseRoomIdentity({ roomName: "Garden Suite" }).view, "garden");
  assert.equal(parseRoomIdentity({ roomName: "Suite, angle" }).corner, true);
  const groups = groupEquivalentRooms([
    {
      source: "little_emperors",
      providerHotelId: "30",
      roomName: "Garden Suite",
      netCents: 180000,
      currency: "EUR",
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: null },
    },
    {
      source: "ratehawk",
      providerHotelId: "6489205",
      roomName: "Suite, lit double, vue jardin",
      netCents: 175000,
      currency: "EUR",
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: null },
    },
    {
      source: "little_emperors",
      providerHotelId: "30",
      roomName: "Corner Suite",
      netCents: 190000,
      currency: "EUR",
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: null },
    },
    {
      source: "ratehawk",
      providerHotelId: "6489205",
      roomName: "Suite, angle",
      netCents: 188000,
      currency: "EUR",
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: null },
    },
  ]);
  assert.equal(groups.length, 2);
  const garden = groups.find((group) => group.rates.some((row) => row.roomName === "Garden Suite"));
  const corner = groups.find((group) => group.rates.some((row) => row.roomName === "Corner Suite"));
  assert.equal(garden?.rates.length, 2);
  assert.equal(corner?.rates.length, 2);
});

test("The Norman place les palaces 5★ avant les homonymes hors sujet", () => {
  const mixed = buildDeskSuggestions({
    query: "The Norman",
    hotels: [
      { id: "tlv", name: "The Norman Tel Aviv", city: "Tel Aviv", countryCode: "IL", stars: 5, canonical: true },
      { id: "paris", name: "Hotel Norman Paris", city: "Paris", countryCode: "FR", stars: 5 },
      { id: "ok", name: "NOUN Hotel, Norman, a Tribute Portfolio Hotel", city: "Norman", countryCode: "US", stars: 4 },
    ],
    cities: [{ city: "Norman", countryCode: "US", hotelCount: 12 }],
  });
  const hotelRows = mixed.filter((row) => row.kind === "hotel");
  assert.ok(hotelRows[0] && /norman tel aviv|norman paris/i.test(hotelRows[0].label));
  assert.equal(mixed[0]?.kind, "hotel");
});
