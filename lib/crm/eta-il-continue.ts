import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildEtaIlDraft } from "@/lib/crm/eta-il-draft";
import { ETA_IL_FILL_STALE_NOTE, groupWaitingFills } from "@/lib/crm/eta-il-fill";
import { portalEvent } from "@/lib/crm/eta-il-log";
import { writePortalEvent } from "@/lib/crm/eta-il-log-store";
import { executeEtaIlFill } from "@/lib/crm/eta-il-run";
import { openaiApiKey } from "@/lib/crm/ingest-types";
import { createServiceClient } from "@/lib/supabase/admin";
import { etaIlContinuePlan, type ClientVisaStep } from "@/lib/crm/visa-flow";
import {
  claimEtaIlTravelers,
  listEtaIlWaitingFill,
  loadVisaTravelerRows,
  releaseStaleEtaIlFills,
  saveVisaTravelerStatus,
  setTravelerFillState,
  touchEtaIlFill,
  type VisaFillState,
} from "@/lib/crm/visa-traveler-write";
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
export async function continueEtaIlRequest(bookingId: string, onlyTravelerIds?: string[]): Promise<"ran" | "skip" | "stop"> {
  const service = createServiceClient();
  const { data: booking } = await service.from("crm_bookings").select("*").eq("id", bookingId).maybeSingle();
  if (!booking) return "stop";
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
  if (plan === "stop" || !row) return "stop";
  const targets = only.length ? only : row.traveler_ids || [];
  if (!targets.length) return "stop";
  const existing = await loadVisaTravelerRows(service, b.id);
  const known = new Set(existing.filter((item) => item.country === "IL").map((item) => item.traveler_id));
  for (const travelerId of targets) {
    if (known.has(travelerId)) continue;
    await saveVisaTravelerStatus(service, {
      bookingId: b.id,
      travelerId,
      customerId: b.customer_id,
      country: "IL",
      status: "en_cours",
      fillState: "a_lancer",
    });
  }
  const claimed = await claimEtaIlTravelers(service, b.id, targets);
  if (!claimed.length) return "skip";

  const pulse = () => touchEtaIlFill(service, b.id, claimed);
  try {
    const [{ data: items }, { data: travelers }, { data: documents }, { data: customer }] = await Promise.all([
      service.from("crm_booking_items").select("*").eq("booking_id", b.id),
      service.from("crm_booking_travelers").select("*").eq("booking_id", b.id),
      service.from("crm_travel_documents").select("*").eq("customer_id", b.customer_id),
      service.from("crm_customers").select("first_name, last_name, usage_name").eq("id", b.customer_id).maybeSingle(),
    ]);
    const draft = buildEtaIlDraft({
      items: (items || []) as CrmBookingItem[],
      travelers: (travelers || []) as CrmBookingTraveler[],
      documents: ((documents || []) as CrmTravelDocument[]).filter((doc) => !doc.archived_at),
      holder: customer as Pick<CrmCustomer, "first_name" | "last_name" | "usage_name"> | null,
      startDate: b.start_date,
      endDate: b.end_date,
      travelerIds: claimed,
    });
    if (draft.phase !== "prêt") {
      await setTravelerFillState(service, b.id, claimed, "bloque");
      await writePortalEvent(service, b.id, portalEvent("erreur", "Le brouillon du formulaire n’est pas prêt. Le remplissage est bloqué."));
      return "ran";
    }
    await pulse();
    const result = await executeEtaIlFill({
      db: service,
      bookingId: b.id,
      apiKey: openaiApiKey(),
      draft,
      fromSteps: ["preparation"],
      keepStep: plan === "fill-keep-step",
      stackCard: plan === "fill-keep-step",
      onPulse: pulse,
    });
    await setTravelerFillState(service, b.id, claimed, fillStateAfterRun(result));
    return "ran";
  } catch (err) {
    console.error("[eta-il]", err instanceof Error ? err.message : "échec");
    await setTravelerFillState(service, b.id, claimed, "bloque").catch(() => undefined);
    await writePortalEvent(service, b.id, portalEvent("erreur", "Le remplissage n’a pas abouti.")).catch(() => undefined);
    return "ran";
  }
}

/** Bloque les remplissages figés, puis lance le dossier en attente le plus ancien. */
export async function sweepEtaIlFills(db: SupabaseClient) {
  const released = await releaseStaleEtaIlFills(db);
  const bookings = [...new Set(released.map((row) => row.booking_id))];
  for (const bookingId of bookings) {
    await writePortalEvent(db, bookingId, portalEvent("erreur", ETA_IL_FILL_STALE_NOTE));
  }
  const waiting = groupWaitingFills(
    (await listEtaIlWaitingFill(db)).map((row) => ({ bookingId: row.booking_id, travelerId: row.traveler_id }))
  );
  let launched = 0;
  for (const group of waiting) {
    const result = await continueEtaIlRequest(group.bookingId, group.travelerIds);
    if (result === "ran") {
      launched += 1;
      break;
    }
  }
  return { bloques: released.length, dossiers: bookings.length, lances: launched };
}
