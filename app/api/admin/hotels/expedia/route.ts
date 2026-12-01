import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { bookFromPriceCheck, cancelExpediaHref, cancelItineraryByEmail } from "@/lib/crm/expedia/cert";
import { loadExpediaConfig } from "@/lib/crm/expedia/config";
import { expediaTestRecipient, readExpediaHold, signExpediaHold } from "@/lib/crm/expedia/hold";
import { expediaProfile, type ExpediaProfileId } from "@/lib/crm/expedia/profiles";
import { Resend } from "resend";

export const runtime = "nodejs";
export const maxDuration = 60;

const PROFILES = new Set<ExpediaProfileId>(["616818", "616819", "616820", "616821", "616822"]);

function customerIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "";
  return forwarded.split(",")[0]?.trim() || "203.0.113.10";
}

function voucherHtml(input: { hotel: string; itineraryId: string; total: string; currency: string; cancellation: string; checkIn: string; checkOut: string }) {
  return `<!doctype html><html lang="fr"><body style="font-family:Helvetica,Arial,sans-serif;color:#0B192C">
  <p>Votre réservation de test Expedia est confirmée.</p>
  <p><strong>${input.hotel}</strong><br>${input.checkIn} → ${input.checkOut}</p>
  <p>Itinerary ID ${input.itineraryId}<br>${input.total} ${input.currency}</p>
  <p>${input.cancellation || "Conditions d’annulation sur la confirmation."}</p>
  <p>Travel Business Agency — reservations@travelba.fr</p>
  </body></html>`;
}

export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const config = loadExpediaConfig();
  if (config.environment !== "test" || !config.baseUrl.includes("test.ean.com")) {
    return jsonError("Réservation Expedia réservée à test.ean.com.", 403);
  }
  const ip = customerIp(request);
  const body = await request.json().catch(() => null);
  const action = body && typeof body === "object" ? String((body as { action?: string }).action || "") : "";
  if (action === "annuler_id") {
    const itineraryId = body && typeof body === "object" ? String((body as { itineraryId?: string }).itineraryId || "") : "";
    const email = expediaTestRecipient(body && typeof body === "object" ? String((body as { email?: string }).email || "") : "");
    if (!email) return jsonError("Adresse hors agence.", 400);
    const gone = await cancelItineraryByEmail({ itineraryId, email, customerIp: ip });
    if (!gone.ok) return jsonError(gone.reason || "L’annulation n’a pas abouti.", 502);
    return NextResponse.json(gone);
  }
  const token = body && typeof body === "object" ? String((body as { hold?: string }).hold || "") : "";
  const hold = readExpediaHold(token, config.sharedSecret);
  if (!hold) return jsonError("Ce tarif a expiré. Relancez la recherche.", 400);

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
  const profileId = (PROFILES.has(hold.profileId) ? hold.profileId : "616819") as ExpediaProfileId;
  const profile = expediaProfile(profileId);
  const staffMail = expediaTestRecipient(auth.user.email || "");
  const email = staffMail || "reservations@travelba.fr";
  const booked = await bookFromPriceCheck({
    priceCheck: hold.priceCheck,
    profile,
    customerIp: ip,
    givenName: given.slice(0, 40),
    familyName: family.slice(0, 40),
    email,
  });
  if (!booked.ok || !booked.itineraryId) return jsonError(booked.reason || "La réservation n’a pas abouti.", 502);
  const cancel = booked.cancelHref
    ? signExpediaHold(
        {
          kind: "cancel",
          cancelHref: booked.cancelHref,
          profileId,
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
  const html = voucherHtml({
    hotel: hold.hotel,
    itineraryId: booked.itineraryId,
    total: hold.total,
    currency: hold.currency,
    cancellation: booked.cancellation || hold.cancellation,
    checkIn: hold.checkIn,
    checkOut: hold.checkOut,
  });
  let emailSent = false;
  const apiKey = (process.env.RESEND_API_KEY || "").trim();
  const from = (process.env.CONTACT_FROM_EMAIL || "reservations@travelba.fr").trim();
  if (apiKey && expediaTestRecipient(email)) {
    try {
      const resend = new Resend(apiKey);
      const sent = await resend.emails.send({
        from: `Travel BA <${from}>`,
        to: [email],
        subject: `Confirmation de test — ${hold.hotel} — ${booked.itineraryId}`,
        html,
      });
      emailSent = !sent.error;
    } catch {
      emailSent = false;
    }
  }
  return NextResponse.json({
    ok: true,
    itineraryId: booked.itineraryId,
    hotel: hold.hotel,
    total: hold.total,
    currency: hold.currency,
    cancellation: booked.cancellation || hold.cancellation,
    checkIn: hold.checkIn,
    checkOut: hold.checkOut,
    email,
    emailSent,
    annuler: cancel,
    voucherHtml: html,
  });
}
