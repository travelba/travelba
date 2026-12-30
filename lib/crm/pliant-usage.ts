/**
 * Intention d’une carte Pliant de dossier.
 * `prestation` (défaut) : le débit est un coût d’achat, sans ligne vendue.
 * `extra` : le débit crée une dépense « à valider », facturable après le clic.
 */

export const PLIANT_USAGE_KINDS = ["prestation", "extra"] as const;
export type PliantUsageKind = (typeof PLIANT_USAGE_KINDS)[number];

export function parsePliantUsageKind(value: unknown): PliantUsageKind {
  const raw = String(value || "")
    .trim()
    .toLowerCase();
  return raw === "extra" ? "extra" : "prestation";
}

export function parsePliantReconcileMode(value: unknown): "cout_carte" | "cout_sejour" | "extra" | null {
  const raw = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (raw === "cout_carte" || raw === "carte" || raw === "cost_card") return "cout_carte";
  if (raw === "cout_sejour" || raw === "sejour" || raw === "stay") return "cout_sejour";
  if (raw === "extra" || raw === "extra_a_facturer") return "extra";
  return null;
}
