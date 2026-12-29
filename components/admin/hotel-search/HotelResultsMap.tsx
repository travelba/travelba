"use client";

import { UnifiedHotelMap } from "@/components/admin/UnifiedHotelMap";
import type { DeskMapHotel } from "@/components/admin/UnifiedHotelMapbox";

export type HotelResultsMapHotel = DeskMapHotel;

export function HotelResultsMap({
  hotels,
  selectedId,
  onSelect,
  onOpen,
}: {
  hotels: HotelResultsMapHotel[];
  selectedId?: string | null;
  onSelect?: (hotelId: string) => void;
  onOpen?: (hotelId: string) => void;
}) {
  return (
    <div data-hotel-results-map="1" className="min-w-0">
      <UnifiedHotelMap hotels={hotels} selectedId={selectedId} onSelect={onSelect} onOpen={onOpen} />
    </div>
  );
}
