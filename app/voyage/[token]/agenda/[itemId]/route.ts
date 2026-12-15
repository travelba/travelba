import { NextResponse } from "next/server";
import { calendarHttpResponse } from "@/lib/crm/calendar-http";
import { calendarItemIdFromSegment } from "@/lib/crm/calendar-ics";
import { loadVoyagePage } from "@/lib/crm/voyage-share-load";
import type { CrmBooking } from "@/lib/crm/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ token: string; itemId: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const { token, itemId: segment } = await ctx.params;
  const itemId = calendarItemIdFromSegment(segment);
  if (!itemId) return new NextResponse("Introuvable", { status: 404 });
  const page = await loadVoyagePage(decodeURIComponent(token));
  if (page.kind !== "open") return new NextResponse("Introuvable", { status: 404 });
  if (!page.lecture.items.some((row) => row.id === itemId)) return new NextResponse("Introuvable", { status: 404 });
  return calendarHttpResponse({
    request,
    booking: page.lecture.booking as CrmBooking,
    items: page.lecture.items,
    itemId,
  });
}
