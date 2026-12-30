import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { siteConfig } from "../site";
import { sendContentTemplate, type WhatsappSendResult } from "./whatsapp";
import { nextWhatsappWindowOpen, whatsappSendAllowed, whatsappZone } from "./whatsapp-hours";

const SENT = new Set(["sent", "delivered", "read"]);

export type GuardedWhatsappInput = {
  phone: string | null | undefined;
  contentSid: string;
  variables: Record<string, string> | null;
  fetchImpl?: typeof fetch;
  admin?: SupabaseClient | null;
  zone?: string | null;
  urgent?: boolean;
  skipWindow?: boolean;
  departureAt?: string | null;
  now?: Date;
  templateKey: string;
  bookingId?: string | null;
  customerId?: string | null;
  dedupeKey?: string | null;
  body: string;
  email?: string | null;
  firstName?: string | null;
};

export type GuardedWhatsappResult =
  | { ok: true; sid: string; deferred?: false }
  | { ok: false; reason: "not_configured" | "no_phone" | "rejected" | "deferred" | "duplicate"; detail?: string; sendAt?: string };

function missingTable(error: { code?: string; message?: string } | null) {
  const code = error?.code || "";
  return code === "42P01" || code === "PGRST205" || /does not exist|schema cache/i.test(error?.message || "");
}

async function alreadySent(admin: SupabaseClient, key: string) {
  const { data } = await admin.from("crm_whatsapp_messages").select("id, status").eq("dedupe_key", key).maybeSingle();
  const status = String((data as { status?: string } | null)?.status || "");
  return SENT.has(status);
}

async function queueDeferred(admin: SupabaseClient, input: GuardedWhatsappInput, sendAt: Date) {
  const row = {
    customer_id: input.customerId || null,
    booking_id: input.bookingId || null,
    phone: input.phone || null,
    email: input.email || null,
    template_key: input.templateKey,
    content_sid: input.contentSid,
    variables: input.variables || {},
    body: input.body,
    dedupe_key: input.dedupeKey || null,
    zone: whatsappZone(input.zone),
    send_after: sendAt.toISOString(),
    status: "pending",
  };
  const inserted = await admin.from("crm_whatsapp_deferred").insert(row);
  if (inserted.error && inserted.error.code === "23505") return true;
  if (inserted.error && missingTable(inserted.error)) return false;
  return !inserted.error;
}

async function recordAlert(admin: SupabaseClient, input: GuardedWhatsappInput, detail: string) {
  const summary = `WhatsApp non remis · ${input.templateKey}${detail ? ` · ${detail}` : ""}`.slice(0, 240);
  const inserted = await admin.from("crm_agency_alerts").insert({
    kind: "whatsapp",
    summary,
    entity_type: input.bookingId ? "dossier" : "message",
    entity_id: input.bookingId || input.customerId || null,
  });
  if (inserted.error && /kind|check/i.test(inserted.error.message || "")) {
    await admin.from("crm_agency_alerts").insert({
      kind: "payment",
      summary,
      entity_type: input.bookingId ? "dossier" : "message",
      entity_id: input.bookingId || input.customerId || null,
    });
  }
}

async function sendFallbackEmail(input: GuardedWhatsappInput) {
  const to = (input.email || "").trim();
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!to || !apiKey || !input.body.trim()) return false;
  try {
    const resend = new Resend(apiKey);
    const from = process.env.CONTACT_FROM_EMAIL || "onboarding@resend.dev";
    const { error } = await resend.emails.send({
      from: `${siteConfig.name} <${from}>`,
      to,
      subject: "Un message de votre conseiller Travel BA",
      text: input.body,
    });
    return !error;
  } catch {
    return false;
  }
}

export async function sendGuardedContentTemplate(input: GuardedWhatsappInput): Promise<GuardedWhatsappResult> {
  const now = input.now || new Date();
  const admin = input.admin || null;
  if (admin && input.dedupeKey && (await alreadySent(admin, input.dedupeKey))) {
    return { ok: false, reason: "duplicate", detail: "déjà envoyé" };
  }
  const allowed = whatsappSendAllowed({
    now,
    zone: input.zone,
    urgent: input.urgent,
    departureAt: input.departureAt,
    skipWindow: input.skipWindow,
  });
  if (!allowed) {
    const sendAt = nextWhatsappWindowOpen(now, input.zone);
    if (admin) await queueDeferred(admin, input, sendAt);
    return { ok: false, reason: "deferred", sendAt: sendAt.toISOString() };
  }
  const sent: WhatsappSendResult = await sendContentTemplate({
    phone: input.phone,
    contentSid: input.contentSid,
    variables: input.variables,
    fetchImpl: input.fetchImpl,
  });
  if (sent.ok) return sent;
  if (admin) {
    const detail = sent.reason === "rejected" ? sent.detail || "échec Twilio" : sent.reason;
    await sendFallbackEmail(input);
    await recordAlert(admin, input, detail);
  }
  return sent;
}

export async function flushDeferredWhatsapp(admin: SupabaseClient, now = new Date()) {
  const listed = await admin
    .from("crm_whatsapp_deferred")
    .select("id, customer_id, booking_id, phone, email, template_key, content_sid, variables, body, dedupe_key, zone, send_after, status")
    .eq("status", "pending")
    .lte("send_after", now.toISOString())
    .order("send_after")
    .limit(40);
  if (listed.error) {
    if (missingTable(listed.error)) return { ok: true, envoyes: 0, restants: 0 };
    return { ok: false, envoyes: 0, restants: 0 };
  }
  let envoyes = 0;
  for (const row of listed.data || []) {
    const result = await sendGuardedContentTemplate({
      admin,
      phone: row.phone,
      contentSid: row.content_sid,
      variables: (row.variables || {}) as Record<string, string>,
      templateKey: row.template_key,
      bookingId: row.booking_id,
      customerId: row.customer_id,
      dedupeKey: row.dedupe_key,
      body: row.body || "",
      email: row.email,
      zone: row.zone,
      now,
    });
    if (result.ok || result.reason === "duplicate") {
      await admin.from("crm_whatsapp_deferred").update({ status: "sent" }).eq("id", row.id);
      if (result.ok && row.dedupe_key) {
        await admin
          .from("crm_whatsapp_messages")
          .update({ status: "sent", twilio_sid: result.sid })
          .eq("dedupe_key", row.dedupe_key);
      }
      envoyes += 1;
    } else if (result.reason !== "deferred") {
      await admin.from("crm_whatsapp_deferred").update({ status: "failed" }).eq("id", row.id);
    }
  }
  return { ok: true, envoyes, restants: (listed.data || []).length - envoyes };
}

export async function noteWhatsappDeliveryFailure(
  admin: SupabaseClient,
  input: { bookingId?: string | null; customerId?: string | null; templateKey?: string | null; body?: string | null; email?: string | null; detail?: string | null }
) {
  await sendFallbackEmail({
    phone: null,
    contentSid: "",
    variables: null,
    templateKey: input.templateKey || "whatsapp",
    body: input.body || "Un message WhatsApp n’a pas pu être remis. Votre conseiller Travel BA vous recontacte.",
    email: input.email,
  });
  await recordAlert(
    admin,
    {
      phone: null,
      contentSid: "",
      variables: null,
      templateKey: input.templateKey || "whatsapp",
      bookingId: input.bookingId,
      customerId: input.customerId,
      body: input.body || "",
    },
    input.detail || "non remis"
  );
}
