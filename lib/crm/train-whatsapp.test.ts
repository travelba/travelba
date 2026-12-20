import assert from "node:assert/strict";
import test from "node:test";
import { partyHasChild, seatingPreference, trainFormDefaults, TRAIN_DEFAULT_OUTBOUND, TRAIN_DEFAULT_RETURN } from "./train-request";
import { trainRecipeMarkdown, trainRecipes } from "./train-recipe";
import { trainTicketSendWindow } from "./train-ticket-plan";
import { runMorningTrainTickets } from "./train-billets-run";
import { deliverTrainPlan } from "./train-send";
import { trainBilletContentCreateBody } from "./train-content";
import {
  nextTrainTurn,
  parseTrainOffer,
  parseTrainOffers,
  planTrainLegQuestion,
  TRAIN_CARD_PAYMENT,
  trainJourneyLabel,
  trainListRoute,
  trainAccordBody,
  trainAccordContentCreateBody,
  trainClasseContentCreateBody,
  trainAccrocheContentCreateBody,
  trainHorairesContentCreateBody,
  trainTarifContentCreateBody,
} from "./train-whatsapp";

test("dates d’hôtel et horaires par défaut", () => {
  const defaults = trainFormDefaults({
    homeCity: "Paris",
    hotels: [{ city: "Lyon", start: "2026-06-01T15:00:00", end: "2026-06-02T11:00:00" }],
  });
  assert.equal(defaults.depart, "Paris");
  assert.equal(defaults.arrivee, "Lyon");
  assert.equal(defaults.allerDate, "2026-06-01");
  assert.equal(defaults.retourDate, "2026-06-02");
  assert.equal(defaults.allerCreneau, TRAIN_DEFAULT_OUTBOUND);
  assert.equal(defaults.retourCreneau, TRAIN_DEFAULT_RETURN);
});

test("placement selon le nombre de voyageurs", () => {
  assert.match(seatingPreference({ count: 1, child: false }), /isolée ou côté fenêtre/);
  assert.match(seatingPreference({ count: 2, child: false }), /Côte à côte/);
  assert.match(seatingPreference({ count: 3, child: false }), /Deux côte à côte/);
  assert.match(seatingPreference({ count: 4, child: false }), /Carré/);
  assert.match(seatingPreference({ count: 4, child: true }), /salle basse/);
  assert.equal(partyHasChild([40, 8]), true);
  assert.equal(partyHasChild([40, null]), false);
});

test("les modèles portent les boutons d’horaire, de classe et de tarif", () => {
  assert.equal(trainClasseContentCreateBody().types["twilio/quick-reply"].actions.length, 2);
  assert.equal(trainTarifContentCreateBody().types["twilio/quick-reply"].actions.length, 2);
  assert.equal(trainAccordContentCreateBody().types["twilio/quick-reply"].actions.length, 3);
  const accord = trainAccordBody();
  assert.match(accord, /^Ok \{\{1\}\}/);
  assert.match(accord, /On n’achète qu’après ton ok\.$/);
  assert.doesNotMatch(accord, /^\s*\{\{/);
  assert.doesNotMatch(accord.trim(), /\{\{\d+\}\}$/);
  const billet = trainBilletContentCreateBody();
  const billetBody = billet.types["twilio/media"].body;
  assert.match(billetBody, /^Bonjour \{\{1\}\}/);
  assert.match(billetBody, /On te l’envoie pour le départ\.$/);
  assert.doesNotMatch(billetBody.trim(), /\{\{\d+\}\}[.]?$/);
  assert.deepEqual(billetBody.match(/\{\{(\d+)\}\}/g), ["{{1}}", "{{2}}", "{{3}}", "{{4}}", "{{5}}"]);
  assert.equal(billet.variables["6"], "exemple/billet-train-exemple.pdf");
  assert.equal(
    billet.types["twilio/media"].media[0].replace("{{6}}", billet.variables["6"]),
    "https://travelba.fr/api/whatsapp/autorisations/exemple/billet-train-exemple.pdf",
  );
  const horaires = trainHorairesContentCreateBody().types["twilio/list-picker"];
  assert.equal(horaires.items.length, 4);
  assert.equal(horaires.items[0]?.item, "{{3}}");
  assert.equal(horaires.items[0]?.id, "train:aller:0");
  assert.equal(horaires.items[3]?.item, "Autres horaires");
  assert.equal(horaires.items[3]?.id, "train:horaires");
  assert.equal(horaires.button, "Voir les horaires");
  assert.equal(trainHorairesContentCreateBody().variables["3"], "08h12");
  assert.doesNotMatch(trainHorairesContentCreateBody().variables["3"], /[{}]/);
  assert.equal(trainHorairesContentCreateBody(9).types["twilio/list-picker"].items.length, 10);
  const retour = trainHorairesContentCreateBody(3, "retour").types["twilio/list-picker"];
  assert.equal(retour.items[0]?.id, "train:retour:0");
  assert.equal(trainHorairesContentCreateBody(3, "retour").variables["2"], "08h12");
  assert.match(retour.body, /pour le retour/);
  const accroche = trainAccrocheContentCreateBody().types["twilio/quick-reply"].actions[0];
  assert.equal(accroche?.title, "Voir les horaires");
  assert.equal(accroche?.id, "train:liste");
  assert.doesNotMatch(accroche?.title || "", /[{}]/);
  for (const leg of ["aller", "retour"] as const) {
    for (let count = 3; count <= 9; count += 1) {
      const items = trainHorairesContentCreateBody(count, leg).types["twilio/list-picker"].items;
      assert.equal(items.length, count + 1);
      assert.equal(items[0]?.id, `train:${leg}:0`);
      assert.equal(items.at(-1)?.item, "Autres horaires");
      assert.doesNotMatch(items.at(-1)?.item || "", /[{}]/);
      for (const item of items) assert.doesNotMatch(item.id, /[{}]/);
    }
  }
  assert.match(horaires.body, /Dis-moi lequel tu préfères/);
  assert.doesNotMatch(horaires.body, /Rien n’est acheté|Monsieur/);
});

test("le récapitulatif précède l’achat, et un refus n’achète pas", () => {
  const recipes = trainRecipes();
  const solo = recipes.find((recipe) => recipe.id === "aller-simple");
  assert.ok(solo);
  assert.equal(solo.steps.at(-1)?.statut, "choix");
  assert.match(solo.steps.at(-2)?.bubbles.map((bubble) => bubble.text).join("\n") || "", /Total/);
  assert.notEqual(solo.steps.at(-2)?.statut, "choix");
  const refused = recipes.find((recipe) => recipe.id === "refus");
  assert.equal(refused?.steps.at(-1)?.statut, "annulee");
  const hours = recipes.find((recipe) => recipe.id === "autres-horaires");
  assert.equal(hours?.steps[1]?.statut, "propositions");
  assert.equal(hours?.steps[2]?.statut, "recherche");
  const wait = recipes.find((recipe) => recipe.id === "relance-prix");
  assert.ok(wait?.steps.some((row) => row.statut === "en_attente"));
  assert.ok(wait?.steps.some((row) => row.statut === "prix_a_reconfirmer"));
  assert.match(wait?.steps.at(-1)?.bubbles[0]?.text || "", /135 €/);
  const family = recipes.find((recipe) => recipe.id === "famille");
  assert.match(family?.placement || "", /salle basse/);
  const round = recipes.find((recipe) => recipe.id === "aller-retour");
  const outbound = round?.steps[0]?.bubbles[0]?.buttons || [];
  const returnBubble = round?.steps.flatMap((row) => row.bubbles).find((bubble) => /retour/.test(bubble.text) && bubble.buttons?.length);
  const back = returnBubble?.buttons || [];
  assert.equal(outbound.length, 4);
  assert.equal(back.length, 4);
  assert.equal(outbound[0], "08h12");
  assert.match(round?.steps[0]?.bubbles[0]?.text || "", /Bonjour Hugo/);
  assert.match(round?.steps[0]?.bubbles[0]?.text || "", /Dis-moi lequel tu préfères/);
  assert.match(returnBubble?.text || "", /retour/);
  assert.equal(returnBubble?.buttons?.[0], "16h12");
  assert.equal(outbound.at(-1), "Autres horaires");
  const closed = planTrainLegQuestion({
    greeting: "Hugo",
    route: "Paris → Lyon",
    date: "2026-06-02",
    leg: "aller",
    offers: [
      { numero: "6601", depart_gare: "Paris", arrivee_gare: "Lyon", date: "2026-06-02", heure_depart: "08:12", heure_arrivee: "10:05" },
      { numero: "6603", depart_gare: "Paris", arrivee_gare: "Lyon", date: "2026-06-02", heure_depart: "10:18", heure_arrivee: "12:11" },
      { numero: "6611", depart_gare: "Paris", arrivee_gare: "Lyon", date: "2026-06-02", heure_depart: "14:12", heure_arrivee: "16:05" },
    ],
    sessionOpen: false,
  });
  assert.equal(closed.modele, "train_accroche");
  assert.equal(closed.boutons?.[0]?.title, "Voir les horaires");
  assert.doesNotMatch(closed.boutons?.map((button) => button.title).join(" ") || "", /[{}]|Train /);
  for (const label of [...outbound, ...back]) assert.ok(label.length <= 20);
  assert.match(trainRecipeMarkdown(recipes), /Je confirme/);
});

test("moins de 3 trains est refusé, un numéro tapé ne choisit pas", async () => {
  const few = parseTrainOffers([{ numero: "6601" }, { numero: "6603" }], "Aller", { min: 3, max: 9 });
  const refused = "error" in few ? few.error ?? "" : "";
  assert.match(refused, /au moins 3 trains/);
  const base = {
    status: "propositions",
    step: "aller" as const,
    aller: [
      { numero: "6601", depart_gare: "Paris", arrivee_gare: "Lyon", date: "2026-06-02", heure_depart: "08:12", heure_arrivee: "10:05" },
      { numero: "6603", depart_gare: "Paris", arrivee_gare: "Lyon", date: "2026-06-02", heure_depart: "10:18", heure_arrivee: "12:11" },
      { numero: "6611", depart_gare: "Paris", arrivee_gare: "Lyon", date: "2026-06-02", heure_depart: "14:12", heure_arrivee: "16:05" },
    ],
    retour: [],
    choix_aller: null,
    choix_retour: null,
    classe: null,
    tarif: null,
    ambigu_compte: 0,
    besoin_agence: false,
  };
  const typed = nextTrainTurn({ state: base, greeting: "Camille", depart: "Paris", arrivee: "Lyon", body: "2" });
  assert.equal(typed.action, "reposer");
  const savedListe = process.env.TWILIO_CONTENT_TRAIN_HORAIRES_ALLER_3;
  delete process.env.TWILIO_CONTENT_TRAIN_HORAIRES_ALLER_3;
  let called = false;
  const plan = {
    modele: "train_horaires" as const,
    corps: "Choisissez un horaire.",
    variables: { "1": "Camille" },
    boutons: [
      { title: "08h12 → 10h05", id: "train:aller:0" },
      { title: "10h18 → 12h11", id: "train:aller:1" },
      { title: "14h12 → 16h05", id: "train:aller:2" },
      { title: "Autres horaires", id: "train:horaires" },
    ],
  };
  const sent = await deliverTrainPlan({
    phone: "+33600000000",
    plan,
    fetchImpl: async () => {
      called = true;
      return new Response("{}", { status: 200 });
    },
  });
  assert.equal(called, false);
  assert.equal(sent.ok, false);
  if (savedListe !== undefined) process.env.TWILIO_CONTENT_TRAIN_HORAIRES_ALLER_3 = savedListe;
  const savedBillet = process.env.TWILIO_CONTENT_TRAIN_BILLET;
  delete process.env.TWILIO_CONTENT_TRAIN_BILLET;
  const morning = await runMorningTrainTickets(
    { from() { throw new Error("pas de lecture"); } } as never,
    { resolveSid: async () => null }
  );
  assert.match(morning.raison || "", /TWILIO_CONTENT_TRAIN_BILLET absente/);
  assert.equal(morning.envoyes, 0);
  if (savedBillet !== undefined) process.env.TWILIO_CONTENT_TRAIN_BILLET = savedBillet;
});

test("une réponse incompréhensible passe la main au second essai", () => {
  const base = {
    status: "propositions",
    step: "aller" as const,
    aller: [
      {
        numero: "6601",
        depart_gare: "Paris",
        arrivee_gare: "Lyon",
        date: "2026-06-02",
        heure_depart: "08:12",
        heure_arrivee: "10:05",
      },
    ],
    retour: [],
    choix_aller: null,
    choix_retour: null,
    classe: null,
    tarif: null,
    ambigu_compte: 0,
    besoin_agence: false,
  };
  const first = nextTrainTurn({ state: base, greeting: "Camille", depart: "Paris", arrivee: "Lyon", body: "bof" });
  assert.equal(first.action, "reposer");
  const second = nextTrainTurn({
    state: { ...base, ambigu_compte: 1 },
    greeting: "Camille",
    depart: "Paris",
    arrivee: "Lyon",
    body: "heu",
  });
  assert.equal(second.action, "agence");
});

test("le Flex en 2de absent des trains choisis n’est pas proposé", async () => {
  const aller = {
    numero: "6255",
    depart_gare: "Paris Gare de Lyon",
    arrivee_gare: "Montpellier Sud de France",
    date: "2027-03-29",
    heure_depart: "08:52",
    heure_arrivee: "12:10",
    prix: { "2de": { non_remboursable: 74 }, "1re": { non_remboursable: 91, flex: 184 } },
  };
  const retour = {
    numero: "6873",
    depart_gare: "Montpellier Saint-Roch",
    arrivee_gare: "Paris Gare de Lyon",
    date: "2027-03-30",
    heure_depart: "18:02",
    heure_arrivee: "22:04",
    prix: { "2de": { non_remboursable: 163 }, "1re": { non_remboursable: 174, flex: 266 } },
  };
  const choisi = {
    status: "propositions",
    step: "classe" as const,
    aller: [aller],
    retour: [retour],
    choix_aller: 0,
    choix_retour: 0,
    classe: null,
    tarif: null,
    ambigu_compte: 0,
    besoin_agence: false,
  };
  const seconde = nextTrainTurn({
    state: choisi,
    greeting: "Camille",
    depart: "Paris",
    arrivee: "Montpellier",
    buttonPayload: "train:classe:2de",
  });
  assert.equal(seconde.action, "question");
  if (seconde.action !== "question") return;
  assert.equal(seconde.patch.classe, "2de");
  assert.equal(seconde.patch.tarif, "non_remboursable");
  assert.equal(seconde.plan.modele, "train_accord");
  assert.match(seconde.plan.corps, /Non remboursable/);
  const premiere = nextTrainTurn({
    state: choisi,
    greeting: "Camille",
    depart: "Paris",
    arrivee: "Montpellier",
    buttonPayload: "train:classe:1re",
  });
  if (premiere.action !== "question") return;
  assert.equal(premiere.plan.modele, "train_tarif");
  const bloque = nextTrainTurn({
    state: { ...choisi, status: "prix_a_reconfirmer", step: "accord", classe: "2de", tarif: "flex" },
    greeting: "Camille",
    depart: "Paris",
    arrivee: "Montpellier",
    buttonPayload: "train:accord:confirme",
  });
  if (bloque.action !== "question") return;
  assert.equal(bloque.patch.status, "propositions");
  assert.equal(bloque.patch.classe, null);
  assert.equal(bloque.patch.tarif, null);
  const titres = (bloque.plan.boutons || []).map((button) => button.title);
  assert.deepEqual(titres, ["2de Standard", "1re Standard", "1re Flex"]);
  assert.equal(titres.some((titre) => titre.includes("2de Flex")), false);
  assert.doesNotMatch(bloque.plan.corps, /\d+\s*€/);
  const urls: string[] = [];
  const saved = {
    sid: process.env.TWILIO_ACCOUNT_SID,
    token: process.env.TWILIO_AUTH_TOKEN,
    from: process.env.TWILIO_WHATSAPP_FROM,
  };
  process.env.TWILIO_ACCOUNT_SID = "ACtest";
  process.env.TWILIO_AUTH_TOKEN = "token";
  process.env.TWILIO_WHATSAPP_FROM = "whatsapp:+33600000000";
  const sent = await deliverTrainPlan({
    phone: "+33600000000",
    plan: bloque.plan,
    fetchImpl: async (url, init) => {
      urls.push(String(url));
      if (String(url).includes("/Content")) {
        const body = JSON.parse(String(init?.body || "{}")) as {
          types?: { "twilio/quick-reply"?: { actions?: { title?: string }[] } };
        };
        assert.deepEqual(
          body.types?.["twilio/quick-reply"]?.actions?.map((action) => action.title),
          ["2de Standard", "1re Standard", "1re Flex"],
        );
        return new Response(JSON.stringify({ sid: "HXtest" }), { status: 201 });
      }
      return new Response(JSON.stringify({ sid: "SMtest", status: "queued" }), { status: 201 });
    },
  });
  process.env.TWILIO_ACCOUNT_SID = saved.sid;
  process.env.TWILIO_AUTH_TOKEN = saved.token;
  process.env.TWILIO_WHATSAPP_FROM = saved.from;
  assert.equal(sent.ok, true);
  assert.equal(urls.some((url) => url.includes("ApprovalRequests")), false);
});

test("le billet part à 8h, ou deux heures avant si le train est tôt", () => {
  const morning = trainTicketSendWindow({
    departureLocal: "2026-06-02T10:05:00",
    timeZone: "Europe/Paris",
    now: Date.parse("2026-06-02T06:05:00Z"),
  });
  assert.equal(morning?.raison, "8h locale le jour du départ");
  assert.equal(morning?.due, true);
  const early = trainTicketSendWindow({
    departureLocal: "2026-06-02T07:30:00",
    timeZone: "Europe/Paris",
    now: Date.parse("2026-06-02T03:30:00Z"),
  });
  assert.equal(early?.raison, "deux heures avant le train");
  assert.equal(early?.due, true);
});

test("l’accroche nomme les gares proposées, et un prix mal formé est refusé", () => {
  const base = {
    numero: "6601",
    depart_gare: "Paris",
    arrivee_gare: "Lausanne",
    date: "2026-06-02",
    heure_depart: "08:12",
    heure_arrivee: "12:05",
  };
  const parsed = parseTrainOffer(
    {
      ...base,
      prix: { "2nde": { non_remboursable: 40, flex: 55 }, "1ere": { non_remboursable: 70, flex: 90 } },
      segments: [
        { depart_gare: "Lausanne", arrivee_gare: "Montreux", transporteur: "GoldenPass" },
        { depart_gare: "Montreux", arrivee_gare: "Gstaad", transporteur: "MOB" },
      ],
    },
    "Aller 1"
  );
  assert.equal("error" in parsed, false);
  if ("error" in parsed) return;
  assert.equal(parsed.prix?.["2de"]?.flex, 55);
  assert.equal(parsed.prix?.["1re"]?.non_remboursable, 70);
  assert.match(trainJourneyLabel(parsed), /Paris → Lausanne → Montreux → Gstaad/);
  assert.match(trainJourneyLabel(parsed), /GoldenPass/);
  const offers = [0, 1, 2].map((index) => ({
    ...base,
    numero: `66${index}`,
    heure_depart: `${String(8 + index).padStart(2, "0")}:12`,
  }));
  const hook = planTrainLegQuestion({
    greeting: "Camille",
    route: trainListRoute(offers, "Paris", "Gstaad"),
    date: "2026-06-02",
    leg: "aller",
    offers,
    sessionOpen: false,
  });
  assert.equal(hook.modele, "train_accroche");
  assert.match(hook.corps, /Paris → Lausanne/);
  assert.doesNotMatch(hook.corps, /Gstaad/);
  const full = planTrainLegQuestion({
    greeting: "Camille",
    route: trainListRoute([parsed, parsed, parsed], "Paris", "Gstaad"),
    date: "2026-06-02",
    leg: "aller",
    offers: [parsed, parsed, parsed],
    sessionOpen: false,
  });
  assert.match(full.corps, /Lausanne → Montreux → Gstaad/);
  const badKey = parseTrainOffer({ ...base, prix: { total: 40 } }, "Aller 1");
  assert.equal("error" in badKey, true);
  if ("error" in badKey) assert.match(badKey.error, /2nde/);
  const bare = parseTrainOffer({ ...base, prix: 120 }, "Aller 1");
  assert.equal("error" in bare, true);
  if ("error" in bare) assert.match(bare.error, /2nde/);
  assert.equal(TRAIN_CARD_PAYMENT.trois_ds, true);
  assert.match(TRAIN_CARD_PAYMENT.note, /trois_ds true/);
  assert.doesNotMatch(TRAIN_CARD_PAYMENT.note, /Sans 3DS/);
});

test("Un autre créneau demande l’heure, et la réponse est le créneau du sens", () => {
  const offers = [0, 1, 2].map((index) => ({
    numero: `67${index}`,
    depart_gare: "Lausanne",
    arrivee_gare: "Paris",
    date: "2026-06-03",
    heure_depart: `${String(16 + index).padStart(2, "0")}:12`,
    heure_arrivee: "20:05",
  }));
  const state = {
    status: "propositions",
    step: "retour" as const,
    aller: offers,
    retour: offers,
    choix_aller: 0,
    choix_retour: null,
    classe: null,
    tarif: "flex" as const,
    ambigu_compte: 0,
    besoin_agence: false,
    horaire_leg: null,
    retour_creneau: "À partir de 16h",
  };
  const tap = nextTrainTurn({
    state,
    greeting: "Raphaël",
    depart: "Paris",
    arrivee: "Gstaad",
    body: "Un autre créneau",
    buttonPayload: "train:horaires",
  });
  assert.equal(tap.action, "question");
  if (tap.action !== "question") return;
  assert.match(tap.plan.corps, /quelle heure pour le retour/);
  assert.equal(tap.patch.step, "horaires");
  assert.equal(tap.patch.horaire_leg, "retour");
  assert.notEqual(tap.patch.status, "recherche");
  assert.equal(tap.patch.retour_creneau, undefined);
  const answered = nextTrainTurn({
    state: { ...state, step: "horaires", horaire_leg: "retour" },
    greeting: "Raphaël",
    depart: "Paris",
    arrivee: "Gstaad",
    body: "après 18h",
  });
  assert.equal(answered.action, "contrainte");
  assert.equal(answered.patch.retour_creneau, "après 18h");
  assert.equal(answered.patch.status, "recherche");
  assert.equal(answered.patch.aller_creneau, undefined);
});
