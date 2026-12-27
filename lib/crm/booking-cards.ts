import "server-only";

import { hotelDisplayName } from "./carnet";
import { pliantDesignation } from "./eta-il-fee";
import { parisIsoDate } from "./hotel-arrival";
import { bookingCardValidity, manualStayCardDraft, sameCardNameCount } from "./manual-stay-card";
import { rememberPliantCard } from "./pliant-card-run";
import { pliantRequestedCardConfig, type PliantCardProduct } from "./pliant-controls";
import { parsePliantUsageKind, type PliantUsageKind } from "./pliant-usage";
import { isActiveItem, type CrmBookingItem } from "./types";
import {
  issuePliantCard,
  lockPliantCard,
  pliantConfigured,
  readPliantCardFace,
  terminatePliantCard,
  unlockPliantCard,
} from "./pliant";
import type { Db } from "../supabase/db";

type Admin = Db;

export async function issueBookingCard(
  admin: Admin,
  input: {
    bookingId: string;
    amount: string;
    firstName: string;
    lastName: string;
    designation?: string | null;
    transactionAmount?: string;
    transactionCount?: string;
    troisDs?: boolean;
    produit?: PliantCardProduct;
    usageKind?: PliantUsageKind | string | null;
    bookingItemId?: string | null;
  }
) {
  const { data: bookingData } = await admin
    .from("crm_bookings")
    .select("id, end_date, customer_id, reference")
    .eq("id", input.bookingId)
    .maybeSingle();
  const booking = bookingData as { id: string; end_date: string | null; customer_id: string | null; reference: string | null } | null;
  if (!booking) throw new Error("Dossier introuvable.");

  if (!pliantDesignation(input.designation)) throw new Error("Indiquez le nom de la carte.");

  const today = parisIsoDate(new Date());
  const window = bookingCardValidity(today, booking.end_date);
  const [{ data: priorData }, { data: customerData }, { data: itemData }] = await Promise.all([
    admin.from("crm_booking_cards").select("first_name, last_name").eq("booking_id", input.bookingId),
    booking.customer_id
      ? admin.from("crm_customers").select("last_name").eq("id", booking.customer_id).maybeSingle()
      : Promise.resolve({ data: null as { last_name?: string | null } | null }),
    admin.from("crm_booking_items").select("kind, title, supplier, details, lifecycle").eq("booking_id", input.bookingId),
  ]);
  const prior = (priorData || []) as { first_name: string; last_name: string }[];
  const hotels = ((itemData || []) as Pick<CrmBookingItem, "kind" | "title" | "supplier" | "details" | "lifecycle">[])
    .filter((item) => item.kind === "hotel" && isActiveItem(item))
    .map((item) => hotelDisplayName(item as CrmBookingItem));
  const draft = manualStayCardDraft({
    amount: input.amount,
    firstName: input.firstName,
    lastName: input.lastName,
    validFrom: window.validFrom,
    validTo: window.validTo,
    organizationId: process.env.PLIANT_ORGANIZATION_ID || "",
    designation: input.designation,
    client: (customerData as { last_name?: string | null } | null)?.last_name || input.lastName,
    hotels,
    reference: booking.reference,
    transactionAmount: input.transactionAmount ?? "",
    transactionCount: input.transactionCount ?? "",
    existingCards: sameCardNameCount(
      prior.map((row) => ({ firstName: row.first_name, lastName: row.last_name })),
      input.firstName,
      input.lastName
    ),
  });
  if ("error" in draft) throw new Error(draft.error);
  if (!pliantConfigured()) throw new Error("Pliant n'est pas branché.");

  const requested = pliantRequestedCardConfig(input.produit === "commercial_choice" ? "commercial_choice" : "travel_3", input.troisDs === true);
  if (!requested.ok) throw new Error(requested.message);
  const body = requested.cardConfig ? { ...draft.body, cardConfig: requested.cardConfig } : draft.body;
  const issued = await issuePliantCard(process.env.PLIANT_CARDHOLDER_ID || "", body);
  if (!issued.cardId) throw new Error("Pliant n'a pas créé la carte.");
  const last4 = (await readPliantCardFace(issued.cardId)).last4;

  const usageKind = parsePliantUsageKind(input.usageKind);
  const bookingItemId = (input.bookingItemId || "").trim() || null;
  if (bookingItemId) {
    const { data: target } = await admin
      .from("crm_booking_items")
      .select("id")
      .eq("id", bookingItemId)
      .eq("booking_id", input.bookingId)
      .maybeSingle();
    if (!target) throw new Error("La carte prestation n’est pas sur ce dossier.");
  }
  const cardRow = {
    booking_id: input.bookingId,
    pliant_card_id: issued.cardId,
    label: draft.body.label,
    first_name: input.firstName.trim(),
    last_name: input.lastName.trim(),
    limit_cents: draft.body.limit.value,
    transaction_limit_cents: draft.body.transactionLimit.value,
    max_transaction_count: draft.body.maxTransactionCount ?? null,
    currency: "EUR",
    valid_from: draft.body.validFrom,
    valid_to: draft.body.validTo,
    last4,
    usage_kind: usageKind,
    booking_item_id: bookingItemId,
  };
  const inserted = await admin.from("crm_booking_cards").insert(cardRow);
  if (inserted.error && /usage_kind|booking_item_id/i.test(inserted.error.message || "")) {
    const { usage_kind: _usage, booking_item_id: _item, ...legacy } = cardRow;
    const retry = await admin.from("crm_booking_cards").insert(legacy);
    if (retry.error) throw new Error("La carte a été créée, mais le dossier ne l’a pas enregistrée.");
  } else if (inserted.error) {
    throw new Error("La carte a été créée, mais le dossier ne l’a pas enregistrée.");
  }
  await rememberPliantCard(admin, {
    pliant_card_id: issued.cardId,
    booking_id: input.bookingId,
    customer_id: booking.customer_id,
    label: draft.body.label,
    last4,
    limit_cents: draft.body.limit.value,
    currency: "EUR",
    status: "active",
    limit_manual: true,
    transaction_limit_cents: draft.body.transactionLimit.value,
    max_transaction_count: draft.body.maxTransactionCount ?? null,
    usage_kind: usageKind,
    booking_item_id: bookingItemId,
  });
  return { ok: true as const, cardConfig: issued.cardConfig, avertissement: issued.avertissement };
}

async function bookingCardRow(admin: Admin, bookingId: string, cardRowId: string) {
  const { data } = await admin
    .from("crm_booking_cards")
    .select("id, pliant_card_id, status")
    .eq("booking_id", bookingId)
    .eq("id", cardRowId)
    .maybeSingle();
  const row = data as { id: string; pliant_card_id: string; status?: string | null } | null;
  if (!row?.pliant_card_id) throw new Error("Carte introuvable.");
  if (row.status === "terminated") throw new Error("Cette carte est déjà supprimée.");
  return row;
}

export async function setBookingCardLocked(admin: Admin, bookingId: string, cardRowId: string, locked: boolean) {
  if (!pliantConfigured()) throw new Error("Pliant n'est pas branché.");
  const row = await bookingCardRow(admin, bookingId, cardRowId);
  if (locked) await lockPliantCard(row.pliant_card_id);
  else await unlockPliantCard(row.pliant_card_id);
  const { error } = await admin
    .from("crm_booking_cards")
    .update({ status: locked ? "locked" : "active" })
    .eq("id", row.id)
    .eq("booking_id", bookingId);
  if (error) throw new Error("Pliant a répondu, mais le dossier n’a pas enregistré le blocage.");
  await rememberPliantCard(admin, {
    pliant_card_id: row.pliant_card_id,
    booking_id: bookingId,
    status: locked ? "locked" : "active",
  });
}

export async function terminateBookingCard(admin: Admin, bookingId: string, cardRowId: string) {
  if (!pliantConfigured()) throw new Error("Pliant n'est pas branché.");
  const row = await bookingCardRow(admin, bookingId, cardRowId);
  const { cardHeldForHotelRefund } = await import("./hotel-refund-run");
  if (await cardHeldForHotelRefund(admin, "", row.pliant_card_id).catch(() => false)) {
    throw new Error("La carte reste gelée jusqu’au remboursement.");
  }
  await terminatePliantCard(row.pliant_card_id);
  const { error } = await admin
    .from("crm_booking_cards")
    .update({ status: "terminated" })
    .eq("id", row.id)
    .eq("booking_id", bookingId);
  if (error) throw new Error("Pliant a supprimé la carte, mais le dossier la montre encore.");
}
