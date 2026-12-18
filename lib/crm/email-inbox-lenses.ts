import { autoAttachGaveUp } from "@/lib/crm/email-auto-stop";
import { readDecisionJournal } from "@/lib/crm/email-decision";
import { hasWave1Mark, isHorsReservationReason } from "@/lib/crm/email-wave1";

/**
 * Coupes de Boîte › Fournisseurs, après la coupure seulement.
 * Une ligne sans marque `vague1` reste dans la file historique. Elle n’est pas reclassée.
 */
export type SupplierLens = "decider" | "partiel" | "hors" | "erreur";

const DECIDER_RULES = new Set([
  "homonyme",
  "conflit-pnr",
  "conflit-segment",
  "annulation",
  "modification-ambigue",
  "sejour-visible",
]);

const QUEUE = new Set(["received", "parsed", "matched", "error"]);

export type LensRow = {
  status?: string | null;
  warnings?: unknown;
  error?: string | null;
  ignore_reason?: string | null;
  rematch_attempts?: number | null;
};

export function supplierInboxLens(row: LensRow): SupplierLens | null {
  if (!hasWave1Mark(row.warnings)) return null;
  const status = row.status || "";
  if (status === "error") return "erreur";
  if (text(row.error) && status !== "attached" && status !== "ignored" && status !== "grouped") return "erreur";
  if (autoAttachGaveUp(row.rematch_attempts) && QUEUE.has(status)) return "erreur";
  if (status === "ignored" && isHorsReservationReason(row.ignore_reason)) return "hors";
  const journal = readDecisionJournal(row.warnings);
  if (!journal) return null;
  const issues = journal.etapes.map((step) => step.issue);
  const wrote = issues.some((issue) => issue === "deposee" || issue === "retenue" || issue === "modifiee");
  const held = issues.some((issue) => issue === "ignoree" || issue === "conflit");
  if (wrote && held) return "partiel";
  if (journal.evenement === "cancellation" || journal.regle === "annulation") return "decider";
  if (DECIDER_RULES.has(journal.regle) && (!journal.cible || journal.cible.action === "hold")) return "decider";
  return null;
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function countSupplierLenses(rows: LensRow[]) {
  const counts: Record<SupplierLens, number> = { decider: 0, partiel: 0, hors: 0, erreur: 0 };
  for (const row of rows) {
    const lens = supplierInboxLens(row);
    if (lens) counts[lens] += 1;
  }
  return counts;
}
