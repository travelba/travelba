import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import type { SupplierLinkRecord } from "./canonical";
import type { ProviderId } from "./types";

/** Hôtels déjà reliés interrogés en priorité chez RateHawk. */
export const DESTINATION_LINKED_CAP = 80;
/** Lot supplémentaire, en plus des hôtels reliés. */
export const DESTINATION_EXTRA_HOTEL_CAP = 40;
/** Tarifs gardés par hôtel sur une recherche de destination. */
export const DESTINATION_RATE_CAP = 4;
/** Rayon du lot supplémentaire, en mètres. Les hôtels reliés ne dépendent pas de ce cercle. */
export const DESTINATION_EXTRA_RADIUS_M = 2_000;
/** Little Emperors : hôtels et tarifs gardés pour une ville. */
export const LE_CITY_HOTEL_CAP = 80;
export const LE_CITY_RATE_CAP = 6;
/** Hôtels Little Emperors déjà reliés à RateHawk, interrogés avec la ville. */
export const DESTINATION_PAIRED_CAP = 16;
/** Moins que le délai du fournisseur : la réponse RateHawk doit arriver avant l’abandon. */
export const RATEHAWK_DESTINATION_TIMEOUT_SECONDS = 12;
export const RATEHAWK_EXTRA_TIMEOUT_SECONDS = 8;

export function linkedSupplierIds(links: SupplierLinkRecord[], provider: ProviderId, cap: number): string[] {
  const ranked = links.filter((link) => link.provider === provider && link.status !== "rejected");
  ranked.sort((a, b) => Number(a.status !== "confirmed") - Number(b.status !== "confirmed"));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const link of ranked) {
    const id = link.providerHotelId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= cap) break;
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

export function linkedNumericIds(links: SupplierLinkRecord[], provider: ProviderId, cap: number): number[] {
  const out: number[] = [];
  for (const id of linkedSupplierIds(links, provider, cap)) {
    const parsed = Number(id);
    if (!Number.isInteger(parsed) || parsed < 1) continue;
    out.push(parsed);
  }
  return out;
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
