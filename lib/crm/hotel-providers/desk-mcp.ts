import "server-only";

import { McpWriteError } from "@/lib/crm/mcp-write";
import {
  emptyCanonicalMemory,
  fillSearchCoords,
  parseUnifiedHotelSearch,
  searchUnifiedHotels,
  unifiedHotelSearchEnabled,
} from "./unified-search";
import { loadCanonicalMemory, persistSupplierLinks } from "./unified-search-store";
import { decideProposedLink, listProposedReviews } from "./review-store";

const CLOSED = "La recherche unifiée n’est pas ouverte.";

/** Recherche agence. Sans persistance, aucun lien n’est écrit. */
export async function rechercheHotelsUnifiee(input: unknown, persist: boolean) {
  if (!unifiedHotelSearchEnabled()) return { ouvert: false, message: CLOSED };
  const parsed = parseUnifiedHotelSearch(input);
  if (!parsed.ok) throw new McpWriteError(parsed.message);
  const filled = fillSearchCoords(parsed.query);
  let memory = emptyCanonicalMemory();
  let catalogue: { ok: true } | { ok: false; message: string } = { ok: true };
  try {
    const cityScope = filled.query.city || (filled.query.hotelName ? "" : filled.query.destination || "");
    const loaded = await loadCanonicalMemory({ city: cityScope });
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

/** Aperçu, puis confirmation ou rejet d’un lien proposed. */
export async function deciderRapprochementHotel(input: { id?: unknown; decision?: unknown; confirmer?: unknown }, staffId: string | null) {
  if (!unifiedHotelSearchEnabled()) throw new McpWriteError(CLOSED);
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (input.confirmer !== true) {
    const listed = await listProposedReviews();
    if (!listed.ok) throw new McpWriteError(listed.message);
    const row = listed.rows.find((item) => item.id === id);
    if (!row) throw new McpWriteError("Ce rapprochement n’est plus à valider.");
    return { apercu: true, ...row };
  }
  const result = await decideProposedLink({ id, decision: input.decision, staffId });
  if (!result.ok) throw new McpWriteError(result.message);
  return { ecrit: true, status: result.status };
}
