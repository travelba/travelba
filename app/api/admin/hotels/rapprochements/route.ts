import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/unified-search";
import { decideProposedLink } from "@/lib/crm/hotel-providers/review-store";

export const runtime = "nodejs";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";

/** Confirme ou rejette un lien `proposed`. Coupé avec la recherche unifiée. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!unifiedHotelSearchEnabled()) return jsonError("Introuvable", 404);

  const body = (await request.json().catch(() => null)) as { id?: unknown; decision?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  const result = await decideProposedLink({ id, decision: body?.decision, staffId: auth.staff.id });
  if (!result.ok) return jsonError(result.message, result.http);
  return NextResponse.json({ ok: true, status: result.status });
}
