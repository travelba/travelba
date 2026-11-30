import { NextResponse } from "next/server";
import { eurosToAlertCents } from "@/lib/crm/agency-access";
import { assertStaffPermission } from "@/lib/crm/agency-guard";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { isUuid } from "@/lib/crm/ids";
import { creditTargetError } from "@/lib/crm/credit-target";
import { applyRevolutToCustomer, refuseRevolutInbox } from "@/lib/crm/revolut-match";
import { resolveSharedCredit } from "@/lib/crm/shared-company-store";
import { attachOutgoing, TripCostError } from "@/lib/crm/trip-costs-db";
import { createServiceClient } from "@/lib/supabase/admin";
import type { CrmRevolutTransaction } from "@/lib/crm/types";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = await request.json().catch(() => null);
  const admin = createServiceClient();
  const { data: row } = await admin
    .from("crm_revolut_transactions")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!row) return jsonError("Mouvement introuvable", 404);
  const movement = row as CrmRevolutTransaction;

  const debit = movement.direction === "debit";
  const denied = await assertStaffPermission(auth.staff, debit ? "pay_supplier" : "edit_finances");
  if (denied) return denied;

  if (body?.action === "ignore" || body?.action === "refuse") {
    const refused = await refuseRevolutInbox(admin, movement);
    if (!refused.ok) {
      if (refused.error === "already_matched") return jsonError("Déjà rapprochée");
      return jsonError("Impossible de refuser ce mouvement.", 400);
    }
    return NextResponse.json({ ok: true });
  }

  const customerId = String(body?.customer_id || "");
  const sharedCompanyId = typeof body?.shared_company_id === "string" ? body.shared_company_id.trim() : "";
  if (movement.direction === "debit") {
    // Une sortie devient un coût du voyage désigné ; elle ne crédite ni ne débite le client.
    const bookingId = String(body?.booking_id || "");
    if (!isUuid(bookingId)) return jsonError("Choisissez la réservation.");
    try {
      const cost = await attachOutgoing(
        { source: "revolut", sourceId: id, bookingId, itemId: typeof body?.item_id === "string" ? body.item_id : null },
        admin
      );
      await recordAgencyJournal({
        staffId: auth.staff.id,
        action: "update",
        entityType: "finance",
        entityId: id,
        summary: "Rapprochement d’une sortie.",
        sensitive: "payment",
        amountCents: eurosToAlertCents(Number(movement.amount)),
        path: `/api/admin/revolut/${id}`,
      });
      return NextResponse.json({ ok: true, cost });
    } catch (err) {
      if (err instanceof TripCostError) return jsonError(err.message, err.status);
      return jsonError("Rattachement impossible. Réessayez.", 400);
    }
  }
  if (sharedCompanyId) {
    if (!isUuid(sharedCompanyId)) return jsonError("Société invalide.");
    const bookingId = typeof body?.booking_id === "string" ? body.booking_id.trim() : "";
    const target = await resolveSharedCredit(admin, { companyId: sharedCompanyId, bookingId });
    if (!target.ok) return jsonError(target.error);
    const result = await applyRevolutToCustomer(admin, movement, target.customerId, null, {
      bookingId: bookingId || null,
      payerKind: "company",
      companyId: null,
      sharedCompanyId,
    });
    if (!result.ok) {
      if (result.error === "already_matched") return jsonError("Déjà rapprochée");
      if (result.error === "company_column") {
        return jsonError("Le compte société n’est pas encore en place.");
      }
      if (result.error === "not_a_credit") {
        return jsonError("Le rapprochement ne porte que sur les crédits reçus.");
      }
      if (result.error === "not_collectable") {
        return jsonError("Ce mouvement ne se crédite pas à un client.");
      }
      return jsonError(result.error || "Rapprochement impossible", 400);
    }
    return NextResponse.json({ transaction: result.transaction, societe: true });
  }
  if (!customerId) return jsonError("Client requis");
  const billingCompanyId = typeof body?.billing_company_id === "string" ? body.billing_company_id : null;
  const bookingId = typeof body?.booking_id === "string" ? body.booking_id : "";
  const payerKind = body?.payer_kind === "company" || body?.payer_kind === "personal" ? body.payer_kind : null;
  if (body?.lier === true) {
    const targetError = creditTargetError(
      { bookingId, payerKind, companyId: billingCompanyId },
      { bookingOptional: true }
    );
    if (targetError) return jsonError(targetError);
  }
  const result = await applyRevolutToCustomer(admin, movement, customerId, billingCompanyId, {
    bookingId: bookingId || null,
    payerKind,
    companyId: payerKind === "company" ? billingCompanyId : null,
  });
  if (!result.ok) {
    if (result.error === "already_matched") return jsonError("Déjà rapprochée");
    if (result.error === "not_a_credit") {
      return jsonError("Le rapprochement ne porte que sur les crédits reçus.");
    }
    if (result.error === "account_required") {
      return jsonError("Choisissez le compte : crédit ou Pro.");
    }
    if (result.error === "not_collectable") {
      return jsonError("Ce mouvement ne se crédite pas à un client.");
    }
    if (result.error === "already_credited") {
      return jsonError("Déjà encaissé via Stripe.");
    }
    return jsonError(result.error || "Rapprochement impossible", 400);
  }
  if ("already" in result && result.already) {
    return NextResponse.json({ transaction: result.transaction, deja: true });
  }

  return NextResponse.json({ transaction: result.transaction });
}
