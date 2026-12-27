import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import { hotelLeApiBooking, type HotelAccessCustomer } from "@/lib/crm/hotel-access";
import { nightsBetween, priceStayOffer, type HotelRoomOccupancy, type HotelSearchQuery } from "@/lib/crm/hotel-search";
import { loadLittleEmperorsOffers } from "@/lib/crm/little-emperors-search";
import { saveHotelOffer } from "@/lib/crm/hotel-search-store";
import { openDirectStay, prepareDirectPayment } from "@/lib/crm/hotel-direct-run";
import { lePrimaryGuest } from "@/lib/crm/le-self-book";
import { foldHotelLabel } from "@/lib/crm/hotel-catalog";
import { issueConciergeHotelLink } from "@/lib/crm/whatsapp-access";
import {
  hotelBookCardLinkCopy,
  hotelBookCategoryChangedCopy,
  hotelBookConfirmCopy,
  hotelBookErrorCopy,
  hotelBookHandoffCopy,
  hotelBookIdempotencyKey,
  hotelBookPriceChangedCopy,
  offeredHotelPays,
  type HotelBookPending,
} from "@/lib/crm/concierge-hotel-book";
import { catalogMoney, displayRoomLabel, sameHotelRoomCategory, stayDatesLabel } from "@/lib/crm/concierge-hotel-search";

type Admin = ReturnType<typeof createServiceClient>;

export type HotelBookCustomer = HotelAccessCustomer & {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  stripe_customer_id?: string | null;
};

export type HotelBookRunResult = {
  ok: boolean;
  reply: string;
  booked: boolean;
  confirmation: string | null;
  priceChanged?: boolean;
  pending?: HotelBookPending;
};

type BookDeps = {
  admin?: Admin;
  loadOffers?: typeof loadLittleEmperorsOffers;
  saveOffer?: typeof saveHotelOffer;
  openStay?: typeof openDirectStay;
  preparePay?: typeof prepareDirectPayment;
  issueLink?: (admin: Admin, email: string | null | undefined) => Promise<string | null>;
  nowMs?: number;
};

function guestName(customer: HotelBookCustomer) {
  return `${customer.first_name || ""} ${customer.last_name || ""}`.replace(/\s+/g, " ").trim();
}

function sameRoom(offerRoom: string | null | undefined, wanted: string) {
  if (sameHotelRoomCategory(offerRoom || "", wanted)) return true;
  const a = foldHotelLabel(offerRoom || "");
  const b = foldHotelLabel(wanted);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

async function persistChosenOffer(input: {
  customerId: string;
  pending: HotelBookPending;
  rooms: HotelRoomOccupancy[];
  deps: BookDeps;
}) {
  const load = input.deps.loadOffers || loadLittleEmperorsOffers;
  const save = input.deps.saveOffer || saveHotelOffer;
  const offers = await load({
    destination: input.pending.hotelName,
    city: input.pending.city || input.pending.hotelName,
    checkIn: input.pending.checkIn,
    checkOut: input.pending.checkOut,
    rooms: input.rooms,
  });
  const priced = offers
    .map((offer) => priceStayOffer(offer))
    .filter((row): row is NonNullable<typeof row> => Boolean(row));
  const hotelHits = priced.filter((row) => foldHotelLabel(row.hotelName) === foldHotelLabel(input.pending.hotelName) || foldHotelLabel(row.hotelName).includes(foldHotelLabel(input.pending.hotelName)));
  const pool = hotelHits.length ? hotelHits : priced;
  const match =
    pool.find((row) => sameRoom(row.roomLabel, input.pending.roomLabel)) ||
    pool.find((row) => Math.round(row.sellCents / 100) === Math.round(input.pending.total));
  if (!match) return null;
  const query: HotelSearchQuery = {
    destination: input.pending.hotelName,
    city: input.pending.city || input.pending.hotelName,
    checkIn: input.pending.checkIn,
    checkOut: input.pending.checkOut,
    rooms: input.rooms,
    target: null,
  };
  const offerId = await save(input.customerId, query, nightsBetween(input.pending.checkIn, input.pending.checkOut), match);
  if (!offerId) return null;
  return { offerId, total: Math.round(match.sellCents / 100), currency: match.currency, hotel: match };
}

async function recentStay(admin: Admin, customerId: string, pending: HotelBookPending, nowMs: number) {
  const since = new Date(nowMs - 15 * 60 * 1000).toISOString();
  const { data } = await admin
    .from("crm_hotel_direct_stays")
    .select("id, phase, state, created_at, offer_id")
    .eq("customer_id", customerId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(8);
  const rows = (data || []) as {
    id: string;
    phase: string;
    state: {
      hotelName?: string;
      confirmation?: string | null;
      guests?: string[];
      reference?: string | null;
      room?: string | null;
      payMethod?: string | null;
    };
    created_at: string;
  }[];
  return (
    rows.find((row) => {
      const name = foldHotelLabel(row.state?.hotelName || "");
      return name && name === foldHotelLabel(pending.hotelName) && (row.phase === "confirmed" || row.phase === "placing" || row.phase === "confirming");
    }) || null
  );
}

export async function runConciergeHotelBook(input: {
  customer: HotelBookCustomer;
  pending: HotelBookPending;
  pay: "agency" | "card";
  rooms?: HotelRoomOccupancy[];
  deps?: BookDeps;
}): Promise<HotelBookRunResult> {
  const deps = input.deps || {};
  if (!hotelLeApiBooking(input.customer)) {
    return { ok: false, reply: hotelBookHandoffCopy("access"), booked: false, confirmation: null };
  }
  const guest = guestName(input.customer);
  if (!lePrimaryGuest(guest)) {
    return { ok: false, reply: hotelBookHandoffCopy("guest"), booked: false, confirmation: null };
  }
  const admin = deps.admin || createServiceClient();
  const nowMs = deps.nowMs ?? Date.now();
  hotelBookIdempotencyKey({
    customerId: input.customer.id,
    hotelName: input.pending.hotelName,
    roomLabel: input.pending.roomLabel,
    checkIn: input.pending.checkIn,
    checkOut: input.pending.checkOut,
    nowMs,
  });
  const already = await recentStay(admin, input.customer.id, input.pending, nowMs);
  if (already?.phase === "confirmed") {
    return {
      ok: true,
      booked: true,
      confirmation: already.state?.confirmation || null,
      reply: hotelBookConfirmCopy({
        hotelName: input.pending.hotelName,
        room: displayRoomLabel(already.state?.room || input.pending.roomLabel),
        dates: stayDatesLabel(input.pending.checkIn, input.pending.checkOut, "fr"),
        amount: catalogMoney(input.pending.total, input.pending.currency),
        confirmation: already.state?.confirmation || null,
        reference: already.state?.reference || null,
        payMethod: input.pay,
      }),
    };
  }
  if (already?.phase === "placing") {
    return {
      ok: false,
      booked: false,
      confirmation: null,
      reply: "Une réservation est déjà en cours. Réessayez dans un instant.",
    };
  }

  const rooms = input.rooms?.length ? input.rooms : [{ adults: 2, children: [] }];
  let chosen: Awaited<ReturnType<typeof persistChosenOffer>> = null;
  try {
    chosen = await persistChosenOffer({ customerId: input.customer.id, pending: input.pending, rooms, deps });
  } catch {
    chosen = null;
  }
  if (!chosen) {
    return {
      ok: false,
      booked: false,
      confirmation: null,
      reply: hotelBookErrorCopy("Cette offre n’est plus disponible."),
    };
  }
  const offerId = chosen.offerId;
  const chosenRoom = chosen.hotel.roomLabel || input.pending.roomLabel;
  const sameCategory = sameHotelRoomCategory(input.pending.roomLabel, chosenRoom);
  if (!input.pending.awaitingPriceConfirm && !sameCategory) {
    const pending: HotelBookPending = {
      ...input.pending,
      roomLabel: chosenRoom,
      total: chosen.total,
      currency: chosen.currency || input.pending.currency,
      quotedTotal: chosen.total,
      payChosen: input.pay,
      awaitingPriceConfirm: false,
      awaitingPay: true,
    };
    return {
      ok: false,
      booked: false,
      confirmation: null,
      pending,
      reply: hotelBookCategoryChangedCopy({
        previousRoom: input.pending.roomLabel,
        hotel: {
          hotelName: chosen.hotel.hotelName || input.pending.hotelName,
          city: chosen.hotel.city || input.pending.city,
          roomLabel: chosenRoom,
          total: chosen.total,
          currency: chosen.currency || input.pending.currency,
          benefits: chosen.hotel.benefits || input.pending.benefits,
          cancellation: chosen.hotel.cancellation || input.pending.cancellation,
        },
        checkIn: input.pending.checkIn,
        checkOut: input.pending.checkOut,
        methods: offeredHotelPays({ api: true, currency: pending.currency }),
      }),
    };
  }
  if (
    !input.pending.awaitingPriceConfirm &&
    sameCategory &&
    Math.round(chosen.total) !== Math.round(input.pending.total)
  ) {
    const pending: HotelBookPending = {
      ...input.pending,
      total: chosen.total,
      currency: chosen.currency || input.pending.currency,
      quotedTotal: input.pending.quotedTotal ?? input.pending.total,
      payChosen: input.pay,
      awaitingPriceConfirm: true,
      awaitingPay: true,
    };
    return {
      ok: false,
      booked: false,
      confirmation: null,
      priceChanged: true,
      pending,
      reply: hotelBookPriceChangedCopy({
        hotel: {
          hotelName: chosen.hotel.hotelName || input.pending.hotelName,
          city: chosen.hotel.city || input.pending.city,
          roomLabel: chosen.hotel.roomLabel || input.pending.roomLabel,
          total: chosen.total,
          currency: chosen.currency || input.pending.currency,
          benefits: chosen.hotel.benefits || input.pending.benefits,
          cancellation: chosen.hotel.cancellation || input.pending.cancellation,
        },
        checkIn: input.pending.checkIn,
        checkOut: input.pending.checkOut,
        previousTotal: input.pending.total,
        methods: offeredHotelPays({ api: true, currency: pending.currency }),
        payChosen: input.pay,
      }),
    };
  }

  if (input.pay === "card") {
    const prepare = deps.preparePay || prepareDirectPayment;
    try {
      await prepare({
        customer: {
          ...input.customer,
          email: input.customer.email || "",
          first_name: input.customer.first_name || null,
          last_name: input.customer.last_name || null,
          stripe_customer_id: input.customer.stripe_customer_id || null,
        },
        offerId,
      });
    } catch {
      /* le lien de l’espace reste le parcours carte */
    }
    const issue = deps.issueLink || ((db, email) => issueConciergeHotelLink(db, email));
    const url = await issue(admin, input.customer.email).catch(() => null);
    return { ok: true, booked: false, confirmation: null, reply: hotelBookCardLinkCopy(url) };
  }

  const open = deps.openStay || openDirectStay;
  try {
    const opened = await open({
      customer: input.customer,
      offerId,
      guests: [guest],
      payMethod: "agency",
    });
    if (!opened.ok) {
      return { ok: false, booked: false, confirmation: null, reply: hotelBookErrorCopy(opened.message) };
    }
    if ("widgetUrl" in opened) {
      return { ok: false, booked: false, confirmation: null, reply: hotelBookErrorCopy("La réservation n’a pas abouti.") };
    }
    return {
      ok: true,
      booked: true,
      confirmation: opened.view.confirmation,
      reply: hotelBookConfirmCopy({
        hotelName: opened.view.hotelName || input.pending.hotelName,
        room: displayRoomLabel(opened.view.room || input.pending.roomLabel),
        dates: stayDatesLabel(input.pending.checkIn, input.pending.checkOut, "fr"),
        amount: catalogMoney(input.pending.total, input.pending.currency),
        confirmation: opened.view.confirmation,
        reference: opened.view.dossier,
        payMethod: "agency",
      }),
    };
  } catch {
    return { ok: false, booked: false, confirmation: null, reply: hotelBookErrorCopy("La réservation n’a pas abouti.") };
  }
}
