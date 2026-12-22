/**
 * Rapproche Little Emperors et RateHawk par GPS (500 m), sans regrouper par ville.
 * À blanc par défaut. N’écrit que dans crm_hotels_canonical et crm_hotel_supplier_links
 * si --apply est passé. N’écrase jamais un lien RateHawk confirmed, rejected ou manuel.
 * Le lien Little Emperors d’import ne verrouille pas l’écriture RateHawk.
 * N’appelle aucun fournisseur, ne réserve rien, ne touche pas l’espace client.
 *
 *   npx tsx scripts/match-hotel-links-gps.ts
 *   npx tsx scripts/match-hotel-links-gps.ts --apply
 */
import { createClient } from "@supabase/supabase-js";
import { foldHotelLabel } from "../lib/crm/hotel-catalog";
import { cityMatchKey } from "../lib/crm/hotel-providers/matching";
import {
  matchLittleEmperorsToRatehawk,
  planGpsLinkWrites,
  sampleGpsDecisions,
  summarizeGpsMatches,
  type ExistingSupplierLink,
  type GpsMatchHotel,
} from "../lib/crm/hotel-providers/gps-match";
import { hotelCoordinates } from "../lib/crm/hotel-links";

const PAGE = 1000;

type Row = Record<string, unknown>;

type Result = Promise<{ data: Row[] | null; error: { message: string } | null }>;

type Query = {
  order(column: string, options?: { ascending?: boolean }): Query;
  range(from: number, to: number): Result;
  limit(count: number): Result;
  gt(column: string, value: number): Query;
  eq(column: string, value: string): Query;
};

type Db = {
  from(table: string): {
    select(columns: string): Query;
    insert(rows: Row[]): Promise<{ error: { message: string } | null }>;
    upsert(
      rows: Row[],
      options: { onConflict: string }
    ): {
      select(columns: string): Promise<{ data: Row[] | null; error: { message: string } | null }>;
    };
    update(values: Row): {
      eq(column: string, value: string): {
        eq(column: string, value: string): {
          eq(column: string, value: string): Promise<{ error: { message: string } | null }>;
        };
      };
    };
  };
};

function admin(): Db {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase n’est pas configuré.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as Db;
}

async function loadPages(db: Db, table: string, columns: string, orderBy: string) {
  const rows: Row[] = [];
  for (let from = 0; from < 400_000; from += PAGE) {
    const { data, error } = await db.from(table).select(columns).order(orderBy, { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = data || [];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

async function loadLittleEmperors(db: Db): Promise<GpsMatchHotel[]> {
  let rows: Row[];
  try {
    rows = await loadPages(db, "crm_le_hotels", "le_hotel_id, hotel_name, city, latitude, longitude", "le_hotel_id");
  } catch {
    rows = await loadPages(db, "crm_le_hotels", "le_hotel_id, hotel_name, city", "le_hotel_id");
  }
  return rows.map((row) => ({
    supplier: "little_emperors" as const,
    id: String(row.le_hotel_id),
    name: String(row.hotel_name || ""),
    city: String(row.city || ""),
    ...hotelCoordinates(row),
  }));
}

async function loadRatehawk(db: Db): Promise<GpsMatchHotel[]> {
  const probe = await db.from("crm_ratehawk_hotels").select("hid, latitude").limit(1);
  const columns = probe.error ? "hid, name, region_name" : "hid, name, region_name, latitude, longitude";
  const hotels: GpsMatchHotel[] = [];
  let lastHid = 0;
  for (;;) {
    const { data, error } = await db.from("crm_ratehawk_hotels").select(columns).gt("hid", lastHid).order("hid", { ascending: true }).limit(PAGE);
    if (error) throw new Error(error.message);
    const page = data || [];
    for (const row of page) {
      hotels.push({
        supplier: "ratehawk",
        id: String(row.hid),
        name: String(row.name || ""),
        city: String(row.region_name || ""),
        ...hotelCoordinates(row),
      });
    }
    if (page.length < PAGE) break;
    lastHid = Number(page[page.length - 1].hid);
    if (!Number.isFinite(lastHid)) break;
  }
  return hotels;
}

async function loadLinks(db: Db): Promise<ExistingSupplierLink[]> {
  const rows: Row[] = [];
  for (let from = 0; from < 400_000; from += PAGE) {
    const { data, error } = await db
      .from("crm_hotel_supplier_links")
      .select("canonical_id, provider, provider_hotel_id, status, method")
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = data || [];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows.map((row) => ({
    provider: String(row.provider),
    providerHotelId: String(row.provider_hotel_id),
    canonicalId: String(row.canonical_id),
    status: String(row.status),
    method: String(row.method),
  }));
}

function canonicalSlot(hotel: GpsMatchHotel) {
  const nameKey = (foldHotelLabel(hotel.name) || `le ${hotel.id}`).slice(0, 180);
  const cityKey = cityMatchKey(hotel.city).slice(0, 80);
  return { nameKey, cityKey };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const db = admin();
  const [little, ratehawk] = await Promise.all([loadLittleEmperors(db), loadRatehawk(db)]);
  let existing: ExistingSupplierLink[] = [];
  let tableReady = true;
  try {
    existing = await loadLinks(db);
  } catch (err) {
    tableReady = false;
    if (apply) throw err;
  }
  const decisions = matchLittleEmperorsToRatehawk(little, ratehawk, existing);
  const { writes, skippedLocked } = planGpsLinkWrites(decisions, existing);
  const report = summarizeGpsMatches(decisions, writes, skippedLocked);
  console.log(
    JSON.stringify(
      {
        mode: apply ? "apply" : "dry-run",
        little_emperors: little.length,
        ratehawk: ratehawk.length,
        avec_gps_le: little.filter((row) => row.latitude != null).length,
        totaux: report.totals,
        a_ecrire: writes.length,
        deja_tranches: skippedLocked,
        top_villes: report.topCities,
        echantillon_auto: sampleGpsDecisions(decisions, "confirmed"),
        echantillon_proposed: sampleGpsDecisions(decisions, "proposed"),
        table: tableReady,
        ecrit: false,
      },
      null,
      2
    )
  );
  if (!apply || !writes.length) return;
  if (!tableReady) throw new Error("La table crm_hotel_supplier_links n’est pas en place.");

  const littleById = new Map(little.map((row) => [row.id, row]));
  const canonicalByLe = new Map(
    existing.filter((row) => row.provider === "little_emperors").map((row) => [row.providerHotelId, row.canonicalId])
  );

  const writtenRatehawkIds = new Set<string>();
  for (const write of writes) {
    if (writtenRatehawkIds.has(write.ratehawkId)) continue;
    const hotel = littleById.get(write.littleEmperorsId);
    if (!hotel) continue;
    let canonicalId = canonicalByLe.get(write.littleEmperorsId) || "";
    if (!canonicalId) {
      const slot = canonicalSlot(hotel);
      const inserted = await db
        .from("crm_hotels_canonical")
        .upsert(
          [
            {
              name: (hotel.name || "Hôtel").slice(0, 160),
              name_key: slot.nameKey,
              city: (hotel.city || "").slice(0, 80),
              city_key: slot.cityKey,
              latitude: hotel.latitude,
              longitude: hotel.longitude,
            },
          ],
          { onConflict: "name_key,city_key" }
        )
        .select("id");
      if (inserted.error) throw new Error(inserted.error.message);
      canonicalId = String(inserted.data?.[0]?.id || "");
      if (!canonicalId) throw new Error("Fiche canonique introuvable après écriture.");
      canonicalByLe.set(write.littleEmperorsId, canonicalId);
      const leExisting = existing.find((row) => row.provider === "little_emperors" && row.providerHotelId === write.littleEmperorsId);
      if (!leExisting) {
        const leInsert = await db.from("crm_hotel_supplier_links").insert([
          {
            canonical_id: canonicalId,
            provider: "little_emperors",
            provider_hotel_id: write.littleEmperorsId,
            provider_name: hotel.name.slice(0, 160),
            confidence: 1,
            method: "import",
            status: "confirmed",
          },
        ]);
        if (leInsert.error) throw new Error(leInsert.error.message);
      }
    }

    const rhExisting = existing.find((row) => row.provider === "ratehawk" && row.providerHotelId === write.ratehawkId);
    if (rhExisting && (rhExisting.status === "confirmed" || rhExisting.status === "rejected" || rhExisting.method === "manual")) {
      continue;
    }
    const canonicalHasLockedRatehawk = existing.some(
      (row) =>
        row.provider === "ratehawk" &&
        row.canonicalId === canonicalId &&
        (row.status === "confirmed" || row.status === "rejected" || row.method === "manual")
    );
    if (canonicalHasLockedRatehawk) continue;
    const payload = {
      canonical_id: canonicalId,
      provider: "ratehawk",
      provider_hotel_id: write.ratehawkId,
      provider_name: (ratehawk.find((row) => row.id === write.ratehawkId)?.name || "").slice(0, 160) || null,
      confidence: write.confidence,
      method: write.method,
      status: write.status,
    };
    if (rhExisting) {
      const updated = await db
        .from("crm_hotel_supplier_links")
        .update(payload)
        .eq("provider", "ratehawk")
        .eq("provider_hotel_id", write.ratehawkId)
        .eq("status", "proposed");
      if (updated.error) throw new Error(updated.error.message);
    } else {
      const inserted = await db.from("crm_hotel_supplier_links").insert([payload]);
      if (inserted.error) throw new Error(inserted.error.message);
    }
    writtenRatehawkIds.add(write.ratehawkId);
  }
  console.log(JSON.stringify({ ecrit: true, liens: writes.length }));
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : "échec");
    process.exit(1);
  });
