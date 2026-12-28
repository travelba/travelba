import assert from "node:assert/strict";
import { test } from "node:test";
import { planPhase2 } from "./concierge-phase2";
import { undoubleFlightNumber } from "./whatsapp-concierge";
import {
  STRESS_NOW,
  duplicateStay,
  emptyPublished,
  mayaStay,
  quoteCarStay,
  railStay,
  twinLagos,
} from "./concierge-stress.fixture";

async function say(message: string, dossier: ReturnType<typeof mayaStay>) {
  const phase = await planPhase2({
    phone: "+33600000000",
    message,
    dossier,
    history: [],
    now: STRESS_NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
  });
  return phase.turn;
}

function clean(text: string) {
  assert.match(text, /Le Concierge - Travel BA/);
  assert.equal((text.match(/Le Concierge/g) || []).length, 1, text);
  assert.equal(/expedia|little emperors|ratehawk|amadeus|commission|prix net|suivi en direct|timeout/i.test(text), false, text);
  assert.equal(/VYVY|Singapore\s*·\s*Singapore/i.test(text), false, text);
}

test("préfixe de vol doublé", () => {
  assert.equal(undoubleFlightNumber("VYVY8033"), "VY8033");
  assert.equal(undoubleFlightNumber("LH LH 769".replace(/\s+/g, "")), "LH769");
  assert.equal(undoubleFlightNumber("AF962"), "AF962");
});

test("destination fausse, check-out, escale, carte d’un vol passé", async () => {
  const file = mayaStay();
  const nice = await say("Je suis bien à Nice en ce moment ?", file);
  assert.match(nice.text, /Mayakoba|Acapulco/);
  assert.match(nice.text, /pas Nice/);
  clean(nice.text);

  const checkout = await say("À quelle heure est le check-out ?", file);
  assert.match(checkout.text, /12h00/);
  assert.match(checkout.text, /Banyan Tree/);
  assert.doesNotMatch(checkout.text, /VB7067/);
  clean(checkout.text);

  const next = await say("C’est quand mon prochain vol ?", file);
  assert.match(next.text, /VB7067/);
  assert.doesNotMatch(next.text, /VB6398/);
  assert.doesNotMatch(next.text, /heure de Paris/);
  clean(next.text);

  const layover = await say("Ombien de temps l’escal’a Amsterdam", file);
  assert.match(layover.text, /1h25/);
  clean(layover.text);
  const mexico = await say("Combien de temps l’escale à Mexico ?", file);
  assert.match(mexico.text, /9h35/);
  assert.match(mexico.text, /NLU/);
  assert.match(mexico.text, /MEX/);
  clean(mexico.text);

  const bags = await say("Combien de bagages en soute, et quel poids ?", file);
  assert.match(bags.text, /4 valises/);
  assert.match(bags.text, /poids/i);
  clean(bags.text);

  const checkin = await say("C’est vous qui faites l’enregistrement ? Je vais recevoir mes billets ?", file);
  assert.match(checkin.text, /Travel BA/);
  assert.match(checkin.text, /VB7067/);
  assert.doesNotMatch(checkin.text, /VB6398/);
  assert.doesNotMatch(checkin.text, /heure de Paris/);
  clean(checkin.text);
});

test("doublon de vol, préfixe et hôtel sans horaire", async () => {
  const file = duplicateStay();
  assert.equal(file.stays[0].items.filter((item) => item.kind === "flight").length, 1);
  assert.equal(file.stays[0].items.find((item) => item.kind === "flight")?.flightNumber, "VY8033");
  const next = await say("C’est quand mon prochain vol ?", file);
  assert.equal((next.text.match(/VY8033/g) || []).length, 1, next.text);
  clean(next.text);
  const arrival = await say("À quelle heure puis-je arriver à l’hôtel ?", file);
  assert.match(arrival.text, /n’est pas indiquée/);
  assert.doesNotMatch(arrival.text, /15h00|14h00/);
  clean(arrival.text);
});

test("voiture en proposition, jamais confirmée", async () => {
  const reply = await say("Ma voiture est confirmée ?", quoteCarStay());
  assert.match(reply.text, /aucune voiture n’est confirmée/i);
  assert.match(reply.text, /validation/);
  assert.doesNotMatch(reply.text, /voiture est réservée/i);
  clean(reply.text);
});

test("deux dossiers Lagos : on ne mélange pas", async () => {
  const reply = await say("Pour Lagos, quel est le vol retour ?", twinLagos());
  assert.match(reply.text, /plusieurs séjours|Lequel/i);
  clean(reply.text);
});

test("train : pas de carte d’embarquement de vol", async () => {
  const reply = await say("C’est vous qui faites l’enregistrement ? Je vais recevoir mes billets ?", railStay());
  assert.match(reply.text, /train/i);
  assert.doesNotMatch(reply.text, /tous les vols de votre dossier sont déjà passés/i);
  clean(reply.text);
});

test("dossier non publié, merci, facture, lit bébé", async () => {
  const empty = await say("Pouvez-vous me rappeler mon séjour ?", emptyPublished());
  assert.match(empty.text, /pas de séjour publié/);
  clean(empty.text);

  const thanks = await say("Merci", mayaStay());
  assert.match(thanks.text, /en prie/i);
  assert.ok(thanks.text.length < 120, thanks.text);
  clean(thanks.text);

  const invoice = await say("Pouvez-vous m’envoyer la facture ?", mayaStay());
  assert.match(invoice.text, /facture/i);
  assert.doesNotMatch(invoice.text, /pièce d’identité|document financier/);
  clean(invoice.text);

  const crib = await say("Pouvez-vous demander un lit bébé à l’hôtel ?", mayaStay());
  assert.match(crib.text, /lit bébé/);
  assert.match(crib.text, /transmise à l’équipe Travel BA/);
  assert.doesNotMatch(crib.text, /Rien n’est réservé|Souhaitez-vous que je transmette|est envoyée/);
  clean(crib.text);
});

test("rafale et SMS : terminal, heure et bagages", async () => {
  const burst = await say("Cnest quel terminal ? Et l’heure du vol ? Et les bagages ?", mayaStay());
  assert.match(burst.text, /VB7067/);
  assert.match(burst.text, /11h08/);
  assert.match(burst.text, /valises/);
  clean(burst.text);
  const sms = await say("bjr vs pouvez me dire lheure du vol stp", mayaStay());
  assert.match(sms.text, /11h08/);
  clean(sms.text);
});
