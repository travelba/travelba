import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { cityMatchKey } from "./matching";
import type { CanonicalMemory, CanonicalRecord, SupplierLinkRecord } from "./canonical";

/** Au plus huit fiches : Little Emperors n’interroge pas davantage d’hôtels. */
const NAME_CAP = 8;

const STOP = new Set([
  "hotel",
  "hotels",
  "the",
  "le",
  "la",
  "les",
  "de",
  "du",
  "des",
  "and",
  "a",
  "an",
  "of",
  "by",
  "at",
]);

export type HotelNameQuery = {
  hotelName?: string;
  destination?: string;
  city?: string;
  leHotelIds?: number[];
  hids?: number[];
  expediaPropertyIds?: string[];
  /** Vrai quand le nom a trouvé des fiches : on n’élargit pas à toute la ville. */
  restrictToIds?: boolean;
};

export type HotelNameTargets = {
  canonicals: CanonicalRecord[];
  leHotelIds: number[];
  hids: number[];
  expediaPropertyIds: string[];
};

function tokensOf(query: string) {
  const folded = foldHotelLabel(query);
  const words = folded.split(" ").filter((word) => word.length >= 2 && !STOP.has(word));
  return words.length ? words : folded.split(" ").filter((word) => word.length >= 3);
}

function sameCity(left: string, right: string) {
  const a = cityMatchKey(left);
  const b = cityMatchKey(right);
  if (!a || !b) return true;
  return a === b || a.includes(b) || b.includes(a);
}

/**
 * Fiches dont le nom contient les mots demandés.
 * Accents et casse sont ignorés. « ritz » trouve « Ritz Paris ».
 * Une ville, si elle est donnée, écarte les autres villes.
 */
export function matchCanonicalByName(query: string, canonicals: CanonicalRecord[], city?: string): CanonicalRecord[] {
  const tokens = tokensOf(query);
  if (!tokens.length) return [];
  const foldedQuery = foldHotelLabel(query);
  const scored: { row: CanonicalRecord; score: number }[] = [];
  for (const row of canonicals) {
    if (city && !sameCity(row.city, city)) continue;
    const name = foldHotelLabel(row.name);
    const place = foldHotelLabel(row.city);
    const hay = `${name} ${place}`;
    if (!tokens.every((token) => hay.includes(token))) continue;
    if (!tokens.some((token) => name.includes(token))) continue;
    let score = tokens.filter((token) => name.includes(token)).length * 10;
    if (name === foldedQuery) score += 100;
    else if (foldedQuery && name.includes(foldedQuery)) score += 40;
    scored.push({ row, score });
  }
  scored.sort(
    (a, b) => b.score - a.score || a.row.name.length - b.row.name.length || a.row.name.localeCompare(b.row.name, "fr")
  );
  return scored.slice(0, NAME_CAP).map((item) => item.row);
}

function uniqueNumbers(values: number[], cap: number) {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const value of values) {
    if (!Number.isInteger(value) || value < 1 || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
    if (out.length >= cap) break;
  }
  return out;
}

function uniqueText(values: string[], cap: number) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const text = value.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text.slice(0, 40));
    if (out.length >= cap) break;
  }
  return out;
}

/** Identifiants fournisseurs des fiches trouvées. Un lien rejeté n’est pas interrogé. */
export function supplierIdsForCanonicals(canonicals: CanonicalRecord[], links: SupplierLinkRecord[]): HotelNameTargets {
  const ids = new Set(canonicals.map((row) => row.id));
  const le: number[] = [];
  const hids: number[] = [];
  const expedia: string[] = [];
  for (const link of links) {
    if (!ids.has(link.canonicalId) || link.status === "rejected") continue;
    if (link.provider === "little_emperors") le.push(Number(link.providerHotelId));
    else if (link.provider === "ratehawk") hids.push(Number(link.providerHotelId));
    else if (link.provider === "expedia") expedia.push(link.providerHotelId);
  }
  return {
    canonicals,
    leHotelIds: uniqueNumbers(le, 8),
    hids: uniqueNumbers(hids, 40),
    expediaPropertyIds: uniqueText(expedia, 40),
  };
}

/**
 * Une recherche par nom interroge les fournisseurs déjà liés à la fiche.
 * Sans fiche, la recherche ville reste celle du texte saisi.
 */
export function applyHotelName<T extends HotelNameQuery>(input: T, memory: CanonicalMemory): T {
  const hotelName = (input.hotelName || "").trim();
  if (hotelName.length < 2) return input;
  const destination = (input.destination || "").trim();
  const city =
    (input.city || "").trim() ||
    (destination && foldHotelLabel(destination) !== foldHotelLabel(hotelName) ? destination : "");
  const canonicals = matchCanonicalByName(hotelName, memory.canonicals, city);
  if (!canonicals.length) return input;
  const targets = supplierIdsForCanonicals(canonicals, memory.links);
  return {
    ...input,
    city: (input.city || "").trim() || canonicals[0]?.city || input.city,
    leHotelIds: targets.leHotelIds,
    hids: targets.hids,
    expediaPropertyIds: targets.expediaPropertyIds,
    restrictToIds: true,
  };
}
