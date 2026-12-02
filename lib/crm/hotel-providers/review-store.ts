import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import { distanceKm } from "./matching";
import { distanceLabel, gpsLabel, methodLabel, parseReviewDecision, providerLabel, scoreLabel, type ProposedReviewRow, type ReviewFiche } from "./desk-view";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type { ProposedReviewRow, ReviewFiche };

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

/** Liens `proposed`, fiche canonique à gauche et fiche fournisseur à droite. */
export async function listProposedReviews(): Promise<{ ok: true; rows: ProposedReviewRow[] } | { ok: false; message: string }> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("crm_hotel_supplier_links")
    .select("id, canonical_id, provider, provider_hotel_id, provider_name, confidence, method")
    .eq("status", "proposed")
    .order("confidence", { ascending: false })
    .limit(80);
  if (error) {
    console.error("[hotels] rapprochements", error.message);
    return {
      ok: false,
      message: missingTable(error) ? "La liste n’est pas encore en place." : "Les rapprochements ne sont pas lisibles.",
    };
  }
  const links = (data || []) as LinkRow[];
  if (!links.length) return { ok: true, rows: [] };

  const canonicalIds = [...new Set(links.map((row) => row.canonical_id))];
  const { data: canonicalData, error: canonicalError } = await db
    .from("crm_hotels_canonical")
    .select("id, name, city, address, latitude, longitude")
    .in("id", canonicalIds);
  if (canonicalError) {
    console.error("[hotels] fiches canoniques", canonicalError.message);
    return { ok: false, message: "Les fiches canoniques ne sont pas lisibles." };
  }
  const canonicals = new Map<string, Place>();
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
    };
  });
  return { ok: true, rows };
}

async function loadSupplierPlaces(links: LinkRow[]) {
  const places = new Map<string, Place>();
  const db = createServiceClient();
  const ids = (provider: string) => [...new Set(links.filter((row) => row.provider === provider).map((row) => row.provider_hotel_id))];
  const le = ids("little_emperors").map(Number).filter((id) => Number.isInteger(id));
  const ratehawk = ids("ratehawk").map(Number).filter((id) => Number.isInteger(id));
  const expedia = ids("expedia");
  if (le.length) {
    const { data, error } = await db.from("crm_le_hotels").select("le_hotel_id, hotel_name, city, latitude, longitude").in("le_hotel_id", le);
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
  if (ratehawk.length) {
    const { data, error } = await db
      .from("crm_ratehawk_hotels")
      .select("hid, name, address, region_name, latitude, longitude")
      .in("hid", ratehawk);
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
  if (expedia.length) {
    const { data, error } = await db
      .from("crm_expedia_properties")
      .select("property_id, name, address, city, latitude, longitude")
      .in("property_id", expedia);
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
