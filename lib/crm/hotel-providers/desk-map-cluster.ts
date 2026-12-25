export type DeskClusterHotel = {
  id: string;
  lat: number;
  lng: number;
};

export type DeskMapCluster<T extends DeskClusterHotel> =
  | { kind: "pin"; hotel: T }
  | { kind: "cluster"; id: string; lat: number; lng: number; hotels: T[] };

const DEFAULT_RADIUS_PX = 52;

/**
 * Regroupe les marqueurs trop proches à l’écran.
 * Un hôtel isolé reste un prix. Un groupe devient une pastille de compte.
 */
export function clusterDeskMapHotels<T extends DeskClusterHotel>(
  hotels: T[],
  project: (hotel: T) => { x: number; y: number },
  radiusPx = DEFAULT_RADIUS_PX
): DeskMapCluster<T>[] {
  const remaining = hotels.slice();
  const clusters: DeskMapCluster<T>[] = [];
  while (remaining.length) {
    const seed = remaining.shift()!;
    const origin = project(seed);
    const group = [seed];
    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      const candidate = remaining[index]!;
      const point = project(candidate);
      const dx = point.x - origin.x;
      const dy = point.y - origin.y;
      if (dx * dx + dy * dy <= radiusPx * radiusPx) {
        group.push(candidate);
        remaining.splice(index, 1);
      }
    }
    if (group.length === 1) {
      clusters.push({ kind: "pin", hotel: seed });
      continue;
    }
    const lat = group.reduce((sum, hotel) => sum + hotel.lat, 0) / group.length;
    const lng = group.reduce((sum, hotel) => sum + hotel.lng, 0) / group.length;
    clusters.push({
      kind: "cluster",
      id: `cluster:${group
        .map((hotel) => hotel.id)
        .sort()
        .join("|")}`,
      lat,
      lng,
      hotels: group,
    });
  }
  return clusters;
}

export function deskClusterLabel(count: number) {
  return `${count} hôtel${count > 1 ? "s" : ""}`;
}
