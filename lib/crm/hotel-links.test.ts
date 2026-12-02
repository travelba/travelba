import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  GPS_MATCH_METERS,
  cityLinkKey,
  hotelCoordinates,
  hotelLinkName,
  planLinkWrites,
  proposeHotelLinks,
  reviewLinkStatus,
  hotelLinkSearchNeedle,
  hotelLinkSearchVariants,
  type HotelLinkCandidate,
} from "./hotel-links";

const root = process.cwd();

function hotel(partial: Partial<HotelLinkCandidate> & Pick<HotelLinkCandidate, "supplier" | "id" | "name">): HotelLinkCandidate {
  return {
    city: "Paris",
    latitude: null,
    longitude: null,
    ...partial,
  };
}

test("Milan et Milano sont la même ville, le mot hôtel sort du nom", () => {
  assert.equal(cityLinkKey("Milano"), cityLinkKey("Milan"));
  assert.equal(hotelLinkName("Hôtel de Crillon", "Paris"), "crillon");
  assert.equal(hotelLinkName("The Ritz Paris", "Paris"), "ritz");
});

test("un seul couple, même nom, à moins de 150 m, est auto", () => {
  const links = proposeHotelLinks([
    hotel({ supplier: "little_emperors", id: "10", name: "Hôtel de Crillon", latitude: 48.8679, longitude: 2.3214 }),
    hotel({ supplier: "ratehawk", id: "900", name: "Hotel de Crillon", latitude: 48.8681, longitude: 2.3216 }),
  ]);
  assert.equal(links.length, 1);
  assert.equal(links[0].status, "auto");
  assert.equal(links[0].method, "name_city_gps");
  assert.equal(links[0].score, 100);
  assert.equal(links[0].supplierA, "little_emperors");
  assert.equal(links[0].supplierB, "ratehawk");
  assert.ok(GPS_MATCH_METERS === 150);
});

test("le même nom sans point GPS reste deux hôtels", () => {
  const links = proposeHotelLinks([
    hotel({ supplier: "little_emperors", id: "10", name: "Hôtel de Crillon" }),
    hotel({ supplier: "ratehawk", id: "900", name: "Hotel de Crillon" }),
  ]);
  assert.equal(links.length, 0);
});

test("un point à plus de 150 m laisse les hôtels séparés", () => {
  const links = proposeHotelLinks([
    hotel({ supplier: "little_emperors", id: "10", name: "Hôtel de Crillon", latitude: 48.8679, longitude: 2.3214 }),
    hotel({ supplier: "ratehawk", id: "900", name: "Hotel de Crillon", latitude: 48.89, longitude: 2.35 }),
  ]);
  assert.equal(links.length, 0);
});

test("deux Ratehawk du même nom dans le rayon restent en revue", () => {
  const links = proposeHotelLinks([
    hotel({ supplier: "little_emperors", id: "10", name: "Ritz Paris", latitude: 48.868, longitude: 2.329 }),
    hotel({ supplier: "ratehawk", id: "1", name: "Ritz Paris", latitude: 48.8681, longitude: 2.3291 }),
    hotel({ supplier: "ratehawk", id: "2", name: "Ritz Paris", latitude: 48.8682, longitude: 2.3292 }),
  ]);
  assert.equal(links.length, 2);
  assert.ok(links.every((row) => row.status === "pending_review"));
});

test("un nom plus long au même endroit est une revue, pas une fusion de chambres", () => {
  const links = proposeHotelLinks([
    hotel({ supplier: "little_emperors", id: "10", name: "Hôtel de Crillon", latitude: 48.8679, longitude: 2.3214 }),
    hotel({
      supplier: "ratehawk",
      id: "900",
      name: "Hôtel de Crillon, a Rosewood Hotel",
      latitude: 48.868,
      longitude: 2.3215,
    }),
  ]);
  assert.equal(links.length, 1);
  assert.equal(links[0].status, "pending_review");
  assert.equal(links[0].method, "name_city_gps");
  assert.equal("room" in links[0], false);
});

test("un lien confirmé ou refusé n’est pas réécrit", () => {
  const proposed = proposeHotelLinks([
    hotel({ supplier: "little_emperors", id: "10", name: "Hôtel de Crillon", latitude: 48.8679, longitude: 2.3214 }),
    hotel({ supplier: "ratehawk", id: "900", name: "Hotel de Crillon", latitude: 48.8681, longitude: 2.3216 }),
  ]);
  const plan = planLinkWrites(
    [
      {
        supplierA: "little_emperors",
        hotelIdA: "10",
        supplierB: "ratehawk",
        hotelIdB: "900",
        status: "rejected",
      },
    ],
    proposed
  );
  assert.equal(plan.writes.length, 0);
  assert.equal(plan.skipped, 1);
  assert.equal(reviewLinkStatus("confirm"), "confirmed");
  assert.equal(reviewLinkStatus("reject"), "rejected");
  assert.equal(reviewLinkStatus("auto"), null);
});

test("le point peut venir du contenu stocké", () => {
  assert.deepEqual(hotelCoordinates({ raw: { latitude: 48.86, longitude: 2.34 } }), {
    latitude: 48.86,
    longitude: 2.34,
  });
  assert.deepEqual(hotelCoordinates({ latitude: 1, longitude: 2, raw: { latitude: 9, longitude: 9 } }), {
    latitude: 1,
    longitude: 2,
  });
});

test("la migration est générique et ne touche pas aux chambres ni à l’onglet client", () => {
  const sql = readFileSync(join(root, "supabase/migrations/20261201120000_crm_hotel_links.sql"), "utf8");
  assert.match(sql, /create table if not exists public\.crm_hotel_links/);
  assert.match(sql, /supplier_a/);
  assert.match(sql, /supplier_hotel_id_a/);
  assert.match(sql, /mapping_provider/);
  assert.match(sql, /external_mapping_code/);
  assert.match(sql, /'auto', 'pending_review', 'confirmed', 'rejected'/);
  assert.match(sql, /crm_private\.is_staff\(\)/);
  assert.match(sql, /add column if not exists latitude/);
  assert.doesNotMatch(sql, /crm_booking_items/);
  assert.doesNotMatch(sql, /mon-compte/);
  const search = readFileSync(join(root, "app/api/client/hotels/search/route.ts"), "utf8");
  assert.equal(search.includes("hotel-links"), false);
  assert.equal(search.includes("crm_hotel_links"), false);
  const job = readFileSync(join(root, "scripts/match-hotel-links.ts"), "utf8");
  assert.equal(job.includes("room_groups"), false);
  assert.equal(job.includes("--ecrire"), true);
  assert.match(job, /\.gt\("hid"/);
});

test("la recherche staff déplie les accents et refuse les jokers", () => {
  assert.deepEqual(hotelLinkSearchVariants("Hôtel de Sers"), ["Hôtel de Sers", "Hotel de Sers"]);
  assert.deepEqual(hotelLinkSearchNeedle("  Sers%_*  "), "Sers");
  assert.deepEqual(hotelLinkSearchVariants("x"), []);
});

test("l’écran staff lit les liens auto, l’onglet client ne les voit pas", () => {
  const page = readFileSync(join(root, "app/admin/reglages/liens-hotels/page.tsx"), "utf8");
  assert.match(page, /status", "auto"/);
  assert.match(page, /hotelLinkSearchVariants/);
  assert.doesNotMatch(page, /mon-compte/);
  const search = readFileSync(join(root, "app/api/client/hotels/search/route.ts"), "utf8");
  assert.equal(search.includes("crm_hotel_links"), false);
  assert.equal(search.includes("hotel-links"), false);
});
