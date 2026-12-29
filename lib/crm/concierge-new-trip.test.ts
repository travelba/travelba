import assert from "node:assert/strict";
import test from "node:test";
import { classifyClientSpace } from "./client-space-catalog";
import { asksCancelIntent } from "./concierge-cancel-intent";
import { planNewStayTurn, readNewTripFacts } from "./concierge-new-trip";
import { planChoiceInteractiveFromText } from "./concierge-whatsapp-interactive";
import { isShortAck, lastOutboundAskedConfirm } from "./concierge-whatsapp-format";
import { classifyHandoff } from "./whatsapp-concierge";
import { buildAgencyRequestBrief } from "./whatsapp-request-brief";
import { planPhase2 } from "./concierge-phase2";
import { buildConciergeDossier } from "./whatsapp-concierge";
import { parseNaturalDates } from "./concierge-travel-ask";

const NOW = new Date("2026-12-29T16:34:23Z");

export const CHAMONIX_QUOTE = `Bonjour,

Je souhaiterais obtenir un devis pour un séjour à Chamonix pour deux adultes, du jeudi 7 au dimanche 10 janvier 2027, comprenant les prestations suivantes :

Transport – Train aller-retour

* Aller : jeudi 7 janvier à 06h16, Paris Gare de Lyon – Saint-Gervais-les-Bains Le Fayet.
* Retour : dimanche 10 janvier à 16h25, Saint-Gervais-les-Bains Le Fayet – Paris Gare de Lyon.
* Transfert aller-retour entre la gare et l’hôtel.

Hébergement – 3 nuits

* Lykke Hôtel & Spa Chamonix [carte] rue des Allobroges, 74400 Chamonix-Mont-Blanc.
* Chambre double pour deux personnes.
* Petits-déjeuners inclus.
* Accès à la piscine intérieure et à l’espace spa.

Activités de ski – 2 personnes

* Forfaits de ski du jeudi à partir de 14h00 au vendredi à 17h00.
* Location des équipements de ski : skis, chaussures, bâtons et casques.

Pourriez-vous me communiquer votre meilleur tarif pour l’ensemble de ces prestations, en détaillant le coût de chaque poste ainsi que les conditions d’annulation ?

Je vous remercie par avance pour votre retour et vous souhaite de bonnes fêtes de fin d’année.

Cordialement,

M. Suissa`;

const BURST = `Demande devis :\n${CHAMONIX_QUOTE}`;

function telAvivDossier() {
  return buildConciergeDossier({
    firstName: "Kévin",
    bookings: [
      {
        id: "stay-tlv",
        reference: "TB-2026-0112",
        title: "Tel Aviv",
        destination: "Tel Aviv",
        start_date: "2026-11-02",
        end_date: "2026-11-08",
        currency: "EUR",
        total_amount: 2400,
        visible_to_client: true,
        prices_visible: false,
        cover_image_path: null,
        notes_client: null,
      },
    ],
    items: [
      {
        id: "hotel-tlv",
        booking_id: "stay-tlv",
        kind: "hotel",
        title: "Hôtel Tel Aviv",
        start_at: "2026-11-02",
        end_at: "2026-11-08",
        amount: 1800,
        details: { hotel_name: "Hôtel Tel Aviv", city: "Tel Aviv" },
        visible_to_client: true,
      },
    ],
  });
}

test("un devis avec conditions d’annulation n’est pas une annulation", () => {
  assert.equal(asksCancelIntent(BURST), false);
  assert.equal(classifyHandoff(BURST), "quote");
  assert.equal(classifyClientSpace(BURST), null);
  assert.equal(classifyClientSpace(CHAMONIX_QUOTE), null);
  assert.equal(classifyClientSpace("Pouvez-vous annuler mon hôtel ?")?.id, "annuler_hotel");
  assert.equal(classifyHandoff("Annulez mon séjour s’il vous plaît"), "cancel");
  assert.equal(asksCancelIntent("Quelles sont les conditions d’annulation ?"), false);
});

test("le devis Chamonix lit les dates, l’hôtel et l’équipement complet", () => {
  const facts = readNewTripFacts(CHAMONIX_QUOTE, NOW);
  assert.equal(facts.destination, "Chamonix");
  assert.equal(facts.start, "2027-01-07");
  assert.equal(facts.end, "2027-01-10");
  assert.equal(facts.adults, 2);
  assert.match(facts.hotel || "", /Lykke/);
  assert.deepEqual(facts.equipment, ["skis", "chaussures", "bâtons", "casques"]);
  assert.deepEqual(parseNaturalDates("du jeudi 7 au dimanche 10 janvier 2027", NOW), {
    start: "2027-01-07",
    end: "2027-01-10",
    monthOnly: false,
  });
  assert.equal(CHAMONIX_QUOTE.slice(0, 800).includes("casques"), false);
  assert.equal(CHAMONIX_QUOTE.includes("casques"), true);
});

test("le devis n’est pas rattaché à Tel Aviv et n’invente aucun prix", async () => {
  const phase = await planPhase2({
    phone: "+33600002753",
    message: BURST,
    dossier: telAvivDossier(),
    history: [],
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
  });
  assert.equal(phase.turn.handoff, "quote");
  assert.equal(phase.turn.bookingId, null);
  assert.match(phase.turn.text, /Chamonix/);
  assert.match(phase.turn.text, /deux adultes/);
  assert.match(phase.turn.text, /7 au 10 janvier 2027/);
  assert.match(phase.turn.text, /Lykke/);
  assert.match(phase.turn.text, /ski/);
  assert.match(phase.turn.text, /conditions d’annulation/);
  assert.match(phase.turn.text, /Le Concierge - Travel BA/);
  assert.doesNotMatch(phase.turn.text, /Quel hôtel dois-je annuler/);
  assert.doesNotMatch(phase.turn.text, /Tel Aviv|TB-2026-0112/);
  assert.doesNotMatch(phase.turn.text, /Rien n’est réservé/);
  assert.doesNotMatch(phase.turn.text, /\d+\s*€/);
  assert.equal(phase.turn.interactive ?? null, null);
});

test("Demande de réservation reprend le devis, sans rattacher Tel Aviv", async () => {
  const phase = await planPhase2({
    phone: "+33600002753",
    message: "Demande de réservation",
    dossier: telAvivDossier(),
    history: [
      { direction: "inbound", body: BURST, at: "2026-12-29T16:34:14Z" },
      { direction: "outbound", body: "Quel hôtel dois-je annuler ?", at: "2026-12-29T16:34:23Z" },
    ],
    now: NOW,
    engineEnv: { CONCIERGE_ENGINE: "off" },
  });
  assert.equal(phase.turn.bookingId, null);
  assert.equal(phase.turn.handoff, "quote");
  assert.match(phase.turn.text, /Chamonix/);
  assert.doesNotMatch(phase.turn.text, /s’arrêtait après|Quels équipements|Quel hôtel/i);
  assert.doesNotMatch(phase.turn.text, /Rien n’est réservé/);
});

test("une question ouverte n’ajoute pas Oui / Non", () => {
  const open = planChoiceInteractiveFromText(
    "Votre liste d’équipements s’arrêtait après « skis » : quels équipements souhaitez-vous inclure exactement (chaussures, bâtons, casques) ?"
  );
  assert.equal(open, null);
  const closed = planChoiceInteractiveFromText("Souhaitez-vous que je transmette cette demande à l’agence ?");
  assert.equal(closed?.kind, "quick-reply");
  assert.equal(lastOutboundAskedConfirm([{ direction: "outbound", body: "Quels équipements souhaitez-vous inclure ?" }]), false);
});

test("Oui confirme l’équipement complet, sans boucle ni ton sec", () => {
  assert.equal(isShortAck("Oui\nOui"), true);
  const history = [
    { direction: "inbound" as const, body: BURST },
    {
      direction: "outbound" as const,
      body: "Pour compléter la location, souhaitez-vous inclure pour chacun : skis, chaussures, bâtons et casque ?",
    },
  ];
  const turn = planNewStayTurn({
    message: "Oui\nOui",
    history,
    dossier: telAvivDossier(),
    now: NOW,
  });
  assert.ok(turn);
  assert.equal(turn?.bookingId, null);
  assert.match(turn?.text || "", /skis, chaussures, bâtons et casques/);
  assert.match(turn?.text || "", /deux personnes/);
  assert.doesNotMatch(turn?.text || "", /Rien n’est réservé|agence reprend|souhaitez-vous/i);
  assert.equal(turn?.interactive ?? null, null);

  const closed = planNewStayTurn({
    message: "Oui",
    history: [...history, { direction: "outbound", body: turn!.text }],
    dossier: telAvivDossier(),
    now: NOW,
  });
  assert.equal(closed?.text, "");
  assert.equal(closed?.messages?.length, 0);
});

test("la demande interne garde la liste d’équipement entière", () => {
  const body = buildAgencyRequestBrief({
    message: BURST,
    history: [],
    expected: "Nouveau voyage",
  });
  assert.match(body, /skis, chaussures, bâtons et casques/);
  assert.match(body, /conditions d’annulation/);
  assert.equal(body.includes("TB-2026-0112"), false);
});
