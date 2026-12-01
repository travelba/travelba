/**
 * Rapproche Little Emperors et Ratehawk : même nom, même ville, 150 m.
 * Sec par défaut. N’écrit pas les chambres, n’appelle aucun fournisseur,
 * ne réserve rien. Un lien confirmé ou refusé n’est pas réécrit.
 *
 *   npx tsx scripts/match-hotel-links.ts
 *   npx tsx scripts/match-hotel-links.ts --ecrire
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  hotelCoordinates,
  planLinkWrites,
  proposeHotelLinks,
  type HotelLinkCandidate,
  type HotelLinkStatus,
  type StoredHotelLink,
} from "../lib/crm/hotel-links";

const PAGE = 1000;

function admin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase n’est pas configuré.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function loadPages(db: SupabaseClient, table: string, columns: string, orderBy: string) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; from < 200_000; from += PAGE) {
    const { data, error } = await db.from(table).select(columns).order(orderBy).range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data || []) as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

async function loadLittleEmperors(db: SupabaseClient): Promise<HotelLinkCandidate[]> {
  let rows: Record<string, unknown>[];
  try {
    rows = await loadPages(db, "crm_le_hotels", "le_hotel_id, hotel_name, city, latitude, longitude", "le_hotel_id");
  } catch {
    rows = await loadPages(db, "crm_le_hotels", "le_hotel_id, hotel_name, city", "le_hotel_id");
  }
  return rows.map((row) => ({
    supplier: "little_emperors",
    id: String(row.le_hotel_id),
    name: String(row.hotel_name || ""),
    city: String(row.city || ""),
    ...hotelCoordinates(row),
  }));
}

async function loadRatehawk(db: SupabaseClient): Promise<HotelLinkCandidate[]> {
  const probe = await db.from("crm_ratehawk_hotels").select("hid, latitude").limit(1);
  const withCoords = !probe.error;
  const columns = withCoords
    ? "hid, name, region_name, latitude, longitude, raw_lat:raw->latitude, raw_lng:raw->longitude"
    : "hid, name, region_name";
  const hotels: HotelLinkCandidate[] = [];
  let lastHid = 0;
  for (;;) {
    const { data, error } = await db.from("crm_ratehawk_hotels").select(columns).gt("hid", lastHid).order("hid").limit(PAGE);
    if (error) throw new Error(error.message);
    const page = (data || []) as Record<string, unknown>[];
    for (const row of page) {
      hotels.push({
        supplier: "ratehawk",
        id: String(row.hid),
        name: String(row.name || ""),
        city: String(row.region_name || ""),
        ...hotelCoordinates({
          latitude: row.latitude ?? row.raw_lat,
          longitude: row.longitude ?? row.raw_lng,
        }),
      });
    }
    if (page.length < PAGE) break;
    lastHid = Number(page[page.length - 1].hid);
    if (!Number.isFinite(lastHid)) break;
  }
  return hotels;
}

async function loadExisting(db: SupabaseClient): Promise<StoredHotelLink[]> {
  const rows = await loadPages(
    db,
    "crm_hotel_links",
    "supplier_a, supplier_hotel_id_a, supplier_b, supplier_hotel_id_b, status",
    "created_at"
  );
  return rows.map((row) => ({
    supplierA: String(row.supplier_a),
    hotelIdA: String(row.supplier_hotel_id_a),
    supplierB: String(row.supplier_b),
    hotelIdB: String(row.supplier_hotel_id_b),
    status: String(row.status) as HotelLinkStatus,
  }));
}

async function main() {
  const write = process.argv.includes("--ecrire");
  const db = admin();
  const [little, ratehawk] = await Promise.all([loadLittleEmperors(db), loadRatehawk(db)]);
  let existing: StoredHotelLink[] = [];
  let tableReady = true;
  try {
    existing = await loadExisting(db);
  } catch (err) {
    tableReady = false;
    if (write) throw err;
  }
  const proposed = proposeHotelLinks([...little, ...ratehawk]);
  const { writes, skipped } = planLinkWrites(existing, proposed);
  const auto = writes.filter((row) => row.status === "auto").length;
  const pending = writes.filter((row) => row.status === "pending_review").length;
  console.log(
    JSON.stringify({
      little_emperors: little.length,
      ratehawk: ratehawk.length,
      avec_position: [...little, ...ratehawk].filter((row) => row.latitude != null).length,
      propositions: proposed.length,
      auto,
      pending_review: pending,
      deja_trances: skipped,
      table: tableReady,
      ecrit: false,
    })
  );
  if (!write || !writes.length) return;
  if (!tableReady) throw new Error("La table crm_hotel_links n’est pas en place.");
  for (let from = 0; from < writes.length; from += 200) {
    const slice = writes.slice(from, from + 200).map((row) => ({
      supplier_a: row.supplierA,
      supplier_hotel_id_a: row.hotelIdA,
      supplier_b: row.supplierB,
      supplier_hotel_id_b: row.hotelIdB,
      match_score: row.score,
      match_method: row.method,
      status: row.status,
    }));
    const { error } = await db.from("crm_hotel_links").upsert(slice, {
      onConflict: "supplier_a,supplier_hotel_id_a,supplier_b,supplier_hotel_id_b",
    });
    if (error) throw new Error(error.message);
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : "échec");
    process.exit(1);
  });
