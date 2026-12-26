import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import {
  matchRoomGroup,
  rgExtEqual,
  titledParagraphs,
  type RgExt,
  type RoomGroupStatic,
} from "@/lib/crm/ratehawk/display";
import { formatRatehawkDeskImages } from "./desk-photos";

/** Description d’hôtel ou de chambre, déjà nettoyée. */
export type DeskDescriptionBlock = { title: string; text: string };

const ROOM_PHOTO_CAP = 8;
const AMENITY_CAP = 16;
const DESCRIPTION_CAP = 1_200;

const ROOM_AMENITY_FR: Record<string, string> = {
  "air-conditioning": "Climatisation",
  air_conditioning: "Climatisation",
  "air conditioning": "Climatisation",
  balcony: "Balcon",
  bath: "Baignoire",
  bathrobe: "Peignoir",
  bathroom: "Salle de bain",
  "private-bathroom": "Salle de bain privative",
  "private bathroom": "Salle de bain privative",
  "shared-bathroom": "Salle de bain partagée",
  "shared bathroom": "Salle de bain partagée",
  beachfront: "Front de mer",
  "blackout-blinds": "Rideaux occultants",
  "tea-coffee": "Thé et café",
  "tea-or-coffee": "Thé ou café",
  tea: "Thé",
  coffee: "Café",
  desk: "Bureau",
  dishwasher: "Lave-vaisselle",
  hairdryer: "Sèche-cheveux",
  "hair-dryer": "Sèche-cheveux",
  heating: "Chauffage",
  iron: "Fer à repasser",
  kitchen: "Cuisine",
  kitchenette: "Kitchenette",
  microwave: "Micro-ondes",
  minibar: "Minibar",
  "mini-bar": "Minibar",
  safe: "Coffre-fort",
  shower: "Douche",
  slippers: "Chaussons",
  soundproofing: "Insonorisation",
  television: "Télévision",
  tv: "Télévision",
  terrace: "Terrasse",
  toiletries: "Produits d’accueil",
  towels: "Serviettes",
  washer: "Lave-linge",
  "washing-machine": "Lave-linge",
  wifi: "Wifi",
  "wi-fi": "Wifi",
  "free-wifi": "Wifi",
  window: "Fenêtre",
  "sea-view": "Vue mer",
  "city-view": "Vue ville",
  "garden-view": "Vue jardin",
  "with-view": "Vue",
  fan: "Ventilateur",
  hypoallergenic: "Hypoallergénique",
  telephone: "Téléphone",
  mirror: "Miroir",
  fridge: "Réfrigérateur",
  refrigerator: "Réfrigérateur",
  wardrobe: "Armoire",
  "dining-area": "Coin repas",
  workstation: "Bureau",
  water: "Eau",
  bedsheets: "Draps",
  "private-entrance": "Entrée privée",
  "private entrance": "Entrée privée",
  "extra-bed": "Lit supplémentaire",
  sofa: "Canapé",
  "sofa-bed": "Canapé-lit",
  "tea-coffee-maker": "Bouilloire",
  kettle: "Bouilloire",
  "coffee-machine": "Machine à café",
  "flat-screen-tv": "Télévision à écran plat",
  "cable-tv": "Télévision câblée",
  "satellite-tv": "Télévision satellite",
  "wake-up-service": "Service de réveil",
  "room-service": "Service en chambre",
  "daily-housekeeping": "Ménage quotidien",
  closet: "Penderie",
  "upper-floors-only": "Étages élevés",
  accessible: "Accessible",
  "wheelchair-accessible": "Accessible en fauteuil",
  "non-smoking": "Non-fumeur",
  smoking: "Fumeur",
  "soundproof-windows": "Fenêtres insonorisées",
  patio: "Patio",
  garden: "Jardin",
  pool: "Piscine",
  "private-pool": "Piscine privée",
  jacuzzi: "Jacuzzi",
  sauna: "Sauna",
  fireplace: "Cheminée",
  "laptop-safe": "Coffre pour ordinateur",
  "dining-table": "Table à manger",
  "seating-area": "Coin salon",
  "sitting-area": "Coin salon",
  "dressing-room": "Dressing",
  "walk-in-closet": "Dressing",
  "rain-shower": "Douche à l’italienne",
  bidet: "Bidet",
  "iron-board": "Table à repasser",
  "ironing-facilities": "Fer et table à repasser",
  "mini-fridge": "Mini-réfrigérateur",
  "electric-kettle": "Bouilloire",
  "bottled-water": "Eau en bouteille",
  "free-toiletries": "Produits d’accueil",
  "toilet": "Toilettes",
  "towels-and-linen": "Linge et serviettes",
  "air-conditioning-control": "Climatisation réglable",
  "blackout-curtains": "Rideaux occultants",
  "soundproof": "Insonorisation",
  "carpeted": "Moquette",
  "hardwood-floors": "Parquet",
  "tile-floors": "Carrelage",
  "connecting-rooms": "Chambres communicantes",
  "family-room": "Chambre familiale",
  "children-highchair": "Chaise haute",
  "baby-cot": "Lit bébé",
  crib: "Lit bébé",
};

function clipText(value: string, max = DESCRIPTION_CAP) {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function stripTags(value: string) {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/** Coquilles fréquentes des textes RateHawk. Le fond n’est pas réécrit. */
export function polishDeskText(value: string) {
  return value
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2018\u2019]/g, "’")
    .replace(/"{2,}/g, '"')
    .replace(/'{2,}/g, "'")
    .replace(/«\s*«/g, "«")
    .replace(/»\s*»/g, "»")
    .replace(/àà+/gi, "à")
    .replace(/Àà+/g, "À")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

/** Texte fournisseur lisible. Rien n’est inventé. */
export function cleanDeskText(value: unknown, max = DESCRIPTION_CAP): string {
  if (typeof value !== "string") return "";
  return clipText(polishDeskText(stripTags(value)), max);
}

function descriptionLooksClean(value: string) {
  if (!value.trim()) return false;
  if (/àà/i.test(value)) return false;
  if (/bienvenue au hôtel/i.test(value)) return false;
  return true;
}

/** Garde la description déjà lue si elle est propre. Sinon le texte entrant, nettoyé. */
export function preferDeskDescription(current?: string | null, incoming?: string | null) {
  const kept = cleanDeskText(current || "");
  const next = cleanDeskText(incoming || "");
  if (kept && descriptionLooksClean(kept)) return kept;
  if (next) return next;
  return kept || null;
}

export function descriptionFromStruct(value: unknown): string {
  const blocks = titledParagraphs(value);
  if (!blocks.length) return "";
  return clipText(
    polishDeskText(
      blocks
        .map((block) => (block.title ? `${block.title}. ${block.text}` : block.text))
        .filter(Boolean)
        .join(" ")
    )
  );
}

export function descriptionBlocksFromStruct(value: unknown): DeskDescriptionBlock[] {
  return titledParagraphs(value)
    .map((block) => ({ title: clipText(polishDeskText(block.title), 80), text: clipText(polishDeskText(block.text)) }))
    .filter((block) => block.text);
}

/** Un avantage une fois : casse et espaces ignorés. */
function uniqueDeskBenefits(values: string[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of values) {
    const key = foldHotelLabel(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Little Emperors : description, puis le bloc d’avantages s’il est là. */
export function littleEmperorsHotelDescription(input: {
  description?: unknown;
  benefits?: unknown;
}): string {
  const description = cleanDeskText(input.description);
  const benefits = uniqueDeskBenefits(
    Array.isArray(input.benefits) ? input.benefits.map((item) => cleanDeskText(item, 160)).filter(Boolean) : []
  );
  if (description && benefits.length) return clipText(`${description} Avantages : ${benefits.join(" · ")}.`);
  if (description) return description;
  if (benefits.length) return clipText(`Avantages : ${benefits.join(" · ")}.`);
  return "";
}

export function frenchRoomAmenity(value: string): string {
  const raw = value.replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const key = raw.toLowerCase();
  if (ROOM_AMENITY_FR[key]) return ROOM_AMENITY_FR[key];
  const folded = key.replace(/[_-]+/g, " ");
  if (ROOM_AMENITY_FR[folded]) return ROOM_AMENITY_FR[folded];
  if (/[àâäéèêëïîôùûüçœ]/i.test(raw) || /^(salle|vue|lit|douche|bain|wifi|climatisation)\b/i.test(raw)) return raw;
  return folded.replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
}

export function frenchRoomAmenities(values: unknown, limit = AMENITY_CAP): string[] {
  const raw = Array.isArray(values) ? values : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const label = frenchRoomAmenity(item);
    const key = foldHotelLabel(label);
    if (!label || seen.has(key)) continue;
    seen.add(key);
    out.push(label);
    if (out.length >= limit) break;
  }
  return out;
}

export function roomGroupsOf(value: unknown): RoomGroupStatic[] {
  if (!Array.isArray(value)) return [];
  const groups: RoomGroupStatic[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    groups.push({
      name: typeof row.name === "string" ? row.name : undefined,
      rg_ext: row.rg_ext && typeof row.rg_ext === "object" ? (row.rg_ext as RgExt) : undefined,
      images: row.images,
      images_ext: row.images_ext,
      room_amenities: Array.isArray(row.room_amenities)
        ? row.room_amenities.filter((amenity): amenity is string => typeof amenity === "string")
        : [],
    });
  }
  return groups;
}

function roomNameKey(value: string | null | undefined) {
  return foldHotelLabel(value || "");
}

/** `rg_ext` d’abord, puis le nom de chambre. */
export function matchDeskRoomGroup(
  input: { rgExt?: RgExt | null; roomName?: string | null },
  groups: RoomGroupStatic[]
): RoomGroupStatic | null {
  if (!groups.length) return null;
  const byRg = matchRoomGroup(input.rgExt, groups);
  if (byRg) return byRg;
  const needle = roomNameKey(input.roomName);
  if (!needle) return null;
  const exact = groups.find((group) => roomNameKey(group.name) === needle);
  if (exact) return exact;
  return (
    groups.find((group) => {
      const name = roomNameKey(group.name);
      return Boolean(name && (needle.includes(name) || name.includes(needle)));
    }) || null
  );
}

export function roomPhotosOf(group: RoomGroupStatic | null | undefined): string[] {
  if (!group) return [];
  return formatRatehawkDeskImages(group.images, group.images_ext, ROOM_PHOTO_CAP);
}

export function attachRatehawkRoomContent<
  T extends {
    source?: string;
    provider?: string;
    roomName: string;
    rgExt?: RgExt | null;
    roomImages?: string[];
    roomAmenities?: string[];
    room?: { images?: string[]; amenities?: string[]; rgExt?: RgExt | null };
  },
>(rate: T, groups: RoomGroupStatic[]): T {
  const provider = rate.source || rate.provider;
  if (provider !== "ratehawk") return rate;
  const group = matchDeskRoomGroup({ rgExt: rate.rgExt ?? rate.room?.rgExt, roomName: rate.roomName }, groups);
  const images = roomPhotosOf(group);
  const amenities = frenchRoomAmenities(group?.room_amenities?.length ? group.room_amenities : rate.roomAmenities || rate.room?.amenities);
  if (!group && !amenities.length) return rate;
  return {
    ...rate,
    roomImages: images.length ? images : rate.roomImages,
    roomAmenities: amenities.length ? amenities : rate.roomAmenities,
    room: rate.room
      ? {
          ...rate.room,
          images: images.length ? images : rate.room.images,
          amenities: amenities.length ? amenities : rate.room.amenities,
        }
      : rate.room,
  };
}

export function sameRgExt(left: RgExt | null | undefined, right: RgExt | null | undefined) {
  return rgExtEqual(left, right);
}
