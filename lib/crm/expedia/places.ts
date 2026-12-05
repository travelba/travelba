import { CITY_ALIASES } from "@/lib/crm/city-names";
import { PHOTOGRAPHED_CITIES } from "@/lib/crm/cover-coords";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";

/** Point du catalogue photo pour lancer une recherche de région sans attendre Little Emperors. */
export function coordsForPlace(destination: string, city: string): { lat: number; lng: number } | null {
  const head = foldHotelLabel((city || destination).split(",")[0] || "");
  if (!head) return null;
  const alias = CITY_ALIASES[head];
  const keys = new Set([head, alias].filter((value): value is string => Boolean(value)));
  const hit = PHOTOGRAPHED_CITIES.find((row) => keys.has(row.key));
  return hit ? { lat: hit.lat, lng: hit.lon } : null;
}

/** Ville connue après la virgule, sinon la destination entière si c’est une ville. */
export function searchPlace(destination: string, city: string): {
  city: string;
  coords: { lat: number; lng: number } | null;
  hotelName: string | null;
} {
  const source = (city || destination).trim();
  const parts = source.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const tail = parts[parts.length - 1];
    const coords = coordsForPlace(tail, tail);
    if (coords) return { city: tail, coords, hotelName: parts.slice(0, -1).join(", ") };
  }
  const coords = coordsForPlace(source, source);
  return { city: parts[0] || source, coords, hotelName: coords ? null : source || null };
}
