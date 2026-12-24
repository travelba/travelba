import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import {
  emptyCanonicalMemory,
  fillSearchCoords,
  parseUnifiedHotelSearch,
  searchUnifiedHotels,
  unifiedHotelSearchEnabled,
} from "@/lib/crm/hotel-providers/unified-search";
import { loadCanonicalMemory, persistSupplierLinks } from "@/lib/crm/hotel-providers/unified-search-store";
import { prepareDeskHotelSearch } from "@/lib/crm/hotel-providers/destination-catalog-store";
import { resolveAgencyCountry } from "@/lib/crm/hotel-providers/destination-place";

export const runtime = "nodejs";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 120;

/**
 * Recherche agence. Coupée tant que UNIFIED_HOTEL_SEARCH_ENABLED n’est pas ouvert,
 * et chaque fournisseur garde son propre indicateur.
 * Le parcours client ne lit pas cette route.
 */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!unifiedHotelSearchEnabled()) return jsonError("Introuvable", 404);

  const parsed = parseUnifiedHotelSearch(await request.json().catch(() => null));
  if (!parsed.ok) return jsonError(parsed.message, 400);
  const prepared = await prepareDeskHotelSearch(parsed.query);
  if (prepared.unresolved) {
    return NextResponse.json({
      enabled: true,
      hotels: [],
      providers: [],
      proposedLinks: [],
      confirmedLinks: [],
      consignation: null,
      devisesSeparees: false,
      catalogue: { ok: true },
      coords: null,
      coordsSource: "absentes",
      unresolved: true,
      suggestion: null,
      message: "Aucune destination trouvée.",
    });
  }
  const filled = fillSearchCoords(prepared.query);

  let memory = emptyCanonicalMemory();
  let catalogue: { ok: true } | { ok: false; message: string } = { ok: true };
  const countryOnly = Boolean(
    resolveAgencyCountry(filled.query.destination || "") && !(filled.query.city || "").trim() && !filled.query.hotelName
  );
  const cityScope = countryOnly
    ? ""
    : filled.query.city || (filled.query.hotelName ? "" : filled.query.destination || "");
  try {
    const loaded = await loadCanonicalMemory({
      city: cityScope,
      coords: filled.query.coords,
      hotelName: filled.query.hotelName,
      countryCode: filled.query.countryCode,
    });
    memory = loaded;
    if (loaded.truncated) {
      catalogue = { ok: false, message: "Le référentiel hôtel est trop grand : une partie des fiches n’a pas été lue." };
    }
  } catch (err) {
    console.error("[hotels] catalogue", err instanceof Error ? err.message : "erreur");
    catalogue = { ok: false, message: "Le référentiel hôtel n’est pas lisible. Les hôtels restent séparés." };
  }
  try {
    const result = await searchUnifiedHotels(filled.query, {
      memory,
      persist: persistSupplierLinks,
    });
    return NextResponse.json({
      ...result,
      catalogue,
      coords: filled.query.coords ?? null,
      coordsSource: filled.source,
    });
  } catch (err) {
    console.error("[hotels] recherche unifiée", err instanceof Error ? err.message : "erreur");
    return jsonError("La recherche unifiée a échoué.", 500);
  }
}
