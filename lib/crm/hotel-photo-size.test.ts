import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  hotelPhotoGapReason,
  hotelPhotoIsLargeEnough,
  hotelPhotoPixelSize,
  HOTEL_PHOTO_MIN_HEIGHT,
  HOTEL_PHOTO_MIN_WIDTH,
  storeHotelPhotos,
} from "./hotel-profile";

function png(width: number, height: number) {
  const bytes = new Uint8Array(32);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52], 0);
  bytes[16] = (width >>> 24) & 255;
  bytes[17] = (width >>> 16) & 255;
  bytes[18] = (width >>> 8) & 255;
  bytes[19] = width & 255;
  bytes[20] = (height >>> 24) & 255;
  bytes[21] = (height >>> 16) & 255;
  bytes[22] = (height >>> 8) & 255;
  bytes[23] = height & 255;
  return bytes;
}

test("une photo d’hôtel sous 1000 × 600 est refusée", () => {
  const small = png(640, 240);
  const large = png(HOTEL_PHOTO_MIN_WIDTH, HOTEL_PHOTO_MIN_HEIGHT);
  assert.deepEqual(hotelPhotoPixelSize(small), { width: 640, height: 240 });
  assert.equal(hotelPhotoIsLargeEnough(small), false);
  assert.equal(hotelPhotoIsLargeEnough(png(999, 800)), false);
  assert.equal(hotelPhotoIsLargeEnough(png(1200, 599)), false);
  assert.equal(hotelPhotoIsLargeEnough(large), true);
  assert.equal(hotelPhotoIsLargeEnough(png(1600, 900)), true);
});

test("la recherche passe à l’image suivante quand la première est trop petite", async () => {
  const uploads: string[] = [];
  const admin = {
    storage: {
      from() {
        return {
          upload: async (path: string) => {
            uploads.push(path);
            return { error: null };
          },
        };
      },
    },
  };
  const files = new Map<string, Uint8Array>([
    ["https://hotel.example/small.png", png(640, 240)],
    ["https://hotel.example/large.png", png(1400, 900)],
  ]);
  const fetchImpl = async (url: string) => {
    const bytes = files.get(url);
    if (!bytes) return { ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
    return {
      ok: true,
      status: 200,
      headers: { get: () => String(bytes.byteLength) },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
  };
  const stored = await storeHotelPhotos(
    [
      { url: "https://hotel.example/small.png", caption: "petite" },
      { url: "https://hotel.example/large.png", caption: "grande" },
    ],
    "dan-carmel",
    "haifa",
    {
      admin: admin as unknown as SupabaseClient,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      supabaseUrl: "https://example.supabase.co",
    }
  );
  assert.equal(stored.length, 1);
  assert.equal(stored[0]?.caption, "grande");
  assert.equal(uploads.length, 1);
  assert.equal(JSON.stringify(stored).includes("small"), false);
});

test("une photo RateHawk 640x400 est retéléchargée en haute résolution", async () => {
  const uploads: string[] = [];
  const fetched: string[] = [];
  const admin = {
    storage: {
      from() {
        return {
          upload: async (path: string) => {
            uploads.push(path);
            return { error: null };
          },
        };
      },
    },
  };
  const storedUrl = "https://cdn.worldota.net/t/640x400/content/cabo.jpeg";
  const files = new Map<string, Uint8Array>([
    ["https://cdn.worldota.net/t/1920x1080/content/cabo.jpeg", png(1611, 1080)],
    ["https://cdn.worldota.net/t/1024x768/content/cabo.jpeg", png(1024, 686)],
    [storedUrl, png(640, 400)],
  ]);
  const fetchImpl = async (url: string) => {
    fetched.push(url);
    const bytes = files.get(url);
    if (!bytes) return { ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
    return {
      ok: true,
      status: 200,
      headers: { get: () => String(bytes.byteLength) },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
  };
  const stored = await storeHotelPhotos(
    [{ url: storedUrl, caption: "façade", source: "fournisseur" }],
    "banyan-tree-cabo-marques",
    "acapulco",
    {
      admin: admin as unknown as SupabaseClient,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      supabaseUrl: "https://example.supabase.co",
    }
  );
  assert.equal(stored.length, 1);
  assert.equal(fetched[0], "https://cdn.worldota.net/t/1920x1080/content/cabo.jpeg");
  assert.equal(fetched.includes(storedUrl), false);
  assert.equal(uploads.length, 1);
});

test("si la haute résolution RateHawk échoue, la taille suivante est essayée", async () => {
  const uploads: string[] = [];
  const fetched: string[] = [];
  const admin = {
    storage: {
      from() {
        return {
          upload: async (path: string) => {
            uploads.push(path);
            return { error: null };
          },
        };
      },
    },
  };
  const storedUrl = "https://cdn.worldota.net/t/640x400/content/cabo.jpeg";
  const fetchImpl = async (url: string) => {
    fetched.push(url);
    if (url.includes("/t/1920x1080/")) {
      return { ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
    }
    const bytes = url.includes("/t/1024x768/") ? png(1024, 686) : png(640, 400);
    return {
      ok: true,
      status: 200,
      headers: { get: () => String(bytes.byteLength) },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
  };
  const stored = await storeHotelPhotos(
    [{ url: storedUrl, caption: "façade" }],
    "banyan-tree-cabo-marques",
    "acapulco",
    {
      admin: admin as unknown as SupabaseClient,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      supabaseUrl: "https://example.supabase.co",
    }
  );
  assert.equal(stored.length, 1);
  assert.deepEqual(fetched, [
    "https://cdn.worldota.net/t/1920x1080/content/cabo.jpeg",
    "https://cdn.worldota.net/t/1024x768/content/cabo.jpeg",
  ]);
});

test("le message d’absence de photo n’affirme pas que l’hôtel est hors catalogue", () => {
  const withSite = hotelPhotoGapReason({ photos: [], website: "https://www.banyantree.com/" });
  const withoutSite = hotelPhotoGapReason({ photos: [], website: null });
  assert.match(withSite, /Aucune photo/);
  assert.match(withSite, /catalogue ou le site officiel/);
  assert.equal(withSite.includes("n’est pas au catalogue"), false);
  assert.equal(withSite.includes("n’en a pas fourni"), false);
  assert.match(withoutSite, /site officiel/);
  assert.equal(withoutSite.includes("n’est pas au catalogue"), false);
  assert.equal(
    hotelPhotoGapReason({
      photos: [{ url: "https://proj.supabase.co/storage/v1/object/public/hotel-photos/cabo/a.jpg" }],
      website: "https://www.banyantree.com/",
    }),
    ""
  );
});
