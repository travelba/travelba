import type { SupabaseClient } from "@supabase/supabase-js";
import { loadEcbBoard, leRateDay, parisDay } from "./eur-fx";
import {
  expenseCurrency,
  expenseLooksUnconverted,
  matchPliantExpense,
  planExpenseEur,
  type ExpenseLike,
  type PliantExpenseCandidate,
} from "./expense-eur";
import {
  pliantDebitCoversTripCard,
  pliantExpenseDuplicatesSale,
  pliantExpenseRemovable,
  uniqueSoldTripCardForPliantExpense,
} from "./pliant-expense";
import { isActiveItem, isLedgerExpenseKind } from "./types";

type ItemRow = ExpenseLike & { id: string; booking_id?: string };

const ITEM_SELECT =
  "id, booking_id, kind, title, amount, start_at, lifecycle, include_in_ledger, visible_to_client, details, confirmation_ref, supplier";

const PLIANT_SELECT =
  "id, booking_id, merchant, billing_cents, billing_currency, transaction_cents, transaction_currency, amount_cents, currency, booked_at, created_at, card_last4, status, type";

function asCandidate(row: Record<string, unknown>): PliantExpenseCandidate {
  return {
    id: String(row.id),
    bookingId: row.booking_id ? String(row.booking_id) : null,
    merchant: typeof row.merchant === "string" ? row.merchant : null,
    billingCents: row.billing_cents == null ? null : Number(row.billing_cents),
    billingCurrency: typeof row.billing_currency === "string" ? row.billing_currency : null,
    transactionCents: row.transaction_cents == null ? null : Number(row.transaction_cents),
    transactionCurrency: typeof row.transaction_currency === "string" ? row.transaction_currency : null,
    amountCents: row.amount_cents == null ? null : Number(row.amount_cents),
    currency: typeof row.currency === "string" ? row.currency : null,
    bookedAt: typeof row.booked_at === "string" ? row.booked_at : null,
    createdAt: typeof row.created_at === "string" ? row.created_at : null,
    cardLast4: typeof row.card_last4 === "string" ? row.card_last4 : null,
    status: typeof row.status === "string" ? row.status : null,
    type: typeof row.type === "string" ? row.type : null,
  };
}

export async function loadPliantExpenseCandidates(
  admin: SupabaseClient,
  bookingId?: string | null
): Promise<PliantExpenseCandidate[]> {
  const foreign = await admin
    .from("crm_pliant_transactions")
    .select(PLIANT_SELECT)
    .neq("transaction_currency", "EUR")
    .limit(500);
  const linked = bookingId
    ? await admin.from("crm_pliant_transactions").select(PLIANT_SELECT).eq("booking_id", bookingId).limit(200)
    : { data: [], error: null };
  const error = foreign.error || linked.error;
  const seen = new Set<string>();
  const rows: PliantExpenseCandidate[] = [];
  for (const row of [...((foreign.data || []) as Record<string, unknown>[]), ...((linked.data || []) as Record<string, unknown>[])]) {
    const id = String(row.id || "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    rows.push(asCandidate(row));
  }
  if (error) return [];
  return rows;
}

async function loadBookingItems(admin: SupabaseClient, bookingId: string) {
  const { data, error } = await admin.from("crm_booking_items").select(ITEM_SELECT).eq("booking_id", bookingId);
  if (error) throw new Error(error.message);
  return (data || []) as ItemRow[];
}

async function loadCostLinks(admin: SupabaseClient, bookingId: string) {
  const { data, error } = await admin
    .from("crm_trip_costs")
    .select("source, source_id, booking_item_id")
    .eq("booking_id", bookingId);
  if (error) return [];
  return ((data || []) as { source?: string | null; source_id?: string | null; booking_item_id?: string | null }[]).map(
    (row) => ({
      source: row.source || "pliant",
      sourceId: row.source_id || "",
      bookingItemId: row.booking_item_id || null,
    })
  );
}

function expenseDay(item: ExpenseLike) {
  return leRateDay(item.start_at || null);
}

/**
 * Convertit une dépense hors euros avant écriture. Pliant d’abord, sinon BCE.
 * Un échec de cours refuse l’écriture : le chiffre étranger n’est pas stocké comme euro.
 */
export async function settleExpenseWrite(
  admin: SupabaseClient,
  bookingId: string,
  item: ExpenseLike
): Promise<{ amount: number; details: Record<string, unknown> } | { error: string }> {
  const currency = expenseCurrency(item);
  if (currency === "EUR" && !expenseLooksUnconverted(item)) {
    const amount = Number(item.amount);
    const details =
      item.details && typeof item.details === "object" && !Array.isArray(item.details)
        ? { ...(item.details as Record<string, unknown>) }
        : {};
    if (!Number.isFinite(amount) || amount <= 0) return { error: "Montant requis." };
    return { amount, details };
  }
  const [pliant, board] = await Promise.all([
    loadPliantExpenseCandidates(admin, bookingId),
    currency === "EUR" ? Promise.resolve(null) : loadEcbBoard(expenseDay(item)),
  ]);
  const matched = matchPliantExpense(item, pliant, bookingId);
  const plan = planExpenseEur({ item, pliant: matched, board, day: expenseDay(item) });
  if ("error" in plan) return plan;
  return { amount: plan.amount, details: plan.details };
}

async function applyExpensePatch(
  admin: SupabaseClient,
  bookingId: string,
  itemId: string,
  patch: Record<string, unknown>
) {
  const { error } = await admin.from("crm_booking_items").update(patch).eq("id", itemId).eq("booking_id", bookingId);
  if (error) throw new Error(error.message);
}

/**
 * Avant le grand livre : convertit les dépenses hors euros encore au chiffre d’origine.
 * Une dépense « à valider » n’est jamais validée ici : le clic de l’agence reste obligatoire.
 */
export async function settleBookingExpenses(admin: SupabaseClient, bookingId: string) {
  const [items, pliant] = await Promise.all([
    loadBookingItems(admin, bookingId),
    loadPliantExpenseCandidates(admin, bookingId),
  ]);
  const boards = new Map<string, Awaited<ReturnType<typeof loadEcbBoard>>>();
  let changed = false;

  for (const item of items) {
    if (!isLedgerExpenseKind(item.kind) || !isActiveItem(item)) continue;
    const patch: Record<string, unknown> = {};
    const currency = expenseCurrency(item);
    const matched = matchPliantExpense(item, pliant, bookingId);
    const needsFx = expenseLooksUnconverted(item) || (matched && currency !== "EUR");
    if (needsFx || matched) {
      const day = expenseDay(item);
      if (currency !== "EUR" && !boards.has(day)) boards.set(day, await loadEcbBoard(day));
      const plan = planExpenseEur({
        item,
        pliant: matched,
        board: boards.get(day) || null,
        day,
        forcePliant: Boolean(matched),
      });
      if (!("error" in plan) && (plan.converted || matched)) {
        const current = Number(item.amount);
        if (!Number.isFinite(current) || Math.round(current * 100) !== Math.round(plan.amount * 100) || plan.converted) {
          patch.amount = plan.amount;
          patch.details = plan.details;
        }
      }
    }

    if (!Object.keys(patch).length) continue;
    await applyExpensePatch(admin, bookingId, item.id, patch);
    changed = true;
  }
  if (await repairDuplicatePliantExpenses(admin, bookingId)) changed = true;
  return changed;
}

/** Retire les dépenses Pliant automatiques qui doubleraient une carte déjà vendue. */
async function repairDuplicatePliantExpenses(admin: SupabaseClient, bookingId: string) {
  const [items, costs] = await Promise.all([loadBookingItems(admin, bookingId), loadCostLinks(admin, bookingId)]);
  let changed = false;
  for (const item of items) {
    if (!isLedgerExpenseKind(item.kind) || !isActiveItem(item)) continue;
    if (!pliantExpenseDuplicatesSale(item, items, costs)) continue;
    if (!pliantExpenseRemovable({ amount: item.amount == null ? null : Number(item.amount), details: item.details })) continue;
    const details = item.details && typeof item.details === "object" && !Array.isArray(item.details) ? (item.details as Record<string, unknown>) : {};
    const tx = typeof details.pliant_transaction_id === "string" ? details.pliant_transaction_id : "";
    const cost = costs.find((row) => row.source === "pliant" && row.sourceId === tx) || null;
    const covered = tx ? pliantDebitCoversTripCard(tx, costs, items) : false;
    if (!covered && cost?.bookingItemId === item.id) {
      const card = uniqueSoldTripCardForPliantExpense(item, items);
      if (card?.id) {
        const { error } = await admin
          .from("crm_trip_costs")
          .update({ booking_item_id: card.id })
          .eq("booking_id", bookingId)
          .eq("source", "pliant")
          .eq("source_id", tx);
        if (error) throw new Error(error.message);
      }
    }
    const { deleteItemsKeepingPredecessors } = await import("@/lib/crm/item-succession");
    const removed = await deleteItemsKeepingPredecessors(admin, [item.id], bookingId);
    if (!removed.ok) throw new Error(removed.error?.message || "La dépense en double n’a pas pu être retirée.");
    changed = true;
  }
  return changed;
}

/** Après une synchro Pliant : les dépenses hors euros déjà au dossier prennent le montant facturé. */
export async function reconcileForeignExpensesFromPliant(admin: SupabaseClient) {
  const { data, error } = await admin
    .from("crm_booking_items")
    .select("booking_id, kind, lifecycle, amount, title, details")
    .eq("kind", "expense")
    .eq("lifecycle", "active")
    .limit(500);
  if (error || !data) return 0;
  const bookingIds = new Set<string>();
  for (const row of data as ItemRow[]) {
    if (expenseCurrency(row) === "EUR" && !expenseLooksUnconverted(row)) continue;
    if (row.booking_id) bookingIds.add(String(row.booking_id));
  }
  let updated = 0;
  for (const bookingId of bookingIds) {
    if (await settleBookingExpenses(admin, bookingId)) updated += 1;
  }
  return updated;
}

export function todayParis() {
  return parisDay();
}
