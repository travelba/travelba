import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  gpsNameScore,
  matchLittleEmperorsToRatehawk,
  normalizeGpsHotelName,
  planGpsLinkWrites,
  type ExistingSupplierLink,
  type GpsMatchDecision,
  type GpsMatchHotel,
} from "./hotel-providers/gps-match";
import { paginateProposedReviews, parseProposedReviewQuery, reviewCityMatches } from "./hotel-providers/review-page";

const root = process.cwd();

function hotel(
  partial: Partial<GpsMatchHotel> & Pick<GpsMatchHotel, "supplier" | "id" | "name">
): GpsMatchHotel {
  return {
    city: "Paris",
    latitude: 48.868,
    longitude: 2.329,
    ...partial,
  };
}

function decide(little: GpsMatchHotel[], ratehawk: GpsMatchHotel[], existing: ExistingSupplierLink[] = []) {
  return matchLittleEmperorsToRatehawk(little, ratehawk, existing);
}

function writeDecision(partial: Partial<GpsMatchDecision> = {}): GpsMatchDecision {
  return {
    littleEmperorsId: "12",
    ratehawkId: "101",
    category: "auto_A",
    status: "confirmed",
    method: "geo_name",
    confidence: 0.98,
    distanceMeters: 20,
    city: "Paris",
    littleEmperorsName: "Hotel de Crillon",
    ratehawkName: "Hôtel de Crillon",
    reason: "Nom identique à 150 m ou moins.",
    ...partial,
  };
}

function leImportLink(littleEmperorsId = "12", canonicalId = "canon-1"): ExistingSupplierLink {
  return {
    provider: "little_emperors",
    providerHotelId: littleEmperorsId,
    canonicalId,
    status: "confirmed",
    method: "import",
  };
}

test("normalisation : suffixes de collection, ville, enseignes, garde-fou nom vidé", () => {
  assert.equal(normalizeGpsHotelName("Hotel Plaza Athénée, Dorchester Collection", "Paris"), "plaza athenee");
  assert.equal(normalizeGpsHotelName("Le Bristol Paris, Oetker Hotels", "Paris"), "bristol");
  assert.equal(normalizeGpsHotelName("Hotel Café Royal (Newly Renovated)", "London"), "cafe royal");
  assert.equal(normalizeGpsHotelName("The Ritz-Carlton Milan", "Milan"), "ritz carlton");
  assert.equal(normalizeGpsHotelName("Four Seasons Hotel Milano", "Milano"), "four seasons");
  assert.equal(normalizeGpsHotelName("W Barcelona", "Barcelona"), "w");
  assert.equal(normalizeGpsHotelName("W Barcelone", "Barcelone"), "w");
  assert.equal(normalizeGpsHotelName("Hotel Barcelona", "Barcelona"), "barcelona");
  assert.equal(normalizeGpsHotelName("Mandarin Oriental Hyde Park", "London"), "mandarin oriental hyde park");
  assert.ok(normalizeGpsHotelName("Hilton Rome", "Rome").includes("hilton"));
  assert.ok(normalizeGpsHotelName("Hyatt Regency London", "Londres").includes("hyatt"));
});

test("Bulgari et Bvlgari sont proches lettre à lettre", () => {
  const left = normalizeGpsHotelName("Bulgari Hotel Milano", "Milano");
  const right = normalizeGpsHotelName("Bvlgari Hotel Milan", "Milan");
  assert.ok(gpsNameScore(left, right) >= 0.85);
});

test("Auto A : nom identique à 150 m, villes Barcelone / Barcelona", () => {
  const rows = decide(
    [hotel({ supplier: "little_emperors", id: "1", name: "W Barcelona", city: "Barcelona", latitude: 41.368, longitude: 2.19 })],
    [hotel({ supplier: "ratehawk", id: "90", name: "W Barcelone", city: "Barcelone", latitude: 41.3681, longitude: 2.1901 })]
  );
  assert.equal(rows[0]?.category, "auto_A");
  assert.equal(rows[0]?.status, "confirmed");
});

test("Auto A : Four Seasons Milan / Milano", () => {
  const rows = decide(
    [hotel({ supplier: "little_emperors", id: "2", name: "Four Seasons Hotel Milano", city: "Milano", latitude: 45.466, longitude: 9.191 })],
    [hotel({ supplier: "ratehawk", id: "91", name: "Four Seasons Milan", city: "Milan", latitude: 45.4661, longitude: 9.1911 })]
  );
  assert.equal(rows[0]?.category, "auto_A");
  assert.equal(rows[0]?.status, "confirmed");
});

test("Auto B : nom identique entre 150 m et 300 m", () => {
  const rows = decide(
    [hotel({ supplier: "little_emperors", id: "3", name: "Hotel de Crillon", city: "Paris", latitude: 48.8679, longitude: 2.3214 })],
    [hotel({ supplier: "ratehawk", id: "92", name: "Hôtel de Crillon", city: "Paris", latitude: 48.8696, longitude: 2.3214 })]
  );
  assert.equal(rows[0]?.category, "auto_B");
  assert.equal(rows[0]?.status, "confirmed");
  assert.ok((rows[0]?.distanceMeters || 0) > 150);
  assert.ok((rows[0]?.distanceMeters || 0) <= 300);
});

test("Auto C : Bulgari / Bvlgari à moins de 100 m", () => {
  const rows = decide(
    [hotel({ supplier: "little_emperors", id: "4", name: "Bulgari Hotel Milano", city: "Milano", latitude: 45.4668, longitude: 9.1912 })],
    [hotel({ supplier: "ratehawk", id: "93", name: "Bvlgari Hotel Milan", city: "Milan", latitude: 45.46685, longitude: 9.19125 })]
  );
  assert.equal(rows[0]?.category, "auto_C");
  assert.equal(rows[0]?.status, "confirmed");
});

test("résidence contre hôtel est refusée", () => {
  const rows = decide(
    [hotel({ supplier: "little_emperors", id: "5", name: "One&Only Royal Mirage", city: "Dubai", latitude: 25.09, longitude: 55.15 })],
    [hotel({ supplier: "ratehawk", id: "94", name: "Residence & Spa at One&Only Royal Mirage", city: "Dubai", latitude: 25.0901, longitude: 55.1501 })]
  );
  assert.equal(rows[0]?.status, "none");
  assert.equal(rows[0]?.ratehawkId, null);
});

test("inclusion seule Airport / Courtyard est refusée", () => {
  const airport = decide(
    [hotel({ supplier: "little_emperors", id: "6", name: "Hyatt Regency San Francisco", city: "San Francisco", latitude: 37.787, longitude: -122.41 })],
    [hotel({ supplier: "ratehawk", id: "95", name: "Hyatt Regency San Francisco Airport", city: "San Francisco", latitude: 37.7871, longitude: -122.4101 })]
  );
  assert.equal(airport[0]?.status, "none");
  assert.equal(airport[0]?.ratehawkId, null);

  const courtyard = decide(
    [hotel({ supplier: "little_emperors", id: "7", name: "Waldorf Astoria Beijing", city: "Beijing", latitude: 39.91, longitude: 116.41 })],
    [hotel({ supplier: "ratehawk", id: "96", name: "Waldorf Astoria Hutong Courtyard", city: "Beijing", latitude: 39.9101, longitude: 116.4101 })]
  );
  assert.equal(courtyard[0]?.status, "none");
});

test("Grand Hotel Mercure Biedermeier Wien ne rejoint jamais Grand Hotel Wien", () => {
  const rows = decide(
    [hotel({ supplier: "little_emperors", id: "v1", name: "Grand Hotel Mercure Biedermeier Wien", city: "Vienna", latitude: null, longitude: null })],
    [hotel({ supplier: "ratehawk", id: "v2", name: "Grand Hotel Wien", city: "Vienna", latitude: 48.2, longitude: 16.37 })]
  );
  assert.equal(rows[0]?.status, "none");
});

test("doublon RateHawk ambigu reste en proposed", () => {
  const rows = decide(
    [hotel({ supplier: "little_emperors", id: "8", name: "Ritz Paris", city: "Paris", latitude: 48.868, longitude: 2.329 })],
    [
      hotel({ supplier: "ratehawk", id: "97", name: "Ritz Paris", city: "Paris", latitude: 48.86805, longitude: 2.32905 }),
      hotel({ supplier: "ratehawk", id: "98", name: "Ritz Paris", city: "Paris", latitude: 48.8681, longitude: 2.3291 }),
    ]
  );
  assert.equal(rows[0]?.status, "proposed");
  assert.equal(rows[0]?.category, "proposed_ambiguity");
});

test("hid réclamé par deux hôtels Little Emperors reste en proposed", () => {
  const rows = decide(
    [
      hotel({ supplier: "little_emperors", id: "9", name: "Hotel Lutetia", city: "Paris", latitude: 48.851, longitude: 2.327 }),
      hotel({ supplier: "little_emperors", id: "10", name: "Hotel Lutetia Paris", city: "Paris", latitude: 48.85105, longitude: 2.32705 }),
    ],
    [hotel({ supplier: "ratehawk", id: "99", name: "Lutetia Paris", city: "Paris", latitude: 48.85102, longitude: 2.32702 })]
  );
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.status === "proposed"));
  assert.ok(rows.every((row) => row.category === "proposed_uniqueness"));
});

test("hôtel Little Emperors sans GPS n’est jamais confirmé", () => {
  const rows = decide(
    [hotel({ supplier: "little_emperors", id: "11", name: "Hotel de Crillon", city: "Paris", latitude: null, longitude: null })],
    [hotel({ supplier: "ratehawk", id: "100", name: "Hôtel de Crillon", city: "Paris", latitude: 48.8679, longitude: 2.3214 })]
  );
  assert.notEqual(rows[0]?.status, "confirmed");
  assert.ok(rows[0]?.category === "proposed_no_gps" || rows[0]?.category === "no_gps");
});

test("un lien Little Emperors confirmed sans RateHawk génère l’écriture", () => {
  const auto = planGpsLinkWrites([writeDecision({ status: "confirmed" })], [leImportLink()]);
  assert.equal(auto.writes.length, 1);
  assert.equal(auto.writes[0]?.status, "confirmed");
  assert.equal(auto.writes[0]?.ratehawkId, "101");
  assert.equal(auto.skippedLocked, 0);

  const review = planGpsLinkWrites(
    [writeDecision({ status: "proposed", category: "proposed_review", reason: "Candidat dans le rayon, hors critères automatiques." })],
    [leImportLink()]
  );
  assert.equal(review.writes.length, 1);
  assert.equal(review.writes[0]?.status, "proposed");
  assert.equal(review.skippedLocked, 0);
});

test("un lien RateHawk confirmed, rejected ou manuel sur le canonique est ignoré", () => {
  const decision = writeDecision();
  for (const lock of [
    { status: "confirmed", method: "geo_name", ratehawkId: "101" },
    { status: "rejected", method: "geo_name", ratehawkId: "101" },
    { status: "proposed", method: "manual", ratehawkId: "101" },
    { status: "confirmed", method: "geo_name", ratehawkId: "202" },
    { status: "rejected", method: "geo_name", ratehawkId: "202" },
    { status: "proposed", method: "manual", ratehawkId: "202" },
  ] as const) {
    const plan = planGpsLinkWrites([decision], [
      leImportLink(),
      {
        provider: "ratehawk",
        providerHotelId: lock.ratehawkId,
        canonicalId: "canon-1",
        status: lock.status,
        method: lock.method,
      },
    ]);
    assert.equal(plan.writes.length, 0);
    assert.equal(plan.skippedLocked, 1);
  }
});

test("un ratehawkId déjà verrouillé sur un autre canonique est ignoré", () => {
  const plan = planGpsLinkWrites([writeDecision()], [
    leImportLink("12", "canon-1"),
    {
      provider: "ratehawk",
      providerHotelId: "101",
      canonicalId: "canon-other",
      status: "confirmed",
      method: "geo_name",
    },
  ]);
  assert.equal(plan.writes.length, 0);
  assert.equal(plan.skippedLocked, 1);
});

test("deux proposed sur le même ratehawkId : une seule écriture, meilleure confiance puis distance", () => {
  const weaker = writeDecision({
    littleEmperorsId: "20",
    status: "proposed",
    category: "proposed_uniqueness",
    confidence: 0.81,
    distanceMeters: 30,
    reason: "Identifiant RateHawk déjà pris ou réclamé par plusieurs hôtels.",
  });
  const stronger = writeDecision({
    littleEmperorsId: "21",
    status: "proposed",
    category: "proposed_inclusion",
    confidence: 0.93,
    distanceMeters: 90,
    reason: "Un nom est seulement contenu dans l’autre.",
  });
  const byConfidence = planGpsLinkWrites([weaker, stronger], [leImportLink("20", "canon-20"), leImportLink("21", "canon-21")]);
  assert.equal(byConfidence.writes.length, 1);
  assert.equal(byConfidence.writes[0]?.littleEmperorsId, "21");
  assert.equal(byConfidence.writes[0]?.ratehawkId, "101");
  assert.equal(new Set(byConfidence.writes.map((row) => row.ratehawkId)).size, byConfidence.writes.length);

  const farther = writeDecision({
    littleEmperorsId: "30",
    status: "proposed",
    category: "proposed_review",
    confidence: 0.88,
    distanceMeters: 140,
  });
  const closer = writeDecision({
    littleEmperorsId: "31",
    status: "proposed",
    category: "proposed_review",
    confidence: 0.88,
    distanceMeters: 22,
  });
  const unknownDistance = writeDecision({
    littleEmperorsId: "32",
    status: "proposed",
    category: "proposed_no_gps",
    confidence: 0.88,
    distanceMeters: null,
  });
  const byDistance = planGpsLinkWrites(
    [farther, unknownDistance, closer],
    [leImportLink("30", "canon-30"), leImportLink("31", "canon-31"), leImportLink("32", "canon-32")]
  );
  assert.equal(byDistance.writes.length, 1);
  assert.equal(byDistance.writes[0]?.littleEmperorsId, "31");
  assert.equal(byDistance.writes[0]?.distanceMeters, 22);
  assert.equal(new Set(byDistance.writes.map((row) => row.ratehawkId)).size, 1);
});

test("confirmed gagne sur proposed pour le même ratehawkId", () => {
  const proposed = writeDecision({
    littleEmperorsId: "40",
    status: "proposed",
    category: "proposed_review",
    confidence: 0.99,
    distanceMeters: 8,
    reason: "Candidat dans le rayon, hors critères automatiques.",
  });
  const confirmed = writeDecision({
    littleEmperorsId: "41",
    status: "confirmed",
    category: "auto_B",
    confidence: 0.92,
    distanceMeters: 180,
    reason: "Nom identique entre 150 m et 300 m.",
  });
  const plan = planGpsLinkWrites([proposed, confirmed], [leImportLink("40", "canon-40"), leImportLink("41", "canon-41")]);
  assert.equal(plan.writes.length, 1);
  assert.equal(plan.writes[0]?.status, "confirmed");
  assert.equal(plan.writes[0]?.littleEmperorsId, "41");
  assert.equal(plan.writes[0]?.ratehawkId, "101");
});

test("un lien confirmed, rejected ou manuel n’est pas réécrit", () => {
  const decisions = decide(
    [hotel({ supplier: "little_emperors", id: "12", name: "Hotel de Crillon", city: "Paris", latitude: 48.8679, longitude: 2.3214 })],
    [hotel({ supplier: "ratehawk", id: "101", name: "Hôtel de Crillon", city: "Paris", latitude: 48.868, longitude: 2.3215 })]
  );
  for (const status of ["confirmed", "rejected"] as const) {
    const plan = planGpsLinkWrites(decisions, [
      { provider: "ratehawk", providerHotelId: "101", canonicalId: "canon-1", status, method: "geo_name" },
    ]);
    assert.equal(plan.writes.length, 0);
    assert.equal(plan.skippedLocked, 1);
  }
  const manual = planGpsLinkWrites(decisions, [
    { provider: "ratehawk", providerHotelId: "101", canonicalId: "canon-1", status: "proposed", method: "manual" },
  ]);
  assert.equal(manual.writes.length, 0);
  assert.equal(manual.skippedLocked, 1);
});

test("pagination de la revue : 588 lignes ne sont plus coupées à 80", () => {
  const rows = Array.from({ length: 588 }, (_, index) => ({ id: String(index + 1) }));
  const first = paginateProposedReviews(rows, parseProposedReviewQuery({ page: "1" }));
  assert.equal(first.pageSize, 50);
  assert.equal(first.rows.length, 50);
  assert.equal(first.total, 588);
  assert.equal(first.remaining, 538);
  const last = paginateProposedReviews(rows, parseProposedReviewQuery({ page: "12" }));
  assert.equal(last.rows.length, 38);
  assert.equal(last.remaining, 0);
  assert.equal(reviewCityMatches("Barcelone", ["Barcelona"]), true);
  const store = readFileSync(join(root, "lib/crm/hotel-providers/review-store.ts"), "utf8");
  assert.equal(store.includes(".limit(80)"), false);
  assert.match(store, /paginateProposedReviews/);
  assert.match(store, /remaining/);
  const page = readFileSync(join(root, "app/admin/reglages/liens-hotels/page.tsx"), "utf8");
  assert.match(page, /Pagination/);
  assert.match(page, /ville/);
});

test("le script GPS est à blanc par défaut et n’entre pas dans le parcours client", () => {
  const job = readFileSync(join(root, "scripts/match-hotel-links-gps.ts"), "utf8");
  assert.match(job, /--apply/);
  assert.match(job, /dry-run/);
  assert.match(job, /crm_hotel_supplier_links/);
  assert.match(job, /\.order\("id", \{ ascending: true \}\)/);
  assert.equal(job.includes('.order("created_at"'), false);
  assert.match(job, /loadPages\(db, "crm_le_hotels".*"le_hotel_id"\)/);
  assert.match(job, /\.order\("hid", \{ ascending: true \}\)/);
  assert.equal(job.includes("process.argv.includes(\"--apply\")"), true);
  assert.match(job, /writtenRatehawkIds/);
  assert.match(job, /new Set<string>\(\)/);
  assert.equal(job.includes("mon-compte"), false);
  assert.equal(job.includes("app/api/client"), false);
  const clientSearch = readFileSync(join(root, "app/api/client/hotels/search/route.ts"), "utf8");
  assert.equal(clientSearch.includes("gps-match"), false);
  assert.equal(clientSearch.includes("match-hotel-links-gps"), false);
});
