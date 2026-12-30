import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertStaffPermission } from "@/lib/crm/agency-guard";
import { dbError, jsonError, jsonIssues, requireStaff } from "@/lib/crm/auth";
import { collectPublishIssues } from "@/lib/crm/booking-issues";
import { agencyFeeColumnMissing } from "@/lib/crm/agency-fee-rate";
import { missingDbColumn } from "@/lib/crm/optional-column";
import {
  bookingMetaError,
  bookingMetaPatch,
  setCarnetPublished,
  syncBookingLedger,
  syncBookingTotalFromItems,
} from "@/lib/crm/bookings";
import { refreshBookingDerived } from "@/lib/crm/dossier-refresh";
import { hotelSignatoryName } from "@/lib/crm/hotel-desk";
import { noteCarnetAdditions } from "@/lib/crm/carnet-addition";
import { publishRevealIds } from "@/lib/crm/carnet";
import { parseBillingCompanyId } from "@/lib/crm/billing-companies";
import { resolveBillingCustomerId } from "@/lib/crm/company-role";
import { assignPayer, resolveFeesFollowStay, type PayerCompany } from "@/lib/crm/payer";
import { BookingActionError, archiveBookingById } from "@/lib/crm/archive-booking";
import {
  notifyStayPublished,
  queuePublishedPieces,
  remindMissingPieces,
  safeConcierge,
} from "@/lib/crm/concierge-send";
import { carnetPublishReveal, revealPendingOnPublish, stayJustShown } from "@/lib/crm/piece-publish";
import { clientDossierRevalidations } from "@/lib/crm/client-stay-paths";
import { countsAsCarnetCard, type BookingStatus, type CrmBooking, type CrmCustomer } from "@/lib/crm/types";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const { data, error } = await auth.supabase
    .from("crm_bookings")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) return dbError(error, 500);
  if (!data) return jsonError("Réservation introuvable", 404);
  return NextResponse.json({ booking: data });
}

export async function PATCH(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = await request.json().catch(() => ({}));
  const { data: current } = await auth.supabase
    .from("crm_bookings")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!current) return jsonError("Réservation introuvable", 404);
  const prev = current as CrmBooking;

  const rateError = bookingMetaError(body);
  if (rateError) return jsonError(rateError);
  const patch = bookingMetaPatch(body);
  if (patch.status === "quoted") patch.status = "draft";
  if (patch.status === "cancelled" || patch.status === "draft") {
    patch.visible_to_client = false;
    patch.prices_visible = false;
  } else if (patch.status === "confirmed") {
    patch.visible_to_client = true;
    body.visible_to_client = true;
  }
  const titleSaved = "title" in patch;

  if ("customer_id" in patch && !("billing_customer_id" in patch)) {
    const travelerId = String(patch.customer_id);
    const { data: traveler } = await auth.supabase
      .from("crm_customers")
      .select("id, company_role, billing_parent_id")
      .eq("id", travelerId)
      .maybeSingle();
    if (traveler) {
      patch.billing_customer_id = resolveBillingCustomerId(traveler as CrmCustomer);
    }
  }

  if ("payer_kind" in body) {
    if (!("payer_kind" in patch)) {
      return jsonError("Indiquez si le voyage est réglé par une société ou un particulier.");
    }
    const payerId = String(patch.billing_customer_id || prev.billing_customer_id || prev.customer_id);
    const { data: companyRows, error: companyError } = await auth.supabase
      .from("crm_billing_companies")
      .select("id, sort_order")
      .eq("customer_id", payerId)
      .order("sort_order");
    if (companyError) return dbError(companyError, 500);
    const assigned = assignPayer({
      payerKind: patch.payer_kind,
      companyId: body.billing_company_id,
      companies: (companyRows || []) as PayerCompany[],
    });
    if ("error" in assigned) return jsonError(assigned.error);
    patch.payer_kind = assigned.payer_kind;
    patch.billing_company_id = assigned.billing_company_id;
  }

  if ("fees_follow_stay" in body || patch.payer_kind === "personal") {
    const kind =
      patch.payer_kind === "company" || patch.payer_kind === "personal"
        ? patch.payer_kind
        : prev.payer_kind === "company" || prev.payer_kind === "personal"
          ? prev.payer_kind
          : null;
    const requested = "fees_follow_stay" in patch ? patch.fees_follow_stay === true : prev.fees_follow_stay !== false;
    let companyCount = kind === "company" ? 1 : 0;
    if (kind === "personal") {
      const payerId = String(patch.billing_customer_id || prev.billing_customer_id || prev.customer_id);
      const { count, error: countError } = await auth.supabase
        .from("crm_billing_companies")
        .select("id", { count: "exact", head: true })
        .eq("customer_id", payerId);
      if (countError) return dbError(countError, 500);
      companyCount = count || 0;
    }
    patch.fees_follow_stay = resolveFeesFollowStay({ stayKind: kind, requested, companyCount });
  }

  if ("billing_company_id" in patch && patch.billing_company_id && !("payer_kind" in body)) {
    const parsed = parseBillingCompanyId(patch.billing_company_id);
    if ("error" in parsed) return jsonError(parsed.error);
    const payerId = String(patch.billing_customer_id || prev.billing_customer_id || prev.customer_id);
    const { data: company } = await auth.supabase
      .from("crm_billing_companies")
      .select("id")
      .eq("id", parsed.id)
      .eq("customer_id", payerId)
      .maybeSingle();
    if (!company) return jsonError("Cette société n’est pas sur le compte facturé.");
    patch.billing_company_id = parsed.id;
  }

  if (patch.price_mode === "forfait" || ("forfait_amount" in patch && (patch.price_mode === "forfait" || prev.price_mode === "forfait"))) {
    const amount = "forfait_amount" in patch ? patch.forfait_amount : prev.forfait_amount;
    if (!(Number(amount) > 0)) return jsonError("Indiquez le prix forfait du voyage.");
  }

  let booking = prev;
  if (Object.keys(patch).length) {
    const { data, error } = await auth.supabase
      .from("crm_bookings")
      .update(patch)
      .eq("id", id)
      .select("*")
      .single();
    if (error) {
      if ("agency_fee_rate" in patch && agencyFeeColumnMissing(error)) {
        return jsonError("Le taux de commission n’est pas encore en place. Appliquez la migration, puis enregistrez.");
      }
      if (
        ("remise_type" in patch || "remise_value" in patch) &&
        (missingDbColumn(error, "remise_type") || missingDbColumn(error, "remise_value"))
      ) {
        return jsonError("La remise commerciale n’est pas encore en place. Appliquez la migration, puis enregistrez.");
      }
      if (
        ("price_mode" in patch || "forfait_amount" in patch) &&
        (missingDbColumn(error, "price_mode") || missingDbColumn(error, "forfait_amount"))
      ) {
        return jsonError("Le prix forfait n’est pas encore en place. Appliquez la migration, puis enregistrez.");
      }
      if ("trip_purpose" in patch && missingDbColumn(error, "trip_purpose")) {
        return jsonError("L’objet du voyage n’est pas encore en place. Appliquez la migration, puis enregistrez.");
      }
      return dbError(error, 400);
    }
    booking = data as CrmBooking;
    if (patch.status === "cancelled" && prev.status !== "cancelled") {
      const { scanHotelRefunds } = await import("@/lib/crm/hotel-refund-run");
      const { createServiceClient } = await import("@/lib/supabase/admin");
      await scanHotelRefunds(createServiceClient(), { bookingId: id }).catch(() => undefined);
    }
    if (patch.payer_kind === "personal") {
      await auth.supabase
        .from("crm_booking_items")
        .update({ billing_company_id: null })
        .eq("booking_id", id)
        .not("billing_company_id", "is", null);
    }
  }
  const justShown = stayJustShown(prev.visible_to_client, body);

  if ("visible_to_client" in body) {
    if (prev.archived_at && body.visible_to_client) {
      return jsonError("Réactivez le dossier avant de le montrer au client.");
    }
    let announcedPieces: { id: string; kind: string | null }[] = [];
    try {
      if (body.visible_to_client) {
        const { data: publishItems } = await auth.supabase
          .from("crm_booking_items")
          .select("kind, lifecycle")
          .eq("booking_id", id);
        const publishIssues = collectPublishIssues(publishItems || []);
        if (publishIssues.length) return jsonIssues(publishIssues);
      }
      if (justShown) {
        const { data: shownPieces } = await auth.supabase
          .from("crm_booking_documents")
          .select("id")
          .eq("booking_id", id)
          .eq("visible_to_client", true);
        announcedPieces = ((shownPieces || []) as { id: string }[]).map((doc) => ({ id: doc.id, kind: null }));
      }
      let beforeCards: {
        id: string;
        kind: string;
        visible_to_client: boolean | null;
        lifecycle?: string | null;
        details?: Record<string, unknown> | null;
      }[] = [];
      if (body.visible_to_client && prev.visible_to_client) {
        const before = await auth.supabase
          .from("crm_booking_items")
          .select("id, kind, visible_to_client, lifecycle, details")
          .eq("booking_id", id);
        if (!before.error) beforeCards = (before.data || []) as typeof beforeCards;
      }
      const announced = justShown ? await stayAlreadyAnnounced(auth.supabase, id) : false;
      const reveal = carnetPublishReveal({
        justShown,
        alreadyAnnounced: announced,
        revealPending: revealPendingOnPublish(body),
      });
      await setCarnetPublished(auth.supabase, id, Boolean(body.visible_to_client), {
        includeKeptHidden: reveal.includeKeptHidden,
        revealDocuments: reveal.revealDocuments,
      });
      if (beforeCards.length) {
        const shown = new Set(publishRevealIds(beforeCards, { includeKeptHidden: reveal.includeKeptHidden }));
        const additions = beforeCards
          .filter((row) => shown.has(row.id) && row.visible_to_client !== true && countsAsCarnetCard(row.kind))
          .map((row) => ({ id: row.id, kind: row.kind }));
        await noteCarnetAdditions(auth.supabase, id, additions);
      }
    } catch (err) {
      return jsonError(err instanceof Error ? err.message : "Publication impossible", 400);
    }
    const { data: refreshed } = await auth.supabase
      .from("crm_bookings")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (refreshed) booking = refreshed as CrmBooking;
    if (justShown) {
      await safeConcierge(() => notifyStayPublished(id));
      await safeConcierge(() => remindMissingPieces(id));
      if (announcedPieces.length) await safeConcierge(() => queuePublishedPieces(id, announcedPieces));
    }
  }
  try {
    await syncBookingTotalFromItems(auth.supabase, id);
    const { data: priced } = await auth.supabase
      .from("crm_bookings")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (priced) booking = priced as CrmBooking;
    await syncBookingLedger(auth.supabase, booking, prev.status as BookingStatus);
    await refreshBookingDerived(id, {
      signatory: hotelSignatoryName(auth.staff.full_name),
      keepTitle: titleSaved,
    });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "Écritures non retirées", 400);
  }
  if (titleSaved) {
    for (const item of clientDossierRevalidations(booking.reference)) revalidatePath(item.path, item.type);
  }
  return NextResponse.json({ booking });
}

/** Le séjour a déjà été annoncé au client : un second « Montrer » ne rouvre pas les cartes cachées. */
async function stayAlreadyAnnounced(supabase: SupabaseClient, bookingId: string) {
  const { data } = await supabase
    .from("crm_whatsapp_messages")
    .select("id")
    .eq("dedupe_key", `sejour:${bookingId}`)
    .limit(1);
  return Boolean(data?.length);
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const denied = await assertStaffPermission(auth.staff, "delete_archive");
  if (denied) return denied;
  const { id } = await ctx.params;
  try {
    const result = await archiveBookingById(id);
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Archivage impossible";
    const status = err instanceof BookingActionError ? err.status : 400;
    return jsonError(message, status);
  }
}
