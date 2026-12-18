import { csvDocument } from "./csv";

export const LEDGER_PERIODS = ["mois", "trimestre", "annee", "tout"] as const;
export type LedgerPeriod = (typeof LEDGER_PERIODS)[number];

export const LEDGER_PERIOD_LABELS: Record<LedgerPeriod, string> = {
  mois: "Mois en cours",
  trimestre: "Trimestre",
  annee: "Année",
  tout: "Tout",
};

export function parseLedgerPeriod(value: string | null | undefined): LedgerPeriod {
  const raw = (value || "").trim();
  return (LEDGER_PERIODS as readonly string[]).includes(raw) ? (raw as LedgerPeriod) : "tout";
}

/** Bornes inclusives `aaaa-mm-jj`. `tout` ne borne pas. */
export function ledgerPeriodBounds(period: LedgerPeriod, today: string) {
  const day = today.slice(0, 10);
  if (period === "tout" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return { from: null as string | null, to: null as string | null };
  const year = day.slice(0, 4);
  const month = Number(day.slice(5, 7));
  if (period === "mois") return { from: `${year}-${day.slice(5, 7)}-01`, to: day };
  if (period === "trimestre") {
    const start = Math.floor((month - 1) / 3) * 3 + 1;
    return { from: `${year}-${String(start).padStart(2, "0")}-01`, to: day };
  }
  return { from: `${year}-01-01`, to: day };
}

export function inLedgerPeriod(occurredOn: string | null | undefined, period: LedgerPeriod, today: string) {
  const bounds = ledgerPeriodBounds(period, today);
  if (!bounds.from) return true;
  const day = (occurredOn || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  if (day < bounds.from) return false;
  if (bounds.to && day > bounds.to) return false;
  return true;
}

/** Total reçu − total dépensé, au centime. */
export function netMargin(received: number, spent: number) {
  const net = (Number.isFinite(received) ? received : 0) - (Number.isFinite(spent) ? spent : 0);
  return Math.round(net * 100) / 100;
}

const STATUS_LABELS: Record<string, string> = {
  pending: "En attente",
  posted: "Comptabilisé",
  void: "Annulé",
};

export function ledgerCsv(
  rows: readonly {
    occurred_on: string;
    direction: string;
    customer_id: string;
    label: string;
    amount: number | string;
    currency: string;
    status: string;
  }[],
  names: ReadonlyMap<string, string>
) {
  const nameOf = (id: string) => names.get(id) || "";
  return csvDocument(
    ["Date", "Sens", "Client", "Libellé", "Montant", "Devise", "Statut"],
    rows.map((row) => [
      row.occurred_on,
      row.direction === "credit" ? "Encaissement" : "Dépense",
      nameOf(row.customer_id),
      row.label,
      row.amount,
      row.currency,
      STATUS_LABELS[row.status] || row.status,
    ])
  );
}
