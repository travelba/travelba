import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { chooseMatch } from "./hotel-providers/matching";
import { hotelCountryCode } from "./hotel-providers/country";
import {
  planCanonicalSeed,
  resolveCanonical,
  type CanonicalMemory,
  type CatalogHotel,
  type StoredPair,
} from "./hotel-providers/canonical";

const root = process.cwd();

function hotel(partial: Partial<CatalogHotel> & Pick<CatalogHotel, "supplier" | "id" | "name">): CatalogHotel {
  return {
    city: "Paris",
    latitude: null,
    longitude: null,
    ...partial,
  };
}

function pair(partial: Partial<StoredPair> & Pick<StoredPair, "hotelIdA" | "hotelIdB">): StoredPair {
  return {
    supplierA: "little_emperors",
    supplierB: "ratehawk",
    status: "auto",
    score: 100,
    method: "name_city_gps",
    ...partial,
  };
}

function empty(): CanonicalMemory {
  return { canonicals: [], links: [], hotels: [] };
}

test("un nom de pays du catalogue devient un code ISO", () => {
  assert.equal(hotelCountryCode("France"), "FR");
  assert.equal(hotelCountryCode("Morocco"), "MA");
  assert.equal(hotelCountryCode("United Kingdom"), "GB");
  assert.equal(hotelCountryCode("FR"), "FR");
  assert.equal(hotelCountryCode("nulle part"), null);
  const plan = planCanonicalSeed({
    pairs: [],
    hotels: [hotel({ supplier: "little_emperors", id: "1", name: "Ritz Paris", countryCode: "France", address: "15 place Vendôme" })],
    existing: { canonicals: [], links: [] },
  });
  assert.equal(plan.canonicals[0]?.countryCode, "FR");
  assert.equal(plan.canonicals[0]?.address, "15 place Vendôme");
});

test("deux confirmations dans le rayon redeviennent à revoir", () => {
  const picked = chooseMatch([
    { id: "a", status: "confirmed" as const, score: 0.9 },
    { id: "b", status: "confirmed" as const, score: 1 },
  ]);
  assert.equal(picked?.status, "proposed");
  assert.equal(picked && "id" in picked ? picked.id : "", "b");
});

test("une paire sûre fait une fiche, un Little Emperors isolé aussi, pas les RateHawk", () => {
  const crillon = hotel({
    supplier: "little_emperors",
    id: "10",
    name: "Hôtel de Crillon",
    latitude: 48.8679,
    longitude: 2.3214,
  });
  const crillonRh = hotel({
    supplier: "ratehawk",
    id: "900",
    name: "Hotel de Crillon",
    latitude: 48.8681,
    longitude: 2.3216,
  });
  const bristol = hotel({ supplier: "little_emperors", id: "11", name: "Le Bristol", latitude: 48.871, longitude: 2.315 });
  const orphans = [
    hotel({ supplier: "ratehawk", id: "1", name: "Hôtel A" }),
    hotel({ supplier: "ratehawk", id: "2", name: "Hôtel B" }),
    hotel({ supplier: "ratehawk", id: "3", name: "Hôtel C" }),
  ];
  const plan = planCanonicalSeed({
    pairs: [pair({ hotelIdA: "10", hotelIdB: "900" }), pair({ hotelIdA: "11", hotelIdB: "2", status: "pending_review" })],
    hotels: [crillon, crillonRh, bristol, ...orphans],
    existing: { canonicals: [], links: [] },
  });
  assert.equal(plan.canonicals.length, 2);
  const crillonCard = plan.canonicals.find((row) => row.name === "Hôtel de Crillon");
  assert.ok(crillonCard);
  const crillonLinks = plan.links.filter((link) => link.canonicalId === crillonCard?.id);
  assert.deepEqual(
    crillonLinks.map((link) => link.provider).sort(),
    ["little_emperors", "ratehawk"]
  );
  assert.ok(crillonLinks.every((link) => link.status === "confirmed"));
  assert.equal(plan.links.some((link) => link.providerHotelId === "1"), false);
  assert.equal(plan.links.some((link) => link.providerHotelId === "2"), false);
  assert.equal(plan.links.some((link) => link.providerHotelId === "3"), false);
  assert.equal(plan.links.filter((link) => link.provider === "little_emperors" && link.providerHotelId === "11").length, 1);

  const again = planCanonicalSeed({
    pairs: [pair({ hotelIdA: "10", hotelIdB: "900" })],
    hotels: [crillon, crillonRh, bristol, ...orphans],
    existing: { canonicals: plan.canonicals, links: plan.links },
  });
  assert.equal(again.canonicals.length, 0);
  assert.equal(again.links.length, 0);
});

test("deux Little Emperors du même nom restent deux fiches", () => {
  const plan = planCanonicalSeed({
    pairs: [],
    hotels: [
      hotel({ supplier: "little_emperors", id: "10", name: "Ritz" }),
      hotel({ supplier: "little_emperors", id: "11", name: "Ritz" }),
    ],
    existing: { canonicals: [], links: [] },
  });
  assert.equal(plan.canonicals.length, 2);
  assert.notEqual(plan.canonicals[0]?.nameKey, plan.canonicals[1]?.nameKey);
});

test("Expedia se rattache à la fiche proche et ne crée pas la sienne", () => {
  const le = hotel({
    supplier: "little_emperors",
    id: "10",
    name: "Hôtel de Crillon",
    latitude: 48.8679,
    longitude: 2.3214,
  });
  const near = hotel({
    supplier: "expedia",
    id: "4242",
    name: "Hotel de Crillon",
    latitude: 48.868,
    longitude: 2.3215,
  });
  const far = hotel({
    supplier: "expedia",
    id: "77",
    name: "Plaza Athénée",
    city: "Lyon",
    latitude: 45.76,
    longitude: 4.84,
  });
  const seeded = planCanonicalSeed({
    pairs: [],
    hotels: [le],
    existing: { canonicals: [], links: [] },
  });
  const plan = planCanonicalSeed({
    pairs: [],
    hotels: [le, near, far],
    existing: { canonicals: seeded.canonicals, links: seeded.links },
  });
  assert.equal(plan.canonicals.length, 0);
  assert.equal(plan.links.length, 1);
  assert.equal(plan.links[0]?.provider, "expedia");
  assert.equal(plan.links[0]?.providerHotelId, "4242");
  assert.equal(plan.links[0]?.status, "confirmed");
  assert.equal(plan.links[0]?.canonicalId, seeded.canonicals[0]?.id);
});

test("un lien rejeté n’est pas réécrit", () => {
  const le = hotel({ supplier: "little_emperors", id: "10", name: "Ritz", latitude: 48.868, longitude: 2.328 });
  const rh = hotel({ supplier: "ratehawk", id: "900", name: "Ritz", latitude: 48.8681, longitude: 2.3281 });
  const plan = planCanonicalSeed({
    pairs: [pair({ hotelIdA: "10", hotelIdB: "900" })],
    hotels: [le, rh],
    existing: {
      canonicals: [],
      links: [
        {
          canonicalId: "canon:deja",
          provider: "ratehawk",
          providerHotelId: "900",
          providerName: "Ritz",
          confidence: 1,
          method: "manual",
          status: "rejected",
        },
      ],
    },
  });
  assert.equal(plan.links.some((link) => link.provider === "ratehawk"), false);
});

test("resolveCanonical crée à la volée, propose sans GPS, confirme avec le point", () => {
  const le = hotel({
    supplier: "little_emperors",
    id: "10",
    name: "Hôtel de Crillon",
    latitude: 48.8679,
    longitude: 2.3214,
  });
  const seeded = planCanonicalSeed({
    pairs: [],
    hotels: [le],
    existing: { canonicals: [], links: [] },
  });
  let memory: CanonicalMemory = { canonicals: seeded.canonicals, links: seeded.links, hotels: [le] };
  const missing = resolveCanonical("ratehawk", "1", memory);
  assert.equal(missing.resolution.ok, false);

  const doubtful = hotel({ supplier: "ratehawk", id: "901", name: "Hotel de Crillon" });
  const proposed = resolveCanonical("ratehawk", "901", memory, doubtful);
  assert.equal(proposed.resolution.ok, true);
  if (proposed.resolution.ok) {
    assert.equal(proposed.resolution.created, false);
    assert.equal(proposed.resolution.link.status, "proposed");
    assert.equal(proposed.resolution.canonical.id, seeded.canonicals[0]?.id);
  }
  assert.equal(proposed.memory.canonicals.length, 1);

  const sure = hotel({
    supplier: "ratehawk",
    id: "902",
    name: "Hotel de Crillon",
    latitude: 48.868,
    longitude: 2.3215,
  });
  const confirmed = resolveCanonical("ratehawk", "902", memory, sure);
  assert.equal(confirmed.resolution.ok, true);
  if (confirmed.resolution.ok) {
    assert.equal(confirmed.resolution.created, false);
    assert.equal(confirmed.resolution.link.status, "confirmed");
  }

  const alone = resolveCanonical("ratehawk", "903", empty(), hotel({ supplier: "ratehawk", id: "903", name: "Villa Isolée", city: "Nice" }));
  assert.equal(alone.resolution.ok, true);
  if (alone.resolution.ok) assert.equal(alone.resolution.created, true);
  const replay = resolveCanonical("ratehawk", "903", alone.memory);
  assert.equal(replay.resolution.ok, true);
  if (replay.resolution.ok && alone.resolution.ok) {
    assert.equal(replay.resolution.created, false);
    assert.equal(replay.resolution.canonical.id, alone.resolution.canonical.id);
  }
  assert.equal(replay.memory.canonicals.length, 1);

  memory = {
    canonicals: seeded.canonicals,
    links: [
      ...seeded.links,
      {
        canonicalId: seeded.canonicals[0]?.id || "",
        provider: "expedia",
        providerHotelId: "77",
        providerName: "Hôtel de Crillon",
        confidence: 0.4,
        method: "geo_name",
        status: "rejected",
      },
    ],
    hotels: [le],
  };
  const blocked = resolveCanonical("expedia", "77", memory, hotel({ supplier: "expedia", id: "77", name: "Hôtel de Crillon" }));
  assert.deepEqual(blocked.resolution, { ok: false, reason: "rejete" });
  assert.equal(blocked.memory.links.length, memory.links.length);
});

test("le script ne charge pas le catalogue RateHawk et n’entre pas dans le parcours client", () => {
  const job = readFileSync(join(root, "scripts/seed-canonical-hotels.ts"), "utf8");
  assert.match(job, /--ecrire/);
  assert.match(job, /\.in\("hid"/);
  assert.equal(job.includes("crm_hotel_links").valueOf() && job.includes("update("), false);
  assert.equal(job.includes("app/api/client"), false);
  const search = readFileSync(join(root, "app/api/client/hotels/search/route.ts"), "utf8");
  assert.equal(search.includes("hotel-providers/canonical"), false);
  assert.equal(search.includes("hotel-providers/rates"), false);
  assert.equal(search.includes("crm_hotels_canonical"), false);
});
