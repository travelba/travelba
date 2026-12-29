import { NextResponse } from "next/server";
import { jsonError, getSessionUser, getStaffForUser } from "@/lib/crm/auth";
import { isAgencyRole } from "@/lib/crm/agency-access";
import { eventsFromAuditDetail, parseUsageBatch, toUsageAuditRow, aggregateUsage } from "@/lib/crm/ui-usage";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE = 1000;
const MAX_PAGES = 20;

async function staffOf() {
  const { supabase, user } = await getSessionUser();
  if (!user) return { error: jsonError("Non authentifié", 401) } as const;
  const staff = await getStaffForUser(user.id);
  if (!staff || staff.active === false) return { error: jsonError("Accès réservé à l’agence", 403) } as const;
  return { supabase, user, staff } as const;
}

function daysOf(request: Request) {
  const raw = new URL(request.url).searchParams.get("days");
  if (raw == null || raw === "") return 30;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 90) return null;
  return parsed;
}

/** Lot de clics et de pages. Le navigateur envoie un beacon, sans attendre la réponse. */
export async function POST(request: Request) {
  const auth = await staffOf();
  if ("error" in auth) return auth.error;
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 100_000) return jsonError("Lot trop lourd", 413);
    body = JSON.parse(text);
  } catch {
    return jsonError("Lot illisible", 400);
  }
  const parsed = parseUsageBatch(body);
  if (!parsed.ok) return jsonError(parsed.error, 400);
  const row = toUsageAuditRow(auth.staff.id, auth.user.id, parsed.events);
  let error: { message?: string } | null = null;
  try {
    const written = await createServiceClient().from("crm_audit_events").insert(row);
    error = written.error;
  } catch (caught) {
    error = { message: caught instanceof Error ? caught.message : "service" };
  }
  if (error) {
    console.error("[ui-usage] écriture impossible", error.message || "erreur");
    return jsonError("Enregistrement impossible", 500);
  }
  return new NextResponse(null, { status: 204 });
}

/** Résumé mobile / tablette / ordinateur. Réservé à l’agence (pas au partenaire, pas au bac Ratehawk). */
export async function GET(request: Request) {
  const auth = await staffOf();
  if ("error" in auth) return auth.error;
  if (!isAgencyRole(auth.staff.role)) return jsonError("Accès réservé à l’agence", 403);
  const jours = daysOf(request);
  if (jours == null) return jsonError("Période invalide", 400);
  const since = new Date(Date.now() - jours * 24 * 60 * 60 * 1000).toISOString();
  const details: unknown[] = [];
  let tronque = false;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE;
    const { data, error } = await auth.supabase
      .from("crm_audit_events")
      .select("detail")
      .eq("entity_type", "ui_usage")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) {
      console.error("[ui-usage] lecture impossible");
      return jsonError("Lecture impossible", 500);
    }
    const rows = data || [];
    for (const row of rows) details.push(row.detail);
    if (rows.length < PAGE) break;
    if (page === MAX_PAGES - 1) tronque = true;
  }
  const events = details.flatMap((detail) => eventsFromAuditDetail(detail));
  return NextResponse.json({ jours, tronque, ...aggregateUsage(events) });
}
