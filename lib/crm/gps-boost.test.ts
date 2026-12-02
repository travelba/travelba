import assert from "node:assert/strict";
import test from "node:test";
import { gpsBoostActive, GPS_BOOST_UNTIL_MS } from "./gps-boost";

test("le rattrapage accéléré s’arrête à 9 h Paris le 2 décembre 2026", () => {
  assert.equal(new Date(GPS_BOOST_UNTIL_MS).toISOString(), "2026-12-02T08:00:00.000Z");
  assert.equal(gpsBoostActive(Date.parse("2026-12-02T02:00:00Z")), true);
  assert.equal(gpsBoostActive(Date.parse("2026-12-02T08:00:00Z")), false);
  assert.equal(gpsBoostActive(Date.parse("2026-12-03T00:00:00Z")), false);
});
