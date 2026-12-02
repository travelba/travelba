/**
 * Rattrapage accéléré des points GPS, pour la nuit du 2 décembre 2026.
 * Il s’arrête tout seul à 9 h (Paris) : après cette heure, les routes reprennent le rythme normal.
 */
export const GPS_BOOST_UNTIL_MS = Date.parse("2026-12-02T08:00:00Z");

export function gpsBoostActive(now = Date.now()) {
  return now < GPS_BOOST_UNTIL_MS;
}
