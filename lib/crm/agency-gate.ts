/**
 * Garde des routes `/api/admin` : droit du rôle, accès coupé, journal.
 * Tous les rôles de l’agence voient tous les dossiers : aucun périmètre par dossier.
 * Avant la migration, un administrateur ou un agent garde l’accès d’aujourd’hui.
 */

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  accessTokenClaims,
  isStaffRoleValue,
  matrixFromRows,
  roleAllows,
  type PermissionMatrix,
  type StaffRole,
} from "@/lib/crm/agency-access";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { agencyGateDecision, classifyAgencyRoute, entityIdFromPath } from "@/lib/crm/agency-routes";
import { AUTH_COOKIE_OPTIONS } from "@/lib/supabase/cookie-options";
import { publicSupabaseEnv } from "@/lib/supabase/env";
import { readVerifiedSession } from "@/lib/crm/verified-user";
import { checkAgencySession } from "@/lib/crm/agency-session-guard";
import { agencySessionMessage } from "@/lib/crm/agency-auth-policy";

function clientIp(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || null;
}

export async function gateAgencyApi(request: NextRequest) {
  const classified = classifyAgencyRoute(request.method, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  if (!classified || classified.audience === "public") return NextResponse.next();

  let response = NextResponse.next({ request });
  const { url, anonKey } = publicSupabaseEnv();
  const supabase = createServerClient(url, anonKey, {
    cookieOptions: AUTH_COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, { ...AUTH_COOKIE_OPTIONS, ...options });
        });
      },
    },
  });

  const { user, claims } = await readVerifiedSession(supabase);
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const gate = await loadGate(supabase, user);
  const staff = gate.staff;
  const role = staff?.role ?? null;
  const active = staff?.active !== false;
  const matrix = gate.matrix;
  const permission = classified.permission;
  const allows = role && permission ? roleAllows(role, permission, matrix.rows) : false;

  const decision = agencyGateDecision({
    role,
    active: Boolean(staff) && active,
    matrixReady: matrix.ready,
    audience: classified.audience,
    permission,
    allows,
  });
  if (!decision.allow) {
    return NextResponse.json({ error: decision.reason }, { status: decision.status });
  }

  if (staff && gate.revoked) {
    return NextResponse.json({ error: "Session fermée." }, { status: 401 });
  }

  // TB-04 : session agence sans Google journalisée (mode `log`), refusée en mode `enforce`.
  if (staff) {
    const google = await checkAgencySession({
      role: staff.role,
      claims,
      appMetadata: user.app_metadata,
      userId: user.id,
      staffId: staff.id,
      path: request.nextUrl.pathname,
    });
    if (google.verdict === "block") {
      return NextResponse.json({ error: agencySessionMessage(google.reason) }, { status: 401 });
    }
  }

  if (classified.journal && staff) {
    await recordAgencyJournal({
      staffId: staff.id,
      action: classified.action,
      entityType: classified.entity,
      entityId: entityIdFromPath(request.nextUrl.pathname),
      summary: classified.summary,
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
      path: request.nextUrl.pathname,
      sensitive: classified.sensitive,
    });
  }

  return response;
}

type StaffRow = { id: string; role: StaffRole; active: boolean };

type GateSnapshot = {
  at: number;
  staff: StaffRow | null;
  matrix: { ready: boolean; rows: PermissionMatrix | null };
  revoked: boolean;
};

const gateSnapshots = new Map<string, GateSnapshot>();
const GATE_TTL_MS = 30_000;

async function loadGate(
  supabase: ReturnType<typeof createServerClient>,
  user: { id: string; app_metadata?: Record<string, unknown> }
) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const claims = accessTokenClaims(session?.access_token);
  const key = `${user.id}:${claims.sessionId || "none"}`;
  const hit = gateSnapshots.get(key);
  if (hit && Date.now() - hit.at < GATE_TTL_MS) return hit;
  const [staff, matrix, revoked] = await Promise.all([
    readStaff(supabase, user.id),
    readMatrix(supabase),
    sessionRevoked(supabase, user),
  ]);
  const snap: GateSnapshot = { at: Date.now(), staff, matrix, revoked };
  if (matrix.ready) gateSnapshots.set(key, snap);
  return snap;
}

async function readStaff(
  supabase: ReturnType<typeof createServerClient>,
  userId: string
): Promise<StaffRow | null> {
  const first = await supabase.from("crm_staff").select("id, role, active").eq("auth_user_id", userId).maybeSingle();
  const data = first.error
    ? (await supabase.from("crm_staff").select("id, role").eq("auth_user_id", userId).maybeSingle()).data
    : first.data;
  if (!data?.role) return null;
  const role = data.role as string;
  if (!isStaffRoleValue(role)) return null;
  return {
    id: data.id as string,
    role: role as StaffRole,
    active: first.error ? true : (data as { active?: boolean }).active !== false,
  };
}

async function readMatrix(
  supabase: ReturnType<typeof createServerClient>
): Promise<{ ready: boolean; rows: PermissionMatrix | null }> {
  const { data, error } = await supabase.from("crm_role_permissions").select("role, permission, allowed");
  if (error || !data) return { ready: false, rows: null };
  return {
    ready: true,
    rows: matrixFromRows(data as { role: string; permission: string; allowed: boolean }[]),
  };
}

async function sessionRevoked(
  supabase: ReturnType<typeof createServerClient>,
  user: { app_metadata?: Record<string, unknown> }
) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const claims = accessTokenClaims(session?.access_token);
  const revokedAt = user.app_metadata?.sessions_revoked_at;
  if (typeof revokedAt === "string" && claims.iat != null) {
    const stamp = Date.parse(revokedAt);
    if (Number.isFinite(stamp) && claims.iat * 1000 < stamp) return true;
  }
  if (!claims.sessionId) return false;
  const { data, error } = await supabase
    .from("crm_staff_sessions")
    .select("revoked_at")
    .eq("session_id", claims.sessionId)
    .maybeSingle();
  if (error || !data) return false;
  return Boolean((data as { revoked_at?: string | null }).revoked_at);
}
