import { toAuditRow } from "@/lib/crm/audit-events";
import { businessAuditRows, withoutUiUsage } from "@/lib/crm/ui-usage";
import { deleteBookingById } from "@/lib/crm/delete-booking";
import { cancellationApplyPlan, confirmationLookupTokens, confirmationRefsAlign } from "@/lib/crm/email-match";
import { applyCancellationToBooking, persistNewBookingFromExtract } from "@/lib/crm/ingest-booking";
import { cardStoresShortStem, confirmationShortStem, expandDistinctHotelCards } from "@/lib/crm/item-match";
import {
  automaticCardAudits,
  confirmationForStamp,
  hotelCardNeedsLeCancel,
  hotelStampChanged,
  knownRefsForIncoming,
  leConfirmationOnCard,
  planAutomaticHotelCancel,
  type KnownLeRef,
} from "@/lib/crm/le-card-guard";
import { persistLittleEmperorsHotelContacts } from "@/lib/crm/le-hotel-contacts";
import { findLeStayCard, leApiMergePatch, leStayOverlapCount } from "@/lib/crm/le-mail-reconcile";
import {
  decideLittleEmperorsAuto,
  leBookingExtract,
  leHotelStampPatch,
  leItemsForHotelStamp,
  suggestLittleEmperorsBooking,
  type LeAutoDecision,
} from "@/lib/crm/little-emperors-match";
import {
  applyHotelPublicFields,
  cancelLittleEmperorsBooking,
  fetchLittleEmperorsHotel,
  benefitsFromLeRaw,
  isLeCancelled,
  isLeFailed,
  leCreatedDossierStatus,
  fetchLittleEmperorsBooking,
  listLittleEmperorsBookings,
  LittleEmperorsError,
  type LeBooking,
} from "@/lib/crm/little-emperors";
import { leBookingNeedsWork, lePayloadMatches, type LeSnap } from "@/lib/crm/sync-delta";
import type { LeHotelCatalog } from "@/lib/crm/hotel-contact";
import { countsAsCarnetCard, isActiveItem, type CrmBookingItem } from "@/lib/crm/types";
import { recordPliantAlert } from "@/lib/crm/agency-log";
import { lockPliantCard } from "@/lib/crm/pliant";
import { pliantIdFromStayState } from "@/lib/crm/le-stay-card";
import { createServiceClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TripBooking } from "@/lib/crm/email-match";
import { readAllPages } from "@/lib/crm/postgrest-page";

const PROVIDER = "little_emperors";

/** La preview porte la clé de test : elle doit pouvoir écrire la lecture. */
function leAdmin() {
  return createServiceClient({ allowPreview: true });
}

const LATE_CANCEL =
  "La date limite d’annulation est passée. Écrivez à bookings@littleemperors.com : la politique d’annulation s’applique.";

export type LeSyncResult = {
  ok: boolean;
  fetched: number;
  linked: number;
  created: number;
  cancelled: number;
  /** Cartes rattrapées alors que la ligne Little Emperors était déjà annulée. */
  reconciled: number;
  message?: string;
  status?: number;
  code?: string;
};

export type LeCancelResult = "cancelled" | "kept" | "already" | "unmatched_card";

const LE_CARD_FROZEN = "Annulée chez Little Emperors. La carte du séjour a été gelée.";

function leCancelRef(booking: { id: number; confirmation_number: string | null }) {
  return (booking.confirmation_number || String(booking.id)).replace(/\s+/g, " ").trim().slice(0, 40);
}

function leCancelMissedSummary(result: "kept" | "unmatched_card", ref: string) {
  if (result === "kept") {
    return `Annulée chez Little Emperors (${ref}). La carte hôtel est restée : une autre réservation est encore active.`;
  }
  return `Annulation Little Emperors (${ref}) reçue, sans carte hôtel correspondante sur le dossier.`;
}

function missedLeCancelError(result: LeCancelResult, booking: LeBooking) {
  if (result === "kept" || result === "unmatched_card") return leCancelMissedSummary(result, leCancelRef(booking));
  return null;
}

function rowFromBooking(booking: LeBooking, extra: Record<string, unknown> = {}) {
  return {
    le_booking_id: booking.id,
    confirmation_number: booking.confirmation_number,
    state: booking.state,
    hotel_id: booking.hotel_id,
    hotel_name: booking.hotel_name,
    address: booking.address,
    city: booking.city,
    website: booking.website,
    check_in: booking.check_in,
    check_out: booking.check_out,
    currency: booking.currency,
    total_cost: booking.total_cost,
    is_cancellable: booking.is_cancellable,
    cancellation_deadline: booking.cancellation_deadline,
    guest_names: booking.guest_names,
    cancellation_policies: booking.cancellation_policies,
    room_types: booking.room_types,
    raw: booking,
    ...extra,
  };
}

async function rememberProbe(
  admin: SupabaseClient,
  patch: { last_status: number; last_error: string | null; last_ok_at?: string | null }
) {
  await admin.from("crm_le_sync").upsert({ provider: PROVIDER, ...patch });
}

async function enrich(bookings: LeBooking[], fetchImpl?: typeof fetch) {
  const hotels = new Map<number, Awaited<ReturnType<typeof fetchLittleEmperorsHotel>>>();
  const out: LeBooking[] = [];
  for (const booking of bookings) {
    if (booking.hotel_id == null) {
      out.push(booking);
      continue;
    }
    let hotel = hotels.get(booking.hotel_id);
    if (!hotel) {
      try {
        hotel = await fetchLittleEmperorsHotel(booking.hotel_id, fetchImpl);
        hotels.set(booking.hotel_id, hotel);
      } catch {
        out.push(booking);
        continue;
      }
    }
    out.push(applyHotelPublicFields(booking, hotel));
  }
  return out;
}

function hotelCatalogCache(admin: SupabaseClient, fetchImpl?: typeof fetch) {
  const seen = new Map<number, LeHotelCatalog | null>();
  return async function remember(hotelId: number, crmBookingId?: string | null) {
    const cached = seen.get(hotelId);
    if (cached !== undefined) {
      if (crmBookingId && cached) {
        await persistLittleEmperorsHotelContacts({
          hotelId,
          catalog: cached,
          crmBookingId,
          admin,
          fetchImpl,
        });
      }
      return cached;
    }
    const catalog = await persistLittleEmperorsHotelContacts({
      hotelId,
      crmBookingId,
      admin,
      fetchImpl,
    });
    seen.set(hotelId, catalog);
    return catalog;
  };
}

async function loadMatchContext(admin: SupabaseClient) {
  const [bookings, items, hotels, customers, travelers] = await Promise.all([
    readAllPages<{
      id: string;
      reference: string;
      title: string | null;
      destination: string | null;
      customer_id: string | null;
      status: string | null;
      start_date: string | null;
      end_date: string | null;
      visible_to_client: boolean | null;
      archived_at: string | null;
    }>((from, to) =>
      admin
        .from("crm_bookings")
        .select("id, reference, title, destination, customer_id, status, start_date, end_date, visible_to_client, archived_at")
        .neq("status", "cancelled")
        .is("archived_at", null)
        .order("id")
        .range(from, to)
    ),
    readAllPages<{ booking_id: string; confirmation_ref: string | null }>((from, to) =>
      admin.from("crm_booking_items").select("booking_id, confirmation_ref").order("id").range(from, to)
    ),
    readAllPages<{
      booking_id: string;
      kind: string | null;
      title: string | null;
      confirmation_ref: string | null;
      start_at: string | null;
      end_at: string | null;
      details: Record<string, unknown> | null;
      lifecycle: string | null;
    }>((from, to) =>
      admin
        .from("crm_booking_items")
        .select("booking_id, kind, title, confirmation_ref, start_at, end_at, details, lifecycle")
        .eq("kind", "hotel")
        .order("id")
        .range(from, to)
    ),
    readAllPages<{
      id: string;
      first_name: string | null;
      last_name: string | null;
      usage_name: string | null;
      company_name: string | null;
      email: string | null;
    }>((from, to) =>
      admin.from("crm_customers").select("id, first_name, last_name, usage_name, company_name, email").order("id").range(from, to)
    ),
    readAllPages<{ booking_id: string; first_name: string | null; last_name: string | null }>((from, to) =>
      admin.from("crm_booking_travelers").select("booking_id, first_name, last_name").order("id").range(from, to)
    ),
  ]);
  const failed = [bookings, items, hotels, customers, travelers].find((page) => page.error);
  if (failed?.error) throw new Error(failed.error);
  const itemsByBooking = new Map<
    string,
    (Pick<CrmBookingItem, "confirmation_ref"> & {
      kind?: string | null;
      title?: string | null;
      start_at?: string | null;
      end_at?: string | null;
      details?: Record<string, unknown> | null;
      lifecycle?: string | null;
    })[]
  >();
  for (const item of items.rows) {
    const list = itemsByBooking.get(item.booking_id) || [];
    list.push({ confirmation_ref: item.confirmation_ref });
    itemsByBooking.set(item.booking_id, list);
  }
  for (const hotel of hotels.rows) {
    const list = itemsByBooking.get(hotel.booking_id) || [];
    list.push(hotel);
    itemsByBooking.set(hotel.booking_id, list);
  }
  return {
    bookings: bookings.rows as TripBooking[],
    itemsByBooking,
    travelers: travelers.rows,
    customers: customers.rows.map((row) => ({
      id: row.id,
      first_name: row.first_name || "",
      last_name: row.last_name || "",
      company_name: row.company_name,
      email: row.email || "",
      usage_name: row.usage_name,
    })),
  };
}

/** Un seul dossier ouvert porte cette confirmation. Plusieurs : on ne crée pas. */
async function findUniqueDossierByConfirmation(admin: SupabaseClient, confirmation: string | null) {
  const needles = confirmationLookupTokens(confirmation);
  if (!needles.length) return null;
  const { data } = await admin
    .from("crm_booking_items")
    .select("booking_id, confirmation_ref")
    .eq("kind", "hotel")
    .or(needles.map((token) => `confirmation_ref.ilike.%${token}%`).join(","))
    .limit(30);
  const ids = new Set<string>();
  for (const row of data || []) {
    if (!confirmationRefsAlign(row.confirmation_ref, confirmation)) continue;
    if (row.booking_id) ids.add(row.booking_id);
  }
  const stem = confirmationShortStem(confirmation);
  if (!ids.size && stem) {
    const { data: shortRows } = await admin
      .from("crm_booking_items")
      .select("booking_id, confirmation_ref")
      .eq("kind", "hotel")
      .or(`confirmation_ref.ilike.%${stem}%`)
      .limit(30);
    for (const row of shortRows || []) {
      if (!cardStoresShortStem(row.confirmation_ref, stem)) continue;
      if (row.booking_id) ids.add(row.booking_id);
    }
  }
  if (!ids.size) return null;
  const { data: dossiers } = await admin
    .from("crm_bookings")
    .select("id, status, archived_at")
    .in("id", [...ids]);
  const open = (dossiers || []).filter((row) => row.status !== "cancelled" && !row.archived_at);
  if (open.length === 1) return open[0].id as string;
  if (open.length > 1) return "many" as const;
  return null;
}

async function saveLeRow(
  admin: SupabaseClient,
  leBookingId: number,
  existingId: string | undefined,
  payload: Record<string, unknown>
) {
  if (existingId) {
    const linkedId = (payload.crm_booking_id as string | null) || null;
    if (linkedId) {
      await admin.from("crm_le_bookings").update(payload).eq("id", existingId);
      return { id: existingId, crmBookingId: linkedId };
    }
    const rest = { ...payload };
    delete rest.crm_booking_id;
    await admin.from("crm_le_bookings").update(rest).eq("id", existingId);
    const { data } = await admin
      .from("crm_le_bookings")
      .select("crm_booking_id")
      .eq("id", existingId)
      .maybeSingle();
    return { id: existingId, crmBookingId: (data?.crm_booking_id as string | null) || null };
  }
  const { data: inserted } = await admin.from("crm_le_bookings").insert(payload).select("id").maybeSingle();
  if (inserted?.id) return { id: inserted.id as string, crmBookingId: (payload.crm_booking_id as string | null) || null };
  const { data: again } = await admin
    .from("crm_le_bookings")
    .select("id, crm_booking_id")
    .eq("le_booking_id", leBookingId)
    .maybeSingle();
  return {
    id: (again?.id as string | undefined) || null,
    crmBookingId: (again?.crm_booking_id as string | null) || null,
  };
}

async function stampLeStay(admin: SupabaseClient, crmBookingId: string, booking: LeBooking) {
  const { data: items } = await admin
    .from("crm_booking_items")
    .select("id, title, confirmation_ref, start_at, end_at, details, lifecycle")
    .eq("booking_id", crmBookingId)
    .eq("kind", "hotel");
  const active = (items || []).filter((item) => isActiveItem(item));
  const ids = leItemsForHotelStamp(active, booking);
  const matched = new Set(ids);
  const incomingCancelled = isLeCancelled(booking.state);
  for (const item of active) {
    if (!matched.has(item.id)) continue;
    const confirmation = confirmationForStamp(item.confirmation_ref, booking.confirmation_number, incomingCancelled);
    const raw = leHotelStampPatch(item, { ...booking, confirmation_number: confirmation }, ids.length);
    const patch = {
      details: raw.details,
      ...("confirmation_ref" in raw ? { confirmation_ref: raw.confirmation_ref } : {}),
    };
    if (!hotelStampChanged(item, patch)) continue;
    await admin.from("crm_booking_items").update(patch).eq("id", item.id).eq("booking_id", crmBookingId);
  }
}

async function knownLeRefs(admin: SupabaseClient, crmBookingId: string, booking: LeBooking): Promise<KnownLeRef[]> {
  const { data, error } = await admin
    .from("crm_le_bookings")
    .select("le_booking_id, confirmation_number, state")
    .eq("crm_booking_id", crmBookingId);
  if (error) throw new Error(error.message);
  return knownRefsForIncoming(
    ((data || []) as { le_booking_id: number | string; confirmation_number: string | null; state: string | null }[]).map(
      (row) => ({
        leBookingId: Number(row.le_booking_id),
        confirmation: row.confirmation_number,
        state: row.state,
      })
    ),
    { id: booking.id, confirmation: booking.confirmation_number, state: booking.state }
  );
}

/** Une annulation non reportée s’écrit une seule fois : journal, puis alerte du journal agence. Aucun message au client. */
async function noteLeCancelNotApplied(
  admin: SupabaseClient,
  input: {
    bookingId: string;
    customerId: string | null;
    booking: LeBooking;
    source: string;
    result: "kept" | "unmatched_card";
  }
) {
  const summary = leCancelMissedSummary(input.result, leCancelRef(input.booking));
  try {
    const existing = await withoutUiUsage(
      admin
        .from("crm_audit_events")
        .select("id, detail, entity_type, action")
        .eq("action", "le_annulation_non_reportee")
        .eq("booking_id", input.bookingId)
        .limit(40)
    );
    if (existing.error) {
      console.error("[little-emperors] annulation", "journal non lu");
    } else {
      const seen = businessAuditRows(
        (existing.data || []) as {
          entity_type?: string | null;
          action?: string | null;
          detail?: { le_booking_id?: unknown; result?: unknown };
        }[]
      ).some(
        (row) => Number(row.detail?.le_booking_id) === input.booking.id && row.detail?.result === input.result
      );
      if (!seen) {
        const audit = await admin.from("crm_audit_events").insert({
          ...toAuditRow({
            actorKind: "auto",
            action: "le_annulation_non_reportee",
            bookingId: input.bookingId,
            customerId: input.customerId,
            summary,
            detail: {
              source: input.source,
              result: input.result,
              le_booking_id: input.booking.id,
              confirmation: input.booking.confirmation_number,
            },
          }),
          entity_type: "booking",
          entity_id: input.bookingId,
        });
        if (audit.error) console.error("[little-emperors] annulation", "journal non écrit");
      }
    }
    const alerts = await admin
      .from("crm_agency_alerts")
      .select("id")
      .eq("kind", "pliant")
      .eq("entity_id", input.bookingId)
      .eq("summary", summary)
      .limit(1);
    if (alerts.error) {
      console.error("[little-emperors] annulation", "alerte non lue");
      return;
    }
    if ((alerts.data || []).length) return;
    const inserted = await admin.from("crm_agency_alerts").insert({
      kind: "pliant",
      summary,
      staff_id: null,
      entity_type: "booking",
      entity_id: input.bookingId,
    });
    if (inserted.error) console.error("[little-emperors] annulation", "alerte non écrite");
  } catch {
    console.error("[little-emperors] annulation", "non écrite");
  }
}

async function recordCardChanges(
  admin: SupabaseClient,
  input: {
    bookingId: string;
    customerId: string | null;
    itemId: string;
    source: string;
    before: { lifecycle: string | null; visible_to_client: boolean };
    patch: { lifecycle?: "cancelled"; visible_to_client?: false };
  }
) {
  const rows = automaticCardAudits({
    bookingId: input.bookingId,
    customerId: input.customerId,
    itemId: input.itemId,
    source: input.source,
    changes: [
      {
        field: "lifecycle",
        oldValue: input.before.lifecycle,
        newValue: input.patch.lifecycle || input.before.lifecycle,
      },
      {
        field: "visible_to_client",
        oldValue: input.before.visible_to_client,
        newValue: input.patch.visible_to_client === false ? false : input.before.visible_to_client,
      },
    ],
  });
  if (!rows.length) return;
  const { error } = await admin.from("crm_audit_events").insert(rows);
  if (error) throw new Error(error.message);
}

async function ensureLeDossier(opts: {
  admin: SupabaseClient;
  rowId: string;
  booking: LeBooking;
  decision: LeAutoDecision;
}) {
  if (opts.decision.kind !== "create") {
    return { crmBookingId: null as string | null, created: false, lastError: null as string | null };
  }
  const found = await findUniqueDossierByConfirmation(opts.admin, opts.booking.confirmation_number);
  if (found === "many") return { crmBookingId: null, created: false, lastError: null };
  if (found) return { crmBookingId: found, created: false, lastError: null };
  try {
    const result = await attachLittleEmperorsBooking({
      id: opts.rowId,
      customerId: opts.decision.customerId,
    });
    return { crmBookingId: result.bookingId as string, created: !result.already, lastError: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Création du dossier impossible.";
    return { crmBookingId: null, created: false, lastError: message };
  }
}

async function placeSameTrip(
  admin: SupabaseClient,
  context: Awaited<ReturnType<typeof loadMatchContext>>,
  booking: LeBooking,
  suggestion: { candidates: { score: number }[] },
  decision: LeAutoDecision
): Promise<{ decision: LeAutoDecision; lastError: string | null }> {
  if (isLeCancelled(booking.state) || isLeFailed(booking.state)) {
    return { decision, lastError: null };
  }
  const { loadSuppressions, suppressionMatches, SUPPRESSED_DOSSIER } = await import("@/lib/crm/booking-suppression");
  const { incomingTrip, reunionPlan, tripDossierFromRows } = await import("@/lib/crm/trip-match");
  const { mergeDossierInto } = await import("@/lib/crm/dossier-merge");
  const suppressions = await loadSuppressions(admin);
  const refs = [booking.confirmation_number].filter((ref): ref is string => Boolean(ref));
  if (
    decision.kind === "create" &&
    suppressions.some((row) => suppressionMatches(row, refs, [booking.id]))
  ) {
    return { decision: { kind: "wait" }, lastError: SUPPRESSED_DOSSIER };
  }
  const customersById = new Map(context.customers.map((row) => [row.id, row]));
  const peopleByBooking = new Map<string, { first_name: string; last_name: string }[]>();
  for (const row of context.bookings) {
    const holder = row.customer_id ? customersById.get(row.customer_id) : undefined;
    const people = holder
      ? [{ first_name: holder.first_name || "", last_name: holder.last_name || "" }]
      : [];
    peopleByBooking.set(row.id, people);
  }
  for (const traveler of context.travelers) {
    const list = peopleByBooking.get(traveler.booking_id) || [];
    list.push({ first_name: traveler.first_name || "", last_name: traveler.last_name || "" });
    peopleByBooking.set(traveler.booking_id, list);
  }
  const dossiers = context.bookings.map((row) =>
    tripDossierFromRows({
      booking: row,
      items: context.itemsByBooking.get(row.id) || [],
      people: peopleByBooking.get(row.id) || [],
    })
  );
  const customerId = decision.kind === "create" ? decision.customerId : null;
  const reunion = reunionPlan(incomingTrip(leBookingExtract(booking), customerId), dossiers);
  if (reunion.hold) return { decision: { kind: "wait" }, lastError: reunion.hold };
  const strongTie = suggestion.candidates.filter((row) => row.score >= 90).length > 1;
  let next = decision;
  if (reunion.keeper && !strongTie) next = { kind: "link", bookingId: reunion.keeper.id };
  const keepId = next.kind === "link" ? next.bookingId : null;
  if (keepId) {
    for (const dropId of reunion.mergeIds) {
      if (dropId === keepId) continue;
      const merged = await mergeDossierInto(admin, keepId, dropId);
      if (!merged.ok && merged.message) return { decision: next, lastError: merged.message };
    }
  }
  return { decision: next, lastError: null };
}

async function ensureLeHotelCard(admin: SupabaseClient, crmBookingId: string, booking: LeBooking) {
  if (isLeCancelled(booking.state) || isLeFailed(booking.state)) return;
  const { data: dossier } = await admin
    .from("crm_bookings")
    .select("id, customer_id, status, archived_at")
    .eq("id", crmBookingId)
    .maybeSingle();
  if (!dossier?.customer_id || dossier.archived_at || dossier.status === "cancelled") return;
  const { data: items } = await admin
    .from("crm_booking_items")
    .select("id, title, confirmation_ref, start_at, end_at, details, lifecycle")
    .eq("booking_id", crmBookingId)
    .eq("kind", "hotel");
  const rows = (items || []).map((item) => ({ ...item, kind: "hotel" as const }));
  const active = rows.filter((item) => isActiveItem(item));
  const stamped = leItemsForHotelStamp(active, booking);
  const apiStay = {
    kind: "hotel" as const,
    title: booking.hotel_name,
    confirmation_ref: booking.confirmation_number,
    start_at: booking.check_in,
    end_at: booking.check_out,
    details: {
      hotel_name: booking.hotel_name,
      le_hotel_id: booking.hotel_id,
      source_family: "little_emperors",
    },
  };
  const target =
    stamped.length === 1
      ? active.find((item) => item.id === stamped[0]) || null
      : stamped.length === 0
        ? findLeStayCard(rows, apiStay)
        : null;
  if (target) {
    const patch = leApiMergePatch(target, booking);
    await admin.from("crm_booking_items").update(patch).eq("id", target.id).eq("booking_id", crmBookingId);
  }
  const { applyExtractToBooking } = await import("@/lib/crm/ingest-booking");
  const { applyStoredLePrices, leImportExtract } = await import("@/lib/crm/le-import");
  const { leRateDay, quoteForeignToEur } = await import("@/lib/crm/eur-fx");
  const { parseMoney } = await import("@/lib/crm/money");
  const net = parseMoney(booking.total_cost);
  const quote =
    net != null
      ? await quoteForeignToEur(net, (booking.currency || "EUR").toUpperCase(), leRateDay(booking.booked_at))
      : null;
  if (!target && !stamped.length && leStayOverlapCount(rows, apiStay) < 2) {
    await applyExtractToBooking({
      bookingId: crmBookingId,
      customerId: dossier.customer_id,
      extract: leImportExtract(booking, [], false, quote),
      visibleToClient: false,
      keepSellingPrice: true,
      leSelling: "fill",
    });
  }
  await applyStoredLePrices(admin, crmBookingId, booking, { quote });
}

export async function reflectLittleEmperorsCancellation(
  admin: SupabaseClient,
  crmBookingId: string,
  booking: LeBooking,
  source: string,
  mode: "sync" | "agent"
): Promise<LeCancelResult> {
  const { data: dossier } = await admin
    .from("crm_bookings")
    .select("id, customer_id, status, archived_at")
    .eq("id", crmBookingId)
    .maybeSingle();
  if (!dossier || dossier.status === "cancelled" || dossier.archived_at) return "already";
  const { data: items } = await admin.from("crm_booking_items").select("*").eq("booking_id", crmBookingId);
  const cards = (items || []) as CrmBookingItem[];
  const extract = leBookingExtract({ ...booking, state: "cancelled" });
  const plan = cancellationApplyPlan(extract, cards);
  const hasCards = cards.some((item) => countsAsCarnetCard(item.kind));
  let targets = cards.filter((item) => plan.itemIds.includes(item.id));
  if (!targets.length) {
    const matchingHotels = cards.filter(
      (item) => item.kind === "hotel" && leConfirmationOnCard(item.confirmation_ref, booking.confirmation_number)
    );
    const stillShown = matchingHotels.filter((item) => item.lifecycle === "cancelled" && item.visible_to_client);
    if (stillShown.length) targets = stillShown;
    else if (
      matchingHotels.some(
        (item) => (item.lifecycle === "cancelled" || item.lifecycle === "superseded") && !item.visible_to_client
      )
    ) {
      return "already";
    }
  }
  if (!targets.length) {
    if (hasCards) {
      await noteLeCancelNotApplied(admin, {
        bookingId: crmBookingId,
        customerId: dossier.customer_id,
        booking,
        source,
        result: "unmatched_card",
      });
      return "unmatched_card";
    }
    await applyCancellationToBooking({
      bookingId: crmBookingId,
      customerId: dossier.customer_id,
      extract,
      visibleToClient: false,
    });
    return "cancelled";
  }
  const decision = planAutomaticHotelCancel({
    items: targets.map((item) => ({
      id: item.id,
      confirmation_ref: item.confirmation_ref,
      lifecycle: item.lifecycle,
      visible_to_client: item.visible_to_client,
    })),
    matchedIds: targets.map((item) => item.id),
    known: await knownLeRefs(admin, crmBookingId, booking),
    mode,
  });
  if (!decision.updates.length) {
    if (decision.keptBookedIds.length) {
      await noteLeCancelNotApplied(admin, {
        bookingId: crmBookingId,
        customerId: dossier.customer_id,
        booking,
        source,
        result: "kept",
      });
      return "kept";
    }
    if (targets.every((item) => item.lifecycle === "cancelled" && !item.visible_to_client)) return "already";
    await noteLeCancelNotApplied(admin, {
      bookingId: crmBookingId,
      customerId: dossier.customer_id,
      booking,
      source,
      result: "unmatched_card",
    });
    return "unmatched_card";
  }
  if (decision.useLedgerCancellation) {
    await applyCancellationToBooking({
      bookingId: crmBookingId,
      customerId: dossier.customer_id,
      extract,
      visibleToClient: false,
    });
  } else {
    for (const update of decision.updates) {
      const { error } = await admin
        .from("crm_booking_items")
        .update(update.patch)
        .eq("id", update.id)
        .eq("booking_id", crmBookingId);
      if (error) throw new Error(error.message);
    }
  }
  for (const update of decision.updates) {
    const item = targets.find((row) => row.id === update.id);
    if (!item) continue;
    await recordCardChanges(admin, {
      bookingId: crmBookingId,
      customerId: dossier.customer_id,
      itemId: item.id,
      source,
      before: { lifecycle: item.lifecycle || null, visible_to_client: Boolean(item.visible_to_client) },
      patch: update.patch,
    });
  }
  const { scanHotelRefunds } = await import("./hotel-refund-run");
  await scanHotelRefunds(admin, { bookingId: crmBookingId }).catch(() => undefined);
  return "cancelled";
}

/** Gèle la carte du séjour et prévient l’agence, une seule fois. Un séjour déjà annulé et une carte déjà gelée ne sont pas rejoués. */
async function freezeCancelledLeStay(admin: SupabaseClient, booking: LeBooking, crmBookingId: string | null) {
  const { data } = await admin
    .from("crm_hotel_direct_stays")
    .select("id, state, phase, booking_id")
    .eq("le_booking_id", booking.id)
    .maybeSingle();
  const row = data as { id: string; state: unknown; phase: string | null; booking_id: string | null } | null;
  const cardId = pliantIdFromStayState(row?.state);
  const state =
    row?.state && typeof row.state === "object" ? { ...(row.state as Record<string, unknown>) } : {};
  const markedLocked = state.pliant === "locked";
  if (row?.phase === "cancelled" && (!cardId || markedLocked)) return;

  if (row && row.phase !== "cancelled") {
    state.phase = "cancelled";
    state.reason = "Annulée chez Little Emperors.";
    await admin
      .from("crm_hotel_direct_stays")
      .update({ state, phase: "cancelled", updated_at: new Date().toISOString() })
      .eq("id", row.id);
  }
  if (cardId && !markedLocked) {
    try {
      await lockPliantCard(cardId);
      state.pliant = "locked";
      if (row) {
        await admin
          .from("crm_hotel_direct_stays")
          .update({ state, updated_at: new Date().toISOString() })
          .eq("id", row.id);
      }
    } catch {
      console.error("[little-emperors] carte", "gel");
    }
    await admin.from("crm_booking_cards").update({ status: "locked" }).eq("pliant_card_id", cardId);
    await admin.from("crm_pliant_cards").update({ status: "locked", updated_at: new Date().toISOString() }).eq("pliant_card_id", cardId);
  }
  if (row?.phase === "cancelled") return;
  const dossierId = crmBookingId || row?.booking_id || null;
  if (dossierId) {
    const { data: items } = await admin.from("crm_booking_items").select("id, kind, lifecycle").eq("booking_id", dossierId);
    const active = ((items || []) as { kind: string; lifecycle: string | null }[]).filter(
      (item) => countsAsCarnetCard(item.kind) && isActiveItem(item)
    );
    if (!active.length) {
      await admin.from("crm_bookings").update({ status: "cancelled", visible_to_client: false }).eq("id", dossierId).neq("status", "cancelled");
    }
  }
  const ref = (booking.confirmation_number || String(booking.id)).slice(0, 40);
  await recordPliantAlert(
    cardId
      ? `Little Emperors a annulé le séjour ${ref}. La carte a été gelée.`
      : `Little Emperors a annulé le séjour ${ref}.`,
    dossierId,
    admin
  );
}

const LE_STORED_COLUMNS =
  "id, le_booking_id, crm_booking_id, status, state, confirmation_number, hotel_id, hotel_name, address, city, website, check_in, check_out, currency, total_cost, is_cancellable, cancellation_deadline, guest_names, cancellation_policies, room_types, country, raw, last_error, candidates";

type StoredLe = LeSnap & { id: string; le_booking_id: number; raw?: unknown };

function leSnap(row: StoredLe | undefined, booking?: LeBooking): LeSnap | null {
  if (!row) return null;
  const raw = row.raw && typeof row.raw === "object" ? (row.raw as LeBooking) : null;
  return {
    ...row,
    benefits: benefitsFromLeRaw(row.raw),
    rooms: booking?.rooms !== undefined ? raw?.rooms : undefined,
  };
}

/** Une lecture, pas une requête par séjour. L’API ne filtre pas : on s’arrête avant l’écriture. */
async function loadStoredLe(admin: SupabaseClient) {
  const map = new Map<number, StoredLe>();
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await admin.from("crm_le_bookings").select(LE_STORED_COLUMNS).range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      const id = Number((row as { le_booking_id?: unknown }).le_booking_id);
      if (Number.isFinite(id)) map.set(id, row as StoredLe);
    }
    if (!data || data.length < 1000) break;
  }
  return map;
}

function leBookingFromStored(row: StoredLe): LeBooking {
  const rawHotel = row.hotel_id;
  const hotelId =
    typeof rawHotel === "number"
      ? rawHotel
      : typeof rawHotel === "string" && /^\d+$/.test(rawHotel)
        ? Number(rawHotel)
        : null;
  return {
    id: Number(row.le_booking_id),
    hotel_id: hotelId,
    hotel_name: row.hotel_name || null,
    city: row.city || null,
    address: row.address || null,
    website: row.website || null,
    check_in: row.check_in || null,
    check_out: row.check_out || null,
    state: row.state || "cancelled",
    confirmation_number: row.confirmation_number || null,
    total_cost: row.total_cost || null,
    currency: row.currency || null,
    is_cancellable: row.is_cancellable ?? null,
    cancellation_deadline: row.cancellation_deadline || null,
    guest_names: Array.isArray(row.guest_names) ? row.guest_names : [],
    cancellation_policies: Array.isArray(row.cancellation_policies) ? row.cancellation_policies : [],
    room_types: Array.isArray(row.room_types) ? row.room_types : [],
    benefits: benefitsFromLeRaw(row.raw),
  };
}

/**
 * Cartes hôtel encore actives dont la réservation Little Emperors est déjà annulée.
 * Idempotent : une carte déjà annulée et cachée n’est pas réécrite.
 * Une carte qui porte aussi une autre référence encore réservée n’est pas touchée.
 * Aucun appel à l’API Little Emperors, aucun message au client.
 */
export async function reconcileCancelledLeHotelCards(admin: SupabaseClient, storedById?: Map<number, StoredLe>) {
  const stored = storedById || (await loadStoredLe(admin));
  const cancelled = [...stored.values()].filter(
    (row) => row.crm_booking_id && isLeCancelled(row.state) && row.confirmation_number
  );
  const byDossier = new Map<string, StoredLe[]>();
  for (const row of cancelled) {
    const id = String(row.crm_booking_id);
    const list = byDossier.get(id) || [];
    list.push(row);
    byDossier.set(id, list);
  }
  let cancelledCards = 0;
  let kept = 0;
  let unmatched = 0;
  const ids = [...byDossier.keys()];
  for (let offset = 0; offset < ids.length; offset += 80) {
    const chunk = ids.slice(offset, offset + 80);
    const { data, error } = await admin
      .from("crm_booking_items")
      .select("id, booking_id, kind, confirmation_ref, lifecycle, visible_to_client")
      .in("booking_id", chunk)
      .eq("kind", "hotel");
    if (error) throw new Error(error.message);
    const hotels = new Map<string, { confirmation_ref?: string | null; lifecycle?: string | null; visible_to_client?: boolean | null }[]>();
    for (const item of (data || []) as {
      booking_id?: string;
      confirmation_ref?: string | null;
      lifecycle?: string | null;
      visible_to_client?: boolean | null;
    }[]) {
      const bookingId = String(item.booking_id || "");
      const list = hotels.get(bookingId) || [];
      list.push(item);
      hotels.set(bookingId, list);
    }
    for (const dossierId of chunk) {
      const open = (hotels.get(dossierId) || []).filter((item) => hotelCardNeedsLeCancel(item));
      for (const row of byDossier.get(dossierId) || []) {
        if (!open.some((item) => leConfirmationOnCard(item.confirmation_ref, row.confirmation_number))) continue;
        const result = await reflectLittleEmperorsCancellation(
          admin,
          dossierId,
          leBookingFromStored(row),
          "little_emperors_sync",
          "sync"
        );
        if (result === "cancelled") {
          cancelledCards += 1;
          const written = await admin
            .from("crm_le_bookings")
            .update({ last_error: "Annulée chez Little Emperors. La carte hôtel a été annulée et cachée." })
            .eq("le_booking_id", row.le_booking_id);
          if (written.error) console.error("[little-emperors] rapprochement", "ligne non mise à jour");
        }
        if (result === "kept") kept += 1;
        if (result === "unmatched_card") unmatched += 1;
      }
    }
  }
  return { cancelled: cancelledCards, kept, unmatched };
}

export type LeWebhookTrace = {
  event: string | null;
  leBookingId: number | null;
  result: string;
  crmBookingId?: string | null;
};

/** Trace d’un webhook reçu. Pas de corps, pas de secret. Une table absente n’empêche pas le traitement. */
export async function recordLeWebhookEvent(admin: SupabaseClient, input: LeWebhookTrace) {
  const crmBookingId = input.crmBookingId || null;
  const { error } = await admin.from("crm_le_webhook_events").insert({
    event: input.event ? input.event.slice(0, 80) : null,
    le_booking_id: input.leBookingId,
    result: input.result.slice(0, 40),
    crm_booking_id: crmBookingId,
  });
  if (error) console.error("[little-emperors] webhook", "journal non écrit");
}

export async function traceLeWebhook(input: LeWebhookTrace) {
  try {
    await recordLeWebhookEvent(leAdmin(), input);
  } catch {
    console.error("[little-emperors] webhook", "journal non écrit");
  }
}

export async function syncLittleEmperorsBookings(fetchImpl?: typeof fetch): Promise<LeSyncResult> {
  const admin = leAdmin();
  let listed: LeBooking[];
  try {
    listed = await listLittleEmperorsBookings(fetchImpl);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lecture Little Emperors impossible.";
    const status = err instanceof LittleEmperorsError ? err.status : 502;
    const code = err instanceof LittleEmperorsError ? err.code : "upstream";
    await rememberProbe(admin, { last_status: status, last_error: message, last_ok_at: null });
    return { ok: false, fetched: 0, linked: 0, created: 0, cancelled: 0, reconciled: 0, message, status, code };
  }

  let storedById: Map<number, StoredLe>;
  try {
    storedById = await loadStoredLe(admin);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lecture des séjours enregistrés impossible.";
    await rememberProbe(admin, { last_status: 500, last_error: message, last_ok_at: null });
    return { ok: false, fetched: listed.length, linked: 0, created: 0, cancelled: 0, reconciled: 0, message, status: 500, code: "stored" };
  }
  const listedIds = new Set(listed.map((booking) => booking.id));
  const absent = [...storedById.values()]
    .filter((row) => row.crm_booking_id && !isLeCancelled(row.state) && !listedIds.has(Number(row.le_booking_id)))
    .slice(0, 25);
  for (const row of absent) {
    try {
      const fresh = await fetchLittleEmperorsBooking(Number(row.le_booking_id), fetchImpl);
      if (fresh && !listedIds.has(fresh.id)) {
        listed.push(fresh);
        listedIds.add(fresh.id);
      }
    } catch {
      /* Une réservation absente de la liste reste en place si la lecture unitaire échoue. */
    }
  }
  const pending = listed.filter((booking) => leBookingNeedsWork(leSnap(storedById.get(booking.id), booking), booking));
  const fetched = await enrich(pending, fetchImpl);
  const context = fetched.length ? await loadMatchContext(admin) : null;
  const rememberHotel = hotelCatalogCache(admin, fetchImpl);
  let linked = 0;
  let created = 0;
  let cancelled = 0;
  for (const booking of fetched) {
    if (!context) break;
    const existing = storedById.get(booking.id) || null;
    const suggestion = suggestLittleEmperorsBooking(
      booking,
      context.bookings,
      context.itemsByBooking,
      context.customers
    );
    const candidates = suggestion.candidates
      .filter((row) => row.customer_id)
      .map((row) => ({
        customer_id: row.customer_id as string,
        booking_id: row.booking_id,
        label: row.label,
        reason: row.reason,
        score: row.score,
      }));
    let decision = decideLittleEmperorsAuto({
      booking,
      suggestion,
      customers: context.customers,
      linkedBookingId: existing?.crm_booking_id,
      ignored: existing?.status === "ignored",
    });
    const placed = await placeSameTrip(admin, context, booking, suggestion, decision);
    decision = placed.decision;
    let crmBookingId = decision.kind === "link" ? decision.bookingId : null;
    const cancelledRemote = isLeCancelled(booking.state);
    let lastError: string | null = placed.lastError;
    if (cancelledRemote && crmBookingId) {
      const result = await reflectLittleEmperorsCancellation(admin, crmBookingId, booking, "little_emperors_sync", "sync");
      if (result === "cancelled") cancelled += 1;
      const missed = missedLeCancelError(result, booking);
      if (missed) lastError = missed;
      await freezeCancelledLeStay(admin, booking, crmBookingId);
      if (!lastError) lastError = LE_CARD_FROZEN;
    } else if (cancelledRemote) {
      await freezeCancelledLeStay(admin, booking, null);
    }
    let status: "linked" | "unmatched" | "ignored" = crmBookingId
      ? "linked"
      : existing?.status === "ignored"
        ? "ignored"
        : "unmatched";
    if (crmBookingId && !existing?.crm_booking_id) linked += 1;
    const catalog = booking.hotel_id != null ? await rememberHotel(booking.hotel_id, null) : null;
    const payload = rowFromBooking(booking, {
      crm_booking_id: crmBookingId,
      status,
      candidates,
      last_event: cancelledRemote ? "hotel_booking_cancel" : "sync",
      last_error: lastError,
      ...(catalog?.country ? { country: catalog.country } : {}),
      ...(catalog?.website && !booking.website ? { website: catalog.website } : {}),
    });
    const snap = existing ? leSnap(existing, booking) : null;
    const saved =
      existing?.id && snap && lePayloadMatches(snap, payload as LeSnap)
        ? { id: existing.id, crmBookingId: (existing.crm_booking_id as string | null) || null }
        : await saveLeRow(admin, booking.id, existing?.id, payload);
    const rowId = saved.id;
    if (saved.crmBookingId && !crmBookingId) crmBookingId = saved.crmBookingId;
    if (decision.kind === "create" && rowId && !crmBookingId) {
      const outcome = await ensureLeDossier({ admin, rowId, booking, decision });
      if (outcome.created) created += 1;
      else if (outcome.crmBookingId) linked += 1;
      crmBookingId = outcome.crmBookingId;
      if (outcome.lastError) lastError = outcome.lastError;
      if (crmBookingId) status = "linked";
      if (crmBookingId || outcome.lastError) {
        await admin
          .from("crm_le_bookings")
          .update({
            crm_booking_id: crmBookingId,
            status: crmBookingId ? "linked" : status,
            last_error: lastError,
          })
          .eq("id", rowId);
      }
    }
    if (crmBookingId && !cancelledRemote) await ensureLeHotelCard(admin, crmBookingId, booking);
    if (crmBookingId && booking.hotel_id != null) {
      await stampLeStay(admin, crmBookingId, booking);
      await rememberHotel(booking.hotel_id, crmBookingId);
    }
    if (existing && cancelledRemote) {
      existing.state = booking.state || "cancelled";
      if (crmBookingId) existing.crm_booking_id = crmBookingId;
    }
  }
  let reconciled = 0;
  try {
    const caught = await reconcileCancelledLeHotelCards(admin, storedById);
    reconciled = caught.cancelled;
    cancelled += reconciled;
  } catch (err) {
    console.error("[little-emperors] rapprochement", err instanceof Error ? err.message : "error");
  }
  await rememberProbe(admin, {
    last_status: 200,
    last_error: null,
    last_ok_at: new Date().toISOString(),
  });
  return { ok: true, fetched: listed.length, linked, created, cancelled, reconciled };
}

export async function upsertLittleEmperorsWebhook(event: string, booking: LeBooking) {
  const admin = leAdmin();
  const cancelledRemote = isLeCancelled(booking.state, event);
  const { data: existing } = await admin
    .from("crm_le_bookings")
    .select("id, crm_booking_id, status, website, hotel_name, address, city")
    .eq("le_booking_id", booking.id)
    .maybeSingle();
  let enriched = booking;
  if (booking.hotel_id != null && !booking.website) {
    try {
      enriched = applyHotelPublicFields(booking, await fetchLittleEmperorsHotel(booking.hotel_id));
    } catch {
      enriched = booking;
    }
  }
  const catalog = booking.hotel_id != null ? await persistLittleEmperorsHotelContacts({ hotelId: booking.hotel_id, admin }) : null;
  const merged: LeBooking = {
    ...enriched,
    website: enriched.website || catalog?.website || existing?.website || null,
    hotel_name: enriched.hotel_name || catalog?.hotel_name || existing?.hotel_name || null,
    address: enriched.address || existing?.address || null,
    city: enriched.city || catalog?.city || existing?.city || null,
    state: cancelledRemote ? enriched.state || "cancelled" : enriched.state,
  };
  const context = await loadMatchContext(admin);
  const suggestion = suggestLittleEmperorsBooking(
    merged,
    context.bookings,
    context.itemsByBooking,
    context.customers
  );
  const { data: directStay } = await admin
    .from("crm_hotel_direct_stays")
    .select("booking_id")
    .eq("le_booking_id", booking.id)
    .maybeSingle();
  const directBookingId =
    directStay && typeof (directStay as { booking_id?: unknown }).booking_id === "string"
      ? (directStay as { booking_id: string }).booking_id
      : null;
  let decision = decideLittleEmperorsAuto({
    booking: merged,
    suggestion,
    customers: context.customers,
    linkedBookingId: existing?.crm_booking_id || directBookingId,
    ignored: existing?.status === "ignored",
  });
  const placed = await placeSameTrip(admin, context, merged, suggestion, decision);
  decision = placed.decision;
  let crmBookingId = decision.kind === "link" ? decision.bookingId : null;
  let lastError: string | null = placed.lastError;
  let cancelled = 0;
  let outcome = "recorded";
  if (cancelledRemote && crmBookingId) {
    const result = await reflectLittleEmperorsCancellation(admin, crmBookingId, merged, "little_emperors_webhook", "sync");
    outcome = result;
    if (result === "cancelled") cancelled = 1;
    const missed = missedLeCancelError(result, merged);
    if (missed) lastError = missed;
    await freezeCancelledLeStay(admin, merged, crmBookingId);
    if (!lastError) lastError = LE_CARD_FROZEN;
  } else if (cancelledRemote && !crmBookingId) {
    outcome = "unlinked";
    await freezeCancelledLeStay(admin, merged, null);
    lastError = LE_CARD_FROZEN;
  }
  const candidates = suggestion.candidates
    .filter((row) => row.customer_id)
    .map((row) => ({
      customer_id: row.customer_id as string,
      booking_id: row.booking_id,
      label: row.label,
      reason: row.reason,
      score: row.score,
    }));
  const payload = rowFromBooking(merged, {
    crm_booking_id: crmBookingId,
    status: crmBookingId ? "linked" : existing?.status === "ignored" ? "ignored" : "unmatched",
    candidates,
    last_event: event,
    last_error: lastError,
    ...(catalog?.country ? { country: catalog.country } : {}),
  });
  const saved = await saveLeRow(admin, merged.id, existing?.id, payload);
  const rowId = saved.id;
  if (saved.crmBookingId && !crmBookingId) crmBookingId = saved.crmBookingId;
  if (decision.kind === "create" && rowId && !crmBookingId) {
    const outcome = await ensureLeDossier({ admin, rowId, booking: merged, decision });
    crmBookingId = outcome.crmBookingId;
    if (outcome.lastError) lastError = outcome.lastError;
    if (crmBookingId || outcome.lastError) {
      await admin
        .from("crm_le_bookings")
        .update({
          crm_booking_id: crmBookingId,
          status: crmBookingId ? "linked" : existing?.status === "ignored" ? "ignored" : "unmatched",
          last_error: lastError,
        })
        .eq("id", rowId);
    }
  }
  if (crmBookingId && !cancelledRemote) await ensureLeHotelCard(admin, crmBookingId, merged);
  if (crmBookingId && booking.hotel_id != null) {
    await stampLeStay(admin, crmBookingId, merged);
    await persistLittleEmperorsHotelContacts({
      hotelId: booking.hotel_id,
      catalog,
      crmBookingId,
      admin,
    });
  }
  if (!cancelledRemote) outcome = !existing && crmBookingId ? "created" : crmBookingId ? "linked" : "unmatched";
  return { cancelled, created: !existing, outcome, crm_booking_id: crmBookingId };
}

export async function attachLittleEmperorsBooking(opts: {
  id: string;
  customerId: string;
  referenceClient?: SupabaseClient;
}) {
  const admin = leAdmin();
  const { data: row } = await admin.from("crm_le_bookings").select("*").eq("id", opts.id).maybeSingle();
  if (!row) throw new LittleEmperorsError("Réservation Little Emperors introuvable.", 404, "not_found");
  if (row.crm_booking_id) {
    return { bookingId: row.crm_booking_id as string, already: true };
  }
  if (isLeCancelled(row.state)) {
    throw new LittleEmperorsError(
      "Cette réservation est annulée chez Little Emperors. Elle ne crée pas de dossier.",
      409,
      "cancelled"
    );
  }
  const booking: LeBooking = {
    id: Number(row.le_booking_id),
    hotel_id: row.hotel_id,
    hotel_name: row.hotel_name,
    city: row.city,
    address: row.address,
    website: row.website,
    check_in: row.check_in,
    check_out: row.check_out,
    state: row.state,
    confirmation_number: row.confirmation_number,
    total_cost: row.total_cost,
    currency: row.currency,
    is_cancellable: row.is_cancellable,
    cancellation_deadline: row.cancellation_deadline,
    guest_names: row.guest_names || [],
    cancellation_policies: row.cancellation_policies || [],
    room_types: row.room_types || [],
    benefits: benefitsFromLeRaw(row.raw),
  };
  if (!booking.hotel_name) {
    throw new LittleEmperorsError("Little Emperors n’a pas indiqué le nom de l’hôtel.", 422, "hotel_name");
  }
  const dossierStatus = leCreatedDossierStatus(booking.state);
  const { leImportExtract, applyStoredLePrices } = await import("@/lib/crm/le-import");
  const { leRateDay, quoteForeignToEur } = await import("@/lib/crm/eur-fx");
  const { parseMoney } = await import("@/lib/crm/money");
  const { leBookedAtFromPayload } = await import("@/lib/crm/le-made-at");
  const bookedAt = booking.booked_at || leBookedAtFromPayload(row.raw);
  const net = parseMoney(booking.total_cost);
  const quote =
    net != null
      ? await quoteForeignToEur(net, (booking.currency || "EUR").toUpperCase(), leRateDay(bookedAt))
      : null;
  const createdExtract = leImportExtract({ ...booking, booked_at: bookedAt }, [], false, quote);
  createdExtract.items = expandDistinctHotelCards(createdExtract.items);
  const created = await persistNewBookingFromExtract({
    customerId: opts.customerId,
    extract: createdExtract,
    status: dossierStatus,
    visibleToClient: false,
    referenceClient: opts.referenceClient,
  });
  await admin
    .from("crm_bookings")
    .update({
      notes_internal: "Réservation importée depuis Little Emperors.",
      status: dossierStatus,
      visible_to_client: false,
    })
    .eq("id", created.id);
  if (booking.website || booking.hotel_id != null) {
    const { data: items } = await admin
      .from("crm_booking_items")
      .select("id, details")
      .eq("booking_id", created.id)
      .eq("kind", "hotel");
    for (const item of items || []) {
      const details = { ...(item.details || {}) } as Record<string, unknown>;
      if (booking.website && !details.website) details.website = booking.website;
      if (booking.hotel_id != null && details.le_hotel_id == null) details.le_hotel_id = booking.hotel_id;
      if (!details.source_family) details.source_family = "little_emperors";
      await admin.from("crm_booking_items").update({ details }).eq("id", item.id);
    }
  }
  if (booking.hotel_id != null) {
    await persistLittleEmperorsHotelContacts({
      hotelId: booking.hotel_id,
      crmBookingId: created.id,
      admin,
    });
  }
  await applyStoredLePrices(admin, created.id, { ...booking, booked_at: bookedAt }, { quote });
  const { data: claimed } = await admin
    .from("crm_le_bookings")
    .update({ crm_booking_id: created.id, status: "linked", last_error: null })
    .eq("id", row.id)
    .is("crm_booking_id", null)
    .select("id")
    .maybeSingle();
  if (!claimed) {
    try {
      await deleteBookingById(created.id);
    } catch {
      // Le dossier gagnant reste. Celui-ci sera repris au prochain passage s’il survit.
    }
    const { data: winner } = await admin
      .from("crm_le_bookings")
      .select("crm_booking_id")
      .eq("id", row.id)
      .maybeSingle();
    return { bookingId: (winner?.crm_booking_id as string) || created.id, already: true };
  }
  return { bookingId: created.id, already: false };
}

export async function cancelLittleEmperorsFromCrm(id: string) {
  const admin = leAdmin();
  const { data: row } = await admin.from("crm_le_bookings").select("*").eq("id", id).maybeSingle();
  if (!row) throw new LittleEmperorsError("Réservation Little Emperors introuvable.", 404, "not_found");
  if (row.is_cancellable !== true) {
    throw new LittleEmperorsError(
      row.is_cancellable === false
        ? LATE_CANCEL
        : "Little Emperors n’indique pas que cette réservation peut être annulée depuis l’API.",
      409,
      "not_cancellable"
    );
  }
  await cancelLittleEmperorsBooking(Number(row.le_booking_id));
  const booking: LeBooking = {
    id: Number(row.le_booking_id),
    hotel_id: row.hotel_id,
    hotel_name: row.hotel_name,
    city: row.city,
    address: row.address,
    website: row.website,
    check_in: row.check_in,
    check_out: row.check_out,
    state: "cancelled",
    confirmation_number: row.confirmation_number,
    total_cost: row.total_cost,
    currency: row.currency,
    is_cancellable: false,
    cancellation_deadline: row.cancellation_deadline,
    guest_names: row.guest_names || [],
    cancellation_policies: row.cancellation_policies || [],
    room_types: row.room_types || [],
    benefits: benefitsFromLeRaw(row.raw),
  };
  let lastError: string | null = null;
  if (row.crm_booking_id) {
    const result = await reflectLittleEmperorsCancellation(admin, row.crm_booking_id, booking, "little_emperors_crm", "agent");
    if (result === "unmatched_card") {
      lastError = "Annulation envoyée à Little Emperors, sans carte hôtel correspondante sur le dossier.";
    } else if (result === "kept") {
      lastError = missedLeCancelError(result, booking);
    }
  }
  await admin
    .from("crm_le_bookings")
    .update({
      state: "cancelled",
      is_cancellable: false,
      last_event: "crm_cancel",
      last_error: lastError,
    })
    .eq("id", row.id);
  return { ok: true as const };
}
