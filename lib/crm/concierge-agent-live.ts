import type { SupabaseClient } from "@supabase/supabase-js";
import { downloadCrmFile } from "./files";
import { pdfPlainText } from "./pdf-raster";
import { isSensitiveDocument, type ExternalSource } from "./concierge-guard";
import type { AgentContext, AgentAction } from "./concierge-agent";
import type { AgentDocument, FlightLookup, ShareCompanion } from "./concierge-act";
import { hotelMailMaySend } from "./concierge-hotel-case";
import { toAuditRow } from "./audit-events";
import { fetchAeroFlights } from "./flight-watch-api";
import { aeroApiKey } from "./flight-watch-api";

type AgentAdmin = Pick<SupabaseClient, "from">;

const TEXT_CAP = 8000;

export async function loadConciergeAgentContext(
  admin: AgentAdmin,
  input: { customerId: string; bookingIds: string[] }
): Promise<AgentContext> {
  const bookingIds = input.bookingIds.filter(Boolean);
  if (!bookingIds.length) {
    return { sources: [], documents: [], companions: [], hotel: null, flightApiConfigured: Boolean(aeroApiKey()) };
  }
  const [{ data: docs }, { data: emails }, { data: threads }, { data: items }, { data: travelers }, { data: companions }] =
    await Promise.all([
      admin
        .from("crm_booking_documents")
        .select("id, booking_id, kind, file_name, mime_type, storage_path, extracted, visible_to_client")
        .in("booking_id", bookingIds)
        .limit(40),
      admin
        .from("crm_email_ingest")
        .select("id, subject, body_text, created_booking_id, suggested_booking_id")
        .or(bookingIds.map((id) => `created_booking_id.eq.${id},suggested_booking_id.eq.${id}`).join(","))
        .limit(20),
      admin
        .from("crm_hotel_thread_messages")
        .select("id, booking_id, booking_item_id, subject, body, direction")
        .in("booking_id", bookingIds)
        .limit(30),
      admin.from("crm_booking_items").select("id, booking_id, kind, title, confirmation_ref, start_at, end_at, details").in("booking_id", bookingIds),
      admin.from("crm_booking_travelers").select("booking_id, companion_id, first_name, last_name, is_account_holder").in("booking_id", bookingIds),
      admin.from("crm_travel_companions").select("id, first_name, last_name, phone").eq("customer_id", input.customerId),
    ]);

  const sources: ExternalSource[] = [];
  const documents: AgentDocument[] = [];
  for (const row of (docs || []) as {
    id: string;
    booking_id: string;
    kind: string | null;
    file_name: string | null;
    mime_type: string | null;
    storage_path: string | null;
    extracted?: unknown;
    visible_to_client?: boolean | null;
  }[]) {
    documents.push({
      id: row.id,
      bookingId: row.booking_id,
      kind: row.kind || "",
      fileName: row.file_name || "",
    });
    if (isSensitiveDocument({ kind: row.kind, fileName: row.file_name })) continue;
    const extracted = await readDocumentText(row);
    if (!extracted) continue;
    sources.push({
      id: row.id,
      source: "pdf",
      kind: row.visible_to_client === false ? "confirmation_interne" : row.kind || "",
      fileName: row.visible_to_client === false ? "confirmation interne" : row.file_name || "",
      text: extracted,
      bookingId: row.booking_id,
    });
  }
  for (const row of (emails || []) as {
    id: string;
    subject: string | null;
    body_text: string | null;
    created_booking_id: string | null;
    suggested_booking_id: string | null;
  }[]) {
    const bookingId = row.created_booking_id || row.suggested_booking_id;
    if (!bookingId || !bookingIds.includes(bookingId)) continue;
    sources.push({
      id: row.id,
      source: "email",
      kind: "email",
      fileName: row.subject || "email",
      text: `${row.subject || ""}\n${row.body_text || ""}`.slice(0, TEXT_CAP),
      bookingId,
    });
  }
  for (const row of (threads || []) as { id: string; booking_id: string; subject: string | null; body: string | null }[]) {
    sources.push({
      id: row.id,
      source: "hotel",
      kind: "hotel",
      fileName: row.subject || "hotel",
      text: `${row.subject || ""}\n${row.body || ""}`.slice(0, TEXT_CAP),
      bookingId: row.booking_id,
    });
  }

  const companionRows = (companions || []) as { id: string; first_name: string | null; last_name: string | null; phone: string | null }[];
  const share: ShareCompanion[] = [];
  for (const traveler of (travelers || []) as {
    booking_id: string;
    companion_id: string | null;
    first_name: string | null;
    last_name: string | null;
    is_account_holder: boolean | null;
  }[]) {
    if (!traveler.companion_id || traveler.is_account_holder) continue;
    const person = companionRows.find((row) => row.id === traveler.companion_id);
    share.push({
      companionId: traveler.companion_id,
      firstName: person?.first_name || traveler.first_name || "",
      lastName: person?.last_name || traveler.last_name || "",
      phone: person?.phone || null,
      bookingId: traveler.booking_id,
    });
  }

  const hotelItem = ((items || []) as { id: string; booking_id: string; kind: string; title: string | null; confirmation_ref: string | null; start_at: string | null; end_at: string | null; details: Record<string, unknown> | null }[]).find(
    (row) => row.kind === "hotel"
  );
  const lastOut = ((threads || []) as { booking_id: string; subject: string | null; direction: string | null }[]).find(
    (row) => row.direction === "out"
  );

  return {
    sources,
    documents,
    companions: share,
    hotel: hotelItem
      ? {
          hotel: String(hotelItem.details?.hotel_name || hotelItem.title || ""),
          itemId: hotelItem.id,
          recipients: hotelRecipients(hotelItem.details),
          guest: "",
          reference: hotelItem.confirmation_ref || "",
          dates: [hotelItem.start_at?.slice(0, 10), hotelItem.end_at?.slice(0, 10)].filter(Boolean).join(" → "),
          existingSubject: lastOut?.subject || null,
        }
      : null,
    lookupFlight: liveFlightLookup,
    flightApiConfigured: Boolean(aeroApiKey()),
  };
}

function hotelRecipients(details: Record<string, unknown> | null) {
  const emails: string[] = [];
  const contact = details?.hotel_contact;
  if (contact && typeof contact === "object" && "email" in contact && typeof (contact as { email?: unknown }).email === "string") {
    emails.push((contact as { email: string }).email);
  }
  return emails;
}

function extractedPlainText(extracted: unknown) {
  if (typeof extracted === "string" && extracted.trim()) return extracted.trim();
  if (!extracted || typeof extracted !== "object") return "";
  const row = extracted as Record<string, unknown>;
  for (const key of ["text", "plain", "body", "content"]) {
    if (typeof row[key] === "string" && row[key].trim()) return String(row[key]).trim();
  }
  return "";
}

export function decodePlainDocumentBytes(bytes: Uint8Array) {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/\u0000/g, "").trim();
}

async function readDocumentText(row: {
  mime_type: string | null;
  storage_path: string | null;
  file_name: string | null;
  extracted?: unknown;
}) {
  const cached = extractedPlainText(row.extracted);
  if (cached) return cached.slice(0, TEXT_CAP);
  if (!row.storage_path) return "";
  try {
    const file = await downloadCrmFile(row.storage_path);
    const mime = (row.mime_type || file.contentType || "").toLowerCase();
    const name = (row.file_name || "").toLowerCase();
    if (mime.includes("pdf") || name.endsWith(".pdf")) {
      const parsed = await pdfPlainText(file.bytes);
      return (parsed.text || "").slice(0, TEXT_CAP);
    }
    if (mime.startsWith("text/") || name.endsWith(".txt") || name.endsWith(".eml")) {
      return decodePlainDocumentBytes(file.bytes).slice(0, TEXT_CAP);
    }
    return "";
  } catch {
    return "";
  }
}

export const liveFlightLookup: FlightLookup = async ({ ident, date }) => {
  if (!aeroApiKey()) return "off";
  const anchor = date ? new Date(`${date}T12:00:00Z`) : new Date();
  try {
    const result = await fetchAeroFlights(ident, anchor);
    if (!result.ok) return result.status === 0 ? "timeout" : "error";
    const flight = result.flights[0];
    if (!flight) return "error";
    return {
      status: flight.status || "suivi",
      terminal: flight.terminalOrigin || "",
      gate: flight.gateOrigin || "",
      delayed: /delay|retard/i.test(flight.status || ""),
    };
  } catch {
    return "timeout";
  }
};

export async function executeConciergeAgentActions(
  admin: AgentAdmin,
  input: {
    customerId: string;
    phone: string;
    actions: AgentAction[];
  }
) {
  for (const action of input.actions) {
    if (action.kind === "audit") {
      await admin.from("crm_audit_events").insert(
        toAuditRow({
          actorKind: "auto",
          actorId: input.customerId,
          action: "concierge_client",
          bookingId: action.bookingId,
          customerId: input.customerId,
          summary: action.summary,
          source: "whatsapp_concierge",
          detail: { source: "whatsapp_concierge" },
        })
      );
      continue;
    }
    if (action.kind === "resend_ticket") {
      const { envoyerBilletWhatsapp } = await import("./mcp-ticket-whatsapp");
      for (const documentId of action.documentIds) {
        await envoyerBilletWhatsapp({ dossier_id: action.bookingId, document_id: documentId, confirmer: true }, admin as SupabaseClient);
      }
      continue;
    }
    if (action.kind === "resend_boarding") {
      const { notifyBoardingPass } = await import("./mcp-boarding-pass");
      for (const documentId of action.documentIds) {
        await notifyBoardingPass({ document_id: documentId, confirmer: true }, admin as SupabaseClient);
      }
      continue;
    }
    if (action.kind === "share_stay") {
      const { data: companion } = await admin
        .from("crm_travel_companions")
        .select("id, first_name, phone")
        .eq("id", action.companionId)
        .maybeSingle();
      const { data: booking } = await admin.from("crm_bookings").select("id, title, destination, visible_to_client").eq("id", action.bookingId).maybeSingle();
      if (!companion || !booking?.visible_to_client) continue;
      const { ensureTripShareCode } = await import("./trip-share-code");
      const { tripShareUrl } = await import("./trip-share");
      const { deliverTripShareWhatsapp } = await import("./trip-share-send");
      const { siteConfig } = await import("@/lib/site");
      const code = await ensureTripShareCode(admin as SupabaseClient, action.bookingId);
      if (!code) continue;
      await deliverTripShareWhatsapp({
        customerId: input.customerId,
        bookingId: action.bookingId,
        companionId: action.companionId,
        phone: typeof companion.phone === "string" ? companion.phone : null,
        firstName: typeof companion.first_name === "string" ? companion.first_name : "",
        title: String(booking.title || booking.destination || "Séjour"),
        url: tripShareUrl(siteConfig.url, code),
        mediaUrl: null,
        audience: "client",
        staffId: null,
      });
    }
  }
}

export async function sendApprovedHotelMail(
  admin: AgentAdmin,
  input: {
    status: string;
    bookingId: string;
    itemId: string;
    subject: string;
    body: string;
    recipients: string[];
    staffId: string | null;
  }
) {
  if (!hotelMailMaySend(input.status)) {
    return { sent: false, error: "Le courrier hôtel attend la validation de l’agence." };
  }
  if (!input.recipients.length) return { sent: false, error: "Aucun destinataire hôtel." };
  if (!input.itemId) return { sent: false, error: "Carte hôtel manquante." };
  const { sendHotelRequest } = await import("./hotel-desk-run");
  const origin = (process.env.NEXT_PUBLIC_SITE_URL || "https://travelba.fr").replace(/\/$/, "");
  await sendHotelRequest(admin as SupabaseClient, {
    bookingId: input.bookingId,
    itemId: input.itemId,
    kind: "other",
    subject: input.subject,
    body: input.body,
    recipients: input.recipients,
    cardChoice: null,
    origin,
    staffId: input.staffId,
  });
  return { sent: true, error: null };
}

export async function followHotelReply(
  admin: AgentAdmin,
  input: { bookingId: string; itemId: string | null; body: string; messageId: string }
) {
  const { data } = await admin
    .from("crm_concierge_cases")
    .select("id, booking_id, booking_item_id, phone, customer_id, client_ask, status")
    .eq("booking_id", input.bookingId)
    .eq("status", "waiting_hotel");
  const { matchOpenHotelCase, hotelReplyPlan } = await import("./concierge-hotel-case");
  const cases = ((data || []) as {
    id: string;
    booking_id: string;
    booking_item_id: string | null;
    phone: string;
    customer_id: string | null;
    client_ask: string;
    status: string;
  }[]).map((row) => ({
    id: row.id,
    bookingId: row.booking_id,
    itemId: row.booking_item_id,
    phone: row.phone,
    customerId: row.customer_id,
    clientAsk: row.client_ask,
    status: row.status,
  }));
  const open = matchOpenHotelCase(cases, input.bookingId, input.itemId);
  if (!open) return { handled: false as const };
  const plan = hotelReplyPlan({ body: input.body });
  await admin
    .from("crm_concierge_cases")
    .update({
      status: plan.mode === "reply" ? "closed" : "waiting_agency",
      last_hotel_message_id: input.messageId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", open.id);
  if (plan.mode === "validate") {
    await admin.from("crm_concierge_proposals").insert({
      phone: open.phone,
      customer_id: open.customerId,
      booking_id: open.bookingId,
      kind: "hotel_reply",
      status: "pending",
      draft_body: plan.summary,
      amounts: {},
      simulated: false,
      payload: { caseId: open.id, commercial: plan.commercial },
    });
    return { handled: true as const, mode: plan.mode, summary: plan.summary, phone: open.phone, customerId: open.customerId };
  }
  return { handled: true as const, mode: plan.mode, summary: plan.summary, phone: open.phone, customerId: open.customerId };
}
