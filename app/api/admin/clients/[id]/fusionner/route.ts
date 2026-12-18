import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { mergeTransferLines } from "@/lib/crm/customer-delete-guard";
import { MergeCustomersError, mergeCustomers } from "@/lib/crm/merge-customers";
import { customerFullName } from "@/lib/crm/types";
import { createServiceClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function countEq(admin: ReturnType<typeof createServiceClient>, table: string, column: string, id: string) {
  const { count, error } = await admin.from(table).select("id", { count: "exact", head: true }).eq(column, id);
  if (error) return 0;
  return count || 0;
}

/** Aperçu : ce qui quitte la fiche de l’URL vers la cible. Rien n’est écrit. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (auth.staff.role !== "admin") return jsonError("Réservé aux administrateurs.", 403);
  const { id } = await ctx.params;
  const cible = new URL(request.url).searchParams.get("cible") || "";
  if (!UUID.test(id) || !UUID.test(cible)) return jsonError("Client invalide.", 400);
  if (id === cible) return jsonError("Choisissez deux fiches différentes.", 400);
  const admin = createServiceClient();
  const [source, target, dossiers, billed, compagnons, mouvements, pieces] = await Promise.all([
    admin.from("crm_customers").select("id, first_name, last_name").eq("id", id).maybeSingle(),
    admin.from("crm_customers").select("id, first_name, last_name").eq("id", cible).maybeSingle(),
    countEq(admin, "crm_bookings", "customer_id", id),
    admin.from("crm_bookings").select("id", { count: "exact", head: true }).eq("billing_customer_id", id).neq("customer_id", id),
    countEq(admin, "crm_travel_companions", "customer_id", id),
    countEq(admin, "crm_transactions", "customer_id", id),
    countEq(admin, "crm_travel_documents", "customer_id", id),
  ]);
  if (!source.data || !target.data) return jsonError("Client introuvable.", 404);
  const lines = mergeTransferLines({
    dossiers: dossiers + (billed.count || 0),
    compagnons,
    mouvements,
    pieces,
  });
  return NextResponse.json({
    cible: {
      id: cible,
      nom: customerFullName({
        first_name: String(target.data.first_name || ""),
        last_name: String(target.data.last_name || ""),
      }),
    },
    source: {
      id,
      nom: customerFullName({
        first_name: String(source.data.first_name || ""),
        last_name: String(source.data.last_name || ""),
      }),
    },
    lignes: lines,
  });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (auth.staff.role !== "admin") return jsonError("Réservé aux administrateurs.", 403);
  const body = (await request.json().catch(() => null)) as {
    doublon_id?: unknown;
    confirmer?: unknown;
    forcer?: unknown;
  } | null;
  const { id } = await ctx.params;
  try {
    const result = await mergeCustomers(createServiceClient(), {
      keepId: id,
      dropId: typeof body?.doublon_id === "string" ? body.doublon_id : "",
      confirmer: body?.confirmer,
      force: body?.forcer === true,
      actor: auth.staff.id,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof MergeCustomersError) return jsonError(err.message, 400);
    return jsonError("Fusion impossible.", 500);
  }
}
