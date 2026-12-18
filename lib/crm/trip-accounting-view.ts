import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { mb3mRealm } from "./mb3m";
import { mb3mDossierLines, mb3mPieceStale, withCommercialDiscountLines, type Mb3mLedgerRow } from "./mb3m-account";
import { conformMb3mAccountLines, type Mb3mConformItem } from "./mb3m-conform";
import { loadStayPricedDiscounts } from "./displayed-stay";
import { isStayAmountKind } from "./bookings";
import {
  accountLines,
  marginByTransaction,
  previewSaleLinesFromItems,
  saleLines,
  tripAccountingState,
  tripTotals,
  withCommercialDiscountSales,
  type SaleLedgerRow,
  type TripAccountingView,
  type TripCost,
} from "./trip-costs";
import { loadDossierPendingCosts } from "./pliant-dossier-run";
import { cardTheoreticalCostEur } from "./theoretical-cost";
import { loadOutgoingQueue, loadTripCosts } from "./trip-costs-db";

export type PieceRow = {
  id: string;
  piece_number: string | null;
  printed_at: string | null;
  credited_at: string | null;
  transaction_ids: string[] | null;
  line_signature: string | null;
  amount: number | string | null;
  attempt_status?: string | null;
  attempt_error?: string | null;
  attempt_started_at?: string | null;
  attempt_started_by?: string | null;
};

export type DossierAccountingInputs = {
  charges: (Mb3mLedgerRow & SaleLedgerRow)[];
  pieces: PieceRow[];
  costs: TripCost[];
  /** Ids couverts par une facture imprimée encore valable (pas d’avoir). */
  coveredIds: string[];
  /** Pro forma ouverte (numérotée, non imprimée). */
  openNumber: string | null;
};

/** Ventes, pièces MB3M et coûts d’un dossier : une seule lecture pour la facture et le bloc. */
export async function loadDossierAccountingInputs(admin: SupabaseClient, bookingId: string): Promise<DossierAccountingInputs> {
  const [debits, pieces, costs] = await Promise.all([
    admin
      .from("crm_transactions")
      .select("id, direction, status, currency, amount, label, external_id, booking_id, kind")
      .eq("booking_id", bookingId)
      .eq("status", "posted")
      .eq("direction", "debit"),
    admin
      .from("crm_mb3m_pieces")
      .select(
        "id, piece_number, printed_at, credited_at, transaction_ids, line_signature, amount, attempt_status, attempt_error, attempt_started_at, attempt_started_by"
      )
      .eq("booking_id", bookingId)
      .eq("kind", "invoice")
      .eq("realm", mb3mRealm()),
    loadTripCosts(bookingId, admin),
  ]);
  const rows = (pieces.data || []) as PieceRow[];
  const valid = rows.filter((row) => row.printed_at && !row.credited_at);
  const open = rows.find((row) => !row.printed_at && (row.piece_number || "").trim());
  return {
    charges: (debits.data || []) as (Mb3mLedgerRow & SaleLedgerRow)[],
    pieces: rows,
    costs,
    coveredIds: valid.flatMap((row) => row.transaction_ids || []),
    openNumber: open?.piece_number?.trim() || null,
  };
}

/** Le bloc « Comptabilité du voyage » de l’onglet Argent. */
export async function buildTripAccountingView(
  admin: SupabaseClient,
  booking: {
    id: string;
    reference?: string | null;
    agency_fee_rate?: number | string | null;
    client_settles_stay?: boolean | null;
    currency?: string | null;
    visible_to_client?: boolean | null;
  },
  items: Mb3mConformItem[],
  inputs: DossierAccountingInputs,
  options?: { skipOutgoingQueue?: boolean }
): Promise<TripAccountingView> {
  // La file globale ne bloque pas l’écran, et elle n’est pas relue quand un prix est enregistré.
  const proposed = options?.skipOutgoingQueue
    ? []
    : await loadOutgoingQueue({ bookingId: booking.id }, admin).catch(() => []);
  const pending = await loadDossierPendingCosts(
    admin,
    booking.id,
    inputs.costs.map((cost) => cost.sourceId)
  ).catch(() => []);
  const inEuros = !booking.currency || booking.currency.toUpperCase() === "EUR";
  const cuts = inEuros
    ? await loadStayPricedDiscounts(admin, booking.id)
        .then((loaded) => loaded.lines.filter((line) => line.euros > 0).map((line) => ({ id: line.id, label: line.label, euros: line.euros })))
        .catch(() => [])
    : [];
  // Lignes synthétiques, sommées une fois par tripTotals. Les charges MB3M restent les débits :
  // withCommercialDiscountLines ajoute les remises de la pro forma, sans seconde ligne.
  const posted = saleLines(inputs.charges, booking.id);
  const preview = booking.visible_to_client === false && posted.length === 0 ? previewSaleLinesFromItems(items) : [];
  const sales = withCommercialDiscountSales(preview.length ? preview : posted, cuts);
  const { lines: accounted, unsold } = accountLines(sales, [...inputs.costs, ...pending]);
  const cardCostByItem = new Map<string, number>();
  for (const item of items) {
    if (!item.id) continue;
    const cardCost = cardTheoreticalCostEur(item.details);
    if (cardCost != null) cardCostByItem.set(item.id, cardCost);
  }
  const hiddenPreview = preview.length > 0;
  const lines = accounted.map((line) => {
    const cardCost = line.itemId ? cardCostByItem.get(line.itemId) ?? null : null;
    if (hiddenPreview && line.cost === 0 && cardCost != null) {
      const cost = cardCost;
      return { ...line, cost, margin: Math.round((line.sale - cost) * 100) / 100, cardCost };
    }
    return cardCost == null ? line : { ...line, cardCost };
  });
  // La signature stockée porte le libellé conformé (« Frais Agence Tourisme », « Frais agence 10 % »).
  // La comparer au libellé brut du livre (« Commission d’agence ») allumait « Marge à corriger » à tort.
  const agencyFeeRate =
    booking.agency_fee_rate == null || booking.agency_fee_rate === "" ? null : Number(booking.agency_fee_rate);
  const conformed = conformMb3mAccountLines(
    mb3mDossierLines(inputs.charges, items, marginByTransaction(accounted)),
    items,
    booking.reference,
    inputs.costs.map((cost) => ({
      source: cost.source,
      sourceId: cost.sourceId,
      bookingItemId: cost.bookingItemId,
      amountEur: cost.amountEur,
      originalCurrency: cost.originalCurrency,
    })),
    agencyFeeRate
  );
  const mbLines = withCommercialDiscountLines(conformed, cuts);
  const valid = inputs.pieces.filter((row) => row.printed_at && !row.credited_at);
  const stale = valid.filter((row) =>
    mb3mPieceStale({ transactionIds: row.transaction_ids || [], signature: row.line_signature }, mbLines)
  );
  const byTransaction: TripAccountingView["invoice"]["byTransaction"] = {};
  for (const row of inputs.pieces) {
    if (row.credited_at || !row.piece_number) continue;
    for (const id of row.transaction_ids || []) byTransaction[id] = { number: row.piece_number, printed: Boolean(row.printed_at) };
  }
  const latest = [...valid].sort((left, right) => (right.printed_at || "").localeCompare(left.printed_at || ""))[0] || null;
  const number = stale[0]?.piece_number || inputs.openNumber || latest?.piece_number || null;
  const printed = valid.length > 0;
  const marginStale = stale.length > 0;
  const anomalies: string[] = [];
  const stayItemIds = new Set(items.filter((item) => item.id && isStayAmountKind(item.kind)).map((item) => item.id as string));
  if (booking.client_settles_stay && unsold.some((cost) => cost.bookingItemId && stayItemIds.has(cost.bookingItemId))) {
    anomalies.push("Le client règle le séjour sur sa carte : un coût est rattaché à une carte sans vente au grand livre.");
  }
  return {
    lines,
    unsold,
    totals: tripTotals(lines, unsold),
    proposed,
    state: tripAccountingState({
      proposedCount: proposed.length,
      unsoldCount: unsold.length,
      invoiceNumber: number,
      invoicePrinted: printed && !inputs.openNumber,
      marginStale,
    }),
    invoice: {
      number,
      printed,
      marginStale,
      byTransaction,
      printedTotal: valid.length ? Math.round(valid.reduce((sum, row) => sum + Number(row.amount || 0), 0) * 100) / 100 : null,
      pieces: inputs.pieces
        .filter((row) => !row.credited_at && (row.piece_number || "").trim())
        .map((row) => ({
          number: (row.piece_number || "").trim(),
          amount: Math.round(Number(row.amount || 0) * 100) / 100,
          printed: Boolean(row.printed_at),
        })),
    },
    anomalies,
  };
}
