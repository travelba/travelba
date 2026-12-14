import { NextResponse } from "next/server";
import { littleEmperorsWebhookAuthorized, parseLeWebhook } from "@/lib/crm/little-emperors";
import { traceLeWebhook, upsertLittleEmperorsWebhook } from "@/lib/crm/little-emperors-sync";

export const runtime = "nodejs";
export const maxDuration = 60;

const EVENTS = new Set(["hotel_booking_create", "hotel_booking_update", "hotel_booking_cancel"]);

export async function POST(request: Request) {
  if (!littleEmperorsWebhookAuthorized(request.headers)) {
    await traceLeWebhook({ event: null, leBookingId: null, result: "unauthorized" });
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    await traceLeWebhook({ event: null, leBookingId: null, result: "ignored" });
    return NextResponse.json({ error: "Corps illisible" }, { status: 400 });
  }
  const parsed = parseLeWebhook(body);
  if (!parsed || !parsed.booking || !EVENTS.has(parsed.event)) {
    await traceLeWebhook({
      event: parsed?.event || null,
      leBookingId: parsed?.booking?.id ?? null,
      result: "ignored",
    });
    return NextResponse.json({ ok: true, ignored: true });
  }
  try {
    const result = await upsertLittleEmperorsWebhook(parsed.event, parsed.booking);
    await traceLeWebhook({
      event: parsed.event,
      leBookingId: parsed.booking.id,
      result: result.outcome,
      crmBookingId: result.crm_booking_id,
    });
    return NextResponse.json({ status: "success", ...result });
  } catch (err) {
    console.error("[webhooks/little-emperors]", err instanceof Error ? err.message : "error");
    await traceLeWebhook({
      event: parsed.event,
      leBookingId: parsed.booking.id,
      result: "error",
    });
    return NextResponse.json({ error: "Traitement impossible" }, { status: 500 });
  }
}
