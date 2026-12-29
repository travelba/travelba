import { deskStarBadge } from "./desk-filters";

export type DeskMapRow = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  priceLabel: string;
  stars?: number | null;
  starLabel?: string;
  providerCount?: number;
};

export function hotelResultsMapRows<
  T extends {
    canonical: {
      id: string;
      name: string;
      stars?: number | null;
      latitude?: number | null;
      longitude?: number | null;
    };
    providers: string[];
    bestRate?: unknown;
  },
>(hotels: T[], priceLabel: (hotel: T) => string): DeskMapRow[] {
  return hotels
    .filter((hotel) => hotel.canonical.latitude != null && hotel.canonical.longitude != null)
    .map((hotel) => ({
      id: hotel.canonical.id,
      name: hotel.canonical.name,
      lat: hotel.canonical.latitude as number,
      lng: hotel.canonical.longitude as number,
      priceLabel: priceLabel(hotel),
      stars: hotel.canonical.stars ?? null,
      starLabel: deskStarBadge(hotel.canonical.stars, hotel.providers)?.label || "",
      providerCount: hotel.providers.length,
    }));
}
