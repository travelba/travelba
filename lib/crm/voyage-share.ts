import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { agencyFeeExtraAmounts, bookingTotalFromItems } from "@/lib/crm/bookings";
import {
  clientVisibleItems,
  insuranceLineLabel,
  itemPriceLabel,
  stayHeroPlace,
} from "@/lib/crm/carnet";
import { readForfaitAmount, readStayPriceMode } from "@/lib/crm/card-price";
import { applyClientStayFace, clientStayFace } from "@/lib/crm/client-stay-face";
import { isClientInvoiceDocument, stripClientMoneyItem } from "@/lib/crm/client-price-privacy";
import { readCommercialDiscount, type DiscountLine } from "@/lib/crm/commercial-discount";
import { expenseCountsForClient } from "@/lib/crm/expense-validation";
import { withoutHotelRosterItems } from "@/lib/crm/hotel-contact";
import { clientStayExpenseLines, clientStayPriceLabel, type ClientExpenseLine } from "@/lib/crm/ledger-display";
import { toPublicBooking, type PublicBooking } from "@/lib/crm/public-booking";
import { chargeableTicketingFee, ticketingTicketCount } from "@/lib/crm/ticketing-fee";
import { tripShareAllowsPath } from "@/lib/crm/trip-share";
import {
  isActiveItem,
  type CrmBooking,
  type CrmBookingDocument,
  type CrmBookingItem,
} from "@/lib/crm/types";

/**
 * Lien public du voyage, tel que le client le voit dans son espace.
 * Le jeton clair n’existe que dans l’URL. La base garde l’empreinte.
 * Rien n’est envoyé. La visibilité, le grand livre et les transactions ne bougent pas.
 */

const TOKEN = /^[A-Za-z0-9_-]{43,128}$/;

const SECRET_KEY =
  /passport|mrz|personal_number|iban|(^|_)(pan|cvc|cvv)$|payment_url|paymentUrl|notes_internal|hotel_contacts|review_reason|review_findings|needs_review|token|secret/i;
const BANNED_WORD = /\b(?:IATA|APST)\b/gi;
const STRIPE_PAY = /(?:buy|pay|checkout|invoice)\.stripe\.com/i;

type DbError = { code?: string; message?: string } | null;

type ShareRow = {
  id: string;
  booking_id: string;
  revoked_at?: string | null;
};

export type VoyageShareState = "valid" | "revoked" | "unknown" | "unavailable";

export type VoyageItemInput = {
  id: string;
  booking_id?: string;
  kind: string;
  title?: string | null;
  supplier?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  amount?: number | string | null;
  sort_order?: number | null;
  details?: Record<string, unknown> | null;
  visible_to_client?: boolean | null;
  lifecycle?: string | null;
  price_mode?: string | null;
  source_document_id?: string | null;
  include_in_ledger?: boolean | null;
};

export type VoyageDocInput = {
  id: string;
  booking_id?: string;
  booking_item_id?: string | null;
  kind?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
  storage_path?: string | null;
  visible_to_client?: boolean | null;
};

export type VoyageBookingInput = {
  id: string;
  reference: string;
  title?: string | null;
  destination?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  currency?: string | null;
  status?: string | null;
  price_mode?: string | null;
  forfait_amount?: number | string | null;
  cover_image_path?: string | null;
  cover_credit?: string | null;
  notes_client?: string | null;
  notes_internal?: string | null;
  prices_visible?: boolean | null;
  visible_to_client?: boolean | null;
  archived_at?: string | null;
  updated_at?: string | null;
  agency_commission?: boolean | null;
  fee_mode?: string | null;
  offer_chauffeur?: boolean | null;
  offer_greeter?: boolean | null;
  offer_checkin?: boolean | null;
  offer_visa?: boolean | null;
};

export type VoyageLecture = {
  booking: PublicBooking;
  items: CrmBookingItem[];
  docs: CrmBookingDocument[];
  places: string[];
  headline: string;
  placeLine: string;
  priceLabel: string | null;
  insuranceLines: { id: string; label: string; price: string | null }[];
  expenseLines: ClientExpenseLine[];
  pricesVisible: boolean;
  cardPrices: boolean;
};

export function voyageShareToken() {
  return randomBytes(32).toString("base64url");
}

export function isVoyageShareToken(value: string | null | undefined) {
  return TOKEN.test(value || "");
}

/** Empreinte stockée. Un accès en lecture à la base ne redonne pas le lien. */
export function voyageShareHash(token: string) {
  return createHash("sha256").update(`travelba:voyage-share:v1:${token}`).digest("hex");
}

export function voyageShareUrl(origin: string, token: string) {
  return `${origin.replace(/\/$/, "")}/voyage/${token}`;
}

export function voyageShareCreatedSummary(reference: string, replaced: boolean) {
  return replaced ? `Lien du voyage régénéré · ${reference}.` : `Lien du voyage créé · ${reference}.`;
}

export function voyageShareRevokedSummary(reference: string) {
  return `Lien du voyage désactivé · ${reference}.`;
}

export function voyageShareDecision(row: { revoked_at?: string | null } | null | undefined): VoyageShareState {
  if (!row) return "unknown";
  if (row.revoked_at) return "revoked";
  return "valid";
}

function tableMissing(error: DbError) {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /crm_voyage_shares/i.test(error.message || "");
}

function failure(error: DbError): { ok: false; error: string } | null {
  if (!error) return null;
  if (tableMissing(error)) return { ok: false, error: "Le partage du voyage n’est pas encore en place." };
  if (error.code === "23505") return { ok: false, error: "Un lien est déjà actif." };
  return { ok: false, error: "Partage impossible." };
}

function asAmount(value: number | string | null | undefined) {
  if (value == null || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function scrubString(value: string) {
  if (STRIPE_PAY.test(value)) return null;
  const cleaned = value.replace(BANNED_WORD, "").replace(/[ \t]{2,}/g, " ").trim();
  return cleaned || null;
}

function scrubDetails(details: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!details) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(details)) {
    if (SECRET_KEY.test(key)) continue;
    if (Array.isArray(value)) {
      const rows = value.flatMap((entry) => {
        if (entry && typeof entry === "object" && !Array.isArray(entry)) {
          return [scrubDetails(entry as Record<string, unknown>)];
        }
        if (typeof entry === "string") {
          const cleaned = scrubString(entry);
          return cleaned ? [cleaned] : [];
        }
        return [entry];
      });
      out[key] = rows;
      continue;
    }
    if (value && typeof value === "object") {
      out[key] = scrubDetails(value as Record<string, unknown>);
      continue;
    }
    if (typeof value === "string") {
      const cleaned = scrubString(value);
      if (cleaned) out[key] = cleaned;
      continue;
    }
    out[key] = value;
  }
  return out;
}

function asItem(item: VoyageItemInput): CrmBookingItem {
  const amount = asAmount(item.amount);
  return {
    id: item.id,
    booking_id: item.booking_id || "",
    kind: item.kind,
    title: item.title || "",
    supplier: item.supplier ? scrubString(item.supplier) : null,
    confirmation_ref: item.confirmation_ref || null,
    start_at: item.start_at || null,
    end_at: item.end_at || null,
    amount,
    include_in_ledger: item.include_in_ledger === true,
    sort_order: item.sort_order ?? 0,
    details: scrubDetails(item.details),
    visible_to_client: item.visible_to_client !== false,
    source_document_id: item.source_document_id || null,
    lifecycle: item.lifecycle === "cancelled" || item.lifecycle === "superseded" ? item.lifecycle : "active",
    price_mode: item.price_mode === "sans" || item.price_mode === "avec" ? item.price_mode : null,
    created_at: "",
    updated_at: "",
  } as CrmBookingItem;
}

function asDoc(doc: VoyageDocInput, bookingId: string): CrmBookingDocument | null {
  const path = (doc.storage_path || "").trim();
  if (!path || doc.visible_to_client === false) return null;
  return {
    id: doc.id,
    booking_id: doc.booking_id || bookingId,
    booking_item_id: doc.booking_item_id || null,
    kind: doc.kind || "document",
    file_name: doc.file_name || null,
    mime_type: doc.mime_type || null,
    storage_path: path,
    visible_to_client: true,
    created_at: "",
  };
}

function bookingRecord(input: VoyageBookingInput, hidePrices: boolean): CrmBooking {
  return {
    id: input.id,
    reference: input.reference,
    title: input.title || "",
    destination: input.destination || "",
    start_date: input.start_date || null,
    end_date: input.end_date || null,
    currency: input.currency || "EUR",
    status: input.status || "confirmed",
    price_mode: input.price_mode === "forfait" ? "forfait" : "cartes",
    forfait_amount: asAmount(input.forfait_amount),
    cover_image_path: input.cover_image_path || null,
    cover_credit: input.cover_credit || null,
    notes_client: input.notes_client || null,
    prices_visible: hidePrices ? false : input.prices_visible !== false,
    visible_to_client: input.visible_to_client === true,
    updated_at: input.updated_at || "",
    agency_commission: input.agency_commission === true,
    fee_mode: input.fee_mode || null,
    offer_chauffeur: input.offer_chauffeur === true,
    offer_greeter: input.offer_greeter === true,
    offer_checkin: input.offer_checkin === true,
    offer_visa: input.offer_visa === true,
    archived_at: input.archived_at || null,
  } as CrmBooking;
}

/**
 * Projection du séjour montré au client. Cartes et documents montrés seulement.
 * Notes internes, passeports, IATA, APST et liens de paiement n’y entrent pas.
 * `open` faux : le client ne voit pas ce séjour. Aucun titre n’est renvoyé.
 */
export function projectVoyageLecture(input: {
  booking: VoyageBookingInput;
  items: VoyageItemInput[];
  docs: VoyageDocInput[];
  hidePrices: boolean;
  homeCity?: string | null;
  travelerCount: number;
  agencyFeeRate: number;
  discounts?: DiscountLine[] | null;
}): { open: true; lecture: VoyageLecture } | { open: false } {
  const record = bookingRecord(input.booking, input.hidePrices);
  const visible = clientVisibleItems(input.items.filter((item) => isActiveItem(item) || item.lifecycle == null)).map(asItem);
  const shown = clientVisibleItems(visible);
  if (!record.visible_to_client || record.archived_at) return { open: false };
  const carnetCards = shown.filter((item) => item.kind !== "fee" && item.kind !== "expense");
  if (!carnetCards.length) return { open: false };

  const hidePrices = input.hidePrices;
  const priced = hidePrices ? shown.map((item) => stripClientMoneyItem(item)) : shown;
  const items = withoutHotelRosterItems(priced);
  const face = clientStayFace({
    title: record.title,
    destination: record.destination,
    startDate: record.start_date,
    endDate: record.end_date,
    items,
    homeCity: input.homeCity,
  });
  const faced = applyClientStayFace(record, face);
  const booking = toPublicBooking(faced);
  const pricesVisible = !hidePrices && booking.prices_visible !== false;
  const stayMode = readStayPriceMode(record);
  const stayTotal = bookingTotalFromItems(items, {
    stayMode,
    forfaitAmount: readForfaitAmount(record),
  });
  const expenses = items
    .filter((item) => isActiveItem(item) && expenseCountsForClient(item))
    .map((item) => ({
      id: item.id,
      title: item.title,
      amount: item.amount == null ? null : Number(item.amount),
    }));
  const feeExtras = agencyFeeExtraAmounts(items);
  const ticketCount = ticketingTicketCount({
    hasFlight: items.some((item) => item.kind === "flight"),
    travelerCount: input.travelerCount,
  });
  const ticketingFee = chargeableTicketingFee({
    items,
    status: record.status,
    travelerCount: input.travelerCount,
    feeMode: record.fee_mode,
  });
  const discount = readCommercialDiscount(record);
  const discountInput = input.discounts ? { discounts: input.discounts } : { discount };
  const expenseLines = hidePrices
    ? []
    : clientStayExpenseLines({
        expenses,
        agencyCommission: record.agency_commission === true,
        agencyFeeRate: input.agencyFeeRate,
        stayTotal,
        currency: booking.currency || "EUR",
        pricesVisible,
        extras: feeExtras,
        ticketingFee,
        ticketCount,
        ...discountInput,
      });
  const priceLabel = hidePrices
    ? null
    : clientStayPriceLabel({
        stayTotal,
        currency: booking.currency || "EUR",
        pricesVisible,
        agencyCommission: record.agency_commission === true,
        agencyFeeRate: input.agencyFeeRate,
        expenses,
        extras: feeExtras,
        ticketingFee,
        ...discountInput,
      });
  const docs = input.docs.flatMap((doc) => {
    const row = asDoc(doc, input.booking.id);
    if (!row) return [];
    if (hidePrices && isClientInvoiceDocument(row)) return [];
    if (!tripShareAllowsPath(row.storage_path, { id: input.booking.id, cover_image_path: input.booking.cover_image_path }, [row])) {
      return [];
    }
    return [row];
  });
  const headline = face.title || "Séjour";
  const insuranceLines = items
    .filter((item) => item.kind === "insurance")
    .map((item) => ({
      id: item.id,
      label: insuranceLineLabel(item.title),
      price: pricesVisible ? itemPriceLabel(item, booking.currency || "EUR", null, true) : null,
    }));
  return {
    open: true,
    lecture: {
      booking,
      items,
      docs,
      places: face.places,
      headline,
      placeLine: stayHeroPlace(headline, face.destination, face.items) || "",
      priceLabel,
      insuranceLines,
      expenseLines,
      pricesVisible,
      cardPrices: stayMode !== "forfait",
    },
  };
}

/** Couverture et pièces montrées de CE dossier. Jamais un fichier `customers/…`. */
export function voyageShareAllowsPath(
  path: string,
  booking: { id: string; cover_image_path?: string | null },
  docs: { storage_path?: string | null; visible_to_client?: boolean | null; kind?: string | null; file_name?: string | null }[],
  hidePrices: boolean
) {
  if (hidePrices && isClientInvoiceDocument({ storage_path: path, file_name: path.split("/").pop() || "" })) return false;
  const visible = docs.filter((doc) => (hidePrices ? !isClientInvoiceDocument(doc) : true));
  return tripShareAllowsPath(path, booking, visible);
}

async function bookingReference(db: SupabaseClient, bookingId: string) {
  const { data } = await db.from("crm_bookings").select("reference").eq("id", bookingId).maybeSingle();
  const reference = (data as { reference?: string } | null)?.reference;
  return reference || "dossier";
}

export async function createVoyageShare(
  db: SupabaseClient,
  input: { bookingId: string; staffId: string | null; origin: string; replace?: boolean; token?: string }
): Promise<
  | { ok: true; url: string; partage_id: string; reference: string; remplace: boolean }
  | { ok: false; error: string }
> {
  const loaded = await db.from("crm_bookings").select("id, reference, visible_to_client").eq("id", input.bookingId).maybeSingle();
  const missing = failure(loaded.error);
  if (missing) return missing;
  const booking = loaded.data as { id: string; reference: string } | null;
  if (!booking?.id) return { ok: false, error: "Dossier introuvable." };

  const listed = await db.from("crm_voyage_shares").select("id, revoked_at").eq("booking_id", booking.id);
  const listError = failure(listed.error);
  if (listError) return listError;
  const live = ((listed.data || []) as ShareRow[]).filter((row) => !row.revoked_at);
  if (live.length && !input.replace) return { ok: false, error: "Un lien est déjà actif." };

  const now = new Date().toISOString();
  for (const row of live) {
    const updated = await db.from("crm_voyage_shares").update({ revoked_at: now }).eq("id", row.id);
    const failed = failure(updated.error);
    if (failed) return failed;
  }

  const token = input.token ?? voyageShareToken();
  const inserted = await db
    .from("crm_voyage_shares")
    .insert({
      token_hash: voyageShareHash(token),
      booking_id: booking.id,
      created_by_staff_id: input.staffId,
    })
    .select("id")
    .maybeSingle();
  const insertError = failure(inserted.error);
  if (insertError) return insertError;
  const id = (inserted.data as { id?: string } | null)?.id;
  if (!id) return { ok: false, error: "Partage impossible." };
  return {
    ok: true,
    url: voyageShareUrl(input.origin, token),
    partage_id: id,
    reference: booking.reference,
    remplace: live.length > 0,
  };
}

export async function revokeVoyageShare(
  db: SupabaseClient,
  input: { bookingId: string; shareId?: string }
): Promise<
  | { ok: true; revoque: number; deja: boolean; booking_id: string; reference: string }
  | { ok: false; error: string }
> {
  const now = new Date().toISOString();
  if (input.shareId) {
    const loaded = await db
      .from("crm_voyage_shares")
      .select("id, booking_id, revoked_at")
      .eq("id", input.shareId)
      .maybeSingle();
    const missing = failure(loaded.error);
    if (missing) return missing;
    const row = loaded.data as ShareRow | null;
    if (!row?.id) return { ok: false, error: "Lien introuvable." };
    if (row.booking_id !== input.bookingId) return { ok: false, error: "Ce lien n’appartient pas à ce dossier." };
    const reference = await bookingReference(db, row.booking_id);
    if (row.revoked_at) return { ok: true, revoque: 0, deja: true, booking_id: row.booking_id, reference };
    const updated = await db.from("crm_voyage_shares").update({ revoked_at: now }).eq("id", row.id);
    const failed = failure(updated.error);
    if (failed) return failed;
    return { ok: true, revoque: 1, deja: false, booking_id: row.booking_id, reference };
  }
  const listed = await db.from("crm_voyage_shares").select("id, revoked_at").eq("booking_id", input.bookingId);
  const missing = failure(listed.error);
  if (missing) return missing;
  const live = ((listed.data || []) as ShareRow[]).filter((row) => !row.revoked_at);
  const reference = await bookingReference(db, input.bookingId);
  if (!live.length) return { ok: true, revoque: 0, deja: true, booking_id: input.bookingId, reference };
  for (const row of live) {
    const updated = await db.from("crm_voyage_shares").update({ revoked_at: now }).eq("id", row.id);
    const failed = failure(updated.error);
    if (failed) return failed;
  }
  return { ok: true, revoque: live.length, deja: false, booking_id: input.bookingId, reference };
}

export async function readVoyageShareLink(
  db: SupabaseClient,
  token: string
): Promise<{ state: VoyageShareState; bookingId?: string }> {
  if (!isVoyageShareToken(token)) return { state: "unknown" };
  const loaded = await db
    .from("crm_voyage_shares")
    .select("id, booking_id, revoked_at")
    .eq("token_hash", voyageShareHash(token))
    .maybeSingle();
  if (loaded.error) return { state: "unavailable" };
  const row = loaded.data as ShareRow | null;
  const state = voyageShareDecision(row);
  if (state !== "valid" || !row) return { state };
  return { state: "valid", bookingId: row.booking_id };
}

export async function voyageShareStatus(
  db: SupabaseClient,
  bookingId: string
): Promise<{ ok: true; actif: boolean; partage_id: string | null } | { ok: false; error: string }> {
  const listed = await db.from("crm_voyage_shares").select("id, revoked_at, created_at").eq("booking_id", bookingId);
  const missing = failure(listed.error);
  if (missing) return missing;
  const live = ((listed.data || []) as (ShareRow & { created_at?: string })[])
    .filter((row) => !row.revoked_at)
    .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  return { ok: true, actif: live.length > 0, partage_id: live[0]?.id || null };
}
