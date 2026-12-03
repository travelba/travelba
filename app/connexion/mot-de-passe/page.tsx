import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SetPasswordForm } from "@/components/auth/SetPasswordForm";
import { getSessionUser, getStaffForUser } from "@/lib/crm/auth";
import { passwordAccessMessage } from "@/lib/crm/password-access";
import {
  ONBOARDING_PATH,
  PASSWORD_SETUP_COOKIE,
  hasChosenPassword,
  mayShowPasswordSetup,
  restrictedRoleHome,
  mustSetPassword,
  needsClientOnboarding,
  withoutMustSetPassword,
} from "@/lib/crm/session";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";

export default async function SetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ nouveau?: string | string[] }>;
}) {
  const { user } = await getSessionUser();
  if (!user) redirect("/connexion");
  const [staff, query] = await Promise.all([getStaffForUser(user.id), searchParams]);
  const desk = staff?.role === "partner" ? "partner" : staff ? "agence" : "client";
  const blocked = await blockedAccountMessage(user.id, staff?.active, desk === "partner" ? "en" : "fr");
  if (blocked) return <SetPasswordForm desk={desk} blocked={blocked} />;

  const jar = await cookies();
  const setupCookie = jar.get(PASSWORD_SETUP_COOKIE)?.value === "1";
  // Drapeau resté après un mot de passe déjà choisi, hors lien : on le retire.
  // Pendant le lien, il reste : la récupération doit encore écrire le nouveau mot de passe.
  if (hasChosenPassword(user) && mustSetPassword(user) && !setupCookie) {
    await clearStalePasswordFlag(user.id);
  }
  const allowed = mayShowPasswordSetup({
    mustSetPassword: mustSetPassword(user),
    hasPassword: hasChosenPassword(user),
    staff: Boolean(staff),
    setupCookie,
  });
  if (!allowed) {
    const home = restrictedRoleHome(staff?.role);
    if (home) redirect(home);
    if (staff) redirect("/admin");
    if (!mustSetPassword(user) || hasChosenPassword(user)) {
      redirect(needsClientOnboarding(user) ? ONBOARDING_PATH : "/mon-compte");
    }
    redirect("/connexion");
  }
  const nouveau = Array.isArray(query.nouveau) ? query.nouveau[0] : query.nouveau;
  const intent = nouveau === "1" || hasChosenPassword(user) ? "nouveau" : "definir";
  return <SetPasswordForm desk={desk} intent={intent} />;
}

async function blockedAccountMessage(userId: string, staffActive: boolean | null | undefined, lang: "fr" | "en") {
  const active = staffActive === undefined ? null : staffActive;
  const known = passwordAccessMessage({ bannedUntil: null, staffActive: active, lang });
  if (known) return known;
  let bannedUntil: string | null = null;
  try {
    const admin = createServiceClient();
    const { data } = await admin.auth.admin.getUserById(userId);
    bannedUntil = data.user?.banned_until ?? null;
  } catch {
    bannedUntil = null;
  }
  return passwordAccessMessage({ bannedUntil, staffActive: active, lang });
}

async function clearStalePasswordFlag(userId: string) {
  try {
    const admin = createServiceClient();
    const { data } = await admin.auth.admin.getUserById(userId);
    const current = data.user?.app_metadata || {};
    if (current.must_set_password !== true) return;
    await admin.auth.admin.updateUserById(userId, {
      app_metadata: withoutMustSetPassword(current),
    });
    const supabase = await createClient();
    await supabase.auth.refreshSession();
  } catch {
    console.error("[mot-de-passe] drapeau");
  }
}
