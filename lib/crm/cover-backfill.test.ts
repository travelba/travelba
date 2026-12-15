import assert from "node:assert/strict";
import test from "node:test";
import { COVER_BACKFILL_GAP_MS, generatedCoversForBooking, runCoverBackfill } from "./cover-backfill";

test("un dossier ne demande que les lieux sans photo de catalogue", () => {
  const abu = generatedCoversForBooking({
    booking: { destination: "Abu Dhabi", title: "Abu Dhabi", cover_image_path: null },
    places: ["Abu Dhabi"],
  });
  assert.deepEqual(
    abu.map((job) => job.id),
    ["photo-city-abu-dhabi"]
  );
  assert.equal(abu[0]?.kind, "city");

  const paris = generatedCoversForBooking({
    booking: { destination: "Paris", title: "Paris", cover_image_path: null },
    places: ["Paris"],
  });
  assert.deepEqual(paris, []);

  const seychelles = generatedCoversForBooking({
    booking: { destination: "Seychelles", title: "Seychelles", cover_image_path: null },
    places: ["Seychelles"],
  });
  assert.deepEqual(
    seychelles.map((job) => job.id),
    ["photo-city-seychelles", "photo-country-sc"]
  );
  assert.equal(seychelles[1]?.kind, "country");
});

test("le rattrapage saute le cache, espace les appels et s’arrête si le modèle refuse", async () => {
  const jobs = [
    { id: "photo-city-a", place: "A", country: "", kind: "city" as const },
    { id: "photo-city-b", place: "B", country: "", kind: "city" as const },
    { id: "photo-country-c", place: "C", country: "", kind: "country" as const },
  ];
  const sleeps: number[] = [];
  const cached = await runCoverBackfill(jobs, {
    cached: async (id) => id.endsWith("a"),
    generate: async () => true,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    gapMs: COVER_BACKFILL_GAP_MS,
  });
  assert.deepEqual(cached.generated, ["photo-city-b", "photo-country-c"]);
  assert.equal(cached.pending, 2);
  assert.deepEqual(sleeps, [COVER_BACKFILL_GAP_MS]);

  const limited = await runCoverBackfill(jobs, {
    limit: 1,
    cached: async () => false,
    generate: async () => true,
    sleep: async () => {
      throw new Error("pas de second appel");
    },
  });
  assert.deepEqual(limited.generated, ["photo-city-a"]);
  assert.equal(limited.remaining, 2);

  const stopped = await runCoverBackfill(jobs, {
    cached: async () => false,
    generate: async () => "stop",
    sleep: async () => {
      throw new Error("le lot s’arrête");
    },
  });
  assert.equal(stopped.stopped, true);
  assert.deepEqual(stopped.failed, ["photo-city-a"]);
  assert.equal(stopped.remaining, 2);
});
