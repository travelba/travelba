import { NextResponse } from "next/server";
import { Resend } from "resend";
import { createServiceClient } from "@/lib/supabase/admin";
import { siteConfig } from "@/lib/site";
import { magicLinkClientMail } from "@/lib/crm/client-mails";
import { tokenMailCc } from "@/lib/crm/outbound-mail";
import { productionOnlySecret } from "@/lib/crm/preview-secrets";
import { rateLimitAll, rateLimitKey, requestIp } from "@/lib/crm/rate-limit";
import { createEntryLink, isPreviewBot, storedEntryEmail } from "@/lib/crm/entry-link";
import { isDeletedAccountEmail } from "@/lib/crm/account-deletion-copy";
import { isPortalAuthEmail } from "@/lib/crm/invite-channel";
import { hashAccessToken } from "@/lib/crm/access-resend";
import { fulfillFreshLink, readFreshLinkFields, type FreshKind } from "@/lib/crm/fresh-link";

export const runtime = "nodejs";

const HTML = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" };
const WINDOW_SECONDS = 15 * 60;

function html(body: string, status: number) {
  return new NextResponse(body, { status, headers: HTML });
}

function originAllowed(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  let host = "";
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase() || "";
  const siteHost = (() => {
    try {
      return new URL(process.env.NEXT_PUBLIC_SITE_URL || siteConfig.url).host.toLowerCase();
    } catch {
      return "travelba.fr";
    }
  })();
  return host === forwarded || host === siteHost || host.startsWith("localhost:") || host.endsWith(".vercel.app");
}

function routableEmail(value: string | null) {
  if (!value || isPortalAuthEmail(value) || isDeletedAccountEmail(value)) return null;
  return value;
}

async function resolveEmail(kind: FreshKind, secret: string) {
  const admin = createServiceClient();
  if (kind === "entree") {
    const { data, error } = await admin.from("crm_entry_links").select("email").eq("code", secret).maybeSingle();
    if (error) {
      console.error("[lien-neuf] lecture");
      return null;
    }
    return routableEmail(storedEntryEmail(data?.email));
  }
  const { data, error } = await admin
    .from("crm_access_resend_tokens")
    .select("customer_id")
    .eq("token_hash", hashAccessToken(secret))
    .maybeSingle();
  if (error || !data?.customer_id) {
    if (error) console.error("[lien-neuf] lecture");
    return null;
  }
  const customer = await admin.from("crm_customers").select("email").eq("id", data.customer_id).maybeSingle();
  if (customer.error) {
    console.error("[lien-neuf] lecture");
    return null;
  }
  return routableEmail(storedEntryEmail(customer.data?.email));
}

async function sendEmail(email: string) {
  const admin = createServiceClient();
  const { data: customer, error } = await admin
    .from("crm_customers")
    .select("id, auth_user_id")
    .eq("email", email)
    .maybeSingle();
  if (error || !customer?.auth_user_id) {
    if (error) console.error("[lien-neuf] fiche");
    return false;
  }
  const staff = await admin.from("crm_staff").select("id").eq("auth_user_id", customer.auth_user_id).maybeSingle();
  if (staff.error) {
    console.error("[lien-neuf] fiche");
    return false;
  }
  if (staff.data) return false;

  const generated = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = generated.data?.properties?.hashed_token || "";
  if (generated.error || !tokenHash) {
    console.error("[lien-neuf] session");
    return false;
  }
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || siteConfig.url || "https://travelba.fr").replace(/\/$/, "");
  let link = "";
  try {
    link = await createEntryLink(admin, siteUrl, {
      tokenHash,
      otpType: "magiclink",
      nextPath: "/mon-compte",
      email,
      channel: "email",
    });
  } catch {
    console.error("[lien-neuf] lien");
    return false;
  }
  const apiKey = productionOnlySecret(process.env.RESEND_API_KEY);
  if (!apiKey) {
    console.error("[lien-neuf] envoi");
    return false;
  }
  const fromAddress = process.env.CONTACT_FROM_EMAIL?.trim() || "contact@travelba.fr";
  const mail = magicLinkClientMail({ link });
  const resend = new Resend(apiKey);
  const { error: sendError } = await resend.emails.send({
    from: `${siteConfig.shortName} <${fromAddress}>`,
    to: [email],
    cc: tokenMailCc(),
    replyTo: siteConfig.contactEmail,
    subject: mail.subject,
    html: mail.html,
  });
  if (sendError) {
    console.error("[lien-neuf] envoi");
    return false;
  }
  return true;
}

/** Bouton de la page « ce lien ne s’ouvre plus ». Rien ne part pour un robot d’aperçu. */
export async function POST(request: Request) {
  let fields: { origine?: string; code?: string; jeton?: string } = {};
  try {
    const form = await request.formData();
    fields = {
      origine: String(form.get("origine") || ""),
      code: String(form.get("code") || ""),
      jeton: String(form.get("jeton") || ""),
    };
  } catch {
    fields = {};
  }
  const parsed = readFreshLinkFields(fields);
  const previewBot = isPreviewBot(request.headers.get("user-agent"));
  const blocked = !originAllowed(request);
  let limited = false;
  if (!previewBot && !blocked && parsed) {
    const ip = requestIp(request.headers);
    limited = !(await rateLimitAll([
      { key: rateLimitKey("lien-neuf:ip", ip), limit: 20, windowSeconds: WINDOW_SECONDS },
      { key: rateLimitKey("lien-neuf", parsed.secret), limit: 5, windowSeconds: WINDOW_SECONDS },
    ]));
  }
  const result = await fulfillFreshLink(
    {
      kind: parsed?.kind ?? null,
      secret: parsed?.secret ?? "",
      previewBot,
      limited,
      blocked,
    },
    { resolveEmail, sendEmail }
  );
  return html(result.html, result.status);
}
