import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EtgCall } from "./ratehawk/client";
import type { RatehawkConfig } from "./ratehawk/config";
import {
  CONTENT_SELECTION,
  cursorFor,
  fillMissingCoordinates,
  hotelContentHash,
  hotelRecord,
  hotelsToWrite,
  planCoordinateBackfill,
  PRODUCTION_HOTELS_PER_RUN,
  PRODUCTION_SYNC_CHUNK,
  productionCountries,
  syncRatehawkContent,
  TIMEOUT_PAUSE_MS,
  type ContentCursor,
} from "./ratehawk/content";
import { runRatehawkLookup, parseRatehawkLookup } from "./ratehawk/lookup";

const base = {
  baseUrl: "https://api.ratehawk.com",
  keyId: "key",
  apiKey: "secret",
  proxy: null,
  paymentType: "deposit",
  priceIncreasePercent: 10,
  marginPercent: 12,
  searchTimeoutSeconds: 30,
  prebookTimeoutMs: 60_000,
  bookingCutoffSeconds: 180,
  orderInfoDelaySeconds: 60,
  currency: "EUR",
  agencyEmail: "agence@travelba.fr",
  agencyPhone: "12345",
  webhookToken: "",
} as const;

const production = { ...base, environment: "production", language: "fr" } satisfies RatehawkConfig;
const sandbox = { ...base, environment: "sandbox", baseUrl: "https://api-sandbox.ratehawk.com", language: "en" } satisfies RatehawkConfig;

function call(data: unknown, httpStatus = 200): EtgCall {
  return { httpStatus, status: httpStatus === 200 ? "ok" : "error", error: httpStatus === 200 ? null : "unexpected_method", data, durationMs: 1 };
}

function fakeDb(initial: ContentCursor | null) {
  const state: { sync: Record<string, unknown> | null; hotels: Map<number, Record<string, unknown>>; regions: number } = {
    sync: initial ? { id: "content", cursor: initial } : null,
    hotels: new Map(),
    regions: 0,
  };
  const db = {
    from(table: string) {
      return {
        select() {
          return {
            eq() {
              return { maybeSingle: async () => ({ data: state.sync, error: null }) };
            },
          };
        },
        async upsert(rows: unknown) {
          const list = (Array.isArray(rows) ? rows : [rows]) as Record<string, unknown>[];
          if (table === "crm_ratehawk_sync") state.sync = { ...(state.sync || {}), ...list[0] };
          if (table === "crm_ratehawk_hotels") for (const row of list) state.hotels.set(Number(row.hid), row);
          if (table === "crm_ratehawk_regions") state.regions += list.length;
          return { error: null };
        },
      };
    },
  };
  return { db: db as unknown as SupabaseClient, state };
}

const photos = Array.from({ length: 30 }, (_, index) => `https://cdn.worldota.net/t/{size}/content/photo-${index}.jpeg`);

const content = (hids: number[]) =>
  call(
    hids.map((hid) => ({
      hid,
      name: `Hôtel réel ${hid}`,
      address: "1 rue de Paris",
      star_rating: hid === 8_000_003 ? 2 : hid >= 8_000_000 && hid < 9_000_000 ? 3 : 5,
      region: { id: 2734, country_code: "FR" },
      images: photos,
      email: "hotel@example.com",
      description_struct: [{ title: "Lieu", paragraphs: ["Au pied des pistes."] }],
      room_groups: [{ name: "Double", rg_ext: { class: 3 }, images: photos, images_ext: photos, room_amenities: ["ski"] }],
    }))
  );

test("productionCountries met la France d’abord puis tous les pays", () => {
  const ids = productionCountries({
    country: [
      { value: "107", desc: "Italy" },
      { value: "59", desc: "France" },
      { value: "1", desc: "Afghanistan" },
      { value: "17", desc: "Austria" },
    ],
  });
  assert.deepEqual(ids, [59, 1, 17, 107]);
  assert.deepEqual(productionCountries(null), [59]);
});

test("la fiche stockée garde douze photos et les textes lus par l’écran", () => {
  const row = hotelRecord(
    {
      hid: 10,
      name: "Alpina",
      address: "Piste",
      star_rating: 4,
      images: photos,
      images_ext: photos.map((url) => ({ url })),
      email: "hotel@example.com",
      description_struct: [{ title: "Lieu", paragraphs: ["Au pied des pistes."] }],
      room_groups: [{ name: "Double", rg_ext: { class: 3 }, images: photos, images_ext: photos, room_amenities: ["ski"] }],
    },
    "fr"
  );
  assert.ok(row);
  assert.equal(row.images.length, 12);
  assert.equal(row.star_rating, 4);
  const raw = row.raw as { email?: string; images_ext: unknown[]; description_struct: unknown };
  assert.equal(raw.email, undefined);
  assert.equal(raw.images_ext.length, 12);
  assert.ok(Array.isArray(raw.description_struct));
  assert.equal((row.room_groups as { images: unknown[] }[])[0].images.length, 4);
});

test("le rattrapage copie le JSON et ne relit que les fiches sans point", async () => {
  const updates: { hid: number; patch: Record<string, unknown> }[] = [];
  const calls: number[][] = [];
  const rows = [
    { hid: 1, raw: { latitude: 48.86, longitude: 2.33 } },
    { hid: 2, raw: { name: "Sans point" } },
    { hid: 3, raw: { coord_absent: true, latitude: 1, longitude: 2 } },
  ];
  const db = {
    from() {
      return {
        select() {
          return {
            is() {
              return {
                eq() {
                  return {
                    order() {
                      return { limit: async () => ({ data: rows, error: null }) };
                    },
                  };
                },
              };
            },
          };
        },
        update(patch: Record<string, unknown>) {
          return {
            eq: async (_column: string, hid: number) => {
              updates.push({ hid, patch });
              return { error: null };
            },
            in: async (_column: string, ids: number[]) => {
              for (const hid of ids) updates.push({ hid, patch });
              return { error: null };
            },
          };
        },
        upsert: async () => ({ error: null }),
      };
    },
  };
  const plan = planCoordinateBackfill(rows);
  assert.deepEqual(plan.copied.map((row) => row.hid), [1]);
  assert.deepEqual(plan.read, [2]);
  const result = await fillMissingCoordinates(
    db as never,
    async (path, body) => {
      calls.push([...(body as { hids: number[] }).hids]);
      assert.equal(path, "/api/content/v1/hotel_content_by_ids/");
      return call({ hotels: [{ hid: 2, name: "Deux", latitude: 45.1, longitude: 6.2, images: [] }] });
    },
    production,
    5_000
  );
  assert.equal(result.copied, 1);
  assert.equal(result.read, 1);
  assert.equal(result.absent, 0);
  assert.deepEqual(calls, [[2]]);
  assert.equal(updates.find((row) => row.hid === 1)?.patch.latitude, 48.86);
  assert.equal(updates.some((row) => row.hid === 3), false);
});

test("une fiche sans point chez ETG est marquée et n’est pas relue", async () => {
  const updates: { hid: number; patch: Record<string, unknown> }[] = [];
  const db = {
    from() {
      return {
        select() {
          return {
            is() {
              return {
                eq() {
                  return {
                    order() {
                      return { limit: async () => ({ data: [{ hid: 8, raw: { name: "Sans point" } }], error: null }) };
                    },
                  };
                },
              };
            },
          };
        },
        update(patch: Record<string, unknown>) {
          return {
            eq: async (_column: string, hid: number) => {
              updates.push({ hid, patch });
              return { error: null };
            },
            in: async (_column: string, ids: number[]) => {
              for (const hid of ids) updates.push({ hid, patch });
              return { error: null };
            },
          };
        },
        upsert: async () => ({ error: null }),
      };
    },
  };
  const result = await fillMissingCoordinates(
    db as never,
    async () => call({ hotels: [{ hid: 8, name: "Sans point" }] }),
    production,
    5_000
  );
  assert.equal(result.read, 0);
  assert.equal(result.absent, 1);
  assert.equal(updates.find((row) => row.hid === 8)?.patch.coord_absent, true);
  assert.equal("raw" in (updates.find((row) => row.hid === 8)?.patch || {}), false);
});

test("la fiche stockée garde le point GPS quand ETG l’envoie", () => {
  const row = hotelRecord({ hid: 11, name: "Alpina", latitude: 45.923, longitude: 6.869, images: [] }, "fr");
  assert.ok(row);
  const raw = row.raw as { latitude?: number; longitude?: number };
  assert.equal(raw.latitude, 45.923);
  assert.equal(raw.longitude, 6.869);
  assert.equal(row.latitude, 45.923);
  assert.equal(row.longitude, 6.869);
  const bare = hotelRecord({ hid: 12, name: "Sans point" }, "fr");
  assert.equal((bare?.raw as { latitude?: number }).latitude, undefined);
});

test("un curseur du bac à sable ne sert pas en production", () => {
  assert.deepEqual(cursorFor({ countries: [59, 189, 201], country_index: 1 }, "production"), { environment: "production" });
  assert.equal(cursorFor({ countries: [59, 189, 201], country_index: 1 }, "sandbox").country_index, 1);
  assert.equal(cursorFor({ environment: "production", selection: CONTENT_SELECTION, country_index: 2, hid_offset: 12 }, "production").hid_offset, 12);
});

test("un curseur d’une autre sélection reprend les régions et recommence les hôtels", () => {
  const cursor = cursorFor(
    {
      environment: "production",
      countries: [59],
      country_index: 3,
      hid_offset: 500,
      updated_since: "2026-11-01 00:00:00",
      regions_offset: 40,
      regions_done_at: "2026-11-20T00:00:00.000Z",
    },
    "production"
  );
  assert.equal(cursor.selection, CONTENT_SELECTION);
  assert.equal(cursor.lane, "stars");
  assert.equal(cursor.hid_offset, 0);
  assert.equal(cursor.country_index, 0);
  assert.equal(cursor.countries, undefined);
  assert.equal(cursor.updated_since, undefined);
  assert.equal(cursor.regions_offset, 40);
  assert.equal(cursor.regions_done_at, "2026-11-20T00:00:00.000Z");
});

test("production : filter_values en GET, pays réels, reprise par offset, pas d’hôtel de test", async () => {
  const { db, state } = fakeDb({ countries: [59, 189, 201], country_index: 1, updated_since: "2026-11-26 03:10:26" });
  const france = Array.from({ length: 4_500 }, (_, i) => 4_500 - i);
  const gets: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  const deps = {
    get: async (path: string) => {
      gets.push(path);
      return call({ country: [{ value: "59", desc: "France" }, { value: "107", desc: "Italy" }] });
    },
    post: async (path: string, body: unknown) => {
      const sent = body as Record<string, unknown>;
      if (path === "/api/content/v1/hotel_ids_by_filter/") {
        bodies.push(sent);
        const country = (sent.country as number[])[0];
        const ski = Array.isArray(sent.serp_filter) && (sent.serp_filter as string[]).includes("has_ski");
        if (ski) return call({ hids: country === 59 ? [8_000_001, 8_000_002, 8_000_003] : [] });
        return call({ hids: country === 59 ? france : [9_000_001] });
      }
      if (path === "/api/content/v1/hotel_content_by_ids/") {
        assert.equal(sent.language, "fr");
        assert.ok((sent.hids as number[]).length <= PRODUCTION_SYNC_CHUNK);
        assert.ok((sent.hids as number[]).length > 0);
        return content(sent.hids as number[]);
      }
      if (path === "/api/b2b/v3/hotel/region/dump/") return call({});
      throw new Error(path);
    },
    download: async () => {
      throw new Error("download");
    },
    now: () => 1_000,
    sleep: async () => {},
  };
  const first = await syncRatehawkContent(db, production, deps);
  assert.equal(first.ok, true);
  assert.deepEqual(gets, ["/api/content/v1/filter_values"]);
  assert.equal(first.hotels, PRODUCTION_HOTELS_PER_RUN);
  assert.equal(first.examined, PRODUCTION_HOTELS_PER_RUN);
  assert.deepEqual(first.certification, []);
  assert.deepEqual(bodies[0].star_rating, [4, 5]);
  assert.equal(bodies[0].preferable, undefined);
  assert.equal(bodies[0].serp_filter, undefined);
  assert.equal(bodies[0].updated_since, undefined);
  assert.ok(state.hotels.has(1) && state.hotels.has(PRODUCTION_HOTELS_PER_RUN) && !state.hotels.has(PRODUCTION_HOTELS_PER_RUN + 1));
  assert.equal((state.hotels.get(1)?.images as unknown[]).length, 12);
  assert.equal((state.hotels.get(1)?.raw as { email?: string }).email, undefined);
  assert.ok(!state.hotels.has(10004834) && !state.hotels.has(8819557));
  const cursor = state.sync?.cursor as ContentCursor;
  assert.equal(cursor.environment, "production");
  assert.equal(cursor.selection, CONTENT_SELECTION);
  assert.equal(cursor.lane, "stars");
  assert.deepEqual(cursor.countries, [59, 107]);
  assert.equal(cursor.country_index, 0);
  assert.equal(cursor.hid_offset, PRODUCTION_HOTELS_PER_RUN);

  let wrapped = cursor;
  for (let pass = 0; pass < 20 && wrapped.updated_since == null; pass += 1) {
    const next = await syncRatehawkContent(db, production, deps);
    assert.equal(next.ok, true);
    wrapped = state.sync?.cursor as ContentCursor;
  }
  assert.equal(gets.length, 1);
  // France 4–5, puis 3 étoiles ski (le 2 étoiles est écarté), puis l’Italie, puis fin de cycle.
  assert.equal(state.hotels.size, 4_503);
  assert.equal(state.hotels.get(8_000_001)?.star_rating, 3);
  assert.equal(state.hotels.has(8_000_003), false);
  const skiBodies = bodies.filter((body) => Array.isArray(body.serp_filter));
  assert.deepEqual(
    skiBodies.map((body) => (body.country as number[])[0]),
    [59, 107]
  );
  assert.deepEqual(skiBodies[0].star_rating, [3]);
  assert.deepEqual(skiBodies[0].serp_filter, ["has_ski"]);
  assert.equal(wrapped.country_index, 0);
  assert.equal(wrapped.lane, "stars");
  assert.equal(wrapped.countries, undefined);
  assert.equal(wrapped.updated_since, "1970-01-01 00:00:01");

  bodies.length = 0;
  const third = await syncRatehawkContent(db, production, deps);
  assert.equal(third.ok, true);
  assert.equal(gets.length, 2);
  assert.deepEqual(bodies[0].star_rating, [4, 5]);
  assert.equal(bodies[0].updated_since, "1970-01-01 00:00:01");
});

test("une erreur ETG garde l’avancée et renvoie ok false", async () => {
  const { db, state } = fakeDb({ environment: "production", countries: [59], country_index: 0, hid_offset: 0 });
  const result = await syncRatehawkContent(db, production, {
    get: async () => call({}),
    post: async (path) => (path === "/api/content/v1/hotel_ids_by_filter/" ? call(null, 429) : content([])),
    now: () => 1_000,
  });
  assert.equal(result.ok, false);
  assert.match(result.error || "", /hotel_ids_by_filter/);
  assert.equal((state.sync?.cursor as ContentCursor).hid_offset, 0);
});

test("bac à sable : pays 59, 189, 201, 40 hôtels, hôtels de certification", async () => {
  const { db, state } = fakeDb(null);
  let gets = 0;
  const result = await syncRatehawkContent(db, sandbox, {
    get: async () => {
      gets += 1;
      return call({});
    },
    post: async (path, body) => {
      const sent = body as Record<string, unknown>;
      if (path === "/api/content/v1/hotel_ids_by_filter/") {
        assert.equal(sent.preferable, undefined);
        assert.equal(sent.star_rating, undefined);
        assert.equal(sent.serp_filter, undefined);
        return call({ hids: Array.from({ length: 100 }, (_, i) => i + 1) });
      }
      if (path === "/api/content/v1/hotel_content_by_ids/") return content(sent.hids as number[]);
      return call({});
    },
    now: () => 1_000,
  });
  assert.equal(result.ok, true);
  assert.equal(gets, 0);
  assert.ok(result.certification.length > 0);
  const cursor = state.sync?.cursor as ContentCursor;
  assert.deepEqual(cursor.countries, [59, 189, 201]);
  assert.ok(result.hotels <= 40 + result.certification.length);
});

test("la recherche du connecteur complète les hôtels affichés avant de les lire", async () => {
  const order: string[] = [];
  let filled: number[] = [];
  const today = new Date("2026-11-11T12:00:00Z");
  const query = parseRatehawkLookup({ region_id: 2734, arrivee: "2026-12-10", depart: "2026-12-11", recherche: [{ adultes: 2 }] }, today);
  const result = await runRatehawkLookup(query, {
    config: production,
    searchRegion: async () => ({
      call: call({}),
      hotels: Array.from({ length: 10 }, (_, i) => ({ hid: i + 1, name: "", address: null, star_rating: null, region_id: 2734, rates: [], images: [] })),
    }),
    fillStatic: async (hids) => {
      order.push("fill");
      filled = hids;
    },
    loadStatic: async () => {
      order.push("load");
      return [];
    },
  });
  assert.deepEqual(order, ["fill", "load"]);
  assert.deepEqual(filled, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(result.marge, 12);
});

test("une fiche identique n’est pas réécrite, un texte changé l’est", () => {
  const row = hotelRecord({ hid: 10, name: "Alpina", address: "Piste", star_rating: 4, images: [] }, "fr");
  assert.ok(row);
  const stored = { ...row, updated_at: "2026-12-01T00:00:00.000Z" };
  const same = { ...row, updated_at: "2026-12-09T00:00:00.000Z" };
  assert.equal(hotelContentHash(stored), hotelContentHash(same));
  assert.deepEqual(hotelsToWrite([stored], [same]), []);
  const renamed = { ...row, name: "Alpina Palace" };
  assert.equal(hotelsToWrite([stored], [renamed]).length, 1);
  assert.equal(hotelsToWrite([], [row]).length, 1);
});

test("un timeout suspend le passage suivant, puis le curseur reprend", async () => {
  const { db, state } = fakeDb({
    environment: "production",
    selection: CONTENT_SELECTION,
    countries: [59],
    country_index: 0,
    hid_offset: 0,
    lane: "stars",
  });
  const now = { t: 1_000 };
  let posts = 0;
  const fail = await syncRatehawkContent(db, production, {
    post: async (path) => {
      posts += 1;
      if (path.includes("hotel_content_by_ids")) throw new Error("canceling statement due to statement timeout");
      return call({ hids: [1, 2, 3] });
    },
    now: () => now.t,
    sleep: async () => {},
  });
  assert.equal(fail.ok, false);
  assert.match(fail.error || "", /timeout/);
  const cursor = state.sync?.cursor as ContentCursor;
  assert.equal(Date.parse(cursor.pause_until || "") - now.t, TIMEOUT_PAUSE_MS);
  posts = 0;
  const skipped = await syncRatehawkContent(db, production, {
    post: async () => {
      posts += 1;
      return call({ hids: [] });
    },
    now: () => now.t,
    sleep: async () => {},
  });
  assert.equal(skipped.ok, true);
  assert.equal("skipped" in skipped && skipped.skipped, true);
  assert.equal(posts, 0);
  now.t = Date.parse(cursor.pause_until || "") + 1_000;
  const again = await syncRatehawkContent(db, production, {
    post: async (path) => {
      posts += 1;
      if (path.includes("hotel_ids_by_filter")) return call({ hids: [] });
      return call({});
    },
    now: () => now.t,
    sleep: async () => {},
  });
  assert.equal(again.ok, true);
  assert.ok(posts > 0);
  assert.equal((state.sync?.cursor as ContentCursor).pause_until, undefined);
});
