"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { publicMapboxStyle, publicMapboxToken } from "@/lib/crm/hotel-map";
import { clusterDeskMapHotels, deskClusterLabel } from "@/lib/crm/hotel-providers/desk-map-cluster";
import type { DeskMapHotel } from "@/components/admin/UnifiedHotelMapbox";

const UnifiedHotelMapbox = dynamic(
  () => import("@/components/admin/UnifiedHotelMapbox").then((mod) => mod.UnifiedHotelMapbox),
  {
    ssr: false,
    loading: () => <div className="flex h-80 items-center justify-center text-sm text-muted">Chargement de la carte…</div>,
  }
);

function project(lat: number, lng: number, zoom: number) {
  const n = 2 ** zoom;
  const x = ((lng + 180) / 360) * n;
  const rad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  return { x, y };
}

function zoomFor(points: { lat: number; lng: number }[]) {
  const lats = points.map((point) => point.lat);
  const lngs = points.map((point) => point.lng);
  const span = Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lngs) - Math.min(...lngs), 0.01);
  if (span < 0.04) return 13;
  if (span < 0.15) return 12;
  if (span < 0.6) return 10;
  return 7;
}

function googleMapsHref(hotel: DeskMapHotel) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${hotel.lat},${hotel.lng}`)}`;
}

function OsmDeskMap({
  hotels,
  selectedId,
  onSelect,
}: {
  hotels: DeskMapHotel[];
  selectedId?: string | null;
  onSelect?: (hotelId: string) => void;
}) {
  if (!hotels.length) return null;
  const zoom = zoomFor(hotels);
  const center = hotels.reduce(
    (sum, hotel) => ({ lat: sum.lat + hotel.lat / hotels.length, lng: sum.lng + hotel.lng / hotels.length }),
    { lat: 0, lng: 0 }
  );
  const origin = project(center.lat, center.lng, zoom);
  const x0 = Math.floor(origin.x) - 1;
  const y0 = Math.floor(origin.y) - 1;
  const tiles = [0, 1, 2].flatMap((row) => [0, 1, 2].map((col) => ({ x: x0 + col, y: y0 + row, col, row })));
  const clustered = clusterDeskMapHotels(hotels, (hotel) => {
    const point = project(hotel.lat, hotel.lng, zoom);
    return { x: (point.x - x0) * 256, y: (point.y - y0) * 256 };
  });
  return (
    <div className="relative h-80 overflow-hidden rounded-2xl border border-[var(--border)] bg-[#d9e2ea]" data-desk-map="osm">
      <div className="absolute inset-0 grid grid-cols-3 grid-rows-3">
        {tiles.map((tile) => (
          // eslint-disable-next-line @next/next/no-img-element -- tuile de carte, hors next/image
          <img
            key={`${tile.x}-${tile.y}`}
            src={`https://tile.openstreetmap.org/${zoom}/${tile.x}/${tile.y}.png`}
            alt=""
            width={256}
            height={256}
            className="h-full w-full object-cover"
            referrerPolicy="no-referrer"
          />
        ))}
      </div>
      {clustered.map((item) => {
        const lat = item.kind === "pin" ? item.hotel.lat : item.lat;
        const lng = item.kind === "pin" ? item.hotel.lng : item.lng;
        const point = project(lat, lng, zoom);
        const left = ((point.x - x0) / 3) * 100;
        const top = ((point.y - y0) / 3) * 100;
        if (left < -5 || left > 105 || top < -5 || top > 105) return null;
        if (item.kind === "cluster") {
          return (
            <button
              key={item.id}
              type="button"
              data-desk-map-cluster="1"
              aria-label={deskClusterLabel(item.hotels.length)}
              onClick={() => onSelect?.(item.hotels[0]?.id || "")}
              className="absolute z-20 -translate-x-1/2 -translate-y-full rounded-full bg-[var(--admin-navy)] px-2 py-0.5 text-[11px] font-semibold text-white shadow-sm"
              style={{ left: `${left.toFixed(2)}%`, top: `${top.toFixed(2)}%` }}
            >
              {item.hotels.length}
            </button>
          );
        }
        const hotel = item.hotel;
        const selected = hotel.id === selectedId;
        return (
          <button
            key={hotel.id}
            type="button"
            data-desk-map-pin="1"
            aria-label={`${hotel.name}, ${hotel.priceLabel}`}
            aria-pressed={selected}
            onClick={() => onSelect?.(hotel.id)}
            className={`absolute -translate-x-1/2 -translate-y-full rounded-full px-1.5 py-0.5 text-[11px] font-semibold shadow-sm hover:z-50 hover:shadow-md ${
              selected ? "z-50 bg-[var(--admin-gold)] text-[var(--admin-navy)]" : "z-10 bg-[var(--admin-navy)] text-white"
            }`}
            style={{ left: `${left.toFixed(2)}%`, top: `${top.toFixed(2)}%` }}
          >
            {hotel.priceLabel}
          </button>
        );
      })}
    </div>
  );
}

function HotelMapPreview({
  hotel,
  onOpen,
}: {
  hotel: DeskMapHotel;
  onOpen?: (hotelId: string) => void;
}) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-white p-4 shadow-sm" data-desk-map-preview="1">
      <p className="font-display text-base font-bold text-[var(--admin-navy)]">{hotel.name}</p>
      {hotel.starLabel ? <p className="text-sm tracking-wide text-[var(--admin-gold)]">{hotel.starLabel}</p> : null}
      <p className="text-sm text-[var(--admin-navy)]">{hotel.priceLabel} · à partir de</p>
      {hotel.providerCount ? (
        <p className="text-sm text-muted">
          {hotel.providerCount} fournisseur{hotel.providerCount > 1 ? "s" : ""}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-3 text-sm font-semibold">
        <button type="button" className="text-[var(--admin-navy)] underline underline-offset-2" onClick={() => onOpen?.(hotel.id)}>
          Voir les chambres
        </button>
        <a
          href={googleMapsHref(hotel)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--admin-navy)] underline underline-offset-2"
        >
          Ouvrir dans Google Maps
        </a>
      </div>
    </div>
  );
}

export function UnifiedHotelMap({
  hotels,
  selectedId,
  onSelect,
  onOpen,
}: {
  hotels: DeskMapHotel[];
  selectedId?: string | null;
  onSelect?: (hotelId: string) => void;
  onOpen?: (hotelId: string) => void;
}) {
  const token = publicMapboxToken(process.env.NEXT_PUBLIC_MAPBOX_TOKEN);
  const styleUrl = publicMapboxStyle(process.env.NEXT_PUBLIC_MAPBOX_STYLE);
  const [failure, setFailure] = useState<string | null>(null);
  const useMapbox = Boolean(token) && !failure;
  const selected = hotels.find((hotel) => hotel.id === selectedId) ?? null;
  const preview = useMemo(() => selected, [selected]);

  if (!hotels.length) {
    return <p className="text-sm text-muted">Aucun hôtel filtré n’a de coordonnées GPS.</p>;
  }

  return (
    <div className="space-y-3" data-desk-map={useMapbox ? "mapbox" : "osm"}>
      {useMapbox && token ? (
        <div className="relative h-[22rem] overflow-hidden rounded-2xl border border-[var(--border)] sm:h-[28rem]">
          <UnifiedHotelMapbox
            key={styleUrl}
            hotels={hotels}
            token={token}
            styleUrl={styleUrl}
            selectedId={selectedId}
            onSelect={onSelect}
            onFail={setFailure}
          />
          {preview ? (
            <div className="absolute inset-x-2 bottom-2 z-20 lg:hidden">
              <HotelMapPreview hotel={preview} onOpen={onOpen} />
            </div>
          ) : null}
        </div>
      ) : (
        <div className="relative">
          <OsmDeskMap hotels={hotels} selectedId={selectedId} onSelect={onSelect} />
          {preview ? (
            <div className="absolute inset-x-2 bottom-2 z-20 lg:hidden">
              <HotelMapPreview hotel={preview} onOpen={onOpen} />
            </div>
          ) : null}
        </div>
      )}
      {preview ? (
        <div className="hidden lg:block">
          <HotelMapPreview hotel={preview} onOpen={onOpen} />
        </div>
      ) : (
        <p className="text-sm text-muted">Cliquez un prix pour voir l’hôtel et ouvrir sa fiche.</p>
      )}
    </div>
  );
}
