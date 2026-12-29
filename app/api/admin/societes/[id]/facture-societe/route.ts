import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { isUuid } from "@/lib/crm/ids";
import {
  generateGroupedComplement,
  generateCompanyInvoice,
  groupedPublicPreview,
  loadCompanyInvoiceDesk,
  previewCompanyInvoice,
  previewGroupedComplement,
  pushCompanyInvoiceToMb3m,
  removeCompanyInvoice,
  restoreCompanyInvoice,
} from "@/lib/crm/grouped-invoice-run";
import { Mb3mSendBlocked } from "@/lib/crm/mb3m-conform";
import { formatMoney } from "@/lib/crm/money";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

function money(amount: number) {
  return formatMoney(amount, "EUR");
}

export async function GET(_request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!isUuid(id)) return jsonError("Société introuvable.", 404);
  const desk = await loadCompanyInvoiceDesk(auth.supabase, id);
  if (!desk.ok) return jsonError(desk.error, desk.status);
  return NextResponse.json({
    avertissement: desk.data.avertissement,
    encours: desk.data.encours,
    payeurs: [desk.data.payeur],
    factures: desk.data.factures.map((row) => ({
      ...row,
      totalLabel: money(row.total),
      paidLabel: money(row.paid),
      balanceLabel: money(row.balance),
    })),
  });
}

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!isUuid(id)) return jsonError("Société introuvable.", 404);
  const body = (await request.json().catch(() => null)) as {
    action?: string;
    dossier_ids?: string[];
    facture_id?: string;
    confirmer_lignes?: boolean;
    lignes?: { key?: string; libelle?: string }[];
  } | null;
  const action = (body?.action || "").trim();
  const actor = { staffId: auth.staff.id, name: auth.staff.full_name || "Agence" };
  if (action === "mb3m") {
    const factureId = (body?.facture_id || "").trim();
    let pushed;
    try {
      pushed = await pushCompanyInvoiceToMb3m(auth.supabase, id, factureId, actor, {
        acceptDropped: body?.confirmer_lignes === true,
      });
    } catch (error) {
      if (!(error instanceof Mb3mSendBlocked)) throw error;
      return NextResponse.json(
        {
          error: error.message,
          confirmation_requise: error.check.confirmation,
          bloque: error.check.bloque,
          lignes_non_envoyees: error.check.lignes,
          total_crm: error.check.totalCrm,
          total_envoye: error.check.totalEnvoye,
          ecart: error.check.ecart,
        },
        { status: error.check.bloque ? 400 : 409 }
      );
    }
    if (!pushed.ok) return jsonError(pushed.error, pushed.status);
    return NextResponse.json({
      ok: true,
      envoye: false,
      pro_forma: true,
      imprime: false,
      numero: pushed.data.number,
      numero_mb3m: pushed.data.numero,
      erreur_mb3m: pushed.data.erreur,
      avertissement_mb3m: pushed.data.avertissement,
    });
  }
  if (action === "retirer" || action === "restaurer") {
    const factureId = (body?.facture_id || "").trim();
    const result =
      action === "retirer"
        ? await removeCompanyInvoice(auth.supabase, id, factureId, actor)
        : await restoreCompanyInvoice(auth.supabase, id, factureId, actor);
    if (!result.ok) return jsonError(result.error, result.status);
    return NextResponse.json({ ok: true, numero: result.data.number, envoye: false });
  }
  if (action === "complement" || action === "apercu_complement") {
    const desk = await loadCompanyInvoiceDesk(auth.supabase, id);
    if (!desk.ok) return jsonError(desk.error, desk.status);
    const factureId = (body?.facture_id || "").trim();
    if (action === "apercu_complement") {
      const preview = await previewGroupedComplement(auth.supabase, desk.data.ownerId, factureId, body?.lignes, id);
      if (!preview.ok) return jsonError(preview.error, preview.status);
      return NextResponse.json({
        ...groupedPublicPreview(preview.data.document),
        origine: preview.data.originNumber,
        lignes: preview.data.deltas.map((line) => ({
          key: line.key,
          dossier: line.reference,
          libelle: line.label,
          montant: line.amount,
        })),
      });
    }
    const created = await generateGroupedComplement(
      auth.supabase,
      desk.data.ownerId,
      factureId,
      actor,
      body?.lignes,
      id
    );
    if (!created.ok) return jsonError(created.error, created.status);
    return NextResponse.json({
      ok: true,
      envoye: false,
      pro_forma: true,
      id: created.data.id,
      numero: created.data.number,
      numero_mb3m: created.data.numeroMb3m,
      erreur_mb3m: created.data.erreurMb3m,
      avertissement_mb3m: created.data.avertissementMb3m,
      fichier: created.data.fichier,
      total: created.data.document.totalLabel,
      paye: created.data.document.paidLabel,
      reste: created.data.document.balanceLabel,
    });
  }
  const ids = Array.isArray(body?.dossier_ids) ? body.dossier_ids.map((value) => String(value)) : [];
  if (action === "apercu") {
    const preview = await previewCompanyInvoice(auth.supabase, id, ids);
    if (!preview.ok) return jsonError(preview.error, preview.status);
    return NextResponse.json(groupedPublicPreview(preview.data.document));
  }
  if (action === "generer") {
    const created = await generateCompanyInvoice(auth.supabase, id, ids, actor, body?.facture_id);
    if (!created.ok) return jsonError(created.error, created.status);
    return NextResponse.json({
      ok: true,
      envoye: false,
      pro_forma: true,
      id: created.data.id,
      numero: created.data.number,
      numero_mb3m: created.data.numeroMb3m,
      erreur_mb3m: created.data.erreurMb3m,
      avertissement_mb3m: created.data.avertissementMb3m,
      fichier: created.data.fichier,
      total: created.data.document.totalLabel,
      paye: created.data.document.paidLabel,
      reste: created.data.document.balanceLabel,
    });
  }
  return jsonError("Action inconnue.", 400);
}
