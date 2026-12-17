import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { EXPEDIA_PROFILES, type ExpediaProfileId } from "@/lib/crm/expedia/profiles";
import { GRAND_TRAFALGAR_ID, runProfileBookCycle, runTwoRoomCycle, shopProfilePrice } from "@/lib/crm/expedia/cert";
import { loadExpediaConfig } from "@/lib/crm/expedia/config";

export const runtime = "nodejs";
export const maxDuration = 300;

const IDS = Object.keys(EXPEDIA_PROFILES) as ExpediaProfileId[];

function channels(id: ExpediaProfileId) {
  if (id === "616821" || id === "616822") return ["website", "mobile_web", "mobile_app"] as const;
  return ["agent_tool"] as const;
}

function shopCents(total: string | null) {
  if (!total) return null;
  const cents = Math.round(Number(total) * 100);
  return Number.isFinite(cents) ? cents : null;
}

export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const config = loadExpediaConfig();
  if (config.environment !== "test" || !config.baseUrl.includes("test.ean.com")) {
    return jsonError("Certification réservée à test.ean.com.", 403);
  }
  const body = await request.json().catch(() => null);
  const action = body && typeof body === "object" ? (body as { action?: string }).action : "";
  const ip = (request.headers.get("x-forwarded-for") || "203.0.113.10").split(",")[0]?.trim() || "203.0.113.10";
  if (action === "prices") {
    const only = body && typeof body === "object" ? String((body as { profile?: string }).profile || "") : "";
    const selected = only && IDS.includes(only as ExpediaProfileId) ? [only as ExpediaProfileId] : IDS;
    const rows = [];
    for (const id of selected) {
      const profile = EXPEDIA_PROFILES[id];
      const environments = profile.salesEnvironments;
      for (const salesChannel of channels(id)) {
        for (const salesEnvironment of environments) {
          try {
            const shop = await shopProfilePrice({
              profile,
              propertyId: GRAND_TRAFALGAR_ID,
              checkIn: "2027-01-15",
              checkOut: "2027-01-17",
              customerIp: ip,
              salesChannel,
              salesEnvironment,
            });
            rows.push({
              profile: id,
              code: profile.code,
              channel: salesChannel,
              environment: salesEnvironment,
              pending: profile.pending,
              total: shop.best?.text || null,
              currency: shop.best?.currency || null,
              member: shop.best?.member || false,
              mobile: shop.best?.mobile || false,
              package: shop.best?.packaged || false,
              refundable: shop.best?.refundable || false,
              dueAtProperty: shop.best?.due || null,
              status: shop.exchange.status,
            });
          } catch (err) {
            rows.push({
              profile: id,
              code: profile.code,
              channel: salesChannel,
              environment: salesEnvironment,
              pending: profile.pending,
              total: null,
              error: err instanceof Error ? err.message : "error",
            });
          }
        }
      }
    }
    return NextResponse.json({ propertyId: GRAND_TRAFALGAR_ID, stay: "2027-01-15/2027-01-17", rows });
  }
  if (action === "chambres" || action === "tr6") {
    const cycle = await runTwoRoomCycle({
      customerIp: ip,
      checkIn: "2027-01-15",
      checkOut: "2027-01-17",
      profileId: action === "tr6" ? "616818" : "616819",
    });
    return NextResponse.json(cycle);
  }
  if (action === "book") {
    const id = body && typeof body === "object" ? String((body as { profile?: string }).profile || "") : "";
    if (!IDS.includes(id as ExpediaProfileId)) return jsonError("Profil inconnu.", 400);
    const typed = body && typeof body === "object" ? String((body as { email?: string }).email || "") : "";
    const cycle = await runProfileBookCycle({
      profileId: id as ExpediaProfileId,
      customerIp: ip,
      checkIn: "2027-01-15",
      checkOut: "2027-01-17",
      email: typed.includes("@") ? typed : "benjamin@travelba.fr",
    });
    if (cycle.itineraryId) {
      await auth.supabase.from("crm_expedia_itineraries").insert({
        profile_id: cycle.profileId,
        property_id: GRAND_TRAFALGAR_ID,
        affiliate_reference: cycle.affiliate,
        itinerary_id: cycle.itineraryId,
        status: cycle.cancelled ? "cancelled" : "booked",
        check_in: "2027-01-15",
        check_out: "2027-01-17",
        currency: cycle.currency,
        total_cents: shopCents(cycle.total),
        test_header: EXPEDIA_PROFILES[id as ExpediaProfileId].paymentType === "customer_card" ? "complete_payment_session" : "standard",
      });
    }
    return NextResponse.json(cycle);
  }
  return jsonError("Action inconnue.", 400);
}
