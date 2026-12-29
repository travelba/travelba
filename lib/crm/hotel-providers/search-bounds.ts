import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import type { CanonicalRecord, SupplierLinkRecord } from "./canonical";
import type { ProviderId } from "./types";

/** Hôtels déjà reliés interrogés en priorité chez RateHawk. */
export const DESTINATION_LINKED_CAP = 120;
/**
 * Hôtel précis : un appel hotelpage par fiche, tous les tarifs.
 * Au-delà, la liste serp et son plafond de tarifs.
 */
export const PRECISE_HOTEL_CAP = 3;
/** Lot supplémentaire, en plus des hôtels reliés. Aligné sur le plafond SERP région/géo. */
export const DESTINATION_EXTRA_HOTEL_CAP = 48;
/** Tarifs gardés par hôtel sur une recherche de destination. */
export const DESTINATION_RATE_CAP = 4;
/** Rayon du lot supplémentaire, en mètres. Les hôtels reliés ne dépendent pas de ce cercle. */
export const DESTINATION_EXTRA_RADIUS_M = 2_000;
/**
 * Little Emperors : hôtels et tarifs gardés pour une ville.
 * Londres a 164 fiches au catalogue : 80 coupait déjà Paris (119) et New York (102).
 */
export const LE_CITY_HOTEL_CAP = 200;
export const LE_CITY_RATE_CAP = 8;
/** Hôtels Little Emperors déjà reliés à RateHawk, interrogés avec la ville. */
export const DESTINATION_PAIRED_CAP = 40;
/** Sous ce nombre, la recherche ville est trop courte : on complète par le catalogue. */
export const LE_CITY_SHORT_RESULT = 24;
/** Moins que le délai du fournisseur : la réponse RateHawk doit arriver avant l’abandon. */
export const RATEHAWK_DESTINATION_TIMEOUT_SECONDS = 12;
export const RATEHAWK_EXTRA_TIMEOUT_SECONDS = 8;
/** Hid par appel serp/hotels. Un seul lot de 80 palaces ne revient pas dans le délai. */
export const DESTINATION_HID_CHUNK = 20;

/**
 * Confirmés d’abord. Parmi eux, un lien confirmé chez un autre fournisseur
 * ou un 5 étoiles passe devant, puis la catégorie la plus haute.
 * L’ordre d’origine départage le reste. Le plafond coupe ensuite.
 */
export function linkedSupplierIds(
  links: SupplierLinkRecord[],
  provider: ProviderId,
  cap: number,
  canonicals?: Pick<CanonicalRecord, "id" | "stars">[]
): string[] {
  const ranked = links.filter((link) => link.provider === provider && link.status !== "rejected");
  const companions = new Map<string, boolean>();
  for (const link of links) {
    if (link.provider === provider || link.status !== "confirmed") continue;
    companions.set(link.canonicalId, true);
  }
  const starsOf = new Map<string, number>();
  for (const row of canonicals || []) {
    if (row.stars != null && Number.isFinite(row.stars)) starsOf.set(row.id, row.stars);
  }
  const decorated = ranked.map((link, index) => ({ link, index }));
  decorated.sort((a, b) => {
    const rank = (link: SupplierLinkRecord) => {
      const confirmed = link.status === "confirmed";
      const multiConfirmed = confirmed && companions.get(link.canonicalId) === true;
      const stars = starsOf.get(link.canonicalId) ?? 0;
      return { confirmed, preferred: confirmed && (multiConfirmed || stars >= 5), stars, multiConfirmed };
    };
    const left = rank(a.link);
    const right = rank(b.link);
    if (left.confirmed !== right.confirmed) return left.confirmed ? -1 : 1;
    if (left.preferred !== right.preferred) return left.preferred ? -1 : 1;
    if (left.stars !== right.stars) return right.stars - left.stars;
    if (left.multiConfirmed !== right.multiConfirmed) return left.multiConfirmed ? -1 : 1;
    return a.index - b.index;
  });
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of decorated) {
    const id = row.link.providerHotelId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= cap) break;
  }
  return out;
}

/** Identifiants Little Emperors qui ont effectivement renvoyé au moins un tarif. */
export function leHotelIdsWithRates(rates: readonly { providerHotelId: string }[]): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const rate of rates) {
    const id = Number(rate.providerHotelId);
    if (!Number.isInteger(id) || id < 1 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Repli catalogue : on ne saute un hôtel que s’il a déjà un tarif.
 * Un lot jumelé en échec, vide ou partiel laisse ses identifiants retentables.
 */
export function leCatalogFallbackIds(
  catalogIds: readonly number[],
  input: {
    cityRates?: readonly { providerHotelId: string }[];
    pairedResult?: { ok: boolean; rates: readonly { providerHotelId: string }[] } | null;
  }
): number[] {
  const seen = new Set<number>([
    ...leHotelIdsWithRates(input.cityRates || []),
    ...(input.pairedResult?.ok ? leHotelIdsWithRates(input.pairedResult.rates) : []),
  ]);
  const out: number[] = [];
  const queued = new Set<number>();
  for (const id of catalogIds) {
    if (!Number.isInteger(id) || id < 1 || seen.has(id) || queued.has(id)) continue;
    queued.add(id);
    out.push(id);
  }
  return out;
}

/** Identifiants Little Emperors dont la fiche a déjà un RateHawk confirmé. */
export function pairedLittleEmperorsIds(links: SupplierLinkRecord[], cap = DESTINATION_PAIRED_CAP): number[] {
  const confirmed = new Set(
    links.filter((link) => link.provider === "ratehawk" && link.status === "confirmed").map((link) => link.canonicalId)
  );
  const ranked = links.filter((link) => link.provider === "little_emperors" && link.status !== "rejected" && confirmed.has(link.canonicalId));
  ranked.sort((a, b) => Number(a.status !== "confirmed") - Number(b.status !== "confirmed"));
  const seen = new Set<number>();
  const out: number[] = [];
  for (const link of ranked) {
    const id = Number(link.providerHotelId);
    if (!Number.isInteger(id) || id < 1 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= cap) break;
  }
  return out;
}

export function linkedNumericIds(
  links: SupplierLinkRecord[],
  provider: ProviderId,
  cap: number,
  canonicals?: Pick<CanonicalRecord, "id" | "stars">[]
): number[] {
  const out: number[] = [];
  for (const id of linkedSupplierIds(links, provider, cap, canonicals)) {
    const parsed = Number(id);
    if (!Number.isInteger(parsed) || parsed < 1) continue;
    out.push(parsed);
  }
  return out;
}

/**
 * Little Emperors d’une ville, dans l’ordre à garder.
 * Les étoiles viennent du catalogue RateHawk quand la fiche n’en a pas.
 * Un 5 étoiles lié passe devant, puis le plafond de la ville coupe.
 */
export function littleEmperorsCityPreferIds(
  links: SupplierLinkRecord[],
  canonicals: Pick<CanonicalRecord, "id" | "stars">[] | undefined,
  starsByHid: ReadonlyMap<number, number | null | undefined>,
  cap = Number.POSITIVE_INFINITY
): number[] {
  const ranked = canonicalStarsFromFacts(canonicals || [], links, starsByHid);
  return linkedNumericIds(links, "little_emperors", cap, ranked);
}

/** L’ordre de `preferredIds` est la priorité. Un hôtel absent de la liste garde sa place. */
export function orderByPreferredIds<T extends { id: string }>(rows: T[], preferredIds: readonly string[]): T[] {
  const rank = new Map<string, number>();
  for (const id of preferredIds) {
    const key = id.trim();
    if (!key || rank.has(key)) continue;
    rank.set(key, rank.size);
  }
  return rows
    .map((row, index) => ({ row, index, rank: rank.get(row.id) ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((item) => item.row);
}

/**
 * Les fiches canoniques n’ont souvent pas d’étoiles.
 * Le catalogue RateHawk les porte : un 5 étoiles reste devant le plafond.
 */
export function canonicalStarsFromFacts(
  canonicals: Pick<CanonicalRecord, "id" | "stars">[],
  links: Pick<SupplierLinkRecord, "canonicalId" | "provider" | "providerHotelId" | "status">[],
  starsByHid: ReadonlyMap<number, number | null | undefined>
): { id: string; stars: number | null }[] {
  const fromCatalog = new Map<string, number>();
  for (const link of links) {
    if (link.provider !== "ratehawk" || link.status === "rejected") continue;
    const hid = Number(link.providerHotelId);
    if (!Number.isInteger(hid) || hid < 1) continue;
    const stars = starsByHid.get(hid);
    if (typeof stars !== "number" || !Number.isFinite(stars) || stars < 1 || stars > 5) continue;
    const prev = fromCatalog.get(link.canonicalId);
    if (prev == null || stars > prev) fromCatalog.set(link.canonicalId, stars);
  }
  return canonicals.map((row) => {
    const catalog = fromCatalog.get(row.id);
    const stored = row.stars != null && Number.isFinite(row.stars) ? row.stars : null;
    const stars = stored == null ? (catalog ?? null) : catalog == null ? stored : Math.max(stored, catalog);
    return { id: row.id, stars };
  });
}

export function chunkNumbers(ids: number[], size: number): number[][] {
  const step = Number.isFinite(size) && size >= 1 ? Math.trunc(size) : ids.length || 1;
  const chunks: number[][] = [];
  for (let index = 0; index < ids.length; index += step) chunks.push(ids.slice(index, index + step));
  return chunks;
}

export function dedupeRateRows<T extends { providerHotelId: string; roomName: string; netCents: number; currency: string; board: { code: string } }>(
  rates: T[]
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const rate of rates) {
    const key = [
      rate.providerHotelId,
      foldHotelLabel(rate.roomName),
      rate.netCents,
      (rate.currency || "").toUpperCase(),
      rate.board.code,
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(rate);
  }
  return out;
}

/**
 * Les hôtels du premier lot passent devant.
 * Un hôtel déjà pris n’est pas repris dans le lot suivant.
 */
export function mergeBoundedRates<T extends { providerHotelId: string }>(primary: T[], extra: T[], hotelCap: number): T[] {
  const order: string[] = [];
  const buckets = new Map<string, T[]>();
  function take(rates: T[], allowExisting: boolean) {
    for (const rate of rates) {
      const id = rate.providerHotelId;
      if (!id) continue;
      if (!buckets.has(id)) {
        if (order.length >= hotelCap) continue;
        buckets.set(id, []);
        order.push(id);
      } else if (!allowExisting) {
        continue;
      }
      buckets.get(id)?.push(rate);
    }
  }
  take(primary, true);
  take(extra, false);
  return order.flatMap((id) => buckets.get(id) || []);
}
