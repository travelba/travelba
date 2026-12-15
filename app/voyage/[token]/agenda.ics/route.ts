import { NextResponse } from "next/server";
import { calendarHttpResponse } from "@/lib/crm/calendar-http";
import { loadVoyagePage } from "@/lib/crm/voyage-share-load";
import type { CrmBooking } from "@/lib/crm/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const { token } = await ctx.params;
  const page = await loadVoyagePage(decodeURIComponent(token));
  if (page.kind !== "open") return new NextResponse("Introuvable", { status: 404 });
  const itemId = new URL(request.url).searchParams.get("item_id");
  return calendarHttpResponse({
    request,
    booking: page.lecture.booking as CrmBooking,
    items: page.lecture.items,
    itemId,
  });
}
