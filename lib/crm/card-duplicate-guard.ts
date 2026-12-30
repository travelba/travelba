import type { SupabaseClient } from "@supabase/supabase-js";
import {
  decideCardUpdate,
  decideCardWrite,
  duplicateCompleteMessage,
  duplicateForceStamp,
  fillMissingCardFields,
  type DuplicateCard,
  type DuplicateDecision,
} from "@/lib/crm/card-duplicate";
import { dbErrorMessage, type DbErrorLike } from "@/lib/crm/db-error";
import { journalCardWrite, type CardWriteActor } from "@/lib/crm/card-write-log";
import { refreshBookingLedger, ledgerWarning } from "@/lib/crm/bookings";

const CARD_COLUMNS =
  "id, kind, title, supplier, confirmation_ref, start_at, end_at, amount, details, lifecycle, visible_to_client, price_mode, include_in_ledger";

export async function loadActiveBookingCards(supabase: SupabaseClient, bookingId: string) {
  const [{ data, error }, booking] = await Promise.all([
    supabase.from("crm_booking_items").select(CARD_COLUMNS).eq("booking_id", bookingId),
    supabase
      .from("crm_bookings")
      .select("status, archived_at, price_mode, client_settles_stay")
      .eq("id", bookingId)
      .maybeSingle(),
  ]);
  if (error) return { error: dbErrorMessage(error as DbErrorLike, "Cartes du dossier illisibles.") };
  const row = booking.data as {
    status?: string | null;
    archived_at?: string | null;
    price_mode?: string | null;
    client_settles_stay?: boolean | null;
  } | null;
  const billable =
    row?.status !== "cancelled" &&
    !row?.archived_at &&
    row?.price_mode !== "forfait" &&
    row?.client_settles_stay !== true;
  return {
    cards: ((data || []) as DuplicateCard[]).filter((card) => card.id && card.lifecycle !== "superseded"),
    billable,
  };
}

export { decideCardWrite };
export type { DuplicateDecision };

export async function completeExistingCard(
  supabase: SupabaseClient,
  bookingId: string,
  current: DuplicateCard,
  incoming: {
    title?: string | null;
    supplier?: string | null;
    confirmation_ref?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    amount?: number | string | null;
    details?: Record<string, unknown> | null;
  },
  actor: CardWriteActor
) {
  const filled = fillMissingCardFields(current, incoming);
  const patch: Record<string, unknown> = {
    title: filled.title,
    supplier: filled.supplier,
    confirmation_ref: filled.confirmation_ref,
    start_at: filled.start_at,
    end_at: filled.end_at,
    details: filled.details,
  };
  if (filled.amount !== current.amount) {
    patch.amount = filled.amount;
    patch.price_mode = "avec";
    patch.include_in_ledger = true;
  }
  const { data, error } = await supabase
    .from("crm_booking_items")
    .update(patch)
    .eq("id", current.id)
    .eq("booking_id", bookingId)
    .select("*")
    .single();
  if (error || !data) return { error: dbErrorMessage(error as DbErrorLike, "Carte non complétée."), status: 400 as const };
  await journalCardWrite({
    bookingId,
    cardId: current.id,
    title: String(filled.title || current.title || ""),
    actor,
    gesture: "complete",
  });
  const warning = await ledgerWarning("Carte complétée", () => refreshBookingLedger(supabase, bookingId));
  return {
    item: data as Record<string, unknown>,
    ledgerWarning: warning,
    completed: true as const,
    message: duplicateCompleteMessage(current.id),
    carte_id: current.id,
  };
}

export function stampForcedDuplicate(details: Record<string, unknown> | null | undefined) {
  return duplicateForceStamp(details);
}

export async function guardDirectCardWrite(
  supabase: SupabaseClient,
  bookingId: string,
  incoming: DuplicateCard,
  body: Record<string, unknown>,
  actor: CardWriteActor,
  ignoreId?: string
): Promise<
  | { action: "create"; details: Record<string, unknown> | null | undefined; force: boolean }
  | { action: "complete"; item: Record<string, unknown>; message: string; carte_id: string }
  | { action: "refuse"; error: string; carte_id: string; confirmation_requise?: boolean }
> {
  const loaded = await loadActiveBookingCards(supabase, bookingId);
  if ("error" in loaded) return { action: "refuse", error: loaded.error || "Cartes du dossier illisibles.", carte_id: "" };
  if (!loaded.billable && incoming.kind !== "hotel") {
    return { action: "create", details: incoming.details, force: false };
  }
  const current = ignoreId ? loaded.cards.find((row) => row.id === ignoreId) : null;
  const decision =
    ignoreId && current
      ? decideCardUpdate(loaded.cards, current, incoming, body)
      : decideCardWrite(loaded.cards, incoming, body, ignoreId);
  if (decision.action === "refuse") {
    return {
      action: "refuse",
      error: decision.error,
      carte_id: decision.carte_id,
      confirmation_requise: decision.confirmation_requise,
    };
  }
  if (decision.action === "complete") {
    if (ignoreId) return { action: "create", details: incoming.details, force: false };
    const completed = await completeExistingCard(supabase, bookingId, decision.card, incoming, actor);
    if ("error" in completed) return { action: "refuse", error: completed.error || "Carte non complétée.", carte_id: decision.card.id };
    return {
      action: "complete",
      item: completed.item,
      message: completed.message,
      carte_id: decision.card.id,
    };
  }
  const details =
    incoming.details && typeof incoming.details === "object" ? (incoming.details as Record<string, unknown>) : {};
  return {
    action: "create",
    details: decision.force ? stampForcedDuplicate(details) : incoming.details,
    force: decision.force,
  };
}
