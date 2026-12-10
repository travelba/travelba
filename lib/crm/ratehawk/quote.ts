import { createHmac, timingSafeEqual } from "node:crypto";
import type { RatehawkConfig } from "./config";

/** Le jeton de recherche (h-) et celui de pré-réservation (p-) durent un quart d’heure. */
export const RATEHAWK_QUOTE_TTL_MS = 15 * 60 * 1000;

export type RateQuoteKind = "recherche" | "prereservation";

export type RateQuote = {
  book_hash: string;
  hid: number;
  amount: string;
  currency_code: string;
  show_amount: string;
  show_currency_code: string;
  payment_type: string;
  price_increased: boolean;
  /** Date d’expiration, en millisecondes UTC. */
  exp: number;
  kind: RateQuoteKind;
  commission_cents?: number | null;
  commission_percent?: number | null;
  room_name?: string | null;
  hotel_name?: string | null;
  checkin?: string;
  checkout?: string;
  residency?: string;
  /** Occupation demandée. Une chambre dans la recherche unifiée. */
  guests?: { adults: number; children: number[] }[];
};

export type RateQuoteInput = Omit<RateQuote, "exp" | "kind"> & { exp?: number; kind?: RateQuoteKind };

/** `h-` : tarif de recherche. `p-` : tarif pré-réservé, le seul que l’on peut acheter. */
export function quoteHashPrefix(hash: string | null | undefined): "h" | "p" | null {
  const text = (hash || "").trim();
  if (/^h-/i.test(text)) return "h";
  if (/^p-/i.test(text)) return "p";
  return null;
}

export function quoteKindForHash(hash: string): RateQuoteKind | null {
  const prefix = quoteHashPrefix(hash);
  if (prefix === "h") return "recherche";
  if (prefix === "p") return "prereservation";
  return null;
}

export const RATEHAWK_EUR_ONLY = "Ce tarif n’est pas en euros. La réservation RateHawk se fait en euros.";

export function signQuote(
  quote: RateQuoteInput,
  config: Pick<RatehawkConfig, "apiKey" | "environment">,
  now = Date.now()
) {
  const kind = quote.kind ?? quoteKindForHash(quote.book_hash);
  if (!kind) throw new Error("hash");
  const prefix = quoteHashPrefix(quote.book_hash);
  if ((kind === "recherche" && prefix !== "h") || (kind === "prereservation" && prefix !== "p")) throw new Error("hash");
  const body = JSON.stringify({
    ...quote,
    book_hash: quote.book_hash.trim(),
    kind,
    exp: quote.exp ?? now + RATEHAWK_QUOTE_TTL_MS,
    environment: config.environment,
  });
  const mac = createHmac("sha256", config.apiKey).update(body).digest("base64url");
  return `${Buffer.from(body).toString("base64url")}.${mac}`;
}

export function readQuote(
  token: string,
  config: Pick<RatehawkConfig, "apiKey" | "environment">,
  now = Date.now()
): RateQuote | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  let json: string;
  try {
    json = Buffer.from(body, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const expected = createHmac("sha256", config.apiKey).update(json).digest("base64url");
  const left = Buffer.from(mac);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const parsed = JSON.parse(json) as RateQuote & { environment?: string };
    if (parsed.environment !== config.environment) return null;
    if (!Number.isFinite(parsed.exp) || parsed.exp <= now) return null;
    const kind = parsed.kind ?? quoteKindForHash(parsed.book_hash || "");
    const prefix = quoteHashPrefix(parsed.book_hash);
    if (!kind || (kind === "recherche" && prefix !== "h") || (kind === "prereservation" && prefix !== "p")) return null;
    if ((parsed.show_currency_code || "").toUpperCase() !== "EUR") return null;
    return { ...parsed, kind };
  } catch {
    return null;
  }
}
