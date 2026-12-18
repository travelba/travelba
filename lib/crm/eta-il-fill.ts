/** Remplissage ETA-IL : un « en cours » sans pouls depuis dix minutes est figé. */

export const ETA_IL_FILL_STALE_MS = 10 * 60 * 1000;

export const ETA_IL_FILL_STALE_NOTE =
  "Le remplissage est resté sans nouvelle. Il est bloqué et peut être relancé. Rien n’a été envoyé.";

export function etaIlFillIsStale(
  fillState: string | null | undefined,
  updatedAt: string | null | undefined,
  nowMs: number,
  staleMs = ETA_IL_FILL_STALE_MS
) {
  if (fillState !== "en_cours") return false;
  const at = updatedAt ? Date.parse(updatedAt) : Number.NaN;
  if (!Number.isFinite(at)) return true;
  return nowMs - at >= staleMs;
}

export function etaIlFillPhrase(fillState: string | null, stale: boolean) {
  if (fillState === "pret") return "Formulaire prêt. L’envoi reste à confirmer.";
  if (fillState === "bloque" || (fillState === "en_cours" && stale)) return "Le remplissage n’a pas abouti.";
  if (fillState === "en_cours") return "Le formulaire officiel est en cours de remplissage.";
  if (fillState === "a_lancer") return "Le remplissage va démarrer.";
  return null;
}

type FillRow = { travelerId: string; fillState: string | null; updatedAt: string | null };

/** Voyageurs que ce passage peut prendre. Un « en cours » récent ou un formulaire prêt reste. */
export function etaIlFillRunnable(rows: FillRow[], travelerIds: string[], nowMs: number, staleMs = ETA_IL_FILL_STALE_MS) {
  const byId = new Map(rows.map((row) => [row.travelerId, row]));
  return travelerIds.filter((id) => {
    const row = byId.get(id);
    if (!row) return true;
    if (row.fillState === "pret") return false;
    if (row.fillState === "en_cours") return etaIlFillIsStale(row.fillState, row.updatedAt, nowMs, staleMs);
    return true;
  });
}

export function groupWaitingFills(rows: { bookingId: string; travelerId: string }[]) {
  const order: string[] = [];
  const by = new Map<string, string[]>();
  for (const row of rows) {
    const ids = by.get(row.bookingId);
    if (!ids) {
      by.set(row.bookingId, [row.travelerId]);
      order.push(row.bookingId);
      continue;
    }
    if (!ids.includes(row.travelerId)) ids.push(row.travelerId);
  }
  return order.map((bookingId) => ({ bookingId, travelerIds: by.get(bookingId) || [] }));
}
