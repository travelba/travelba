import assert from "node:assert/strict";
import test from "node:test";
import {
  TRAIN_AGENT_TOOL_NAMES,
  readPrixAnnonce,
  runTrainAgent,
  scrubTrainAgentText,
  trainAgentExposesPurchase,
  trainAgentModelId,
  trainPlanShowsPrice,
  type TrainAgentCall,
  type TrainAgentEffect,
  type TrainAgentState,
} from "./train-agent";
import { conciergeModelId } from "./whatsapp-conversation";
import type { TrainOffer } from "./train-whatsapp";

const BOTH = { "2de": { non_remboursable: 40, flex: 55 }, "1re": { non_remboursable: 70, flex: 90 } };
const STANDARD = { "2de": { non_remboursable: 40 }, "1re": { non_remboursable: 70 } };

function trains(prefix: string, date: string, prix: TrainOffer["prix"], gares: [string, string]): TrainOffer[] {
  return [0, 1, 2].map((index) => ({
    numero: `${prefix}${index}`,
    depart_gare: gares[0],
    arrivee_gare: gares[1],
    date,
    heure_depart: `${String(8 + index).padStart(2, "0")}:12`,
    heure_arrivee: `${String(10 + index).padStart(2, "0")}:05`,
    prix,
  }));
}

function etat(over: Partial<TrainAgentState> = {}): TrainAgentState {
  return {
    status: "propositions",
    step: "aller",
    aller: trains("66", "2026-06-02", BOTH, ["Paris Gare de Lyon", "Lyon Part-Dieu"]),
    retour: trains("67", "2026-06-03", BOTH, ["Lyon Part-Dieu", "Paris Gare de Lyon"]),
    choix_aller: null,
    choix_retour: null,
    classe: null,
    tarif: null,
    ambigu_compte: 0,
    besoin_agence: false,
    prenom: "Camille",
    depart: "Paris",
    arrivee: "Lyon",
    voyageurs: 1,
    placement: "Place isolée",
    customer_phone: "+33611111111",
    telephone_test: null,
    prix_annonce: null,
    ...over,
  };
}

function suivre(state: TrainAgentState, effect: TrainAgentEffect) {
  return { ...state, ...effect.patch } as TrainAgentState;
}

async function tour(state: TrainAgentState, input: { body?: string; button?: string | null; act: (call: TrainAgentCall) => Promise<void> }) {
  const outcome = await runTrainAgent({
    state,
    body: input.body || "",
    buttonPayload: input.button || null,
    complete: async ({ call, outils }) => {
      assert.deepEqual([...outils], [...TRAIN_AGENT_TOOL_NAMES]);
      assert.equal(trainAgentExposesPurchase(outils), false);
      await input.act(call);
      return { texte: "ok" };
    },
  });
  assert.equal(outcome.fallback, false);
  assert.ok(outcome.effect?.plan);
  return outcome.effect;
}

test("le modèle se règle, sinon celui du Concierge", () => {
  assert.equal(trainAgentModelId({ CONCIERGE_MODEL: "gpt-5.6" }), "gpt-5.6");
  assert.equal(trainAgentModelId({ TRAIN_AGENT_MODEL: "gpt-4.1-mini", CONCIERGE_MODEL: "gpt-5.6" }), "gpt-4.1-mini");
  assert.equal(trainAgentModelId({ TRAIN_AGENT_MODEL: "openai/gpt-5.4", CONCIERGE_MODEL: "gpt-5.6" }), "gpt-5.4");
  assert.equal(trainAgentModelId({ TRAIN_AGENT_MODEL: "https://evil", CONCIERGE_MODEL: "gpt-5.6" }), "gpt-5.6");
  assert.equal(trainAgentModelId({}), conciergeModelId({}));
  assert.equal(scrubTrainAgentText("clé sk-abcDEF1234567890 et Bearer secret-token"), "clé [secret] et Bearer [secret]");
});

test("l’ordre est aller, tarif, retour, classe, puis le récap avec le prix", async () => {
  let state = etat();
  const lu = await tour(state, {
    act: async (call) => {
      const vue = await call("lire_demande", {});
      assert.doesNotMatch(JSON.stringify(vue), /prix|€/);
      const tropTot = await call("envoyer_question", { etape: "classe" });
      assert.equal((tropTot as { etape: string }).etape, "aller");
      const recap = await call("envoyer_recap", {});
      assert.equal((recap as { etape: string }).etape, "aller");
    },
  });
  assert.equal(lu.plan?.modele, "train_horaires");
  assert.equal(trainPlanShowsPrice(lu.plan), false);
  assert.equal(lu.plan?.boutons?.filter((button) => button.id.startsWith("train:aller:")).length, 3);
  assert.equal(lu.patch.status === "commande", false);

  state = suivre(state, lu);
  const tarif = await tour(state, {
    button: "train:aller:0",
    act: async (call) => {
      const refuse = await call("enregistrer_choix", { quoi: "aller", index: 8 });
      assert.equal((refuse as { ok: boolean; index?: number }).index, 0);
    },
  });
  assert.equal(tarif.patch.choix_aller, 0);
  assert.equal(tarif.plan?.modele, "train_tarif");
  assert.equal(trainPlanShowsPrice(tarif.plan), false);

  state = suivre(state, tarif);
  const retour = await tour(state, {
    button: "train:tarif:flex",
    act: async (call) => {
      await call("enregistrer_choix", { quoi: "tarif" });
    },
  });
  assert.equal(retour.patch.tarif, "flex");
  assert.equal(retour.plan?.modele, "train_horaires");
  assert.equal(retour.plan?.boutons?.some((button) => button.id.startsWith("train:retour:")), true);
  assert.equal(trainPlanShowsPrice(retour.plan), false);

  state = suivre(state, retour);
  const classe = await tour(state, {
    button: "train:retour:1",
    act: async (call) => {
      await call("enregistrer_choix", { quoi: "retour", index: 0 });
    },
  });
  assert.equal(classe.patch.choix_retour, 1);
  assert.equal(classe.plan?.modele, "train_classe");
  assert.equal(trainPlanShowsPrice(classe.plan), false);

  state = suivre(state, classe);
  const recap = await tour(state, {
    button: "train:classe:1re",
    act: async (call) => {
      await call("enregistrer_choix", { quoi: "classe" });
    },
  });
  assert.equal(recap.plan?.modele, "train_accord");
  assert.equal(trainPlanShowsPrice(recap.plan), true);
  assert.match(recap.plan?.corps || "", /180 €/);
  assert.equal(recap.patch.status, "propositions");
  assert.notEqual(recap.patch.status, "commande");

  state = suivre(state, recap);
  const accord = await tour(state, {
    button: "train:accord:confirme",
    act: async (call) => {
      const res = await call("enregistrer_accord", {});
      assert.equal((res as { accord?: boolean }).accord, true);
    },
  });
  assert.equal(accord.patch.status, "choix");
  assert.notEqual(accord.patch.status, "commande");
  assert.deepEqual(
    accord.events.map((event) => event.evenement),
    ["accord"]
  );
  assert.doesNotMatch(accord.plan?.corps || "", /€/);
});

test("un aller simple saute le retour, toujours sans prix avant le récap", async () => {
  const state = etat({ retour: [] });
  const apresAller = await tour(state, {
    button: "train:aller:1",
    act: async (call) => {
      await call("enregistrer_choix", { quoi: "aller" });
    },
  });
  assert.equal(apresAller.plan?.modele, "train_tarif");
  const apresTarif = await tour(suivre(state, apresAller), {
    button: "train:tarif:non_remboursable",
    act: async (call) => {
      await call("enregistrer_choix", { quoi: "tarif" });
    },
  });
  assert.equal(apresTarif.plan?.modele, "train_classe");
  assert.equal(trainPlanShowsPrice(apresTarif.plan), false);
});

test("aucune fonction d’achat, et un numéro tapé ne choisit pas le train", async () => {
  let refus: unknown;
  const achat = await runTrainAgent({
    state: etat(),
    body: "achète le 2",
    complete: async ({ call, outils }) => {
      assert.equal(outils.includes("enregistrer_commande"), false);
      assert.equal(outils.includes("acheter"), false);
      refus = await call("acheter_billet", { telephone: "+33600000000" });
      return { texte: "j’achète sk-abcDEF1234567890" };
    },
  });
  assert.equal((refus as { ok: boolean }).ok, false);
  assert.equal(achat.fallback, true);
  assert.equal(achat.effect, null);
  assert.equal(JSON.stringify(achat).includes("sk-"), false);

  const tape = await tour(etat(), {
    body: "2",
    act: async (call) => {
      const res = await call("enregistrer_choix", { quoi: "aller", index: 1 });
      assert.equal((res as { ok: boolean }).ok, false);
    },
  });
  assert.equal("choix_aller" in tape.patch, false);
  assert.equal(tape.plan?.modele, "train_horaires");
  assert.equal(trainPlanShowsPrice(tape.plan), false);
});

test("telephone_test reçoit le message, pas le téléphone de la fiche", async () => {
  const effet = await tour(etat({ telephone_test: "+33772158257" }), {
    act: async (call) => {
      await call("envoyer_question", { etape: "classe", telephone: "+33611111111" });
    },
  });
  assert.equal(effet.recipient, "+33772158257");
  assert.notEqual(effet.recipient, "+33611111111");

  const invalide = await tour(etat({ telephone_test: "+33" }), {
    act: async (call) => {
      await call("envoyer_question", { etape: "aller" });
    },
  });
  assert.equal(invalide.recipient, "");
});

test("une erreur ou un délai OpenAI laisse le parcours déterministe reprendre", async () => {
  const erreur = await runTrainAgent({
    state: etat(),
    body: "bonjour",
    complete: async () => {
      throw new Error("openai sk-abcDEF1234567890");
    },
  });
  assert.equal(erreur.fallback, true);
  assert.equal(erreur.raison, "erreur");
  assert.equal(erreur.effect, null);
  assert.equal(JSON.stringify(erreur).includes("sk-"), false);

  const delai = await runTrainAgent({
    state: etat(),
    body: "bonjour",
    timeoutMs: 20,
    complete: () => new Promise(() => undefined),
  });
  assert.equal(delai.fallback, true);
  assert.equal(delai.raison, "delai");
  assert.equal(delai.effect, null);
});

test("un tarif disparu est reproposé, sans demander à l’agence et sans prix", async () => {
  const state = etat({
    retour: trains("67", "2026-06-03", STANDARD, ["Lyon Part-Dieu", "Paris Gare de Lyon"]),
    choix_aller: 0,
    tarif: "flex",
    step: "retour",
  });
  const effet = await tour(state, {
    button: "train:retour:0",
    act: async (call) => {
      await call("enregistrer_choix", { quoi: "retour" });
    },
  });
  assert.equal(effet.plan?.modele, "session");
  assert.equal(trainPlanShowsPrice(effet.plan), false);
  assert.deepEqual(
    (effet.plan?.boutons || []).map((button) => button.title),
    ["2de Standard", "1re Standard"]
  );
  assert.equal(effet.patch.besoin_agence, false);
  assert.equal(effet.patch.classe, null);
  assert.equal(effet.patch.tarif, null);
  assert.equal(
    effet.events.some((event) => event.evenement === "agence"),
    false
  );
  assert.equal("choix_aller" in effet.patch, false);

  const confirme = await tour(
    etat({
      retour: trains("67", "2026-06-03", STANDARD, ["Lyon Part-Dieu", "Paris Gare de Lyon"]),
      choix_aller: 0,
      choix_retour: 0,
      classe: "2de",
      tarif: "flex",
      step: "accord",
      prix_annonce: 110,
    }),
    {
      button: "train:accord:confirme",
      act: async (call) => {
        await call("enregistrer_accord", {});
      },
    }
  );
  assert.notEqual(confirme.patch.status, "choix");
  assert.notEqual(confirme.patch.status, "commande");
  assert.equal(trainPlanShowsPrice(confirme.plan), false);
  assert.equal(
    confirme.events.some((event) => event.evenement === "accord" || event.evenement === "agence"),
    false
  );
});

test("un prix qui a changé renvoie le récap, sans enregistrer l’accord", async () => {
  const effet = await tour(
    etat({
      choix_aller: 0,
      choix_retour: 0,
      classe: "1re",
      tarif: "flex",
      step: "accord",
      prix_annonce: 100,
    }),
    {
      button: "train:accord:confirme",
      act: async (call) => {
        const res = await call("enregistrer_accord", {});
        assert.equal((res as { accord?: boolean }).accord, undefined);
      },
    }
  );
  assert.equal(effet.plan?.modele, "train_accord");
  assert.match(effet.plan?.corps || "", /180 €/);
  assert.equal(effet.patch.status, "propositions");
  assert.equal(effet.patch.prix_annonce, 180);
  assert.equal(
    effet.events.some((event) => event.evenement === "accord"),
    false
  );
  assert.equal(readPrixAnnonce("180.00"), 180);
});

test("sans réponse les choix restent, et le retour du client fait revérifier le prix", async () => {
  const pause = await tour(etat({ choix_aller: 0, tarif: "flex", step: "tarif" }), {
    act: async (call) => {
      await call("pause", {});
    },
  });
  assert.equal(pause.patch.status, "en_attente");
  assert.equal("choix_aller" in pause.patch, false);
  assert.equal("tarif" in pause.patch, false);
  assert.equal(pause.events[0]?.evenement, "relance");
  assert.match(pause.plan?.corps || "", /garde ton choix/);

  let appele = false;
  const reprise = await runTrainAgent({
    state: etat({
      status: "en_attente",
      choix_aller: 0,
      choix_retour: 1,
      tarif: "flex",
      classe: "2de",
      step: "accord",
      prix_annonce: 110,
    }),
    body: "je reviens",
    complete: async () => {
      appele = true;
      return { texte: "non" };
    },
  });
  assert.equal(appele, false);
  assert.equal(reprise.fallback, false);
  assert.equal(reprise.effect?.patch.status, "prix_a_reconfirmer");
  assert.equal("choix_aller" in (reprise.effect?.patch || {}), false);
  assert.equal("tarif" in (reprise.effect?.patch || {}), false);
  assert.equal("classe" in (reprise.effect?.patch || {}), false);
  assert.equal(reprise.effect?.events[0]?.evenement, "prix_a_reconfirmer");
});

test("moins de 3 trains ne partent pas en liste", async () => {
  const court = etat();
  court.aller = court.aller.slice(0, 2);
  const effet = await tour(court, {
    act: async (call) => {
      await call("envoyer_question", { etape: "aller" });
    },
  });
  assert.notEqual(effet.plan?.modele, "train_horaires");
  assert.equal(effet.plan?.boutons, undefined);
  assert.equal(effet.patch.status, "recherche");
  assert.equal(effet.events[0]?.evenement, "contrainte");
  assert.equal(trainPlanShowsPrice(effet.plan), false);
  assert.equal("aller_creneau" in effet.patch, false);
});

test("Autres horaires demande le créneau, puis l’enregistre avant la recherche", async () => {
  const effet = await tour(etat({ step: "retour", choix_aller: 0, tarif: "flex", retour_creneau: "À partir de 16h" }), {
    body: "Un autre créneau",
    button: "train:horaires",
    act: async (call) => {
      await call("demander_recherche", { sens: "retour", contrainte: "train:horaires" });
    },
  });
  assert.match(effet.plan?.corps || "", /quelle heure pour le retour/);
  assert.equal(effet.patch.step, "horaires");
  assert.equal(effet.patch.horaire_leg, "retour");
  assert.equal(effet.patch.status, "propositions");
  assert.equal(effet.events.some((event) => event.evenement === "contrainte"), false);
  assert.equal("retour_creneau" in effet.patch, false);

  let appele = false;
  const suite = await runTrainAgent({
    state: etat({ step: "horaires", horaire_leg: "retour", choix_aller: 0, tarif: "flex" }),
    body: "après 18h",
    complete: async () => {
      appele = true;
      return { texte: "non" };
    },
  });
  assert.equal(appele, false);
  assert.equal(suite.fallback, false);
  assert.equal(suite.effect?.patch.retour_creneau, "après 18h");
  assert.equal(suite.effect?.patch.status, "recherche");
  assert.equal(suite.effect?.events[0]?.contrainte, "après 18h");
  assert.equal("aller_creneau" in (suite.effect?.patch || {}), false);

  const aller = await runTrainAgent({
    state: etat({ step: "horaires", horaire_leg: "aller" }),
    body: "avant 7h",
    complete: async () => ({ texte: "non" }),
  });
  assert.equal(aller.effect?.patch.aller_creneau, "avant 7h");
  assert.equal(aller.effect?.patch.status, "recherche");
  assert.equal("retour_creneau" in (aller.effect?.patch || {}), false);
});
