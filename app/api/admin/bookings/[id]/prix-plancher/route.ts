import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { applySaleFloor, previewSaleFloor } from "@/lib/crm/sale-floor-apply";

type Ctx = { params: Promise<{ id: string }> };

/** Aperçu : les prix qui seraient relevés. Rien n’est écrit. */
export async function GET(_request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  try {
    const preview = await previewSaleFloor(auth.supabase, id);
    return NextResponse.json({ ecrit: false, messages: preview.messages, reference: preview.reference });
  } catch (error) {
    console.error("[prix]", error instanceof Error ? error.message : error);
    return jsonError("Lecture des prix impossible.", 400);
  }
}

/** Relève les prix de ce dossier seulement. confirmer est exigé. */
export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = (await request.json().catch(() => null)) as { confirmer?: unknown } | null;
  if (body?.confirmer !== true) {
    try {
      const preview = await previewSaleFloor(auth.supabase, id);
      return NextResponse.json({ ecrit: false, messages: preview.messages, reference: preview.reference });
    } catch (error) {
      console.error("[prix]", error instanceof Error ? error.message : error);
      return jsonError("Lecture des prix impossible.", 400);
    }
  }
  try {
    const raised = await applySaleFloor(auth.supabase, id, { actorId: auth.staff.id });
    revalidatePath(`/admin/reservations/${id}`);
    revalidatePath("/admin/argent");
    return NextResponse.json({ ecrit: raised.ecrit, messages: raised.messages, reference: raised.reference });
  } catch (error) {
    console.error("[prix]", error instanceof Error ? error.message : error);
    return jsonError("Les prix n’ont pas été relevés.", 400);
  }
}
