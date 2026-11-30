import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { parisTodayIso } from "@/lib/crm/dates";
import { citeHotelRates } from "@/lib/crm/hotel-quote";
import { parseHotelSearchQuery } from "@/lib/crm/hotel-search";

export const runtime = "nodejs";
export const maxDuration = 60;

function customerIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "";
  return forwarded.split(",")[0]?.trim() || null;
}

/** Lecture seule : prix renvoyé par chaque API, et le montant que le CRM en garde. */
export async function POST(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  const parsed = parseHotelSearchQuery(body, parisTodayIso());
  if (!parsed.ok) return jsonError(parsed.message, 400);
  const quote = await citeHotelRates({
    destination: parsed.query.destination,
    checkIn: parsed.query.checkIn,
    checkOut: parsed.query.checkOut,
    rooms: parsed.query.rooms,
    customerIp: customerIp(request),
    supabase: auth.supabase,
  });
  return NextResponse.json(quote);
}
