import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { DESTINATION_MEMORY_RADIUS_KM } from "./destination-scope";
import { cityMatchKey, distanceKm } from "./matching";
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
  coords?: { lat: number; lng: number } | null;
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
  const words = folded.split(" ").filter((word) => word.length >= 1 && !STOP.has(word));
  return words.length ? words : folded.split(" ").filter((word) => word.length >= 1);
}

/** Un mot d’une lettre (« W ») doit être un mot entier, pas une lettre au milieu d’un autre nom. */
function hayHasToken(hay: string, token: string) {
  if (token.length <= 1) return hay.split(" ").includes(token);
  return hay.includes(token);
}

/** Correspondance de nom forte : tous les mots demandés sont dans le nom de l’hôtel. */
export function hotelNameMatches(query: string, name: string) {
  const tokens = tokensOf(query);
  if (!tokens.length) return false;
  const hay = foldHotelLabel(name);
  if (!hay) return false;
  return tokens.every((token) => hayHasToken(hay, token));
}

function sameCity(left: string, right: string) {
  const a = cityMatchKey(left);
  const b = cityMatchKey(right);
  if (!a || !b) return true;
  return a === b || a.includes(b) || b.includes(a);
}

function nearDestination(row: CanonicalRecord, coords?: { lat: number; lng: number } | null) {
  if (!coords || row.latitude == null || row.longitude == null) return false;
  const km = distanceKm(coords, { lat: row.latitude, lng: row.longitude });
  return km != null && km <= DESTINATION_MEMORY_RADIUS_KM;
}

function scoreLabel(query: string, tokens: string[], label: string, city: string) {
  const name = foldHotelLabel(label);
  const place = foldHotelLabel(city);
  const hay = `${name} ${place}`;
  if (!tokens.every((token) => hayHasToken(hay, token))) return 0;
  if (!tokens.some((token) => hayHasToken(name, token))) return 0;
  const foldedQuery = foldHotelLabel(query);
  let score = tokens.filter((token) => hayHasToken(name, token)).length * 10;
  if (name === foldedQuery) score += 100;
  else if (foldedQuery && name.includes(foldedQuery)) score += 40;
  return score;
}

function scoreName(query: string, tokens: string[], row: CanonicalRecord, aliases: string[] = []) {
  let best = scoreLabel(query, tokens, row.name, row.city);
  for (const alias of aliases) {
    const score = scoreLabel(query, tokens, alias, row.city);
    if (score > best) best = score;
  }
  return best;
}

/** Noms confirmés des fournisseurs déjà liés : l’ancien nom d’un hôtel renommé compte. */
export function confirmedAliasNames(canonicalId: string, links: SupplierLinkRecord[]) {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const link of links) {
    if (link.canonicalId !== canonicalId || link.status !== "confirmed") continue;
    const name = (link.providerName || "").trim();
    if (!name) continue;
    const key = foldHotelLabel(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

export function hotelNameMatchesAny(query: string, names: Array<string | null | undefined>) {
  return names.some((name) => Boolean(name) && hotelNameMatches(query, name || ""));
}

/**
 * Fiches dont le nom contient les mots demandés.
 * Accents et casse sont ignorés. « ritz » trouve « Ritz Paris ».
 * Une ville, si elle est donnée, écarte les autres villes, sauf nom fort près du point
 * ou fiche unique : la graphie de la ville ne doit pas faire rater l’hôtel.
 */
export function matchCanonicalByName(
  query: string,
  canonicals: CanonicalRecord[],
  city?: string,
  coords?: { lat: number; lng: number } | null,
  links: SupplierLinkRecord[] = []
): CanonicalRecord[] {
  const tokens = tokensOf(query);
  if (!tokens.length) return [];
  const scored: { row: CanonicalRecord; score: number }[] = [];
  for (const row of canonicals) {
    const score = scoreName(query, tokens, row, confirmedAliasNames(row.id, links));
    if (!score) continue;
    scored.push({ row, score });
  }
  scored.sort(
    (a, b) => b.score - a.score || a.row.name.length - b.row.name.length || a.row.name.localeCompare(b.row.name, "fr")
  );
  const cityName = (city || "").trim();
  const inCity = cityName
    ? scored.filter((item) => sameCity(item.row.city, cityName) || sameCity(item.row.cityKey, cityName))
    : scored;
  if (inCity.length) return inCity.slice(0, NAME_CAP).map((item) => item.row);
  const nearby = scored.filter((item) => item.score >= 20 && nearDestination(item.row, coords));
  if (nearby.length) return nearby.slice(0, NAME_CAP).map((item) => item.row);
  const strong = scored.filter((item) => item.score >= 40);
  if (strong.length === 1) return [strong[0].row];
  return [];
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
  const canonicals = matchCanonicalByName(hotelName, memory.canonicals, city, input.coords, memory.links);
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
