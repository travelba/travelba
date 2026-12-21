import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { cancelExpediaHref } from "@/lib/crm/expedia/cert";
import { cancelExpediaRooms, cancelLinkRoomId } from "@/lib/crm/expedia/cancel-rooms";
import { expediaSearchEnabled, loadExpediaConfig } from "@/lib/crm/expedia/config";
import { isAgencyExpediaProfile } from "@/lib/crm/expedia/desk";
import { readExpediaHold } from "@/lib/crm/expedia/hold";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/search-flag";
export const runtime = "nodejs";

function customerIp(request: Request) {
  const raw = (request.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "";
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(raw) || (raw.includes(":") && raw.length <= 64)) return raw;
  return "127.0.0.1";
}
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant Expedia part d’ici. */
export const preferredRegion = "cdg1";
export const maxDuration = 60;

/** Une annulation par chambre, ou toutes les chambres une par une. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!unifiedHotelSearchEnabled() || !expediaSearchEnabled()) return jsonError("Introuvable", 404);
  const body = (await request.json().catch(() => null)) as { holds?: unknown; toutes?: unknown } | null;
  const tokens = Array.isArray(body?.holds) ? body.holds.filter((item): item is string => typeof item === "string").slice(0, 8) : [];
  let secret = "";
  try {
    secret = loadExpediaConfig().sharedSecret;
  } catch {
    return jsonError("Expedia n’est pas ouvert.", 404);
  }
  const rooms = tokens.flatMap((token) => {
    const hold = readExpediaHold(token, secret);
    if (!hold || hold.kind !== "cancel" || !hold.cancelHref || !isAgencyExpediaProfile(hold.profileId)) return [];
    return [{ chambre: cancelLinkRoomId(hold.cancelHref) || hold.room || "chambre", href: hold.cancelHref }];
  });
  const selected = body?.toutes === true ? rooms : rooms.slice(0, 1);
  if (!selected.length) return jsonError("Aucune chambre à annuler.", 400);
  try {
    const result = await cancelExpediaRooms(selected, async (href) => {
      const gone = await cancelExpediaHref(href, customerIp(request));
      return { ok: gone.ok, status: gone.status ?? 0, body: gone.body };
    });
    return NextResponse.json(result);
  } catch {
    return jsonError("L’annulation n’a pas abouti.", 400);
  }
}
