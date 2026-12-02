import assert from "node:assert/strict";
import test from "node:test";
import { LittleEmperorsError } from "./little-emperors";
import { fillMissingLeCoordinates, LE_COORD_GAP_MS, LE_COORD_PER_RUN } from "./le-hotel-coords";

test("un passage lit 55 fiches, avec une seconde entre chaque appel", () => {
  assert.equal(LE_COORD_PER_RUN, 55);
  assert.equal(LE_COORD_GAP_MS, 1_000);
  assert.ok(LE_COORD_PER_RUN >= 50 && LE_COORD_PER_RUN <= 60);
});

test("une fiche sans point est marquée, un 429 arrête sans la marquer", async () => {
  const reads: number[] = [];
  const written: number[] = [];
  const absent: number[] = [];
  const waits: number[] = [];
  const result = await fillMissingLeCoordinates({
    gapMs: 1_000,
    sleep: async (ms) => {
      waits.push(ms);
    },
    listIds: async () => [10, 11, 12, 13],
    read: async (id) => {
      reads.push(id);
      if (id === 10) return { latitude: 48.86, longitude: 2.33 };
      if (id === 11) return { name: "Sans point" };
      if (id === 12) throw new LittleEmperorsError("trop de lectures", 429, "upstream");
      return { latitude: 1, longitude: 2 };
    },
    write: async (id) => {
      written.push(id);
    },
    markAbsent: async (id) => {
      absent.push(id);
    },
  });
  assert.deepEqual(reads, [10, 11, 12]);
  assert.deepEqual(written, [10]);
  assert.deepEqual(absent, [11]);
  assert.deepEqual(waits, [1_000, 1_000]);
  assert.equal(result.stopped, "rate_limit");
  assert.equal(result.done, false);
  assert.equal(result.written, 1);
  assert.equal(result.absent, 1);
});

test("une fiche introuvable est marquée, et une liste vide termine le rattrapage", async () => {
  const absent: number[] = [];
  const missing = await fillMissingLeCoordinates({
    gapMs: 0,
    listIds: async () => [7],
    read: async () => {
      throw new LittleEmperorsError("introuvable", 404, "upstream");
    },
    write: async () => {
      throw new Error("ne doit pas écrire");
    },
    markAbsent: async (id) => {
      absent.push(id);
    },
  });
  assert.deepEqual(absent, [7]);
  assert.equal(missing.absent, 1);
  assert.equal(missing.stopped, null);
  const done = await fillMissingLeCoordinates({
    listIds: async () => [],
    read: async () => {
      throw new Error("ne doit pas lire");
    },
  });
  assert.equal(done.done, true);
  assert.equal(done.written, 0);
});

test("le rattrapage accéléré : 250 fiches, 2 lectures par seconde, arrêt avant la fin de la fonction", async () => {
  const { LE_COORD_BOOST_BUDGET_MS, LE_COORD_BOOST_GAP_MS, LE_COORD_BOOST_PER_RUN } = await import("./le-hotel-coords");
  assert.equal(LE_COORD_BOOST_PER_RUN, 250);
  assert.equal(LE_COORD_BOOST_GAP_MS, 500);
  assert.ok(LE_COORD_BOOST_BUDGET_MS < 300_000);
  const reads: number[] = [];
  const result = await fillMissingLeCoordinates({
    gapMs: 0,
    budgetMs: 0,
    listIds: async () => [1, 2, 3],
    read: async (id) => {
      reads.push(id);
      return { latitude: 1, longitude: 2 };
    },
    write: async () => undefined,
    markAbsent: async () => undefined,
  });
  assert.deepEqual(reads, []);
  assert.equal(result.stopped, null);
  assert.equal(result.done, false);
});
