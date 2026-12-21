import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { createServiceClient } from "@/lib/supabase/admin";
import { siteConfig } from "@/lib/site";
import { customerFullName, type CrmCustomer } from "@/lib/crm/types";
import { SET_PASSWORD_PATH, mustSetPassword } from "@/lib/crm/session";
import { inviteClientMail } from "@/lib/crm/client-mails";
import {
  connexionMessage,
  greetingForWhatsapp,
  inviteDeliveryNotice,
  sendConnexionWhatsapp,
  whatsappAddress,
  type WhatsappSendResult,
} from "@/lib/crm/whatsapp";
import { noteWhatsappBotMessage } from "@/lib/crm/whatsapp-bot-webhook";
import { createEntryLink, setEntryLinkChannel, type EntryChannel } from "@/lib/crm/entry-link";
import { tokenMailCc } from "@/lib/crm/outbound-mail";
import { sendAgencyAccessNotice } from "@/lib/crm/access-notice";
import { productionOnlySecret } from "@/lib/crm/preview-secrets";
import {
  clientFacingEmail,
  planInviteChannels,
  portalAuthEmail,
  redactPortalAuthEmail,
  type InviteCanal,
} from "@/lib/crm/invite-channel";

export type PortalAccess = {
  status: "none" | "invited" | "ready";
  lastSignInAt: string | null;
};

export type InviteResult = {
  customer: CrmCustomer;
  delivered: boolean;
  link: string;
  whatsapp: WhatsappSendResult;
  notice: string;
};

export function appOrigin(request: Request) {
  const env = (process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/$/, "");
  if (env) return env;
  return new URL(request.url).origin;
}

function isAlreadyRegistered(message: string) {
  return /already been registered|already registered|email_exists|user already exists/i.test(
    message
  );
}

async function sendInviteEmail(customer: CrmCustomer, link: string, origin: string) {
  const apiKey = productionOnlySecret(process.env.RESEND_API_KEY);
  if (!apiKey) {
    console.info("[invite] RESEND_API_KEY manquante — e-mail non envoyé, lien renvoyé à l’écran admin");
    return false;
  }

  const from = process.env.CONTACT_FROM_EMAIL || "onboarding@resend.dev";
  const resend = new Resend(apiKey);
  // Jamais de copie agence : l’e-mail porte le lien de connexion (B-02).
  const mail = inviteClientMail({ firstName: customer.first_name, link });
  const { error } = await resend.emails.send({
    from: `${siteConfig.name} <${from}>`,
    to: [customer.email],
    cc: tokenMailCc(),
    replyTo: siteConfig.contactEmail,
    subject: mail.subject,
    html: mail.html,
  });
  if (error) {
    console.error("[invite] Resend error:", error);
    throw new Error("L’envoi de l’invitation a échoué");
  }
  await sendAgencyAccessNotice({ apiKey, from, kind: "client", firstName: customer.first_name, origin });
  return true;
}

export async function getPortalAccess(customer: CrmCustomer): Promise<PortalAccess> {
  if (!customer.auth_user_id) return { status: "none", lastSignInAt: null };
  try {
    const admin = createServiceClient();
    const { data, error } = await admin.auth.admin.getUserById(customer.auth_user_id);
    if (error || !data.user) return { status: "none", lastSignInAt: null };
    let lastSignInAt = data.user.last_sign_in_at ?? null;
    const { data: latest, error: loginError } = await admin
      .from("crm_customer_logins")
      .select("created_at")
      .eq("customer_id", customer.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!loginError && typeof latest?.created_at === "string") {
      lastSignInAt = latest.created_at;
    }
    return {
      status: mustSetPassword(data.user) ? "invited" : "ready",
      lastSignInAt,
    };
  } catch {
    return { status: "none", lastSignInAt: null };
  }
}

export type InviteRuntime = {
  admin?: SupabaseClient;
  sendEmail?: (customer: CrmCustomer, link: string, origin: string) => Promise<boolean>;
  sendWhatsapp?: (input: {
    phone: string | null | undefined;
    firstName: string | null | undefined;
    link: string;
  }) => Promise<WhatsappSendResult>;
  createLink?: typeof createEntryLink;
  setChannel?: typeof setEntryLinkChannel;
};

export type InviteOptions = {
  /** Absent : e-mail et WhatsApp si la fiche a un e-mail ; WhatsApp seul sinon. */
  canal?: InviteCanal | null;
  runtime?: InviteRuntime;
};

function inviteFailure(message: string): never {
  throw new Error(redactPortalAuthEmail(message || "Impossible de générer l’invitation"));
}

export async function inviteCustomer(
  customer: CrmCustomer,
  origin: string,
  options?: InviteOptions
): Promise<InviteResult> {
  const plan = planInviteChannels({
    email: customer.email,
    phone: customer.phone,
    canal: options?.canal ?? null,
  });
  if (plan.erreur) throw new Error(plan.erreur);
  const admin = options?.runtime?.admin ?? createServiceClient();
  const ficheEmail = clientFacingEmail(customer.email);
  const authEmail = plan.identite === "interne" ? portalAuthEmail(customer.id) : ficheEmail;
  if (!authEmail) inviteFailure("Cette fiche n'a pas d'e-mail.");
  const metadata = {
    first_name: customer.first_name,
    last_name: customer.last_name,
    full_name: customerFullName(customer),
  };

  let linkType: "invite" | "recovery" = "invite";
  let generated = await admin.auth.admin.generateLink({
    type: "invite",
    email: authEmail,
    options: { data: metadata },
  });

  if (generated.error && isAlreadyRegistered(generated.error.message)) {
    linkType = "recovery";
    generated = await admin.auth.admin.generateLink({
      type: "recovery",
      email: authEmail,
    });
  }

  if (generated.error || !generated.data?.user || !generated.data.properties?.hashed_token) {
    inviteFailure(generated.error?.message || "Impossible de générer l’invitation");
  }

  const authUser = generated.data.user;
  const hashedToken = generated.data.properties.hashed_token;
  const { data: fresh } = await admin.auth.admin.getUserById(authUser.id);
  const currentMeta = fresh.user?.app_metadata || authUser.app_metadata || {};

  const { error: metaError } = await admin.auth.admin.updateUserById(authUser.id, {
    user_metadata: { ...authUser.user_metadata, ...metadata },
    app_metadata: { ...currentMeta, must_set_password: true, crm_role: "client" },
  });
  if (metaError) inviteFailure(metaError.message);

  let linked = customer;
  if (customer.auth_user_id !== authUser.id) {
    const { data: updated, error: linkError } = await admin
      .from("crm_customers")
      .update({ auth_user_id: authUser.id })
      .eq("id", customer.id)
      .select("*")
      .single();
    if (linkError) inviteFailure(linkError.message);
    linked = updated as CrmCustomer;
    if (plan.identite === "interne") linked = { ...linked, email: customer.email };
  }

  const runtime = options?.runtime;
  const initialChannel: EntryChannel = plan.email ? "email" : "whatsapp";
  const link = await (runtime?.createLink ?? createEntryLink)(admin, origin, {
    tokenHash: hashedToken,
    otpType: linkType,
    nextPath: SET_PASSWORD_PATH,
    email: authEmail,
    channel: initialChannel,
  });
  let whatsapp: WhatsappSendResult | null = null;
  if (plan.whatsapp) {
    try {
      await admin
        .from("crm_customers")
        .update({ whatsapp_opt_in_at: new Date().toISOString() })
        .eq("id", linked.id)
        .is("whatsapp_opt_in_at", null);
      whatsapp = await (runtime?.sendWhatsapp ?? sendConnexionWhatsapp)({
        phone: linked.phone,
        firstName: linked.first_name,
        link,
      });
      // Parti par WhatsApp : l’ouverture du lien vaudra opt-in (le client a bien reçu le message).
      if (whatsapp.ok && initialChannel !== "whatsapp") {
        await (runtime?.setChannel ?? setEntryLinkChannel)(admin, link, "whatsapp");
      }
      if (!whatsapp.ok && whatsapp.reason === "not_configured") {
        console.info("[invite] TWILIO_CONTENT_CONNEXION absente — WhatsApp non envoyé");
      }
      if (whatsapp.ok || (!whatsapp.ok && whatsapp.reason === "rejected")) {
        const { error: logError } = await admin.from("crm_whatsapp_messages").insert({
          customer_id: linked.id,
          direction: "outbound",
          template_key: "connexion",
          body: connexionMessage(greetingForWhatsapp(linked.first_name) || ""),
          twilio_sid: whatsapp.ok ? whatsapp.sid : null,
          status: whatsapp.ok ? "sent" : "failed",
          error: whatsapp.ok ? null : whatsapp.detail || whatsapp.reason,
        });
        if (logError) console.error("[invite] journal WhatsApp:", logError.message);
        else if (whatsapp.ok && whatsapp.sid) {
          try {
            const stored = await admin.from("crm_whatsapp_messages").select("id").eq("twilio_sid", whatsapp.sid).maybeSingle();
            noteWhatsappBotMessage((stored.data as { id?: string } | null)?.id);
          } catch {
            /* le journal est déjà écrit */
          }
        }
      }
    } catch (err) {
      console.error("[invite] WhatsApp:", err instanceof Error ? redactPortalAuthEmail(err.message) : "échec");
      whatsapp = { ok: false, reason: "rejected" };
    }
  } else if (plan.email && options?.canal == null && !whatsappAddress(linked.phone)) {
    whatsapp = { ok: false, reason: "no_phone" };
  }
  let delivered = false;
  if (plan.email) {
    try {
      delivered = await (runtime?.sendEmail ?? sendInviteEmail)(linked, link, origin);
    } catch (err) {
      console.error("[invite] e-mail:", err instanceof Error ? redactPortalAuthEmail(err.message) : "échec");
    }
  }
  const reported: WhatsappSendResult = whatsapp ?? { ok: false, reason: "no_phone" };
  return {
    customer: linked,
    delivered,
    link,
    whatsapp: reported,
    notice: inviteDeliveryNotice({ emailSent: delivered, whatsapp }),
  };
}
