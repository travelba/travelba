import { preferHotelImages } from "@/lib/crm/ratehawk/display";

/** Photos d’une fiche agence. URLs https seulement, jamais un prix. */
export type DeskHotelPhotos = {
  imageUrl: string | null;
  images: string[];
};

const PHOTO_CAP = 12;

function httpsPhoto(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw || raw.length > 500) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Photos RateHawk du catalogue. `{size}` devient `640x400`, comme `imageUrl` / `collectImageUrls`.
 * La colonne `images` prime ; sinon `images_ext`.
 */
export function formatRatehawkDeskImages(images: unknown, imagesExt?: unknown, limit = PHOTO_CAP): string[] {
  return preferHotelImages(images, imagesExt, limit)
    .map((url) => httpsPhoto(url))
    .filter((url): url is string => Boolean(url));
}

/** Photos Little Emperors déjà lues (`d13bre0qp8legl.cloudfront.net` ou autre https). */
export function formatLittleEmperorsDeskImages(urls: unknown, limit = PHOTO_CAP): string[] {
  const raw = Array.isArray(urls) ? urls : [];
  const out: string[] = [];
  for (const item of raw) {
    const url = httpsPhoto(item);
    if (!url || out.includes(url)) continue;
    out.push(url);
    if (out.length >= limit) break;
  }
  return out;
}

/** RateHawk d’abord. Little Emperors seulement s’il n’y a pas de photo RateHawk. */
export function pickDeskHotelPhotos(input: {
  ratehawkImages?: unknown;
  ratehawkImagesExt?: unknown;
  littleEmperorsImages?: unknown;
}): DeskHotelPhotos {
  const ratehawk = formatRatehawkDeskImages(input.ratehawkImages, input.ratehawkImagesExt);
  const images = ratehawk.length ? ratehawk : formatLittleEmperorsDeskImages(input.littleEmperorsImages);
  return { imageUrl: images[0] ?? null, images };
}

export function littleEmperorsImagesFromRates(
  rates: { provider?: string; source?: string; room?: { images?: string[] } }[]
): string[] {
  const collected: string[] = [];
  for (const rate of rates) {
    const provider = rate.provider || rate.source;
    if (provider !== "little_emperors") continue;
    collected.push(...(rate.room?.images || []));
  }
  return formatLittleEmperorsDeskImages(collected);
}

export function ratehawkImagesFromRates(
  rates: { provider?: string; source?: string; room?: { images?: string[] } }[]
): string[] {
  const collected: string[] = [];
  for (const rate of rates) {
    const provider = rate.provider || rate.source;
    if (provider !== "ratehawk") continue;
    collected.push(...(rate.room?.images || []));
  }
  return formatRatehawkDeskImages(collected);
}
