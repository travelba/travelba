import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { embeddingLiteral, isKnowledgeKind } from "@/lib/crm/concierge-knowledge";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!ID.test(id)) return jsonError("Savoir introuvable", 404);
  const body = (await request.json().catch(() => null)) as {
    kind?: string;
    title?: string;
    content?: string;
    body?: string;
    text?: string;
  } | null;
  const kind = body?.kind || "";
  const title = (body?.title || "").trim();
  const text = (body?.content || body?.body || body?.text || "").trim();
  if (!isKnowledgeKind(kind) || title.length < 2 || text.length < 2) return jsonError("Texte incomplet", 400);
  const titleCut = title.slice(0, 120);
  const bodyCut = text.slice(0, 4000);
  let admin: ReturnType<typeof createServiceClient>;
  try {
    admin = createServiceClient();
  } catch {
    return jsonError("Service indisponible", 503);
  }
  const { data, error } = await admin
    .from("crm_concierge_knowledge")
    .update({
      kind,
      title: titleCut,
      body: bodyCut,
      tags: [kind],
      embedding: embeddingLiteral(`${titleCut}\n${bodyCut}`),
    })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) return jsonError("La fiche n’a pas été mise à jour.", 503);
  if (!data) return jsonError("Savoir introuvable", 404);
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!ID.test(id)) return jsonError("Savoir introuvable", 404);
  let admin: ReturnType<typeof createServiceClient>;
  try {
    admin = createServiceClient();
  } catch {
    return jsonError("Service indisponible", 503);
  }
  const { error, count } = await admin.from("crm_concierge_knowledge").delete({ count: "exact" }).eq("id", id);
  if (error) return jsonError("La fiche n’a pas été retirée.", 503);
  if (!count) return jsonError("Savoir introuvable", 404);
  return NextResponse.json({ ok: true });
}
