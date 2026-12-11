import { hotelDisplayName } from "@/lib/crm/carnet";
import { hotelContact } from "@/lib/crm/hotel-contact";
import { hotelPhotos } from "@/lib/crm/hotel-gallery";
import type { CrmBookingItem } from "@/lib/crm/types";

type HotelLike = Pick<CrmBookingItem, "kind" | "title" | "details"> & Partial<Pick<CrmBookingItem, "supplier">>;

function asItem(item: HotelLike): CrmBookingItem {
  return item as CrmBookingItem;
}

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function coord(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function pairFrom(row: Record<string, unknown> | null) {
  if (!row) return null;
  const lat = coord(row.latitude ?? row.lat);
  const lng = coord(row.longitude ?? row.lng ?? row.lon);
  if (lat == null || lng == null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

/** Coordonnées déjà sur la carte. Rien n’est géocodé. */
export function hotelCoordinates(details: Record<string, unknown> | null | undefined) {
  if (!details) return null;
  const nested = record(details.hotel);
  const bags = [
    details,
    nested,
    record(details.coordinates),
    record(details.location),
    record(details.geo),
    nested ? record(nested.coordinates) : null,
    nested ? record(nested.location) : null,
  ];
  for (const bag of bags) {
    const pair = pairFrom(bag);
    if (pair) return pair;
  }
  return null;
}

function mentions(text: string, part: string) {
  const needle = part.trim().toLocaleLowerCase("fr");
  if (needle.length < 2) return false;
  return text.toLocaleLowerCase("fr").includes(needle);
}

/** Adresse, ville et pays, ou les coordonnées. Jamais le site de l’hôtel. */
export function hotelMapSearch(item: HotelLike) {
  const coords = hotelCoordinates(item.details);
  if (coords) return `${coords.lat},${coords.lng}`;
  const contact = hotelContact(asItem(item));
  const address = contact.address.trim();
  const parts = [address];
  if (contact.city && !mentions(address, contact.city)) parts.push(contact.city.trim());
  if (contact.country && !mentions(parts.join(", "), contact.country)) parts.push(contact.country.trim());
  return parts.filter(Boolean).join(", ");
}

/**
 * Embed Google Maps direct. La redirection `maps.google.com/maps?output=embed`
 * envoie X-Frame-Options SAMEORIGIN et casse le cadre.
 */
export function hotelMapEmbedSrc(query: string) {
  const q = query.trim().replace(/!/g, " ").replace(/\s+/g, " ");
  if (q.length < 3) return "";
  const coordinate = /^-?\d{1,3}(?:\.\d+)?,\s*-?\d{1,3}(?:\.\d+)?$/.test(q);
  if (!coordinate && !/[a-zA-Z\u00C0-\u024F]/.test(q)) return "";
  const encoded = encodeURIComponent(q).replace(/%20/g, "+");
  return `https://www.google.com/maps/embed?origin=mfe&pb=!1m3!2m1!1s${encoded}!6i16!3m1!1sfr!5m1!1sfr`;
}

export function hotelPopupPhoto(item: HotelLike) {
  const photos = hotelPhotos(item);
  const photo = photos.find((row) => row.kind === "hotel") || photos[0];
  if (!photo?.url) return null;
  return { url: photo.url, alt: photo.caption || hotelDisplayName(asItem(item)) };
}

/** Photo de la carte, sinon la carte, sinon rien. Jamais le site web. */
export function hotelPopupMedia(item: HotelLike, opts?: { photoBroken?: boolean }) {
  if (!opts?.photoBroken) {
    const photo = hotelPopupPhoto(item);
    if (photo) return { kind: "photo" as const, url: photo.url, alt: photo.alt };
  }
  const src = hotelMapEmbedSrc(hotelMapSearch(item));
  if (!src) return null;
  return { kind: "map" as const, src };
}
