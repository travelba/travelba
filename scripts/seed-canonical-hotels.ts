/**
 * Remplit les fiches canoniques à partir des liens sûrs et des hôtels Little Emperors.
 * Les hôtels RateHawk isolés ne sont pas créés : ils le seront à la volée.
 * Sec par défaut. N’appelle aucun fournisseur, ne réserve rien, ne touche pas crm_hotel_links.
 *
 *   npx tsx scripts/seed-canonical-hotels.ts
 *   npx tsx scripts/seed-canonical-hotels.ts --ecrire
 */
import { createClient } from "@supabase/supabase-js";
import {
  planCanonicalSeed,
  type CanonicalRecord,
  type CatalogHotel,
  type StoredPair,
  type SupplierLinkRecord,
} from "../lib/crm/hotel-providers/canonical";

const PAGE = 1000;

type Row = Record<string, unknown>;

type Query = {
  select(columns: string): Query;
  order(column: string): Query;
  range(from: number, to: number): Promise<{ data: Row[] | null; error: { message: string } | null }>;
  in(column: string, values: string[]): Promise<{ data: Row[] | null; error: { message: string } | null }>;
  eq(column: string, value: string): Query;
};

type Db = {
  from(table: string): {
    select(columns: string): Query;
    upsert(
      rows: Row[],
      options: { onConflict: string }
    ): {
      select(columns: string): Promise<{ data: Row[] | null; error: { message: string } | null }>;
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
    const { data, error } = await db.from(table).select(columns).order(orderBy).range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = data || [];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

function coord(value: unknown) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : null;
}

function hotelFrom(supplier: CatalogHotel["supplier"], id: unknown, name: unknown, city: unknown, row: Row): CatalogHotel {
  return {
    supplier,
    id: String(id),
    name: String(name || ""),
    city: String(city || ""),
    countryCode: typeof row.country_code === "string" ? row.country_code : typeof row.country === "string" ? row.country : null,
    address: typeof row.address === "string" ? row.address : null,
    latitude: coord(row.latitude),
    longitude: coord(row.longitude),
    stars: row.star_rating == null ? null : Number(row.star_rating),
  };
}

async function loadRatehawk(db: Db, ids: string[]): Promise<CatalogHotel[]> {
  const hotels: CatalogHotel[] = [];
  for (let from = 0; from < ids.length; from += 200) {
    const slice = ids.slice(from, from + 200);
    if (!slice.length) continue;
    const { data, error } = await db.from("crm_ratehawk_hotels").select("hid, name, region_name, address, country_code, star_rating, latitude, longitude").in("hid", slice);
    if (error) throw new Error(error.message);
    for (const row of data || []) hotels.push(hotelFrom("ratehawk", row.hid, row.name, row.region_name, row));
  }
  return hotels;
}

function asCanonical(row: Row): CanonicalRecord {
  return {
    id: String(row.id),
    name: String(row.name || ""),
    nameKey: String(row.name_key || ""),
    city: String(row.city || ""),
    cityKey: String(row.city_key || ""),
    countryCode: typeof row.country_code === "string" ? row.country_code : null,
    address: typeof row.address === "string" ? row.address : null,
    latitude: coord(row.latitude),
    longitude: coord(row.longitude),
    stars: row.stars == null ? null : Number(row.stars),
  };
}

function asLink(row: Row): SupplierLinkRecord {
  return {
    canonicalId: String(row.canonical_id),
    provider: String(row.provider) as SupplierLinkRecord["provider"],
    providerHotelId: String(row.provider_hotel_id),
    providerName: typeof row.provider_name === "string" ? row.provider_name : null,
    confidence: Number(row.confidence || 0),
    method: String(row.method) as SupplierLinkRecord["method"],
    status: String(row.status) as SupplierLinkRecord["status"],
  };
}

async function main() {
  const write = process.argv.includes("--ecrire");
  const db = admin();
  const pairRows = await loadPages(
    db,
    "crm_hotel_links",
    "supplier_a, supplier_hotel_id_a, supplier_b, supplier_hotel_id_b, status, match_score, match_method",
    "created_at"
  );
  const pairs: StoredPair[] = pairRows
    .filter((row) => row.status === "auto" || row.status === "confirmed")
    .map((row) => ({
      supplierA: String(row.supplier_a),
      hotelIdA: String(row.supplier_hotel_id_a),
      supplierB: String(row.supplier_b),
      hotelIdB: String(row.supplier_hotel_id_b),
      status: String(row.status),
      score: Number(row.match_score || 0),
      method: String(row.match_method || ""),
    }));
  const littleRows = await loadPages(db, "crm_le_hotels", "le_hotel_id, hotel_name, city, country, latitude, longitude", "le_hotel_id");
  const little = littleRows.map((row) => hotelFrom("little_emperors", row.le_hotel_id, row.hotel_name, row.city, row));
  const ratehawkIds = [
    ...new Set(
      pairs.flatMap((pair) => [
        pair.supplierA === "ratehawk" ? pair.hotelIdA : "",
        pair.supplierB === "ratehawk" ? pair.hotelIdB : "",
      ].filter(Boolean))
    ),
  ];
  const ratehawk = ratehawkIds.length ? await loadRatehawk(db, ratehawkIds) : [];
  let expedia: CatalogHotel[] = [];
  let existingCanonicals: CanonicalRecord[] = [];
  let existingLinks: SupplierLinkRecord[] = [];
  try {
    const expediaRows = await loadPages(db, "crm_expedia_properties", "property_id, name, city, country_code, address, latitude, longitude, stars", "property_id");
    expedia = expediaRows.map((row) => hotelFrom("expedia", row.property_id, row.name, row.city, row));
    existingCanonicals = (await loadPages(db, "crm_hotels_canonical", "id, name, name_key, city, city_key, country_code, address, latitude, longitude, stars", "created_at")).map(asCanonical);
    existingLinks = (await loadPages(db, "crm_hotel_supplier_links", "canonical_id, provider, provider_hotel_id, provider_name, confidence, method, status", "created_at")).map(asLink);
  } catch (err) {
    if (write) throw err;
  }
  const plan = planCanonicalSeed({
    pairs,
    hotels: [...little, ...ratehawk, ...expedia],
    existing: { canonicals: existingCanonicals, links: existingLinks },
  });
  console.log(
    JSON.stringify({
      paires: pairs.length,
      little_emperors: little.length,
      ratehawk_charges: ratehawk.length,
      ratehawk_isoles: "non créés d'avance",
      expedia: expedia.length,
      fiches: plan.canonicals.length,
      liens: plan.links.length,
      ecrit: false,
    })
  );
  if (!write || (!plan.canonicals.length && !plan.links.length)) return;
  const idByLocal = new Map(existingCanonicals.map((row) => [row.id, row.id]));
  for (let from = 0; from < plan.canonicals.length; from += 200) {
    const slice = plan.canonicals.slice(from, from + 200).map((row) => ({
      name: row.name,
      name_key: row.nameKey,
      city: row.city,
      city_key: row.cityKey,
      country_code: row.countryCode,
      address: row.address,
      latitude: row.latitude,
      longitude: row.longitude,
      stars: row.stars,
    }));
    const { data, error } = await db.from("crm_hotels_canonical").upsert(slice, { onConflict: "name_key,city_key" }).select("id, name_key, city_key");
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      const local = plan.canonicals.find((item) => item.nameKey === row.name_key && item.cityKey === row.city_key);
      if (local) idByLocal.set(local.id, String(row.id));
    }
  }
  const links = plan.links
    .map((link) => ({
      canonical_id: idByLocal.get(link.canonicalId) || "",
      provider: link.provider,
      provider_hotel_id: link.providerHotelId,
      provider_name: link.providerName,
      confidence: link.confidence,
      method: link.method,
      status: link.status,
    }))
    .filter((link) => link.canonical_id);
  for (let from = 0; from < links.length; from += 200) {
    const { error } = await db
      .from("crm_hotel_supplier_links")
      .upsert(links.slice(from, from + 200), { onConflict: "provider,provider_hotel_id" })
      .select("id");
    if (error) throw new Error(error.message);
  }
  console.log(JSON.stringify({ ecrit: true, fiches: plan.canonicals.length, liens: links.length }));
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : "échec");
    process.exit(1);
  });
