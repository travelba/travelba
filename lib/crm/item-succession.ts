import type { SupabaseClient } from "@supabase/supabase-js";
import { itemSellingAmount, ledgerWarning, refreshBookingLedger } from "@/lib/crm/bookings";
import type { DbErrorLike } from "@/lib/crm/db-error";

/**
 * Une carte n’est remplacée que si une autre carte, encore là, prend sa suite.
 * `crm_booking_items.superseded_by` est `ON DELETE SET NULL` : retirer la
 * remplaçante vidait le lien et laissait l’ancienne « Remplacée » sans suite.
 */

export const RESTORE_CARD_PATCH = {
  lifecycle: "active",
  superseded_by: null,
} as const;

export function supersedeUpdate(replacementId: string | null | undefined, retiredId?: string | null) {
  const next = (replacementId || "").trim();
  if (!next) return null;
  if (retiredId && next === retiredId) return null;
  return { lifecycle: "superseded" as const, superseded_by: next };
}

export function predecessorsToRestore(
  rows: { id: string; lifecycle?: string | null; superseded_by?: string | null }[],
  leavingIds: string[]
) {
  const leaving = new Set(leavingIds.filter(Boolean));
  if (!leaving.size) return [];
  const ids: string[] = [];
  for (const row of rows) {
    if (row.lifecycle !== "superseded") continue;
    if (!row.superseded_by || !leaving.has(row.superseded_by)) continue;
    if (leaving.has(row.id)) continue;
    ids.push(row.id);
  }
  return ids;
}

/** Une carte cachée ne débite pas au rétablissement. Une carte montrée suit le séjour. */
export function restoreSyncsLedger(visibleToClient: boolean | null | undefined) {
  return visibleToClient === true;
}

type PredecessorRead = { ok: true; ids: string[] } | { ok: false; error: DbErrorLike };

export async function predecessorsOf(supabase: SupabaseClient, leavingIds: string[]): Promise<PredecessorRead> {
  const leaving = [...new Set(leavingIds.filter(Boolean))];
  if (!leaving.length) return { ok: true, ids: [] };
  const { data, error } = await supabase
    .from("crm_booking_items")
    .select("id, lifecycle, superseded_by")
    .eq("lifecycle", "superseded")
    .in("superseded_by", leaving);
  if (error) return { ok: false, error };
  return {
    ok: true,
    ids: predecessorsToRestore(
      (data || []) as { id: string; lifecycle?: string | null; superseded_by?: string | null }[],
      leaving
    ),
  };
}

export async function revivePredecessors(
  supabase: SupabaseClient,
  ids: string[]
): Promise<{ ok: true } | { ok: false; error: DbErrorLike }> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return { ok: true };
  const { data, error } = await supabase
    .from("crm_booking_items")
    .select("id, superseded_by")
    .in("id", unique);
  if (error) return { ok: false, error };
  const rows = (data || []) as { id: string; superseded_by: string | null }[];
  const successorIds = [...new Set(rows.map((row) => row.superseded_by).filter((id): id is string => Boolean(id)))];
  let stillThere = new Set<string>();
  if (successorIds.length) {
    const successors = await supabase.from("crm_booking_items").select("id").in("id", successorIds);
    if (successors.error) return { ok: false, error: successors.error };
    stillThere = new Set(((successors.data || []) as { id: string }[]).map((row) => row.id));
  }
  const orphaned = rows.filter((row) => !row.superseded_by || !stillThere.has(row.superseded_by)).map((row) => row.id);
  if (!orphaned.length) return { ok: true };
  const revived = await supabase.from("crm_booking_items").update(RESTORE_CARD_PATCH).in("id", orphaned);
  if (revived.error) return { ok: false, error: revived.error };
  return { ok: true };
}

/** Supprime ces cartes, puis rend actives celles dont c’était la seule remplaçante. */
export async function deleteItemsKeepingPredecessors(
  supabase: SupabaseClient,
  ids: string[],
  bookingId: string
): Promise<{ ok: true } | { ok: false; error: DbErrorLike }> {
  const leaving = [...new Set(ids.filter(Boolean))];
  if (!leaving.length) return { ok: true };
  const noted = await predecessorsOf(supabase, leaving);
  if (!noted.ok) return noted;
  const { error } = await supabase.from("crm_booking_items").delete().in("id", leaving).eq("booking_id", bookingId);
  if (error) return { ok: false, error };
  return revivePredecessors(supabase, noted.ids);
}

export type RestoreCardResult =
  | {
      ok: true;
      titre: string;
      visible_to_client: boolean;
      prix: number | null;
      debite: boolean;
      avertissement: string | null;
    }
  | { ok: false; status: number; message: string };

/**
 * Remet une carte Remplacée en active. La visibilité ne change pas.
 * Aucun message. Pas de débit tant que la carte est cachée.
 */
export async function restoreSupersededCard(
  supabase: SupabaseClient,
  input: { bookingId: string; itemId: string }
): Promise<RestoreCardResult> {
  const { data, error } = await supabase
    .from("crm_booking_items")
    .select("id, title, kind, amount, details, lifecycle, visible_to_client")
    .eq("id", input.itemId)
    .eq("booking_id", input.bookingId)
    .maybeSingle();
  if (error) return { ok: false, status: 400, message: "La carte n’a pas été rétablie." };
  if (!data) return { ok: false, status: 404, message: "Carte introuvable." };
  const item = data as {
    id: string;
    title: string | null;
    kind: string | null;
    amount: number | string | null;
    details: Record<string, unknown> | null;
    lifecycle: string | null;
    visible_to_client: boolean | null;
  };
  if (item.lifecycle !== "superseded") {
    return { ok: false, status: 400, message: "Cette carte n’est pas remplacée." };
  }
  const { data: written, error: writeError } = await supabase
    .from("crm_booking_items")
    .update(RESTORE_CARD_PATCH)
    .eq("id", item.id)
    .eq("booking_id", input.bookingId)
    .select("id")
    .maybeSingle();
  if (writeError || !written) return { ok: false, status: 400, message: "La carte n’a pas été rétablie." };
  const visible = item.visible_to_client === true;
  const raw = item.amount == null || item.amount === "" ? null : Number(item.amount);
  const prix = itemSellingAmount({
    kind: item.kind,
    amount: raw != null && Number.isFinite(raw) ? raw : null,
    details: item.details,
  });
  let debite = false;
  let avertissement: string | null = null;
  if (restoreSyncsLedger(item.visible_to_client)) {
    const { data: booking } = await supabase
      .from("crm_bookings")
      .select("visible_to_client, status")
      .eq("id", input.bookingId)
      .maybeSingle();
    avertissement = await ledgerWarning("Carte rétablie", () => refreshBookingLedger(supabase, input.bookingId));
    const stay = booking as { visible_to_client?: boolean | null; status?: string | null } | null;
    debite =
      !avertissement &&
      stay?.visible_to_client === true &&
      stay.status !== "cancelled" &&
      (prix || 0) > 0;
  }
  return {
    ok: true,
    titre: (item.title || "").trim() || "Carte",
    visible_to_client: visible,
    prix,
    debite,
    avertissement,
  };
}
