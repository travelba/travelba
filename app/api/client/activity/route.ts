import { NextResponse } from "next/server";
import { after } from "next/server";
import { requireCustomer } from "@/lib/crm/auth";
import { activityDevice } from "@/lib/crm/activity-story";
import {
  cleanClientPath,
  clientPathSummary,
  openedStaySummary,
  recordCustomerActivity,
  stayActivityDetail,
  stayDisplayName,
  stayReferenceFromPath,
} from "@/lib/crm/customer-activity";

/** Pages ouvertes et déconnexion. Le libellé est calculé ici, jamais repris du navigateur. */
export async function POST(request: Request) {
  const auth = await requireCustomer();
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  const device = activityDevice(request.headers.get("user-agent"));
  const context = { role: "client" as const, surface: "espace_client" as const, device };
  if (body?.action === "sign-out") {
    after(() =>
      recordCustomerActivity({
        customerId: auth.customer.id,
        authUserId: auth.user.id,
        action: "sign-out",
        summary: "S’est déconnecté",
        context,
      })
    );
    return NextResponse.json({ ok: true });
  }
  const path = cleanClientPath(body?.path);
  let summary = path ? clientPathSummary(path) : null;
  if (path && summary) {
    const reference = stayReferenceFromPath(path);
    let detail: string | null = null;
    let bookingId: string | null = null;
    if (reference) {
      const { data } = await auth.supabase
        .from("crm_bookings")
        .select("id, title, destination, start_date, end_date")
        .eq("customer_id", auth.customer.id)
        .eq("reference", reference)
        .maybeSingle();
      if (data) {
        bookingId = data.id;
        summary = openedStaySummary(reference, data.title, data.destination);
        detail = stayActivityDetail({
          destination: data.destination,
          title: data.title,
          start: data.start_date,
          end: data.end_date,
          shown: stayDisplayName(data.title, data.destination),
        });
      }
    }
    const text = summary;
    const note = detail;
    const stayId = bookingId;
    after(() =>
      recordCustomerActivity({
        customerId: auth.customer.id,
        authUserId: auth.user.id,
        action: "view",
        summary: text,
        detail: note,
        path,
        bookingId: stayId,
        context,
      })
    );
  }
  return NextResponse.json({ ok: true });
}
