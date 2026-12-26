"use client";

import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import { hotelMapBounds } from "@/lib/crm/hotel-map";
import { clusterDeskMapHotels, deskClusterLabel } from "@/lib/crm/hotel-providers/desk-map-cluster";
import { fatalMapboxError, rewriteMapboxRequest } from "@/lib/crm/mapbox-proxy";
import "mapbox-gl/dist/mapbox-gl.css";

export type DeskMapHotel = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  priceLabel: string;
  stars?: number | null;
  starLabel?: string;
  providerCount?: number;
};

function frameReady(node: HTMLElement) {
  return node.clientWidth > 2 && node.clientHeight > 2;
}

/** Mapbox GL pour la recherche agence. Importé seulement si le jeton public est présent. */
export function UnifiedHotelMapbox({
  hotels,
  token,
  styleUrl,
  selectedId,
  onSelect,
  onFail,
}: {
  hotels: DeskMapHotel[];
  token: string;
  styleUrl: string;
  selectedId?: string | null;
  onSelect?: (hotelId: string) => void;
  onFail?: (reason: string) => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<Map<string, mapboxgl.Marker>>(new Map());
  const boundsKeyRef = useRef("");
  const [viewTick, setViewTick] = useState(0);
  const hotelsRef = useRef(hotels);
  const onSelectRef = useRef(onSelect);
  const onFailRef = useRef(onFail);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    hotelsRef.current = hotels;
    onSelectRef.current = onSelect;
    onFailRef.current = onFail;
  }, [hotels, onFail, onSelect]);

  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const markers = markersRef.current;
    let map: mapboxgl.Map | null = null;
    let observer: ResizeObserver | null = null;
    let cancelled = false;

    const fail = (reason: string) => {
      if (cancelled) return;
      cancelled = true;
      onFailRef.current?.(reason);
    };

    const start = () => {
      if (cancelled || map || !frameReady(node)) return;
      const first = hotelsRef.current[0];
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const origin = window.location.origin;
      try {
        map = new mapboxgl.Map({
          container: node,
          style: styleUrl,
          accessToken: token,
          language: "fr",
          center: first ? [first.lng, first.lat] : [2.35, 48.86],
          zoom: first ? 12 : 2,
          attributionControl: true,
          logoPosition: "bottom-left",
          cooperativeGestures: false,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          maxPitch: 0,
          pitch: 0,
          fadeDuration: reduce ? 0 : 200,
          respectPrefersReducedMotion: true,
          performanceMetricsCollection: false,
          collectResourceTiming: false,
          failIfMajorPerformanceCaveat: false,
          preserveDrawingBuffer: true,
          projection: "mercator",
          transformRequest: (url) => {
            const proxied = rewriteMapboxRequest(url, origin);
            return { url: proxied || url, referrerPolicy: "origin" };
          },
        });
      } catch (error) {
        fail(fatalMapboxError(error) || "webgl");
        return;
      }
      const created = map;
      mapRef.current = created;
      created.on("error", (event: mapboxgl.ErrorEvent) => {
        const reason = fatalMapboxError(event.error);
        if (reason) fail(reason);
      });
      created.on("click", (event: mapboxgl.MapMouseEvent) => {
        const target = event.originalEvent.target;
        if (target instanceof Element && (target.closest("[data-desk-map-pin]") || target.closest("[data-desk-map-cluster]"))) return;
        onSelectRef.current?.("");
      });
      created.getCanvas().addEventListener("webglcontextlost", () => fail("webgl"));
      created.on("load", () => {
        if (!cancelled) created.resize();
      });
      created.on("zoomend", () => setViewTick((value) => value + 1));
      created.on("moveend", () => setViewTick((value) => value + 1));
      setGeneration((value) => value + 1);
    };

    observer = new ResizeObserver(() => {
      if (!mapRef.current) start();
      else mapRef.current.resize();
    });
    observer.observe(node);
    start();

    return () => {
      cancelled = true;
      observer?.disconnect();
      boundsKeyRef.current = "";
      markers.forEach((marker) => marker.remove());
      markers.clear();
      mapRef.current = null;
      map?.remove();
    };
  }, [styleUrl, token]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const markers = markersRef.current;
    const live = new Set<string>();
    const clustered = clusterDeskMapHotels(hotels, (hotel) => {
      const point = map.project([hotel.lng, hotel.lat]);
      return { x: point.x, y: point.y };
    });
    const visibleHotels: DeskMapHotel[] = [];
    for (const item of clustered) {
      if (item.kind === "pin") visibleHotels.push(item.hotel);
    }
    for (const item of clustered) {
      if (item.kind !== "cluster") continue;
      live.add(item.id);
      let marker = markers.get(item.id);
      if (!marker) {
        const element = document.createElement("button");
        element.type = "button";
        element.dataset.deskMapCluster = "1";
        element.className =
          "z-20 rounded-full bg-[var(--admin-navy)] px-2 py-1 text-[12px] font-semibold text-white shadow-sm hover:z-50 hover:shadow-md";
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          const ids = (element.dataset.hotelIds || "").split("|").filter(Boolean);
          const members = hotelsRef.current.filter((hotel) => ids.includes(hotel.id));
          if (!members.length || !mapRef.current) return;
          const bounds = hotelMapBounds(members.map((hotel) => ({ lat: hotel.lat, lng: hotel.lng })));
          if (!bounds) return;
          mapRef.current.fitBounds([bounds.sw, bounds.ne], { padding: 48, maxZoom: 16, duration: 350 });
        });
        marker = new mapboxgl.Marker({ element, anchor: "bottom" }).setLngLat([item.lng, item.lat]).addTo(map);
        markers.set(item.id, marker);
      }
      const element = marker.getElement();
      element.dataset.hotelIds = item.hotels.map((hotel) => hotel.id).join("|");
      element.textContent = String(item.hotels.length);
      element.setAttribute("aria-label", deskClusterLabel(item.hotels.length));
      marker.setLngLat([item.lng, item.lat]);
    }
    for (const hotel of visibleHotels) {
      live.add(hotel.id);
      let marker = markers.get(hotel.id);
      if (!marker) {
        const element = document.createElement("button");
        element.type = "button";
        element.dataset.deskMapPin = "1";
        element.className =
          "z-10 rounded-full bg-[var(--admin-navy)] px-2 py-1 text-[12px] font-semibold text-white shadow-sm hover:z-50 hover:shadow-md";
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          const key = element.dataset.hotelId;
          if (key) onSelectRef.current?.(key);
        });
        element.addEventListener("mouseenter", () => {
          element.style.zIndex = "50";
        });
        element.addEventListener("mouseleave", () => {
          element.style.zIndex = element.getAttribute("aria-pressed") === "true" ? "50" : "";
        });
        marker = new mapboxgl.Marker({ element, anchor: "bottom" }).setLngLat([hotel.lng, hotel.lat]).addTo(map);
        markers.set(hotel.id, marker);
      }
      const element = marker.getElement();
      element.dataset.hotelId = hotel.id;
      element.textContent = hotel.priceLabel;
      element.setAttribute("aria-label", `${hotel.name}, ${hotel.priceLabel}`);
      element.setAttribute("aria-pressed", hotel.id === selectedId ? "true" : "false");
      const selected = hotel.id === selectedId;
      element.classList.toggle("z-50", selected);
      element.classList.toggle("z-10", !selected);
      element.classList.toggle("ring-2", selected);
      element.classList.toggle("ring-[var(--admin-gold)]", selected);
      element.classList.toggle("bg-[var(--admin-gold)]", selected);
      element.classList.toggle("text-[var(--admin-navy)]", selected);
      element.classList.toggle("bg-[var(--admin-navy)]", !selected);
      element.classList.toggle("text-white", !selected);
      element.style.zIndex = selected ? "50" : "";
      marker.setLngLat([hotel.lng, hotel.lat]);
    }
    for (const [key, marker] of markers) {
      if (live.has(key)) continue;
      marker.remove();
      markers.delete(key);
    }
    const boundsKey = hotels
      .map((hotel) => `${hotel.id}:${hotel.lng.toFixed(5)}:${hotel.lat.toFixed(5)}`)
      .sort()
      .join("|");
    if (!boundsKey || boundsKey === boundsKeyRef.current) return;
    const fit = () => {
      if (!mapRef.current || boundsKeyRef.current === boundsKey) return;
      boundsKeyRef.current = boundsKey;
      const bounds = hotelMapBounds(hotels.map((hotel) => ({ lat: hotel.lat, lng: hotel.lng })));
      if (!bounds) return;
      const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450;
      const same = bounds.sw[0] === bounds.ne[0] && bounds.sw[1] === bounds.ne[1];
      if (same) mapRef.current.easeTo({ center: bounds.sw, zoom: 14, duration });
      else mapRef.current.fitBounds([bounds.sw, bounds.ne], { padding: { top: 56, bottom: 36, left: 40, right: 40 }, maxZoom: 14.5, duration });
    };
    if (map.loaded()) fit();
    else map.once("load", fit);
  }, [generation, hotels, selectedId, viewTick]);

  return (
    <div
      ref={frameRef}
      data-desk-map-frame="1"
      className="h-full w-full"
      style={{ position: "relative", width: "100%", height: "100%", minHeight: "20rem" }}
    />
  );
}
