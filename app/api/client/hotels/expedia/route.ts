import { NextResponse } from "next/server";
import { jsonError, requireCustomer } from "@/lib/crm/auth";
import { bookFromPriceCheck, cancelExpediaHref } from "@/lib/crm/expedia/cert";
import { loadExpediaConfig } from "@/lib/crm/expedia/config";
import { deliverExpediaConfirmation, expediaConfirmationRecipient, planExpediaConfirmation } from "@/lib/crm/expedia/confirmation-mail";
import { confirmationHtml, expediaGuestPhone, stayFacts } from "@/lib/crm/expedia/facts";
import { readExpediaHold, signExpediaHold } from "@/lib/crm/expedia/hold";
import { expediaProfile, type ExpediaProfileId } from "@/lib/crm/expedia/profiles";
import { hotelBookingEnabled } from "@/lib/crm/hotel-access";

export const runtime = "nodejs";
export const maxDuration = 60;

const CLIENT_PROFILES = new Set<ExpediaProfileId>(["616821", "616822"]);

function customerIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "";
  return forwarded.split(",")[0]?.trim() || "203.0.113.10";
}

function centsOf(value: string | undefined) {
  if (!value) return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
}

/** Réservation Expedia de test pour le voyageur. Carte d’essai côté serveur, jamais saisie. */
export async function POST(request: Request) {
  const auth = await requireCustomer();
  if (auth instanceof NextResponse) return auth;
  if (!hotelBookingEnabled(auth.customer)) return jsonError("Introuvable", 404);
  const config = loadExpediaConfig();
  if (config.environment !== "test" || !config.baseUrl.includes("test.ean.com")) {
    return jsonError("La réservation de test n’est pas ouverte ici.", 403);
  }
  const body = await request.json().catch(() => null);
  const action = body && typeof body === "object" ? String((body as { action?: string }).action || "") : "";
  const token = body && typeof body === "object" ? String((body as { hold?: string }).hold || "") : "";
  const hold = readExpediaHold(token, config.sharedSecret);
  if (!hold || !CLIENT_PROFILES.has(hold.profileId)) return jsonError("Ce tarif a expiré. Relancez la recherche.", 400);
  const ip = customerIp(request);

  if (action === "annuler") {
    if (hold.kind !== "cancel" || !hold.cancelHref) return jsonError("Cette réservation ne s’annule pas d’ici.", 400);
    const gone = await cancelExpediaHref(hold.cancelHref, ip);
    if (!gone.ok) return jsonError("L’annulation n’a pas abouti.", 502);
    return NextResponse.json({ ok: true, itineraryId: hold.itineraryId || null, statut: "annulé" });
  }

  if (hold.kind !== "book" || !hold.priceCheck) return jsonError("Ce tarif a expiré. Relancez la recherche.", 400);
  const given = body && typeof body === "object" ? String((body as { prenom?: string }).prenom || "").trim() : "";
  const family = body && typeof body === "object" ? String((body as { nom?: string }).nom || "").trim() : "";
  if (given.length < 2 || family.length < 2) return jsonError("Indiquez le prénom et le nom du voyageur.", 400);
  const profile = expediaProfile(hold.profileId);
  const typed = body && typeof body === "object" ? String((body as { email?: string }).email || "") : "";
  const email = expediaConfirmationRecipient(typed, auth.user.email || "");
  if (!email) return jsonError("Indiquez l’e-mail du voyageur.", 400);
  const row = body && typeof body === "object" ? (body as { telephone?: string; pays?: string; codePostal?: string }) : {};
  const pays = /^[A-Za-z]{2}$/.test(row.pays || "") ? String(row.pays).toUpperCase() : "";
  const codePostal = String(row.codePostal || "").trim();
  const phone = expediaGuestPhone(String(row.telephone || ""), pays || "FR");
  if (!phone) return jsonError("Indiquez le téléphone du voyageur.", 400);
  if (!pays) return jsonError("Indiquez le pays du voyageur.", 400);
  if (codePostal.length < 4 || codePostal.length > 12) return jsonError("Indiquez le code postal du payeur.", 400);
  const booked = await bookFromPriceCheck({
    priceCheck: hold.priceCheck,
    profile,
    customerIp: ip,
    givenName: given.slice(0, 40),
    familyName: family.slice(0, 40),
    email,
    phone,
    country: pays,
    postal: codePostal,
    total: hold.total,
    currency: hold.currency,
    checkIn: hold.checkIn,
    checkOut: hold.checkOut,
  });
  if (!booked.ok || !booked.itineraryId) return jsonError(booked.reason || "La réservation n’a pas abouti.", 502);
  const cancel = booked.cancelHref
    ? signExpediaHold(
        {
          kind: "cancel",
          cancelHref: booked.cancelHref,
          profileId: hold.profileId,
          hotel: hold.hotel,
          room: hold.room,
          total: hold.total,
          currency: hold.currency,
          checkIn: hold.checkIn,
          checkOut: hold.checkOut,
          cancellation: booked.cancellation || hold.cancellation,
          itineraryId: booked.itineraryId,
        },
        config.sharedSecret
      )
    : null;
  const mail = await deliverExpediaConfirmation({
    plan: planExpediaConfirmation({ travellerEmail: email, accountEmail: auth.user.email || "" }),
    subject: `Confirmation de test — ${hold.hotel} — ${booked.itineraryId}`,
    html: confirmationHtml({
      ...stayFacts({
        total: hold.total,
        currency: hold.currency,
        baseCents: centsOf(hold.base),
        taxesCents: centsOf(hold.taxes),
        salesTaxCents: hold.salesTax ? centsOf(hold.salesTax) : null,
        dueCents: centsOf(hold.due),
        bed: hold.bed,
        checkIn: hold.arrival,
        packaged: hold.packaged,
        merchant: hold.merchant || "property",
        cancellation: booked.cancellation || hold.cancellation,
      }),
      hotel: hold.hotel,
      room: hold.room,
      checkInDate: hold.checkIn,
      checkOut: hold.checkOut,
      itineraryId: booked.itineraryId,
    }),
  });
  return NextResponse.json({
    ok: true,
    itineraryId: booked.itineraryId,
    hotel: hold.hotel,
    total: hold.total,
    currency: hold.currency,
    cancellation: booked.cancellation || hold.cancellation,
    checkIn: hold.checkIn,
    checkOut: hold.checkOut,
    email: mail.email,
    emailSent: mail.emailSent,
    emailMotif: mail.motif,
    annuler: cancel,
  });
}
