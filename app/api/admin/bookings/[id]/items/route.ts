import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dbError, jsonError, requireStaff } from "@/lib/crm/auth";
import { dbErrorMessage } from "@/lib/crm/db-error";
import { missingDbColumn } from "@/lib/crm/optional-column";
import { scheduleBookingDerived } from "@/lib/crm/dossier-refresh";
import { schedulePendingFlightRematch } from "@/lib/crm/email-flight-rematch";
import { hotelSignatoryName } from "@/lib/crm/hotel-desk";
import { parseBillingCompanyId } from "@/lib/crm/billing-companies";
import {
  ledgerWarning,
  MAX_SORT_ORDER,
  parseIncludeInLedger,
  parseSortOrder,
  refreshBookingLedger,
} from "@/lib/crm/bookings";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { recordStepJournals, type StepIdentity } from "@/lib/crm/step-journal";
import { noteCarnetAdditions, type CarnetAdditionCard } from "@/lib/crm/carnet-addition";
import { verifiedJournalSummary } from "@/lib/crm/review-doubt";
import { cardVisibilityUpdate, detailsForCardVisibility, keptHiddenFromClient } from "@/lib/crm/carnet";
import { applyStayCommit, planDeletedCardDocuments } from "@/lib/crm/stay-commit";
import { stampRailPassengerSeats } from "@/lib/crm/document-passengers";
import { parseItemDetails } from "@/lib/crm/ingest-types";
import { normalizeHotelBreakfastDetails } from "@/lib/crm/hotel-breakfast";
import { readMb3mActivityOverride, withMb3mActivity } from "@/lib/crm/mb3m-activity";
import { parseMoney } from "@/lib/crm/money";
import { applyExpensePricing } from "@/lib/crm/expense-pricing";
import { expenseLooksUnconverted, EXPENSE_EUR_MANUAL_KEY, EXPENSE_EUR_SOURCE_KEY } from "@/lib/crm/expense-eur";
import { settleExpenseWrite } from "@/lib/crm/expense-eur-db";
import { awaitingExpenseDetails, validatedExpenseDetails } from "@/lib/crm/expense-validation";
import { addStaffBookingCard } from "@/lib/crm/booking-item-write";
import { guardDirectCardWrite } from "@/lib/crm/card-duplicate-guard";
import { stayCardKind } from "@/lib/crm/card-duplicate";
import { persistBookingCardOrder } from "@/lib/crm/item-order";
import { isAutoTicketingExpense, TICKETING_FEE_OFF } from "@/lib/crm/ticketing-fee";
import { composeAccueilVip, readAccueilVipFields, type AccueilVipFlight } from "@/lib/crm/accueil-vip";
import { resyncAccueilVip } from "@/lib/crm/accueil-vip-sync";
import { BOOKING_ITEM_KINDS, countsAsCarnetCard, isActiveItem, isExtraItemKind, isLedgerExpenseKind, type BookingItemKind } from "@/lib/crm/types";

function knownKind(value: unknown) {
  const kind = String(value || "");
  return (BOOKING_ITEM_KINDS as readonly string[]).includes(kind) ? (kind as BookingItemKind) : null;
}

function moneyField(value: unknown) {
  if (typeof value === "number" || typeof value === "string") return value;
  return null;
}

type Ctx = { params: Promise<{ id: string }> };

const SORT_ORDER_ERROR = `Ordre de la carte invalide (0 à ${MAX_SORT_ORDER}).`;

/** L’écriture est faite ; un grand livre refusé devient `ledger_warning` (200), pas une erreur à rejouer. */
async function ledgerAfterItemWrite(supabase: SupabaseClient, bookingId: string, saved: string) {
  const warning = await ledgerWarning(saved, () => refreshBookingLedger(supabase, bookingId));
  revalidatePath(`/admin/reservations/${bookingId}`);
  revalidatePath("/admin/argent");
  revalidatePath("/mon-compte/transactions");
  return warning ? { ledger_warning: warning } : {};
}

async function billingCompanyPatch(supabase: SupabaseClient, bookingId: string, value: unknown) {
  if (value === undefined) return {};
  const parsed = parseBillingCompanyId(value);
  if ("error" in parsed) return { error: parsed.error };
  if (!parsed.id) return { billing_company_id: null };
  const { data: booking } = await supabase
    .from("crm_bookings")
    .select("customer_id, billing_customer_id")
    .eq("id", bookingId)
    .maybeSingle();
  const payerId = booking?.billing_customer_id || booking?.customer_id;
  if (!payerId) return { error: "Séjour introuvable" };
  const { data: company } = await supabase
    .from("crm_billing_companies")
    .select("id")
    .eq("id", parsed.id)
    .eq("customer_id", payerId)
    .maybeSingle();
  if (!company) return { error: "Cette société n’est pas sur le compte facturé." };
  return { billing_company_id: parsed.id };
}

async function dossierFlights(supabase: SupabaseClient, bookingId: string) {
  const { data, error } = await supabase
    .from("crm_booking_items")
    .select("id, kind, title, start_at, end_at, lifecycle, details")
    .eq("booking_id", bookingId)
    .eq("kind", "flight");
  if (error) return { error: "Vols du dossier illisibles." };
  return { flights: (data || []) as AccueilVipFlight[] };
}

function frozenAccueilVip(
  flights: AccueilVipFlight[],
  source: {
    supplier?: unknown;
    confirmation_ref?: unknown;
    amount?: unknown;
    details?: unknown;
  }
) {
  const details =
    source.details && typeof source.details === "object" && !Array.isArray(source.details)
      ? (source.details as Record<string, unknown>)
      : {};
  const amount = parseMoney(moneyField(source.amount));
  const composed = composeAccueilVip(
    readAccueilVipFields({
      supplier: typeof source.supplier === "string" ? source.supplier : null,
      confirmation_ref: typeof source.confirmation_ref === "string" ? source.confirmation_ref : null,
      amount,
      details,
    }),
    flights
  );
  if (!composed.ok) return composed;
  return {
    ok: true as const,
    card: {
      ...composed.card,
      details: { ...details, ...composed.card.details },
      include_in_ledger: composed.card.amount == null ? false : undefined,
    },
  };
}

async function insertBookingItem(
  supabase: SupabaseClient,
  bookingId: string,
  body: Record<string, unknown>,
  sortOrder: number,
  persist = true
) {
  const title = String(body.title || "").trim();
  const kind = knownKind(body.kind || "fee");
  if (!kind) return { error: jsonError("Type de carte inconnu") };
  if (!title && kind !== "accueil_vip") return { error: jsonError("Titre requis") };
  let amount = parseMoney(moneyField(body.amount));
  const details = parseItemDetails(body.details);
  if ("error" in details) return { error: jsonError(details.error) };
  let detailsForInsert = details.details;
  if (isLedgerExpenseKind(kind)) {
    // Quantité × prix unitaire : le montant de la dépense en découle et reste cohérent avec les deux.
    const priced = applyExpensePricing(
      { quantity: body.quantity, unit_price: body.unit_price, amount: body.amount },
      { amount: null, details: details.details }
    );
    if (!priced.ok) return { error: jsonError(priced.error) };
    amount = priced.pricing.amount;
    detailsForInsert = priced.details;
    const settled = await settleExpenseWrite(supabase, bookingId, {
      kind,
      title,
      amount,
      start_at: typeof body.start_at === "string" ? body.start_at : null,
      details: detailsForInsert,
      confirmation_ref: typeof body.confirmation_ref === "string" ? body.confirmation_ref : null,
      supplier: typeof body.supplier === "string" ? body.supplier : null,
    });
    if ("error" in settled) return { error: jsonError(settled.error) };
    amount = settled.amount;
    detailsForInsert = settled.details;
  }
  let titleForInsert = title;
  let supplier = body.supplier || null;
  let confirmation = body.confirmation_ref || null;
  let startAt = body.start_at || null;
  let endAt = body.end_at || null;
  let amountForInsert = amount;
  let ledger = isLedgerExpenseKind(kind) ? true : parseIncludeInLedger(body.include_in_ledger, false);
  if (kind === "accueil_vip") {
    const loaded = await dossierFlights(supabase, bookingId);
    if ("error" in loaded) return { error: jsonError(loaded.error || "Vols du dossier illisibles.") };
    const frozen = frozenAccueilVip(loaded.flights, { ...body, amount, details: details.details });
    if (!frozen.ok) return { error: jsonError(frozen.error) };
    titleForInsert = frozen.card.title;
    supplier = frozen.card.supplier;
    confirmation = frozen.card.confirmation_ref;
    startAt = frozen.card.start_at;
    endAt = frozen.card.end_at;
    amountForInsert = frozen.card.amount;
    detailsForInsert = frozen.card.details;
    if (frozen.card.amount == null) ledger = false;
  }
  if (kind === "rail" && detailsForInsert && typeof detailsForInsert === "object") {
    detailsForInsert = stampRailPassengerSeats(detailsForInsert as Record<string, unknown>);
  }
  if (kind === "hotel" && detailsForInsert && typeof detailsForInsert === "object") {
    detailsForInsert = normalizeHotelBreakfastDetails(detailsForInsert as Record<string, unknown>);
  }
  const company = await billingCompanyPatch(supabase, bookingId, body.billing_company_id);
  if ("error" in company && company.error) return { error: jsonError(company.error) };
  const stamped =
    !isLedgerExpenseKind(kind) && !isExtraItemKind(kind) && detailsForInsert && typeof detailsForInsert === "object"
      ? (detailsForInsert as Record<string, unknown>).price_mode
      : null;
  const row = {
    kind,
    title: titleForInsert,
    supplier,
    confirmation_ref: confirmation,
    start_at: startAt,
    end_at: endAt,
    amount: amountForInsert,
    include_in_ledger: ledger,
    sort_order: sortOrder,
    details: detailsForInsert,
    visible_to_client: body.visible_to_client === true,
    ...(stamped === "avec" || stamped === "sans" ? { price_mode: stamped } : {}),
    ...("billing_company_id" in company ? { billing_company_id: company.billing_company_id } : {}),
  };
  if (!persist) return { row, kind, visible: body.visible_to_client === true };
  const inserted = { booking_id: bookingId, ...row };
  let { data, error } = await supabase.from("crm_booking_items").insert(inserted).select("id").single();
  if (error && "price_mode" in inserted && missingDbColumn(error, "price_mode")) {
    const next = { ...inserted };
    delete next.price_mode;
    ({ data, error } = await supabase.from("crm_booking_items").insert(next).select("id").single());
  }
  if (error || !data) return { error: dbError(error, 400) };
  const id = String(data.id);
  const shown = body.visible_to_client === true && countsAsCarnetCard(kind) ? { id, kind } : null;
  return { id, shown };
}

/** Les pièces rattachées à la carte suivent Cacher / Montrer. Une pièce d’une autre carte reste. Un billet reste visible. */
async function mirrorCardPieces(supabase: SupabaseClient, bookingId: string, itemId: string, visible: boolean) {
  const { data, error: readError } = await supabase
    .from("crm_booking_documents")
    .select("id, kind, file_name")
    .eq("booking_id", bookingId)
    .eq("booking_item_id", itemId);
  if (readError) return dbError(readError, 400);
  const { isTicketDocument } = await import("@/lib/crm/ticket-document-visibility");
  const ids = ((data || []) as { id: string; kind?: string | null; file_name?: string | null }[])
    .filter((doc) => visible || !isTicketDocument({ kind: doc.kind, fileName: doc.file_name }))
    .map((doc) => doc.id);
  if (!ids.length) return null;
  const { error } = await supabase.from("crm_booking_documents").update({ visible_to_client: visible }).in("id", ids);
  if (error) return dbError(error, 400);
  return null;
}

async function updateBookingItem(
  supabase: SupabaseClient,
  bookingId: string,
  body: Record<string, unknown>,
  persist = true
) {
  const itemId = String(body.id || "");
  if (!itemId) return { error: jsonError("id requis") };
  const { data: current, error: currentError } = await supabase
    .from("crm_booking_items")
    .select("id, kind, title, amount, details, lifecycle, supplier, confirmation_ref, start_at, end_at, visible_to_client, include_in_ledger")
    .eq("id", itemId)
    .eq("booking_id", bookingId)
    .maybeSingle();
  if (currentError) return { error: dbError(currentError, 400) };
  if (!current) return { error: jsonError("Carte introuvable", 404) };
  const nextKind = body.kind != null ? knownKind(body.kind) : knownKind(current.kind);
  if (!nextKind) return { error: jsonError("Type de carte inconnu") };
  const patch: Record<string, unknown> = {};
  if (body.kind != null) patch.kind = nextKind;
  if (body.title != null) patch.title = body.title;
  if ("supplier" in body) patch.supplier = body.supplier;
  if ("confirmation_ref" in body) patch.confirmation_ref = body.confirmation_ref;
  if ("start_at" in body) patch.start_at = body.start_at;
  if ("end_at" in body) patch.end_at = body.end_at;
  if ("amount" in body) patch.amount = parseMoney(moneyField(body.amount));
  if ("include_in_ledger" in body) {
    patch.include_in_ledger = parseIncludeInLedger(body.include_in_ledger, false);
  }
  if (body.sort_order != null) {
    const sortOrder = parseSortOrder(body.sort_order);
    if (sortOrder == null) return { error: jsonError(SORT_ORDER_ERROR) };
    patch.sort_order = sortOrder;
  }
  if ("details" in body) {
    const details = parseItemDetails(body.details);
    if ("error" in details) return { error: jsonError(details.error) };
    patch.details = details.details;
  }
  if ("mb3m_activity" in body) {
    const chosen = withMb3mActivity("details" in patch ? patch.details : current.details, body.mb3m_activity);
    if ("error" in chosen) return { error: jsonError(chosen.error) };
    patch.details = chosen.details;
  } else if ("details" in patch) {
    const kept = readMb3mActivityOverride(current.details);
    const next = patch.details;
    if (kept && next && typeof next === "object" && !Array.isArray(next) && !("mb3m_activity" in next)) {
      patch.details = { ...(next as Record<string, unknown>), mb3m_activity: "land" };
    }
  }
  if (isLedgerExpenseKind(nextKind) && typeof body.validate === "boolean") {
    // Valider : la dépense automatique sort de « À valider » et compte côté client. false la remet à valider.
    const base = "details" in patch ? patch.details : current.details;
    if (body.validate && body.confirm_duplicate !== true) {
      const [{ data: siblings }, { data: costs }] = await Promise.all([
        supabase.from("crm_booking_items").select("id, kind, title, supplier, amount, lifecycle, include_in_ledger, details").eq("booking_id", bookingId),
        supabase.from("crm_trip_costs").select("source, source_id, booking_item_id").eq("booking_id", bookingId),
      ]);
      const { matchingTripCardsForPliantSpend, pliantExpenseDuplicatesSale } = await import("@/lib/crm/pliant-expense");
      const cards = (siblings || []) as { id: string; kind: string | null; title: string | null; supplier: string | null; amount: number | null; lifecycle: string | null; include_in_ledger: boolean | null; details: unknown }[];
      const links = ((costs || []) as { source?: string | null; source_id?: string | null; booking_item_id?: string | null }[]).map((cost) => ({
        source: cost.source || "",
        sourceId: cost.source_id || "",
        bookingItemId: cost.booking_item_id || null,
      }));
      const currentExpense = {
        id: itemId,
        kind: nextKind,
        title: typeof patch.title === "string" ? patch.title : current.title,
        amount: "amount" in patch ? patch.amount : current.amount,
        details: base,
        lifecycle: current.lifecycle,
      };
      if (
        pliantExpenseDuplicatesSale(currentExpense, cards, links) ||
        matchingTripCardsForPliantSpend({ amount: Number(currentExpense.amount), supplier: currentExpense.title }, cards).length
      ) {
        return { error: jsonError("Doublon possible avec une carte déjà vendue. Confirmez s’il s’agit d’un extra distinct.", 409) };
      }
    }
    patch.details = body.validate ? validatedExpenseDetails(base) : awaitingExpenseDetails(base);
  }
  if (isLedgerExpenseKind(nextKind)) {
    // Dépense : quantité × prix unitaire. Le montant seul garde la quantité et recalcule le prix unitaire.
    const priced = applyExpensePricing(
      { quantity: body.quantity, unit_price: body.unit_price, amount: "amount" in body ? body.amount : undefined },
      { amount: parseMoney(current.amount), details: "details" in patch ? patch.details : current.details }
    );
    if (!priced.ok) return { error: jsonError(priced.error === "Montant requis." ? "Montant requis" : priced.error) };
    patch.include_in_ledger = true;
    patch.amount = priced.pricing.amount;
    patch.details = priced.details;
    const previousAmount = parseMoney(current.amount);
    const incoming = {
      kind: nextKind,
      title: typeof patch.title === "string" ? patch.title : current.title,
      amount: priced.pricing.amount,
      start_at: typeof patch.start_at === "string" ? patch.start_at : current.start_at,
      details: priced.details,
      confirmation_ref: current.confirmation_ref,
      supplier: current.supplier,
    };
    if (expenseLooksUnconverted(incoming) || expenseLooksUnconverted({ amount: previousAmount, details: current.details })) {
      const settled = await settleExpenseWrite(supabase, bookingId, incoming);
      if ("error" in settled) return { error: jsonError(settled.error) };
      patch.amount = settled.amount;
      patch.details = settled.details;
    } else if (
      previousAmount != null &&
      Math.round(previousAmount * 100) !== Math.round(priced.pricing.amount * 100) &&
      ("amount" in body || body.quantity != null || body.unit_price != null)
    ) {
      patch.details = {
        ...priced.details,
        [EXPENSE_EUR_MANUAL_KEY]: true,
        [EXPENSE_EUR_SOURCE_KEY]: "manual",
        montant_eur: priced.pricing.amount,
      };
    }
  }
  const visibilityGesture = typeof body.client_hidden === "boolean";
  let piecesFollow: boolean | null = null;
  if ("visible_to_client" in body) {
    const visible = Boolean(body.visible_to_client);
    if (visible && !isActiveItem(current)) {
      return { error: jsonError("Cette carte est archivée. Elle ne revient pas dans le carnet.") };
    }
    patch.visible_to_client = visible;
    const base =
      patch.details && typeof patch.details === "object" && !Array.isArray(patch.details)
        ? (patch.details as Record<string, unknown>)
        : ((current.details as Record<string, unknown> | null) || {});
    if (visibilityGesture) {
      const decided = cardVisibilityUpdate({ lifecycle: current.lifecycle, details: base }, visible);
      if ("error" in decided) return { error: jsonError(decided.error) };
      patch.visible_to_client = decided.visible_to_client;
      patch.details = decided.details;
    } else if (visible) {
      patch.details = detailsForCardVisibility(base, true);
    }
    const nextDetails =
      patch.details && typeof patch.details === "object" && !Array.isArray(patch.details)
        ? (patch.details as Record<string, unknown>)
        : base;
    const prevDetails =
      current.details && typeof current.details === "object" && !Array.isArray(current.details)
        ? (current.details as Record<string, unknown>)
        : null;
    const nextSeen = Boolean(patch.visible_to_client) && !keptHiddenFromClient(nextDetails);
    const prevSeen = current.visible_to_client === true && !keptHiddenFromClient(prevDetails);
    if (nextSeen !== prevSeen) piecesFollow = nextSeen;
  }
  if ("billing_company_id" in body) {
    const company = await billingCompanyPatch(supabase, bookingId, body.billing_company_id);
    if ("error" in company && company.error) return { error: jsonError(company.error) };
    if ("billing_company_id" in company) patch.billing_company_id = company.billing_company_id;
  }
  if (nextKind === "accueil_vip") {
    const loaded = await dossierFlights(supabase, bookingId);
    if ("error" in loaded) return { error: jsonError(loaded.error || "Vols du dossier illisibles.") };
    const frozen = frozenAccueilVip(loaded.flights, {
      supplier: "supplier" in patch ? patch.supplier : current.supplier,
      confirmation_ref: "confirmation_ref" in patch ? patch.confirmation_ref : current.confirmation_ref,
      amount: "amount" in patch ? patch.amount : current.amount,
      details: "details" in patch ? patch.details : current.details,
    });
    if (!frozen.ok) return { error: jsonError(frozen.error) };
    patch.title = frozen.card.title;
    patch.supplier = frozen.card.supplier;
    patch.confirmation_ref = frozen.card.confirmation_ref;
    patch.start_at = frozen.card.start_at;
    patch.end_at = frozen.card.end_at;
    patch.amount = frozen.card.amount;
    patch.details = frozen.card.details;
    if (frozen.card.amount == null) patch.include_in_ledger = false;
  }
  if (
    !isLedgerExpenseKind(nextKind) &&
    !isExtraItemKind(nextKind) &&
    patch.details &&
    typeof patch.details === "object" &&
    !Array.isArray(patch.details)
  ) {
    const stamped = (patch.details as Record<string, unknown>).price_mode;
    if (stamped === "avec" || stamped === "sans") patch.price_mode = stamped;
  }
  if (nextKind === "rail" && patch.details && typeof patch.details === "object" && !Array.isArray(patch.details)) {
    patch.details = stampRailPassengerSeats(patch.details as Record<string, unknown>);
  }
  if (nextKind === "hotel" && patch.details && typeof patch.details === "object" && !Array.isArray(patch.details)) {
    patch.details = normalizeHotelBreakfastDetails(patch.details as Record<string, unknown>);
  }
  if (!Object.keys(patch).length) return { error: jsonError("Rien à mettre à jour") };
  if (stayCardKind(nextKind)) {
    const nextDetails = (
      patch.details && typeof patch.details === "object" ? patch.details : current.details
    ) as Record<string, unknown> | null;
    const guarded = await guardDirectCardWrite(
      supabase,
      bookingId,
      {
        id: itemId,
        kind: nextKind,
        title: typeof patch.title === "string" ? patch.title : current.title,
        supplier: "supplier" in patch ? (patch.supplier as string | null) : current.supplier,
        confirmation_ref: "confirmation_ref" in patch ? (patch.confirmation_ref as string | null) : current.confirmation_ref,
        start_at: "start_at" in patch ? (patch.start_at as string | null) : current.start_at,
        end_at: "end_at" in patch ? (patch.end_at as string | null) : current.end_at,
        amount: "amount" in patch ? (patch.amount as number | null) : current.amount,
        details: nextDetails,
      },
      body,
      { source: "admin" },
      itemId
    );
    if (guarded.action === "refuse") {
      return {
        error: jsonError(guarded.error, 409, {
          carte_id: guarded.carte_id,
          carte_force: itemId,
          confirmation_requise: guarded.confirmation_requise,
        }),
      };
    }
    if (guarded.action === "create" && guarded.force) patch.details = guarded.details;
  }
  const wasHidden =
    current.visible_to_client !== true ||
    keptHiddenFromClient(
      current.details && typeof current.details === "object" ? (current.details as Record<string, unknown>) : null
    );
  const shown =
    "visible_to_client" in body && Boolean(body.visible_to_client) && wasHidden && countsAsCarnetCard(nextKind)
      ? { id: itemId, kind: nextKind }
      : null;
  const before =
    current.details && typeof current.details === "object" ? (current.details as Record<string, unknown>) : {};
  const after =
    patch.details && typeof patch.details === "object" ? (patch.details as Record<string, unknown>) : null;
  const verified =
    before.needs_review === true && after && after.needs_review !== true
      ? String(("title" in patch ? patch.title : current.title) || "Étape")
      : null;
  if (!persist) {
    return {
      patch,
      shown,
      verified,
      id: itemId,
      piecesFollow,
      prevVisible: current.visible_to_client,
      prevDetails: current.details,
    };
  }
  let { data, error } = await supabase
    .from("crm_booking_items")
    .update(patch)
    .eq("id", itemId)
    .eq("booking_id", bookingId)
    .select("*")
    .single();
  if (error && "price_mode" in patch && missingDbColumn(error, "price_mode")) {
    const nextPatch = { ...patch };
    delete nextPatch.price_mode;
    ({ data, error } = await supabase
      .from("crm_booking_items")
      .update(nextPatch)
      .eq("id", itemId)
      .eq("booking_id", bookingId)
      .select("*")
      .single());
  }
  if (error) return { error: dbError(error, 400) };
  if (visibilityGesture) {
    const mirrored = await mirrorCardPieces(supabase, bookingId, itemId, Boolean(patch.visible_to_client));
    if (mirrored) {
      await supabase
        .from("crm_booking_items")
        .update({
          visible_to_client: current.visible_to_client,
          details: current.details,
        })
        .eq("id", itemId)
        .eq("booking_id", bookingId);
      return { error: mirrored };
    }
  }
  return { item: data, shown, verified };
}

type JournalStepRow = {
  id?: string;
  kind?: string | null;
  title?: string | null;
  supplier?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  details?: unknown;
};

function stepIdentity(row: JournalStepRow | undefined, patch?: Record<string, unknown>): StepIdentity {
  const currentDetails =
    row?.details && typeof row.details === "object" && !Array.isArray(row.details)
      ? (row.details as Record<string, unknown>)
      : null;
  const patchDetails =
    patch?.details && typeof patch.details === "object" && !Array.isArray(patch.details)
      ? (patch.details as Record<string, unknown>)
      : null;
  const text = (value: unknown, fallback: string | null | undefined) =>
    typeof value === "string" ? value : fallback || null;
  return {
    kind: text(patch?.kind, row?.kind),
    title: text(patch?.title, row?.title) || "Étape",
    supplier: patch && "supplier" in patch ? text(patch.supplier, null) : row?.supplier || null,
    confirmation_ref: patch && "confirmation_ref" in patch ? text(patch.confirmation_ref, null) : row?.confirmation_ref || null,
    start_at: patch && "start_at" in patch ? text(patch.start_at, null) : row?.start_at || null,
    end_at: patch && "end_at" in patch ? text(patch.end_at, null) : row?.end_at || null,
    details: patchDetails || currentDetails,
  };
}

async function journalVerifiedCards(bookingId: string, staffId: string, titles: string[]) {
  const names = titles.map((title) => title.trim()).filter(Boolean);
  if (!names.length) return;
  await recordAgencyJournal({
    staffId,
    action: "update",
    entityType: "dossier",
    entityId: bookingId,
    summary: verifiedJournalSummary(names),
    path: `/api/admin/bookings/${bookingId}/items`,
  });
}

/** Modifications et suppressions d’étapes : une seule transaction, au moment d’enregistrer le séjour. */
async function commitStaySteps(
  supabase: SupabaseClient,
  bookingId: string,
  body: Record<string, unknown>,
  signatory?: string,
  staffId?: string | null
) {
  const shown: CarnetAdditionCard[] = [];
  const verified: string[] = [];
  const deleted = Array.isArray(body.deleted)
    ? body.deleted.map((value) => String(value || "")).filter(Boolean)
    : [];
  const updated = Array.isArray(body.updated) ? body.updated : [];
  const created = Array.isArray(body.created) ? body.created : [];
  const order = Array.isArray(body.order)
    ? body.order.map((value) => String(value || "")).filter(Boolean)
    : [];
  if (order.length > MAX_SORT_ORDER + 1) return jsonError(SORT_ORDER_ERROR);

  const preparedUpdates: { id: string; patch: Record<string, unknown> }[] = [];
  const pieceMirrors: {
    id: string;
    visible: boolean;
    prevVisible: boolean | null;
    prevDetails: unknown;
  }[] = [];
  for (const item of updated) {
    if (!item || typeof item !== "object") return jsonError("Étape invalide");
    const prepared = await updateBookingItem(supabase, bookingId, item as Record<string, unknown>, false);
    if ("error" in prepared) return prepared.error;
    if (!("patch" in prepared) || !prepared.patch || !prepared.id) return jsonError("Étape invalide");
    preparedUpdates.push({ id: prepared.id, patch: prepared.patch });
    if (prepared.shown) shown.push(prepared.shown);
    if (prepared.verified) verified.push(prepared.verified);
    if (typeof prepared.piecesFollow === "boolean") {
      pieceMirrors.push({
        id: prepared.id,
        visible: prepared.piecesFollow,
        prevVisible: typeof prepared.prevVisible === "boolean" ? prepared.prevVisible : null,
        prevDetails: prepared.prevDetails,
      });
    }
  }
  const preparedCreates: { clientId: string; row: Record<string, unknown>; visible: boolean; kind: string }[] = [];
  for (const [index, item] of created.entries()) {
    if (!item || typeof item !== "object") return jsonError("Étape invalide");
    const row = item as Record<string, unknown>;
    const prepared = await insertBookingItem(supabase, bookingId, row, order.length + index, false);
    if ("error" in prepared) return prepared.error;
    if (!prepared.row || !prepared.kind || typeof prepared.visible !== "boolean") {
      return jsonError("Étape invalide");
    }
    if (stayCardKind(prepared.kind)) {
      const guarded = await guardDirectCardWrite(
        supabase,
        bookingId,
        {
          id: "",
          kind: prepared.kind,
          title: typeof prepared.row.title === "string" ? prepared.row.title : null,
          supplier: typeof prepared.row.supplier === "string" ? prepared.row.supplier : null,
          confirmation_ref: typeof prepared.row.confirmation_ref === "string" ? prepared.row.confirmation_ref : null,
          start_at: typeof prepared.row.start_at === "string" ? prepared.row.start_at : null,
          end_at: typeof prepared.row.end_at === "string" ? prepared.row.end_at : null,
          amount: typeof prepared.row.amount === "number" ? prepared.row.amount : null,
          details:
            prepared.row.details && typeof prepared.row.details === "object"
              ? (prepared.row.details as Record<string, unknown>)
              : {},
        },
        row,
        { staffId: staffId || null, source: "commit", path: `/api/admin/bookings/${bookingId}/items` }
      );
      if (guarded.action === "refuse") {
        return jsonError(guarded.error, 409, {
          carte_id: guarded.carte_id,
          carte_force: String(row.client_id || ""),
          confirmation_requise: guarded.confirmation_requise,
        });
      }
      if (guarded.action === "complete") {
        preparedUpdates.push({
          id: guarded.carte_id,
          patch: {
            title: guarded.item.title,
            supplier: guarded.item.supplier,
            confirmation_ref: guarded.item.confirmation_ref,
            start_at: guarded.item.start_at,
            end_at: guarded.item.end_at,
            amount: guarded.item.amount,
            details: guarded.item.details,
          },
        });
        continue;
      }
      if (guarded.details) prepared.row.details = guarded.details;
    }
    preparedCreates.push({
      clientId: String(row.client_id || ""),
      row: prepared.row,
      visible: prepared.visible,
      kind: prepared.kind,
    });
  }
  const watched = [...new Set([...deleted, ...preparedUpdates.map((item) => item.id)])];
  const known = new Map<string, JournalStepRow>();
  if (watched.length) {
    const { data: existing, error: existingError } = await supabase
      .from("crm_booking_items")
      .select("id, kind, title, supplier, confirmation_ref, start_at, end_at, details")
      .eq("booking_id", bookingId)
      .in("id", watched);
    if (existingError) return dbError(existingError, 400);
    for (const row of (existing || []) as JournalStepRow[]) {
      if (row.id) known.set(row.id, row);
    }
  }
  const documents = await planDeletedCardDocuments(supabase, bookingId, deleted);
  if (!documents.ok) return dbError(documents.error, 400);
  const written = await applyStayCommit(supabase, {
    bookingId,
    updates: preparedUpdates,
    deleted,
    created: preparedCreates.map((item) => ({ clientId: item.clientId, row: item.row })),
    release: documents.release,
    relink: documents.relink,
  });
  if (!written.ok) return dbError(written.error, 400);
  for (const mirror of pieceMirrors) {
    const mirrored = await mirrorCardPieces(supabase, bookingId, mirror.id, mirror.visible);
    if (mirrored) {
      await supabase
        .from("crm_booking_items")
        .update({ visible_to_client: mirror.prevVisible, details: mirror.prevDetails })
        .eq("id", mirror.id)
        .eq("booking_id", bookingId);
      return mirrored;
    }
  }
  const idMap = new Map(Object.entries(written.ids));
  for (const item of preparedCreates) {
    const id = idMap.get(item.clientId);
    if (id && item.visible && countsAsCarnetCard(item.kind)) shown.push({ id, kind: item.kind });
    if (id && item.kind === "hotel") {
      try {
        const { scheduleHotelWebEnrichment } = await import("@/lib/crm/hotel-web-schedule");
        scheduleHotelWebEnrichment(id);
      } catch (scheduleError) {
        console.warn("[hotel-web]", scheduleError instanceof Error ? scheduleError.message : "planification");
      }
    }
  }
  let warning: string | null = null;
  try {
    await persistBookingCardOrder(supabase, bookingId, {
      createdIds: [...idMap.values()],
      submittedIds: order.length ? order.map((id) => idMap.get(id) || id) : null,
    });
  } catch (error) {
    warning = dbErrorMessage(error as { message?: string; code?: string }, "L’ordre des étapes n’a pas été repris.");
  }
  try {
    await resyncAccueilVip(supabase, bookingId);
  } catch (error) {
    warning =
      warning || dbErrorMessage(error as { message?: string; code?: string }, "L’accueil VIP n’a pas été recalculé.");
  }
  scheduleBookingDerived(bookingId, { signatory });
  await noteCarnetAdditions(supabase, bookingId, shown);
  if (staffId) await journalVerifiedCards(bookingId, staffId, verified);
  const deletedRows = deleted.map((id) => stepIdentity(known.get(id)));
  const updatedRows = preparedUpdates.map((item) => stepIdentity(known.get(item.id), item.patch));
  await recordStepJournals({
    bookingId,
    staffId: staffId || null,
    deleted: deletedRows,
    updated: updatedRows,
  });
  return NextResponse.json({
    ok: true,
    ids: Object.fromEntries(idMap),
    ...(warning ? { warning } : {}),
    ...(await ledgerAfterItemWrite(supabase, bookingId, "Séjour enregistré")),
  });
}

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = await request.json().catch(() => null);
  if (body?.commit === true) {
    const saved = await commitStaySteps(auth.supabase, id, body, hotelSignatoryName(auth.staff.full_name), auth.staff.id);
    schedulePendingFlightRematch();
    return saved;
  }
  const saved = await addStaffBookingCard(auth.supabase, id, (body || {}) as Record<string, unknown>, {
    staffId: auth.staff.id,
    source: "admin",
    path: `/api/admin/bookings/${id}/items`,
  });
  if ("error" in saved) {
    return NextResponse.json(
      {
        error: saved.error,
        ...(saved.carte_id ? { carte_id: saved.carte_id } : {}),
        ...(saved.confirmation_requise ? { confirmation_requise: true } : {}),
      },
      { status: saved.status }
    );
  }
  schedulePendingFlightRematch();
  scheduleBookingDerived(id, { signatory: hotelSignatoryName(auth.staff.full_name) });
  revalidatePath(`/admin/reservations/${id}`);
  revalidatePath("/admin/argent");
  revalidatePath("/mon-compte/transactions");
  return NextResponse.json({
    item: saved.item,
    ...(saved.ledgerWarning ? { ledger_warning: saved.ledgerWarning } : {}),
    ...(saved.completed ? { carte_completee: true, message: saved.message, carte_id: saved.carte_id } : {}),
  });
}

export async function PATCH(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id: bookingId } = await ctx.params;
  const body = await request.json().catch(() => null);
  if (Array.isArray(body?.order)) {
    const order = body.order.map((value: unknown) => String(value || "")).filter(Boolean);
    if (order.length > MAX_SORT_ORDER + 1) return jsonError(SORT_ORDER_ERROR);
    try {
      await persistBookingCardOrder(auth.supabase, bookingId, { submittedIds: order });
    } catch (error) {
      return dbError(error as { message?: string; code?: string }, 400);
    }
    return NextResponse.json({ ok: true });
  }
  const updated = await updateBookingItem(auth.supabase, bookingId, body || {});
  if ("error" in updated) return updated.error;
  if (!("item" in updated)) return jsonError("Carte non modifiée.");
  if (updated.shown) await noteCarnetAdditions(auth.supabase, bookingId, [updated.shown]);
  if (updated.verified) await journalVerifiedCards(bookingId, auth.staff.id, [updated.verified]);
  const moved =
    body?.start_at !== undefined || body?.kind !== undefined;
  if (moved) {
    try {
      await persistBookingCardOrder(auth.supabase, bookingId);
    } catch (error) {
      return dbError(error as { message?: string; code?: string }, 400);
    }
  }
  if (body?.kind === "flight" || body?.kind === "accueil_vip" || body?.start_at !== undefined || body?.end_at !== undefined || body?.details !== undefined) {
    try {
      await resyncAccueilVip(auth.supabase, bookingId);
    } catch (error) {
      return dbError(error as { message?: string; code?: string }, 400);
    }
  }
  scheduleBookingDerived(bookingId, { signatory: hotelSignatoryName(auth.staff.full_name) });
  return NextResponse.json({
    item: updated.item,
    ...(await ledgerAfterItemWrite(auth.supabase, bookingId, "Modification enregistrée")),
  });
}

export async function DELETE(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id: bookingId } = await ctx.params;
  const itemId = new URL(request.url).searchParams.get("itemId");
  if (!itemId) return jsonError("itemId requis");
  const { data: current, error: lookupError } = await auth.supabase
    .from("crm_booking_items")
    .select("id, kind, title, supplier, confirmation_ref, start_at, end_at, details")
    .eq("id", itemId)
    .eq("booking_id", bookingId)
    .maybeSingle();
  if (lookupError) return dbError(lookupError, 400);
  if (current && isAutoTicketingExpense(current)) {
    const { error: modeError } = await auth.supabase
      .from("crm_bookings")
      .update({ fee_mode: TICKETING_FEE_OFF })
      .eq("id", bookingId);
    if (modeError) return dbError(modeError, 400);
  }
  const documents = await planDeletedCardDocuments(auth.supabase, bookingId, [itemId]);
  if (!documents.ok) return dbError(documents.error, 400);
  const written = await applyStayCommit(auth.supabase, {
    bookingId,
    updates: [],
    deleted: [itemId],
    created: [],
    release: documents.release,
    relink: documents.relink,
  });
  if (!written.ok) return dbError(written.error, 400);
  if (current) {
    await recordStepJournals({
      bookingId,
      staffId: auth.staff.id,
      deleted: [stepIdentity(current as JournalStepRow)],
      updated: [],
    });
  }
  try {
    await resyncAccueilVip(auth.supabase, bookingId);
  } catch (syncError) {
    return dbError(syncError as { message?: string; code?: string }, 400);
  }
  scheduleBookingDerived(bookingId, { signatory: hotelSignatoryName(auth.staff.full_name) });
  return NextResponse.json({
    ok: true,
    ...(await ledgerAfterItemWrite(auth.supabase, bookingId, "Suppression enregistrée")),
  });
}
