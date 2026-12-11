import { hotelDisplayName } from "@/lib/crm/carnet";
import { hotelContact } from "@/lib/crm/hotel-contact";
import { hotelPhotos } from "@/lib/crm/hotel-gallery";
import type { CrmBookingItem } from "@/lib/crm/types";

export type HotelFieldNote = {
  champ: "nom" | "adresse" | "ville" | "pays" | "dates" | "photo";
  message: string;
};

export type HotelCardCompleteness = {
  complet: boolean;
  champs: HotelFieldNote[];
};

type HotelCardInput = {
  id?: string | null;
  kind?: string | null;
  title?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  lifecycle?: string | null;
  details?: Record<string, unknown> | null;
};

function asItem(item: HotelCardInput): CrmBookingItem {
  return item as CrmBookingItem;
}

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function day(value: string | null | undefined) {
  const stamp = (value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(stamp) ? stamp : "";
}

function retired(lifecycle: string | null | undefined) {
  const value = (lifecycle || "").toLowerCase();
  return value === "cancelled" || value === "canceled" || value === "superseded";
}

function storedCity(item: HotelCardInput) {
  const city = item.details?.city;
  if (typeof city === "string" && city.trim()) return city.trim();
  const hotel = item.details?.hotel;
  if (hotel && typeof hotel === "object" && !Array.isArray(hotel)) {
    const nested = (hotel as Record<string, unknown>).city;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  return "";
}

/** Premier code postal (4 ou 5 chiffres, ou forme britannique) qui apparaît deux fois. */
export function repeatedPostalCode(address: string) {
  const upper = address.toUpperCase();
  const tokens = [
    ...(upper.match(/\b\d{4,5}\b/g) || []),
    ...(upper.match(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/g) || []).map((token) => token.replace(/\s+/g, "")),
  ];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (seen.has(token)) return token;
    seen.add(token);
  }
  return "";
}

function addressNotes(address: string, city: string, country: string): HotelFieldNote[] {
  if (!address.trim()) return [{ champ: "adresse", message: "Adresse manquante" }];
  const notes: HotelFieldNote[] = [];
  const foldedAddress = fold(address);
  const foldedCity = fold(city);
  if (foldedCity && foldedAddress === foldedCity) {
    return [{ champ: "adresse", message: "L’adresse reprend seulement la ville" }];
  }
  const repeated = repeatedPostalCode(address);
  if (repeated) notes.push({ champ: "adresse", message: `Le code postal ${repeated} est répété` });
  let remainder = foldedAddress;
  for (const part of [city, country]) {
    const folded = fold(part);
    if (folded.length >= 2) remainder = remainder.replaceAll(folded, " ");
  }
  remainder = remainder.replace(/\b\d{4,5}\b/g, " ");
  const words = remainder.match(/[a-z]{3,}/g) || [];
  if (!words.length) notes.push({ champ: "adresse", message: "L’adresse n’indique pas de voie" });
  return notes;
}

/** Carte hôtel active. Null pour un autre type, ou une carte annulée ou remplacée. */
export function hotelCardCompleteness(item: HotelCardInput): HotelCardCompleteness | null {
  if (item.kind !== "hotel" || retired(item.lifecycle)) return null;
  const full = asItem(item);
  const contact = hotelContact(full);
  const city = storedCity(item);
  const name = hotelDisplayName(full);
  const champs: HotelFieldNote[] = [];
  if (!name || fold(name) === "hotel" || (city && fold(name) === fold(city))) {
    champs.push({ champ: "nom", message: "Nom de l’hôtel manquant" });
  }
  champs.push(...addressNotes(contact.address, city, contact.country));
  if (!city) champs.push({ champ: "ville", message: "Ville manquante" });
  if (!contact.country) champs.push({ champ: "pays", message: "Pays manquant" });
  const start = day(item.start_at);
  const end = day(item.end_at);
  if (!start || !end) champs.push({ champ: "dates", message: "Dates d’arrivée ou de départ manquantes" });
  else if (end <= start) champs.push({ champ: "dates", message: "Le départ n’est pas après l’arrivée" });
  if (!hotelPhotos(item).length) champs.push({ champ: "photo", message: "Photo manquante" });
  return { complet: champs.length === 0, champs };
}

export function hotelsACompleter(items: HotelCardInput[]) {
  const rows: { carte_id: string | null; nom: string; champs: HotelFieldNote[] }[] = [];
  for (const item of items) {
    const check = hotelCardCompleteness(item);
    if (!check || check.complet) continue;
    rows.push({
      carte_id: item.id || null,
      nom: hotelDisplayName(asItem(item)),
      champs: check.champs,
    });
  }
  return rows;
}
