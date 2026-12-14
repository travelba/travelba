/** Colonnes qu’un INSERT ne peut pas fournir : identité, horodatage, texte généré. */
const SKIP = new Set(["id", "created_at", "updated_at", "search_text", "list_text"]);

/**
 * Ligne prête pour un INSERT.
 * `search_text` est généré (crm_travel_companions) : le recopier fait échouer la copie.
 */
export function insertableRow(row: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (SKIP.has(key)) continue;
    next[key] = value;
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (SKIP.has(key)) continue;
    next[key] = value;
  }
  return next;
}
