import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "@/lib/crm/audit-events";
import { CLIENT_A_VERIFIER } from "@/lib/crm/client-review";
import { IMPORT_AUTO_NOTE } from "@/lib/crm/email-detach";
import { autoAttachNotBefore } from "@/lib/crm/email-flight-deposit";
import { missingRematchColumn } from "@/lib/crm/email-rematch-queue";
import { parseExtractPayloadSafe } from "@/lib/crm/ingest-types";
import { foldName } from "@/lib/crm/person-match";
import {
  closedRereadAt,
  collectReservationRefs,
  provisionalStayNote,
  REMATCH_CLOSED_MESSAGE,
  type ReferenceBooking,
  type ReservationMail,
} from "@/lib/crm/reservation-open";
import type { CrmEmailIngest } from "@/lib/crm/types";

type ProvisionalOpen = {
  firstName: string;
  lastName: string;
  verify: true;
  travelers: { first_name: string; last_name: string }[];
  suggestion: { customerId: string; label: string; score: number } | null;
  refs: string[];
};

function samePerson(
  row: { first_name?: string | null; last_name?: string | null },
  firstName: string,
  lastName: string
) {
  return foldName(row.first_name) === foldName(firstName) && foldName(row.last_name) === foldName(lastName);
}

function missingStaffNote(error: { code?: string | null; message?: string | null } | null) {
  if (!error) return false;
  const message = error.message || "";
  if (message.includes("staff_note")) return true;
  return (error.code === "42703" || error.code === "PGRST204") && message.length === 0;
}

async function findCustomerId(admin: SupabaseClient, firstName: string, lastName: string) {
  const { data, error } = await admin
    .from("crm_customers")
    .select("id, first_name, last_name")
    .ilike("last_name", lastName);
  if (error) throw new Error("Lecture des fiches impossible.");
  const hits = (data || []).filter((row) => samePerson(row, firstName, lastName));
  if (hits.length > 1) throw new Error("Plusieurs fiches portent ce nom.");
  return (hits[0]?.id as string | undefined) || null;
}

async function createProvisionalCustomer(
  admin: SupabaseClient,
  firstName: string,
  lastName: string,
  note: string
) {
  const withNote = await admin
    .from("crm_customers")
    .insert({
      email: null,
      first_name: firstName,
      last_name: lastName,
      language: "fr",
      staff_note: note,
    })
    .select("id")
    .single();
  if (!withNote.error && withNote.data?.id) return withNote.data.id as string;
  if (!missingStaffNote(withNote.error)) throw new Error("Création de la fiche impossible.");
  const plain = await admin
    .from("crm_customers")
    .insert({
      email: null,
      first_name: firstName,
      last_name: lastName,
      language: "fr",
    })
    .select("id")
    .single();
  if (plain.error || !plain.data?.id) throw new Error("Création de la fiche impossible.");
  return plain.data.id as string;
}

async function findBookingByRefs(admin: SupabaseClient, refs: string[]) {
  const codes = [...new Set(refs.map((ref) => ref.trim()).filter(Boolean))];
  if (!codes.length) return null;
  const filter = codes.map((code) => `confirmation_ref.ilike.${code}`).join(",");
  const { data, error } = await admin
    .from("crm_booking_items")
    .select("booking_id, confirmation_ref")
    .or(filter)
    .limit(20);
  if (error) return null;
  const ids = [...new Set((data || []).map((row) => row.booking_id).filter(Boolean))];
  if (ids.length !== 1) return null;
  const { data: booking } = await admin
    .from("crm_bookings")
    .select("id, customer_id, status")
    .eq("id", ids[0])
    .maybeSingle();
  if (!booking?.id || !booking.customer_id || booking.status === "cancelled") return null;
  return { bookingId: booking.id as string, customerId: booking.customer_id as string };
}

/** Mails encore en file, pour regrouper un PNR et choisir le titulaire. */
export async function loadOpenReservationMails(admin: SupabaseClient): Promise<ReservationMail[]> {
  const { data, error } = await admin
    .from("crm_email_ingest")
    .select("id, received_at, extract, candidates")
    .in("status", ["parsed", "matched"])
    .not("extract", "is", null)
    .gte("received_at", autoAttachNotBefore())
    .limit(500);
  if (error || !data) return [];
  return data.map((row) => ({
    id: row.id as string,
    receivedAt: (row.received_at as string | null) || null,
    extract: parseExtractPayloadSafe(row.extract),
    candidates: (row.candidates as ReservationMail["candidates"]) || [],
  }));
}

/**
 * Ouvre le séjour d’un client non prouvé. Même nom : la fiche déjà créée est reprise.
 * Même référence : le dossier déjà ouvert est repris. Aucune invitation, séjour caché.
 */
export async function openProvisionalStayFromMail(
  admin: SupabaseClient,
  row: CrmEmailIngest,
  provisional: ProvisionalOpen
) {
  const existing = await findBookingByRefs(admin, provisional.refs);
  const { autoCreateStayFromMail, autoSettleStay } = await import("@/lib/crm/email-stay-open-run");
  if (existing) {
    const settled = await autoSettleStay(admin, row, {
      bookingId: existing.bookingId,
      customerId: existing.customerId,
      reason: "Même réservation",
    });
    return { wrote: settled.wrote, bookingId: existing.bookingId };
  }
  const found = await findCustomerId(admin, provisional.firstName, provisional.lastName);
  const note = provisionalStayNote(provisional.suggestion);
  const customerId = found || (await createProvisionalCustomer(admin, provisional.firstName, provisional.lastName, note));
  if (!found) {
    const noted = await admin.from("crm_customers").update({ staff_note: note }).eq("id", customerId);
    if (noted.error && !missingStaffNote(noted.error)) {
      console.error("[import] mention client à vérifier non écrite");
    }
  }
  const current = row.extract ? parseExtractPayloadSafe(row.extract) : null;
  const extract = current
    ? {
        ...current,
        travelers: provisional.travelers,
        customer_first_name: provisional.firstName,
        customer_last_name: provisional.lastName,
      }
    : current;
  const result = await autoCreateStayFromMail(admin, { ...row, extract }, customerId);
  if (!result.wrote || !result.bookingId) return { wrote: false as const };
  await admin
    .from("crm_bookings")
    .update({
      notes_internal: [IMPORT_AUTO_NOTE, note].join("\n"),
      notes_client: null,
      visible_to_client: false,
      status: "draft",
    })
    .eq("id", result.bookingId);
  await admin.from("crm_audit_events").insert(
    toAuditRow({
      actorKind: "auto",
      action: "auto_create",
      emailIngestId: row.id,
      bookingId: result.bookingId,
      customerId,
      summary: `${CLIENT_A_VERIFIER} : ${provisional.firstName} ${provisional.lastName}.`,
      detail: provisional.suggestion
        ? {
            suggestion_customer_id: provisional.suggestion.customerId,
            suggestion_score: provisional.suggestion.score,
          }
        : { verify: true },
    })
  );
  return { wrote: true as const, bookingId: result.bookingId };
}

/** Le cron laisse ce mail dans la file, sans le relire en boucle. */
export async function closeUnopenableReread(
  admin: SupabaseClient,
  row: Pick<CrmEmailIngest, "id" | "warnings">
) {
  const warnings = Array.isArray(row.warnings) ? row.warnings : [];
  const next = warnings.some((warning) => warning.message === REMATCH_CLOSED_MESSAGE)
    ? warnings
    : [...warnings, { file: "relecture", message: REMATCH_CLOSED_MESSAGE }];
  const update = await admin
    .from("crm_email_ingest")
    .update({
      warnings: next,
      rematch_attempted_at: closedRereadAt(),
    })
    .eq("id", row.id);
  if (update.error && missingRematchColumn(update.error)) {
    await admin.from("crm_email_ingest").update({ warnings: next }).eq("id", row.id);
  }
}

function foldRef(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Dossiers qui portent déjà une de ces références. Plusieurs dossiers : on n’en choisit pas. */
export async function loadBookingsForRefs(admin: SupabaseClient, refs: string[]): Promise<ReferenceBooking[]> {
  const wanted = [...new Set(refs.map(foldRef).filter(Boolean))];
  if (!wanted.length) return [];
  const itemFilter = wanted.map((ref) => `confirmation_ref.ilike.${ref}`).join(",");
  const [items, attached] = await Promise.all([
    admin.from("crm_booking_items").select("booking_id, confirmation_ref").or(itemFilter).limit(40),
    admin
      .from("crm_email_ingest")
      .select("created_booking_id, confirmation_refs")
      .eq("status", "attached")
      .not("created_booking_id", "is", null)
      .overlaps("confirmation_refs", wanted)
      .limit(40),
  ]);
  const byBooking = new Map<string, Set<string>>();
  const add = (bookingId: string | null | undefined, ref: string | null | undefined) => {
    if (!bookingId || !ref) return;
    const code = foldRef(ref);
    if (!wanted.includes(code)) return;
    const set = byBooking.get(bookingId) || new Set<string>();
    set.add(code);
    byBooking.set(bookingId, set);
  };
  for (const row of items.data || []) add(row.booking_id as string, row.confirmation_ref as string);
  for (const row of attached.data || []) {
    for (const ref of (row.confirmation_refs as string[] | null) || []) add(row.created_booking_id as string, ref);
  }
  const ids = [...byBooking.keys()];
  if (!ids.length) return [];
  const { data: bookings } = await admin.from("crm_bookings").select("id, customer_id, reference, title, status").in("id", ids);
  return (bookings || [])
    .filter((row) => row.status !== "cancelled")
    .map((row) => ({
      bookingId: row.id as string,
      customerId: (row.customer_id as string | null) || null,
      reference: row.reference as string,
      title: (row.title as string | null) || null,
      refs: [...(byBooking.get(row.id as string) || [])],
    }));
}

/**
 * Dépose le mail sur le dossier de la référence. Ne crée ni dossier ni fiche.
 * Ne change pas la visibilité des pièces déjà là : un e-ticket ou une facture montrés le restent.
 */
export async function attachReferencedMail(
  admin: SupabaseClient,
  row: CrmEmailIngest,
  target: { bookingId: string; customerId: string | null; reference: string }
) {
  if (row.status === "attached" && row.created_booking_id === target.bookingId) {
    return { wrote: false as const, bookingId: target.bookingId };
  }
  const { depositEmailAttachments, markEmailAttached, resolveEmailCardId } = await import("@/lib/crm/email-attach-run");
  const extract = row.extract ? parseExtractPayloadSafe(row.extract) : null;
  const cardId = extract ? await resolveEmailCardId(admin, target.bookingId, extract) : null;
  await depositEmailAttachments(admin, target.bookingId, row.id, row.attachments, cardId, {
    subject: row.subject,
    text: row.body_text,
    html: row.body_html,
  });
  await markEmailAttached(admin, row, {
    bookingId: target.bookingId,
    customerId: target.customerId,
    actorId: null,
    summary: `Mail rattaché au dossier ${target.reference} par sa référence. Les pièces déjà visibles restent visibles.`,
    cards: false,
    auditAction: "auto_attach",
  });
  return { wrote: true as const, bookingId: target.bookingId };
}

/** Remet un mail écarté dans la file du cron, sans le traiter tout de suite. */
export async function releaseReferencedReread(admin: SupabaseClient, row: Pick<CrmEmailIngest, "id" | "warnings">) {
  const warnings = (Array.isArray(row.warnings) ? row.warnings : []).filter(
    (warning) => warning.message !== REMATCH_CLOSED_MESSAGE
  );
  const retryAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const update = await admin
    .from("crm_email_ingest")
    .update({ warnings, rematch_attempted_at: retryAt })
    .eq("id", row.id)
    .in("status", ["parsed", "matched"]);
  if (update.error && missingRematchColumn(update.error)) {
    await admin.from("crm_email_ingest").update({ warnings }).eq("id", row.id).in("status", ["parsed", "matched"]);
  }
}

export function reservationRefsOf(row: Pick<CrmEmailIngest, "subject" | "body_text" | "confirmation_refs" | "extract">) {
  return collectReservationRefs({
    subject: row.subject,
    body: row.body_text,
    confirmationRefs: row.confirmation_refs,
    extract: row.extract ? parseExtractPayloadSafe(row.extract) : null,
  });
}
