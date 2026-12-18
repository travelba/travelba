/** Drapeau de la recherche hôtels unifiée. Sans les clients fournisseurs : l’Accueil peut le lire sans partir vers RateHawk. */

export function unifiedHotelSearchEnabled(env: Record<string, string | undefined> = process.env) {
  const flag = (env.UNIFIED_HOTEL_SEARCH_ENABLED || "").trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "on";
}
