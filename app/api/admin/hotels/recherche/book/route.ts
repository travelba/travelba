import { NextResponse } from "next/server";
import { toAuditRow } from "@/lib/crm/audit-events";
import { requireStaff } from "@/lib/crm/auth";
import { bookRatehawkReservation } from "@/lib/crm/hotel-providers/ratehawk-reserve";
import { RatehawkConfigError } from "@/lib/crm/ratehawk/config";
import { ratehawkJson, requestIp } from "@/lib/crm/ratehawk/http";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 120;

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
  } | null;
  const dossier = body?.dossier?.trim() || "";
  if (!body?.jeton || dossier.length < 2) return ratehawkJson({ error: "Indiquez le tarif et la référence du dossier." }, 400);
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
    });
    if ("partner_order_id" in result && result.partner_order_id) {
      const db = createServiceClient();
      await db.from("crm_audit_events").insert(
        toAuditRow({
          actorKind: "human",
          actorId: auth.user.id,
          action: "ratehawk_reserver",
          summary: `Réservation RateHawk lancée. Commande ${result.partner_order_id}. Dossier ${dossier}.`,
          detail: { partner_order_id: result.partner_order_id, dossier, statut: result.status },
        })
      );
    }
    if (!result.ok && result.status !== "price_increase") return ratehawkJson(result, 409);
    return ratehawkJson(result);
  } catch (caught) {
    const message = caught instanceof RatehawkConfigError ? caught.message : "La réservation a échoué.";
    return ratehawkJson({ error: message }, 502);
  }
}
