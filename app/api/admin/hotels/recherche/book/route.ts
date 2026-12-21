import { NextResponse } from "next/server";
import { toAuditRow } from "@/lib/crm/audit-events";
import { requireStaff } from "@/lib/crm/auth";
import { bookRatehawkReservation } from "@/lib/crm/hotel-providers/ratehawk-reserve";
import { RatehawkConfigError } from "@/lib/crm/ratehawk/config";
import { ratehawkJson, requestIp } from "@/lib/crm/ratehawk/http";
import { readAgencyCard, readPaymentMode, RH_3DS_COOKIE, rh3dsCookieOptions } from "@/lib/crm/ratehawk/three-ds";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 120;

const BOOKING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** L’identifiant du dossier déjà ouvert, par identifiant ou par référence. */
async function linkedBookingId(supabase: Awaited<ReturnType<typeof createClient>>, dossier: string) {
  const ref = dossier.trim();
  if (ref.length < 2) return null;
  const found = await supabase
    .from("crm_bookings")
    .select("id")
    .eq(BOOKING_ID.test(ref) ? "id" : "reference", ref)
    .maybeSingle();
  const id = (found.data as { id?: string } | null)?.id;
  return id || null;
}

/** Réservation RateHawk. Le même tarif et le même dossier ne partent pas deux fois. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const body = (await request.json().catch(() => null)) as {
    jeton?: string;
    dossier?: string;
    prenom?: string;
    nom?: string;
    telephone?: string;
    prixAccepte?: boolean;
    partnerOrderId?: string;
    paiement?: string;
    carte?: unknown;
  } | null;
  const dossier = body?.dossier?.trim() || "";
  if (!body?.jeton || dossier.length < 2) return ratehawkJson({ error: "Indiquez le tarif et la référence du dossier." }, 400);
  const paiement = readPaymentMode(body.paiement);
  try {
    const result = await bookRatehawkReservation({
      jeton: body.jeton,
      dossier,
      prenom: body.prenom || "",
      nom: body.nom || "",
      telephone: body.telephone || "",
      prixAccepte: Boolean(body.prixAccepte),
      partnerOrderId: body.partnerOrderId,
      userIp: requestIp(request),
      paiement,
      carte: paiement === "now" ? readAgencyCard(body.carte) : null,
    }, auth.supabase);
    let bookingId: string | null = null;
    if ("partner_order_id" in result && result.partner_order_id) {
      await auth.supabase.from("crm_audit_events").insert(
        toAuditRow({
          actorKind: "human",
          actorId: auth.user.id,
          action: "ratehawk_reserver",
          summary: `Réservation RateHawk lancée. Commande ${result.partner_order_id}. Dossier ${dossier}.`,
          detail: { partner_order_id: result.partner_order_id, dossier, statut: result.status },
        })
      );
      bookingId = await linkedBookingId(auth.supabase, dossier);
    }
    const payload = bookingId ? { ...result, booking_id: bookingId, bookingId } : result;
    const status = !result.ok && result.status !== "price_increase" ? 409 : 200;
    const response = ratehawkJson(payload, status);
    if ("three_ds" in result && result.three_ds && "partner_order_id" in result && result.partner_order_id) {
      response.cookies.set(RH_3DS_COOKIE, result.partner_order_id, rh3dsCookieOptions());
    }
    return response;
  } catch (caught) {
    const message = caught instanceof RatehawkConfigError ? caught.message : "La réservation a échoué.";
    return ratehawkJson({ error: message }, 502);
  }
}
