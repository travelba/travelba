import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { refreshBookingLedger } from "./bookings";
import {
  findPliantExpenseItem,
  pliantDebitCoversTripCard,
  pliantExpenseDraft,
  pliantExpenseDuplicatesSale,
  pliantExpenseRemovable,
  pliantExpenseSyncPatch,
  uniqueSoldTripCardForPliantExpense,
} from "./pliant-expense";
import { parsePliantUsageKind, type PliantUsageKind } from "./pliant-usage";
import type { TripCostDraft } from "./trip-costs";
import { isActiveItem, isLedgerExpenseKind } from "./types";

type ItemRow = {
  id: string;
  kind: string | null;
  lifecycle?: string | null;
  details: unknown;
  amount: number | string | null;
  sort_order?: number | null;
  title?: string | null;
  supplier?: string | null;
  include_in_ledger?: boolean | null;
};

const ITEM_SELECT = "id, kind, lifecycle, details, amount, sort_order, title, supplier, include_in_ledger";

async function bookingItems(admin: SupabaseClient, bookingId: string) {
  const { data, error } = await admin.from("crm_booking_items").select(ITEM_SELECT).eq("booking_id", bookingId);
  if (error) throw new Error(error.message);
  return (data || []) as ItemRow[];
}

function amountOf(row: ItemRow) {
  if (row.amount == null) return null;
  const value = Number(row.amount);
  return Number.isFinite(value) ? value : null;
}

/** Coûts déjà posés pour ce débit. Une lecture en échec ne bloque pas : on garde l’ancien geste. */
async function costLinks(admin: SupabaseClient, bookingId: string, sourceId: string) {
  const { data, error } = await admin
    .from("crm_trip_costs")
    .select("booking_item_id")
    .eq("booking_id", bookingId)
    .eq("source", "pliant")
    .eq("source_id", sourceId);
  if (error) return null;
  return (data || []).map((row) => ({
    source: "pliant",
    sourceId,
    bookingItemId: row.booking_item_id ? String(row.booking_item_id) : null,
  }));
}

async function bookingCostLinks(admin: SupabaseClient, bookingId: string) {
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

function missingUsageColumn(message: string | undefined) {
  return Boolean(message && /usage_kind|booking_item_id/i.test(message));
}

export type PliantCardIntent = {
  usageKind: PliantUsageKind;
  bookingItemId: string | null;
};

/** Intention enregistrée à l’émission. Sans colonne, toute carte reste une prestation. */
export async function loadPliantCardIntent(admin: SupabaseClient, pliantCardId: string | null | undefined): Promise<PliantCardIntent> {
  const fallback: PliantCardIntent = { usageKind: "prestation", bookingItemId: null };
  if (!pliantCardId) return fallback;
  const first = await admin
    .from("crm_booking_cards")
    .select("usage_kind, booking_item_id")
    .eq("pliant_card_id", pliantCardId)
    .maybeSingle();
  if (first.error && missingUsageColumn(first.error.message)) return fallback;
  const row = first.data as { usage_kind?: string | null; booking_item_id?: string | null } | null;
  if (row) {
    return {
      usageKind: parsePliantUsageKind(row.usage_kind),
      bookingItemId: row.booking_item_id || null,
    };
  }
  const registry = await admin
    .from("crm_pliant_cards")
    .select("usage_kind, booking_item_id")
    .eq("pliant_card_id", pliantCardId)
    .maybeSingle();
  if (registry.error && missingUsageColumn(registry.error.message)) return fallback;
  const stored = registry.data as { usage_kind?: string | null; booking_item_id?: string | null } | null;
  if (!stored) return fallback;
  return {
    usageKind: parsePliantUsageKind(stored.usage_kind),
    bookingItemId: stored.booking_item_id || null,
  };
}

/**
 * La ligne Dépense du dossier pour cette transaction Pliant : celle qui existe déjà, sinon une nouvelle,
 * pré-remplie avec le commerçant, le montant Pliant et la date. Une seule ligne par transaction.
 * Un remboursement (coût négatif) ne crée rien. Le grand livre suit ; un séjour caché ne débite pas.
 * Un débit déjà coût d’une carte du voyage (hôtel, vol…) ne crée pas de dépense « à valider ».
 * Réservé au mode extra : une prestation n’ouvre pas de vente.
 */
export async function ensurePliantExpenseItem(
  admin: SupabaseClient,
  bookingId: string,
  draft: Pick<TripCostDraft, "sourceId" | "amountEur" | "supplier" | "occurredOn">
): Promise<{ itemId: string; created: boolean } | null> {
  const expense = pliantExpenseDraft(draft);
  if (!expense) return null;
  const [rows, links] = await Promise.all([
    bookingItems(admin, bookingId),
    costLinks(admin, bookingId, draft.sourceId),
  ]);
  const existing = findPliantExpenseItem(rows, draft.sourceId);
  if (existing) return { itemId: existing.id, created: false };
  if (links && pliantDebitCoversTripCard(draft.sourceId, links, rows)) return null;
  const maxSort = rows.reduce((max, row) => Math.max(max, Number(row.sort_order || 0)), -1);
  const { data, error } = await admin
    .from("crm_booking_items")
    .insert({
      booking_id: bookingId,
      kind: "expense",
      title: expense.title,
      amount: expense.amount,
      start_at: expense.start_at,
      include_in_ledger: true,
      sort_order: maxSort + 1,
      details: expense.details,
      visible_to_client: false,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message || "La dépense n’a pas pu être créée.");
  await refreshBookingLedger(admin, bookingId);
  return { itemId: String(data.id), created: true };
}

/**
 * Le règlement Pliant a bougé le montant : la ligne non touchée par l’agence suit. Une ligne modifiée
 * garde son montant. Renvoie vrai si la ligne a changé.
 */
export async function syncPliantExpenseItem(
  admin: SupabaseClient,
  bookingId: string,
  draft: Pick<TripCostDraft, "sourceId" | "amountEur" | "supplier" | "occurredOn">
) {
  const rows = await bookingItems(admin, bookingId);
  const item = findPliantExpenseItem(rows, draft.sourceId);
  if (!item) return { itemId: null, changed: false };
  const patch = pliantExpenseSyncPatch({ amount: amountOf(item), details: item.details }, draft);
  if (!patch) return { itemId: item.id, changed: false };
  const { error } = await admin.from("crm_booking_items").update(patch).eq("id", item.id).eq("booking_id", bookingId);
  if (error) throw new Error(error.message);
  await refreshBookingLedger(admin, bookingId);
  return { itemId: item.id, changed: true };
}

async function deleteExpenseRow(admin: SupabaseClient, bookingId: string, itemId: string) {
  const { deleteItemsKeepingPredecessors } = await import("@/lib/crm/item-succession");
  const removed = await deleteItemsKeepingPredecessors(admin, [itemId], bookingId);
  if (!removed.ok) throw new Error(removed.error?.message || "La dépense n’a pas pu être retirée.");
}

/**
 * Retire la ligne Dépense née de cette transaction, si l’agence ne l’a pas modifiée
 * (autorisation refusée, dépense déplacée vers un autre dossier). Renvoie vrai si une ligne est partie.
 */
export async function removePliantExpenseItem(admin: SupabaseClient, bookingId: string, transactionId: string) {
  const rows = await bookingItems(admin, bookingId);
  const item = findPliantExpenseItem(rows, transactionId);
  if (!item || !pliantExpenseRemovable({ amount: amountOf(item), details: item.details })) return false;
  await deleteExpenseRow(admin, bookingId, item.id);
  await refreshBookingLedger(admin, bookingId);
  return true;
}

/**
 * Après réaffectation ou détachement : retire la dépense automatique non retouchée.
 * N’appelle pas le grand livre : l’appelant le fait.
 */
export async function cleanupOrphanPliantExpense(
  admin: SupabaseClient,
  bookingId: string,
  transactionId: string,
  options?: { refresh?: boolean }
) {
  const rows = await bookingItems(admin, bookingId);
  const item = findPliantExpenseItem(rows, transactionId);
  if (!item || !pliantExpenseRemovable({ amount: amountOf(item), details: item.details })) return false;
  await deleteExpenseRow(admin, bookingId, item.id);
  if (options?.refresh !== false) await refreshBookingLedger(admin, bookingId);
  return true;
}

/**
 * Répare les doublons déjà en base : coût déjà sur une carte, ou dépense automatique
 * du même montant qu’une carte vendue. Une extra retouchée reste.
 */
export async function repairDuplicatePliantExpenses(admin: SupabaseClient, bookingId: string) {
  const [rows, costs] = await Promise.all([bookingItems(admin, bookingId), bookingCostLinks(admin, bookingId)]);
  let changed = false;
  for (const item of rows) {
    if (!isLedgerExpenseKind(item.kind) || !isActiveItem(item)) continue;
    if (!pliantExpenseDuplicatesSale(item, rows, costs)) continue;
    const removable = pliantExpenseRemovable({ amount: amountOf(item), details: item.details });
    if (!removable) continue;
    const tx = typeof (item.details as { pliant_transaction_id?: unknown } | null)?.pliant_transaction_id === "string"
      ? String((item.details as { pliant_transaction_id: string }).pliant_transaction_id)
      : "";
    const cost = costs.find((row) => row.source === "pliant" && row.sourceId === tx) || null;
    const covered = tx ? pliantDebitCoversTripCard(tx, costs, rows) : false;
    if (!covered && cost?.bookingItemId === item.id) {
      const card = uniqueSoldTripCardForPliantExpense(item, rows);
      if (card?.id) {
        const { error } = await admin.from("crm_trip_costs").update({ booking_item_id: card.id }).eq("booking_id", bookingId).eq("source", "pliant").eq("source_id", tx);
        if (error) throw new Error(error.message);
      }
    }
    await deleteExpenseRow(admin, bookingId, item.id);
    changed = true;
  }
  return changed;
}
