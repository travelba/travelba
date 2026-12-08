import "server-only";
import { buildEtaIlDraft } from "@/lib/crm/eta-il-draft";
import { executeEtaIlFill } from "@/lib/crm/eta-il-run";
import { openaiApiKey } from "@/lib/crm/ingest-types";
import { createServiceClient } from "@/lib/supabase/admin";
import { etaIlContinuePlan, type ClientVisaStep } from "@/lib/crm/visa-flow";
import { setTravelerFillState, type VisaFillState } from "@/lib/crm/visa-traveler-write";
import type {
  CrmBooking,
  CrmBookingItem,
  CrmBookingTraveler,
  CrmCustomer,
  CrmTravelDocument,
} from "@/lib/crm/types";

function fillStateAfterRun(result: { phase: string; summary: string | null; message: string | null; ceilingEur: number | null }): VisaFillState {
  if (result.phase === "paiement" || result.phase === "à confirmer") return "pret";
  if (result.phase === "prêt" && !result.summary && !result.message && result.ceilingEur == null) return "a_lancer";
  return "bloque";
}

/** Reprend l’ETA-IL. `onlyTravelerIds` limite le remplissage aux voyageurs ajoutés. Hors préparation, l’étape du dossier ne bouge pas. */
export async function continueEtaIlRequest(bookingId: string, onlyTravelerIds?: string[]) {
  const service = createServiceClient();
  const { data: booking } = await service.from("crm_bookings").select("*").eq("id", bookingId).maybeSingle();
  if (!booking) return;
  const b = booking as CrmBooking;
  const { data: current } = await service
    .from("crm_visa_requests")
    .select("step, traveler_ids, accepted_at")
    .eq("booking_id", b.id)
    .eq("country", "IL")
    .maybeSingle();
  const row = current as { step?: ClientVisaStep; traveler_ids?: string[] | null; accepted_at?: string | null } | null;
  const only = (onlyTravelerIds || []).map((id) => id.trim()).filter(Boolean);
  const plan = etaIlContinuePlan({ accepted: Boolean(row?.accepted_at), step: row?.step, onlyTravelerIds: only });
  if (plan === "stop" || !row) return;

  const [{ data: items }, { data: travelers }, { data: documents }, { data: customer }] = await Promise.all([
    service.from("crm_booking_items").select("*").eq("booking_id", b.id),
    service.from("crm_booking_travelers").select("*").eq("booking_id", b.id),
    service.from("crm_travel_documents").select("*").eq("customer_id", b.customer_id),
    service.from("crm_customers").select("first_name, last_name, usage_name").eq("id", b.customer_id).maybeSingle(),
  ]);
  const targets = only.length ? only : row.traveler_ids || [];
  const draft = buildEtaIlDraft({
    items: (items || []) as CrmBookingItem[],
    travelers: (travelers || []) as CrmBookingTraveler[],
    documents: (documents || []) as CrmTravelDocument[],
    holder: customer as Pick<CrmCustomer, "first_name" | "last_name" | "usage_name"> | null,
    startDate: b.start_date,
    endDate: b.end_date,
    travelerIds: targets,
  });
  if (draft.phase !== "prêt") {
    await setTravelerFillState(service, b.id, targets, "bloque");
    return;
  }

  await setTravelerFillState(service, b.id, targets, "en_cours");
  const result = await executeEtaIlFill({
    db: service,
    bookingId: b.id,
    apiKey: openaiApiKey(),
    draft,
    fromSteps: ["preparation"],
    keepStep: plan === "fill-keep-step",
    stackCard: plan === "fill-keep-step",
  });
  await setTravelerFillState(service, b.id, targets, fillStateAfterRun(result));
}
