import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getAttachmentBytes, getMessage, gmailConfigured } from "./gmail";
import {
  isOutlookMsgFile,
  planPaymentReread,
  textOfAttachedMail,
  type PaymentRereadPlan,
} from "./hotel-payment-link";
import { htmlLinkLines, isNestedMailFile } from "./nested-mail";
import { redactPaymentUrlsInText } from "./payment-url";

const FETCH_CAP = 40;

type RequestRow = {
  id: string;
  booking_id: string;
  booking_item_id: string;
  kind: string;
  status: string;
  reply_message_id: string | null;
};

type MessageRow = {
  id: string;
  booking_id: string;
  request_id: string | null;
  gmail_message_id: string;
  direction: string;
  body: string;
  link: string | null;
  subject: string;
  counts_as_reply: boolean;
};

export type PaymentRereadInput = {
  demandeId?: string;
  dossierId?: string;
  reference?: string;
  apercu: boolean;
};

function attached(mime?: string | null, name?: string | null) {
  return isNestedMailFile(mime, name) || isOutlookMsgFile(mime, name);
}

async function sourceFromGmail(messageId: string) {
  const message = await getMessage(messageId);
  const parts = [message.subject || "", message.text || "", htmlLinkLines(message.html || "")];
  for (const raw of message.inlineMails || []) {
    const text = textOfAttachedMail(raw, "message/rfc822", "message.eml");
    if (text) parts.push(text);
  }
  let fetched = 0;
  for (const att of message.attachments || []) {
    if (fetched >= 4) break;
    if (!attached(att.mimeType, att.filename)) continue;
    if (att.size > 8 * 1024 * 1024) continue;
    fetched += 1;
    const bytes = await getAttachmentBytes(message.id, att.attachmentId);
    if (!bytes.byteLength) continue;
    const text = textOfAttachedMail(bytes, att.mimeType, att.filename);
    if (text) parts.push(text);
  }
  return parts.filter(Boolean).join("\n");
}

function shown(plan: PaymentRereadPlan, input: { demandeId: string; messageId: string; reference: string | null }) {
  return {
    demande_id: input.demandeId,
    message_id: input.messageId,
    reference: input.reference,
    statut: plan.statut,
    hote: plan.hote,
    lien_masque: plan.lienMasque,
    montant: plan.montant,
    devise: plan.devise,
    titulaire: plan.titulaire,
    numero_demande: plan.demande,
    limite: plan.limite,
  };
}

/** Relit les réponses déjà reçues. apercu n’écrit pas. Un lien déjà là n’est pas remplacé. */
export async function relireLiensPaiement(admin: SupabaseClient, input: PaymentRereadInput) {
  const demandeId = (input.demandeId || "").trim();
  const dossierId = (input.dossierId || "").trim();
  const reference = (input.reference || "").trim();
  let bookingId = dossierId;
  let bookingReference: string | null = reference || null;
  if (!bookingId && reference) {
    const { data, error } = await admin.from("crm_bookings").select("id, reference").eq("reference", reference).maybeSingle();
    if (error) throw new Error("Le dossier n’a pas pu être lu.");
    const row = data as { id?: string; reference?: string } | null;
    if (!row?.id) throw new Error("Dossier introuvable.");
    bookingId = row.id;
    bookingReference = row.reference || reference;
  }
  let requestQuery = admin
    .from("crm_hotel_requests")
    .select("id, booking_id, booking_item_id, kind, status, reply_message_id")
    .eq("kind", "payment_link");
  if (demandeId) requestQuery = requestQuery.eq("id", demandeId);
  else if (bookingId) requestQuery = requestQuery.eq("booking_id", bookingId);
  const { data: requestData, error: requestError } = await requestQuery.limit(demandeId || bookingId ? 50 : 80);
  if (requestError) throw new Error("Les demandes n’ont pas pu être lues.");
  const requests = ((requestData || []) as RequestRow[]).filter((row) => row.kind === "payment_link");
  if (demandeId && !requests.length) throw new Error("Demande de lien de paiement introuvable.");
  if (bookingId && demandeId && requests[0] && requests[0].booking_id !== bookingId) {
    throw new Error("Cette demande n’est pas sur ce dossier.");
  }
  if (!bookingReference && requests[0]) {
    const { data } = await admin.from("crm_bookings").select("reference").eq("id", requests[0].booking_id).maybeSingle();
    bookingReference = (data as { reference?: string } | null)?.reference || null;
  }
  const ids = requests.map((row) => row.id);
  if (!ids.length) {
    return { apercu: input.apercu, ecrit: 0, reste: 0, dossier_id: bookingId || null, reponses: [] };
  }
  const { data: messageData, error: messageError } = await admin
    .from("crm_hotel_thread_messages")
    .select("id, booking_id, request_id, gmail_message_id, direction, body, link, subject, counts_as_reply")
    .in("request_id", ids)
    .eq("direction", "in")
    .eq("counts_as_reply", true);
  if (messageError) throw new Error("Les réponses n’ont pas pu être lues.");
  const scoped = demandeId || bookingId;
  const messages = ((messageData || []) as MessageRow[]).filter((row) => scoped || !(row.link || "").trim());
  const pending = messages.filter((row) => !(row.link || "").trim());
  const batch = pending.slice(0, FETCH_CAP);
  const reste = Math.max(0, pending.length - batch.length);
  if (batch.length && !gmailConfigured()) throw new Error("Gmail n’est pas relié.");
  const sources = new Map<string, string | null>();
  for (const row of batch) {
    try {
      sources.set(row.id, await sourceFromGmail(row.gmail_message_id));
    } catch (error) {
      console.error("[hotel-mail]", redactPaymentUrlsInText(error instanceof Error ? error.message : "lecture impossible"));
      sources.set(row.id, null);
    }
  }
  const byRequest = new Map(requests.map((row) => [row.id, row]));
  let ecrit = 0;
  const reponses = [];
  for (const row of messages) {
    if (!scoped && !batch.some((item) => item.id === row.id) && !(row.link || "").trim()) continue;
    const request = row.request_id ? byRequest.get(row.request_id) : undefined;
    const failed = sources.get(row.id) === null;
    const source = sources.get(row.id) || `${row.subject}\n${row.body}`;
    const plan = planPaymentReread({
      storedLink: row.link,
      storedBody: row.body || "",
      source: failed ? "" : source,
      apercu: input.apercu,
    });
    if (failed && !plan.link) {
      reponses.push({
        ...shown({ ...plan, statut: "lien introuvable" }, { demandeId: row.request_id || "", messageId: row.id, reference: bookingReference }),
        statut: "lecture impossible",
      });
      continue;
    }
    if (plan.write && plan.link) {
      const saved = await admin.from("crm_hotel_thread_messages").update({ link: plan.link, body: plan.body }).eq("id", row.id);
      if (saved.error) throw new Error("Le lien n’a pas pu être enregistré.");
      if (request && request.reply_message_id === row.gmail_message_id) {
        await admin.from("crm_hotel_requests").update({ reply_body: plan.body }).eq("id", request.id);
      }
      ecrit += 1;
    }
    reponses.push(shown(plan, { demandeId: row.request_id || "", messageId: row.id, reference: bookingReference }));
  }
  return {
    apercu: input.apercu,
    ecrit,
    reste,
    dossier_id: bookingId || requests[0]?.booking_id || null,
    reponses,
  };
}
