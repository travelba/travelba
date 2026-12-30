import type { SupabaseClient } from "@supabase/supabase-js";
import { parseBillingCompanyId } from "@/lib/crm/billing-companies";
import {
  ledgerWarning,
  MAX_SORT_ORDER,
  parseIncludeInLedger,
  parseSortOrder,
  refreshBookingLedger,
} from "@/lib/crm/bookings";
import { stampRailPassengerSeats } from "@/lib/crm/document-passengers";
import { parseItemDetails } from "@/lib/crm/ingest-types";
import { normalizeHotelBreakfastDetails } from "@/lib/crm/hotel-breakfast";
import { normalizeCardForWrite } from "@/lib/crm/card-fields-write";
import { readMb3mActivityOverride, withMb3mActivity } from "@/lib/crm/mb3m-activity";
import { applyExpensePricing, hasExpensePricingInput } from "@/lib/crm/expense-pricing";
import { expenseLooksUnconverted, EXPENSE_EUR_MANUAL_KEY, EXPENSE_EUR_SOURCE_KEY } from "@/lib/crm/expense-eur";
import { settleExpenseWrite } from "@/lib/crm/expense-eur-db";
import { awaitingExpenseDetails, validatedExpenseDetails } from "@/lib/crm/expense-validation";
import { linkedPliantTransactionIds, pliantExpenseTransactionId } from "@/lib/crm/pliant-booking";
import { parseMoney } from "@/lib/crm/money";
import { persistBookingCardOrder } from "@/lib/crm/item-order";
import { composeAccueilVip, readAccueilVipFields, type AccueilVipFlight } from "@/lib/crm/accueil-vip";
import { BOOKING_ITEM_KINDS, isExtraItemKind, isLedgerExpenseKind, type BookingItemKind } from "@/lib/crm/types";
import { readCardPriceMode, withCardPriceMode, type CardPriceMode } from "@/lib/crm/card-price";
import { dbErrorMessage, type DbErrorLike } from "@/lib/crm/db-error";
import { missingDbColumn } from "@/lib/crm/optional-column";
import {
  DEFAULT_EXPENSE_PRESETS,
  TICKETING_PRESET_BLOCKED,
  ticketingPresetBlocked,
  type ExpensePreset,
} from "@/lib/crm/expense-presets";
import { loadExpensePresets } from "@/lib/crm/expense-presets-db";
import {
  completeExistingCard,
  decideCardWrite,
  guardDirectCardWrite,
  loadActiveBookingCards,
  stampForcedDuplicate,
} from "@/lib/crm/card-duplicate-guard";
import { decideCardUpdate, stayCardKind, wantsForceDuplicate } from "@/lib/crm/card-duplicate";
import { journalCardWrite, type CardWriteActor } from "@/lib/crm/card-write-log";

const SORT_ORDER_ERROR = `Ordre de la carte invalide (0 à ${MAX_SORT_ORDER}).`;

/** La colonne suit le mode écrit dans les détails. Sans la colonne, l’écriture reprend sans elle. */
async function writeBookingItem(
  supabase: SupabaseClient,
  action: "insert" | "update",
  payload: Record<string, unknown>,
  where?: { id: string; bookingId: string }
) {
  const run = (row: Record<string, unknown>) => {
    const next = { ...row };
    if (next.details && typeof next.details === "object" && !Array.isArray(next.details)) {
      next.details = normalizeCardForWrite(
        typeof next.kind === "string" ? next.kind : null,
        next.details as Record<string, unknown>,
        {
          confirmation_ref: typeof next.confirmation_ref === "string" ? next.confirmation_ref : null,
          supplier: typeof next.supplier === "string" ? next.supplier : null,
        }
      );
    }
    if (action === "insert") return supabase.from("crm_booking_items").insert(next).select("*").single();
    return supabase
      .from("crm_booking_items")
      .update(next)
      .eq("id", where?.id || "")
      .eq("booking_id", where?.bookingId || "")
      .select("*")
      .single();
  };
  const first = await run(payload);
  if (first.error && "price_mode" in payload && missingDbColumn(first.error, "price_mode")) {
    const next = { ...payload };
    delete next.price_mode;
    return run(next);
  }
  return first;
}

/** Insert d’une carte. Sans la colonne `price_mode`, l’écriture reprend sans elle. */
export async function insertItemRow(supabase: SupabaseClient, payload: Record<string, unknown>) {
  const bookingId = typeof payload.booking_id === "string" ? payload.booking_id : "";
  const kind = typeof payload.kind === "string" ? payload.kind : "";
  if (bookingId && stayCardKind(kind)) {
    const details =
      payload.details && typeof payload.details === "object" && !Array.isArray(payload.details)
        ? (payload.details as Record<string, unknown>)
        : {};
    const guarded = await guardDirectCardWrite(
      supabase,
      bookingId,
      {
        id: "",
        kind,
        title: typeof payload.title === "string" ? payload.title : null,
        supplier: typeof payload.supplier === "string" ? payload.supplier : null,
        confirmation_ref: typeof payload.confirmation_ref === "string" ? payload.confirmation_ref : null,
        start_at: typeof payload.start_at === "string" ? payload.start_at : null,
        end_at: typeof payload.end_at === "string" ? payload.end_at : null,
        amount: typeof payload.amount === "number" || typeof payload.amount === "string" ? payload.amount : null,
        details,
        price_mode: typeof payload.price_mode === "string" ? payload.price_mode : null,
      },
      payload,
      { source: "ingest" }
    );
    const paid = payload.supplier_paid === true || payload.remplacement === true;
    if (guarded.action === "refuse" && !paid) return { data: null, error: { message: guarded.error } };
    if (guarded.action === "complete" && !paid) return { data: guarded.item, error: null };
    if (guarded.action === "create") payload = { ...payload, details: guarded.details };
  }
  if (payload.supplier_paid === true || payload.remplacement === true) {
    const details =
      payload.details && typeof payload.details === "object" && !Array.isArray(payload.details)
        ? (payload.details as Record<string, unknown>)
        : {};
    payload = { ...payload, details: { ...details, force_billed_duplicate: true } };
  }
  delete payload.supplier_paid;
  delete payload.remplacement;
  const written = await writeBookingItem(supabase, "insert", payload);
  if (!written.error && written.data && bookingId) {
    await journalCardWrite({
      bookingId,
      cardId: String((written.data as { id?: string }).id || ""),
      title: String(payload.title || ""),
      actor: { source: typeof payload.details === "object" && payload.details && (payload.details as Record<string, unknown>).source === "ratehawk" ? "ratehawk" : typeof payload.details === "object" && payload.details && (payload.details as Record<string, unknown>).source === "little_emperors" ? "little_emperors" : "ingest" },
      gesture: payload.details && typeof payload.details === "object" && (payload.details as Record<string, unknown>).force_billed_duplicate === true
        ? "force"
        : "create",
    });
  }
  return written;
}

function knownKind(value: unknown) {
  const kind = String(value || "");
  return (BOOKING_ITEM_KINDS as readonly string[]).includes(kind) ? (kind as BookingItemKind) : null;
}

function moneyField(value: unknown) {
  if (typeof value === "number" || typeof value === "string") return value;
  return null;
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

/**
 * POST carte de l’agence : une carte cachée, ordre chrono, grand livre.
 * Le débit ne part pas tant que le séjour n’est pas montré.
 */
export async function addStaffBookingCard(
  supabase: SupabaseClient,
  bookingId: string,
  body: Record<string, unknown>,
  actor: CardWriteActor = { source: "admin" }
): Promise<
  | {
      item: Record<string, unknown>;
      ledgerWarning: string | null;
      completed?: boolean;
      message?: string;
      carte_id?: string;
    }
  | { error: string; status: number; carte_id?: string; confirmation_requise?: boolean }
> {
  const title = String(body.title || "").trim();
  const kind = knownKind(body.kind || "fee");
  if (!kind) return { error: "Type de carte inconnu", status: 400 };
  if (!title && kind !== "accueil_vip") return { error: "Titre requis", status: 400 };
  let amount = parseMoney(moneyField(body.amount));
  let expenseDetails: Record<string, unknown> | null = null;
  if (isLedgerExpenseKind(kind)) {
    const parsedDetails = parseItemDetails(body.details);
    if ("error" in parsedDetails) return { error: parsedDetails.error, status: 400 };
    const priced = applyExpensePricing(
      { quantity: body.quantity, unit_price: body.unit_price, amount: body.amount },
      { amount: null, details: parsedDetails.details }
    );
    if (!priced.ok) return { error: priced.error === "Montant requis." ? "Montant requis" : priced.error, status: 400 };
    amount = priced.pricing.amount;
    expenseDetails = priced.details;
    const settled = await settleExpenseWrite(supabase, bookingId, {
      kind,
      title,
      amount,
      start_at: typeof body.start_at === "string" ? body.start_at : null,
      details: expenseDetails,
      confirmation_ref: typeof body.confirmation_ref === "string" ? body.confirmation_ref : null,
      supplier: typeof body.supplier === "string" ? body.supplier : null,
    });
    if ("error" in settled) return { error: settled.error, status: 400 };
    amount = settled.amount;
    expenseDetails = settled.details;
  }
  const { data: existing, error: existingError } = await supabase
    .from("crm_booking_items")
    .select("id, sort_order, kind, title, start_at, end_at, lifecycle, details, confirmation_ref, supplier, amount, visible_to_client, price_mode")
    .eq("booking_id", bookingId);
  if (existingError) return { error: dbErrorMessage(existingError as DbErrorLike, "Carte non créée."), status: 400 };
  const rows = (existing || []) as {
    id?: string;
    sort_order?: number | null;
    kind?: string | null;
    title?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    lifecycle?: string | null;
    details?: Record<string, unknown> | null;
    confirmation_ref?: string | null;
    supplier?: string | null;
    amount?: number | string | null;
    visible_to_client?: boolean | null;
    price_mode?: string | null;
  }[];
  const maxSort = rows.reduce((max, row) => Math.max(max, Number(row.sort_order || 0)), -1);
  const sortOrder = body.sort_order == null || body.sort_order === "" ? maxSort + 1 : parseSortOrder(body.sort_order);
  if (sortOrder == null) return { error: SORT_ORDER_ERROR, status: 400 };
  const details = parseItemDetails(body.details);
  if ("error" in details) return { error: details.error, status: 400 };
  let nextBody = body;
  let nextDetails = expenseDetails ?? details.details;
  if (kind === "hotel") nextDetails = normalizeHotelBreakfastDetails(nextDetails);
  let nextAmount = amount;
  if (kind === "accueil_vip") {
    const composed = composeAccueilVip(
      readAccueilVipFields({
        supplier: typeof body.supplier === "string" ? body.supplier : null,
        confirmation_ref: typeof body.confirmation_ref === "string" ? body.confirmation_ref : null,
        amount,
        details: details.details,
      }),
      rows as AccueilVipFlight[]
    );
    if (!composed.ok) return { error: composed.error, status: 400 };
    nextBody = {
      ...body,
      title: composed.card.title,
      supplier: composed.card.supplier,
      confirmation_ref: composed.card.confirmation_ref,
      start_at: composed.card.start_at,
      end_at: composed.card.end_at,
    };
    nextAmount = composed.card.amount;
    nextDetails = { ...details.details, ...composed.card.details };
  }
  const txId = isLedgerExpenseKind(kind) ? pliantExpenseTransactionId(details.details) : null;
  if (
    txId &&
    linkedPliantTransactionIds(
      rows.map((row) => ({ kind: row.kind ?? null, lifecycle: row.lifecycle, details: row.details }))
    ).has(txId)
  ) {
    return { error: "Cette dépense est déjà au dossier.", status: 409 };
  }
  if (isLedgerExpenseKind(kind)) {
    const expenseTitle = String(nextBody.title || title).trim();
    let catalog: readonly ExpensePreset[] = DEFAULT_EXPENSE_PRESETS;
    try {
      const loaded = await loadExpensePresets(supabase);
      if (loaded.source === "table") catalog = loaded.presets;
    } catch {
      catalog = DEFAULT_EXPENSE_PRESETS;
    }
    if (ticketingPresetBlocked(catalog, expenseTitle, rows)) {
      return { error: TICKETING_PRESET_BLOCKED, status: 409 };
    }
  }
  const stayCard = !isLedgerExpenseKind(kind) && !isExtraItemKind(kind);
  let columnMode: CardPriceMode | null = null;
  if (stayCard) {
    const mode = readCardPriceMode({ amount: nextAmount, details: nextDetails });
    const priced = mode === "avec" && Number(nextAmount) > 0;
    if (mode === "avec" && !priced) return { error: "Indiquez le prix de vente.", status: 400 };
    columnMode = priced ? "avec" : "sans";
    nextDetails = withCardPriceMode(nextDetails, columnMode);
  }
  if (kind === "rail") nextDetails = stampRailPassengerSeats(nextDetails);
  const incoming = {
    id: "",
    kind,
    title: String(nextBody.title || title).trim(),
    supplier: typeof nextBody.supplier === "string" ? nextBody.supplier : null,
    confirmation_ref: typeof nextBody.confirmation_ref === "string" ? nextBody.confirmation_ref : null,
    start_at: typeof nextBody.start_at === "string" ? nextBody.start_at : null,
    end_at: typeof nextBody.end_at === "string" ? nextBody.end_at : null,
    amount: nextAmount,
    details: nextDetails,
    price_mode: columnMode,
  };
  if (stayCardKind(kind)) {
    const decision = decideCardWrite(
      rows.map((row) => ({
        id: String(row.id || ""),
        kind: row.kind,
        title: row.title,
        supplier: row.supplier,
        confirmation_ref: row.confirmation_ref,
        start_at: row.start_at,
        end_at: row.end_at,
        amount: row.amount,
        details: row.details,
        lifecycle: row.lifecycle,
        visible_to_client: row.visible_to_client,
        price_mode: row.price_mode,
      })),
      incoming,
      body
    );
    if (decision.action === "refuse") {
      return {
        error: decision.error,
        status: decision.status,
        carte_id: decision.carte_id,
        confirmation_requise: decision.confirmation_requise,
      };
    }
    if (decision.action === "complete") {
      return completeExistingCard(supabase, bookingId, decision.card, incoming, actor);
    }
    if (decision.force) nextDetails = stampForcedDuplicate(nextDetails);
  }
  const company = await billingCompanyPatch(supabase, bookingId, body.billing_company_id);
  if ("error" in company && company.error) return { error: company.error, status: 400 };
  const { data, error } = await writeBookingItem(supabase, "insert", {
    booking_id: bookingId,
    kind,
    title: String(nextBody.title || title).trim(),
    supplier: nextBody.supplier || null,
    confirmation_ref: nextBody.confirmation_ref || null,
    start_at: nextBody.start_at || null,
    end_at: nextBody.end_at || null,
    amount: nextAmount,
    include_in_ledger: stayCard
      ? columnMode === "avec"
      : isLedgerExpenseKind(kind)
        ? true
        : parseIncludeInLedger(body.include_in_ledger, false),
    sort_order: sortOrder,
    details: nextDetails,
    visible_to_client: false,
    ...(columnMode ? { price_mode: columnMode } : {}),
    ...("billing_company_id" in company ? { billing_company_id: company.billing_company_id } : {}),
  });
  if (error || !data) return { error: dbErrorMessage(error as DbErrorLike, "Carte non créée."), status: 400 };
  if (kind === "hotel") {
    try {
      const { scheduleHotelWebEnrichment } = await import("@/lib/crm/hotel-web-schedule");
      scheduleHotelWebEnrichment(String(data.id));
    } catch (scheduleError) {
      console.warn("[hotel-web]", scheduleError instanceof Error ? scheduleError.message : "planification");
    }
  }
  if (!isLedgerExpenseKind(kind)) {
    try {
      await persistBookingCardOrder(supabase, bookingId, { createdIds: [String(data.id)] });
    } catch (orderError) {
      return { error: dbErrorMessage(orderError as DbErrorLike, "Ordre de la carte non enregistré."), status: 400 };
    }
  }
  const warning = await ledgerWarning("Ajout enregistré", () => refreshBookingLedger(supabase, bookingId));
  await journalCardWrite({
    bookingId,
    cardId: String(data.id),
    title: String(data.title || nextBody.title || title),
    actor,
    gesture: stayCardKind(kind) && wantsForceDuplicate(body) ? "force" : "create",
  });
  return { item: data as Record<string, unknown>, ledgerWarning: warning };
}

/**
 * Corrige une carte déjà au dossier. Ne change pas la visibilité et n’envoie rien.
 * Le grand livre est recalculé ; un séjour caché ne débite pas.
 */
export async function patchStaffBookingCard(
  supabase: SupabaseClient,
  bookingId: string,
  itemId: string,
  body: Record<string, unknown>
): Promise<
  | { item: Record<string, unknown>; ledgerWarning: string | null }
  | { error: string; status: number; carte_id?: string; confirmation_requise?: boolean }
> {
  const { data: current, error: currentError } = await supabase
    .from("crm_booking_items")
    .select("id, kind, title, amount, start_at, end_at, details, confirmation_ref, supplier, lifecycle, include_in_ledger")
    .eq("id", itemId)
    .eq("booking_id", bookingId)
    .maybeSingle();
  if (currentError) return { error: dbErrorMessage(currentError as DbErrorLike, "Carte introuvable."), status: 400 };
  if (!current) return { error: "Carte introuvable", status: 404 };
  const patch: Record<string, unknown> = {};
  if ("title" in body) patch.title = body.title;
  if ("supplier" in body) patch.supplier = body.supplier;
  if ("confirmation_ref" in body) patch.confirmation_ref = body.confirmation_ref;
  if ("start_at" in body) patch.start_at = body.start_at;
  if ("end_at" in body) patch.end_at = body.end_at;
  if ("amount" in body) patch.amount = parseMoney(moneyField(body.amount));
  if ("details" in body) {
    const details = parseItemDetails(body.details);
    if ("error" in details) return { error: details.error, status: 400 };
    patch.details = details.details;
  }
  const row = current as {
    kind?: string | null;
    title?: string | null;
    amount?: number | string | null;
    start_at?: string | null;
    details?: unknown;
    confirmation_ref?: string | null;
    supplier?: string | null;
  };
  if ("mb3m_activity" in body || "categorie_mb3m" in body) {
    const chosen = withMb3mActivity("details" in patch ? patch.details : row.details, body.mb3m_activity ?? body.categorie_mb3m);
    if ("error" in chosen) return { error: chosen.error, status: 400 };
    patch.details = chosen.details;
  } else if ("details" in patch) {
    const kept = readMb3mActivityOverride(row.details);
    const next = patch.details;
    if (kept && next && typeof next === "object" && !Array.isArray(next) && !("mb3m_activity" in next)) {
      patch.details = { ...(next as Record<string, unknown>), mb3m_activity: "land" };
    }
  }
  if (isLedgerExpenseKind(row.kind) && typeof body.validate === "boolean") {
    const base = "details" in patch ? patch.details : row.details;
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
        ...row,
        details: base,
        amount: "amount" in patch ? (patch.amount as number | string | null) : row.amount,
      };
      if (pliantExpenseDuplicatesSale(currentExpense, cards, links) || matchingTripCardsForPliantSpend({ amount: Number(currentExpense.amount), supplier: row.title }, cards).length) {
        return { error: "Doublon possible avec une carte déjà vendue. Confirmez s’il s’agit d’un extra distinct.", status: 409 };
      }
    }
    patch.details = body.validate ? validatedExpenseDetails(base) : awaitingExpenseDetails(base);
  }
  if (isLedgerExpenseKind(row.kind) && ("amount" in body || "details" in body || hasExpensePricingInput(body) || typeof body.validate === "boolean")) {
    // Dépense : quantité × prix unitaire, le montant suit. Le montant seul recalcule le prix unitaire.
    const priced = applyExpensePricing(
      { quantity: body.quantity, unit_price: body.unit_price, amount: "amount" in body ? body.amount : undefined },
      { amount: parseMoney(row.amount), details: "details" in patch ? patch.details : row.details }
    );
    if (!priced.ok) return { error: priced.error === "Montant requis." ? "Montant requis" : priced.error, status: 400 };
    patch.amount = priced.pricing.amount;
    patch.details = priced.details;
    patch.include_in_ledger = true;
    const previousAmount = parseMoney(row.amount);
    const incoming = {
      kind: row.kind,
      title: typeof patch.title === "string" ? patch.title : row.title,
      amount: priced.pricing.amount,
      start_at: typeof patch.start_at === "string" ? patch.start_at : row.start_at,
      details: priced.details,
      confirmation_ref: row.confirmation_ref,
      supplier: row.supplier,
    };
    if (expenseLooksUnconverted(incoming) || expenseLooksUnconverted({ amount: previousAmount, details: row.details })) {
      const settled = await settleExpenseWrite(supabase, bookingId, incoming);
      if ("error" in settled) return { error: settled.error, status: 400 };
      patch.amount = settled.amount;
      patch.details = settled.details;
    } else if (
      previousAmount != null &&
      Math.round(previousAmount * 100) !== Math.round(priced.pricing.amount * 100) &&
      ("amount" in body || hasExpensePricingInput(body))
    ) {
      patch.details = {
        ...priced.details,
        [EXPENSE_EUR_MANUAL_KEY]: true,
        [EXPENSE_EUR_SOURCE_KEY]: "manual",
        montant_eur: priced.pricing.amount,
      };
    }
  }
  if (!isLedgerExpenseKind(row.kind) && !isExtraItemKind(row.kind)) {
    const details = (
      patch.details && typeof patch.details === "object" ? patch.details : row.details
    ) as Record<string, unknown> | null;
    const amount = "amount" in patch ? (patch.amount as number | null) : parseMoney(row.amount);
    const mode = readCardPriceMode({ amount, details });
    if ((("amount" in patch) || (details && details.price_mode === "avec") || (details && details.price_mode === "sans")) && mode === "avec" && !(Number(amount) > 0)) {
      return { error: "Indiquez le prix de vente.", status: 400 };
    }
    if ("amount" in patch || (details && (details.price_mode === "avec" || details.price_mode === "sans"))) {
      const stamped: CardPriceMode =
        mode === "avec" && Number(amount) > 0 ? "avec" : mode === "sans" ? "sans" : readCardPriceMode({ amount, details });
      patch.details = withCardPriceMode(details, stamped);
      patch.price_mode = stamped;
      patch.include_in_ledger = stamped === "avec";
    }
  }
  if (row.kind === "rail" && patch.details && typeof patch.details === "object" && !Array.isArray(patch.details)) {
    patch.details = stampRailPassengerSeats(patch.details as Record<string, unknown>);
  }
  if (row.kind === "hotel" && patch.details && typeof patch.details === "object" && !Array.isArray(patch.details)) {
    patch.details = normalizeHotelBreakfastDetails(patch.details as Record<string, unknown>);
  }
  if (!Object.keys(patch).length) return { error: "Rien à mettre à jour", status: 400 };
  if (stayCardKind(row.kind)) {
    const loaded = await loadActiveBookingCards(supabase, bookingId);
    if ("error" in loaded) return { error: loaded.error || "Cartes du dossier illisibles.", status: 400 };
    const nextDetails = (
      patch.details && typeof patch.details === "object" ? patch.details : row.details
    ) as Record<string, unknown> | null;
    const incoming = {
      id: itemId,
      kind: row.kind,
      title: typeof patch.title === "string" ? patch.title : row.title,
      supplier: "supplier" in patch ? (patch.supplier as string | null) : row.supplier,
      confirmation_ref: "confirmation_ref" in patch ? (patch.confirmation_ref as string | null) : row.confirmation_ref,
      start_at: "start_at" in patch ? (patch.start_at as string | null) : row.start_at,
      end_at: "end_at" in patch ? (patch.end_at as string | null) : (current as { end_at?: string | null }).end_at,
      amount: "amount" in patch ? (patch.amount as number | null) : parseMoney(row.amount),
      details: nextDetails,
    };
    const currentCard = {
      id: itemId,
      kind: row.kind,
      title: row.title,
      supplier: row.supplier,
      confirmation_ref: row.confirmation_ref,
      start_at: row.start_at,
      end_at: (current as { end_at?: string | null }).end_at,
      amount: parseMoney(row.amount),
      details: (row.details || null) as Record<string, unknown> | null,
    };
    const decision = decideCardUpdate(loaded.cards, currentCard, incoming, body);
    if (decision.action === "refuse") {
      return {
        error: decision.error,
        status: decision.status,
        carte_id: decision.carte_id,
        confirmation_requise: decision.confirmation_requise,
      };
    }
    if (decision.action === "create" && decision.force) patch.details = stampForcedDuplicate(nextDetails);
  }
  if (!("kind" in patch) && row.kind) patch.kind = row.kind;
  const { data, error } = await writeBookingItem(supabase, "update", patch, { id: itemId, bookingId });
  if (error || !data) return { error: dbErrorMessage(error as DbErrorLike, "Carte non modifiée."), status: 400 };
  if ("start_at" in body || "end_at" in body) {
    try {
      await persistBookingCardOrder(supabase, bookingId);
    } catch (orderError) {
      return { error: dbErrorMessage(orderError as DbErrorLike, "Ordre de la carte non enregistré."), status: 400 };
    }
  }
  const warning = await ledgerWarning("Modification enregistrée", () => refreshBookingLedger(supabase, bookingId));
  return { item: data as Record<string, unknown>, ledgerWarning: warning };
}
