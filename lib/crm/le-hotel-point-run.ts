import "server-only";

import { after } from "next/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { pointIfMissing, type LeHotelPoint } from "./le-hotel-point";

const PAGE = 40;

function dedupe(points: LeHotelPoint[]) {
  const seen = new Set<number>();
  const out: LeHotelPoint[] = [];
  for (const point of points) {
    if (!Number.isInteger(point.id) || point.id <= 0 || seen.has(point.id)) continue;
    if (!pointIfMissing(null, point)) continue;
    seen.add(point.id);
    out.push(point);
  }
  return out.slice(0, PAGE);
}

/** Après la réponse. Hors requête, rien n’est écrit et l’appelant n’attend pas. */
export function scheduleLeHotelPoints(points: LeHotelPoint[]) {
  const batch = dedupe(points);
  if (!batch.length) return;
  try {
    after(async () => {
      try {
        await rememberLeHotelPoints(batch);
      } catch (err) {
        console.error("[hotels] point", err instanceof Error ? err.message : "");
      }
    });
  } catch {
    // Test ou script : pas de requête en cours.
  }
}

/** N’écrit que les fiches encore sans point. Une fiche inconnue n’est pas créée. */
export async function rememberLeHotelPoints(points: LeHotelPoint[]) {
  const batch = dedupe(points);
  if (!batch.length) return 0;
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return 0;
  const db = createServiceClient();
  let written = 0;
  for (const point of batch) {
    const { data, error } = await db
      .from("crm_le_hotels")
      .update({ latitude: point.latitude, longitude: point.longitude, coord_absent: false })
      .eq("le_hotel_id", point.id)
      .is("latitude", null)
      .select("le_hotel_id");
    if (error) throw new Error(error.message);
    written += data?.length || 0;
  }
  return written;
}
