import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  depositEmailAttachments,
  markEmailAttached,
  resolveEmailCardId,
} from "@/lib/crm/email-attach-run";
import {
  decideFlightAutoAttach,
  flightOnlyExtract,
  guardAutoFlightTravelers,
  hasUsableFlight,
  planFlightDeposit,
  sumFlightTicketCounts,
  type FlightAutoDecision,
} from "@/lib/crm/email-flight-deposit";
import { guardAutomaticExtract } from "@/lib/crm/auto-card-guard-run";
import { loadBookingDocumentLinks, loadBookingItems, rememberDepositInverse } from "@/lib/crm/email-inverse-run";
import { hasWave1Mark } from "@/lib/crm/email-wave1";
import { applyBookingSteps } from "@/lib/crm/email-step-run";
import { enterFlightRematch, leaveFlightRematch } from "@/lib/crm/email-flight-rematch";
import { parseExtractPayloadSafe, type BookingExtract } from "@/lib/crm/ingest-types";
import { findFlightCard, type MatchableItem } from "@/lib/crm/item-match";
import type { CrmEmailIngest } from "@/lib/crm/types";

async function flightCardIdsForExtract(admin: SupabaseClient, bookingId: string, extract: BookingExtract) {
  const { data } = await admin
    .from("crm_booking_items")
    .select("id, kind, title, confirmation_ref, start_at, end_at, details, lifecycle")
    .eq("booking_id", bookingId);
  const cards = ((data || []) as (MatchableItem & { id: string; lifecycle?: string | null })[]).filter(
    (row) => row.lifecycle !== "cancelled" && row.lifecycle !== "superseded"
  );
  const ids: string[] = [];
  for (const item of extract.items || []) {
    if ((item.kind || "") !== "flight") continue;
    const hit = findFlightCard(cards, item);
    if (hit?.id && !ids.includes(hit.id)) ids.push(hit.id);
  }
  return ids;
}

function asExtract(value: unknown): BookingExtract | null {
  if (!value || typeof value !== "object") return null;
  return parseExtractPayloadSafe(value);
}

async function foldedExtracts(admin: SupabaseClient, rowId: string): Promise<BookingExtract[]> {
  const { data } = await admin
    .from("crm_email_ingest")
    .select("id, extract")
    .eq("grouped_into", rowId)
    .neq("id", rowId)
    .limit(40);
  const extracts: BookingExtract[] = [];
  for (const row of data || []) {
    const extract = asExtract(row.extract);
    if (extract && hasUsableFlight(extract)) extracts.push(extract);
  }
  return extracts;
}

/** Prépare les vols : nombre de billets additionné, prix de vente 0, coût seulement s’il est imprimé. */
export async function prepareFlightDepositExtract(
  admin: SupabaseClient,
  bookingId: string,
  extract: BookingExtract,
  emailId: string
) {
  const [{ data: items }, folded] = await Promise.all([
    admin
      .from("crm_booking_items")
      .select("id, kind, title, supplier, confirmation_ref, start_at, end_at, details, lifecycle")
      .eq("booking_id", bookingId),
    foldedExtracts(admin, emailId),
  ]);
  const summed = sumFlightTicketCounts(extract, (items || []) as MatchableItem[], emailId, folded);
  return flightOnlyExtract(summed);
}

export function flightDepositSummary(extract: BookingExtract) {
  const plan = planFlightDeposit(extract);
  if (!plan.cartes.length) return "Les pièces sont déposées. Aucun vol exploitable.";
  const vols = plan.cartes
    .map((card) => {
      const lines = card.lignes.map((line) => line.vol).filter(Boolean).join(", ");
      const cost = card.cout == null ? "sans coût imprimé" : `coût ${card.cout}`;
      return `${card.pnr} (${lines}, ${cost})`;
    })
    .join(" · ");
  const notes = (extract.items || [])
    .flatMap((item) => {
      const details = item.details as { party_note?: unknown; review_reason?: unknown } | null | undefined;
      return [details?.party_note, details?.review_reason];
    })
    .filter((note): note is string => typeof note === "string" && note.trim().length > 0)
    .map((note) => note.trim());
  const uniqueNotes = [...new Set(notes)];
  const tail = uniqueNotes.length ? ` ${uniqueNotes.join(" ")}` : "";
  return `Vols déposés, cachés, prix de vente 0 € : ${vols}.${tail} Aucun message. Aucun débit.`;
}

/**
 * Dépose les fichiers et crée ou complète les cartes vol.
 * Les cartes nouvelles restent cachées. Le dépôt automatique tient les frais de billeterie au nombre de voyageurs.
 */
export async function depositFlightsOnBooking(
  admin: SupabaseClient,
  row: CrmEmailIngest,
  bookingId: string,
  customerId: string,
  actorId: string | null,
  opts?: { automatic?: boolean; reason?: string }
) {
  const extract = asExtract(row.extract);
  if (!extract || !hasUsableFlight(extract)) return { wrote: false as const, message: "", removed: false };
  enterFlightRematch();
  try {
  const summed = await prepareFlightDepositExtract(admin, bookingId, extract, row.id);
  const guarded = opts?.automatic ? guardAutoFlightTravelers(summed) : null;
  const prepared = guarded?.extract ?? summed;
  if (!(prepared.items || []).length) return { wrote: false as const, message: "", removed: false };
  if (prepared.document_status === "cancelled") {
    await admin
      .from("crm_email_ingest")
      .update({ extract: { ...extract, document_status: "cancelled" } })
      .eq("id", row.id);
    return { wrote: false as const, message: "Plus aucun passager : le mail reste une annulation. La carte n’est pas retirée.", removed: false };
  }
  let toWrite = prepared;
  const wave1 = Boolean(opts?.automatic) || hasWave1Mark(row.warnings);
  if (opts?.automatic) {
    const kept = await guardAutomaticExtract(admin, {
      bookingId,
      extract: prepared,
      emailIngestId: row.id,
      customerId,
    });
    if (!kept.extract) return { wrote: false as const, message: "", removed: kept.removed };
    toWrite = kept.extract;
  }
  const beforeItems = wave1 ? await loadBookingItems(admin, bookingId) : [];
  const beforeDocuments = wave1 ? await loadBookingDocumentLinks(admin, bookingId) : [];
  await applyBookingSteps({
    admin,
    bookingId,
    customerId,
    extract: toWrite,
    staffUserId: actorId,
    emailIngestId: row.id,
    visibleToClient: false,
    skipTicketingFee: opts?.automatic ? false : true,
    recordTravelers: guarded?.record,
    freezeClientVisibility: opts?.automatic ? true : undefined,
    reopenIfCancelled: opts?.automatic ? false : undefined,
  });
  const cardIds = await flightCardIdsForExtract(admin, bookingId, toWrite);
  const cardId = cardIds[0] || (await resolveEmailCardId(admin, bookingId, toWrite));
  const deposited = await depositEmailAttachments(
    admin,
    bookingId,
    row.id,
    row.attachments,
    cardId,
    {
      subject: row.subject,
      text: row.body_text,
      html: row.body_html,
    },
    cardIds
  );
  const message = flightDepositSummary(toWrite);
  const reason = opts?.reason ? ` (${opts.reason})` : "";
  const lead = opts?.automatic ? `Billet rattaché automatiquement${reason}. ` : "";
  await markEmailAttached(admin, row, {
    bookingId,
    customerId,
    actorId,
    summary: `${lead}${message}${deposited.added ? ` ${deposited.added} pièce(s).` : ""}`,
    cards: true,
    auditAction: opts?.automatic ? "auto_attach" : "attach_flights",
  });
  if (wave1) {
    try {
      await rememberDepositInverse(admin, row, bookingId, beforeItems, beforeDocuments);
    } catch (err) {
      console.error("[import] inverse non enregistré", err instanceof Error ? err.message : "");
    }
  }
  return { wrote: true as const, message, pieces: deposited.added, cartes: planFlightDeposit(toWrite).cartes.length, removed: false };
  } finally {
    leaveFlightRematch();
  }
}

/** À l’ingestion : un seul dossier à forte confiance. Rien n’est envoyé. Le détachement annule. */
export async function autoAttachMatchedFlight(
  admin: SupabaseClient,
  row: CrmEmailIngest,
  decision: FlightAutoDecision
) {
  return depositFlightsOnBooking(admin, row, decision.bookingId, decision.customerId, null, {
    automatic: true,
    reason: decision.reason,
  });
}

export function flightAutoDecisionFromRow(row: Pick<CrmEmailIngest, "extract" | "candidates">) {
  return decideFlightAutoAttach(asExtract(row.extract), row.candidates || []);
}
