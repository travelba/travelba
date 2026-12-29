import { NextResponse } from "next/server";
import { jsonError, requireCustomer } from "@/lib/crm/auth";
import { carnetVisible } from "@/lib/crm/carnet";
import { visaProposed } from "@/lib/crm/extras";
import { scheduleEtaIlFill } from "@/lib/crm/eta-il-schedule";
import { familyCustomerIds } from "@/lib/crm/family-vault";
import { visibleFamilyCompanions, visibleFamilyDocuments } from "@/lib/crm/travel-kind";
import { createServiceClient } from "@/lib/supabase/admin";
import { openAcceptedVisa } from "@/lib/crm/visa-accept";
import {
  astraFillsCountry,
  confirmAllowed,
  confirmBlockMessage,
  frenchPassportCount,
  journeyStarted,
  mergeEstaAnswers,
  readEstaAnswers,
  visibilityOnRequest,
  type ClientVisaStep,
  type EstaAnswers,
} from "@/lib/crm/visa-flow";
import type { VisaCorridor } from "@/lib/crm/visa-fees";
import type { CrmBooking, CrmBookingItem, CrmBookingTraveler, CrmCompanion, CrmCustomer, CrmTravelDocument } from "@/lib/crm/types";
import { recordCustomerActivity, visaActivitySummary } from "@/lib/crm/customer-activity";
import { documentMatchesTraveler, travelerDisplayName } from "@/lib/crm/trip-documents";
import { decideClientFormality, canRelaunchTraveler, travelerFormality, travelerNeedsPortalFill } from "@/lib/crm/visa-traveler";
import {
  chargeAddedVisaTravelers,
  loadVisaTravelerRows,
  markTravelersInProgress,
  recordClientVisaRelaunch,
} from "@/lib/crm/visa-traveler-write";
import { todayIsoDate } from "@/lib/crm/money";

export const runtime = "nodejs";
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

function corridor(value: unknown): VisaCorridor | null {
  return value === "IL" || value === "US" || value === "GB" ? value : null;
}

function idList(value: unknown) {
  if (!Array.isArray(value)) return null;
  return value.filter((id): id is string => typeof id === "string" && id.length > 0);
}

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireCustomer();
  if (auth instanceof NextResponse) return auth;
  const { id: reference } = await ctx.params;
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    country?: string;
    answers?: Partial<EstaAnswers>;
    confirm?: boolean;
    travelerIds?: string[];
    travelerId?: string;
    remplirIds?: string[];
  };
  const country = corridor(body.country);
  if (!country) return jsonError("Pays non pris en charge.");

  const { data: booking } = await auth.supabase
    .from("crm_bookings")
    .select("*")
    .eq("customer_id", auth.customer.id)
    .eq("reference", reference)
    .maybeSingle();
  if (!booking) return jsonError("Séjour introuvable", 404);
  const b = booking as CrmBooking;
  const service = createServiceClient();
  const familyIds = await familyCustomerIds(service, auth.customer.id);
  const [{ data: items }, { data: documents }, { data: existing }, { data: travelers }, { data: companions }, storedRows] =
    await Promise.all([
      auth.supabase.from("crm_booking_items").select("*").eq("booking_id", b.id),
      service.from("crm_travel_documents").select("*").in("customer_id", familyIds),
      auth.supabase
        .from("crm_visa_requests")
        .select("country, step, status, answers, accepted_at, traveler_ids")
        .eq("booking_id", b.id)
        .eq("country", country)
        .maybeSingle(),
      auth.supabase.from("crm_booking_travelers").select("*").eq("booking_id", b.id),
      service.from("crm_travel_companions").select("*").in("customer_id", familyIds),
      loadVisaTravelerRows(service, b.id),
    ]);
  const list = (items || []) as CrmBookingItem[];
  if (!carnetVisible(b, list)) return jsonError("Séjour introuvable", 404);

  const current = existing as {
    step?: ClientVisaStep;
    status?: string;
    answers?: unknown;
    accepted_at?: string | null;
    traveler_ids?: string[] | null;
  } | null;
  if (!visaProposed(b) && !journeyStarted(current)) {
    return jsonError("L’agence n’a pas activé le visa sur le dossier.");
  }
  const party = (travelers || []) as CrmBookingTraveler[];
  const partyIds = party.map((row) => row.id);
  const familyCompanions = ((companions || []) as CrmCompanion[]);
  const visibleCompanions = visibleFamilyCompanions(familyCompanions, auth.customer.id);
  const identity = visibleFamilyDocuments((documents || []) as CrmTravelDocument[], familyCompanions, auth.customer.id);
  const today = todayIsoDate();
  const storedForCountry = storedRows.filter((row) => row.country === country);

  if (body.action === "relancer") {
    const travelerId = typeof body.travelerId === "string" ? body.travelerId : "";
    const traveler = party.find((row) => row.id === travelerId);
    if (!traveler) return jsonError("Ce voyageur n’est pas sur le dossier.");
    const prior = storedForCountry.find((row) => row.traveler_id === travelerId) || null;
    const view = travelerFormality({
      travelerId,
      firstName: travelerDisplayName(traveler),
      country,
      on: today,
      returnOn: b.end_date,
      hasPassport: identity.some(
        (doc) => doc.doc_type === "passport" && doc.issuing_country === "FR" && doc.number && documentMatchesTraveler(doc, traveler, auth.customer)
      ),
      documents: identity,
      bookingId: b.id,
      onRequest: (current?.traveler_ids || []).includes(travelerId),
      requestAccepted: Boolean(current?.accepted_at),
      requestStatus: current?.status,
      requestAcceptedAt: current?.accepted_at,
      stored: prior,
    });
    if (!canRelaunchTraveler(view, today)) return jsonError("Cette demande ne se relance pas encore.");
    const relaunch = await recordClientVisaRelaunch(service, {
      booking: b,
      traveler,
      country,
      customerId: auth.customer.id,
      authUserId: auth.user.id,
      prior,
    });
    return NextResponse.json({ ...relaunch, whatsapp: false });
  }

  if (body.action === "remplir") {
    if (!astraFillsCountry(country)) return jsonError("Le remplissage automatique concerne l’ETA-IL.");
    if (!current?.accepted_at) return jsonError("La demande n’est pas lancée.");
    const asked = idList(body.travelerIds) || [];
    const covered = new Set(current.traveler_ids || []);
    const ids = asked.filter((id) => covered.has(id) && partyIds.includes(id));
    if (!ids.length) return jsonError("Ces voyageurs ne sont pas sur la demande.");
    const pending = ids.filter((id) => {
      const prior = storedForCountry.find((row) => row.traveler_id === id);
      return travelerNeedsPortalFill({
        country,
        status: prior?.status || "en_cours",
        fillState: prior?.fill_state,
        sentAt: prior?.sent_at,
        updatedAt: prior?.updated_at,
      });
    });
    if (!pending.length) {
      return NextResponse.json({ country, step: current.step, accepted: true, remplissage: false, deja: true });
    }
    scheduleEtaIlFill(b.id, pending);
    return NextResponse.json({
      country,
      step: current.step,
      accepted: true,
      remplissage: true,
      voyageurs: pending.length,
      factures: 0,
      pliant: false,
    });
  }

  const picked = idList(body.travelerIds);
  const statuses = party.map((traveler) => {
    const prior = storedForCountry.find((row) => row.traveler_id === traveler.id);
    const view = travelerFormality({
      travelerId: traveler.id,
      firstName: travelerDisplayName(traveler),
      country,
      on: today,
      returnOn: b.end_date,
      hasPassport: identity.some(
        (doc) => doc.doc_type === "passport" && doc.issuing_country === "FR" && doc.number && documentMatchesTraveler(doc, traveler, auth.customer)
      ),
      documents: identity,
      bookingId: b.id,
      onRequest: (current?.traveler_ids || []).includes(traveler.id),
      requestAccepted: Boolean(current?.accepted_at),
      requestStatus: current?.status,
      requestAcceptedAt: current?.accepted_at,
      stored: prior,
    });
    return { id: traveler.id, status: view.status };
  });
  const plan = decideClientFormality({
    confirm: body.confirm === true,
    travelerIds: picked ?? partyIds,
    partyIds,
    alreadyAccepted: Boolean(current?.accepted_at),
    coveredIds: current?.traveler_ids || [],
    statuses,
    step: current?.step || null,
    status: current?.status || null,
    country,
    frenchPassports: frenchPassportCount(identity),
  });
  if (plan.kind === "refuse") {
    if (current?.accepted_at && current.step && /déjà lancé/.test(plan.error)) {
      return NextResponse.json({ country, step: current.step, accepted: true });
    }
    return jsonError(plan.error);
  }

  const answers = mergeEstaAnswers(readEstaAnswers(current?.answers), body.answers);
  if (plan.kind === "launch") {
    const block = confirmAllowed({
      already: [],
      country,
      frenchPassports: frenchPassportCount(identity),
      esta: answers,
      resumable: Boolean(current?.step),
    });
    if (block) return jsonError(confirmBlockMessage(block, country, answers) || block);
  }

  if (!b.visible_to_client && !auth.customer.phone?.trim()) {
    return jsonError("Ajoutez un téléphone dans Vous avant d’ouvrir ce séjour.");
  }

  const opened = visibilityOnRequest({
    visible: b.visible_to_client,
    prices: b.prices_visible !== false && b.visible_to_client,
  });
  b.visible_to_client = opened.visible;
  b.prices_visible = opened.prices;
  await service
    .from("crm_bookings")
    .update({ visible_to_client: opened.visible, prices_visible: opened.prices })
    .eq("id", b.id);

  if (plan.kind === "follow") {
    const { error } = await service
      .from("crm_visa_requests")
      .update({ traveler_ids: plan.travelerIds })
      .eq("booking_id", b.id)
      .eq("country", country);
    if (error) return jsonError("Les voyageurs n’ont pas pu être ajoutés.");
    const billed = party.filter((row) => plan.billIds.includes(row.id));
    await chargeAddedVisaTravelers(service, {
      booking: b,
      items: list,
      travelers: party,
      holder: auth.customer as CrmCustomer,
      companions: visibleCompanions,
      added: billed,
    });
    await markTravelersInProgress(service, {
      bookingId: b.id,
      customerId: auth.customer.id,
      country,
      travelerIds: plan.billIds,
      renewIds: plan.renewIds,
    });
    const storedAfter = await loadVisaTravelerRows(service, b.id);
    const coveredNow = new Set(plan.travelerIds);
    const extra = (idList(body.remplirIds) || []).filter((id) => coveredNow.has(id));
    const fillIds = [...new Set([...plan.fillIds, ...extra])].filter((id) => {
      if (plan.fillIds.includes(id)) return true;
      const prior = storedAfter.find((row) => row.traveler_id === id && row.country === country);
      return travelerNeedsPortalFill({
        country,
        status: prior?.status || "en_cours",
        fillState: prior?.fill_state,
        sentAt: prior?.sent_at,
        updatedAt: prior?.updated_at,
      });
    });
    if (astraFillsCountry(country) && fillIds.length) scheduleEtaIlFill(b.id, fillIds);
    await recordCustomerActivity({
      customerId: auth.customer.id,
      authUserId: auth.user.id,
      action: "visa",
      summary: visaActivitySummary(b.reference, country, b.title, b.destination),
      bookingId: b.id,
    });
    return NextResponse.json({
      country,
      step: current?.step || "preparation",
      accepted: true,
      ajoutes: plan.addedIds.length,
      repris: plan.renewIds.length,
      factures: plan.billIds.length,
      pliant: false,
    });
  }

  await openAcceptedVisa(service, {
    booking: b,
    country,
    step: plan.step,
    status: plan.status,
    travelerIds: plan.travelerIds,
    travelers: party,
    items: list,
    holder: auth.customer as CrmCustomer,
    companions: visibleCompanions,
    answers,
    enforceWindow: true,
  });
  await markTravelersInProgress(service, {
    bookingId: b.id,
    customerId: auth.customer.id,
    country,
    travelerIds: plan.travelerIds,
  });
  if (astraFillsCountry(country) && plan.step === "preparation") scheduleEtaIlFill(b.id, plan.fillIds);
  await recordCustomerActivity({
    customerId: auth.customer.id,
    authUserId: auth.user.id,
    action: "visa",
    summary: visaActivitySummary(b.reference, country, b.title, b.destination),
    bookingId: b.id,
  });
  return NextResponse.json({ country, step: plan.step, accepted: true, factures: plan.billIds.length, pliant: false });
}
