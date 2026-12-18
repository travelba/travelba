import "server-only";

import { loadSuppressions } from "@/lib/crm/booking-suppression";
import { mergeDossierInto } from "@/lib/crm/dossier-merge";
import { buildImportProposal } from "@/lib/crm/import-proposal";
import { executeInboxPlan, planInboxOrganization, type InboxHandlers } from "@/lib/crm/inbox-organize";
import { screenInboundExtract } from "@/lib/crm/ingest-samples";
import { emptyBookingExtract, parseExtractPayloadSafe } from "@/lib/crm/ingest-types";
import { clientIsMailTraveler } from "@/lib/crm/email-match";
import { namesReferToSamePerson } from "@/lib/crm/person-match";
import { createServiceClient } from "@/lib/supabase/admin";
import { tripDossierFromRows, type TripDossier, type TripPerson } from "@/lib/crm/trip-match";
import type { CrmEmailIngest } from "@/lib/crm/types";

type Admin = ReturnType<typeof createServiceClient>;

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

async function ensureCompanions(admin: Admin, customerId: string, people: TripPerson[]) {
  const { data: customer } = await admin
    .from("crm_customers")
    .select("id, first_name, last_name, email")
    .eq("id", customerId)
    .maybeSingle();
  if (!customer) return;
  const mail = emptyBookingExtract();
  mail.travelers = people.map((person) => ({
    first_name: person.first_name,
    last_name: person.last_name,
  }));
  if (!clientIsMailTraveler(customer, mail)) return;
  const { data } = await admin
    .from("crm_travel_companions")
    .select("id, first_name, last_name")
    .eq("customer_id", customerId);
  const companions = (data || []) as { id: string; first_name: string | null; last_name: string | null }[];
  for (const person of people) {
    if (namesReferToSamePerson(person, customer)) continue;
    if (companions.some((row) => namesReferToSamePerson(person, row))) continue;
    const { data: created } = await admin
      .from("crm_travel_companions")
      .insert({ customer_id: customerId, first_name: person.first_name, last_name: person.last_name })
      .select("id, first_name, last_name")
      .single();
    if (created) companions.push(created as { id: string; first_name: string | null; last_name: string | null });
  }
}

export async function loadInboxDossiers(admin: Admin): Promise<TripDossier[]> {
  const [{ data: bookings }, { data: items }, { data: travelers }, { data: customers }] = await Promise.all([
    admin
      .from("crm_bookings")
      .select("id, reference, title, destination, customer_id, status, start_date, end_date, visible_to_client, archived_at")
      .is("archived_at", null)
      .neq("status", "cancelled"),
    admin
      .from("crm_booking_items")
      .select("booking_id, kind, title, start_at, end_at, details, lifecycle"),
    admin.from("crm_booking_travelers").select("booking_id, first_name, last_name"),
    admin.from("crm_customers").select("id, first_name, last_name, usage_name"),
  ]);
  const peopleByBooking = new Map<string, TripPerson[]>();
  const customersById = new Map(
    ((customers || []) as { id: string; first_name: string | null; last_name: string | null; usage_name?: string | null }[]).map(
      (row) => [row.id, row]
    )
  );
  for (const booking of bookings || []) {
    const holder = booking.customer_id ? customersById.get(booking.customer_id) : undefined;
    const people: TripPerson[] = [];
    if (holder?.first_name || holder?.last_name) {
      people.push({ first_name: holder.first_name || "", last_name: holder.last_name || "" });
    }
    if (holder?.usage_name && holder.first_name) {
      people.push({ first_name: holder.first_name, last_name: holder.usage_name });
    }
    peopleByBooking.set(booking.id, people);
  }
  for (const traveler of travelers || []) {
    const list = peopleByBooking.get(traveler.booking_id) || [];
    list.push({ first_name: traveler.first_name || "", last_name: traveler.last_name || "" });
    peopleByBooking.set(traveler.booking_id, list);
  }
  const itemsByBooking = new Map<string, NonNullable<typeof items>>();
  for (const item of items || []) {
    const list = itemsByBooking.get(item.booking_id) || [];
    list.push(item);
    itemsByBooking.set(item.booking_id, list);
  }
  return (bookings || []).map((booking) =>
    tripDossierFromRows({
      booking,
      items: itemsByBooking.get(booking.id) || [],
      people: peopleByBooking.get(booking.id) || [],
    })
  );
}

/** Après le parse : un seul dossier caché, avec les cartes et les voyageurs. Aucun message. */
export async function organizeInboundMail(id: string) {
  const admin = createServiceClient();
  const { data } = await admin.from("crm_email_ingest").select("*").eq("id", id).maybeSingle();
  if (!data) return { attached: false, bookingId: null };
  const row = data as CrmEmailIngest;
  if (row.status !== "parsed" && row.status !== "matched") return { attached: false, bookingId: null };
  if (row.created_booking_id) return { attached: false, bookingId: row.created_booking_id };
  const { ensureWave1Cutoff } = await import("@/lib/crm/email-wave1-run");
  const { mailUsesWave1 } = await import("@/lib/crm/email-wave1");
  const cutoff = await ensureWave1Cutoff(admin);
  if (mailUsesWave1(row.received_at, cutoff)) {
    const { applyMailDecision } = await import("@/lib/crm/email-decision-run");
    const result = await applyMailDecision(admin, row, { wave1: true });
    return { attached: result.applied, bookingId: result.bookingId };
  }
  const screened = screenInboundExtract(parseExtractPayloadSafe(row.extract), { receivedAt: row.received_at });
  const extract = screened.extract;
  const warnings = Array.isArray(row.warnings) ? [...row.warnings] : [];
  for (const warning of screened.warnings) {
    if (!warnings.some((known) => known.message === warning.message)) warnings.push(warning);
  }
  if (screened.warnings.length && warnings.length !== (Array.isArray(row.warnings) ? row.warnings.length : 0)) {
    await admin.from("crm_email_ingest").update({ warnings }).eq("id", id);
  }
  const unreadTicket = warnings.some((warning) => warning.message === "Le billet électronique n’a pas pu être lu.");
  let dossiers: TripDossier[] = [];
  let suppressions: Awaited<ReturnType<typeof loadSuppressions>> = [];
  let holder: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    usage_name: string | null;
    email: string | null;
  } | null = null;
  try {
    [dossiers, suppressions] = await Promise.all([loadInboxDossiers(admin), loadSuppressions(admin)]);
    if (row.suggested_customer_id) {
      const { data: customer } = await admin
        .from("crm_customers")
        .select("id, first_name, last_name, usage_name, email")
        .eq("id", row.suggested_customer_id)
        .maybeSingle();
      holder = customer;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Le séjour n’a pas pu être constitué.";
    await admin.from("crm_email_ingest").update({ error: message }).eq("id", id);
    return { attached: false, bookingId: null };
  }
  const plan = planInboxOrganization({
    extract,
    fromEmail: row.from_email,
    dossiers,
    suppressions,
    customerId: holder?.id || null,
    customer: holder,
    unreadTicket,
  });
  try {
    const handlers: InboxHandlers = {
      ensureCompanions: (customerId, people) => ensureCompanions(admin, customerId, people),
      findCustomerByName: async (firstName, lastName) => {
        const { data: named } = await admin.from("crm_customers").select("id, first_name, last_name").ilike("last_name", lastName);
        const hits = (named || []).filter(
          (person) => fold(person.first_name) === fold(firstName) && fold(person.last_name) === fold(lastName)
        );
        if (hits.length > 1) return "several";
        return (hits[0]?.id as string | undefined) || null;
      },
      createCustomer: async (input) => {
        const { data: created, error } = await admin
          .from("crm_customers")
          .insert({
            email: input.email,
            first_name: input.firstName,
            last_name: input.lastName,
            language: "fr",
          })
          .select("id")
          .single();
        if (error?.code === "23505" && input.email) {
          const { data: existing } = await admin.from("crm_customers").select("id").eq("email", input.email).maybeSingle();
          if (existing?.id) return existing.id as string;
        }
        if (error || !created?.id) throw new Error("Création de la fiche impossible.");
        return created.id as string;
      },
      persist: async (customerId, next) => {
        const { loadEmailIngestFiles } = await import("@/lib/crm/email-ingest");
        const { persistNewBookingFromExtract } = await import("@/lib/crm/ingest-booking");
        const files = await loadEmailIngestFiles(row);
        const booking = await persistNewBookingFromExtract({
          customerId,
          extract: next,
          files,
          status: "draft",
          visibleToClient: false,
          emailIngestId: row.id,
        });
        await admin
          .from("crm_bookings")
          .update({ visible_to_client: false, status: "draft", notes_client: null })
          .eq("id", booking.id);
        return { id: booking.id };
      },
      apply: async (bookingId, customerId, next) => {
        const { loadEmailIngestFiles } = await import("@/lib/crm/email-ingest");
        const { applyReplacementToBooking } = await import("@/lib/crm/ingest-booking");
        const files = await loadEmailIngestFiles(row);
        await applyReplacementToBooking({
          bookingId,
          customerId,
          extract: next,
          files,
          visibleToClient: false,
          emailIngestId: row.id,
          automatic: true,
        });
      },
      merge: (keepId, dropId) => mergeDossierInto(admin, keepId, dropId),
      markAttached: async (bookingId, customerId, created) => {
        await admin
          .from("crm_email_ingest")
          .update({
            status: "attached",
            suggested_booking_id: bookingId,
            suggested_customer_id: customerId,
            created_booking_id: created ? bookingId : row.created_booking_id,
            error: null,
          })
          .eq("id", row.id);
      },
      propose: async (bookingId, customerId) => {
        const { data: booking } = await admin
          .from("crm_bookings")
          .select("id, reference, title, destination")
          .eq("id", bookingId)
          .maybeSingle();
        const label = booking?.reference
          ? `${booking.reference}${booking.title || booking.destination ? ` — ${booking.title || booking.destination}` : ""}`
          : "Séjour";
        const candidate = {
          customer_id: customerId,
          booking_id: bookingId,
          label,
          reason: "Séjour déjà Visible",
          score: 88,
        };
        const previous = Array.isArray(row.candidates) ? row.candidates : [];
        const candidates = previous.some((item) => item.booking_id === bookingId)
          ? previous
          : [candidate, ...previous];
        await admin
          .from("crm_email_ingest")
          .update({
            suggested_booking_id: bookingId,
            suggested_customer_id: customerId,
            candidates,
          })
          .eq("id", row.id);
        const { data: stayItems } = await admin
          .from("crm_booking_items")
          .select("id, kind, title, confirmation_ref, start_at, end_at, details, lifecycle, amount, include_in_ledger")
          .eq("booking_id", bookingId);
        const proposal = buildImportProposal(extract, stayItems || []);
        const { data: existing } = await admin
          .from("crm_import_proposals")
          .select("id")
          .eq("email_ingest_id", row.id)
          .limit(1);
        if ((existing || []).length) {
          await admin
            .from("crm_import_proposals")
            .update({ booking_id: bookingId, conflict: proposal.conflict, ops: proposal.ops })
            .eq("email_ingest_id", row.id);
          return;
        }
        const { error } = await admin.from("crm_import_proposals").insert({
          email_ingest_id: row.id,
          booking_id: bookingId,
          confidence: null,
          conflict: proposal.conflict,
          ops: proposal.ops,
        });
        if (error) console.error("[import] proposition non enregistrée");
      },
      hold: async (message) => {
        if (warnings.some((warning) => warning.message === message)) return;
        await admin
          .from("crm_email_ingest")
          .update({ warnings: [...warnings, { file: "séjour", message }], error: null })
          .eq("id", row.id);
      },
    };
    return await executeInboxPlan(plan, extract, handlers);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Le séjour n’a pas pu être constitué.";
    await admin.from("crm_email_ingest").update({ error: message }).eq("id", id);
    return { attached: false, bookingId: null };
  }
}
