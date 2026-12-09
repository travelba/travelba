import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicTripItems } from "@/lib/crm/trip-share";
import { withoutHotelRosterItems } from "@/lib/crm/hotel-contact";
import { toPublicBooking, type PublicBooking } from "@/lib/crm/public-booking";
import { readCardPriceMode, readForfaitAmount, readStayPriceMode } from "@/lib/crm/card-price";
import { bookingTotalFromItems, itemSellingAmount } from "@/lib/crm/bookings";
import { formatMoney } from "@/lib/crm/money";
import { cardTheoreticalCostEur, lineProfitability } from "@/lib/crm/theoretical-cost";
import { isActiveItem, type CrmBooking, type CrmBookingItem } from "@/lib/crm/types";

/**
 * Lien interne pour qu’un collègue relise l’itinéraire et les prix.
 * Le jeton clair n’existe que dans l’URL. La base garde l’empreinte.
 * Rien n’est envoyé. La visibilité, le grand livre et les transactions ne bougent pas.
 */

export const INTERNAL_SHARE_DEFAULT_DAYS = 7;
export const INTERNAL_SHARE_MAX_DAYS = 30;

const TOKEN = /^[A-Za-z0-9_-]{43,128}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export type InternalShareState = "valid" | "expired" | "revoked" | "unknown" | "unavailable";

export type InternalShareMoney = {
  sale: string;
  cost?: string;
  margin?: string;
  marginPercent?: string;
};

export type InternalShareCarnet = {
  booking: PublicBooking;
  items: CrmBookingItem[];
  footnotes: Record<string, string>;
  money: InternalShareMoney;
};

export type ShareItemInput = {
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
};

export type ShareCostInput = {
  booking_item_id?: string | null;
  amount_eur?: number | string | null;
  state?: string | null;
};

type DbError = { code?: string; message?: string } | null;

type ShareLinkRow = {
  id: string;
  booking_id: string;
  include_costs?: boolean | null;
  expires_at: string;
  revoked_at?: string | null;
};

export function internalShareToken() {
  return randomBytes(32).toString("base64url");
}

export function isInternalShareToken(value: string) {
  return TOKEN.test(value);
}

/** Empreinte stockée. Un accès en lecture à la base ne redonne pas le lien. */
export function internalShareHash(token: string) {
  return createHash("sha256").update(`travelba:internal-share:v1:${token}`).digest("hex");
}

export function internalShareUrl(origin: string, token: string) {
  return `${origin.replace(/\/$/, "")}/i/${token}`;
}

/** Entier de 1 à 30. Vide : 7 jours. Hors borne : null. */
export function internalShareDays(value: unknown) {
  if (value == null || value === "") return INTERNAL_SHARE_DEFAULT_DAYS;
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > INTERNAL_SHARE_MAX_DAYS) return null;
  return parsed;
}

export function internalShareDecision(
  row: { expires_at?: string | null; revoked_at?: string | null } | null | undefined,
  now: Date
): InternalShareState {
  if (!row) return "unknown";
  if (row.revoked_at) return "revoked";
  const expires = row.expires_at ? new Date(row.expires_at).getTime() : NaN;
  if (!Number.isFinite(expires) || now.getTime() > expires) return "expired";
  return "valid";
}

export function shareCreatedSummary(input: { reference: string; days: number; includeCosts: boolean }) {
  const days = `${input.days} jour${input.days > 1 ? "s" : ""}`;
  const costs = input.includeCosts ? " · coûts et marges" : "";
  return `Partage interne créé · ${input.reference} · ${days}${costs}.`;
}

export function shareRevokedSummary(reference: string) {
  return `Partage interne révoqué · ${reference}.`;
}

const SECRET_KEY = /passport|mrz|personal_number|iban|(^|_)(pan|cvc|cvv)$|payment_url|paymentUrl|notes_internal|token|secret/i;
const STRIPE_PAY = /(?:buy|pay|checkout|invoice)\.stripe\.com/i;

function moneyLabel(amount: number, currency: string) {
  const code = (currency || "EUR").trim().toUpperCase() || "EUR";
  try {
    return formatMoney(amount, code);
  } catch {
    return formatMoney(amount, "EUR");
  }
}

function scrubDetails(details: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!details) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(details)) {
    if (SECRET_KEY.test(key)) continue;
    if (Array.isArray(value)) {
      out[key] = value.map((entry) =>
        entry && typeof entry === "object" && !Array.isArray(entry)
          ? scrubDetails(entry as Record<string, unknown>)
          : entry
      );
      continue;
    }
    if (value && typeof value === "object") {
      out[key] = scrubDetails(value as Record<string, unknown>);
      continue;
    }
    if (typeof value === "string" && STRIPE_PAY.test(value)) continue;
    out[key] = value;
  }
  return out;
}

function asAmount(value: number | string | null | undefined) {
  if (value == null || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function postedDebits(costs: ShareCostInput[], itemId: string) {
  const amounts: number[] = [];
  for (const cost of costs) {
    if (cost.booking_item_id !== itemId || cost.state === "pending") continue;
    const amount = Number(cost.amount_eur);
    if (Number.isFinite(amount)) amounts.push(amount);
  }
  return amounts;
}

function cardInternalNote(details: Record<string, unknown> | null | undefined) {
  const internal = details?.notes_internal;
  if (typeof internal === "string" && internal.trim()) return internal.trim();
  const notes = details?.notes;
  if (typeof notes === "string" && notes.trim()) return notes.trim();
  return "";
}

function marginPercentLabel(margin: number, sale: number) {
  if (!(sale > 0)) return "";
  return `${Math.round((margin / sale) * 100)} %`;
}

function cardProfit(item: ShareItemInput, costs: ShareCostInput[]) {
  const amount = asAmount(item.amount);
  const sale = itemSellingAmount({ kind: item.kind, amount, details: item.details });
  const priced = readCardPriceMode({ amount, price_mode: item.price_mode, details: item.details }) === "avec" && sale != null;
  const profit = lineProfitability({
    sale: sale ?? 0,
    debits: postedDebits(costs, item.id),
    cardCost: cardTheoreticalCostEur(item.details),
  });
  return { sale: sale ?? 0, priced, profit };
}

function costFootnote(item: ShareItemInput, costs: ShareCostInput[]) {
  const { sale, priced, profit } = cardProfit(item, costs);
  if (!priced && profit.source === "none") return "";
  const percent = marginPercentLabel(profit.margin, sale);
  const note = cardInternalNote(item.details);
  const money = `Coût ${moneyLabel(profit.cost ?? 0, "EUR")} · Marge ${moneyLabel(profit.margin, "EUR")}${percent ? ` · ${percent}` : ""}`;
  return note ? `${money}\n${note}` : money;
}

function carnetItem(item: ShareItemInput): CrmBookingItem {
  const amount = asAmount(item.amount);
  return {
    id: item.id,
    booking_id: item.booking_id || "",
    kind: item.kind,
    title: item.title || "",
    supplier: item.supplier || null,
    confirmation_ref: item.confirmation_ref || null,
    start_at: item.start_at || null,
    end_at: item.end_at || null,
    amount,
    include_in_ledger: false,
    sort_order: item.sort_order ?? 0,
    details: scrubDetails(item.details),
    visible_to_client: true,
    source_document_id: null,
    lifecycle: item.lifecycle === "cancelled" || item.lifecycle === "superseded" ? item.lifecycle : "active",
    price_mode: item.price_mode === "sans" || item.price_mode === "avec" ? item.price_mode : null,
    created_at: "",
    updated_at: "",
  } as CrmBookingItem;
}

/**
 * Même projection que le lien public /v/, plus les cartes cachées, rendues comme les autres.
 * Les pièces et les numéros de passeport n’y entrent pas. Les coûts restent dans `footnotes`.
 */
export function internalShareCarnet(input: {
  booking: {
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
    prices_visible?: boolean | null;
    visible_to_client?: boolean | null;
    updated_at?: string | null;
  };
  items: ShareItemInput[];
  costs: ShareCostInput[];
  includeCosts: boolean;
  /** Ignoré : le lien interne montre les prix de vente même si le client les masque. */
  hidePrices?: boolean;
}): InternalShareCarnet {
  const active = input.items.filter((item) => isActiveItem(item));
  const footnotes: Record<string, string> = {};
  let costSum = 0;
  let marginSum = 0;
  if (input.includeCosts) {
    for (const item of active) {
      const line = costFootnote(item, input.costs);
      if (line) footnotes[item.id] = line;
      const { profit } = cardProfit(item, input.costs);
      if (profit.cost != null) costSum += profit.cost;
      marginSum += profit.margin;
    }
  }
  const items = withoutHotelRosterItems(publicTripItems(active.map(carnetItem)));
  const currency = input.booking.currency || "EUR";
  const sale = bookingTotalFromItems(items, {
    stayMode: readStayPriceMode(input.booking),
    forfaitAmount: readForfaitAmount(input.booking),
  });
  const money: InternalShareMoney = { sale: moneyLabel(sale, currency) };
  if (input.includeCosts) {
    money.cost = moneyLabel(Math.round(costSum * 100) / 100, "EUR");
    money.margin = moneyLabel(Math.round(marginSum * 100) / 100, "EUR");
    const percent = marginPercentLabel(marginSum, sale);
    if (percent) money.marginPercent = percent;
  }
  return {
    booking: toPublicBooking({
      ...input.booking,
      currency,
      status: input.booking.status || "draft",
      notes_client: null,
      visible_to_client: input.booking.visible_to_client === true,
      prices_visible: true,
    } as CrmBooking),
    items,
    footnotes,
    money,
  };
}

function shareTableMissing(error: DbError) {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /crm_internal_shares/i.test(error.message || "");
}

function shareFailure(error: DbError): { ok: false; error: string } | null {
  if (!error) return null;
  if (shareTableMissing(error)) return { ok: false, error: "Le partage interne n’est pas encore en place." };
  return { ok: false, error: "Partage impossible." };
}

async function bookingReference(db: SupabaseClient, bookingId: string) {
  const { data } = await db.from("crm_bookings").select("reference").eq("id", bookingId).maybeSingle();
  const reference = (data as { reference?: string } | null)?.reference;
  return reference || "dossier";
}

export async function createInternalShare(
  db: SupabaseClient,
  input: {
    bookingId: string;
    includeCosts: boolean;
    days: number;
    staffId: string | null;
    origin: string;
    now?: Date;
    token?: string;
  }
): Promise<
  | {
      ok: true;
      url: string;
      expire_le: string;
      partage_id: string;
      avec_couts: boolean;
      reference: string;
      visible_to_client: boolean;
      duree_jours: number;
    }
  | { ok: false; error: string }
> {
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > INTERNAL_SHARE_MAX_DAYS) {
    return { ok: false, error: "La durée est entre 1 et 30 jours." };
  }
  const loaded = await db.from("crm_bookings").select("id, reference, visible_to_client").eq("id", input.bookingId).maybeSingle();
  const missing = shareFailure(loaded.error);
  if (missing) return missing;
  const booking = loaded.data as { id: string; reference: string; visible_to_client?: boolean | null } | null;
  if (!booking?.id) return { ok: false, error: "Dossier introuvable." };

  const now = input.now ?? new Date();
  const token = input.token ?? internalShareToken();
  const expires = new Date(now.getTime() + input.days * DAY_MS);
  const inserted = await db
    .from("crm_internal_shares")
    .insert({
      token_hash: internalShareHash(token),
      booking_id: booking.id,
      include_costs: input.includeCosts === true,
      expires_at: expires.toISOString(),
      created_by_staff_id: input.staffId,
    })
    .select("id, expires_at")
    .single();
  const failed = shareFailure(inserted.error);
  if (failed) return failed;
  const row = inserted.data as { id?: string; expires_at?: string } | null;
  if (!row?.id) return { ok: false, error: "Partage impossible." };
  return {
    ok: true,
    url: internalShareUrl(input.origin, token),
    expire_le: row.expires_at || expires.toISOString(),
    partage_id: row.id,
    avec_couts: input.includeCosts === true,
    reference: booking.reference,
    visible_to_client: booking.visible_to_client === true,
    duree_jours: input.days,
  };
}

export async function revokeInternalShare(
  db: SupabaseClient,
  input: { bookingId?: string; shareId?: string; now?: Date }
): Promise<
  | { ok: true; revoque: number; deja: boolean; booking_id: string; reference: string }
  | { ok: false; error: string }
> {
  const now = (input.now ?? new Date()).toISOString();
  if (input.shareId) {
    const loaded = await db
      .from("crm_internal_shares")
      .select("id, booking_id, revoked_at")
      .eq("id", input.shareId)
      .maybeSingle();
    const missing = shareFailure(loaded.error);
    if (missing) return missing;
    const row = loaded.data as ShareLinkRow | null;
    if (!row?.id) return { ok: false, error: "Lien introuvable." };
    if (input.bookingId && row.booking_id !== input.bookingId) {
      return { ok: false, error: "Ce lien n’appartient pas à ce dossier." };
    }
    const reference = await bookingReference(db, row.booking_id);
    if (row.revoked_at) return { ok: true, revoque: 0, deja: true, booking_id: row.booking_id, reference };
    const updated = await db.from("crm_internal_shares").update({ revoked_at: now }).eq("id", row.id);
    const failed = shareFailure(updated.error);
    if (failed) return failed;
    return { ok: true, revoque: 1, deja: false, booking_id: row.booking_id, reference };
  }
  if (!input.bookingId) return { ok: false, error: "Indiquez le dossier ou le lien." };
  const listed = await db.from("crm_internal_shares").select("id, revoked_at").eq("booking_id", input.bookingId);
  const missing = shareFailure(listed.error);
  if (missing) return missing;
  const live = ((listed.data || []) as { id: string; revoked_at?: string | null }[]).filter((row) => !row.revoked_at);
  const reference = await bookingReference(db, input.bookingId);
  if (!live.length) return { ok: true, revoque: 0, deja: true, booking_id: input.bookingId, reference };
  for (const row of live) {
    const updated = await db.from("crm_internal_shares").update({ revoked_at: now }).eq("id", row.id);
    const failed = shareFailure(updated.error);
    if (failed) return failed;
  }
  return { ok: true, revoque: live.length, deja: false, booking_id: input.bookingId, reference };
}

export async function readInternalShare(
  db: SupabaseClient,
  token: string,
  now = new Date()
): Promise<{ state: InternalShareState; carnet?: InternalShareCarnet }> {
  if (!isInternalShareToken(token)) return { state: "unknown" };
  const loaded = await db
    .from("crm_internal_shares")
    .select("id, booking_id, include_costs, expires_at, revoked_at")
    .eq("token_hash", internalShareHash(token))
    .maybeSingle();
  if (loaded.error) return { state: shareTableMissing(loaded.error) ? "unavailable" : "unavailable" };
  const link = loaded.data as ShareLinkRow | null;
  const state = internalShareDecision(link, now);
  if (state !== "valid" || !link) return { state };

  const bookingLoad = await db
    .from("crm_bookings")
    .select(
      "id, reference, title, destination, status, start_date, end_date, currency, visible_to_client, prices_visible, cover_image_path, cover_credit, notes_client, updated_at, price_mode, forfait_amount"
    )
    .eq("id", link.booking_id)
    .maybeSingle();
  if (bookingLoad.error || !bookingLoad.data) return { state: "unavailable" };
  const booking = bookingLoad.data as Parameters<typeof internalShareCarnet>[0]["booking"];
  const includeCosts = link.include_costs === true;
  const [itemsLoad, costLoad] = await Promise.all([
    db
      .from("crm_booking_items")
      .select("id, booking_id, kind, title, supplier, confirmation_ref, start_at, end_at, amount, sort_order, details, visible_to_client, lifecycle, price_mode")
      .eq("booking_id", link.booking_id),
    includeCosts
      ? db.from("crm_trip_costs").select("booking_item_id, amount_eur, state").eq("booking_id", link.booking_id)
      : Promise.resolve({ data: [] as ShareCostInput[], error: null }),
  ]);
  if (itemsLoad.error) return { state: "unavailable" };
  const costs = costLoad.error ? [] : ((costLoad.data || []) as ShareCostInput[]);
  return {
    state: "valid",
    carnet: internalShareCarnet({
      booking,
      items: (itemsLoad.data || []) as ShareItemInput[],
      costs,
      includeCosts,
    }),
  };
}
