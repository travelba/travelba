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
  beachfront: "Front de mer",
  "blackout-blinds": "Rideaux occultants",
  "tea-coffee": "Thé et café",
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
  wifi: "Wifi",
  "wi-fi": "Wifi",
  "free-wifi": "Wifi",
  window: "Fenêtre",
  "sea-view": "Vue mer",
  "city-view": "Vue ville",
  "garden-view": "Vue jardin",
};

function clipText(value: string, max = DESCRIPTION_CAP) {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function stripTags(value: string) {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/** Texte fournisseur lisible. Rien n’est inventé. */
export function cleanDeskText(value: unknown, max = DESCRIPTION_CAP): string {
  if (typeof value !== "string") return "";
  return clipText(stripTags(value), max);
}

export function descriptionFromStruct(value: unknown): string {
  const blocks = titledParagraphs(value);
  if (!blocks.length) return "";
  return clipText(
    blocks
      .map((block) => (block.title ? `${block.title}. ${block.text}` : block.text))
      .filter(Boolean)
      .join(" ")
  );
}

export function descriptionBlocksFromStruct(value: unknown): DeskDescriptionBlock[] {
  return titledParagraphs(value)
    .map((block) => ({ title: clipText(block.title, 80), text: clipText(block.text) }))
    .filter((block) => block.text);
}

/** Little Emperors : description, puis le bloc d’avantages s’il est là. */
export function littleEmperorsHotelDescription(input: {
  description?: unknown;
  benefits?: unknown;
}): string {
  const description = cleanDeskText(input.description);
  const benefits = Array.isArray(input.benefits)
    ? input.benefits.map((item) => cleanDeskText(item, 160)).filter(Boolean)
    : [];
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
