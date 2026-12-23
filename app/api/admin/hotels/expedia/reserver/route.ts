import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { agencyBookingAllowed } from "@/lib/crm/expedia/agency";
import { isAgencyExpediaProfile } from "@/lib/crm/expedia/desk";
import { expediaConfirmationHtml, expediaConfirmationSubject, type ExpediaConfirmationModel } from "@/lib/crm/expedia/confirmation";
import { notifyExpediaConfirmation } from "@/lib/crm/expedia/confirmation-mail";
import { bookFromPriceCheck } from "@/lib/crm/expedia/cert";
import { expediaSearchEnabled, loadExpediaConfig } from "@/lib/crm/expedia/config";
import { expediaTestRecipient, readExpediaHold, signExpediaHold } from "@/lib/crm/expedia/hold";
import { guestsForExpediaBooking } from "@/lib/crm/expedia/occupancy";
import { parseExpediaRapidPhone } from "@/lib/crm/expedia/phone";
import { cancelLinkRoomId } from "@/lib/crm/expedia/cancel-rooms";
import { combinePackageTotal, transportTotalFromItems } from "@/lib/crm/expedia/quote";
import { EXPEDIA_PROFILES } from "@/lib/crm/expedia/profiles";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/search-flag";
import { itemSellingAmount } from "@/lib/crm/bookings";
import { createClient } from "@/lib/supabase/server";

function customerIp(request: Request) {
  const raw = (request.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "";
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(raw) || (raw.includes(":") && raw.length <= 64)) return raw;
  return "127.0.0.1";
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant Expedia part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 60;

async function dossierTransport(reference: string, currency: string) {
  const ref = reference.trim();
  if (ref.length < 2 || ref.length > 40) return null;
  const supabase = await createClient();
  const booking = await supabase.from("crm_bookings").select("id").eq("reference", ref).maybeSingle();
  const id = (booking.data as { id?: string } | null)?.id;
  if (!id) return null;
  const items = await supabase.from("crm_booking_items").select("kind, amount, currency, details, lifecycle").eq("booking_id", id);
  if (items.error) return null;
  return transportTotalFromItems(
    (items.data || []) as Array<{ kind?: string; amount?: number | null; currency?: string | null; details?: Record<string, unknown> | null; lifecycle?: string | null }>,
    currency,
    itemSellingAmount
  );
}

/** Réservation Expedia agence. Profils B2B seulement, cases exigées, test.ean.com seulement. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!unifiedHotelSearchEnabled() || !expediaSearchEnabled()) return jsonError("Introuvable", 404);

  const body = (await request.json().catch(() => null)) as {
    hold?: unknown;
    agentTerms?: unknown;
    packageAccepted?: unknown;
    prenom?: unknown;
    nom?: unknown;
    chambres?: unknown;
    telephone?: unknown;
    email?: unknown;
    dossier?: unknown;
  } | null;
  let secret = "";
  try {
    secret = loadExpediaConfig().sharedSecret;
  } catch {
    return jsonError("Expedia n’est pas ouvert.", 404);
  }
  const hold = readExpediaHold(typeof body?.hold === "string" ? body.hold : "", secret);
  if (!hold || hold.kind !== "book" || !hold.priceCheck || !hold.desk || !isAgencyExpediaProfile(hold.profileId)) {
    return jsonError("Ce tarif n’est plus réservable.", 400);
  }
  const profile = EXPEDIA_PROFILES[hold.profileId];
  if (profile.paymentType !== "virtual_card" || profile.audience !== "agent") {
    return jsonError("Ce profil n’est pas ouvert pour l’agence.", 400);
  }
  const packageRate = Boolean(hold.packageRate || hold.desk.packageRate);
  const gate = agencyBookingAllowed({
    profileId: hold.profileId,
    packageRate,
    agentTerms: body?.agentTerms === true,
    packageAccepted: body?.packageAccepted === true,
  });
  if (!gate.ok) return jsonError(gate.message, 400);
  const listed = Array.isArray(body?.chambres) ? body.chambres : [{ prenom: body?.prenom, nom: body?.nom }];
  const guests = guestsForExpediaBooking(hold.occupancy, listed);
  if (!guests.ok) return jsonError(guests.message, 400);
  const phone = parseExpediaRapidPhone(typeof body?.telephone === "string" ? body.telephone : "");
  const email = expediaTestRecipient(typeof body?.email === "string" ? body.email : "");
  if (!phone) return jsonError("Indiquez le téléphone du voyageur.", 400);
  if (!email) return jsonError("L’e-mail de confirmation doit être une adresse de l’agence.", 400);

  let booked: Awaited<ReturnType<typeof bookFromPriceCheck>>;
  try {
    booked = await bookFromPriceCheck({
      priceCheck: hold.priceCheck,
      profile,
      customerIp: customerIp(request),
      rooms: guests.rooms,
      email,
      phone,
    });
  } catch {
    return jsonError("La réservation Expedia n’est pas ouverte.", 404);
  }
  if (!booked.ok) return jsonError(booked.reason || "La réservation n’a pas abouti.", 400);
  if (!booked.itineraryId) return jsonError("La réservation n’a pas abouti.", 400);

  const rooms = booked.cancelLinks.flatMap((link, index) => {
    const chambre = cancelLinkRoomId(link.href) || `chambre-${index + 1}`;
    const token = signExpediaHold(
      {
        kind: "cancel",
        cancelHref: link.href,
        profileId: hold.profileId,
        hotel: hold.hotel,
        room: chambre,
        total: hold.total,
        currency: hold.currency,
        checkIn: hold.checkIn,
        checkOut: hold.checkOut,
        cancellation: booked.cancellation || hold.cancellation,
        itineraryId: booked.itineraryId || undefined,
      },
      secret
    );
    return token ? [{ chambre, hold: token }] : [];
  });
  const transport = packageRate && typeof body?.dossier === "string" ? await dossierTransport(body.dossier, hold.desk.currency) : null;
  const confirmation: ExpediaConfirmationModel = {
    itineraryId: booked.itineraryId,
    hotel: hold.hotel,
    room: hold.room,
    bed: hold.bedDescription || null,
    checkIn: hold.checkIn,
    checkOut: hold.checkOut,
    desk: { ...hold.desk, packageRate },
    transport,
    rooms,
    occupancy: hold.occupancy,
  };
  const combined = combinePackageTotal({ value: confirmation.desk.totalText, currency: confirmation.desk.currency }, transport);
  const emailSubject = expediaConfirmationSubject(confirmation.hotel, confirmation.itineraryId);
  const emailHtml = expediaConfirmationHtml(confirmation);
  let emailSent = false;
  let emailError: string | null = "L’e-mail n’a pas été envoyé.";
  try {
    const mail = await notifyExpediaConfirmation({ email, subject: emailSubject, html: emailHtml });
    emailSent = mail.emailSent;
    emailError = mail.emailError;
  } catch {
    emailSent = false;
    emailError = "L’e-mail n’a pas été envoyé.";
  }
  const avertissement =
    rooms.length < guests.rooms.length ? "Expedia n’a pas renvoyé un lien d’annulation pour chaque chambre." : null;
  return NextResponse.json({
    confirmation,
    totalCombine: combined?.total || null,
    emailSubject,
    emailHtml,
    emailSent,
    emailError,
    avertissement,
    chambresReservees: guests.rooms.length,
    liensAnnulation: rooms.length,
  });
}
