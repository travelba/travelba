import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import type { CanonicalMemory, CanonicalRecord, SupplierLinkRecord } from "./canonical";
import { supplierLinkCanBeStored } from "./unified-search";

const PAGE = 1000;
const CAP = 20_000;
const PROVIDERS = new Set(["little_emperors", "expedia", "ratehawk"]);
const METHODS = new Set(["geo_name", "name_city", "manual", "import"]);
const STATUSES = new Set(["proposed", "confirmed", "rejected"]);

type Row = Record<string, unknown>;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numberOrNull(value: unknown) {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function canonicalOf(row: Row): CanonicalRecord | null {
  const id = text(row.id);
  const name = text(row.name).slice(0, 160);
  if (!id || !name) return null;
  const country = text(row.country_code);
  return {
    id,
    name,
    nameKey: text(row.name_key).slice(0, 180) || name,
    city: text(row.city).slice(0, 80),
    cityKey: text(row.city_key).slice(0, 80),
    countryCode: /^[A-Z]{2}$/.test(country) ? country : null,
    address: text(row.address).slice(0, 240) || null,
    latitude: numberOrNull(row.latitude),
    longitude: numberOrNull(row.longitude),
    stars: numberOrNull(row.stars),
  };
}

function linkOf(row: Row): SupplierLinkRecord | null {
  const provider = text(row.provider);
  const providerHotelId = text(row.provider_hotel_id);
  const canonicalId = text(row.canonical_id);
  const method = text(row.method);
  const status = text(row.status);
  if (!PROVIDERS.has(provider) || !providerHotelId || !canonicalId) return null;
  if (!METHODS.has(method) || !STATUSES.has(status)) return null;
  const confidence = numberOrNull(row.confidence) ?? 0;
  return {
    canonicalId,
    provider: provider as SupplierLinkRecord["provider"],
    providerHotelId: providerHotelId.slice(0, 80),
    providerName: text(row.provider_name).slice(0, 160) || null,
    confidence: Math.min(1, Math.max(0, confidence)),
    method: method as SupplierLinkRecord["method"],
    status: status as SupplierLinkRecord["status"],
  };
}

async function readPages(table: string, columns: string): Promise<Row[]> {
  const db = createServiceClient();
  const rows: Row[] = [];
  for (let from = 0; from < CAP; from += PAGE) {
    const { data, error } = await db.from(table).select(columns).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data || []) as unknown as Row[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

/** Fiches et liens déjà écrits. Une table absente remonte : la recherche continue sans eux. */
export async function loadCanonicalMemory(): Promise<CanonicalMemory> {
  const [canonicalRows, linkRows] = await Promise.all([
    readPages("crm_hotels_canonical", "id, name, name_key, city, city_key, country_code, address, latitude, longitude, stars"),
    readPages("crm_hotel_supplier_links", "canonical_id, provider, provider_hotel_id, provider_name, confidence, method, status"),
  ]);
  return {
    canonicals: canonicalRows.map(canonicalOf).filter((row): row is CanonicalRecord => Boolean(row)),
    links: linkRows.map(linkOf).filter((row): row is SupplierLinkRecord => Boolean(row)),
    hotels: [],
  };
}

/**
 * Consigne un lien proposed, ou confirmé, vers une fiche déjà en base.
 * Un lien rejeté, confirmé ou déjà proposed n’est pas réécrit.
 */
export async function persistSupplierLinks(links: SupplierLinkRecord[]) {
  const writable = links.filter(supplierLinkCanBeStored);
  if (!writable.length) return;
  const db = createServiceClient();
  for (const link of writable) {
    const { data: existing, error: readError } = await db
      .from("crm_hotel_supplier_links")
      .select("id, status")
      .eq("provider", link.provider)
      .eq("provider_hotel_id", link.providerHotelId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (existing) continue;
    const { error } = await db.from("crm_hotel_supplier_links").insert({
      canonical_id: link.canonicalId,
      provider: link.provider,
      provider_hotel_id: link.providerHotelId,
      provider_name: link.providerName,
      confidence: link.confidence,
      method: link.method,
      status: link.status,
    });
    if (error) throw new Error(error.message);
  }
}
