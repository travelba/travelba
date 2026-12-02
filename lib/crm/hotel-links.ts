import { CITY_ALIASES } from "./city-names";
import { foldHotelLabel } from "./hotel-catalog";

/** Deux points à cette distance, ou moins, peuvent être le même établissement. */
export const GPS_MATCH_METERS = 150;

export const HOTEL_LINK_STATUSES = ["auto", "pending_review", "confirmed", "rejected"] as const;
export type HotelLinkStatus = (typeof HOTEL_LINK_STATUSES)[number];

export const HOTEL_LINK_METHODS = ["name_city", "name_city_gps", "manual", "mapping_code"] as const;
export type HotelLinkMethod = (typeof HOTEL_LINK_METHODS)[number];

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
  "at",
  "by",
  "a",
  "an",
  "of",
  "resort",
  "resorts",
  "spa",
  "suites",
]);

/** Au-delà, le nom seul est trop ambigu : les hôtels restent séparés. */
const MAX_SAME_NAME = 3;

export type HotelLinkCandidate = {
  supplier: string;
  id: string;
  name: string;
  city: string;
  latitude: number | null;
  longitude: number | null;
};

export type HotelLinkProposal = {
  supplierA: string;
  hotelIdA: string;
  supplierB: string;
  hotelIdB: string;
  score: number;
  method: "name_city" | "name_city_gps";
  status: "auto" | "pending_review";
};

export type StoredHotelLink = {
  supplierA: string;
  hotelIdA: string;
  supplierB: string;
  hotelIdB: string;
  status: HotelLinkStatus;
};

export function cityLinkKey(city: string) {
  const folded = foldHotelLabel(city);
  return CITY_ALIASES[folded] || folded;
}

/** Nom plié, sans la ville ni les mots « hôtel », « the », « le ». */
export function hotelLinkName(name: string, city: string) {
  const drop = new Set<string>();
  for (const token of `${cityLinkKey(city)} ${foldHotelLabel(city)}`.split(" ")) {
    if (token) drop.add(token);
  }
  return foldHotelLabel(name)
    .split(" ")
    .filter((token) => token && !STOP.has(token) && !drop.has(token))
    .join(" ");
}

export function haversineMeters(latA: number, lngA: number, latB: number, lngB: number) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(latB - latA);
  const dLng = toRad(lngB - lngA);
  const lat1 = toRad(latA);
  const lat2 = toRad(latB);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function hotelCoordinates(row: { latitude?: unknown; longitude?: unknown; raw?: unknown }) {
  const raw = row.raw && typeof row.raw === "object" ? (row.raw as Record<string, unknown>) : {};
  const latitude = finiteCoord(row.latitude, 90) ?? finiteCoord(raw.latitude, 90);
  const longitude = finiteCoord(row.longitude, 180) ?? finiteCoord(raw.longitude, 180);
  if (latitude == null || longitude == null) return { latitude: null, longitude: null };
  return { latitude, longitude };
}

function finiteCoord(value: unknown, limit: number) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(number) || Math.abs(number) > limit) return null;
  return number;
}

function substantial(name: string) {
  if (!name) return false;
  const tokens = name.split(" ");
  if (tokens.some((token) => token.length < 2)) return false;
  if (tokens.length >= 2) return name.length >= 5;
  return name.length >= 4;
}

function hasGps(hotel: HotelLinkCandidate): hotel is HotelLinkCandidate & { latitude: number; longitude: number } {
  return hotel.latitude != null && hotel.longitude != null && Math.abs(hotel.latitude) <= 90 && Math.abs(hotel.longitude) <= 180;
}

function metersBetween(left: HotelLinkCandidate, right: HotelLinkCandidate) {
  if (!hasGps(left) || !hasGps(right)) return null;
  return haversineMeters(left.latitude, left.longitude, right.latitude, right.longitude);
}

function orderPair(left: HotelLinkCandidate, right: HotelLinkCandidate) {
  if (left.supplier === right.supplier || left.supplier >= right.supplier) {
    if (left.supplier === right.supplier) return null;
  }
  const swap = left.supplier > right.supplier;
  const a = swap ? right : left;
  const b = swap ? left : right;
  return { a, b };
}

function proposal(
  left: HotelLinkCandidate,
  right: HotelLinkCandidate,
  score: number,
  method: HotelLinkProposal["method"],
  status: HotelLinkProposal["status"]
): HotelLinkProposal | null {
  const ordered = orderPair(left, right);
  if (!ordered) return null;
  return {
    supplierA: ordered.a.supplier,
    hotelIdA: ordered.a.id,
    supplierB: ordered.b.supplier,
    hotelIdB: ordered.b.id,
    score,
    method,
    status,
  };
}

function pairKey(row: { supplierA: string; hotelIdA: string; supplierB: string; hotelIdB: string }) {
  return `${row.supplierA}|${row.hotelIdA}|${row.supplierB}|${row.hotelIdB}`;
}

type NamePair = { left: HotelLinkCandidate; right: HotelLinkCandidate; meters: number | null };

/**
 * Rapproche deux catalogues.
 * auto : un seul couple, même nom, même ville, les deux points à 150 m ou moins.
 * pending_review : plusieurs hôtels dans ce rayon, ou un nom plus long au même endroit.
 * Sans point, ou au-delà de 150 m, les hôtels restent séparés. Aucune chambre n’est lue ni fusionnée.
 */
export function proposeHotelLinks(hotels: HotelLinkCandidate[]): HotelLinkProposal[] {
  const seen = new Set<string>();
  const byCity = new Map<string, HotelLinkCandidate[]>();
  for (const hotel of hotels) {
    const city = cityLinkKey(hotel.city);
    const id = hotel.id.trim();
    const supplier = hotel.supplier.trim();
    if (!city || !id || !/^[a-z][a-z0-9_]{1,31}$/.test(supplier)) continue;
    const key = `${supplier}|${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = byCity.get(city) || [];
    list.push({ ...hotel, supplier, id, city: hotel.city });
    byCity.set(city, list);
  }
  const proposals: HotelLinkProposal[] = [];
  for (const group of byCity.values()) proposals.push(...matchCity(group));
  return proposals;
}

function matchCity(hotels: HotelLinkCandidate[]): HotelLinkProposal[] {
  const byName = new Map<string, HotelLinkCandidate[]>();
  for (const hotel of hotels) {
    const name = hotelLinkName(hotel.name, hotel.city);
    if (!substantial(name)) continue;
    const list = byName.get(name) || [];
    list.push(hotel);
    byName.set(name, list);
  }

  const out: HotelLinkProposal[] = [];
  const used = new Set<string>();
  for (const rows of byName.values()) {
    const perSupplier = new Map<string, HotelLinkCandidate[]>();
    for (const row of rows) {
      const list = perSupplier.get(row.supplier) || [];
      list.push(row);
      perSupplier.set(row.supplier, list);
    }
    const suppliers = [...perSupplier.keys()].sort();
    if (suppliers.length < 2) continue;
    for (let i = 0; i < suppliers.length; i += 1) {
      for (let j = i + 1; j < suppliers.length; j += 1) {
        const left = perSupplier.get(suppliers[i]) || [];
        const right = perSupplier.get(suppliers[j]) || [];
        if (left.length > MAX_SAME_NAME || right.length > MAX_SAME_NAME) continue;
        const pairs: NamePair[] = [];
        for (const one of left) {
          for (const other of right) {
            const meters = metersBetween(one, other);
            if (meters == null || meters > GPS_MATCH_METERS) continue;
            pairs.push({ left: one, right: other, meters });
          }
        }
        if (pairs.length === 1) {
          const row = proposal(pairs[0].left, pairs[0].right, 100, "name_city_gps", "auto");
          if (row) {
            out.push(row);
            used.add(`${pairs[0].left.supplier}|${pairs[0].left.id}`);
            used.add(`${pairs[0].right.supplier}|${pairs[0].right.id}`);
          }
          continue;
        }
        for (const pair of pairs) {
          const row = proposal(pair.left, pair.right, 48, "name_city_gps", "pending_review");
          if (row) out.push(row);
        }
      }
    }
  }

  out.push(...fuzzyCity(hotels, used, new Set(out.map(pairKey))));
  return out;
}

function nameContains(shorter: string, longer: string) {
  const small = shorter.split(" ").filter(Boolean);
  const big = new Set(longer.split(" ").filter(Boolean));
  if (small.length < 1 || small.length >= big.size) return false;
  return small.every((token) => big.has(token));
}

function fuzzyCity(hotels: HotelLinkCandidate[], used: Set<string>, taken: Set<string>): HotelLinkProposal[] {
  const located = hotels.filter(hasGps);
  if (located.length > 800) return [];
  const neighbors = new Map<string, HotelLinkCandidate[]>();
  for (let i = 0; i < located.length; i += 1) {
    for (let j = i + 1; j < located.length; j += 1) {
      const left = located[i];
      const right = located[j];
      if (left.supplier === right.supplier) continue;
      if (used.has(`${left.supplier}|${left.id}`) || used.has(`${right.supplier}|${right.id}`)) continue;
      const meters = metersBetween(left, right);
      if (meters == null || meters > GPS_MATCH_METERS) continue;
      const leftName = hotelLinkName(left.name, left.city);
      const rightName = hotelLinkName(right.name, right.city);
      if (!substantial(leftName) || !substantial(rightName) || leftName === rightName) continue;
      const contained = leftName.length <= rightName.length ? nameContains(leftName, rightName) : nameContains(rightName, leftName);
      if (!contained) continue;
      const leftKey = `${left.supplier}|${left.id}`;
      const rightKey = `${right.supplier}|${right.id}`;
      neighbors.set(leftKey, [...(neighbors.get(leftKey) || []), right]);
      neighbors.set(rightKey, [...(neighbors.get(rightKey) || []), left]);
    }
  }
  const blocked = new Set([...neighbors].filter(([, list]) => list.length > 2).map(([key]) => key));
  const out: HotelLinkProposal[] = [];
  const emitted = new Set<string>();
  for (const [key, list] of neighbors) {
    if (blocked.has(key)) continue;
    const [supplier, id] = key.split("|");
    const hotel = located.find((row) => row.supplier === supplier && row.id === id);
    if (!hotel) continue;
    for (const other of list) {
      const otherKey = `${other.supplier}|${other.id}`;
      if (blocked.has(otherKey)) continue;
      const row = proposal(hotel, other, list.length === 1 ? 64 : 42, "name_city_gps", "pending_review");
      if (!row) continue;
      const idKey = pairKey(row);
      if (taken.has(idKey) || emitted.has(idKey)) continue;
      emitted.add(idKey);
      out.push(row);
    }
  }
  return out;
}

/** Un lien confirmé ou refusé n’est pas réécrit. Les autres propositions sont rejouées. */
export function planLinkWrites(existing: StoredHotelLink[], proposed: HotelLinkProposal[]) {
  const locked = new Set(
    existing.filter((row) => row.status === "confirmed" || row.status === "rejected").map(pairKey)
  );
  const writes = proposed.filter((row) => !locked.has(pairKey(row)));
  return { writes, skipped: proposed.length - writes.length };
}

export function reviewLinkStatus(decision: unknown): "confirmed" | "rejected" | null {
  if (decision === "confirm") return "confirmed";
  if (decision === "reject") return "rejected";
  return null;
}

/** Terme de recherche staff, sans jokers PostgREST. */
export function hotelLinkSearchNeedle(raw: string) {
  return raw.replace(/[%_*,()\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** Variantes accentuée et sans accent, pour retrouver « Hôtel de Sers » et « Hotel De Sers ». */
export function hotelLinkSearchVariants(raw: string) {
  const needle = hotelLinkSearchNeedle(raw);
  if (needle.length < 2) return [] as string[];
  const folded = needle.normalize("NFD").replace(/\p{M}/gu, "");
  return [...new Set([needle, folded].filter((value) => value.length >= 2))];
}
