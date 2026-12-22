import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import { distanceKm } from "./matching";
import { distanceLabel, gpsLabel, methodLabel, parseReviewDecision, providerLabel, scoreLabel, type ProposedReviewRow, type ReviewFiche } from "./desk-view";
import {
  paginateProposedReviews,
  parseProposedReviewQuery,
  reviewCityMatches,
  type ProposedReviewQuery,
} from "./review-page";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LINK_PAGE = 1000;

export type { ProposedReviewRow, ReviewFiche };
export type { ProposedReviewQuery };

type LinkRow = {
  id: string;
  canonical_id: string;
  provider: string;
  provider_hotel_id: string;
  provider_name: string | null;
  confidence: number | string;
  method: string;
};

type Place = {
  name: string;
  address: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
};

export type ProposedReviewPage = {
  rows: ProposedReviewRow[];
  total: number;
  remaining: number;
  page: number;
  pageSize: number;
  pages: number;
};

function num(value: unknown) {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function fiche(title: string, place: Place): ReviewFiche {
  return {
    title,
    name: place.name || "Hôtel",
    address: place.address,
    city: place.city,
    gps: gpsLabel(place.lat, place.lng),
  };
}

function missingTable(error: { message?: string; code?: string } | null) {
  const message = (error?.message || "").toLowerCase();
  return error?.code === "42P01" || error?.code === "PGRST205" || message.includes("does not exist") || message.includes("schema cache");
}

async function loadAllProposedLinks() {
  const db = createServiceClient();
  const links: LinkRow[] = [];
  for (let from = 0; from < 20_000; from += LINK_PAGE) {
    const { data, error } = await db
      .from("crm_hotel_supplier_links")
      .select("id, canonical_id, provider, provider_hotel_id, provider_name, confidence, method")
      .eq("status", "proposed")
      .order("confidence", { ascending: false })
      .range(from, from + LINK_PAGE - 1);
    if (error) return { ok: false as const, error };
    const page = (data || []) as LinkRow[];
    links.push(...page);
    if (page.length < LINK_PAGE) break;
  }
  return { ok: true as const, links };
}

async function decorateLinks(links: LinkRow[]) {
  if (!links.length) return { ok: true as const, rows: [] as Array<ProposedReviewRow & { confidence: number; cities: string[] }> };
  const db = createServiceClient();
  const canonicalIds = [...new Set(links.map((row) => row.canonical_id))];
  const canonicals = new Map<string, Place>();
  for (let from = 0; from < canonicalIds.length; from += 200) {
    const slice = canonicalIds.slice(from, from + 200);
    const { data: canonicalData, error: canonicalError } = await db
      .from("crm_hotels_canonical")
      .select("id, name, city, address, latitude, longitude")
      .in("id", slice);
    if (canonicalError) {
      console.error("[hotels] fiches canoniques", canonicalError.message);
      return { ok: false as const, message: "Les fiches canoniques ne sont pas lisibles." };
    }
    for (const row of canonicalData || []) {
      const item = row as { id: string; name: string; city: string; address: string | null; latitude: number | null; longitude: number | null };
      canonicals.set(item.id, {
        name: item.name,
        city: text(item.city),
        address: text(item.address) || null,
        lat: num(item.latitude),
        lng: num(item.longitude),
      });
    }
  }
  const suppliers = await loadSupplierPlaces(links);
  const rows = links.map((link) => {
    const left = canonicals.get(link.canonical_id) || {
      name: "Fiche canonique",
      city: "",
      address: null,
      lat: null,
      lng: null,
    };
    const right = suppliers.get(`${link.provider}|${link.provider_hotel_id}`) || {
      name: text(link.provider_name) || link.provider_hotel_id,
      city: "",
      address: null,
      lat: null,
      lng: null,
    };
    const meters =
      left.lat != null && left.lng != null && right.lat != null && right.lng != null
        ? distanceKm({ lat: left.lat, lng: left.lng }, { lat: right.lat, lng: right.lng })
        : null;
    const confidence = num(link.confidence) ?? 0;
    return {
      id: link.id,
      score: scoreLabel(confidence),
      method: methodLabel(link.method),
      distance: distanceLabel(meters == null ? null : meters * 1000),
      left: fiche("Fiche canonique", left),
      right: fiche(providerLabel(link.provider), right),
      confidence,
      cities: [left.city, right.city],
    };
  });
  return { ok: true as const, rows };
}

/** Liens `proposed`, paginés. Le total compte les lignes encore à valider après filtre. */
export async function listProposedReviews(
  input?: Partial<ProposedReviewQuery> | Record<string, string | string[] | undefined>
): Promise<{ ok: true } & ProposedReviewPage | { ok: false; message: string }> {
  const query: ProposedReviewQuery =
    input && typeof (input as ProposedReviewQuery).limit === "number" && typeof (input as ProposedReviewQuery).page === "number"
      ? (input as ProposedReviewQuery)
      : parseProposedReviewQuery((input || {}) as Record<string, string | string[] | undefined>);
  const loaded = await loadAllProposedLinks();
  if (!loaded.ok) {
    console.error("[hotels] rapprochements", loaded.error.message);
    return {
      ok: false,
      message: missingTable(loaded.error) ? "La liste n’est pas encore en place." : "Les rapprochements ne sont pas lisibles.",
    };
  }
  const decorated = await decorateLinks(loaded.links);
  if (!decorated.ok) return decorated;
  const filtered = decorated.rows.filter((row) => {
    if (query.minConfidence != null && row.confidence < query.minConfidence) return false;
    return reviewCityMatches(query.city, row.cities);
  });
  const page = paginateProposedReviews(filtered, query);
  return {
    ok: true,
    rows: page.rows.map((row) => ({
      id: row.id,
      score: row.score,
      method: row.method,
      distance: row.distance,
      left: row.left,
      right: row.right,
    })),
    total: page.total,
    remaining: page.remaining,
    page: page.page,
    pageSize: page.pageSize,
    pages: page.pages,
  };
}

/** Un lien `proposed` par identifiant, même s’il n’est pas sur la première page. */
export async function getProposedReview(id: string): Promise<{ ok: true; row: ProposedReviewRow } | { ok: false; message: string }> {
  if (!UUID.test(id)) return { ok: false, message: "Lien introuvable." };
  const db = createServiceClient();
  const { data, error } = await db
    .from("crm_hotel_supplier_links")
    .select("id, canonical_id, provider, provider_hotel_id, provider_name, confidence, method, status")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[hotels] lecture rapprochement", error.message);
    return { ok: false, message: missingTable(error) ? "La liste n’est pas encore en place." : "Les rapprochements ne sont pas lisibles." };
  }
  const link = data as (LinkRow & { status: string }) | null;
  if (!link || link.status !== "proposed") return { ok: false, message: "Ce rapprochement n’est plus à valider." };
  const decorated = await decorateLinks([link]);
  if (!decorated.ok) return decorated;
  const row = decorated.rows[0];
  if (!row) return { ok: false, message: "Ce rapprochement n’est plus à valider." };
  return {
    ok: true,
    row: { id: row.id, score: row.score, method: row.method, distance: row.distance, left: row.left, right: row.right },
  };
}

async function loadSupplierPlaces(links: LinkRow[]) {
  const places = new Map<string, Place>();
  const db = createServiceClient();
  const ids = (provider: string) => [...new Set(links.filter((row) => row.provider === provider).map((row) => row.provider_hotel_id))];
  const le = ids("little_emperors").map(Number).filter((id) => Number.isInteger(id));
  const ratehawk = ids("ratehawk").map(Number).filter((id) => Number.isInteger(id));
  const expedia = ids("expedia");
  if (le.length) {
    for (let from = 0; from < le.length; from += 200) {
      const { data, error } = await db
        .from("crm_le_hotels")
        .select("le_hotel_id, hotel_name, city, latitude, longitude")
        .in("le_hotel_id", le.slice(from, from + 200));
      if (error) console.error("[hotels] fiches Little Emperors", error.message);
      for (const row of data || []) {
        const item = row as { le_hotel_id: number; hotel_name: string; city: string; latitude: number | null; longitude: number | null };
        places.set(`little_emperors|${item.le_hotel_id}`, {
          name: item.hotel_name,
          city: text(item.city),
          address: null,
          lat: num(item.latitude),
          lng: num(item.longitude),
        });
      }
    }
  }
  if (ratehawk.length) {
    for (let from = 0; from < ratehawk.length; from += 200) {
      const { data, error } = await db
        .from("crm_ratehawk_hotels")
        .select("hid, name, address, region_name, latitude, longitude")
        .in("hid", ratehawk.slice(from, from + 200));
      if (error) console.error("[hotels] fiches RateHawk", error.message);
      for (const row of data || []) {
        const item = row as { hid: number; name: string; address: string | null; region_name: string | null; latitude: number | null; longitude: number | null };
        places.set(`ratehawk|${item.hid}`, {
          name: item.name,
          city: text(item.region_name),
          address: text(item.address) || null,
          lat: num(item.latitude),
          lng: num(item.longitude),
        });
      }
    }
  }
  if (expedia.length) {
    for (let from = 0; from < expedia.length; from += 200) {
      const { data, error } = await db
        .from("crm_expedia_properties")
        .select("property_id, name, address, city, latitude, longitude")
        .in("property_id", expedia.slice(from, from + 200));
      if (error) console.error("[hotels] fiches Expedia", error.message);
      for (const row of data || []) {
        const item = row as { property_id: string; name: string; address: string | null; city: string; latitude: number | null; longitude: number | null };
        places.set(`expedia|${item.property_id}`, {
          name: item.name,
          city: text(item.city),
          address: text(item.address) || null,
          lat: num(item.latitude),
          lng: num(item.longitude),
        });
      }
    }
  }
  return places;
}

/** Passe un lien `proposed` à confirmé ou rejeté. Un autre statut n’est pas réécrit. */
export async function decideProposedLink(input: { id: string; decision: unknown; staffId: string | null }) {
  const status = parseReviewDecision(input.decision);
  if (!UUID.test(input.id) || !status) return { ok: false as const, http: 400, message: "Lien introuvable." };
  const db = createServiceClient();
  const { data, error } = await db.from("crm_hotel_supplier_links").select("id, status").eq("id", input.id).maybeSingle();
  if (error) {
    console.error("[hotels] lecture rapprochement", error.message);
    return { ok: false as const, http: missingTable(error) ? 503 : 500, message: "La liste n’est pas encore en place." };
  }
  const row = data as { id: string; status: string } | null;
  if (!row || row.status !== "proposed") return { ok: false as const, http: 409, message: "Ce rapprochement n’est plus à valider." };
  const { error: updateError } = await db
    .from("crm_hotel_supplier_links")
    .update({
      status,
      confirmed_by: input.staffId,
      confirmed_at: new Date().toISOString(),
    })
    .eq("id", input.id)
    .eq("status", "proposed");
  if (updateError) {
    console.error("[hotels] décision rapprochement", updateError.message);
    return { ok: false as const, http: 500, message: "Le rapprochement n’a pas été enregistré." };
  }
  return { ok: true as const, status };
}
