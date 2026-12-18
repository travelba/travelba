/** Plafond PostgREST par défaut. Au-delà, la réponse est coupée sans erreur. */
export const POSTGREST_PAGE = 1000;

const MAX_PAGES = 50;

/**
 * Lit toutes les lignes, page par page. Une page courte termine.
 * `error` est renseigné si une page échoue ou si le plafond de pages est atteint :
 * les lignes déjà lues ne doivent pas être prises pour la liste complète.
 */
export async function readAllPages<T>(
  read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>
): Promise<{ rows: T[]; error: string | null }> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * POSTGREST_PAGE;
    const { data, error } = await read(from, from + POSTGREST_PAGE - 1);
    if (error) return { rows, error: error.message || "lecture" };
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < POSTGREST_PAGE) return { rows, error: null };
  }
  return { rows, error: "plafond" };
}
