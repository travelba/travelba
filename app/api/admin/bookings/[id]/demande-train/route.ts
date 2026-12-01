import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { createTrainRequest } from "@/lib/crm/train-create";
import { trainProgress, type TrainProgressInput } from "@/lib/crm/train-progress";
import type { TrainOffer } from "@/lib/crm/train-whatsapp";
import { createServiceClient } from "@/lib/supabase/admin";

type Ctx = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const demande = new URL(request.url).searchParams.get("demande") || "";
  if (!UUID.test(demande)) return jsonError("Demande invalide.");
  const admin = createServiceClient();
  const { data, error } = await admin
    .from("crm_train_requests")
    .select("status, step, created_at, updated_at, aller, retour, choix_aller, choix_retour, classe, tarif, reference_sncf, prix_paye, billets_envoyes, retour_date, depart_ville, arrivee_ville, customer_id, pause, prise_en_main, ia, journal, telephone_test")
    .eq("id", demande)
    .eq("booking_id", id)
    .maybeSingle();
  if (error?.code === "42P01") return jsonError("La migration des demandes de train n’est pas appliquée.");
  if (error || !data) return jsonError("Demande introuvable.", 404);
  const row = data as {
    status: string;
    step: string;
    created_at: string;
    updated_at: string;
    aller: TrainOffer[] | null;
    retour: TrainOffer[] | null;
    choix_aller: number | null;
    choix_retour: number | null;
    classe: string | null;
    tarif: string | null;
    reference_sncf: string | null;
    prix_paye: number | null;
    billets_envoyes: string[] | null;
    retour_date: string | null;
    depart_ville: string | null;
    arrivee_ville: string | null;
    customer_id: string | null;
    pause?: boolean | null;
    prise_en_main?: boolean | null;
    ia?: boolean | null;
    journal?: unknown;
    telephone_test?: string | null;
  };
  const globalIa = await admin.from("crm_integrations").select("extra").eq("provider", "train-ia").maybeSingle();
  const iaGlobale = Boolean((globalIa.data as { extra?: { actif?: boolean } } | null)?.extra?.actif);
  const person = row.customer_id
    ? await admin.from("crm_customers").select("first_name").eq("id", row.customer_id).maybeSingle()
    : { data: null };
  const prenom = (person.data as { first_name?: string | null } | null)?.first_name || null;
  const input: TrainProgressInput = {
    status: row.status,
    step: row.step,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    aller: row.aller || [],
    retour: row.retour || [],
    choixAller: row.choix_aller,
    choixRetour: row.choix_retour,
    classe: row.classe,
    tarif: row.tarif,
    reference: row.reference_sncf,
    prix: row.prix_paye == null ? null : Number(row.prix_paye),
    billets: row.billets_envoyes || [],
    retourDate: row.retour_date,
    depart: row.depart_ville,
    arrivee: row.arrivee_ville,
    prenom,
    journal: row.journal,
  };
  return NextResponse.json({
    suivi: trainProgress(input),
    bureau: {
      pause: Boolean(row.pause),
      prise_en_main: Boolean(row.prise_en_main),
      ia: row.ia ?? null,
      ia_globale: iaGlobale,
      cle_openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
      telephone_test: row.telephone_test || null,
    },
  });
}

export async function POST(request: Request, ctx: Ctx) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return jsonError("Requête illisible.");
  const admin = createServiceClient();
  const ids = Array.isArray(body.voyageur_ids) ? body.voyageur_ids.filter((value): value is string => typeof value === "string") : [];
  const created = await createTrainRequest(admin, {
    bookingId: id,
    depart: typeof body.depart === "string" ? body.depart : "",
    arrivee: typeof body.arrivee === "string" ? body.arrivee : "",
    allerDate: typeof body.aller_date === "string" ? body.aller_date : "",
    retourDate: typeof body.retour_date === "string" ? body.retour_date : "",
    allerCreneau: typeof body.aller_creneau === "string" ? body.aller_creneau : "",
    retourCreneau: typeof body.retour_creneau === "string" ? body.retour_creneau : "",
    simple: body.aller_simple === true,
    voyageurIds: ids,
    notes: typeof body.notes === "string" ? body.notes : "",
    telephoneTest: typeof body.telephone_test === "string" ? body.telephone_test : "",
    kind: body.kind,
    anchorItemId: typeof body.anchor_item_id === "string" ? body.anchor_item_id : "",
    anchorSide: typeof body.anchor_side === "string" ? body.anchor_side : "",
    write: true,
  });
  if ("error" in created) return jsonError(created.error || "Enregistrement impossible.");
  if (!created.ecrit) return jsonError("Enregistrement impossible.");
  return NextResponse.json({
    demande_id: created.demande_id,
    statut: created.statut,
    statut_libelle: created.statut_libelle,
    placement: created.placement,
    bot: created.bot,
  });
}
