import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { bookFromPriceCheck, cancelExpediaHref, cancelItineraryByEmail } from "@/lib/crm/expedia/cert";
import { loadExpediaConfig } from "@/lib/crm/expedia/config";
import { deliverExpediaConfirmation, expediaConfirmationRecipient, planExpediaConfirmation } from "@/lib/crm/expedia/confirmation-mail";
import { confirmationHtml, expediaGuestPhone, stayFacts } from "@/lib/crm/expedia/facts";
import { expediaTestRecipient, readExpediaHold, signExpediaHold } from "@/lib/crm/expedia/hold";
import { agentMayBook, expediaProfile } from "@/lib/crm/expedia/profiles";

export const runtime = "nodejs";
export const maxDuration = 60;

function customerIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "";
  return forwarded.split(",")[0]?.trim() || "203.0.113.10";
}

function centsOf(value: string | undefined) {
  if (!value) return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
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
  if (!agentMayBook(hold.profileId)) {
    return jsonError("Ce profil est réservé au site et à l’application. L’agence ne réserve pas dessus.", 403);
  }
  const accepted = body && typeof body === "object" && (body as { conditionsAgents?: unknown }).conditionsAgents === true;
  if (!accepted) return jsonError("Acceptez les conditions agents avant de réserver.", 400);
  const profileId = hold.profileId;
  const profile = expediaProfile(profileId);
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
  const html = confirmationHtml({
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
      merchant: hold.merchant || (profileId === "616820" ? "supplier" : "property"),
      cancellation: booked.cancellation || hold.cancellation,
    }),
    hotel: hold.hotel,
    room: hold.room,
    checkInDate: hold.checkIn,
    checkOut: hold.checkOut,
    itineraryId: booked.itineraryId,
  });
  const dossierRef = body && typeof body === "object" ? String((body as { dossier?: string }).dossier || "").trim() : "";
  let transport: { reference: string; euros: number } | null = null;
  if (/^TB-\d{4}-\d{4}$/.test(dossierRef)) {
    const found = await auth.supabase.from("crm_bookings").select("id").eq("reference", dossierRef).maybeSingle();
    const bookingId = found.data && typeof found.data === "object" ? String((found.data as { id?: string }).id || "") : "";
    if (bookingId) {
      const items = await auth.supabase.from("crm_booking_items").select("kind, amount").eq("booking_id", bookingId);
      const kinds = new Set(["flight", "rail", "transfer", "car"]);
      const euros = ((items.data || []) as Array<{ kind?: string; amount?: number }>).reduce((sum, item) => {
        const amount = Number(item.amount);
        return item.kind && kinds.has(item.kind) && Number.isFinite(amount) ? sum + amount : sum;
      }, 0);
      transport = { reference: dossierRef, euros };
    }
  }
  const mail = await deliverExpediaConfirmation({
    plan: planExpediaConfirmation({ travellerEmail: email, accountEmail: auth.user.email || "" }),
    subject: `Confirmation de test — ${hold.hotel} — ${booked.itineraryId}`,
    html,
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
    voucherHtml: html,
    dossier: transport?.reference || null,
    transportEuros: transport?.euros ?? null,
    totalAvecTransport: transport ? Number(hold.total) + transport.euros : null,
  });
}
