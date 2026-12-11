import "server-only";
import { createServerClient } from "@supabase/ssr";
import type { EmailOtpType, User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { after, NextResponse } from "next/server";
import { ensureCustomerForUser, getStaffForUser } from "@/lib/crm/auth";
import { isStaffAccount } from "@/lib/crm/desk-open";
import { entryRequestOrigin, hasAuthSessionCookie, isMissingColumnError, isPreviewBot } from "@/lib/crm/entry-link";
import { loginMethodFromCallback, recordCustomerLogin } from "@/lib/crm/customer-login";
import {
  needsClientOnboarding,
  PASSWORD_SETUP_COOKIE,
  SET_PASSWORD_PATH,
  mustSetPassword,
  signedInClientDestination,
} from "@/lib/crm/session";
import { createServiceClient } from "@/lib/supabase/admin";
import { publicSupabaseEnv } from "@/lib/supabase/env";
import { AUTH_COOKIE_OPTIONS, clientAuthCookieOptions } from "@/lib/supabase/cookie-options";
import { siteConfig } from "@/lib/site";
import {
  accessBusyMarkup,
  accessDeadMarkup,
  accessLinkGate,
  accessNextPath,
  accessOtpType,
  accessPreviewMarkup,
  hashAccessToken,
  isAccessToken,
} from "./access-resend";
import { accessLoginEmail } from "./invite-channel";

const HTML = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" };

function html(body: string, status = 200) {
  return new NextResponse(body, { status, headers: HTML });
}

function originOf(request: Request) {
  const fallback = (process.env.NEXT_PUBLIC_SITE_URL || siteConfig.url).replace(/\/$/, "");
  return entryRequestOrigin(request, fallback);
}

async function cookieClient(response: NextResponse) {
  const cookieStore = await cookies();
  const { url, anonKey } = publicSupabaseEnv();
  return createServerClient(url, anonKey, {
    cookieOptions: clientAuthCookieOptions(process.env.NODE_ENV === "production"),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, { ...AUTH_COOKIE_OPTIONS, ...options });
        });
      },
    },
  });
}

function finishClientCookies(response: NextResponse) {
  const options = clientAuthCookieOptions(process.env.NODE_ENV === "production");
  for (const cookie of response.cookies.getAll()) {
    if (!cookie.value || !cookie.name.includes("auth-token")) continue;
    response.cookies.set(cookie.name, cookie.value, options);
  }
}

type AccessTokenRow = {
  id: string;
  customer_id: string;
  expires_at: string;
  revoked_at: string | null;
  used_at: string | null;
  next_path: string | null;
  /** `null` : la colonne n’est pas encore en base. Le plafond n’est pas appliqué. */
  open_count: number | null;
};

async function readTokenRow(tokenHash: string): Promise<AccessTokenRow | null> {
  const admin = createServiceClient();
  const full = await admin
    .from("crm_access_resend_tokens")
    .select("id, customer_id, expires_at, revoked_at, used_at, next_path, open_count")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (!full.error) {
    if (!full.data) return null;
    const count = full.data.open_count;
    return { ...full.data, open_count: typeof count === "number" ? count : 0 };
  }
  if (!isMissingColumnError(full.error, "open_count")) {
    console.error("[acces] lecture");
    return null;
  }
  const plain = await admin
    .from("crm_access_resend_tokens")
    .select("id, customer_id, expires_at, revoked_at, used_at, next_path")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (plain.error) {
    console.error("[acces] lecture");
    return null;
  }
  if (!plain.data) return null;
  return { ...plain.data, open_count: null };
}

async function claimToken(tokenHash: string, now: Date, openCount: number | null) {
  const admin = createServiceClient();
  if (openCount === null) {
    const { data, error } = await admin
      .from("crm_access_resend_tokens")
      .select("id, customer_id")
      .eq("token_hash", tokenHash)
      .is("revoked_at", null)
      .gt("expires_at", now.toISOString())
      .maybeSingle();
    if (error || !data) {
      if (error) console.error("[acces] ouverture");
      return null;
    }
    await admin.from("crm_access_resend_tokens").update({ used_at: now.toISOString() }).eq("id", data.id).is("used_at", null);
    return data;
  }
  const patch: { open_count: number; used_at?: string } = { open_count: openCount + 1 };
  if (openCount === 0) patch.used_at = now.toISOString();
  const { data, error } = await admin
    .from("crm_access_resend_tokens")
    .update(patch)
    .eq("token_hash", tokenHash)
    .eq("open_count", openCount)
    .is("revoked_at", null)
    .gt("expires_at", now.toISOString())
    .select("id, customer_id")
    .maybeSingle();
  if (error) {
    if (isMissingColumnError(error, "open_count")) return claimToken(tokenHash, now, null);
    console.error("[acces] ouverture");
    return null;
  }
  return data;
}

/** Rend l’ouverture si la session n’a pas pu être posée. Le plafond ne compte que les ouvertures abouties. */
async function releaseToken(id: string, openCount: number | null) {
  const admin = createServiceClient();
  const patch: { used_at?: null; open_count?: number } = {};
  if (openCount === null || openCount === 0) patch.used_at = null;
  if (openCount !== null) patch.open_count = openCount;
  let query = admin.from("crm_access_resend_tokens").update(patch).eq("id", id);
  if (openCount !== null) query = query.eq("open_count", openCount + 1);
  const { error } = await query;
  if (error && openCount !== null && isMissingColumnError(error, "open_count")) {
    const retry = await admin.from("crm_access_resend_tokens").update({ used_at: null }).eq("id", id);
    if (retry.error) console.error("[acces] le jeton n’a pas pu être rendu");
    return;
  }
  if (error) console.error("[acces] le jeton n’a pas pu être rendu");
}

async function loadCustomer(customerId: string) {
  const admin = createServiceClient();
  const { data, error } = await admin
    .from("crm_customers")
    .select("id, email, auth_user_id, phone")
    .eq("id", customerId)
    .maybeSingle();
  if (error || !data?.auth_user_id) return null;
  return data;
}

function destinationFor(user: User, nextPath: string) {
  if (mustSetPassword(user)) return SET_PASSWORD_PATH;
  const home = signedInClientDestination({
    mustSetPassword: false,
    needsOnboarding: needsClientOnboarding(user),
    staff: false,
  });
  if (home !== "/mon-compte") return home;
  return accessNextPath(nextPath);
}

/**
 * Vérifie le jeton CRM, puis ouvre la session (generateLink + verifyOtp)
 * ou la page du mot de passe. Le lien Supabase n’est pas conservé.
 */
export async function openAccessToken(request: Request, rawToken: string, opts?: { forceOpen?: boolean }) {
  const origin = originOf(request);
  const token = rawToken.trim();
  const tokenOk = isAccessToken(token);
  const now = new Date();
  const openRequested = opts?.forceOpen === true || new URL(request.url).searchParams.get("ouvrir") === "1";
  const previewBot = isPreviewBot(request.headers.get("user-agent"));
  const tokenHash = tokenOk ? hashAccessToken(token) : "";
  const row = tokenOk ? await readTokenRow(tokenHash) : null;
  const nextPath = accessNextPath(row?.next_path);
  const revoked = Boolean(row?.revoked_at);
  const expiresMs = row ? Date.parse(row.expires_at) : Number.NaN;
  const expired = !Number.isFinite(expiresMs) || expiresMs <= now.getTime();
  const openCount = row ? row.open_count : null;
  const customer = row?.customer_id ? await loadCustomer(row.customer_id) : null;
  const dead = () => html(accessDeadMarkup(tokenOk ? token : null), 410);
  const previewGate = accessLinkGate({
    tokenOk: tokenOk && Boolean(customer),
    alive: Boolean(row) && !expired,
    revoked,
    openCount,
    openRequested,
    previewBot,
    sessionEmail: null,
    accountEmail: customer?.email,
  });
  if (!openRequested || previewBot) {
    return html(previewGate === "preview" ? accessPreviewMarkup() : accessDeadMarkup(tokenOk ? token : null), previewGate === "preview" ? 200 : 410);
  }
  if (!tokenOk || !row || !customer || revoked) return dead();

  const admin = createServiceClient();
  const { data: userWrap } = await admin.auth.admin.getUserById(customer.auth_user_id);
  const account = userWrap.user ?? null;
  const loginEmail = account ? accessLoginEmail(customer.email, account.email) : null;
  if (!account || !loginEmail) return dead();

  const response = NextResponse.redirect(new URL("/mon-compte", origin), 303);
  response.headers.set("Cache-Control", "private, no-store");
  const supabase = await cookieClient(response);
  const jar = await cookies();
  let existing: User | null = null;
  if (hasAuthSessionCookie(jar.getAll().map((cookie) => cookie.name))) {
    const { readVerifiedUser } = await import("@/lib/crm/verified-user");
    existing = await readVerifiedUser(supabase);
  }
  const gate = accessLinkGate({
    tokenOk: true,
    alive: !expired,
    revoked: false,
    openCount,
    openRequested: true,
    previewBot: false,
    sessionEmail: existing?.email,
    accountEmail: loginEmail,
  });
  if (gate === "busy") return html(accessBusyMarkup(), 409);
  if (gate === "same" && existing) {
    response.headers.set("Location", new URL(destinationFor(existing, nextPath), origin).toString());
    return response;
  }
  if (gate !== "open") return dead();

  let claimedCount = openCount;
  let claimed = await claimToken(tokenHash, now, openCount);
  if (!claimed && openCount !== null) {
    const again = await readTokenRow(tokenHash);
    const retryCount = again ? again.open_count : null;
    const retry = accessLinkGate({
      tokenOk: true,
      alive: Boolean(again) && Date.parse(again?.expires_at || "") > Date.now(),
      revoked: Boolean(again?.revoked_at),
      openCount: retryCount,
      openRequested: true,
      previewBot: false,
      sessionEmail: null,
      accountEmail: loginEmail,
    });
    if (retry === "open") {
      claimed = await claimToken(tokenHash, now, retryCount);
      claimedCount = retryCount;
    }
  }
  if (!claimed) return dead();

  const mustSet = mustSetPassword(account);
  const otp = accessOtpType(mustSet);
  const generated = await admin.auth.admin.generateLink({
    type: otp,
    email: loginEmail,
  });
  const hashed = generated.data?.properties?.hashed_token || "";
  if (generated.error || !hashed) {
    console.error("[acces] session indisponible");
    await releaseToken(claimed.id, claimedCount);
    return dead();
  }
  const verified = await supabase.auth.verifyOtp({ token_hash: hashed, type: otp as EmailOtpType });
  const user = verified.data.user ?? null;
  if (verified.error || !user) {
    console.error("[acces] vérification refusée");
    await releaseToken(claimed.id, claimedCount);
    return dead();
  }

  if ((await getStaffForUser(user.id)) || (await isStaffAccount(admin, user.id))) {
    await supabase.auth.signOut({ scope: "local" });
    await admin.from("crm_access_resend_tokens").update({ revoked_at: now.toISOString() }).eq("id", claimed.id);
    const refusal = html(accessDeadMarkup(token), 403);
    for (const cookie of response.cookies.getAll()) refusal.cookies.set(cookie);
    return refusal;
  }

  await ensureCustomerForUser(user);
  finishClientCookies(response);
  const dest = mustSet ? SET_PASSWORD_PATH : destinationFor(user, nextPath);
  response.headers.set("Location", new URL(dest, origin).toString());
  if (dest === SET_PASSWORD_PATH) {
    const meta = user.app_metadata || {};
    if (meta.must_set_password !== true) {
      await admin.auth.admin.updateUserById(user.id, { app_metadata: { ...meta, must_set_password: true } });
    }
    response.cookies.set(PASSWORD_SETUP_COOKIE, "1", {
      path: "/",
      sameSite: "lax",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60,
    });
  }
  const userId = user.id;
  const method = loginMethodFromCallback(otp);
  after(async () => {
    await recordCustomerLogin(userId, method);
    await admin
      .from("crm_customers")
      .update({ whatsapp_opt_in_at: now.toISOString() })
      .eq("id", customer.id)
      .is("whatsapp_opt_in_at", null);
  });
  return response;
}
