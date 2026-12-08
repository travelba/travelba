import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  flightCardSubtitle,
  flightCardTitle,
  hotelCityLine,
  hotelDisplayName,
  itemClock,
  sortItemsByOrder,
} from "@/lib/crm/carnet";
import { readCardPriceMode, readForfaitAmount, readStayPriceMode } from "@/lib/crm/card-price";
import { bookingTotalFromItems, itemSellingAmount } from "@/lib/crm/bookings";
import { formatDateFr, formatDateTimeFr, formatMoney } from "@/lib/crm/money";
import { cardTheoreticalCostEur, lineProfitability } from "@/lib/crm/theoretical-cost";
import { BOOKING_ITEM_LABELS, isActiveItem, type BookingItemKind, type CrmBookingItem } from "@/lib/crm/types";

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

export type InternalShareCard = {
  id: string;
  kind: string;
  kindLabel: string;
  title: string;
  subtitle: string;
  when: string;
  heure: string;
  cachee: boolean;
  prix: string;
  cout?: string;
  marge?: string;
};

export type InternalShareView = {
  reference: string;
  titre: string;
  dates: string;
  voyageurs: string[];
  cartes: InternalShareCard[];
  total: string;
  avec_couts: boolean;
  expire_le: string;
  visible_client: boolean;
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

function scrub(value: string) {
  return value.replace(/\b\d{13,19}\b/g, "").replace(/\s+/g, " ").trim();
}

function moneyLabel(amount: number, currency: string) {
  const code = (currency || "EUR").trim().toUpperCase() || "EUR";
  try {
    return formatMoney(amount, code);
  } catch {
    return formatMoney(amount, "EUR");
  }
}

function personName(row: { first_name?: string | null; last_name?: string | null }) {
  return [row.first_name, row.last_name]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .map((part) => scrub(part))
    .filter(Boolean)
    .join(" ");
}

function safeRef(value: string | null | undefined) {
  const text = scrub(value || "");
  if (!text || text.length > 40) return "";
  if (/https?:|@|paiement|token|passeport/i.test(text)) return "";
  return text;
}

function passengerNames(details: Record<string, unknown> | null | undefined) {
  const raw = details?.passengers;
  if (!Array.isArray(raw)) return [];
  const names: string[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const name = personName(entry as { first_name?: string | null; last_name?: string | null });
    if (name) names.push(name);
  }
  return names;
}

function asItem(item: ShareItemInput): CrmBookingItem {
  return item as unknown as CrmBookingItem;
}

function cardWhen(item: ShareItemInput) {
  const start = (item.start_at || "").slice(0, 10);
  const end = (item.end_at || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(end) && end !== start) return `${formatDateFr(start)} — ${formatDateFr(end)}`;
  return formatDateFr(start);
}

function cardClock(item: ShareItemInput) {
  const start = itemClock(item.start_at);
  const end = itemClock(item.end_at);
  if (start && end && start !== end) return `${start} → ${end}`;
  return start || end || "";
}

function cardCopy(item: ShareItemInput) {
  const faced = asItem(item);
  if (item.kind === "flight") {
    const number = typeof item.details?.flight_number === "string" ? scrub(item.details.flight_number) : "";
    const cabin = typeof item.details?.cabin === "string" ? scrub(item.details.cabin) : "";
    const travelClass = typeof item.details?.class === "string" ? scrub(item.details.class) : "";
    return {
      title: scrub(flightCardTitle(faced)) || "Vol",
      subtitle: [flightCardSubtitle(faced), number, cabin || travelClass, safeRef(item.confirmation_ref), passengerNames(item.details).join(", ")]
        .filter(Boolean)
        .join(" · "),
    };
  }
  if (item.kind === "hotel") {
    return {
      title: scrub(hotelDisplayName(faced)) || "Hôtel",
      subtitle: [hotelCityLine(faced), safeRef(item.confirmation_ref)].filter(Boolean).join(" · "),
    };
  }
  const supplier = scrub(item.supplier || "");
  return {
    title: scrub(item.title || "") || BOOKING_ITEM_LABELS[item.kind as BookingItemKind] || "Étape",
    subtitle: [supplier, safeRef(item.confirmation_ref)].filter(Boolean).join(" · "),
  };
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

/** Cartes actives, y compris celles cachées au client. Jamais les notes, pièces ou numéros. */
export function buildInternalShareView(input: {
  booking: {
    reference: string;
    title?: string | null;
    destination?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    currency?: string | null;
    visible_to_client?: boolean | null;
    price_mode?: string | null;
    forfait_amount?: number | string | null;
  };
  items: ShareItemInput[];
  travelers: { first_name?: string | null; last_name?: string | null }[];
  costs: ShareCostInput[];
  includeCosts: boolean;
  expiresAt: string;
}): InternalShareView {
  const currency = input.booking.currency || "EUR";
  const active = sortItemsByOrder(input.items.filter((item) => isActiveItem(item))).map((item) => ({
    ...item,
    amount: item.amount == null || item.amount === "" ? null : Number(item.amount),
  }));
  const stayMode = readStayPriceMode(input.booking);
  const total = bookingTotalFromItems(active, {
    stayMode,
    forfaitAmount: readForfaitAmount(input.booking),
  });
  const cartes: InternalShareCard[] = active.map((item) => {
    const copy = cardCopy(item);
    const sale = itemSellingAmount({
      kind: item.kind,
      amount: item.amount == null ? null : Number(item.amount),
      details: item.details,
    });
    const priced = readCardPriceMode(item) === "avec" && sale != null;
    const card: InternalShareCard = {
      id: item.id,
      kind: item.kind,
      kindLabel: BOOKING_ITEM_LABELS[item.kind as BookingItemKind] || "Étape",
      title: copy.title,
      subtitle: copy.subtitle,
      when: cardWhen(item),
      heure: cardClock(item),
      cachee: item.visible_to_client === false,
      prix: priced ? moneyLabel(sale, currency) : "Sans prix",
    };
    if (input.includeCosts) {
      const profit = lineProfitability({
        sale: sale ?? 0,
        debits: postedDebits(input.costs, item.id),
        cardCost: cardTheoreticalCostEur(item.details),
      });
      if (priced || profit.source !== "none") {
        card.cout = moneyLabel(profit.cost ?? 0, "EUR");
        card.marge = moneyLabel(profit.margin, "EUR");
      }
    }
    return card;
  });
  const start = input.booking.start_date ? formatDateFr(input.booking.start_date) : "";
  const end = input.booking.end_date ? formatDateFr(input.booking.end_date) : "";
  const dates = start && end && start !== end ? `${start} — ${end}` : start || end;
  const voyageurs = input.travelers.map((row) => personName(row)).filter(Boolean);
  return {
    reference: input.booking.reference,
    titre: scrub(input.booking.title || input.booking.destination || "Séjour"),
    dates,
    voyageurs,
    cartes,
    total: moneyLabel(total, currency),
    avec_couts: input.includeCosts,
    expire_le: formatDateTimeFr(input.expiresAt),
    visible_client: input.booking.visible_to_client === true,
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
): Promise<{ state: InternalShareState; view?: InternalShareView }> {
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
    .select("id, reference, title, destination, start_date, end_date, currency, visible_to_client, price_mode, forfait_amount")
    .eq("id", link.booking_id)
    .maybeSingle();
  if (bookingLoad.error || !bookingLoad.data) return { state: "unavailable" };
  const [itemsLoad, travelersLoad] = await Promise.all([
    db
      .from("crm_booking_items")
      .select("id, kind, title, supplier, confirmation_ref, start_at, end_at, amount, sort_order, details, visible_to_client, lifecycle, price_mode")
      .eq("booking_id", link.booking_id),
    db.from("crm_booking_travelers").select("first_name, last_name").eq("booking_id", link.booking_id),
  ]);
  if (itemsLoad.error || travelersLoad.error) return { state: "unavailable" };
  const includeCosts = link.include_costs === true;
  let costs: ShareCostInput[] = [];
  if (includeCosts) {
    const costLoad = await db
      .from("crm_trip_costs")
      .select("booking_item_id, amount_eur, state")
      .eq("booking_id", link.booking_id);
    if (!costLoad.error) costs = (costLoad.data || []) as ShareCostInput[];
  }
  return {
    state: "valid",
    view: buildInternalShareView({
      booking: bookingLoad.data as Parameters<typeof buildInternalShareView>[0]["booking"],
      items: (itemsLoad.data || []) as ShareItemInput[],
      travelers: (travelersLoad.data || []) as { first_name?: string | null; last_name?: string | null }[],
      costs,
      includeCosts,
      expiresAt: link.expires_at,
    }),
  };
}
