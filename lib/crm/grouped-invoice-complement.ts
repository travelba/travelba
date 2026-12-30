import { roundMoney } from "@/lib/crm/invoice-document";
import { AGENCY_FEE_LABEL } from "@/lib/crm/agency-fee-rate";

/**
 * Facture complémentaire : seulement les lignes ajoutées ou augmentées
 * depuis la dernière facture active. Les paiements déjà imputés ne sont pas repris.
 */

export type ComplementLedgerLine = {
  bookingId: string;
  reference: string;
  transactionId: string;
  label: string;
  amount: number;
  createdAt: string;
  updatedAt?: string | null;
};

export type ComplementBilledLine = {
  bookingId: string;
  reference?: string;
  transactionId?: string | null;
  label: string;
  amount: number;
};

export type ComplementDeltaLine = {
  key: string;
  bookingId: string;
  reference: string;
  transactionId: string;
  label: string;
  amount: number;
  previousAmount: number;
  currentAmount: number;
};

export function complementReferenceNote(originNumber: string) {
  return `Complément de ${originNumber.trim()}`;
}

export function complementLineKey(line: { bookingId: string; transactionId?: string | null; label: string }) {
  const tx = (line.transactionId || "").trim();
  if (tx) return `${line.bookingId}:${tx}`;
  return `${line.bookingId}:${line.label.trim().toLowerCase()}`;
}

function billedAmount(
  current: ComplementLedgerLine,
  billed: ComplementBilledLine[]
): number | null {
  const byTx = billed.find(
    (row) => row.bookingId === current.bookingId && row.transactionId && row.transactionId === current.transactionId
  );
  if (byTx) return roundMoney(Number(byTx.amount) || 0);
  const label = current.label.trim().toLowerCase();
  const byLabel = billed.filter(
    (row) => row.bookingId === current.bookingId && row.label.trim().toLowerCase() === label
  );
  if (byLabel.length === 1) return roundMoney(Number(byLabel[0].amount) || 0);
  return null;
}

/**
 * Écart entre le livre actuel et les lignes déjà facturées.
 * Sans instantané, une ligne créée après la facture est nouvelle.
 * Le reste de hausse, après ces nouvelles lignes, va aux lignes déjà là, la commission d’abord.
 */
export function complementDeltaLines(input: {
  current: ComplementLedgerLine[];
  billed?: ComplementBilledLine[] | null;
  invoiceCreatedAt: string;
  invoiceTotal: number;
}): ComplementDeltaLine[] {
  const current = input.current
    .map((row) => ({ ...row, amount: roundMoney(Number(row.amount) || 0), label: (row.label || "").trim() || "Prestation" }))
    .filter((row) => row.amount > 0);
  const billed = (input.billed || []).filter((row) => roundMoney(Number(row.amount) || 0) !== 0);
  const deltas: ComplementDeltaLine[] = [];

  if (billed.length) {
    for (const row of current) {
      const previous = billedAmount(row, billed);
      const before = previous == null ? 0 : previous;
      const amount = roundMoney(row.amount - before);
      if (amount <= 0) continue;
      deltas.push({
        key: complementLineKey(row),
        bookingId: row.bookingId,
        reference: row.reference,
        transactionId: row.transactionId,
        label: row.label,
        amount,
        previousAmount: before,
        currentAmount: row.amount,
      });
    }
    return deltas;
  }

  const created = (input.invoiceCreatedAt || "").trim();
  const newcomers = current.filter((row) => created && row.createdAt > created);
  const older = current.filter((row) => !created || row.createdAt <= created);
  for (const row of newcomers) {
    deltas.push({
      key: complementLineKey(row),
      bookingId: row.bookingId,
      reference: row.reference,
      transactionId: row.transactionId,
      label: row.label,
      amount: row.amount,
      previousAmount: 0,
      currentAmount: row.amount,
    });
  }
  const currentTotal = roundMoney(current.reduce((sum, row) => sum + row.amount, 0));
  const newTotal = roundMoney(newcomers.reduce((sum, row) => sum + row.amount, 0));
  let residual = roundMoney(currentTotal - roundMoney(Number(input.invoiceTotal) || 0) - newTotal);
  if (residual <= 0) return deltas;

  const raised = older
    .filter((row) => {
      const updated = (row.updatedAt || row.createdAt || "").trim();
      return !created || updated > created;
    })
    .sort((left, right) => {
      const leftFee = left.label === AGENCY_FEE_LABEL ? 0 : 1;
      const rightFee = right.label === AGENCY_FEE_LABEL ? 0 : 1;
      return leftFee - rightFee || right.amount - left.amount;
    });
  for (const row of raised) {
    if (residual <= 0) break;
    const amount = roundMoney(Math.min(row.amount, residual));
    if (amount <= 0) continue;
    deltas.push({
      key: complementLineKey(row),
      bookingId: row.bookingId,
      reference: row.reference,
      transactionId: row.transactionId,
      label: row.label,
      amount,
      previousAmount: roundMoney(row.amount - amount),
      currentAmount: row.amount,
    });
    residual = roundMoney(residual - amount);
  }
  return deltas;
}

export function applyComplementLabels(
  lines: ComplementDeltaLine[],
  edits?: { key?: string; libelle?: string }[] | null
) {
  const byKey = new Map(
    (edits || [])
      .map((row) => [(row.key || "").trim(), (row.libelle || "").trim()] as const)
      .filter(([key, label]) => key && label)
  );
  return lines.map((line) => ({
    ...line,
    label: byKey.get(line.key) || line.label,
  }));
}

export function complementSections(
  lines: ComplementDeltaLine[],
  meta: Map<string, { destination: string; dates: string; travelers: string[]; commission: boolean }>
) {
  const order: string[] = [];
  const groups = new Map<string, ComplementDeltaLine[]>();
  for (const line of lines) {
    if (!groups.has(line.bookingId)) {
      order.push(line.bookingId);
      groups.set(line.bookingId, []);
    }
    groups.get(line.bookingId)!.push(line);
  }
  return order.map((bookingId) => {
    const rows = groups.get(bookingId) || [];
    const info = meta.get(bookingId);
    return {
      bookingId,
      reference: rows[0]?.reference || "",
      destination: info?.destination || "",
      dates: info?.dates || "",
      travelers: info?.travelers || [],
      commission: info?.commission === true,
      lines: rows.map((row) => ({ label: row.label, amount: row.amount })),
      payments: [] as { label: string; amount: number }[],
    };
  });
}
