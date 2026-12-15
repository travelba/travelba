import type { SupabaseClient } from "@supabase/supabase-js";
import { generatedCityCoverSpec } from "@/lib/crm/cover-catalog";
import { cityCoverCached, ensureCityCover } from "@/lib/crm/cover-generate";
import { cityCoverAuthFailed } from "@/lib/crm/cover-retouch";
import {
  bookingCoverPlan,
  catalogPhotoId,
  type CoverBooking,
  type CoverPlaceItem,
} from "@/lib/crm/covers";

export type CoverBackfillJob = {
  id: string;
  place: string;
  country: string;
  kind: "city" | "country";
};

/** Pause entre deux images, pour ne pas enchaîner les appels au modèle. */
export const COVER_BACKFILL_GAP_MS = 2_500;

/**
 * Villes et pays d’un dossier qui n’ont pas de photo de catalogue :
 * l’image générée du plan, et le repli pays (`photo-country-…`) s’il est prévu.
 */
export function generatedCoversForBooking(input: {
  booking: CoverBooking;
  items?: CoverPlaceItem[];
  places?: string[];
  countries?: string[];
}): CoverBackfillJob[] {
  const plan = bookingCoverPlan(input.booking, {
    items: input.items,
    places: input.places,
    countries: input.countries,
  });
  const sources: Array<string | null> = [];
  if (plan.mode === "single") sources.push(plan.src, plan.fallback);
  else if (plan.mode === "split") sources.push(plan.src, plan.srcB, plan.fallback, plan.fallbackB);
  const jobs: CoverBackfillJob[] = [];
  const seen = new Set<string>();
  for (const src of sources) {
    const id = src ? catalogPhotoId(src) : null;
    if (!id || seen.has(id)) continue;
    const spec = generatedCityCoverSpec(id);
    if (!spec) continue;
    seen.add(id);
    jobs.push({
      id,
      place: spec.place,
      country: spec.country,
      kind: id.startsWith("photo-country-") ? "country" : "city",
    });
  }
  return jobs;
}

type BookingRow = {
  id: string;
  destination: string | null;
  title: string | null;
  cover_image_path: string | null;
};

type ItemRow = {
  booking_id: string;
  kind?: string | null;
  title?: string | null;
  details?: Record<string, unknown> | null;
  sort_order?: number | null;
  start_at?: string | null;
  end_at?: string | null;
};

/** Lieux à générer, lus sur les dossiers existants. Une photo de catalogue n’y entre pas. */
export async function listBookingCoverJobs(supabase: SupabaseClient) {
  const bookings: BookingRow[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("crm_bookings")
      .select("id, destination, title, cover_image_path")
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data || []) as BookingRow[];
    bookings.push(...rows);
    if (rows.length < pageSize) break;
  }

  const itemsByBooking = new Map<string, CoverPlaceItem[]>();
  const countriesByBooking = new Map<string, string[]>();
  const ids = bookings.map((row) => row.id).filter(Boolean);
  for (let index = 0; index < ids.length; index += 150) {
    const slice = ids.slice(index, index + 150);
    const { data, error } = await supabase
      .from("crm_booking_items")
      .select("booking_id, kind, title, details, sort_order, start_at, end_at")
      .in("booking_id", slice);
    if (error) throw error;
    for (const row of (data || []) as ItemRow[]) {
      const list = itemsByBooking.get(row.booking_id) || [];
      list.push({
        kind: row.kind,
        title: row.title,
        details: row.details,
        sort_order: row.sort_order,
        start_at: row.start_at,
        end_at: row.end_at,
      });
      itemsByBooking.set(row.booking_id, list);
      const country = typeof row.details?.country === "string" ? row.details.country.trim() : "";
      if (!country) continue;
      const names = countriesByBooking.get(row.booking_id) || [];
      if (!names.includes(country)) names.push(country);
      countriesByBooking.set(row.booking_id, names);
    }
  }

  const jobs = new Map<string, CoverBackfillJob>();
  for (const booking of bookings) {
    for (const job of generatedCoversForBooking({
      booking: {
        destination: booking.destination,
        title: booking.title || "",
        cover_image_path: booking.cover_image_path,
      },
      items: itemsByBooking.get(booking.id),
      countries: countriesByBooking.get(booking.id),
    })) {
      if (!jobs.has(job.id)) jobs.set(job.id, job);
    }
  }
  return [...jobs.values()].sort(
    (a, b) => a.place.localeCompare(b.place, "fr") || a.id.localeCompare(b.id)
  );
}

export type CoverBackfillReport = {
  pending: number;
  generated: string[];
  failed: string[];
  remaining: number;
  stopped: boolean;
  places?: CoverBackfillJob[];
};

export async function runCoverBackfill(
  jobs: CoverBackfillJob[],
  options: {
    limit?: number;
    gapMs?: number;
    cached: (id: string) => Promise<boolean>;
    generate: (job: CoverBackfillJob) => Promise<boolean | "stop">;
    sleep?: (ms: number) => Promise<void>;
  }
) {
  const missing: CoverBackfillJob[] = [];
  for (const job of jobs) {
    if (await options.cached(job.id)) continue;
    missing.push(job);
  }
  const limit = Math.max(0, options.limit ?? missing.length);
  const batch = missing.slice(0, limit);
  const generated: string[] = [];
  const failed: string[] = [];
  let stopped = false;
  const sleep = options.sleep || ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const gap = options.gapMs ?? COVER_BACKFILL_GAP_MS;
  for (let index = 0; index < batch.length; index += 1) {
    if (index > 0 && gap > 0) await sleep(gap);
    const result = await options.generate(batch[index]);
    if (result === "stop") {
      stopped = true;
      failed.push(batch[index].id);
      break;
    }
    if (result) generated.push(batch[index].id);
    else failed.push(batch[index].id);
  }
  const report: CoverBackfillReport = {
    pending: missing.length,
    generated,
    failed,
    remaining: Math.max(0, missing.length - generated.length - failed.length),
    stopped,
  };
  return report;
}

/** Aperçu, ou une image à la fois. Rien n’est écrit en base. */
export async function executeCoverBackfill(
  supabase: SupabaseClient,
  options?: { limit?: number; preview?: boolean }
) {
  const jobs = await listBookingCoverJobs(supabase);
  if (options?.preview) {
    const places: CoverBackfillJob[] = [];
    for (const job of jobs) {
      if (await cityCoverCached(job.id)) continue;
      places.push(job);
    }
    const report: CoverBackfillReport = {
      pending: places.length,
      places,
      generated: [],
      failed: [],
      remaining: places.length,
      stopped: false,
    };
    return report;
  }
  return runCoverBackfill(jobs, {
    limit: options?.limit ?? 1,
    cached: (id) => cityCoverCached(id),
    generate: async (job) => {
      const bytes = await ensureCityCover(job.id);
      if (bytes?.byteLength) return true;
      if (cityCoverAuthFailed()) return "stop";
      return false;
    },
  });
}
