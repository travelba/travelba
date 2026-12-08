import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { customerStatementPdf, sendAccountStatement, type StatementBooking } from "@/lib/crm/statement-dispatch";
import { statementPdfResponse } from "@/lib/crm/statement-send";
import { statementWantsView } from "@/lib/crm/statement-filename";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const BOOKING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function bookingOf(
  supabase: Parameters<typeof customerStatementPdf>[0],
  bookingId: string
): Promise<{ payerId: string; booking: StatementBooking } | { error: string; status: number }> {
  if (!BOOKING_ID.test(bookingId)) return { error: "Dossier introuvable.", status: 404 };
  const { data, error } = await supabase
    .from("crm_bookings")
    .select("id, reference, customer_id, billing_customer_id")
    .eq("id", bookingId)
    .maybeSingle();
  if (error) return { error: "Le relevé n’a pas pu être préparé.", status: 500 };
  const row = data as {
    id: string;
    reference: string | null;
    customer_id: string | null;
    billing_customer_id: string | null;
  } | null;
  if (!row) return { error: "Dossier introuvable.", status: 404 };
  const payerId = row.billing_customer_id || row.customer_id;
  if (!payerId) return { error: "Dossier introuvable.", status: 404 };
  return { payerId, booking: { id: row.id, reference: (row.reference || "").trim() } };
}

/** PDF du relevé de ce dossier. Le relevé du compte entier reste sur la fiche. */
export async function GET(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const found = await bookingOf(auth.supabase, id);
  if ("error" in found) return jsonError(found.error, found.status);
  const voir = statementWantsView(request.url);
  const loaded = await customerStatementPdf(auth.supabase, found.payerId, "staff", new Date(), undefined, found.booking, {
    reconcile: !voir,
  });
  if (!loaded.ok) return jsonError(loaded.message, loaded.httpStatus);
  return statementPdfResponse(loaded.pdf, loaded.filename, { inline: voir });
}

/** Envoi WhatsApp du relevé de ce dossier. Rien ne part sans ce clic. */
export async function POST(_request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const found = await bookingOf(auth.supabase, id);
  if ("error" in found) return jsonError(found.error, found.status);
  const result = await sendAccountStatement({
    supabase: auth.supabase,
    customerId: found.payerId,
    audience: "staff",
    actor: { kind: "staff", staffId: auth.staff.id },
    booking: found.booking,
  });
  if (!result.ok) return jsonError(result.message, result.httpStatus);
  return NextResponse.json({ ok: true, message: result.message });
}
