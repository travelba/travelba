import { cache } from "react";
import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { readVerifiedSession } from "@/lib/crm/verified-user";
import {
  agencyLoginErrorCode,
  agencySessionDecision,
  agencySessionMessage,
  authMethodsFromClaims,
} from "@/lib/crm/agency-auth-policy";
import { createServiceClient } from "@/lib/supabase/admin";
import type { CrmCustomer, CrmStaff } from "@/lib/crm/types";
import { isAgencyRole } from "@/lib/crm/agency-access";
import { jwtStaffRole, STAFF_COPY } from "@/lib/crm/staff-team";
import { restrictedRoleHome } from "@/lib/crm/session";
import { dbErrorMessage, type DbErrorLike } from "@/lib/crm/db-error";
import { issuesSummary, type BookingIssue } from "@/lib/crm/booking-issues";

/** Mémo request-scoped (pas Cache Components) : layout + requireStaffPage partagent la vérification du JWT. */
export const getSessionUser = cache(async () => {
  const supabase = await createClient();
  const { user, claims } = await readVerifiedSession(supabase);
  return { supabase, user, claims };
});

/** TB-04 : session d’un rôle agence ouverte sans Google, ou trop ancienne, en mode `enforce`. */
function agencySessionBlock(
  staff: Pick<CrmStaff, "role">,
  user: User,
  claims: { amr?: unknown } | null | undefined
) {
  const decision = agencySessionDecision({
    role: staff.role,
    amr: authMethodsFromClaims(claims),
    appMetadata: user.app_metadata,
  });
  return decision.verdict === "block" ? decision.reason : null;
}

export function jsonError(message: string, status = 400, details?: unknown) {
  return NextResponse.json({ error: message, details }, { status });
}

export function jsonIssues(issues: BookingIssue[], status = 400, message?: string) {
  return NextResponse.json(
    { error: message || issuesSummary(issues) || "Opération impossible", issues },
    { status }
  );
}

export function dbError(error: DbErrorLike, status = 400, fallback?: string) {
  console.error("[crm] db:", error?.code ?? "?", error?.message ?? "");
  return jsonError(dbErrorMessage(error, fallback), status);
}

export async function requireAdmin(): Promise<
  | {
      user: User;
      supabase: Awaited<ReturnType<typeof createClient>>;
      staff: CrmStaff;
    }
  | NextResponse
> {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (auth.staff.role !== "admin") return jsonError(STAFF_COPY.forbidden, 403);
  return auth;
}

export async function requireStaff(): Promise<
  | {
      user: User;
      supabase: Awaited<ReturnType<typeof createClient>>;
      staff: CrmStaff;
    }
  | NextResponse
> {
  const opened = await openStaffSession();
  if (opened instanceof NextResponse) return opened;
  if (opened.staff.role === "partner" || opened.staff.role === "ratehawk_cert") {
    return jsonError("Accès réservé à l’agence", 403);
  }
  return opened;
}

/** Ratehawk : l’agence, et le relecteur de certification. Le partenaire MyLER reste dehors. */
export async function requireRatehawkActor(): Promise<
  | {
      user: User;
      supabase: Awaited<ReturnType<typeof createClient>>;
      staff: CrmStaff;
    }
  | NextResponse
> {
  const opened = await openStaffSession();
  if (opened instanceof NextResponse) return opened;
  if (opened.staff.role === "ratehawk_cert" || isAgencyRole(opened.staff.role)) return opened;
  return jsonError("Accès réservé à l’agence", 403);
}

/** Little Emperors : l’agence, et le partenaire pour la lecture et l’actualisation. */
export async function requireLittleEmperorsActor(): Promise<
  | {
      user: User;
      supabase: Awaited<ReturnType<typeof createClient>>;
      staff: CrmStaff;
    }
  | NextResponse
> {
  return openStaffSession();
}

async function openStaffSession(): Promise<
  | {
      user: User;
      supabase: Awaited<ReturnType<typeof createClient>>;
      staff: CrmStaff;
    }
  | NextResponse
> {
  const { supabase, user, claims } = await getSessionUser();
  if (!user) return jsonError("Non authentifié", 401);

  const staff = await ensureStaff(user);
  if (!staff) return jsonError("Accès réservé à l’agence", 403);
  const blocked = agencySessionBlock(staff, user, claims);
  if (blocked) return jsonError(agencySessionMessage(blocked), 401);
  return { user, supabase, staff };
}

export async function requireCustomer(): Promise<
  | {
      user: User;
      supabase: Awaited<ReturnType<typeof createClient>>;
      customer: CrmCustomer;
    }
  | NextResponse
> {
  const { supabase, user } = await getSessionUser();
  if (!user) return jsonError("Non authentifié", 401);

  const customer = await ensureCustomerForUser(user);
  if (!customer) return jsonError("Compte client introuvable", 403);
  return { user, supabase, customer };
}

const STAFF_COLUMNS = "id, auth_user_id, role, full_name, active, email, created_at, updated_at";
const staffRowCache = new Map<string, { at: number; row: CrmStaff | null }>();
const STAFF_ROW_TTL_MS = 60_000;

export const getStaffForUser = cache(async (userId: string) => {
  const hit = staffRowCache.get(userId);
  if (hit && Date.now() - hit.at < STAFF_ROW_TTL_MS) return hit.row;
  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_staff")
    .select(STAFF_COLUMNS)
    .eq("auth_user_id", userId)
    .maybeSingle();
  const row = (data as CrmStaff | null) ?? null;
  staffRowCache.set(userId, { at: Date.now(), row });
  return row;
});

export async function ensureStaff(user: User): Promise<CrmStaff | null> {
  const existing = await getStaffForUser(user.id);
  if (existing) {
    if (existing.active === false) return null;
    await stampStaffRole(user, existing.role);
    return existing;
  }

  try {
    const admin = createServiceClient();
    const { count } = await admin
      .from("crm_staff")
      .select("id", { count: "exact", head: true });
    if ((count ?? 0) > 0) return null;

    const { data: created, error } = await admin
      .from("crm_staff")
      .insert({
        auth_user_id: user.id,
        role: "admin",
        full_name: user.email?.split("@")[0] || "Agent",
      })
      .select(STAFF_COLUMNS)
      .single();
    if (error) return null;
    const staff = created as CrmStaff;
    await stampStaffRole(user, staff.role);
    return staff;
  } catch {
    return null;
  }
}

async function stampStaffRole(user: User, role: CrmStaff["role"]) {
  const crmRole = jwtStaffRole(role);
  if (user.app_metadata?.crm_role === crmRole) return;
  try {
    const admin = createServiceClient();
    await admin.auth.admin.updateUserById(user.id, {
      app_metadata: {
        ...(user.app_metadata || {}),
        crm_role: crmRole,
      },
    });
  } catch {
    /* JWT is refreshed on the next sign-in; crm_staff remains the source of truth. */
  }
}

export const ensureCustomerForUser = cache(async (user: User): Promise<CrmCustomer | null> => {
  const email = (user.email || "").trim().toLowerCase();
  if (!email) return null;

  try {
    const admin = createServiceClient();
    const { data: byAuth } = await admin
      .from("crm_customers")
      .select("*")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (byAuth) return byAuth as CrmCustomer;

    const { data: byEmail } = await admin
      .from("crm_customers")
      .select("*")
      .eq("email", email)
      .maybeSingle();

    if (byEmail) {
      if (!byEmail.auth_user_id) {
        const { data: linked } = await admin
          .from("crm_customers")
          .update({ auth_user_id: user.id })
          .eq("id", byEmail.id)
          .select("*")
          .single();
        return (linked as CrmCustomer) || (byEmail as CrmCustomer);
      }
      if (byEmail.auth_user_id === user.id) return byEmail as CrmCustomer;
      return null;
    }

    return null;
  } catch {
    return null;
  }
});

/** Guard for App Router admin pages — redirects to /admin/login if needed. */
export async function requireStaffPage(): Promise<{
  supabase: Awaited<ReturnType<typeof createClient>>;
  user: User;
  staff: CrmStaff;
}> {
  const { redirect } = await import("next/navigation");
  const { supabase, user, claims } = await getSessionUser();
  if (!user) {
    redirect("/admin/login");
  }
  const authedUser = user as User;
  const staff = await ensureStaff(authedUser);
  if (!staff) {
    const customer = await ensureCustomerForUser(authedUser);
    redirect(customer ? "/mon-compte" : "/connexion?error=no-account");
  }
  const blocked = agencySessionBlock(staff as CrmStaff, authedUser, claims);
  if (blocked) redirect(`/admin/login?error=${agencyLoginErrorCode(blocked)}`);
  return { supabase, user: authedUser, staff: staff as CrmStaff };
}

/** Écran d’équipe : un agent voit l’explication, seul un administrateur gère les collègues. */
export async function requireAdminPage() {
  const { redirect } = await import("next/navigation");
  const ctx = await requireStaffPage();
  const home = restrictedRoleHome(ctx.staff.role);
  if (home) redirect(home);
  return ctx;
}
