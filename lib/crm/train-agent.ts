import { generateText, stepCountIs, tool } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { z } from "zod";
import { aiGatewayConfigured, openaiApiKey } from "./ingest-types";
import { availableTrainFares } from "./train-fares";
import { appendTrainJournal, type TrainJournalEntry } from "./train-journal";
import { trainWhatsappRecipient } from "./train-phone";
import type { TrainBotEvent } from "./train-bot";
import { conciergeModelId } from "./whatsapp-conversation";
import { fold } from "./text";
import {
  planTrainAccord,
  planTrainClasseQuestion,
  planTrainCombinations,
  planTrainLegQuestion,
  isTrainSlotPrompt,
  trainListRoute,
  planTrainTarifQuestion,
  quoteTotal,
  TRAIN_LIST_ID,
  TRAIN_LIST_MIN,
  trainChoiceSummary,
  trainDoneBody,
  trainHandoffBody,
  trainHoursAskBody,
  trainRefuseBody,
  trainRepriceNoticeBody,
  trainWaitBody,
  type TrainChoiceState,
  type TrainClasse,
  type TrainLeg,
  type TrainOffer,
  type TrainPlan,
  type TrainTarif,
} from "./train-whatsapp";

/**
 * Agent WhatsApp des trains. OpenAI choisit la fonction.
 * Le code impose l’ordre, cache le prix jusqu’au récap, et n’achète rien.
 * Échec, délai ou interrupteur fermé : le parcours déterministe reprend.
 */

export const TRAIN_AGENT_TIMEOUT_MS = 12_000;

export const TRAIN_AGENT_TOOL_NAMES = [
  "lire_demande",
  "envoyer_question",
  "enregistrer_choix",
  "demander_recherche",
  "envoyer_recap",
  "enregistrer_accord",
  "passer_agence",
  "pause",
] as const;

export type TrainAgentToolName = (typeof TRAIN_AGENT_TOOL_NAMES)[number];

const TOOL_SET = new Set<string>(TRAIN_AGENT_TOOL_NAMES);

export type TrainAgentState = TrainChoiceState & {
  prenom: string;
  depart: string;
  arrivee: string;
  voyageurs: number;
  placement?: string | null;
  telephone_test?: string | null;
  customer_phone?: string | null;
  prix_annonce?: number | null;
};

export type TrainAgentEvent = {
  evenement: TrainBotEvent;
  contrainte?: string;
  suite?: "echange" | "annulation";
};

export type TrainAgentEffect = {
  patch: Record<string, unknown>;
  plan: TrainPlan | null;
  events: TrainAgentEvent[];
  journal: TrainJournalEntry[];
  recipient: string;
};

export type TrainAgentOutcome = {
  fallback: boolean;
  raison: "ok" | "delai" | "erreur" | "vide" | "hors_agent";
  effect: TrainAgentEffect | null;
  journal: TrainJournalEntry[];
};

export type TrainAgentCall = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export type TrainAgentComplete = (input: {
  system: string;
  prompt: string;
  outils: readonly string[];
  call: TrainAgentCall;
}) => Promise<{ texte: string }>;

type EtapeQuestion = "aller" | "tarif" | "retour" | "classe" | "recap" | "attente" | "fait" | "agence";

type Draft = {
  state: TrainAgentState;
  patch: Record<string, unknown>;
  plan: TrainPlan | null;
  events: TrainAgentEvent[];
  notes: { kind: string; texte: string }[];
  recorded: boolean;
  reask: boolean;
  handled: boolean;
  sessionOpen: boolean;
  body: string;
  button: string;
};

const PATCH_KEYS = new Set([
  "status",
  "step",
  "choix_aller",
  "choix_retour",
  "classe",
  "tarif",
  "ambigu_compte",
  "besoin_agence",
  "horaire_leg",
  "prix_annonce",
  "aller_creneau",
  "retour_creneau",
]);

/** `TRAIN_AGENT_MODEL`, sinon le modèle du Concierge. */
export function trainAgentModelId(env: Record<string, string | undefined> = process.env) {
  const raw = (env.TRAIN_AGENT_MODEL || "").trim().replace(/^openai\//, "");
  if (raw && /^[A-Za-z0-9][A-Za-z0-9._-]{0,64}$/.test(raw)) return raw;
  return conciergeModelId(env);
}

export function trainAgentExposesPurchase(names: readonly string[]) {
  return names.some((name) => /achet|command|paiement|pliant|purchase|payer/i.test(name));
}

export function scrubTrainAgentText(value: string) {
  return value
    .replace(/sk-[A-Za-z0-9_-]{6,}/g, "[secret]")
    .replace(/bearer\s+\S+/gi, "Bearer [secret]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

export function readPrixAnnonce(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value * 100) / 100;
  if (typeof value === "string" && value.trim()) {
    const number = Number(value);
    if (Number.isFinite(number)) return Math.round(number * 100) / 100;
  }
  return null;
}

export function trainPlanShowsPrice(plan: TrainPlan | null) {
  if (!plan) return false;
  const blob = [plan.corps, ...Object.values(plan.variables || {}), ...(plan.boutons || []).flatMap((button) => [button.title, button.id])].join("\n");
  return /€/.test(blob);
}

export function trainAgentSystem() {
  return [
    "Tu es la conciergerie Travel BA, au téléphone avec un client, pour UNE demande de train.",
    "Tutoiement, prénom seul, phrases courtes, ton détendu. Français.",
    "Tu choisis seulement une fonction. Le message part par la fonction, pas par ta phrase.",
    "Ordre imposé : trains aller, tarif (non remboursable ou Flex), trains retour s’il y en a, classe, puis le récapitulatif.",
    "Le prix n’existe que dans envoyer_recap. Avant, tu ne le dis pas.",
    "Le train, le tarif et la classe se choisissent en tapant. Un numéro tapé ne choisit rien.",
    "Au moins 3 trains par sens. Tu n’inventes aucun horaire.",
    "Plus tôt, plus tard ou une autre date : demander_recherche avec l’heure dite par le client.",
    "Le bouton Autres horaires ou Un autre créneau n’est pas une heure : on demande le créneau, on l’enregistre, puis seulement on cherche.",
    "S’il réfléchit : pause. Ses choix restent.",
    "Échange, annulation, remboursement, réclamation : passer_agence.",
    "Tu n’achètes rien. Il n’existe pas de fonction d’achat. L’accord prévient seulement le bot SNCF.",
  ].join("\n");
}

/** Prochaine question. Aller, tarif, retour, classe, récap. */
export function prochaineEtapeTrain(state: TrainChoiceState): EtapeQuestion {
  if (state.status === "commande" || state.status === "annulee" || state.step === "fait") return "fait";
  if (state.besoin_agence) return "agence";
  if (state.status === "en_attente") return "attente";
  if (state.choix_aller == null) return "aller";
  if (!state.tarif) return "tarif";
  if (state.retour.length > 0 && state.choix_retour == null) return "retour";
  if (!state.classe) return "classe";
  return "recap";
}

function sameMoney(left: number, right: number) {
  return Math.round(left * 100) === Math.round(right * 100);
}

function sessionPlan(corps: string): TrainPlan {
  return { modele: "session", corps };
}

function legOffers(state: TrainAgentState, leg: "aller" | "retour") {
  return leg === "retour" ? state.retour : state.aller;
}

function chosenOffers(state: TrainAgentState) {
  const aller = state.aller[state.choix_aller ?? -1];
  if (!aller) return [];
  const retour = state.choix_retour == null ? null : state.retour[state.choix_retour] || null;
  return retour ? [aller, retour] : [aller];
}

function comboStillThere(state: TrainAgentState) {
  if (!state.tarif) return false;
  const offers = chosenOffers(state);
  if (!offers.length) return false;
  const fares = availableTrainFares(offers);
  if (!state.classe) return fares.some((fare) => fare.tarif === state.tarif);
  return fares.some((fare) => fare.classe === state.classe && fare.tarif === state.tarif);
}

function tarifOnAller(state: TrainAgentState, tarif: TrainTarif) {
  const aller = state.aller[state.choix_aller ?? -1];
  if (!aller) return false;
  return (["2de", "1re"] as const).some((classe) => typeof aller.prix?.[classe]?.[tarif] === "number");
}

function vueSansPrix(state: TrainAgentState) {
  const ligne = (offer: TrainOffer, index: number) => ({
    index,
    heure: offer.heure_depart,
    numero: offer.numero,
    depart: offer.depart_gare,
    arrivee: offer.arrivee_gare,
  });
  return {
    prochaine: prochaineEtapeTrain(state),
    prenom: state.prenom || "toi",
    trajet: `${state.depart} → ${state.arrivee}`,
    aller: state.aller.map(ligne),
    retour: state.retour.map(ligne),
    choix: {
      aller: state.choix_aller,
      tarif: state.tarif,
      retour: state.choix_retour,
      classe: state.classe,
    },
    minimum: TRAIN_LIST_MIN,
  };
}

export function trainAgentPrompt(input: { state: TrainAgentState; body: string | null; buttonPayload: string | null }) {
  const vue = vueSansPrix(input.state);
  return [
    `Prénom : ${input.state.prenom || "toi"}`,
    `Trajet : ${input.state.depart} → ${input.state.arrivee}`,
    `Étape attendue : ${vue.prochaine}`,
    `Message : ${(input.body || "").replace(/\s+/g, " ").trim().slice(0, 500)}`,
    input.buttonPayload ? `Bouton : ${input.buttonPayload}` : "Bouton : aucun",
    `Demande : ${JSON.stringify(vue)}`,
  ].join("\n");
}

function cloneState(state: TrainAgentState): TrainAgentState {
  return {
    ...state,
    aller: state.aller.slice(),
    retour: state.retour.slice(),
    prix_annonce: readPrixAnnonce(state.prix_annonce),
  };
}

function touch(draft: Draft, partial: Record<string, unknown>) {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(partial)) {
    if (PATCH_KEYS.has(key)) clean[key] = value;
  }
  Object.assign(draft.patch, clean);
  Object.assign(draft.state, clean);
}

function note(draft: Draft, kind: string, texte: string) {
  const clean = scrubTrainAgentText(texte);
  if (!clean) return;
  draft.notes.push({ kind: kind.slice(0, 40), texte: clean });
}

function quoteOf(state: TrainAgentState) {
  const offers = chosenOffers(state);
  const aller = offers[0];
  if (!aller || !state.classe || !state.tarif) return null;
  const retour = offers[1] || null;
  return quoteTotal({
    aller,
    retour,
    classe: state.classe,
    tarif: state.tarif,
    voyageurs: state.voyageurs || 1,
  });
}

function planEtape(state: TrainAgentState, etape: "aller" | "tarif" | "retour" | "classe", sessionOpen: boolean): TrainPlan {
  if (etape === "tarif") return planTrainTarifQuestion();
  if (etape === "classe") return planTrainClasseQuestion();
  const leg: TrainLeg = etape === "retour" ? "retour" : "aller";
  const offers = legOffers(state, leg);
  const route = trainListRoute(offers, leg === "retour" ? state.arrivee : state.depart, leg === "retour" ? state.depart : state.arrivee);
  return planTrainLegQuestion({
    greeting: state.prenom || "toi",
    route,
    date: offers[0]?.date || "",
    leg,
    offers,
    sessionOpen,
  });
}

function legOf(draft: Draft, sens?: "aller" | "retour"): "aller" | "retour" {
  if (sens === "retour" || sens === "aller") return sens;
  if (draft.state.horaire_leg === "retour") return "retour";
  return prochaineEtapeTrain(draft.state) === "retour" ? "retour" : "aller";
}

function askSlot(draft: Draft, sens: "aller" | "retour") {
  draft.handled = true;
  draft.plan = sessionPlan(trainHoursAskBody(sens));
  touch(draft, { status: "propositions", step: "horaires", horaire_leg: sens, ambigu_compte: 0, besoin_agence: false });
  return { ok: true as const, etape: "horaires" as const, sens };
}

function resumeSearch(draft: Draft, sens: "aller" | "retour", contrainte: string, recordSlot = true) {
  const texte = (contrainte || draft.body || "autres horaires").replace(/\s+/g, " ").trim().slice(0, 80) || "autres horaires";
  touch(draft, {
    status: "recherche",
    step: "aller",
    choix_aller: null,
    choix_retour: null,
    classe: null,
    tarif: null,
    ambigu_compte: 0,
    besoin_agence: false,
    horaire_leg: sens,
    prix_annonce: null,
    ...(recordSlot ? (sens === "retour" ? { retour_creneau: texte } : { aller_creneau: texte }) : {}),
  });
  draft.events.push({ evenement: "contrainte", contrainte: texte });
  draft.plan = sessionPlan(`Je cherche d’autres trains pour ${sens === "retour" ? "le retour" : "l’aller"}, ${texte}.`);
  draft.recorded = false;
  return { ok: true as const, sens, contrainte: texte };
}

function reproposer(draft: Draft) {
  const fares = availableTrainFares(chosenOffers(draft.state));
  draft.handled = true;
  if (!fares.length) {
    touch(draft, { status: "prix_a_reconfirmer", step: "accord", classe: null, tarif: null, besoin_agence: false });
    draft.events.push({ evenement: "prix_a_reconfirmer" });
    draft.plan = sessionPlan(trainRepriceNoticeBody());
    return { ok: true as const, repropose: true as const, agence: false as const };
  }
  touch(draft, {
    status: "propositions",
    step: "tarif",
    classe: null,
    tarif: null,
    ambigu_compte: 0,
    besoin_agence: false,
  });
  draft.plan = planTrainCombinations(fares);
  draft.recorded = false;
  return { ok: true as const, repropose: true as const, agence: false as const, choix: fares.map((fare) => fare.titre) };
}

function envoyerRecap(draft: Draft): Record<string, unknown> {
  const etape = prochaineEtapeTrain(draft.state);
  if (etape !== "recap") return envoyerQuestion(draft, etape);
  if (!comboStillThere(draft.state)) return reproposer(draft);
  const quote = quoteOf(draft.state);
  if (!quote || !draft.state.classe || !draft.state.tarif) return reproposer(draft);
  const offers = chosenOffers(draft.state);
  const summary = [
    trainChoiceSummary({
      aller: offers[0],
      retour: offers[1] || null,
      classe: draft.state.classe,
      tarif: draft.state.tarif,
    }),
    draft.state.placement || "",
  ]
    .filter(Boolean)
    .join(" ");
  const changed = draft.state.prix_annonce != null && !sameMoney(draft.state.prix_annonce, quote.total);
  touch(draft, {
    status: "propositions",
    step: "accord",
    classe: draft.state.classe,
    tarif: draft.state.tarif,
    prix_annonce: quote.total,
    ambigu_compte: 0,
    besoin_agence: false,
  });
  draft.plan = planTrainAccord({ greeting: draft.state.prenom || "toi", summary, total: quote.libelle });
  return { ok: true, etape: "recap", total: quote.libelle, prix_change: changed };
}

function envoyerQuestion(draft: Draft, demandee: string): Record<string, unknown> {
  const etape = prochaineEtapeTrain(draft.state);
  if (etape === "recap") return envoyerRecap(draft);
  if (etape === "attente") return reprise(draft);
  if (etape !== "aller" && etape !== "tarif" && etape !== "retour" && etape !== "classe") {
    return { ok: false, raison: "rien à demander" };
  }
  if ((etape === "aller" || etape === "retour") && legOffers(draft.state, etape).length < TRAIN_LIST_MIN) {
    return resumeSearch(draft, etape, "au moins 3 trains", false);
  }
  const plan = planEtape(draft.state, etape, draft.sessionOpen);
  draft.plan = trainPlanShowsPrice(plan) ? sessionPlan(etape === "tarif" ? "Non remboursable ou Flex ?" : "Choisis dans la liste.") : plan;
  touch(draft, { status: "propositions", step: etape, ambigu_compte: 0, besoin_agence: false });
  return { ok: true, etape, corrige: demandee !== etape && demandee !== "" };
}

function reprise(draft: Draft) {
  touch(draft, { status: "prix_a_reconfirmer", besoin_agence: false });
  draft.events.push({ evenement: "prix_a_reconfirmer" });
  draft.plan = sessionPlan(trainRepriceNoticeBody());
  draft.recorded = false;
  return { ok: true as const, reprise: true as const };
}

function buttonIndex(button: string, leg: "aller" | "retour") {
  const match = button.match(/^train:(aller|retour):(\d+)$/);
  if (!match || match[1] !== leg) return null;
  return Number(match[2]);
}

function enregistrerChoix(draft: Draft, args: Record<string, unknown>): Record<string, unknown> {
  const quoi = String(args.quoi || "");
  const etape = prochaineEtapeTrain(draft.state);
  if (quoi !== etape) return { ok: false, raison: `prochaine étape : ${etape}`, etape };
  if (quoi === "aller" || quoi === "retour") {
    const index = buttonIndex(draft.button, quoi);
    const offers = legOffers(draft.state, quoi);
    if (index == null || index < 0 || index >= offers.length) {
      draft.reask = true;
      return { ok: false, raison: "le train se choisit dans la liste, pas en tapant un numéro" };
    }
    if (offers.length < TRAIN_LIST_MIN) return resumeSearch(draft, quoi, "au moins 3 trains", false);
    touch(draft, quoi === "aller" ? { choix_aller: index, ambigu_compte: 0 } : { choix_retour: index, ambigu_compte: 0 });
    draft.plan = null;
    if (quoi === "retour" && draft.state.tarif && !comboStillThere(draft.state)) return reproposer(draft);
    draft.recorded = true;
    draft.handled = true;
    draft.events.push({ evenement: "choix_recu" });
    return { ok: true, index };
  }
  if (quoi === "tarif") {
    const match = draft.button.match(/^train:tarif:(non_remboursable|flex)$/);
    if (!match) {
      draft.reask = true;
      return { ok: false, raison: "le tarif se choisit avec les boutons" };
    }
    const tarif = match[1] as TrainTarif;
    if (!tarifOnAller(draft.state, tarif)) return reproposer(draft);
    touch(draft, { tarif, ambigu_compte: 0 });
    draft.plan = null;
    draft.recorded = true;
    draft.handled = true;
    draft.events.push({ evenement: "choix_recu" });
    return { ok: true, tarif };
  }
  if (quoi === "classe") {
    const match = draft.button.match(/^train:classe:(2de|1re)$/);
    if (!match) {
      draft.reask = true;
      return { ok: false, raison: "la classe se choisit avec les boutons" };
    }
    const classe = match[1] as TrainClasse;
    touch(draft, { classe, ambigu_compte: 0 });
    if (!comboStillThere(draft.state)) return reproposer(draft);
    draft.plan = null;
    draft.recorded = true;
    draft.handled = true;
    draft.events.push({ evenement: "choix_recu" });
    return { ok: true, classe };
  }
  return { ok: false, raison: "choix inconnu" };
}

function enregistrerAccord(draft: Draft): Record<string, unknown> {
  const etape = prochaineEtapeTrain(draft.state);
  if (draft.state.step !== "accord") {
    if (etape === "recap") {
      draft.handled = true;
      return envoyerRecap(draft);
    }
    return envoyerQuestion(draft, etape);
  }
  if (!comboStillThere(draft.state)) return reproposer(draft);
  const quote = quoteOf(draft.state);
  if (!quote) return reproposer(draft);
  draft.handled = true;
  if (draft.state.prix_annonce == null || !sameMoney(draft.state.prix_annonce, quote.total)) return envoyerRecap(draft);
  const offers = chosenOffers(draft.state);
  touch(draft, { status: "choix", step: "fait", prix_annonce: quote.total, ambigu_compte: 0, besoin_agence: false });
  draft.events.push({ evenement: "accord" });
  draft.plan = sessionPlan(
    trainDoneBody({
      greeting: draft.state.prenom || "toi",
      summary: trainChoiceSummary({
        aller: offers[0],
        retour: offers[1] || null,
        classe: draft.state.classe as TrainClasse,
        tarif: draft.state.tarif as TrainTarif,
      }),
    })
  );
  return { ok: true, accord: true };
}

function passerAgence(draft: Draft) {
  touch(draft, { besoin_agence: true });
  draft.events.push({ evenement: "agence" });
  draft.plan = sessionPlan(trainHandoffBody());
  return { ok: true, agence: true };
}

function mettrePause(draft: Draft) {
  touch(draft, { status: "en_attente", ambigu_compte: 0 });
  draft.events.push({ evenement: "relance" });
  draft.plan = sessionPlan(trainWaitBody());
  draft.recorded = false;
  return { ok: true, pause: true };
}

function ensureQuestion(draft: Draft) {
  if (draft.plan) return;
  if (!draft.recorded && !draft.reask) return;
  const etape = prochaineEtapeTrain(draft.state);
  if (etape === "recap") envoyerRecap(draft);
  else if (etape === "aller" || etape === "tarif" || etape === "retour" || etape === "classe") envoyerQuestion(draft, etape);
}

function appliquerOffre(draft: Draft) {
  const match = draft.button.match(/^train:offre:(2de|1re):(non_remboursable|flex)$/);
  if (!match) return { ok: false as const, raison: "combinaison inconnue" };
  const classe = match[1] as TrainClasse;
  const tarif = match[2] as TrainTarif;
  const fares = availableTrainFares(chosenOffers(draft.state));
  if (!fares.some((fare) => fare.classe === classe && fare.tarif === tarif)) return reproposer(draft);
  touch(draft, { classe, tarif, ambigu_compte: 0, besoin_agence: false });
  draft.plan = null;
  draft.recorded = true;
  draft.handled = true;
  draft.events.push({ evenement: "choix_recu" });
  return { ok: true as const, classe, tarif };
}

function appliquerBouton(draft: Draft) {
  const button = draft.button;
  if (!button) return false;
  if (button.startsWith("train:offre:")) {
    draft.plan = null;
    appliquerOffre(draft);
    return draft.recorded || Boolean(draft.plan);
  }
  if (button === TRAIN_LIST_ID) {
    const etape = prochaineEtapeTrain(draft.state);
    if (etape === "aller" || etape === "retour") {
      draft.plan = null;
      envoyerQuestion(draft, etape);
      return true;
    }
    return false;
  }
  if (button === "train:horaires") {
    const sens = legOf(draft);
    draft.plan = null;
    if (isTrainSlotPrompt(draft.body)) askSlot(draft, sens);
    else resumeSearch(draft, sens, draft.body);
    return true;
  }
  if (button === "train:accord:refuse") {
    touch(draft, { status: "annulee", step: "fait", ambigu_compte: 0 });
    draft.events.push({ evenement: "refus" });
    draft.plan = sessionPlan(trainRefuseBody());
    return true;
  }
  if (button === "train:accord:modifier") {
    draft.plan = { modele: "train_modifier", corps: "Tu veux changer quoi ?", variables: {} };
    touch(draft, { step: "accord", ambigu_compte: 0 });
    return true;
  }
  if (button === "train:modifier:train") {
    touch(draft, { choix_aller: null, choix_retour: null, classe: null, tarif: null, status: "propositions", step: "aller" });
    draft.plan = null;
    envoyerQuestion(draft, "aller");
    return true;
  }
  if (button === "train:modifier:tarif") {
    touch(draft, { tarif: null, classe: null, choix_retour: draft.state.retour.length ? null : draft.state.choix_retour });
    draft.plan = null;
    draft.recorded = true;
    return true;
  }
  if (button === "train:modifier:classe") {
    touch(draft, { classe: null });
    draft.plan = null;
    draft.recorded = true;
    return true;
  }
  const etape = prochaineEtapeTrain(draft.state);
  if (button === "train:accord:confirme") {
    draft.plan = null;
    enregistrerAccord(draft);
    return true;
  }
  if ((etape === "aller" || etape === "retour" || etape === "tarif" || etape === "classe") && button.startsWith("train:")) {
    draft.plan = null;
    enregistrerChoix(draft, { quoi: etape });
    return draft.recorded || Boolean(draft.plan);
  }
  return false;
}

function boutonIgnore(draft: Draft, start: EtapeQuestion) {
  const button = draft.button;
  if (draft.handled || !button.startsWith("train:")) return false;
  if (button.startsWith("train:offre:")) return !draft.recorded;
  if (/^train:(aller|retour):\d+$/.test(button) || button.startsWith("train:tarif:") || button.startsWith("train:classe:")) {
    return !draft.recorded && (start === "aller" || start === "tarif" || start === "retour" || start === "classe");
  }
  if (button === "train:accord:confirme") return draft.state.status !== "choix";
  if (button === "train:accord:refuse") return draft.state.status !== "annulee";
  if (button === "train:horaires") return draft.state.status !== "recherche" && draft.state.step !== "horaires";
  if (button === TRAIN_LIST_ID || button.startsWith("train:modifier") || button === "train:accord:modifier") return !draft.plan;
  return false;
}

function journalOf(draft: Draft, at: string): TrainJournalEntry[] {
  return draft.notes.map((entry) => ({ at, texte: entry.texte, ia: true, kind: entry.kind }));
}

function materialize(draft: Draft, at: string): TrainAgentEffect {
  const recipient = trainWhatsappRecipient({
    telephone_test: draft.state.telephone_test,
    customer_phone: draft.state.customer_phone,
  }).numero;
  return {
    patch: { ...draft.patch },
    plan: draft.plan,
    events: draft.events.slice(),
    journal: journalOf(draft, at),
    recipient,
  };
}

function argsNote(args: Record<string, unknown>) {
  const rest = { ...args };
  delete rest.telephone;
  delete rest.phone;
  delete rest.numero;
  delete rest.token;
  delete rest.cle;
  return scrubTrainAgentText(JSON.stringify(rest));
}

function appeler(draft: Draft, name: string, args: Record<string, unknown>) {
  if (!TOOL_SET.has(name)) {
    note(draft, "refus", `fonction refusée ${name}`);
    return { ok: false, raison: "cette fonction n’existe pas" };
  }
  note(draft, name, `${name} ${argsNote(args)}`.trim());
  if (name === "lire_demande") return vueSansPrix(draft.state);
  if (name === "envoyer_question") return envoyerQuestion(draft, String(args.etape || ""));
  if (name === "enregistrer_choix") {
    if (draft.button.startsWith("train:offre:")) return appliquerOffre(draft);
    return enregistrerChoix(draft, args);
  }
  if (name === "demander_recherche") {
    const sens = args.sens === "retour" || args.sens === "aller" ? args.sens : legOf(draft);
    const raw = String(args.contrainte || draft.body || "");
    if (isTrainSlotPrompt(raw)) return askSlot(draft, sens);
    return resumeSearch(draft, sens, raw);
  }
  if (name === "envoyer_recap") return envoyerRecap(draft);
  if (name === "enregistrer_accord") return enregistrerAccord(draft);
  if (name === "passer_agence") return passerAgence(draft);
  if (name === "pause") return mettrePause(draft);
  return { ok: false, raison: "cette fonction n’existe pas" };
}

function autreHoraire(body: string) {
  const folded = fold(body).replace(/['’]/g, " ");
  return /\b(plus tot|plus tard|autres? horaires?|autre jour|autre date|avant \d|apres \d|a partir de \d)\b/.test(folded);
}

function toolSchemas() {
  return {
    lire_demande: {
      description: "Lit la demande : étape, trains (heure, numéro, gares) et choix. Sans prix.",
      schema: z.object({}),
    },
    envoyer_question: {
      description: "Envoie la prochaine question (liste ou boutons). L’étape demandée est corrigée si elle n’est pas la bonne. Sans prix.",
      schema: z.object({ etape: z.enum(["aller", "tarif", "retour", "classe", "recap"]).optional() }),
    },
    enregistrer_choix: {
      description: "Enregistre le choix tapé : aller, tarif, retour ou classe. Un numéro tapé est refusé.",
      schema: z.object({
        quoi: z.enum(["aller", "retour", "tarif", "classe"]),
        index: z.number().int().min(0).max(8).optional(),
        tarif: z.enum(["non_remboursable", "flex"]).optional(),
        classe: z.enum(["2de", "1re"]).optional(),
      }),
    },
    demander_recherche: {
      description: "Relance la recherche SNCF avec le créneau dit par le client (avant 7h, après 18h). « Autres horaires » ou « Un autre créneau » ne sont pas un créneau : la fonction demande l’heure d’abord. N’achète pas.",
      schema: z.object({
        sens: z.enum(["aller", "retour"]).optional(),
        contrainte: z.string().max(80).optional(),
      }),
    },
    envoyer_recap: {
      description: "Envoie le récapitulatif avec le prix. Seule fonction qui montre un montant. Si le tarif n’existe plus, propose les choix réels.",
      schema: z.object({}),
    },
    enregistrer_accord: {
      description: "Enregistre l’accord du client et prévient le bot SNCF. N’achète pas. Si le prix a changé, renvoie le récapitulatif.",
      schema: z.object({}),
    },
    passer_agence: {
      description: "Passe la main à l’agence. Rien n’est acheté.",
      schema: z.object({ raison: z.string().max(120).optional() }),
    },
    pause: {
      description: "Le client réfléchit. Les choix restent. Aucun achat.",
      schema: z.object({}),
    },
  };
}

async function completeWithOpenAI(input: { system: string; prompt: string; outils: readonly string[]; call: TrainAgentCall }) {
  const id = trainAgentModelId();
  const key = openaiApiKey();
  if (!key && !aiGatewayConfigured()) throw new Error("openai_absent");
  const model = key ? createOpenAI({ apiKey: key })(id) : `openai/${id}`;
  const schemas = toolSchemas();
  const run = (name: TrainAgentToolName, args?: object) => input.call(name, { ...(args || {}) });
  const tools = {
    lire_demande: tool({
      description: schemas.lire_demande.description,
      inputSchema: schemas.lire_demande.schema,
      execute: async () => run("lire_demande"),
    }),
    envoyer_question: tool({
      description: schemas.envoyer_question.description,
      inputSchema: schemas.envoyer_question.schema,
      execute: async (args) => run("envoyer_question", args),
    }),
    enregistrer_choix: tool({
      description: schemas.enregistrer_choix.description,
      inputSchema: schemas.enregistrer_choix.schema,
      execute: async (args) => run("enregistrer_choix", args),
    }),
    demander_recherche: tool({
      description: schemas.demander_recherche.description,
      inputSchema: schemas.demander_recherche.schema,
      execute: async (args) => run("demander_recherche", args),
    }),
    envoyer_recap: tool({
      description: schemas.envoyer_recap.description,
      inputSchema: schemas.envoyer_recap.schema,
      execute: async () => run("envoyer_recap"),
    }),
    enregistrer_accord: tool({
      description: schemas.enregistrer_accord.description,
      inputSchema: schemas.enregistrer_accord.schema,
      execute: async () => run("enregistrer_accord"),
    }),
    passer_agence: tool({
      description: schemas.passer_agence.description,
      inputSchema: schemas.passer_agence.schema,
      execute: async (args) => run("passer_agence", args),
    }),
    pause: tool({
      description: schemas.pause.description,
      inputSchema: schemas.pause.schema,
      execute: async () => run("pause"),
    }),
  };
  const result = await generateText({
    model,
    abortSignal: AbortSignal.timeout(TRAIN_AGENT_TIMEOUT_MS),
    maxRetries: 0,
    temperature: 0.2,
    maxOutputTokens: 400,
    stopWhen: stepCountIs(4),
    tools,
    providerOptions: {
      openai: { reasoningEffort: "low" },
      ...(key ? {} : { gateway: { tags: ["feature:train-agent"] } }),
    },
    messages: [
      { role: "system", content: input.system },
      { role: "user", content: input.prompt },
    ],
  });
  return { texte: result.text.trim() };
}

function withTimeout<T>(work: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("delai")), ms);
  });
  return Promise.race([work, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function opensAgent(state: TrainAgentState) {
  if (state.status === "commande" || state.status === "annulee" || state.step === "fait" || state.besoin_agence) return false;
  return true;
}

export async function runTrainAgent(input: {
  state: TrainAgentState;
  body?: string | null;
  buttonPayload?: string | null;
  sessionOpen?: boolean;
  complete?: TrainAgentComplete;
  timeoutMs?: number;
  now?: string;
}): Promise<TrainAgentOutcome> {
  const at = input.now || new Date().toISOString();
  const state = cloneState(input.state);
  if (!opensAgent(state)) return { fallback: true, raison: "hors_agent", effect: null, journal: [] };
  const body = (input.body || "").replace(/\s+/g, " ").trim();
  const button = (input.buttonPayload || "").trim();
  const draft: Draft = {
    state,
    patch: {},
    plan: null,
    events: [],
    notes: [],
    recorded: false,
    reask: false,
    handled: false,
    sessionOpen: input.sessionOpen !== false,
    body,
    button,
  };
  if (state.step === "horaires" && body && !button.startsWith("train:") && !isTrainSlotPrompt(body)) {
    const sens = state.horaire_leg === "retour" ? "retour" : "aller";
    resumeSearch(draft, sens, body);
    note(draft, "creneau", sens === "retour" ? `Créneau retour : ${body}` : `Créneau aller : ${body}`);
    return { fallback: false, raison: "ok", effect: materialize(draft, at), journal: journalOf(draft, at) };
  }
  if (state.status === "en_attente" && (body || button) && !autreHoraire(body)) {
    reprise(draft);
    note(draft, "reprise", "Le client revient. Le bot revérifie le prix. Les choix restent.");
    return { fallback: false, raison: "ok", effect: materialize(draft, at), journal: journalOf(draft, at) };
  }
  const start = prochaineEtapeTrain(state);
  const complete = input.complete || completeWithOpenAI;
  const timeoutMs = input.timeoutMs ?? TRAIN_AGENT_TIMEOUT_MS;
  try {
    const result = await withTimeout(
      complete({
        system: trainAgentSystem(),
        prompt: trainAgentPrompt({ state, body, buttonPayload: button || null }),
        outils: TRAIN_AGENT_TOOL_NAMES,
        call: (name, args) => Promise.resolve(appeler(draft, name, args || {})),
      }),
      timeoutMs
    );
    note(draft, "decision", result.texte || "Aucune phrase.");
  } catch (error) {
    const delai = error instanceof Error && error.message === "delai";
    if (!draft.plan && !draft.recorded) {
      return { fallback: true, raison: delai ? "delai" : "erreur", effect: null, journal: journalOf(draft, at) };
    }
  }
  if (boutonIgnore(draft, start)) {
    draft.plan = null;
    draft.recorded = false;
    draft.reask = false;
    appliquerBouton(draft);
  }
  ensureQuestion(draft);
  if (!draft.plan) return { fallback: true, raison: "vide", effect: null, journal: journalOf(draft, at) };
  if (draft.plan.modele !== "train_accord" && trainPlanShowsPrice(draft.plan)) {
    draft.plan = sessionPlan("Choisis dans la liste.");
  }
  return { fallback: false, raison: "ok", effect: materialize(draft, at), journal: journalOf(draft, at) };
}

export function trainAgentJournal(current: unknown, entries: TrainJournalEntry[]) {
  return entries.reduce((journal, entry) => appendTrainJournal(journal, entry), current);
}
