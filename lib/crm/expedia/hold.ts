import { createHmac, timingSafeEqual } from "node:crypto";
import type { ExpediaDeskCore } from "./desk";
import { sanitizeExpediaOccupancy, type ExpediaOccupancyRoom } from "./occupancy";
import type { ExpediaProfileId } from "./profiles";

export type ExpediaHold = {
  kind: "book" | "cancel";
  priceCheck?: string;
  cancelHref?: string;
  profileId: ExpediaProfileId;
  hotel: string;
  room: string;
  total: string;
  currency: string;
  checkIn: string;
  checkOut: string;
  cancellation: string;
  itineraryId?: string;
  packageRate?: boolean;
  merchant?: "supplier" | "property" | "unknown";
  bedGroupId?: string;
  bedDescription?: string;
  /** Chambres, adultes et âges des enfants de la recherche. Sert à la réservation. */
  occupancy?: ExpediaOccupancyRoom[];
  desk?: ExpediaDeskCore | null;
  exp: number;
};

const BOOK_PROFILES = new Set<ExpediaProfileId>(["616818", "616819", "616820", "616821", "616822"]);

/** Rapid renvoie souvent un chemin `/v3/...`. Seul test.ean.com est signé. */
export function absoluteExpediaTestHref(href: string): string | null {
  const raw = href.trim();
  if (!raw || raw.length > 16_000 || raw.includes("\\")) return null;
  const absolute = raw.startsWith("/") ? `https://test.ean.com${raw}` : raw;
  if (!absolute.startsWith("https://")) return null;
  let url: URL;
  try {
    url = new URL(absolute);
  } catch {
    return null;
  }
  if (url.username || url.password || url.protocol !== "https:" || url.hostname !== "test.ean.com" || url.port) return null;
  if (!url.pathname.startsWith("/v3/")) return null;
  return url.toString();
}

export function signExpediaHold(hold: Omit<ExpediaHold, "exp">, secret: string, now = Date.now()): string | null {
  if (!secret || !BOOK_PROFILES.has(hold.profileId)) return null;
  const raw = hold.kind === "cancel" ? hold.cancelHref || "" : hold.priceCheck || "";
  const href = absoluteExpediaTestHref(raw);
  if (!href) return null;
  let occupancy: ExpediaOccupancyRoom[] | undefined;
  if (hold.occupancy != null) {
    const parsed = sanitizeExpediaOccupancy(hold.occupancy);
    if (!parsed) return null;
    occupancy = parsed;
  }
  const body: ExpediaHold =
    hold.kind === "cancel"
      ? { ...hold, cancelHref: href, occupancy, exp: now + 20 * 60 * 1000 }
      : { ...hold, priceCheck: href, occupancy, exp: now + 20 * 60 * 1000 };
  const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function readExpediaHold(token: string, secret: string, now = Date.now()): ExpediaHold | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !secret) return null;
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const hold = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as ExpediaHold;
    if (!hold || hold.exp < now || !BOOK_PROFILES.has(hold.profileId)) return null;
    const href = hold.kind === "cancel" ? hold.cancelHref || "" : hold.priceCheck || "";
    if (!href.includes("test.ean.com")) return null;
    if (hold.occupancy != null) {
      const occupancy = sanitizeExpediaOccupancy(hold.occupancy);
      if (!occupancy) return null;
      hold.occupancy = occupancy;
    }
    return hold;
  } catch {
    return null;
  }
}

/** Staging : seulement une adresse @travelba.fr. Jamais un client extérieur. */
export function expediaTestRecipient(email: string): string | null {
  const value = email.trim().toLowerCase();
  if (!/^[a-z0-9._+-]+@travelba\.fr$/.test(value)) return null;
  return value;
}
