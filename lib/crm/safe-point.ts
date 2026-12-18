import { isSureSuggestion } from "./trip-costs";

export type PointableLine = {
  source: "pliant" | "revolut";
  id: string;
  party: string;
  eurAmount: number | null;
  coveredNote?: string | null;
  suggestions: {
    bookingId: string;
    itemId: string | null;
    score: number;
    confidence: "haute" | "moyenne" | "basse";
  }[];
};

/**
 * Sortie que le pointage groupé peut prendre : proposition quasi certaine,
 * une seule piste haute, montant en euros déjà connu. Le reste reste dans la file.
 */
export function isSafePointLine(line: PointableLine) {
  if (line.coveredNote) return false;
  if (line.eurAmount == null) return false;
  const top = line.suggestions[0];
  if (!top || top.confidence !== "haute" || !isSureSuggestion(top)) return false;
  return !line.suggestions.slice(1).some((hit) => hit.bookingId !== top.bookingId && (hit.confidence === "haute" || isSureSuggestion(hit)));
}

export function safePointLines<T extends PointableLine>(lines: readonly T[]) {
  return lines.filter((line) => isSafePointLine(line));
}

export function safePointTotal(lines: readonly { eurAmount: number | null }[]) {
  const total = lines.reduce((sum, line) => sum + Math.abs(line.eurAmount || 0), 0);
  return Math.round(total * 100) / 100;
}

export function safePointLabel(count: number) {
  if (count <= 0) return "Tout pointer";
  return count > 1 ? `Tout pointer (${count} sûres)` : `Tout pointer (${count} sûre)`;
}

/** Corps du POST `/api/admin/comptabilite`, le même que le bouton Rattacher d’une proposition sûre. */
export function safePointBody(line: PointableLine) {
  if (!isSafePointLine(line)) return null;
  const top = line.suggestions[0];
  const body: Record<string, unknown> = {
    action: "attach",
    source: line.source,
    id: line.id,
    booking_id: top.bookingId,
  };
  if (top.itemId) body.item_id = top.itemId;
  else if (line.source === "pliant") body.new_expense = { title: line.party, amount: Math.abs(line.eurAmount || 0) };
  else body.stay = true;
  return body;
}
