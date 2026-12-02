import type { EmailOtpType } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { stampClientSession } from "@/lib/crm/client-session-cookie";
import {
  authCallbackErrorPath,
  authCallbackOrigin,
  authCallbackRedirect,
  createAuthCallbackClient,
  type AuthCallbackCookie,
} from "@/lib/supabase/auth-callback";
import { createServiceClient } from "@/lib/supabase/admin";
import { ensureCustomerForUser, ensureStaff } from "@/lib/crm/auth";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { isGoogleUser, rejectGoogleStaffLogin, verifyGoogleStaffLogin } from "@/lib/crm/google-staff";
import { loginMethodFromCallback, recordCustomerLogin } from "@/lib/crm/customer-login";
import { safeInternalPath } from "@/lib/crm/safe-path";
import {
  PASSWORD_SETUP_COOKIE,
  SET_PASSWORD_PATH,
  mustSetPassword,
  shouldForcePasswordSetup,
} from "@/lib/crm/session";

const OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

function asOtpType(value: string | null): EmailOtpType | null {
  if (!value) return null;
  return OTP_TYPES.has(value as EmailOtpType) ? (value as EmailOtpType) : null;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = authCallbackOrigin(request);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = asOtpType(url.searchParams.get("type"));
  const next = url.searchParams.get("next") || "/mon-compte";
  const exchanged = Boolean(code || tokenHash);
  const writes: AuthCallbackCookie[] = [];
  const supabase = await createAuthCallbackClient(writes);

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error("[auth/callback] échange de session impossible");
      return authCallbackRedirect(origin, authCallbackErrorPath(next), writes);
    }
  } else if (tokenHash) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type || "invite",
    });
    if (error) {
      console.error("[auth/callback] vérification du jeton impossible");
      return authCallbackRedirect(origin, authCallbackErrorPath(next), writes);
    }
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return authCallbackRedirect(origin, authCallbackErrorPath(next), writes);
  }

  // Entrée Google de l’équipe : domaine travelba.fr et collègue invité, vérifiés côté serveur.
  if (url.searchParams.get("staff") === "google" || (next.startsWith("/admin") && isGoogleUser(user))) {
    const decision = await verifyGoogleStaffLogin(user);
    if (!decision.ok) {
      await supabase.auth.signOut();
      await rejectGoogleStaffLogin(user, decision.reason);
      return authCallbackRedirect(origin, `/admin/login?error=google-${decision.reason}`, writes);
    }
    await recordAgencyJournal({
      staffId: decision.staffId,
      action: "login",
      entityType: "session",
      summary: "Connexion à l’espace agence par Google.",
      path: "/auth/callback",
    });
  }

  await ensureCustomerForUser(user);
  const staff = await ensureStaff(user);
  if (exchanged && !staff) {
    await recordCustomerLogin(user.id, loginMethodFromCallback(type));
  }
  const forcePassword = shouldForcePasswordSetup({
    flagged: mustSetPassword(user),
    type,
    next,
  });

  if (forcePassword) {
    await stampMustSetPassword(user.id);
    const response = authCallbackRedirect(origin, SET_PASSWORD_PATH, writes);
    response.cookies.set(PASSWORD_SETUP_COOKIE, "1", passwordSetupCookieOptions(true));
    return response;
  }

  const safeNext = safeInternalPath(next, "/mon-compte");
  const dest = safeNext.startsWith("/admin") && !staff ? "/mon-compte" : safeNext;
  const response = authCallbackRedirect(origin, dest, writes);
  response.cookies.set(PASSWORD_SETUP_COOKIE, "", passwordSetupCookieOptions(false));
  if (!staff) {
    stampClientSession(response, (await cookies()).getAll(), process.env.NODE_ENV === "production");
  }
  return response;
}

function passwordSetupCookieOptions(active: boolean) {
  return {
    path: "/",
    sameSite: "lax" as const,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    maxAge: active ? 60 * 60 : 0,
  };
}

async function stampMustSetPassword(userId: string) {
  try {
    const admin = createServiceClient();
    const { data } = await admin.auth.admin.getUserById(userId);
    const meta = data.user?.app_metadata || {};
    if (meta.must_set_password === true) return;
    await admin.auth.admin.updateUserById(userId, {
      app_metadata: { ...meta, must_set_password: true },
    });
  } catch {
    console.error("[auth/callback] impossible de poser must_set_password");
  }
}
