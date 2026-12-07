import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { sessionIdFromAccessToken } from "@/lib/crm/agency-access";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { DESK_COOKIE, deskBypass } from "@/lib/crm/desk-mode";
import { jsonError } from "@/lib/crm/auth";
import { recordCustomerLogin } from "@/lib/crm/customer-login";
import { stampClientSession } from "@/lib/crm/client-session-cookie";
import { PASSWORD_SETUP_COOKIE, needsClientOnboarding, withoutMustSetPassword } from "@/lib/crm/session";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { readVerifiedUser } from "@/lib/crm/verified-user";
import { AGENCY_GOOGLE_REQUIRED_MESSAGE, agencyGoogleMode, roleNeedsGoogle } from "@/lib/crm/agency-auth-policy";

export const runtime = "nodejs";

/**
 * Après un signInWithPassword réussi.
 * Le mot de passe n’est pas modifié. Aucun e-mail ni WhatsApp.
 * On retire seulement le drapeau qui renvoyait vers « définir un mot de passe ».
 */
export async function POST() {
  const supabase = await createClient();
  const user = await readVerifiedUser(supabase);
  if (!user) return jsonError("Non authentifié", 401);

  const staff = await readActiveStaff(user.id);
  if (staff && staff.active === false) return jsonError("Cet accès est désactivé.", 403);
  // TB-04 : mot de passe saisi dans le navigateur (signInWithPassword) par un rôle agence, mode `enforce`.
  if (staff && agencyGoogleMode() === "enforce" && roleNeedsGoogle(staff.role)) {
    await supabase.auth.signOut({ scope: "local" });
    await recordAgencyJournal({
      staffId: staff.id,
      action: "login_failed",
      entityType: "session",
      summary: "Mot de passe refusé pour l’espace agence : Google obligatoire.",
      path: "/api/auth/known-password",
    });
    return jsonError(AGENCY_GOOGLE_REQUIRED_MESSAGE, 403);
  }
  if (staff) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const sessionId = sessionIdFromAccessToken(session?.access_token);
    if (sessionId) {
      try {
        const admin = createServiceClient({ allowPreview: true });
        await admin.from("crm_staff_sessions").upsert(
          {
            staff_id: staff.id,
            session_id: sessionId,
            last_seen_at: new Date().toISOString(),
            user_agent: null,
          },
          { onConflict: "staff_id,session_id" }
        );
      } catch {
        /* Table absente : la connexion continue. */
      }
    }
    await recordAgencyJournal({
      staffId: staff.id,
      action: "login",
      entityType: "session",
      summary: "Connexion à l’espace agence.",
      path: "/api/auth/known-password",
    });
  }

  const jar = await cookies();
  if (deskBypass(jar.get(DESK_COOKIE)?.value, user.id)) {
    // Mode desk : pas de drapeau à retirer, mais la connexion reste journalisée.
    await recordCustomerLogin(user.id, "desk");
    return sessionResponse(jar.getAll(), { staff: false, needsOnboarding: false });
  }

  if (user.app_metadata?.must_set_password === true) {
    try {
      const admin = createServiceClient();
      const { data: fresh } = await admin.auth.admin.getUserById(user.id);
      const meta = withoutMustSetPassword(fresh.user?.app_metadata || user.app_metadata || {});
      const { error } = await admin.auth.admin.updateUserById(user.id, {
        app_metadata: meta,
      });
      if (error) {
        console.error("[auth/known-password] drapeau");
        return jsonError("Connexion impossible", 500);
      }
      await supabase.auth.refreshSession();
    } catch {
      console.error("[auth/known-password] indisponible");
      return jsonError("Connexion impossible", 500);
    }
  }

  await recordCustomerLogin(user.id, "password");

  return sessionResponse(jar.getAll(), {
    staff: Boolean(staff),
    needsOnboarding: !staff && needsClientOnboarding(user),
  });
}

function sessionResponse(
  jar: { name: string; value: string }[],
  payload: { staff: boolean; needsOnboarding: boolean },
) {
  const response = NextResponse.json({ ok: true, ...payload });
  response.cookies.set(PASSWORD_SETUP_COOKIE, "", {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    maxAge: 0,
  });
  return stampClientSession(response, jar, process.env.NODE_ENV === "production");
}

async function readActiveStaff(userId: string): Promise<{ id: string; active: boolean; role: string | null } | null> {
  try {
    const admin = createServiceClient({ allowPreview: true });
    const first = await admin.from("crm_staff").select("id, active, role").eq("auth_user_id", userId).maybeSingle();
    if (!first.error && first.data) {
      const row = first.data as { id: string; active?: boolean; role?: string | null };
      return { id: row.id, active: row.active !== false, role: row.role ?? null };
    }
    const second = await admin.from("crm_staff").select("id, role").eq("auth_user_id", userId).maybeSingle();
    if (second.error || !second.data) return null;
    const row = second.data as { id: string; role?: string | null };
    return { id: row.id, active: true, role: row.role ?? null };
  } catch {
    return null;
  }
}
