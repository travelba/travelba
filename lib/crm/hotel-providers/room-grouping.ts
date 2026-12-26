import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { sortShownHotelRates, type ShownHotelRate } from "./unified-rooms-view";

/** Identité physique d’une chambre, hors pension et conditions tarifaires. */
export type RoomIdentity = {
  kind: string;
  qualities: string[];
  bedrooms: number | null;
  bed: string | null;
  view: string | null;
  extras: string[];
  family: boolean;
  club: boolean;
  connecting: boolean;
  corner: boolean;
  capacity: number | null;
  /** Nom d’hôtel distinctif (Loft, Garden…) absent du vocabulaire générique. */
  named: string[];
};

export type GroupableRoomRate = ShownHotelRate & {
  rgExt?: Record<string, number> | null;
  roomImages?: string[];
  roomAmenities?: string[];
  roomDescription?: string | null;
};

export type GroupedHotelRoom<T extends GroupableRoomRate> = {
  key: string;
  name: string;
  rates: T[];
  images: string[];
  amenities: string[];
  description: string | null;
  capacity: number | null;
  providers: string[];
  best: T;
};

const NOISE_PHRASES = [
  "daily breakfast for two guests",
  "breakfast for two guests",
  "petit dejeuner inclus",
  "petit-dejeuner inclus",
  "breakfast included",
  "with breakfast",
  "bed and breakfast",
  "bed breakfast",
  "complimentary breakfast",
  "daily breakfast",
  "breakfast for two",
  "room only",
  "chambre seule",
  "non refundable",
  "non remboursable",
  "free cancellation",
  "annulation gratuite",
  "member rate",
  "tarif membre",
  "preferential rate",
  "preferred rate",
  "special offer",
  "offre speciale",
  "early bird",
  "advance purchase",
  "achat anticipe",
  "pay at hotel",
  "pay at the hotel",
  "paiement a l hotel",
  "prepaid",
  "prepaye",
  "half board",
  "demi pension",
  "full board",
  "pension complete",
  "all inclusive",
  "tout compris",
  "flexible rate",
  "best available rate",
  "meilleur tarif disponible",
].sort((a, b) => b.length - a.length);

const PHRASES: Array<[RegExp, string]> = [
  [/\bde luxe\b/g, " deluxe "],
  [/\bsuite junior\b/g, " juniorsuite "],
  [/\bjunior suites?\b/g, " juniorsuite "],
  [/\bgrand lit\b/g, " king "],
  [/\blit king\b/g, " king "],
  [/\blit queen\b/g, " queen "],
  [/\blits? jumeaux\b/g, " twin "],
  [/\blit double\b/g, " doublebed "],
  [/\blit simple\b/g, " single "],
  [/\b2 queens?\b/g, " twoqueen "],
  [/\bdeux queens?\b/g, " twoqueen "],
  [/\b2 lits? queen\b/g, " twoqueen "],
  [/\bpartial sea view\b/g, " partialsea "],
  [/\bpartial ocean view\b/g, " partialsea "],
  [/\bvue mer partielle\b/g, " partialsea "],
  [/\bsea view\b/g, " sea "],
  [/\bocean view\b/g, " sea "],
  [/\bvue mer\b/g, " sea "],
  [/\bvue ocean\b/g, " sea "],
  [/\bcity view\b/g, " cityview "],
  [/\bvue ville\b/g, " cityview "],
  [/\bgarden view\b/g, " gardenview "],
  [/\bvue jardin\b/g, " gardenview "],
  [/\bgarden suite\b/g, " suite gardenview "],
  [/\bsuite garden\b/g, " suite gardenview "],
  [/\bgarden room\b/g, " room gardenview "],
  [/\bpool view\b/g, " poolview "],
  [/\bvue piscine\b/g, " poolview "],
  [/\bcourtyard view\b/g, " courtyard "],
  [/\bvue cour\b/g, " courtyard "],
  [/\bpark view\b/g, " parkview "],
  [/\bvue parc\b/g, " parkview "],
  [/\blandmark view\b/g, " landmark "],
  [/\bvue monument\b/g, " landmark "],
  [/\bmountain view\b/g, " mountain "],
  [/\bvue montagne\b/g, " mountain "],
  [/\briver view\b/g, " river "],
  [/\bvue riviere\b/g, " river "],
  [/\bvue fleuve\b/g, " river "],
  [/\bharbou?r view\b/g, " harbour "],
  [/\bvue port\b/g, " harbour "],
  [/\bprivate pool\b/g, " privatepool "],
  [/\bpiscine privee\b/g, " privatepool "],
  [/\bbain a remous\b/g, " jacuzzi "],
];

const KIND_TOKENS: Record<string, string> = {
  juniorsuite: "junior_suite",
  suite: "suite",
  suites: "suite",
  studio: "studio",
  penthouse: "penthouse",
  villa: "villa",
  apartment: "apartment",
  appartement: "apartment",
  cottage: "cottage",
  bungalow: "bungalow",
  chalet: "chalet",
  room: "room",
  rooms: "room",
  chambre: "room",
  chambres: "room",
};

const QUALITY_TOKENS: Record<string, string> = {
  deluxe: "deluxe",
  superior: "superior",
  superieure: "superior",
  superieur: "superior",
  classic: "classic",
  classique: "classic",
  executive: "executive",
  prestige: "prestige",
  standard: "standard",
  signature: "signature",
  grand: "grand",
  grande: "grand",
  premier: "premier",
  premium: "premium",
  luxury: "luxury",
  privilege: "privilege",
  presidential: "presidential",
  presidentielle: "presidential",
  economy: "economy",
  economique: "economy",
  comfort: "comfort",
  confort: "comfort",
  business: "business",
};

const BED_TOKENS: Record<string, string> = {
  king: "king",
  queen: "queen",
  twin: "twin",
  jumeaux: "twin",
  double: "double",
  doublebed: "double",
  single: "single",
  simple: "single",
  triple: "triple",
  twoqueen: "2_queen",
};

const VIEW_TOKENS: Record<string, string> = {
  sea: "sea",
  ocean: "sea",
  partialsea: "partial_sea",
  cityview: "city",
  gardenview: "garden",
  poolview: "pool",
  courtyard: "courtyard",
  parkview: "park",
  landmark: "landmark",
  mountain: "mountain",
  montagne: "mountain",
  river: "river",
  harbour: "harbour",
  harbor: "harbour",
};

const EXTRA_TOKENS: Record<string, string> = {
  balcony: "balcony",
  balcon: "balcony",
  terrace: "terrace",
  terrasse: "terrace",
  patio: "patio",
  jacuzzi: "jacuzzi",
  kitchen: "kitchen",
  kitchenette: "kitchen",
  cuisine: "kitchen",
  privatepool: "private_pool",
  accessible: "accessible",
  pmr: "accessible",
  disabled: "accessible",
  handicap: "accessible",
};

const STOP = new Set([
  "with",
  "avec",
  "and",
  "et",
  "the",
  "a",
  "an",
  "of",
  "de",
  "du",
  "des",
  "la",
  "le",
  "les",
  "lit",
  "lits",
  "bed",
  "beds",
  "vue",
  "view",
  "views",
  "type",
  "guest",
  "guests",
  "pour",
  "for",
]);

/** Bruit RateHawk / mentions de lit, hors nom de catégorie. */
const NAMED_IGNORE = new Set([
  ...STOP,
  "size",
  "soumis",
  "disponibilite",
  "availability",
  "subject",
  "est",
  "the",
]);

const RG_CLASS: Record<number, string> = {
  3: "room",
  4: "junior_suite",
  5: "suite",
  6: "apartment",
  7: "studio",
  8: "villa",
  9: "cottage",
  17: "bungalow",
  18: "chalet",
};

const RG_QUALITY: Record<number, string> = {
  1: "economy",
  2: "standard",
  3: "comfort",
  4: "business",
  5: "superior",
  6: "deluxe",
  7: "premier",
  8: "executive",
  9: "presidential",
  17: "premium",
  18: "classic",
  20: "grand",
  21: "luxury",
  23: "prestige",
  24: "privilege",
};

const RG_BED: Record<number, string> = {
  2: "single",
  3: "double",
  4: "twin",
};

const RG_VIEW: Record<number, string> = {
  5: "city",
  6: "courtyard",
  8: "garden",
  17: "harbour",
  22: "mountain",
  23: "sea",
  25: "park",
  26: "partial_sea",
  27: "partial_sea",
  29: "pool",
  30: "river",
  31: "sea",
};

const KIND_FR: Record<string, string> = {
  room: "Chambre",
  junior_suite: "Suite junior",
  suite: "Suite",
  studio: "Studio",
  penthouse: "Penthouse",
  villa: "Villa",
  apartment: "Appartement",
  cottage: "Cottage",
  bungalow: "Bungalow",
  chalet: "Chalet",
};

const QUALITY_FR: Record<string, string> = {
  deluxe: "deluxe",
  superior: "supérieure",
  classic: "classique",
  executive: "executive",
  prestige: "prestige",
  standard: "standard",
  signature: "signature",
  grand: "grand",
  premier: "premier",
  premium: "premium",
  luxury: "de luxe",
  privilege: "privilège",
  presidential: "présidentielle",
  economy: "économique",
  comfort: "confort",
  business: "business",
  family: "familiale",
  club: "club",
};

const BED_FR: Record<string, string> = {
  king: "lit king",
  queen: "lit queen",
  twin: "lits jumeaux",
  double: "lit double",
  single: "lit simple",
  triple: "triple",
  "2_queen": "2 lits queen",
};

const VIEW_FR: Record<string, string> = {
  sea: "vue mer",
  partial_sea: "vue mer partielle",
  city: "vue ville",
  garden: "vue jardin",
  pool: "vue piscine",
  courtyard: "vue cour",
  park: "vue parc",
  landmark: "vue monument",
  mountain: "vue montagne",
  river: "vue rivière",
  harbour: "vue port",
};

const EXTRA_FR: Record<string, string> = {
  balcony: "balcon",
  terrace: "terrasse",
  patio: "patio",
  jacuzzi: "jacuzzi",
  kitchen: "kitchenette",
  private_pool: "piscine privée",
  accessible: "accessible",
};

const BEDROOM_WORDS: Record<string, number> = {
  one: 1,
  une: 1,
  two: 2,
  deux: 2,
  three: 3,
  trois: 3,
  four: 4,
  quatre: 4,
  five: 5,
  cinq: 5,
  six: 6,
};

function rgNumber(rg: Record<string, number> | null | undefined, field: string) {
  const value = rg?.[field];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function stripNoise(folded: string) {
  let work = ` ${folded} `;
  for (const phrase of NOISE_PHRASES) {
    const needle = foldHotelLabel(phrase);
    if (!needle) continue;
    work = work.replace(new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), " ");
  }
  return work.replace(/\s+/g, " ").trim();
}

function applyPhrases(folded: string) {
  let work = ` ${folded} `;
  for (const [pattern, token] of PHRASES) work = work.replace(pattern, token);
  return work.replace(/\s+/g, " ").trim();
}

function bedroomCount(folded: string): number | null {
  const match = folded.match(/\b(\d+|one|two|three|four|five|six|une|deux|trois|quatre|cinq)\s+(?:bedrooms?|chambres?)\b/);
  if (!match) return null;
  const raw = match[1]!;
  if (/^\d+$/.test(raw)) {
    const value = Number(raw);
    return value >= 1 && value <= 6 ? value : null;
  }
  return BEDROOM_WORDS[raw] ?? null;
}

function emptyIdentity(): RoomIdentity {
  return {
    kind: "room",
    qualities: [],
    bedrooms: null,
    bed: null,
    view: null,
    extras: [],
    family: false,
    club: false,
    connecting: false,
    corner: false,
    capacity: null,
    named: [],
  };
}

function uniqueSorted(values: string[]) {
  return [...new Set(values.filter(Boolean))].sort();
}

/** Lit le nom, puis complète avec `rg_ext` seulement si le nom ne dit rien. */
export function parseRoomIdentity(input: {
  roomName?: string | null;
  rgExt?: Record<string, number> | null;
}): RoomIdentity {
  const identity = emptyIdentity();
  const folded = applyPhrases(stripNoise(foldHotelLabel(input.roomName || "")));
  const bedroomsFromName = bedroomCount(folded);
  if (bedroomsFromName) identity.bedrooms = bedroomsFromName;
  const tokens = folded.split(" ").filter(Boolean);
  const kinds: string[] = [];
  const qualities: string[] = [];
  const extras: string[] = [];
  for (const token of tokens) {
    if (STOP.has(token) || /^\d+$/.test(token)) continue;
    if (token === "family" || token === "familiale") {
      identity.family = true;
      continue;
    }
    if (token === "club") {
      identity.club = true;
      continue;
    }
    if (token === "connecting" || token === "communicante" || token === "communicantes") {
      identity.connecting = true;
      continue;
    }
    if (token === "corner" || token === "angle") {
      identity.corner = true;
      continue;
    }
    if (token === "garden" && !kinds.length && !VIEW_TOKENS[token]) {
      identity.view = identity.view || "garden";
      continue;
    }
    if (KIND_TOKENS[token]) {
      kinds.push(KIND_TOKENS[token]!);
      continue;
    }
    if (QUALITY_TOKENS[token]) {
      qualities.push(QUALITY_TOKENS[token]!);
      continue;
    }
    if (BED_TOKENS[token]) {
      identity.bed = identity.bed || BED_TOKENS[token]!;
      continue;
    }
    if (VIEW_TOKENS[token]) {
      identity.view = identity.view || VIEW_TOKENS[token]!;
      continue;
    }
    if (EXTRA_TOKENS[token]) extras.push(EXTRA_TOKENS[token]!);
    else if (!NAMED_IGNORE.has(token)) identity.named.push(token);
  }
  identity.named = uniqueSorted(identity.named);
  if (kinds.includes("junior_suite")) identity.kind = "junior_suite";
  else if (kinds.includes("penthouse")) identity.kind = "penthouse";
  else if (kinds.find((kind) => kind !== "room")) identity.kind = kinds.find((kind) => kind !== "room")!;
  else identity.kind = "room";
  identity.qualities = uniqueSorted(qualities);
  identity.extras = uniqueSorted(extras);

  const rg = input.rgExt;
  if (rg) {
    const rgKind = RG_CLASS[rgNumber(rg, "class")];
    if (identity.kind === "room" && rgKind && rgKind !== "room") identity.kind = rgKind;
    const rgQuality = RG_QUALITY[rgNumber(rg, "quality")];
    if (!identity.qualities.length && rgQuality) identity.qualities = [rgQuality];
    const rgBed = RG_BED[rgNumber(rg, "bedding")];
    if (!identity.bed && rgBed) identity.bed = rgBed;
    const rgView = RG_VIEW[rgNumber(rg, "view")];
    if (!identity.view && rgView) identity.view = rgView;
    if (rgNumber(rg, "balcony") === 1 && !identity.extras.includes("balcony")) {
      identity.extras = uniqueSorted([...identity.extras, "balcony"]);
    }
    if (rgNumber(rg, "family") === 1) identity.family = true;
    if (rgNumber(rg, "club") === 1) identity.club = true;
    const rgBedrooms = rgNumber(rg, "bedrooms");
    if (identity.bedrooms == null && rgBedrooms >= 1) identity.bedrooms = rgBedrooms;
    const rgCapacity = rgNumber(rg, "capacity");
    if (rgCapacity >= 1) identity.capacity = rgCapacity;
    if (rgNumber(rg, "floor") === 1 && identity.kind === "room") identity.kind = "penthouse";
  }
  return identity;
}

function categoryKey(identity: RoomIdentity) {
  return [
    identity.kind,
    identity.qualities.join("+"),
    identity.view ?? "",
    identity.extras.join("+"),
    identity.family ? "family" : "",
    identity.club ? "club" : "",
    identity.connecting ? "connecting" : "",
    identity.corner ? "corner" : "",
    identity.named.join("+"),
  ].join("|");
}

function optionalNumberCompatible(left: number | null, right: number | null) {
  if (left == null || right == null) return true;
  return left === right;
}

export function roomIdentityKey(identity: RoomIdentity) {
  return `${categoryKey(identity)}|${identity.bedrooms ?? ""}|${identity.capacity ?? ""}|${identity.bed ?? ""}`;
}

function mergeIdentity(left: RoomIdentity, right: RoomIdentity): RoomIdentity {
  return {
    kind: left.kind !== "room" ? left.kind : right.kind,
    qualities: left.qualities.length ? left.qualities : right.qualities,
    bedrooms: left.bedrooms ?? right.bedrooms,
    bed: left.bed ?? right.bed,
    view: left.view ?? right.view,
    extras: uniqueSorted([...left.extras, ...right.extras]),
    family: left.family || right.family,
    club: left.club || right.club,
    connecting: left.connecting || right.connecting,
    corner: left.corner || right.corner,
    capacity: left.capacity ?? right.capacity,
    named: uniqueSorted([...left.named, ...right.named]),
  };
}

function sameCategory(left: RoomIdentity, right: RoomIdentity) {
  return (
    categoryKey(left) === categoryKey(right) &&
    optionalNumberCompatible(left.bedrooms, right.bedrooms) &&
    optionalNumberCompatible(left.capacity, right.capacity)
  );
}

function bedsCompatible(left: RoomIdentity, right: RoomIdentity) {
  if (!left.bed || !right.bed) return true;
  return left.bed === right.bed;
}

/** Titre français lisible, sans inventer un attribut absent. */
export function frenchGroupedRoomName(identity: RoomIdentity, fallback: string) {
  const kind = KIND_FR[identity.kind] || "Chambre";
  const qualities = identity.qualities.map((quality) => QUALITY_FR[quality] || quality);
  if (identity.family) qualities.push(QUALITY_FR.family!);
  if (identity.club) qualities.push(QUALITY_FR.club!);
  const head = [kind, ...qualities].join(" ");
  const bits = [head];
  if (identity.bedrooms) bits.push(identity.bedrooms === 1 ? "1 chambre" : `${identity.bedrooms} chambres`);
  if (identity.corner) bits.push("angle");
  if (identity.connecting) bits.push("communicante");
  if (identity.bed && BED_FR[identity.bed]) bits.push(BED_FR[identity.bed]!);
  if (identity.view && VIEW_FR[identity.view]) bits.push(VIEW_FR[identity.view]!);
  for (const extra of identity.extras) {
    if (EXTRA_FR[extra]) bits.push(EXTRA_FR[extra]!);
  }
  const title = bits.join(", ");
  const foldedTitle = foldHotelLabel(title);
  const missingNamed = identity.named.filter((token) => !foldedTitle.includes(token));
  if (missingNamed.length) {
    const kept = fallback.replace(/\s+/g, " ").trim();
    if (kept) return kept;
  }
  return title.trim() || fallback.trim() || "Chambre";
}

/** Nom de carte : le français unifié, sinon le vrai nom fournisseur s’il est plus lisible. */
export function groupedRoomDisplayName(identity: RoomIdentity, rates: Array<{ roomName?: string | null }>) {
  const names = rates.map((rate) => (rate.roomName || "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const fallback =
    names.find((name) => identity.named.every((token) => foldHotelLabel(name).includes(token))) ||
    names[0] ||
    "Chambre";
  const unified = frenchGroupedRoomName(identity, fallback);
  const foldedUnified = foldHotelLabel(unified);
  const branded = names.find((name) => {
    const folded = foldHotelLabel(name);
    if (!folded || folded === foldedUnified) return false;
    if (identity.named.length && identity.named.every((token) => folded.includes(token))) return true;
    if (identity.view && folded.includes(identity.view) && !/\b(vue|view)\b/.test(folded) && folded.split(" ").length <= 3) {
      return true;
    }
    if (identity.corner && /\b(corner|angle)\b/.test(folded) && folded.split(" ").length <= 3) return true;
    return false;
  });
  if (branded) return branded;
  const generic = /^(chambre( standard)?|suite(, lit double)?|appartement)$/i.test(foldedUnified);
  if (generic) {
    const precise = names.find((name) => foldHotelLabel(name) !== foldedUnified && name.length > unified.length);
    if (precise) return precise;
  }
  return unified;
}

function pickImages(rates: GroupableRoomRate[]) {
  const ranked = [...rates].sort((a, b) => (b.roomImages?.length || 0) - (a.roomImages?.length || 0));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const rate of ranked) {
    for (const url of rate.roomImages || []) {
      if (!url || seen.has(url)) continue;
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

function pickAmenities(rates: GroupableRoomRate[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const rate of rates) {
    for (const amenity of rate.roomAmenities || []) {
      const key = foldHotelLabel(amenity);
      if (!amenity || seen.has(key)) continue;
      seen.add(key);
      out.push(amenity);
    }
  }
  return out;
}

function pickDescription(rates: GroupableRoomRate[]) {
  return rates.map((rate) => rate.roomDescription?.trim() || "").find(Boolean) || null;
}

function providersOf(rates: GroupableRoomRate[]) {
  return [...new Set(rates.map((rate) => rate.source).filter(Boolean))];
}

type Cluster<T extends GroupableRoomRate> = {
  identity: RoomIdentity;
  rates: T[];
};

/**
 * Une carte par chambre équivalente. Un tarif sans équivalent reste seul.
 * Aucun tarif n’est retiré.
 */
export function groupEquivalentRooms<T extends GroupableRoomRate>(rates: T[]): GroupedHotelRoom<T>[] {
  const clusters: Cluster<T>[] = [];
  for (const rate of rates) {
    const identity = parseRoomIdentity({ roomName: rate.roomName, rgExt: rate.rgExt });
    const found = clusters.findIndex(
      (cluster) =>
        sameCategory(cluster.identity, identity) &&
        (cluster.identity.bed || "") === (identity.bed || "")
    );
    if (found < 0) clusters.push({ identity, rates: [rate] });
    else {
      clusters[found]!.rates.push(rate);
      clusters[found]!.identity = mergeIdentity(clusters[found]!.identity, identity);
    }
  }

  const unspecified = clusters
    .map((cluster, index) => ({ cluster, index }))
    .filter((row) => !row.cluster.identity.bed);
  const consumed = new Set<number>();
  for (const row of unspecified) {
    if (consumed.has(row.index)) continue;
    const matches = clusters
      .map((cluster, index) => ({ cluster, index }))
      .filter(
        (other) =>
          other.index !== row.index &&
          !consumed.has(other.index) &&
          other.cluster.identity.bed &&
          sameCategory(row.cluster.identity, other.cluster.identity) &&
          bedsCompatible(row.cluster.identity, other.cluster.identity)
      );
    const beds = [...new Set(matches.map((other) => other.cluster.identity.bed))];
    if (beds.length !== 1) continue;
    const target = matches[0]!;
    target.cluster.rates.push(...row.cluster.rates);
    target.cluster.identity = mergeIdentity(target.cluster.identity, row.cluster.identity);
    consumed.add(row.index);
  }

  const grouped = clusters
    .filter((_, index) => !consumed.has(index))
    .map((cluster) => {
      const sorted = sortShownHotelRates(cluster.rates);
      return {
        key: roomIdentityKey(cluster.identity),
        name: groupedRoomDisplayName(cluster.identity, sorted),
        rates: sorted,
        images: pickImages(sorted),
        amenities: pickAmenities(sorted),
        description: pickDescription(sorted),
        capacity: cluster.identity.capacity,
        providers: providersOf(sorted),
        best: sorted[0]!,
      };
    })
    .sort((left, right) => {
      const order = sortShownHotelRates([left.best, right.best]);
      if (order[0] === left.best && order[1] === right.best) {
        return left.best === right.best ? 0 : -1;
      }
      return 1;
    });

  const kept = grouped.reduce((count, group) => count + group.rates.length, 0);
  if (kept !== rates.length) {
    throw new Error("Le regroupement des chambres a perdu un tarif.");
  }
  return grouped;
}

export function groupedRoomProviderLabel(count: number) {
  return count > 1 ? `${count} fournisseurs` : "";
}

export function supplierRoomLabelDiffers(unified: string, supplier: string) {
  const left = foldHotelLabel(unified);
  const right = foldHotelLabel(supplier);
  return Boolean(right) && left !== right;
}

/** Annulation comparable. Un inconnu n’est jamais classé annulable. */
export type RateCancellationKind = "refundable" | "non_refundable" | "unknown";

/** Pension comparable. Les régimes restent distincts du petit-déjeuner seul. */
export type RateBoardKind = "breakfast" | "room_only" | "half_board" | "full_board" | "all_inclusive" | "unknown";

export type RateCriteriaFilter = "all" | "refundable" | "breakfast";

export type RateCriteriaInput = {
  board?: { code?: string; label?: string } | null;
  cancellation?: { text?: string | null; refundable?: boolean | null } | null;
};

export type CriteriaRateGroup<T extends GroupableRoomRate> = {
  key: string;
  cancellation: RateCancellationKind;
  board: RateBoardKind;
  cancellationLabel: string;
  boardLabel: string;
  rates: T[];
  best: T;
  providers: string[];
};

const CANCELLATION_LABEL: Record<RateCancellationKind, string> = {
  refundable: "Annulable",
  non_refundable: "Non remboursable",
  unknown: "Conditions à vérifier",
};

const BOARD_LABEL: Record<RateBoardKind, string> = {
  breakfast: "Petit-déjeuner inclus",
  room_only: "Sans petit-déjeuner",
  half_board: "Demi-pension",
  full_board: "Pension complète",
  all_inclusive: "Tout inclus",
  unknown: "Pension à vérifier",
};

const BOARD_CODE: Record<string, RateBoardKind> = {
  BB: "breakfast",
  RO: "room_only",
  HB: "half_board",
  FB: "full_board",
  AI: "all_inclusive",
};

const NON_REFUNDABLE_TEXT =
  /\b(non remboursable|non refundable|not refundable|non cancellable|non annulable|sans remboursement)\b/;
const REFUNDABLE_TEXT =
  /\b(annulation gratuite|free cancellation|fully refundable|remboursable|refundable|annulable)\b/;

function cancellationTextOf(rate: RateCriteriaInput) {
  return foldHotelLabel(rate.cancellation?.text || "");
}

/**
 * Annulable seulement si le fournisseur le dit clairement.
 * Texte vide, contradictoire ou absent : Conditions à vérifier.
 */
export function rateCancellationKind(rate: RateCriteriaInput): RateCancellationKind {
  const text = cancellationTextOf(rate);
  const saysNonRefundable = Boolean(text) && NON_REFUNDABLE_TEXT.test(text);
  const saysRefundable = Boolean(text) && !saysNonRefundable && REFUNDABLE_TEXT.test(text);
  const flag = rate.cancellation?.refundable;

  if (flag === true) {
    if (saysNonRefundable) return "unknown";
    return "refundable";
  }
  if (saysRefundable) return "unknown";
  if (saysNonRefundable) return "non_refundable";
  if (flag === false && text) return "non_refundable";
  return "unknown";
}

function boardKindFromLabel(label: string): RateBoardKind | null {
  const text = foldHotelLabel(label);
  if (!text) return null;
  if (/\b(tout compris|tout inclus|all inclusive|ultra all|soft all)\b/.test(text)) return "all_inclusive";
  if (/\b(pension complete|full board)\b/.test(text)) return "full_board";
  if (/\b(demi pension|half board)\b/.test(text)) return "half_board";
  if (/\b(petit dejeuner|breakfast|bed and breakfast)\b/.test(text) && !/\b(non inclus|not included|sans petit dejeuner|exclu)\b/.test(text)) {
    return "breakfast";
  }
  if (/\b(sans repas|sans petit dejeuner|chambre seule|room only|nomeal|no meals?|logement seul|hebergement seul)\b/.test(text)) {
    return "room_only";
  }
  if (text === "ro" || text === "bb" || text === "hb" || text === "fb" || text === "ai") {
    return BOARD_CODE[text.toUpperCase()] || null;
  }
  return null;
}

/** Pension à partir du code, sinon du libellé. Sans indice : pension à vérifier. */
export function rateBoardKind(rate: RateCriteriaInput): RateBoardKind {
  const code = (rate.board?.code || "").trim().toUpperCase();
  if (code && BOARD_CODE[code]) return BOARD_CODE[code]!;
  return boardKindFromLabel(rate.board?.label || "") || "unknown";
}

export function rateCancellationLabel(kind: RateCancellationKind) {
  return CANCELLATION_LABEL[kind];
}

export function rateBoardLabel(kind: RateBoardKind) {
  return BOARD_LABEL[kind];
}

export function rateCriteriaKey(rate: RateCriteriaInput) {
  return `${rateCancellationKind(rate)}|${rateBoardKind(rate)}`;
}

export function rateIncludesBreakfast(rate: RateCriteriaInput) {
  const kind = rateBoardKind(rate);
  return kind === "breakfast" || kind === "half_board" || kind === "full_board" || kind === "all_inclusive";
}

export function rateMatchesCriteriaFilter(rate: RateCriteriaInput, filter: RateCriteriaFilter) {
  if (filter === "refundable") return rateCancellationKind(rate) === "refundable";
  if (filter === "breakfast") return rateIncludesBreakfast(rate);
  return true;
}

export function filterRatesByCriteria<T extends RateCriteriaInput>(rates: T[], filter: RateCriteriaFilter): T[] {
  if (filter === "all") return rates;
  return rates.filter((rate) => rateMatchesCriteriaFilter(rate, filter));
}

/**
 * Sous-groupes d’une chambre : mêmes conditions d’annulation et même pension.
 * Tri par prix net croissant. Aucun tarif n’est retiré.
 */
export function groupRatesByCriteria<T extends GroupableRoomRate>(rates: T[]): CriteriaRateGroup<T>[] {
  const buckets = new Map<string, T[]>();
  for (const rate of rates) {
    const key = rateCriteriaKey(rate);
    const list = buckets.get(key);
    if (list) list.push(rate);
    else buckets.set(key, [rate]);
  }

  const grouped = [...buckets.entries()]
    .map(([key, rows]) => {
      const sorted = sortShownHotelRates(rows);
      const cancellation = rateCancellationKind(sorted[0]!);
      const board = rateBoardKind(sorted[0]!);
      return {
        key,
        cancellation,
        board,
        cancellationLabel: rateCancellationLabel(cancellation),
        boardLabel: rateBoardLabel(board),
        rates: sorted,
        best: sorted[0]!,
        providers: providersOf(sorted),
      };
    })
    .sort((left, right) => {
      const order = sortShownHotelRates([left.best, right.best]);
      if (order[0] === left.best && order[1] === right.best) {
        return left.best === right.best ? 0 : -1;
      }
      return 1;
    });

  const kept = grouped.reduce((count, group) => count + group.rates.length, 0);
  if (kept !== rates.length) {
    throw new Error("La catégorisation des tarifs a perdu un tarif.");
  }
  return grouped;
}

export function criteriaGroupHeading(
  group: Pick<CriteriaRateGroup<GroupableRoomRate>, "cancellationLabel" | "boardLabel" | "providers">,
  priceLabel: string
) {
  const providers = groupedRoomProviderLabel(group.providers.length);
  return providers
    ? `${group.cancellationLabel} · ${group.boardLabel} · dès ${priceLabel} · ${providers}`
    : `${group.cancellationLabel} · ${group.boardLabel} · dès ${priceLabel}`;
}

export function isCheapestRateInGroup<T>(rates: T[], rate: T) {
  return rates.length >= 2 && rates[0] === rate;
}
