import "server-only";

import { McpWriteError } from "@/lib/crm/mcp-write";
import {
  emptyCanonicalMemory,
  fillSearchCoords,
  parseUnifiedHotelSearch,
  searchUnifiedHotels,
  unifiedHotelSearchEnabled,
} from "./unified-search";
import { loadUnifiedHotelRooms, parseUnifiedHotelRooms } from "./unified-rooms";
import { prepareDeskHotelSearch } from "./destination-catalog-store";
import { loadCanonicalMemory, persistSupplierLinks } from "./unified-search-store";
import { decideProposedLink, getProposedReview } from "./review-store";

const CLOSED = "La recherche unifiée n’est pas ouverte.";

/** Recherche agence. Sans persistance, aucun lien n’est écrit. */
export async function rechercheHotelsUnifiee(input: unknown, persist: boolean) {
  if (!unifiedHotelSearchEnabled()) return { ouvert: false, message: CLOSED };
  const parsed = parseUnifiedHotelSearch(input);
  if (!parsed.ok) throw new McpWriteError(parsed.message);
  const prepared = await prepareDeskHotelSearch(parsed.query);
  if (prepared.unresolved) {
    return {
      ouvert: true,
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
      message: "Aucune destination trouvée.",
      consigne: persist,
    };
  }
  const filled = fillSearchCoords(prepared.query);
  let memory = emptyCanonicalMemory();
  let catalogue: { ok: true } | { ok: false; message: string } = { ok: true };
  try {
    const cityScope = filled.query.city || (filled.query.hotelName ? "" : filled.query.destination || "");
    const loaded = await loadCanonicalMemory({
      city: cityScope,
      coords: filled.query.coords,
      hotelName: filled.query.hotelName,
    });
    memory = loaded;
    if (loaded.truncated) {
      catalogue = { ok: false, message: "Le référentiel hôtel est trop grand : une partie des fiches n’a pas été lue." };
    }
  } catch (err) {
    console.error("[hotels] catalogue", err instanceof Error ? err.message : "erreur");
    catalogue = { ok: false, message: "Le référentiel hôtel n’est pas lisible. Les hôtels restent séparés." };
  }
  const result = await searchUnifiedHotels(filled.query, {
    memory,
    persist: persist ? persistSupplierLinks : undefined,
  });
  return {
    ouvert: true,
    ...result,
    catalogue,
    coords: filled.query.coords ?? null,
    coordsSource: filled.source,
    consigne: persist,
  };
}

/** Toutes les chambres d’une fiche déjà trouvée. Aucune réservation. */
export async function chambresHotelUnifiee(input: unknown) {
  if (!unifiedHotelSearchEnabled()) return { ouvert: false, message: CLOSED };
  const parsed = parseUnifiedHotelRooms(input);
  if (!parsed.ok) throw new McpWriteError(parsed.message);
  const result = await loadUnifiedHotelRooms(parsed.query);
  if (!result.ok) throw new McpWriteError(result.message);
  return { ouvert: true, ...result };
}

/** Aperçu, puis confirmation ou rejet d’un lien proposed. */
export async function deciderRapprochementHotel(input: { id?: unknown; decision?: unknown; confirmer?: unknown }, staffId: string | null) {
  if (!unifiedHotelSearchEnabled()) throw new McpWriteError(CLOSED);
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (input.confirmer !== true) {
    const listed = await getProposedReview(id);
    if (!listed.ok) throw new McpWriteError(listed.message);
    return { apercu: true, ...listed.row };
  }
  const result = await decideProposedLink({ id, decision: input.decision, staffId });
  if (!result.ok) throw new McpWriteError(result.message);
  return { ecrit: true, status: result.status };
}
