import assert from "node:assert/strict";
import test from "node:test";
import { pointFromLeHotel, pointIfMissing, pointsFromLeAvailability } from "./le-hotel-point";

test("la fiche Little Emperors donne latitude et longitude", () => {
  assert.deepEqual(pointFromLeHotel({ latitude: 48.868, longitude: 2.328 }), {
    latitude: 48.868,
    longitude: 2.328,
  });
  assert.equal(pointFromLeHotel({ name: "Ritz" }), null);
  assert.equal(pointFromLeHotel({ latitude: 120, longitude: 2 }), null);
});

test("la disponibilité lit hotel_info.coords et ignore un hôtel sans point", () => {
  const points = pointsFromLeAvailability([
    { hotel_id: 15, hotel_info: { coords: [48.868, 2.328] } },
    { hotel_id: 15, hotel_info: { coords: [1, 1] } },
    { hotel_id: 16, hotel_info: { location: "Paris" } },
    { hotel_id: 17, hotel_info: { coords: ["nope", 2] } },
  ]);
  assert.deepEqual(points, [{ id: 15, latitude: 48.868, longitude: 2.328 }]);
});

test("un point déjà en fiche n’est pas remplacé", () => {
  assert.equal(pointIfMissing({ latitude: 48.8, longitude: 2.3 }, { latitude: 1, longitude: 2 }), null);
  assert.deepEqual(pointIfMissing({ latitude: null, longitude: null }, { latitude: 1, longitude: 2 }), {
    latitude: 1,
    longitude: 2,
  });
});
