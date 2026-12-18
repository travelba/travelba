import { createOpenAI } from "@ai-sdk/openai";
import { generateImage, gateway } from "ai";
import { aiGatewayConfigured, openaiApiKey } from "@/lib/crm/ingest-types";

const PHOTO_ID = /^photo-[A-Za-z0-9_-]{6,80}$/;

export function isCatalogPhotoId(value: string) {
  return PHOTO_ID.test(value);
}

export function coverRetouchPrompt(place: string) {
  const lieu = place.replace(/\s+/g, " ").trim().slice(0, 80) || "this destination";
  return [
    `Retouch this real photograph of ${lieu}.`,
    "Luxury travel magazine: warm golden light, rich natural color, crisp detail, elegant wide composition.",
    "You may reframe and refine the scene. It must stay recognizably this exact place — same geography and landmarks.",
    "Do not invent another city, monument, or country.",
    "People only as a small distant presence. No close-up faces.",
    "No text, logos, watermarks, or frames.",
  ].join(" ");
}

export function retouchCachePath(sourceId: string) {
  const safe = sourceId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  return `covers/retouched/${safe}.webp`;
}

export function catalogCachePath(photoId: string) {
  return `covers/catalog/${photoId}.webp`;
}

const SKI_PLACES = new Set([
  "valmorel",
  "courchevel",
  "meribel",
  "val thorens",
  "tignes",
  "val d isere",
  "les arcs",
  "la plagne",
  "chamonix",
  "megeve",
  "avoriaz",
  "morzine",
  "les gets",
  "chatel",
  "portes du soleil",
  "flaine",
  "alpe d huez",
  "les deux alpes",
  "serre chevalier",
  "la clusaz",
  "le grand bornand",
  "la rosiere",
  "valfrejus",
  "les menuires",
  "les sybelles",
  "val cenis",
  "zermatt",
  "verbier",
  "crans montana",
  "saint moritz",
  "st moritz",
  "davos",
  "gstaad",
  "lech",
  "kitzbuhel",
  "cortina",
  "cortina d ampezzo",
  "sestriere",
  "cervinia",
  "courmayeur",
  "aspen",
  "whistler",
  "niseko",
]);

const ALPINE_ADMIN =
  /\b(savoie|haute savoie|isere|valais|tirol|tyrol|grisons|graubunden|vorarlberg|valle d aosta|trentino|tarentaise)\b/;
const SMALL_PLACE = /village|hamlet|locality|isolated|peak|valley|neighbourhood|suburb/;

function foldScene(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export type CoverSceneGeo = { state?: string | null; type?: string | null };

/** Station de ski : hiver, chalets, pentes. Une ville de plaine reste une ville. */
export function coverScene(place: string, geo?: CoverSceneGeo | null): "ski" | "place" {
  const key = foldScene(place);
  if (SKI_PLACES.has(key)) return "ski";
  const state = foldScene(geo?.state || "");
  const type = (geo?.type || "").toLowerCase();
  if (state && ALPINE_ADMIN.test(state) && SMALL_PLACE.test(type)) return "ski";
  return "place";
}

export function coverGeneratePrompt(place: string, country?: string, geo?: CoverSceneGeo | null) {
  const lieu = place.replace(/\s+/g, " ").trim().slice(0, 80) || "this city";
  const where = country?.trim() ? `${lieu}, ${country.trim()}` : lieu;
  const lines = [
    `Create a wide photograph of ${where} for a luxury travel magazine.`,
    "Show this exact place: its real landmarks, architecture, water or landscape, and local light.",
  ];
  if (coverScene(place, geo) === "ski") {
    lines.push(
      "This place is an alpine ski resort. Photograph it in winter: snow-covered mountains, wooden chalets, and ski slopes under a clear cold light.",
      "Do not show a capital, a tower, a beach, or a city skyline."
    );
  }
  lines.push(
    "Warm golden hour, rich natural color, crisp detail, elegant wide composition.",
    "Do not depict another city. Do not substitute the capital or a famous skyline from somewhere else.",
    "Do not show the Eiffel Tower, Notre-Dame, or a Paris street unless the place is Paris.",
    "People only as a small distant presence. No close-up faces.",
    "No text, logos, watermarks, or frames."
  );
  return lines.join(" ");
}

export type CoverImageGenerator = (prompt: string, bytes: Buffer) => Promise<Buffer | null>;
export type CoverPromptGenerator = (prompt: string) => Promise<Buffer | null>;

/**
 * Modèles d’image OpenAI, du premier essayé au dernier.
 * `gpt-image-1`, `gpt-image-1.5` et `gpt-image-1-mini` ne sont plus au catalogue
 * de la passerelle Vercel (« Model not found ») : plus aucune ville n’était générée.
 * Le catalogue du 2026-12-15 sert `gpt-image-2`, puis `gpt-image-2.5-flare`.
 * `COVER_IMAGE_MODELS` (liste séparée par des virgules) remplace cette liste.
 */
const DEFAULT_IMAGE_MODEL_IDS = ["gpt-image-2", "gpt-image-2.5-flare"];

/**
 * Taille demandée. GPT Image 2 et 2.5 acceptent 1024x1024, 1024x1536, 1536x1024
 * et toute taille dont les deux côtés sont multiples de 16 (`@ai-sdk/openai`).
 * 1536×1024 est donc la taille large. Si la passerelle la refuse, on retombe
 * sur le carré : `toCoverWebp` recadre ensuite en 1600×900.
 */
export const COVER_IMAGE_SIZE = "1536x1024" as const;
const COVER_IMAGE_SIZE_FALLBACK = "1024x1024" as const;

export function coverImageSizes() {
  return [COVER_IMAGE_SIZE, COVER_IMAGE_SIZE_FALLBACK] as const;
}

/** Refus de format, pas un modèle absent : on peut essayer l’autre taille. */
export function coverSizeRejected(message: string) {
  if (/model '[^']*' not found/i.test(message)) return false;
  return /\b(size|dimension|aspect ratio)\b/i.test(message);
}

export function coverImageModelIds(raw = process.env.COVER_IMAGE_MODELS) {
  const listed = (raw || "")
    .split(",")
    .map((value) => value.trim().replace(/^openai\//i, ""))
    .filter((value) => /^[a-z0-9][a-z0-9._-]{1,60}$/i.test(value));
  return listed.length ? listed : [...DEFAULT_IMAGE_MODEL_IDS];
}

type ImageModel = Parameters<typeof generateImage>[0]["model"];

/** Clé OpenAI directe d’abord, puis la passerelle Vercel. Chaque modèle de la liste, dans l’ordre. */
export function coverImageModels(options?: { ids?: string[] }) {
  const ids = options?.ids || coverImageModelIds();
  const models: Array<{ label: string; model: ImageModel }> = [];
  const key = openaiApiKey();
  const viaGateway = Boolean(
    process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL
  );
  if (key) {
    const openai = createOpenAI({ apiKey: key });
    for (const id of ids) models.push({ label: `openai:${id}`, model: openai.imageModel(id) });
  }
  if (viaGateway) {
    for (const id of ids) {
      models.push({ label: `gateway:openai/${id}`, model: gateway.imageModel(`openai/${id}`) });
    }
  }
  return models;
}

function describeError(err: unknown) {
  const detail = err instanceof Error ? err.message : "error";
  return detail.replace(/sk-\S+/g, "sk-REDACTED").slice(0, 240);
}

/** Une génération de couverture reste sous la minute : deux essais de 90 s dépassaient le plafond Vercel. */
export const COVER_GENERATE_BUDGET_MS = 40_000;

export function coverAttemptTimeout(now: number, deadline: number, cap = 20_000) {
  const left = deadline - now;
  if (left < 2_000) return 0;
  return Math.min(cap, left);
}

/** Un modèle après l’autre. Un modèle inconnu de la passerelle ne bloque pas le suivant. */
async function generateWithModels(
  tag: string,
  prompt: Parameters<typeof generateImage>[0]["prompt"],
  deadline = Date.now() + COVER_GENERATE_BUDGET_MS
) {
  if (!aiGatewayConfigured()) return null;
  const models = coverImageModels();
  if (!models.length) return null;
  let last: unknown = null;
  for (const { label, model } of models) {
    for (const size of coverImageSizes()) {
      const timeout = coverAttemptTimeout(Date.now(), deadline);
      if (!timeout) return null;
      try {
        const result = await generateImage({
          model,
          prompt,
          size,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(timeout),
        });
        const raw = result.image?.uint8Array;
        if (raw?.byteLength) return Buffer.from(raw);
      } catch (err) {
        last = err;
        const detail = describeError(err);
        console.error(tag, "modèle", label, size, detail);
        if (!coverSizeRejected(detail)) break;
      }
    }
  }
  if (last) throw last;
  return null;
}

async function defaultGenerate(prompt: string, bytes: Buffer) {
  return generateWithModels("[cover-retouch]", { text: prompt, images: [bytes] });
}

async function defaultGenerateFromPrompt(prompt: string, deadline = Date.now() + COVER_GENERATE_BUDGET_MS) {
  return generateWithModels("[cover-generate]", prompt, deadline);
}

/** Un échec (modèle absent, clé, délai) ne bloque pas le serveur pour toujours. */
export const COVER_FAILURE_TTL_MS = 5 * 60 * 1000;

const HARD_COVER_FAILURE =
  /incorrect api key|authentication failed|no authentication provided|model '[^']*' not found/i;

type CoverFailure = { at: number; message: string };

let globalFailure: CoverFailure | null = null;
const coverFailures = new Map<string, CoverFailure>();

function freshFailure(mark: CoverFailure | null | undefined, now: number) {
  if (!mark) return null;
  if (now - mark.at >= COVER_FAILURE_TTL_MS) return null;
  return mark;
}

/** Mémorise un échec pour ce lieu. Un modèle absent ou une clé refusée bloque aussi le lot, le temps du délai. */
export function noteCoverFailure(key: string, message: string, now = Date.now()) {
  const mark = { at: now, message };
  coverFailures.set(key, mark);
  if (HARD_COVER_FAILURE.test(message)) globalFailure = mark;
}

export function clearCoverFailure(key: string) {
  coverFailures.delete(key);
}

/** Vrai tant que l’échec de ce lieu est plus récent que le délai. */
export function coverFailureActive(key: string, now = Date.now()) {
  const mark = coverFailures.get(key);
  const kept = freshFailure(mark, now);
  if (!kept) {
    if (mark) coverFailures.delete(key);
    return false;
  }
  return true;
}

/**
 * La clé ou le modèle a refusé l’appel.
 * Sans message : le dernier refus, oublié au bout de quelques minutes.
 */
export function cityCoverAuthFailed(message?: string, now = Date.now()) {
  if (message !== undefined) return HARD_COVER_FAILURE.test(message);
  const kept = freshFailure(globalFailure, now);
  if (!kept) {
    globalFailure = null;
    return false;
  }
  return true;
}

function rememberHardFailure(message: string) {
  globalFailure = { at: Date.now(), message };
}

function clearHardFailure() {
  globalFailure = null;
}

/** Image nouvelle d’une ville, sans photo source. Un essai, puis un retry. */
export async function generateCityCoverBytes(
  place: string,
  country?: string,
  generate: CoverPromptGenerator = defaultGenerateFromPrompt,
  geo?: CoverSceneGeo | null
) {
  const prompt = coverGeneratePrompt(place, country, geo);
  const deadline = Date.now() + COVER_GENERATE_BUDGET_MS;
  const bounded =
    generate === defaultGenerateFromPrompt ? (text: string) => defaultGenerateFromPrompt(text, deadline) : generate;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (Date.now() >= deadline) break;
    try {
      const next = await bounded(prompt);
      if (next?.byteLength) {
        clearHardFailure();
        return next;
      }
    } catch (err) {
      const detail = describeError(err);
      console.error("[cover-generate]", attempt === 0 ? "retry" : "failed", detail);
      if (cityCoverAuthFailed(detail)) {
        rememberHardFailure(detail);
        break;
      }
    }
  }
  return null;
}

/** Un essai, puis un retry. Échec : null (l’appelant garde l’original ou le fond marine). */
export async function retouchCoverBytes(
  bytes: Buffer,
  place: string,
  generate: CoverImageGenerator = defaultGenerate
) {
  const prompt = coverRetouchPrompt(place);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const next = await generate(prompt, bytes);
      if (next?.byteLength) return next;
    } catch (err) {
      console.error("[cover-retouch]", attempt === 0 ? "retry" : "failed", describeError(err));
    }
  }
  return null;
}
