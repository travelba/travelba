import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { eanGet } from "@/lib/crm/expedia/client";
import { parseExpediaContent, parseExpediaRegions, type ExpediaPropertyContent } from "@/lib/crm/expedia/content-parse";
import { PRODUCTION_SUPABASE_REF, supabaseProjectIsStaging } from "@/lib/crm/preview-secrets";

const PARIS = { lat: 48.85341, lng: 2.3488 };
const BATCH = 250;

export type ExpediaPropertyRow = {
  property_id: string;
  name: string;
  city: string;
  country_code: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  stars: number | null;
  image_url: string | null;
};

type Get = (
  path: string,
  query: URLSearchParams,
  options?: { journal?: boolean; timeoutMs?: number; customerIp?: string | null }
) => Promise<{ data: unknown }>;

/**
 * En preview, le cache n’est écrit que sur le projet de staging.
 * Hors preview, la production reste refusée. Un Expedia qui n’est pas le test est refusé.
 */
export function expediaCacheGuard(env: Record<string, string | undefined> = process.env) {
  const url = (env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL || "").trim();
  const preview = env.VERCEL_ENV === "preview";
  if (preview && !supabaseProjectIsStaging(url)) return "Refusé : cette preview ne pointe pas la base de test.";
  if (!url || url.includes(PRODUCTION_SUPABASE_REF)) return "Refusé : la base de production n’est pas écrite.";
  if ((env.EXPEDIA_RAPID_ENV || "").trim().toLowerCase() !== "test") return "Expedia de test seulement.";
  return null;
}

export function expediaPropertyRows(content: ExpediaPropertyContent[]): ExpediaPropertyRow[] {
  const rows: ExpediaPropertyRow[] = [];
  const seen = new Set<string>();
  for (const row of content) {
    const propertyId = row.propertyId.trim().slice(0, 40);
    const name = row.name.replace(/\s+/g, " ").trim().slice(0, 160);
    if (!propertyId || !name || seen.has(propertyId)) continue;
    seen.add(propertyId);
    const country = row.countryCode && /^[A-Z]{2}$/.test(row.countryCode) ? row.countryCode : null;
    rows.push({
      property_id: propertyId,
      name,
      city: (row.city || "").slice(0, 80),
      country_code: country,
      address: row.address ? row.address.slice(0, 240) : null,
      latitude: row.lat,
      longitude: row.lng,
      stars: row.stars,
      image_url: row.image,
    });
  }
  return rows;
}

/**
 * Contenu Rapid de test pour Paris. Aucune fiche n’est inventée :
 * sans nom dans la réponse, la liste reste vide.
 */
export async function readParisExpediaContent(get: Get = eanGet) {
  const call = { journal: false as const, timeoutMs: 20_000, customerIp: "127.0.0.1" };
  const query = new URLSearchParams();
  query.set("language", "fr-FR");
  query.set("include", "details");
  query.set("supply_source", "expedia");
  query.set("type", "city");
  query.set("limit", "5");
  query.set("area", `25,${PARIS.lat},${PARIS.lng}`);
  const listed = await get("/regions", query, call);
  const regions = parseExpediaRegions(listed.data);
  const picked =
    regions.find((region) => foldHotelLabel(region.name).includes("paris")) || regions[0];
  if (!picked) return { region: "", requested: 0, rows: [] as ExpediaPropertyRow[] };
  let ids = picked.propertyIds.filter((id) => id.trim());
  if (!ids.length && picked.id) {
    const detail = new URLSearchParams();
    detail.set("language", "fr-FR");
    detail.set("include", "property_ids");
    const full = await get(`/regions/${picked.id}`, detail, { ...call, timeoutMs: 20_000 });
    const parsed = parseExpediaRegions(full.data);
    const row = parsed.find((region) => region.id === picked.id) || parsed[0];
    ids = (row?.propertyIds || []).filter((id) => id.trim());
  }
  const unique = [...new Set(ids)].slice(0, BATCH);
  const content: ExpediaPropertyContent[] = [];
  for (let from = 0; from < unique.length; from += BATCH) {
    const batch = unique.slice(from, from + BATCH);
    const body = new URLSearchParams();
    body.set("language", "fr-FR");
    body.set("supply_source", "expedia");
    for (const id of batch) body.append("property_id", id);
    const response = await get("/properties/content", body, { ...call, timeoutMs: 30_000 });
    content.push(...parseExpediaContent(response.data));
  }
  return { region: picked.name, requested: unique.length, rows: expediaPropertyRows(content) };
}
