import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "@/lib/crm/audit-events";
import { loadSuppressions } from "@/lib/crm/booking-suppression";
import {
  decideMailImport,
  extractForDecision,
  serviceKind,
  serviceSegmentKey,
  withDecisionWarnings,
  type ActiveFlightSegment,
  type ActiveServiceSegment,
  type CardSnapshot,
  type MailCandidate,
} from "@/lib/crm/email-decision";
import { parseExtractPayloadSafe, type BookingExtract } from "@/lib/crm/ingest-types";
import type { CrmEmailIngest } from "@/lib/crm/types";

type Admin = SupabaseClient;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function pnrsOf(extract: BookingExtract) {
  const tokens = new Set<string>();
  for (const item of extract.items || []) {
    for (const value of [item.confirmation_ref, item.details?.pnr]) {
      const token = text(value).toUpperCase();
      if (token) tokens.add(token);
    }
  }
  return [...tokens];
}

function snapshotOf(item: {
  title?: string | null;
  supplier?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  amount?: number | string | null;
}): CardSnapshot {
  const amount =
    typeof item.amount === "number"
      ? item.amount
      : typeof item.amount === "string" && item.amount.trim()
        ? Number(item.amount.replace(/\s/g, "").replace(",", "."))
        : null;
  return {
    title: text(item.title) || null,
    supplier: text(item.supplier) || null,
    confirmation_ref: text(item.confirmation_ref) || null,
    start_at: text(item.start_at) || null,
    end_at: text(item.end_at) || null,
    amount: amount != null && Number.isFinite(amount) ? amount : null,
  };
}

async function loadActiveCards(admin: Admin, customerIds: string[], pnrs: string[]) {
  const empty = { flights: [] as ActiveFlightSegment[], services: [] as ActiveServiceSegment[] };
  if (!customerIds.length) return empty;
  const { data: bookings } = await admin
    .from("crm_bookings")
    .select("id, customer_id, reference, status, archived_at")
    .in("customer_id", customerIds)
    .is("archived_at", null)
    .neq("status", "cancelled");
  const rows = bookings || [];
  const ids = rows.map((row) => row.id as string);
  if (!ids.length) return empty;
  const { data: items } = await admin
    .from("crm_booking_items")
    .select("booking_id, title, supplier, confirmation_ref, start_at, end_at, amount, details, lifecycle, kind")
    .in("booking_id", ids)
    .in("kind", ["flight", "rail", "car", "transfer", "activity", "hotel"]);
  const bookingOf = new Map(rows.map((row) => [row.id as string, row]));
  const wanted = new Set(pnrs);
  const flights: ActiveFlightSegment[] = [];
  const services: ActiveServiceSegment[] = [];
  for (const item of items || []) {
    if (item.lifecycle === "cancelled" || item.lifecycle === "superseded") continue;
    const details = (item.details || {}) as Record<string, unknown>;
    const booking = bookingOf.get(item.booking_id as string);
    if (!booking?.customer_id) continue;
    const snapshot = snapshotOf(item);
    const label = text(booking.reference) || null;
    if (item.kind === "flight") {
      const tokens = [text(item.confirmation_ref), text(details.pnr)].map((value) => value.toUpperCase()).filter(Boolean);
      const day = text(item.start_at).slice(0, 10);
      const flightNumber = text(details.flight_number);
      for (const pnr of new Set(tokens)) {
        if (!wanted.has(pnr) || !day || !flightNumber) continue;
        flights.push({
          bookingId: item.booking_id as string,
          customerId: booking.customer_id as string,
          pnr,
          flightNumber,
          day,
          label,
          snapshot,
        });
      }
      continue;
    }
    if (item.kind === "hotel") {
      const ref = text(item.confirmation_ref).toUpperCase().replace(/\s+/g, "");
      if (!ref) continue;
      services.push({
        bookingId: item.booking_id as string,
        customerId: booking.customer_id as string,
        kind: "hotel",
        key: `hotel:${ref}`,
        label,
        snapshot,
      });
      continue;
    }
    const kind = serviceKind(item.kind);
    const key = serviceSegmentKey({ ...item, details });
    if (!kind || !key) continue;
    services.push({
      bookingId: item.booking_id as string,
      customerId: booking.customer_id as string,
      kind,
      key,
      label,
      snapshot,
    });
  }
  return { flights, services };
}

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

async function homonymCustomers(admin: Admin, firstName: string, lastName: string) {
  const { data } = await admin.from("crm_customers").select("id, first_name, last_name").ilike("last_name", lastName);
  const hits = (data || []).filter(
    (person) => fold(person.first_name || "") === fold(firstName) && fold(person.last_name || "") === fold(lastName)
  );
  return hits.length > 1;
}

function waitingJournal(motif: string) {
  return {
    version: 2 as const,
    regle: "en-attente",
    resume: motif,
    candidats: [],
    cible: { action: "hold", booking_id: null, customer_id: null, motif },
    etapes: [],
    effets: {
      visible_to_client: false as const,
      invitation: false as const,
      prix_vente_conserve: true as const,
      cartes_masquees: true as const,
    },
  };
}

async function persistJournal(
  admin: Admin,
  row: CrmEmailIngest,
  decision: {
    journal: import("@/lib/crm/email-decision").MailDecisionJournal;
    bookingId: string | null;
    customerId: string | null;
  }
) {
  const warnings = withDecisionWarnings(row.warnings, decision.journal);
  const { error: warningError } = await admin.from("crm_email_ingest").update({ warnings }).eq("id", row.id);
  if (warningError) console.error("[import] journal de décision non enregistré");
  row.warnings = warnings as CrmEmailIngest["warnings"];
  const { error } = await admin.from("crm_audit_events").insert(
    toAuditRow({
      actorKind: "auto",
      action: "decision_import",
      emailIngestId: row.id,
      bookingId: decision.bookingId,
      customerId: decision.customerId,
      summary: decision.journal.resume,
      detail: {
        regle: decision.journal.regle,
        cible: decision.journal.cible,
        candidats: decision.journal.candidats,
        etapes: decision.journal.etapes,
        effets: decision.journal.effets,
        evenement: decision.journal.evenement || null,
        diff: decision.journal.diff || [],
      },
    })
  );
  if (error) console.error("[audit] journal de décision non écrit");
}

/**
 * Point d’application unique, après la coupure seulement.
 * Séjour caché, cartes masquées, aucun message, prix de vente non écrasé.
 */
export async function applyMailDecision(
  admin: Admin,
  row: CrmEmailIngest,
  input: {
    wave1: boolean;
    siblings?: import("@/lib/crm/reservation-open").ReservationMail[] | null;
    receivedAt?: string | null;
    /** Faux : le journal est écrit, aucun dossier n’est ouvert. */
    apply?: boolean;
  }
) {
  if (!input.wave1) return { applied: false, bookingId: null as string | null, skipped: true };
  if (row.status === "attached" || row.status === "ignored" || row.status === "grouped" || row.created_booking_id) {
    return { applied: false, bookingId: row.created_booking_id || null, skipped: false };
  }
  const extract = row.extract ? parseExtractPayloadSafe(row.extract) : null;
  if (!extract) return { applied: false, bookingId: null, skipped: false };
  const candidates = (row.candidates || []) as MailCandidate[];
  const customerIds = [
    ...new Set(
      [row.suggested_customer_id, ...candidates.map((row) => row.customer_id || null)].filter(
        (id): id is string => Boolean(id)
      )
    ),
  ];
  let suppressions: Awaited<ReturnType<typeof loadSuppressions>> = [];
  let cards = { flights: [] as ActiveFlightSegment[], services: [] as ActiveServiceSegment[] };
  let customer: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    usage_name: string | null;
    email: string | null;
  } | null = null;
  try {
    const loaded = await Promise.all([
      loadSuppressions(admin),
      loadActiveCards(admin, customerIds, pnrsOf(extract)),
      row.suggested_customer_id
        ? admin
            .from("crm_customers")
            .select("id, first_name, last_name, usage_name, email")
            .eq("id", row.suggested_customer_id)
            .maybeSingle()
            .then((result) => result.data)
        : Promise.resolve(null),
    ]);
    suppressions = loaded[0];
    cards = loaded[1];
    customer = loaded[2];
  } catch (err) {
    console.error("[import] dossiers non lus pour la décision", err instanceof Error ? err.message : "");
    await persistJournal(admin, row, {
      journal: waitingJournal("La décision n’a pas pu lire les dossiers. La file attend."),
      bookingId: null,
      customerId: null,
    });
    return { applied: false, bookingId: null, skipped: false };
  }
  const receivedAt = input.receivedAt || row.received_at;
  const base = {
    extract,
    candidates,
    wave1: true as const,
    receivedAt,
    fromEmail: row.from_email,
    customerId: customer?.id || row.suggested_customer_id,
    customer,
    mailId: row.id,
    siblings: input.siblings || [],
    suppressions,
    activeSegments: cards.flights,
    activeServices: cards.services,
    unreadTicket: (row.warnings || []).some((warning) => warning.message === "Le billet électronique n’a pas pu être lu."),
  };
  let decision = decideMailImport(base);
  if (decision.action === "hold" && decision.journal.regle === "en-attente") {
    const { loadInboxDossiers } = await import("@/lib/crm/inbox-organize-run");
    decision = decideMailImport({ ...base, dossiers: await loadInboxDossiers(admin) });
  }
  if (decision.action === "create_customer" && decision.firstName && decision.lastName) {
    if (await homonymCustomers(admin, decision.firstName, decision.lastName)) {
      const motif = "Plusieurs fiches portent ce nom. La file attend.";
      decision = {
        ...decision,
        action: "hold",
        bookingId: null,
        customerId: null,
        journal: {
          ...decision.journal,
          regle: "homonyme",
          resume: motif,
          cible: { action: "hold", booking_id: null, customer_id: null, motif },
          etapes: decision.journal.etapes.map((row) => ({ ...row, issue: "ignoree", motif })),
        },
      };
    }
  }
  await persistJournal(admin, row, decision);
  if (input.apply === false) return { applied: false, bookingId: decision.bookingId, skipped: false };
  const writable = extractForDecision(extract, decision);
  if (!writable.items?.length || decision.action === "hold" || decision.action === "skip") {
    return { applied: false, bookingId: decision.bookingId, skipped: false };
  }
  const nextRow = { ...row, extract: writable, warnings: withDecisionWarnings(row.warnings, decision.journal) };
  try {
    if (decision.action === "attach" && decision.bookingId && decision.customerId) {
      const { autoSettleStay } = await import("@/lib/crm/email-stay-open-run");
      const result = await autoSettleStay(admin, nextRow, {
        bookingId: decision.bookingId,
        customerId: decision.customerId,
        reason: decision.journal.cible?.motif || decision.journal.regle,
      });
      return { applied: result.wrote, bookingId: decision.bookingId, skipped: false };
    }
    if (decision.action === "create" && decision.customerId) {
      const { autoCreateStayFromMail } = await import("@/lib/crm/email-stay-open-run");
      const result = await autoCreateStayFromMail(admin, nextRow, decision.customerId);
      return { applied: result.wrote, bookingId: result.wrote ? result.bookingId : null, skipped: false };
    }
    if (decision.action === "create_provisional" && decision.provisional) {
      const { openProvisionalStayFromMail } = await import("@/lib/crm/reservation-open-run");
      const result = await openProvisionalStayFromMail(admin, nextRow, decision.provisional);
      return { applied: result.wrote, bookingId: result.wrote ? result.bookingId : null, skipped: false };
    }
    if (decision.action === "create_customer" && decision.firstName && decision.lastName) {
      const { data: created, error } = await admin
        .from("crm_customers")
        .insert({
          email: decision.email,
          first_name: decision.firstName,
          last_name: decision.lastName,
          language: "fr",
        })
        .select("id")
        .single();
      if (error?.code === "23505" && decision.email) {
        const { data: existing } = await admin.from("crm_customers").select("id").eq("email", decision.email).maybeSingle();
        if (!existing?.id) return { applied: false, bookingId: null, skipped: false };
        const { autoCreateStayFromMail } = await import("@/lib/crm/email-stay-open-run");
        const result = await autoCreateStayFromMail(admin, nextRow, existing.id as string);
        return { applied: result.wrote, bookingId: result.wrote ? result.bookingId : null, skipped: false };
      }
      if (error || !created?.id) return { applied: false, bookingId: null, skipped: false };
      const { autoCreateStayFromMail } = await import("@/lib/crm/email-stay-open-run");
      const result = await autoCreateStayFromMail(admin, nextRow, created.id as string);
      return { applied: result.wrote, bookingId: result.wrote ? result.bookingId : null, skipped: false };
    }
  } catch (err) {
    console.error("[import] décision non appliquée", err instanceof Error ? err.message : "");
  }
  return { applied: false, bookingId: null, skipped: false };
}
