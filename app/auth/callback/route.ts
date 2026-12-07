import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { stampClientSession } from "@/lib/crm/client-session-cookie";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { ensureCustomerForUser, ensureStaff } from "@/lib/crm/auth";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { isGoogleUser, rejectGoogleStaffLogin, verifyGoogleStaffLogin } from "@/lib/crm/google-staff";
import { loginMethodFromCallback, recordCustomerLogin } from "@/lib/crm/customer-login";
import { safeInternalPath } from "@/lib/crm/safe-path";
import { readVerifiedSession } from "@/lib/crm/verified-user";
import {
  agencyLoginErrorCode,
  agencySessionDecision,
  authMethodsFromClaims,
  roleNeedsGoogle,
} from "@/lib/crm/agency-auth-policy";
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
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = asOtpType(url.searchParams.get("type"));
  const next = url.searchParams.get("next") || "/mon-compte";
  const exchanged = Boolean(code || tokenHash);
  const supabase = await createClient();

  if (code) {
    await supabase.auth.exchangeCodeForSession(code);
  } else if (tokenHash) {
    await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type || "invite",
    });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(new URL(next.startsWith("/admin") ? "/admin/login?error=auth" : "/connexion?error=auth", url.origin));
  }

  // Entrée Google de l’équipe : domaine travelba.fr et collègue invité, vérifiés côté serveur.
  if (url.searchParams.get("staff") === "google" || (next.startsWith("/admin") && isGoogleUser(user))) {
    const decision = await verifyGoogleStaffLogin(user);
    if (!decision.ok) {
      await supabase.auth.signOut();
      await rejectGoogleStaffLogin(user, decision.reason);
      return NextResponse.redirect(new URL(`/admin/login?error=google-${decision.reason}`, url.origin));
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
  // TB-04 : un lien de récupération, d’invitation ou magique n’ouvre plus l’agence en mode `enforce`.
  if (staff && roleNeedsGoogle(staff.role)) {
    const { claims } = await readVerifiedSession(supabase);
    const decision = agencySessionDecision({
      role: staff.role,
      amr: authMethodsFromClaims(claims),
      appMetadata: user.app_metadata,
    });
    if (decision.verdict === "block") {
      await supabase.auth.signOut({ scope: "local" });
      await recordAgencyJournal({
        staffId: staff.id,
        action: "login_failed",
        entityType: "session",
        summary: "Lien e-mail refusé pour l’espace agence : Google obligatoire.",
        path: "/auth/callback",
      });
      return NextResponse.redirect(new URL(`/admin/login?error=${agencyLoginErrorCode(decision.reason)}`, url.origin));
    }
  }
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
    const passwordTarget = type === "recovery" ? `${SET_PASSWORD_PATH}?nouveau=1` : SET_PASSWORD_PATH;
    const response = NextResponse.redirect(new URL(passwordTarget, url.origin));
    response.cookies.set(PASSWORD_SETUP_COOKIE, "1", passwordSetupCookieOptions(true));
    return response;
  }

  const safeNext = safeInternalPath(next, "/mon-compte");
  const dest = safeNext.startsWith("/admin") && !staff ? "/mon-compte" : safeNext;
  const response = NextResponse.redirect(new URL(dest, url.origin));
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
