import "server-only";
import { noteWhatsappBotMessage } from "./whatsapp-bot-webhook";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "./audit-events";
import {
  boardingPassChannelBlock,
  boardingPassContentVariables,
  boardingPassFields,
  boardingPassFileName,
  boardingPassJournal,
  boardingPassPreview,
  boardingPassRecipientPlan,
  boardingPassTemplateForCount,
  BOARDING_PASS_TEMPLATE_ENV,
  checkinAirportPreview,
  checkinAirportVariables,
  checkinJournal,
  isBoardingPassFile,
  type BoardingPassFields,
  type CheckinSituation,
} from "./boarding-pass-whatsapp";
import { boardingPassSignedPath } from "./boarding-pass-link";
import { boardingPassAlreadyDelivered } from "./boarding-pass-dedupe";
import { downloadCrmFile } from "./files";
import { greetingGivenName } from "./identity";
import { findWalletDocumentId } from "./pkpass";
import { piecesActives } from "./dossier-piece";
import { queryWithOptionalColumn } from "./optional-column";
import { deliverWalletNotice } from "./wallet-pass-notify";
import { syncCheckinSent } from "./online-checkin-db";
import { createServiceClient } from "@/lib/supabase/admin";
import { resolveContentSid } from "./twilio-content-sid";
import { airportPushCopy, boardingPushCopy } from "./push-copy";
import { sendCustomerPush } from "./push-notices";
import { sendContentTemplate } from "./whatsapp";
import { sendGuardedContentTemplate } from "./whatsapp-dispatch";
import { copyTravelNoticeToSpouses } from "./travel-whatsapp-fanout";

type CardInput = {
  documentId?: string;
  firstName?: string;
  lastName?: string;
  flight?: string;
  route?: string;
  when?: string;
  seat?: string;
};

export type BoardingPassSendInput = {
  confirm?: boolean;
  mode?: string;
  cards?: CardInput[];
  notice?: {
    firstName?: string;
    flight?: string;
    route?: string;
    when?: string;
    situation?: string;
  };
};

async function walletDocuments(supabase: SupabaseClient, bookingId: string) {
  try {
    const result = await queryWithOptionalColumn(
      (columns) => supabase.from("crm_booking_documents").select(columns).eq("booking_id", bookingId),
      "id, file_name, mime_type",
      "extracted"
    );
    if (result.error || !Array.isArray(result.data)) return [];
    return piecesActives(
      result.data as unknown as { id: string; file_name?: string | null; mime_type?: string | null; extracted?: unknown }[]
    );
  } catch {
    return [];
  }
}

function situationOf(value: string | undefined): CheckinSituation | null {
  if (value === "echec" || value === "comptoir") return value;
  return null;
}

async function journal(input: {
  customerId: string;
  authUserId: string | null;
  bookingId: string;
  staffId: string;
  action: string;
  summary: string;
  detail: string | null;
  templateKey: string;
  body: string;
  twilioSid: string;
  documentId?: string;
  mediaPath?: string | null;
  flight?: string;
  firstName?: string;
  seat?: string;
}) {
  const admin = createServiceClient();
  const activity = await admin.from("crm_customer_activity").insert({
    customer_id: input.customerId,
    auth_user_id: input.authUserId,
    action: input.action,
    summary: input.summary,
    detail: input.detail,
    booking_id: input.bookingId,
  });
  if (activity.error) console.error("[carte-embarquement] journal", activity.error.code ?? "?");
  const audit = await admin.from("crm_audit_events").insert(
    toAuditRow({
      actorKind: "human",
      actorId: input.staffId,
      action: input.action,
      bookingId: input.bookingId,
      customerId: input.customerId,
      summary: input.summary,
      detail: input.detail ? { route: input.detail } : {},
    })
  );
  if (audit.error) console.error("[carte-embarquement] audit", audit.error.code ?? "?");
  const message = await admin.from("crm_whatsapp_messages").insert({
    customer_id: input.customerId,
    booking_id: input.bookingId,
    direction: "outbound",
    template_key: input.templateKey,
    body: input.body,
    twilio_sid: input.twilioSid,
    status: "sent",
    media_path: input.mediaPath || null,
    ...(input.documentId
      ? {
          payload: {
            document_id: input.documentId,
            flight: input.flight || null,
            prenom: input.firstName || null,
            siege: input.seat || null,
          },
        }
      : {}),
  }).select("id").maybeSingle();
  if (message.error) console.error("[carte-embarquement] message", message.error.code ?? "?");
  else noteWhatsappBotMessage((message.data as { id?: string } | null)?.id);
}

/**
 * Envoi voulu par l’agence. `confirm` est obligatoire : sans lui, rien ne part.
 * Les PDF sont ceux du dossier dont le type est « carte d'embarquement ».
 */
export async function sendBoardingPassWhatsapp(
  supabase: SupabaseClient,
  input: BoardingPassSendInput & { bookingId: string; staffId: string; staffUserId: string | null }
): Promise<{ ok: true; sent: number } | { ok: false; error: string; sent: number }> {
  if (input.confirm !== true) return { ok: false, error: "Confirmation requise avant l’envoi.", sent: 0 };
  const { data: booking, error: bookingError } = await supabase
    .from("crm_bookings")
    .select("id, customer_id, reference")
    .eq("id", input.bookingId)
    .maybeSingle();
  if (bookingError || !booking) return { ok: false, error: "Dossier introuvable.", sent: 0 };
  const customerId = String(booking.customer_id || "");
  const { data: customer } = await supabase
    .from("crm_customers")
    .select("id, first_name, phone, auth_user_id, whatsapp_opt_in_at, whatsapp_opt_out_at")
    .eq("id", customerId)
    .maybeSingle();
  const block = boardingPassChannelBlock({
    phone: typeof customer?.phone === "string" ? customer.phone : null,
    optInAt: typeof customer?.whatsapp_opt_in_at === "string" ? customer.whatsapp_opt_in_at : null,
    optOutAt: typeof customer?.whatsapp_opt_out_at === "string" ? customer.whatsapp_opt_out_at : null,
  });
  if (block || !customer) return { ok: false, error: block || "Client introuvable.", sent: 0 };

  if (input.mode === "aeroport") return sendAirport(supabase, input, customerId, customer);

  const cards = Array.isArray(input.cards) ? input.cards : [];
  if (!boardingPassTemplateForCount(cards.length)) return { ok: false, error: "Aucune carte d’embarquement à envoyer.", sent: 0 };
  const recipientFirstName = typeof customer.first_name === "string" ? customer.first_name : "";
  const singleSid = await resolveContentSid(BOARDING_PASS_TEMPLATE_ENV.carte_embarquement);
  const groupSid = await resolveContentSid(BOARDING_PASS_TEMPLATE_ENV.cartes_embarquement);

  const wallets = await walletDocuments(supabase, input.bookingId);
  const prepared: {
    fields: BoardingPassFields;
    documentId: string;
    filename: string;
    preview: string;
    template: "carte_embarquement" | "cartes_embarquement";
    greetingName: string;
    contentSid: string;
    storagePath: string;
  }[] = [];
  const sentCards: { documentId: string; flight: string }[] = [];
  for (const card of cards) {
    const documentId = String(card.documentId || "");
    const fields = boardingPassFields(card);
    if (!fields) return { ok: false, error: "Chaque carte doit indiquer le prénom, le nom, le vol, le trajet, l’horaire et le siège.", sent: 0 };
    const filename = boardingPassFileName(fields);
    const plan = boardingPassRecipientPlan({
      recipientFirstName,
      passengerFirstName: fields.firstName,
      cardCount: cards.length,
    });
    let template = plan.template;
    let greetingName = plan.greetingName;
    let contentSid = template === "cartes_embarquement" ? groupSid : singleSid;
    if (plan.otherPassenger && !contentSid && singleSid) {
      template = "carte_embarquement";
      greetingName = greetingGivenName(recipientFirstName) || recipientFirstName || fields.firstName;
      contentSid = singleSid;
    }
    if (!contentSid) return { ok: false, error: "Le modèle WhatsApp n’est pas encore approuvé.", sent: 0 };
    const preview = boardingPassPreview(template, fields, greetingName);
    if (!filename || !preview) return { ok: false, error: "Le nom du fichier PDF n’a pas pu être préparé.", sent: 0 };
    const { data: doc } = await supabase
      .from("crm_booking_documents")
      .select("id, kind, mime_type, file_name, storage_path")
      .eq("id", documentId)
      .eq("booking_id", input.bookingId)
      .maybeSingle();
    if (!doc || !isBoardingPassFile(doc) || !doc.storage_path) {
      return { ok: false, error: "La pièce n’est pas une carte d’embarquement PDF de ce dossier.", sent: 0 };
    }
    try {
      const file = await downloadCrmFile(doc.storage_path);
      if (!file.bytes.length) {
        return { ok: false, error: "Le PDF de la carte d’embarquement est introuvable. Rien n’a été envoyé.", sent: 0 };
      }
    } catch {
      return { ok: false, error: "Le PDF de la carte d’embarquement est introuvable. Rien n’a été envoyé.", sent: 0 };
    }
    prepared.push({
      fields,
      documentId,
      filename,
      preview,
      template,
      greetingName,
      contentSid,
      storagePath: doc.storage_path,
    });
  }

  const { data: priorRows } = await createServiceClient()
    .from("crm_whatsapp_messages")
    .select("status, twilio_sid, template_key, body, phone, created_at, dedupe_key, payload")
    .eq("booking_id", input.bookingId);
  const history = (priorRows || []) as {
    status?: string | null;
    twilio_sid?: string | null;
    template_key?: string | null;
    body?: string | null;
    phone?: string | null;
    created_at?: string | null;
    dedupe_key?: string | null;
    payload?: { document_id?: string; flight?: string; prenom?: string; siege?: string } | null;
  }[];

  let sent = 0;
  for (const row of prepared) {
    if (
      boardingPassAlreadyDelivered({
        rows: history,
        documentId: row.documentId,
        flight: row.fields.flight,
        firstName: row.fields.firstName,
        seat: row.fields.seat,
        phone: customer.phone,
      })
    ) {
      continue;
    }
    const mediaPath = boardingPassSignedPath(row.documentId, row.filename);
    const variables = mediaPath ? boardingPassContentVariables(mediaPath, row.fields, row.greetingName) : null;
    if (!variables || !variables["1"] || !String(variables["1"]).toLowerCase().endsWith(".pdf")) {
      return { ok: false, error: "Le PDF de la carte d’embarquement n’a pas pu être joint. Rien n’a été envoyé.", sent };
    }
    const result = await sendGuardedContentTemplate({
      admin: supabase,
      phone: customer.phone,
      contentSid: row.contentSid,
      variables,
      templateKey: row.template,
      bookingId: input.bookingId,
      customerId,
      dedupeKey: `carte-embarquement:${input.bookingId}:${row.documentId}:${String(customer.phone || "").replace(/\D/g, "").slice(-12)}`,
      body: row.preview,
      zone: "Europe/Paris",
    });
    if (!result.ok && result.reason === "deferred") {
      return { ok: false, error: "Le message partira à 9 h 00, heure locale.", sent };
    }
    if (!result.ok && result.reason === "duplicate") {
      sent += 1;
      continue;
    }
    if (!result.ok) {
      const detail = result.reason === "rejected" ? "WhatsApp a refusé le message." : "WhatsApp n’est pas configuré.";
      return { ok: false, error: sent ? `${sent} carte est partie. ${detail}` : detail, sent };
    }
    await copyTravelNoticeToSpouses(supabase, {
      bookingId: input.bookingId,
      kind: "carte_embarquement",
      body: row.preview,
      visible: true,
      exceptPhones: customer.phone ? [customer.phone] : [],
    });
    const noted = boardingPassJournal({
      names: [row.fields.firstName],
      flight: row.fields.flight,
      route: row.fields.route,
      count: 1,
    });
    await journal({
      customerId,
      authUserId: typeof customer.auth_user_id === "string" ? customer.auth_user_id : input.staffUserId,
      bookingId: input.bookingId,
      staffId: input.staffId,
      action: noted.action,
      summary: noted.summary,
      detail: noted.detail,
      templateKey: row.template,
      body: row.preview,
      twilioSid: result.sid,
      documentId: row.documentId,
      mediaPath: row.storagePath,
      flight: row.fields.flight,
      firstName: row.fields.firstName,
      seat: row.fields.seat,
    });
    sent += 1;
    sentCards.push({ documentId: row.documentId, flight: row.fields.flight });
    const reference = String(booking.reference || "");
    if (/^[A-Za-z0-9-]{4,40}$/.test(reference)) {
      const copy = boardingPushCopy({ flight: row.fields.flight, route: row.fields.route });
      await sendCustomerPush({
        customerId,
        kind: "documents",
        title: copy.title,
        body: copy.body,
        url: `/mon-compte/reservations/${reference}`,
        idempotencyKey: `boarding:${row.documentId}`,
        bookingId: input.bookingId,
      });
    }
    const walletId = findWalletDocumentId(wallets, row.fields);
    if (walletId) {
      await deliverWalletNotice({ phone: customer.phone, firstName: row.fields.firstName, documentId: walletId });
    }
  }
  if (!sent && prepared.length) {
    return { ok: false, error: "Cette carte d’embarquement a déjà été envoyée.", sent: 0 };
  }
  if (sentCards.length) {
    await syncCheckinSent(supabase, input.bookingId, "agence", {
      documentIds: sentCards.map((card) => card.documentId),
      flightLabels: sentCards.map((card) => card.flight),
    });
  }
  return { ok: true, sent };
}

async function sendAirport(
  supabase: SupabaseClient,
  input: BoardingPassSendInput & { bookingId: string; staffId: string; staffUserId: string | null },
  customerId: string,
  customer: { phone?: string | null; auth_user_id?: string | null }
): Promise<{ ok: true; sent: number } | { ok: false; error: string; sent: number }> {
  const situation = situationOf(input.notice?.situation);
  const fields = {
    firstName: input.notice?.firstName || "",
    flight: input.notice?.flight || "",
    route: input.notice?.route || "",
    when: input.notice?.when || "",
    situation: situation || ("echec" as const),
  };
  if (!situation) return { ok: false, error: "Indiquez si l’enregistrement a échoué ou s’il reste à le terminer à l’aéroport.", sent: 0 };
  const preview = checkinAirportPreview(fields);
  const variables = checkinAirportVariables(fields);
  if (!preview || !variables) {
    return { ok: false, error: "Le message doit indiquer le prénom, le vol, le trajet et l’horaire.", sent: 0 };
  }
  const contentSid = await resolveContentSid(BOARDING_PASS_TEMPLATE_ENV.enregistrement_aeroport);
  if (!contentSid) return { ok: false, error: "Le modèle WhatsApp n’est pas encore approuvé.", sent: 0 };
  const result = await sendContentTemplate({ phone: customer.phone, contentSid, variables });
  if (!result.ok) {
    return { ok: false, error: result.reason === "rejected" ? "WhatsApp a refusé le message." : "WhatsApp n’est pas configuré.", sent: 0 };
  }
  await copyTravelNoticeToSpouses(supabase, {
    bookingId: input.bookingId,
    kind: "carte_embarquement",
    body: preview,
    visible: true,
    exceptPhones: customer.phone ? [customer.phone] : [],
  });
  const noted = checkinJournal(fields);
  await journal({
    customerId,
    authUserId: typeof customer.auth_user_id === "string" ? customer.auth_user_id : input.staffUserId,
    bookingId: input.bookingId,
    staffId: input.staffId,
    action: noted.action,
    summary: noted.summary,
    detail: noted.detail,
    templateKey: "enregistrement_aeroport",
    body: preview,
    twilioSid: result.sid,
  });
  const copy = airportPushCopy({ flight: fields.flight, route: fields.route });
  await sendCustomerPush({
    customerId,
    kind: "travel",
    title: copy.title,
    body: copy.body,
    url: "/mon-compte",
    idempotencyKey: `airport:${input.bookingId}:${fields.flight}`.slice(0, 180),
    bookingId: input.bookingId,
  });
  return { ok: true, sent: 1 };
}
