import { after, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { jsonError, jsonIssues, requireStaff } from "@/lib/crm/auth";
import { BookingIssuesError } from "@/lib/crm/booking-issues";
import { openStayForVisa } from "@/lib/crm/bookings";
import { notifyStayPublished, remindMissingPieces, safeConcierge } from "@/lib/crm/concierge-send";
import { continueEtaIlRequest } from "@/lib/crm/eta-il-continue";
import { customerPliantCardCount, etaIlPliantCard } from "@/lib/crm/eta-il-fee";
import { pliantLimitIsManual, rememberPliantCard } from "@/lib/crm/pliant-card-run";
import { issuePliantCard, pliantConfigured, raisePliantLimit } from "@/lib/crm/pliant";
import { DEFAULT_PLIANT_TRANSACTIONS } from "@/lib/crm/pliant-controls";
import { familyCustomerIds } from "@/lib/crm/family-vault";
import { createServiceClient } from "@/lib/supabase/admin";
import { openAcceptedVisa } from "@/lib/crm/visa-accept";
import { launchVisaForAgency } from "@/lib/crm/visa-launch";
import {
  clearVisaTravelerStatuses,
  loadVisaTravelerRows,
  noteAgencyVisaStatus,
  saveVisaTravelerStatus,
} from "@/lib/crm/visa-traveler-write";
import { last4Reference, TRAVELER_FORMALITY_STATUSES, type TravelerFormalityStatus } from "@/lib/crm/visa-traveler";
import { travelerDisplayName } from "@/lib/crm/trip-documents";
import { postVisaCharge } from "@/lib/crm/visa-post";
import { euroRates } from "@/lib/crm/visa-ecb";
import {
  acceptVisaDecision,
  astraFillsCountry,
  confirmAllowed,
  confirmBlockMessage,
  frenchPassportCount,
  hasEstaAnswers,
  launchWouldRewind,
  mergeEstaAnswers,
  paymentHold,
  phaseForSavedStep,
  readEstaAnswers,
  stepAfterPrepare,
  visaResetPatch,
  type ClientVisaStep,
  type EstaAnswers,
} from "@/lib/crm/visa-flow";
import {
  centsToEur,
  combinedCeilingCents,
  VISA_OFFICIAL,
  type VisaCorridor,
} from "@/lib/crm/visa-fees";
import type {
  CrmBooking,
  CrmBookingItem,
  CrmBookingTraveler,
  CrmCompanion,
  CrmCustomer,
  CrmTravelDocument,
} from "@/lib/crm/types";
import { officialVisaApplyUrl } from "@/lib/crm/visa-fr";

export const runtime = "nodejs";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

function corridor(value: unknown): VisaCorridor | null {
  return value === "IL" || value === "US" || value === "GB" ? value : null;
}

/**
 * Même chemin que « Montrer au client » : garde-fou carnet, cartes et pièces révélées, grand livre,
 * notifications. La formalité n’ouvre pas les prix déjà masqués.
 */
async function openStay(
  supabase: SupabaseClient,
  booking: CrmBooking
): Promise<{ ok: true; booking: CrmBooking } | { ok: false; error: string }> {
  try {
    const { booking: opened, newlyPublished } = await openStayForVisa(supabase, booking);
    if (newlyPublished) {
      await safeConcierge(() => notifyStayPublished(opened.id));
      await safeConcierge(() => remindMissingPieces(opened.id));
    }
    return { ok: true, booking: opened };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Publication impossible" };
  }
}

async function saveVisaStep(
  supabase: Pick<SupabaseClient, "from">,
  bookingId: string,
  country: VisaCorridor,
  step: ClientVisaStep,
  answers?: Partial<EstaAnswers>
) {
  const row: Record<string, unknown> = {
    booking_id: bookingId,
    country,
    status: step === "piece" ? "piece" : "en_cours",
    step,
  };
  if (answers && hasEstaAnswers(answers)) row.answers = answers;
  await supabase.from("crm_visa_requests").upsert(row, { onConflict: "booking_id,country" });
}

function resumePayload(country: VisaCorridor, step: ClientVisaStep) {
  const phase = phaseForSavedStep(step);
  const hold = phase === "paiement" ? paymentHold(pliantConfigured()) : null;
  return {
    country,
    phase,
    step,
    portal: officialVisaApplyUrl(country),
    reason: hold,
    hold,
    travelers: [] as [],
  };
}

function idList(value: unknown) {
  if (!Array.isArray(value)) return null;
  return value.filter((id): id is string => typeof id === "string" && id.length > 0);
}

function blockMessage(block: string | null, country: VisaCorridor, answers: Partial<EstaAnswers> | null | undefined) {
  return confirmBlockMessage(block, country, answers) || block || "La demande n’a pas pu partir.";
}

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    country?: string;
    answers?: Partial<EstaAnswers>;
    pliantTransactionId?: string;
    paidCents?: number;
    refusedTravelerIds?: string[];
    confirm?: boolean;
    travelerIds?: string[];
    travelerId?: string;
    status?: string;
    sentOn?: string;
    refusalReason?: string;
    externalRef?: string;
  };
  const country = corridor(body.country);
  if (!country) return jsonError("Pays non pris en charge.");

  const { data: booking } = await auth.supabase.from("crm_bookings").select("*").eq("id", id).maybeSingle();
  if (!booking) return jsonError("Réservation introuvable", 404);
  const b = booking as CrmBooking;
  const familyIds = await familyCustomerIds(createServiceClient(), b.customer_id);

  if (body.action === "reset") {
    const patch = visaResetPatch();
    const { error } = await auth.supabase
      .from("crm_visa_requests")
      .update(patch)
      .eq("booking_id", b.id)
      .eq("country", country);
    if (error) return jsonError("La demande n’a pas pu être recommencée.");
    await auth.supabase.from("crm_visa_portal_events").delete().eq("booking_id", b.id).eq("country", country);
    await clearVisaTravelerStatuses(createServiceClient(), b.id, country);
    return NextResponse.json({ reset: true, country, accepted_at: null, step: patch.step });
  }

  if (body.action === "statut_voyageur") {
    const travelerId = typeof body.travelerId === "string" ? body.travelerId : "";
    const status = body.status;
    if (!travelerId || !status || !(TRAVELER_FORMALITY_STATUSES as readonly string[]).includes(status)) {
      return jsonError("Indiquez le voyageur et le statut.");
    }
    const { data: travelers } = await auth.supabase.from("crm_booking_travelers").select("*").eq("booking_id", b.id);
    const traveler = ((travelers || []) as CrmBookingTraveler[]).find((row) => row.id === travelerId);
    if (!traveler) return jsonError("Ce voyageur n’est pas sur le dossier.");
    const prior = (await loadVisaTravelerRows(createServiceClient(), b.id)).find(
      (row) => row.traveler_id === travelerId && row.country === country
    );
    const sentOn = typeof body.sentOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.sentOn) ? `${body.sentOn}T12:00:00.000Z` : prior?.sent_at || null;
    const decided =
      status === "pret" || status === "refuse" || status === "expire"
        ? prior?.decided_at || new Date().toISOString()
        : null;
    const saved = await saveVisaTravelerStatus(createServiceClient(), {
      bookingId: b.id,
      travelerId,
      customerId: b.customer_id,
      country,
      status: status as TravelerFormalityStatus,
      sentAt: sentOn,
      decidedAt: decided,
      refusalReason: typeof body.refusalReason === "string" ? body.refusalReason : prior?.refusal_reason,
      externalRef: typeof body.externalRef === "string" ? body.externalRef : prior?.external_ref_last4,
      relaunchCount: prior?.relaunch_count || 0,
      lastRelaunchAt: prior?.last_relaunch_at || null,
      relaunchedBy: prior?.relaunched_by === "client" || prior?.relaunched_by === "agence" ? prior.relaunched_by : null,
    });
    if (!saved) return jsonError("Le suivi par voyageur n’est pas encore en place.");
    await noteAgencyVisaStatus(createServiceClient(), {
      staffId: auth.staff.id,
      bookingId: b.id,
      country,
      traveler: travelerDisplayName(traveler),
      status,
      path: `/api/admin/bookings/${b.id}/visa`,
    });
    return NextResponse.json({
      ok: true,
      voyageur: travelerDisplayName(traveler),
      statut: status,
      reference_4: last4Reference(typeof body.externalRef === "string" ? body.externalRef : prior?.external_ref_last4),
      whatsapp: false,
    });
  }

  if (body.action === "lancer") {
    const result = await launchVisaForAgency(auth.supabase, {
      bookingId: b.id,
      country,
      travelerIds: idList(body.travelerIds),
      answers: body.answers || {},
      confirm: body.confirm === true,
      author: { staffId: auth.staff.id, name: auth.staff.full_name || "l’agence" },
      path: `/api/admin/bookings/${b.id}/visa`,
    });
    if (!result.ok) return jsonError(result.error);
    if (!result.launched) return NextResponse.json(result.preview);
    if (result.fillIsrael) after(() => continueEtaIlRequest(b.id, result.fillTravelerIds));
    const phase = phaseForSavedStep(result.step);
    return NextResponse.json({
      country,
      accepted: true,
      step: result.step,
      phase,
      hold: phase === "paiement" ? paymentHold(pliantConfigured()) : null,
      lance_par: result.author,
    });
  }

  if (body.action === "run") {
    if (body.confirm !== true) return jsonError("Confirmez la demande avant de lancer le parcours.");
    const [{ data: prior }, { data: travelers }, { data: items }, { data: documents }, { data: customer }, { data: companions }] =
      await Promise.all([
        auth.supabase.from("crm_visa_requests").select("step, status, answers, accepted_at").eq("booking_id", b.id).eq("country", country).maybeSingle(),
        auth.supabase.from("crm_booking_travelers").select("*").eq("booking_id", b.id),
        auth.supabase.from("crm_booking_items").select("*").eq("booking_id", b.id),
        auth.supabase.from("crm_travel_documents").select("doc_type, issuing_country, number").in("customer_id", familyIds),
        auth.supabase.from("crm_customers").select("*").eq("id", b.customer_id).maybeSingle(),
        auth.supabase.from("crm_travel_companions").select("*").in("customer_id", familyIds),
      ]);
    const priorRow = prior as { step?: ClientVisaStep; status?: string; answers?: unknown; accepted_at?: string | null } | null;
    const party = (travelers || []) as CrmBookingTraveler[];
    const partyIds = party.map((row) => row.id);
    const decision = acceptVisaDecision({
      confirm: true,
      travelerIds: idList(body.travelerIds) ?? partyIds,
      partyIds,
      alreadyAccepted: Boolean(priorRow?.accepted_at),
      step: priorRow?.step || null,
      status: priorRow?.status || null,
    });
    if (!decision.start) {
      if (priorRow?.accepted_at && priorRow.step) return NextResponse.json(resumePayload(country, priorRow.step));
      return jsonError(decision.error);
    }
    const answers = mergeEstaAnswers(readEstaAnswers(priorRow?.answers), body.answers);
    const block = confirmAllowed({
      already: [],
      country,
      frenchPassports: frenchPassportCount(documents as Pick<CrmTravelDocument, "doc_type" | "issuing_country" | "number">[]),
      esta: answers,
      resumable: Boolean(priorRow?.step),
    });
    if (block) return jsonError(blockMessage(block, country, answers));
    if (!customer) return jsonError("Client introuvable", 404);
    const stay = await openStay(auth.supabase, b);
    if (!stay.ok) return jsonError(stay.error, 400);
    try {
      await openAcceptedVisa(auth.supabase, {
        booking: stay.booking,
        country,
        step: decision.step,
        status: decision.status,
        travelerIds: decision.travelerIds,
        travelers: party,
        items: (items || []) as CrmBookingItem[],
        holder: customer as CrmCustomer,
        companions: (companions || []) as CrmCompanion[],
        answers,
        enforceWindow: false,
      });
    } catch (err) {
      if (err instanceof BookingIssuesError) return jsonIssues(err.issues);
      throw err;
    }
    if (astraFillsCountry(country) && decision.step === "preparation") after(() => continueEtaIlRequest(b.id));
    const phase = phaseForSavedStep(decision.step);
    return NextResponse.json({
      country,
      accepted: true,
      step: decision.step,
      phase,
      hold: phase === "paiement" ? paymentHold(pliantConfigured()) : null,
    });
  }

  if (body.action === "fill") {
    const { data: prior } = await auth.supabase
      .from("crm_visa_requests")
      .select("step, answers, accepted_at")
      .eq("booking_id", b.id)
      .eq("country", country)
      .maybeSingle();
    const priorRow = prior as { step?: ClientVisaStep; answers?: unknown; accepted_at?: string | null } | null;
    if (!priorRow?.accepted_at) return jsonError("Confirmez la demande avant de lancer le parcours.");
    const priorStep = priorRow.step || null;
    if (priorStep && (priorStep === "paiement" || priorStep === "piece" || launchWouldRewind(priorStep))) {
      return NextResponse.json(resumePayload(country, priorStep));
    }
    if (country === "IL") return jsonError("Le remplissage ETA-IL passe par le portail.");
    const merged = mergeEstaAnswers(readEstaAnswers(priorRow.answers), body.answers);
    const { data: documents } = await auth.supabase
      .from("crm_travel_documents")
      .select("doc_type, issuing_country, number")
      .in("customer_id", familyIds);
    const block = confirmAllowed({
      already: [],
      country,
      frenchPassports: frenchPassportCount(documents as Pick<CrmTravelDocument, "doc_type" | "issuing_country" | "number">[]),
      esta: merged,
      resumable: true,
    });
    if (block) return jsonError(blockMessage(block, country, merged));
    const stay = await openStay(auth.supabase, b);
    if (!stay.ok) return jsonError(stay.error, 400);
    await saveVisaStep(auth.supabase, b.id, country, stepAfterPrepare(country), merged);
    return NextResponse.json({
      country,
      phase: "à confirmer",
      portal: officialVisaApplyUrl(country),
      reason: "Récapitulatif prêt. Confirmez avant l’envoi.",
      travelers: [],
      step: "validation",
    });
  }

  if (body.action === "charge") {
    const { data: accepted } = await auth.supabase
      .from("crm_visa_requests")
      .select("accepted_at")
      .eq("booking_id", b.id)
      .eq("country", country)
      .maybeSingle();
    if (!(accepted as { accepted_at?: string | null } | null)?.accepted_at) {
      return jsonError("Confirmez la demande avant de lancer le parcours.");
    }
    const tx = (body.pliantTransactionId || "").trim();
    const paid = Math.floor(Number(body.paidCents) || 0);
    if (!tx || paid <= 0) return jsonError("Paiement Pliant incomplet.");
    const { data: travelers } = await auth.supabase
      .from("crm_booking_travelers")
      .select("id")
      .eq("booking_id", b.id);
    const ids = ((travelers || []) as { id: string }[]).map((row) => row.id);
    const posted = await postVisaCharge(auth.supabase, b, {
      country,
      pliantTransactionId: tx,
      paidCents: paid,
      travelerIds: ids.length ? ids : ["titulaire"],
      refusedTravelerIds: body.refusedTravelerIds || [],
    });
    await auth.supabase
      .from("crm_visa_requests")
      .update({ status: "paye", pliant_transaction_id: tx, paid_cents: paid })
      .eq("booking_id", b.id)
      .eq("country", country);
    return NextResponse.json({
      posted,
      label: VISA_OFFICIAL[country].taxLabel,
      amountEur: centsToEur(paid),
    });
  }

  const [{ data: existing }, { data: travelers }, { data: documents }, { data: customer }, { data: card }, existingCards] =
    await Promise.all([
      auth.supabase.from("crm_visa_requests").select("country, step, answers, accepted_at").eq("booking_id", b.id),
      auth.supabase.from("crm_booking_travelers").select("id").eq("booking_id", b.id),
      auth.supabase
        .from("crm_travel_documents")
        .select("doc_type, issuing_country, number")
        .in("customer_id", familyIds),
      auth.supabase.from("crm_customers").select("first_name, last_name").eq("id", b.customer_id).maybeSingle(),
      auth.supabase.from("crm_visa_cards").select("pliant_card_id, ceiling_cents, countries").eq("booking_id", b.id).maybeSingle(),
      customerPliantCardCount(auth.supabase, b.customer_id),
    ]);
  const rows = (existing || []) as {
    country: VisaCorridor;
    step?: ClientVisaStep;
    answers?: unknown;
    accepted_at?: string | null;
  }[];
  const already = rows.map((row) => row.country);
  const current = rows.find((row) => row.country === country);
  if (!current?.accepted_at) return jsonError("Confirmez la demande avant de lancer le parcours.");
  const french = frenchPassportCount(documents as Pick<CrmTravelDocument, "doc_type" | "issuing_country" | "number">[]);
  const party = (travelers || []) as Pick<CrmBookingTraveler, "id">[];
  const esta = mergeEstaAnswers(readEstaAnswers(current?.answers), body.answers);
  const block = confirmAllowed({
    already,
    country,
    frenchPassports: french,
    esta,
    resumable: current?.step === "preparation" || current?.step === "remplissage" || current?.step === "validation",
  });
  if (block) return jsonError(blockMessage(block, country, esta));

  const fx = await euroRates();
  const countries = already.includes(country) ? already : [...already, country];
  const count = Math.max(1, party.length);
  const cents = combinedCeilingCents(countries, count, fx.rates);
  if (cents == null) return jsonError("Cours indisponible.");

  const holder = customer as Pick<CrmCustomer, "first_name" | "last_name"> | null;
  const spec = etaIlPliantCard({
    firstName: holder?.first_name || "Client",
    lastName: holder?.last_name || "Travelba",
    travelerCount: count,
    bookingReference: b.reference,
    rates: fx.rates,
    organizationId: process.env.PLIANT_ORGANIZATION_ID || "",
    startDate: b.start_date,
    endDate: b.end_date,
    existingCards,
  });
  const limit = { value: cents, currency: "EUR" as const };
  spec.body.limit = limit;
  spec.body.transactionLimit = limit;
  spec.body.maxTransactionCount = Math.max(DEFAULT_PLIANT_TRANSACTIONS, count, countries.length * count);

  let cardId = (card as { pliant_card_id?: string } | null)?.pliant_card_id || null;
  if (pliantConfigured()) {
    const service = createServiceClient();
    const manual = cardId ? await pliantLimitIsManual(service, cardId) : false;
    if (cardId && !manual) {
      await raisePliantLimit(cardId, limit, spec.body.maxTransactionCount);
    } else if (!cardId) {
      const issued = await issuePliantCard(process.env.PLIANT_CARDHOLDER_ID || "", spec.body);
      cardId = issued.cardId;
    }
    if (cardId) {
      await auth.supabase.from("crm_visa_cards").upsert({
        booking_id: b.id,
        pliant_card_id: cardId,
        ceiling_cents: cents,
        countries,
      });
      await rememberPliantCard(service, {
        pliant_card_id: cardId,
        booking_id: b.id,
        customer_id: b.billing_customer_id || b.customer_id,
        label: spec.body.label,
        limit_cents: manual ? undefined : cents,
        currency: "EUR",
      });
    }
  }

  const stay = await openStay(auth.supabase, b);
  if (!stay.ok) return jsonError(stay.error, 400);
  await saveVisaStep(auth.supabase, b.id, country, "paiement", esta);

  const pliant = pliantConfigured();
  return NextResponse.json({
    country,
    phase: pliant ? "paiement" : "paiement",
    ceilingEur: centsToEur(cents),
    fee: `${VISA_OFFICIAL[country].amount} ${VISA_OFFICIAL[country].currency}`,
    rateDate: fx.date,
    liveRate: fx.live,
    cardId,
    pliant,
    hold: paymentHold(pliant),
  });
}
