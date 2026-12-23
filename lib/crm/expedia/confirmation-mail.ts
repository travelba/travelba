import { Resend } from "resend";
import { expediaTestRecipient } from "./hold";

const ADDRESS = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

export type ConfirmationMailPlan = {
  apiKey: string;
  from: string;
  to: string | null;
  motif: "ok" | "cle_absente" | "destinataire";
};

/** Sur un Preview, seulement la clé dédiée. Jamais RESEND_API_KEY, qui est celle de production. */
export function expediaConfirmationKey(env: Record<string, string | undefined> = process.env) {
  if ((env.VERCEL_ENV || "").trim().toLowerCase() === "preview") {
    return (env.RESEND_PREVIEW_API_KEY || "").trim();
  }
  return (env.RESEND_API_KEY || "").trim();
}

export function expediaConfirmationFrom(env: Record<string, string | undefined> = process.env) {
  const preview = (env.VERCEL_ENV || "").trim().toLowerCase() === "preview";
  const raw = preview ? env.RESEND_PREVIEW_FROM || env.CONTACT_FROM_EMAIL : env.CONTACT_FROM_EMAIL;
  return bareAddress(raw) || "reservations@travelba.fr";
}

/** Preview : l’adresse saisie du voyageur. Ailleurs : seulement @travelba.fr. */
export function expediaConfirmationRecipient(
  travellerEmail: string,
  accountEmail: string,
  env: Record<string, string | undefined> = process.env,
) {
  const preview = (env.VERCEL_ENV || "").trim().toLowerCase() === "preview";
  if (preview) return plainAddress(travellerEmail) || plainAddress(accountEmail);
  return expediaTestRecipient(travellerEmail) || expediaTestRecipient(accountEmail) || "reservations@travelba.fr";
}

export function planExpediaConfirmation(input: {
  env?: Record<string, string | undefined>;
  travellerEmail: string;
  accountEmail: string;
}): ConfirmationMailPlan {
  const env = input.env || process.env;
  const apiKey = expediaConfirmationKey(env);
  const to = expediaConfirmationRecipient(input.travellerEmail, input.accountEmail, env);
  if (!to) return { apiKey, from: expediaConfirmationFrom(env), to: null, motif: "destinataire" };
  if (!apiKey) return { apiKey: "", from: expediaConfirmationFrom(env), to, motif: "cle_absente" };
  return { apiKey, from: expediaConfirmationFrom(env), to, motif: "ok" };
}

const MAIL_ERROR = "L’e-mail n’a pas été envoyé.";

/** Envoi réel après une réservation déjà créée. Un échec du courrier ne défait pas la réservation. */
export async function notifyExpediaConfirmation(input: {
  email: string;
  subject: string;
  html: string;
  env?: Record<string, string | undefined>;
  send?: (message: { from: string; to: string; subject: string; html: string; apiKey: string }) => Promise<{ ok: boolean; id?: string; message?: string }>;
}): Promise<{ emailSent: boolean; emailError: string | null }> {
  const plan = planExpediaConfirmation({
    env: input.env,
    travellerEmail: input.email,
    accountEmail: input.email,
  });
  try {
    const sent = await deliverExpediaConfirmation({
      plan,
      subject: input.subject,
      html: input.html,
      send: input.send,
    });
    if (sent.emailSent) return { emailSent: true, emailError: null };
    if (sent.motif === "cle_absente") return { emailSent: false, emailError: `${MAIL_ERROR} La clé d’envoi est absente.` };
    if (sent.motif === "destinataire") return { emailSent: false, emailError: `${MAIL_ERROR} Le destinataire n’est pas une adresse de l’agence.` };
    return { emailSent: false, emailError: MAIL_ERROR };
  } catch {
    return { emailSent: false, emailError: MAIL_ERROR };
  }
}

export async function deliverExpediaConfirmation(input: {
  plan: ConfirmationMailPlan;
  subject: string;
  html: string;
  send?: (message: { from: string; to: string; subject: string; html: string; apiKey: string }) => Promise<{ ok: boolean; id?: string; message?: string }>;
}) {
  const { plan } = input;
  if (plan.motif !== "ok" || !plan.to) {
    console.info("[expedia] confirmation non envoyée", plan.motif === "cle_absente" ? "RESEND_PREVIEW_API_KEY absente" : "destinataire refusé");
    return { emailSent: false, email: plan.to, motif: plan.motif };
  }
  const send = input.send || sendWithResend;
  try {
    const sent = await send({
      from: `Travel BA <${plan.from}>`,
      to: plan.to,
      subject: input.subject,
      html: input.html,
      apiKey: plan.apiKey,
    });
    if (!sent.ok) {
      console.info("[expedia] confirmation échec", (sent.message || "envoi refusé").slice(0, 180));
      return { emailSent: false, email: plan.to, motif: "echec" };
    }
    console.info("[expedia] confirmation envoyée", sent.id || "ok");
    return { emailSent: true, email: plan.to, motif: "envoye" };
  } catch {
    console.info("[expedia] confirmation échec", "exception");
    return { emailSent: false, email: plan.to, motif: "echec" };
  }
}

function plainAddress(value: string) {
  const email = bareAddress(value);
  if (!email || email.length > 120 || !ADDRESS.test(email)) return null;
  return email;
}

function bareAddress(value: string | undefined) {
  const raw = (value || "").trim().toLowerCase();
  const wrapped = raw.match(/<([^>]+)>/);
  return (wrapped?.[1] || raw).trim();
}

async function sendWithResend(message: { from: string; to: string; subject: string; html: string; apiKey: string }) {
  const resend = new Resend(message.apiKey);
  const sent = await resend.emails.send({
    from: message.from,
    to: [message.to],
    subject: message.subject,
    html: message.html,
  });
  return { ok: !sent.error, id: sent.data?.id, message: sent.error?.message };
}
