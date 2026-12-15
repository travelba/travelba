import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generatedCityCoverJobs, generatedCityCoverSpec, generatedCountryCoverId } from "./cover-catalog";
import {
  COVER_FAILURE_TTL_MS,
  COVER_IMAGE_SIZE,
  catalogCachePath,
  cityCoverAuthFailed,
  coverFailureActive,
  coverGeneratePrompt,
  coverImageModelIds,
  coverImageModels,
  coverImageSizes,
  coverScene,
  coverRetouchPrompt,
  coverSizeRejected,
  generateCityCoverBytes,
  isCatalogPhotoId,
  noteCoverFailure,
  retouchCachePath,
  retouchCoverBytes,
} from "./cover-retouch";

describe("cover retouch", () => {
  it("verrouille le lieu et refuse un autre visage ou une autre ville", () => {
    const prompt = coverRetouchPrompt("Avoriaz");
    assert.match(prompt, /Avoriaz/);
    assert.match(prompt, /another city/i);
    assert.match(prompt, /close-up faces/i);
    assert.match(prompt, /No text/i);
  });

  it("réessaie une fois puis abandonne", async () => {
    let calls = 0;
    const out = await retouchCoverBytes(Buffer.from("img"), "Marrakech", async () => {
      calls += 1;
      throw new Error("down");
    });
    assert.equal(out, null);
    assert.equal(calls, 2);
  });

  it("ne relance pas si le premier essai réussit", async () => {
    let calls = 0;
    const out = await retouchCoverBytes(Buffer.from("img"), "Marrakech", async () => {
      calls += 1;
      return Buffer.from("ok");
    });
    assert.equal(calls, 1);
    assert.equal(out?.toString(), "ok");
  });

  it("ne régénère pas une ville qui a déjà sa photo", () => {
    const jobs = generatedCityCoverJobs();
    assert.ok(jobs.some((job) => job.id === "photo-city-bordeaux" && job.place === "Bordeaux"));
    assert.equal(jobs.some((job) => job.place === "Paris"), false);
    assert.equal(jobs.some((job) => job.place === "Antibes"), false);
    assert.equal(new Set(jobs.map((job) => job.id)).size, jobs.length);
    assert.equal(cityCoverAuthFailed("Incorrect API key provided"), true);
    assert.equal(cityCoverAuthFailed("timeout"), false);
  });

  it("invente Bordeaux, pas Paris", () => {
    const prompt = coverGeneratePrompt("Bordeaux", "France");
    assert.match(prompt, /Bordeaux, France/);
    assert.match(prompt, /Eiffel Tower/);
    assert.match(prompt, /unless the place is Paris/);
    assert.equal(coverScene("Bordeaux"), "place");
    assert.doesNotMatch(prompt, /alpine ski resort/);
  });

  it("photographié Valmorel en station de ski l’hiver", () => {
    assert.equal(coverScene("Valmorel"), "ski");
    assert.equal(coverScene("Les Sybelles", { state: "Savoie", type: "village" }), "ski");
    assert.equal(coverScene("Lyon", { state: "Auvergne-Rhône-Alpes", type: "city" }), "place");
    const prompt = coverGeneratePrompt("Valmorel", "France");
    assert.match(prompt, /Valmorel, France/);
    assert.match(prompt, /alpine ski resort/);
    assert.match(prompt, /snow-covered mountains/);
    assert.match(prompt, /wooden chalets/);
    assert.match(prompt, /Eiffel Tower/);
  });

  it("réessaie la génération une fois puis abandonne", async () => {
    let calls = 0;
    const out = await generateCityCoverBytes("Bordeaux", "France", async () => {
      calls += 1;
      throw new Error("down");
    });
    assert.equal(out, null);
    assert.equal(calls, 2);
  });

  it("appelle gpt-image-2, présent sur la passerelle, puis un repli du même catalogue", () => {
    const previousModels = process.env.COVER_IMAGE_MODELS;
    delete process.env.COVER_IMAGE_MODELS;
    let ids: string[] = [];
    try {
      ids = coverImageModelIds();
    } finally {
      if (previousModels === undefined) delete process.env.COVER_IMAGE_MODELS;
      else process.env.COVER_IMAGE_MODELS = previousModels;
    }
    assert.deepEqual(ids, ["gpt-image-2", "gpt-image-2.5-flare"]);
    assert.equal(ids.includes("gpt-image-1"), false);
    assert.equal(ids.includes("gpt-image-1.5"), false);
    assert.equal(ids.includes("gpt-image-1-mini"), false);
    assert.deepEqual(coverImageModelIds("openai/gpt-image-2, gpt-image-2.5-flare, ../x"), [
      "gpt-image-2",
      "gpt-image-2.5-flare",
    ]);
    assert.deepEqual(coverImageModelIds(" , "), ids);

    const [width, height] = COVER_IMAGE_SIZE.split("x").map((part) => Number(part));
    assert.equal(coverImageSizes()[0], "1536x1024");
    assert.equal(width % 16, 0);
    assert.equal(height % 16, 0);
    assert.equal(coverSizeRejected("Invalid size 1536x1024"), true);
    assert.equal(coverSizeRejected("Model 'openai/gpt-image-1.5' not found"), false);

    const previous = {
      VERCEL: process.env.VERCEL,
      AI_GATEWAY_API_KEY: process.env.AI_GATEWAY_API_KEY,
      VERCEL_OIDC_TOKEN: process.env.VERCEL_OIDC_TOKEN,
    };
    try {
      process.env.VERCEL = "1";
      delete process.env.AI_GATEWAY_API_KEY;
      delete process.env.VERCEL_OIDC_TOKEN;
      const labels = coverImageModels({ ids }).map((item) => item.label);
      assert.ok(labels.includes("gateway:openai/gpt-image-2"));
      assert.ok(labels.includes("gateway:openai/gpt-image-2.5-flare"));
      assert.equal(labels.some((label) => label.endsWith("/gpt-image-1")), false);
      assert.equal(labels.some((label) => label.endsWith("/gpt-image-1.5")), false);
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("un modèle inconnu arrête les relances comme une clé refusée", async () => {
    assert.equal(cityCoverAuthFailed("Model 'openai/gpt-image-1' not found"), true);
    assert.equal(cityCoverAuthFailed("Request timed out"), false);
    let calls = 0;
    const out = await generateCityCoverBytes("Deauville", "France", async () => {
      calls += 1;
      throw new Error("Model 'openai/gpt-image-1' not found");
    });
    assert.equal(out, null);
    assert.equal(calls, 1);
    assert.equal(cityCoverAuthFailed(), true);
    assert.equal(cityCoverAuthFailed(undefined, Date.now() + COVER_FAILURE_TTL_MS), false);
    assert.equal(cityCoverAuthFailed(), false);
    const ok = await generateCityCoverBytes("Deauville", "France", async () => Buffer.from("ok"));
    assert.equal(ok?.toString(), "ok");
    assert.equal(cityCoverAuthFailed(), false);
  });

  it("oublie un échec de lieu après quelques minutes", () => {
    const at = 1_700_000_000_000;
    noteCoverFailure("photo-city-abu-dhabi", "Model 'openai/gpt-image-1.5' not found", at);
    assert.equal(coverFailureActive("photo-city-abu-dhabi", at + 60_000), true);
    assert.equal(cityCoverAuthFailed(undefined, at + 60_000), true);
    assert.equal(coverFailureActive("photo-city-abu-dhabi", at + COVER_FAILURE_TTL_MS), false);
    assert.equal(cityCoverAuthFailed(undefined, at + COVER_FAILURE_TTL_MS), false);
    noteCoverFailure("photo-country-sc", "timeout", at);
    assert.equal(coverFailureActive("photo-country-sc", at + 60_000), true);
    assert.equal(cityCoverAuthFailed(undefined, at + 60_000), false);
    assert.equal(coverFailureActive("photo-country-sc", at + COVER_FAILURE_TTL_MS), false);
  });

  it("génère une ville sans photo et un pays sans carte postale par le même chemin", () => {
    const abu = generatedCityCoverSpec("photo-city-abu-dhabi");
    assert.equal(abu?.place, "Abu Dhabi");
    assert.match(abu?.country || "", /Emirats/);
    assert.equal(generatedCountryCoverId("sc"), "photo-country-sc");
    const seychelles = generatedCityCoverSpec("photo-country-sc");
    assert.equal(seychelles?.place, "Seychelles");
    assert.equal(generatedCityCoverSpec("photo-country-fr"), null);
    assert.equal(generatedCityCoverSpec("photo-france-campagne"), null);
  });

  it("cache une source stable", () => {
    assert.equal(retouchCachePath("photo-abc"), "covers/retouched/photo-abc.webp");
    assert.equal(catalogCachePath("photo-abc"), "covers/catalog/photo-abc.webp");
    assert.equal(isCatalogPhotoId("photo-1677837488142-a85ffbffe408"), true);
    assert.equal(isCatalogPhotoId("../cover.webp"), false);
  });
});
