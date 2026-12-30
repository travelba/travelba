import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { refreshBookingLedger } from "@/lib/crm/bookings";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { attachBookingDocument } from "@/lib/crm/booking-document-write";
import { missingDbColumn } from "@/lib/crm/optional-column";
import { downloadCrmFile, removeCrmFiles } from "@/lib/crm/files";
import { parseStepCommit } from "@/lib/crm/step-add";
import { commitAddedSteps, discardStepPaths, loadStepContext, stepAddAllowed, type LoadedCard } from "@/lib/crm/step-add-run";
import { guardDirectCardWrite } from "@/lib/crm/card-duplicate-guard";
import { stayCardKind } from "@/lib/crm/card-duplicate";
import { journalCardWrite } from "@/lib/crm/card-write-log";
import type { SupabaseClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

async function writeRow(
  supabase: SupabaseClient,
  action: "insert" | "update",
  bookingId: string,
  row: Record<string, unknown>,
  id?: string
) {
  const run = async (payload: Record<string, unknown>) => {
    if (action === "insert") {
      const kind = typeof payload.kind === "string" ? payload.kind : "";
      if (stayCardKind(kind)) {
        const guarded = await guardDirectCardWrite(
          supabase,
          bookingId,
          {
            id: "",
            kind,
            title: typeof payload.title === "string" ? payload.title : null,
            supplier: typeof payload.supplier === "string" ? payload.supplier : null,
            confirmation_ref: typeof payload.confirmation_ref === "string" ? payload.confirmation_ref : null,
            start_at: typeof payload.start_at === "string" ? payload.start_at : null,
            end_at: typeof payload.end_at === "string" ? payload.end_at : null,
            amount: typeof payload.amount === "number" ? payload.amount : null,
            details:
              payload.details && typeof payload.details === "object"
                ? (payload.details as Record<string, unknown>)
                : {},
          },
          payload.duplicateAction === "create" || payload.forcer_doublon === true ? { forcer_doublon: true } : payload,
          { source: "etapes", path: `/api/admin/bookings/${bookingId}/etapes` }
        );
        if (guarded.action === "refuse") throw new Error(guarded.error);
        if (guarded.action === "complete") return { data: { id: guarded.carte_id }, error: null };
        payload = { ...payload, details: guarded.details };
      }
      const row = { ...payload };
      delete row.forcer_doublon;
      delete row.duplicateAction;
      delete row.confirmer_doublon;
      const inserted = await supabase.from("crm_booking_items").insert({ booking_id: bookingId, ...row }).select("id").single();
      if (!inserted.error && inserted.data) {
        await journalCardWrite({
          bookingId,
          cardId: String((inserted.data as { id: string }).id),
          title: String(payload.title || ""),
          actor: { source: "etapes", path: `/api/admin/bookings/${bookingId}/etapes` },
          gesture: payload.forcer_doublon === true || payload.duplicateAction === "create" ? "force" : "create",
        });
      }
      return inserted;
    }
    return supabase.from("crm_booking_items").update(payload).eq("id", id || "").eq("booking_id", bookingId).select("id").single();
  };
  let result = await run(row);
  if (result.error && missingDbColumn(result.error, "price_mode")) {
    const next = { ...row };
    delete next.price_mode;
    result = await run(next);
  }
  if (result.error || !result.data) throw new Error("L’étape n’a pas été ajoutée.");
  return { id: String((result.data as { id: string }).id) };
}

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!stepAddAllowed(auth.staff.role)) return jsonError("Accès en lecture seule.", 403);
  const { id } = await ctx.params;
  const body = await request.json().catch(() => null);
  const parsed = parseStepCommit(body);
  if (!parsed.ok) return jsonError(parsed.error);
  let context: Awaited<ReturnType<typeof loadStepContext>>;
  try {
    context = await loadStepContext(auth.supabase, id);
  } catch {
    return jsonError("Dossier illisible.");
  }
  if (!context) return jsonError("Dossier introuvable", 404);
  const allowed = new Set(context.partyKeys);
  for (const step of parsed.value.steps) {
    step.partyKeys = step.partyKeys.filter((key) => allowed.has(key));
  }
  const supabase = auth.supabase;
  const result = await commitAddedSteps(
    { staffId: auth.user.id, commit: parsed.value, existing: context.existing as LoadedCard[], custom: context.custom },
    {
      download: async (path) => (await downloadCrmFile(path)).bytes,
      remove: removeCrmFiles,
      insertCard: (row) => writeRow(supabase, "insert", id, row),
      updateCard: async (itemId, patch) => {
        await writeRow(supabase, "update", id, patch, itemId);
      },
      writeOrder: async (order, custom) => {
        for (const row of order) {
          const { error } = await supabase.from("crm_booking_items").update({ sort_order: row.sort }).eq("id", row.id).eq("booking_id", id);
          if (error) throw new Error("L’ordre n’a pas été enregistré.");
        }
        const { error } = await supabase.from("crm_bookings").update({ items_order_custom: custom }).eq("id", id);
        if (error) throw new Error("L’ordre n’a pas été enregistré.");
      },
      attach: async (itemId, file, visible) => {
        const saved = await attachBookingDocument(supabase, {
          bookingId: id,
          itemId,
          kind: "other",
          visibleToClient: visible,
          file: { name: file.name, type: file.type, size: file.bytes.length, bytes: file.bytes },
        });
        if ("error" in saved) throw new Error(saved.error);
      },
      unlinkConfirmations: async (itemId) => {
        await supabase
          .from("crm_booking_documents")
          .update({ booking_item_id: null, visible_to_client: false })
          .eq("booking_id", id)
          .eq("booking_item_id", itemId)
          .neq("kind", "carte d'embarquement");
      },
      journal: (summary, action, diff) =>
        recordAgencyJournal({
          staffId: auth.staff.id,
          action,
          entityType: "dossier",
          entityId: id,
          summary,
          diff,
          path: `/api/admin/bookings/${id}/etapes`,
        }),
      ledger: async () => {
        await refreshBookingLedger(supabase, id);
      },
    }
  );
  if (!result.ok) return jsonError(result.error);
  return NextResponse.json(result);
}

export async function DELETE(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  if (!stepAddAllowed(auth.staff.role)) return jsonError("Accès en lecture seule.", 403);
  await ctx.params;
  const body = await request.json().catch(() => null);
  const paths = body && typeof body === "object" && Array.isArray((body as { paths?: unknown }).paths)
    ? (body as { paths: unknown[] }).paths.map((path) => String(path || "")).filter(Boolean)
    : [];
  if (!paths.length) return NextResponse.json({ ok: true });
  try {
    const clean = discardStepPaths(paths, auth.user.id);
    await removeCrmFiles(clean);
  } catch {
    return jsonError("Fichier temporaire invalide.");
  }
  return NextResponse.json({ ok: true });
}
