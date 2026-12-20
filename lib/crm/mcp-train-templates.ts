import { McpWriteError } from "./mcp-write";
import { trainContentDrafts } from "./train-content";
import { ensureTrainTemplates, trainTemplatesStatus, TRAIN_TEMPLATE_CATEGORY, type TrainTemplateReport } from "./train-templates-arm";

const LABEL: Record<TrainTemplateReport["statut"], string> = {
  approved: "Approuvé par Meta",
  pending: "En attente d’approbation",
  received: "Reçu par Meta, en attente",
  rejected: "Refusé par Meta",
  paused: "Mis en pause par Meta",
  disabled: "Désactivé par Meta",
  unsubmitted: "Créé, pas encore soumis",
  absent: "Absent chez Twilio",
  inconnu: "Statut inconnu",
};

function present(row: TrainTemplateReport) {
  return {
    nom: row.nom,
    variable: row.variable,
    content_sid: row.content_sid,
    statut: row.statut,
    statut_libelle: LABEL[row.statut],
    source: row.source,
    ...(row.cree !== undefined ? { cree: row.cree } : {}),
    ...(row.soumis !== undefined ? { soumis: row.soumis } : {}),
    ...(row.motif_refus ? { motif_refus: row.motif_refus } : {}),
    ...(row.erreur ? { erreur: row.erreur } : {}),
  };
}

const NOTE = "Aucun WhatsApp n’est envoyé. Le CRM n’achète pas les billets.";

export async function deposerModelesTrainWhatsapp(input: Record<string, unknown>, fetchImpl?: typeof fetch) {
  void input;
  const result = await ensureTrainTemplates(fetchImpl);
  if (!result.ok && result.message) throw new McpWriteError(result.message);
  return { ok: result.ok, categorie: TRAIN_TEMPLATE_CATEGORY, modeles: result.modeles.map(present), note: NOTE };
}

export function trainTemplateReadiness(modeles: { nom: string; statut: string }[]) {
  const session = new Set(trainContentDrafts().filter((draft) => draft.approuver === false).map((draft) => draft.friendlyName));
  const optional = new Set(["billet_voyage"]);
  const approuves = modeles.filter((row) => !session.has(row.nom) && !optional.has(row.nom));
  const listes = modeles.filter((row) => session.has(row.nom));
  return {
    pret: approuves.length > 0 && approuves.every((row) => row.statut === "approved"),
    modeles_approuves: approuves.map((row) => row.nom),
    listes_session: listes.map((row) => row.nom),
  };
}

export async function statutModelesTrainWhatsapp(input: Record<string, unknown>, fetchImpl?: typeof fetch) {
  void input;
  const result = await trainTemplatesStatus(fetchImpl);
  const ready = trainTemplateReadiness(result.modeles);
  return {
    ok: result.ok,
    modeles: result.modeles.map(present),
    ...(result.message ? { message: result.message } : {}),
    pret: ready.pret,
    modeles_approuves: ready.modeles_approuves,
    listes_session: ready.listes_session,
    note: "pret compte les modèles soumis à Meta (train_accroche, train_classe, train_tarif, train_accord, train_modifier, train_billet). billet_voyage est le modèle vouvoyé des billets d’avion et de train : tant qu’il n’est pas approuvé, l’envoi reste sur train_billet. Les listes train_horaires_aller_* et train_horaires_retour_* restent en session, elles ne sont pas soumises.",
  };
}
