export const RATEHAWK_SEARCH_BUSY = "Recherche des disponibilités…";
export const RATEHAWK_SEARCH_ERROR = "La recherche n’a pas abouti. Réessayez.";

/** L’écran quitte le spinner dès que la recherche se termine, y compris en échec. */
export function ratehawkSearchUi(phase: "start" | "ok" | "http" | "network", error?: string | null) {
  if (phase === "start") return { busy: RATEHAWK_SEARCH_BUSY, error: null as string | null };
  if (phase === "ok") return { busy: null, error: error || null };
  return { busy: null, error: (error || "").trim() || RATEHAWK_SEARCH_ERROR };
}
