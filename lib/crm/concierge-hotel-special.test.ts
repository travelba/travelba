import assert from "node:assert/strict";
import { test } from "node:test";
import { agencyRequestAlreadyOpen, ensureConfirmQuestion } from "./concierge-actions";
import { runConciergeEngine } from "./concierge-engine";
import { fixtureWebProvider } from "./concierge-engine-web";
import {
  asksHotelSpecialRequest,
  claimsHotelWasContacted,
  hotelSpecialTransmittedReply,
} from "./concierge-hotel-special";
import { planPhase2 } from "./concierge-phase2";
import { agencyTransmitInteractive, resolveConciergeInteractive, readWhatsappInteractive } from "./concierge-whatsapp-interactive";
import { withConciergeSignature } from "./whatsapp";
import { buildConciergeDossier } from "./whatsapp-concierge";

const NOW = new Date("2026-12-27T23:58:00.000Z");
const ASK = "Peux-tu demander à l'hôtel à Montpellier d'avoir un late check-out?";
const VOICE = `Note vocale : ${ASK}`;
const PROD_LIE =
  "La demande de départ tardif le 30 mars à l’Hôtel Richer de Belleval est envoyée. L’équipe Travel BA vous confirmera l’horaire accordé et les éventuels frais.";
const PROD_BUG = `${PROD_LIE} Rien n’est réservé. Souhaitez-vous que je transmette cette demande à l’agence ?\n\nLe Concierge - Travel BA`;

function montpellierDossier() {
  return buildConciergeDossier({
    firstName: "Benjamin",
    bookings: [
      {
        id: "stay-mpl",
        reference: "TB-2026-0110",
        title: "Montpellier",
        destination: "Montpellier",
        start_date: "2027-03-29",
        end_date: "2027-03-30",
        currency: "EUR",
        total_amount: 305,
        visible_to_client: true,
        prices_visible: true,
        cover_image_path: null,
      },
    ],
    items: [
      {
        id: "hotel-mpl",
        booking_id: "stay-mpl",
        kind: "hotel",
        title: "Hôtel Richer de Belleval",
        start_at: "2027-03-29T00:00:00+00:00",
        end_at: "2027-03-30T00:00:00+00:00",
        amount: 305,
        visible_to_client: true,
        details: {
          city: "Montpellier",
          room: "Chambre Classique",
          hotel_name: "Hôtel Richer de Belleval",
        },
      },
    ],
  });
}

function assertHonestHotelSpecial(text: string) {
  assert.match(text, /départ tardif/);
  assert.match(text, /30 mars 2027/);
  assert.match(text, /Hôtel Richer de Belleval/);
  assert.match(text, /transmise à l’équipe Travel BA/);
  assert.match(text, /contactera l’hôtel/);
  assert.match(text, /horaire accordé/);
  assert.match(text, /éventuels frais/);
  assert.doesNotMatch(text, /Rien n’est réservé/);
  assert.doesNotMatch(text, /Souhaitez-vous que je transmette/);
  assert.doesNotMatch(text, /est envoyée/);
  assert.equal(claimsHotelWasContacted(text), false);
  assert.match(text, /Le Concierge - Travel BA/);
  assert.equal((text.match(/Le Concierge - Travel BA/g) || []).length, 1);
}

test("le garde-fou n’ajoute plus la contradiction du late check-out de production", () => {
  assert.equal(asksHotelSpecialRequest(ASK), true);
  assert.equal(asksHotelSpecialRequest(VOICE), true);
  assert.equal(asksHotelSpecialRequest("À quelle heure est le check-out ?"), false);
  assert.equal(claimsHotelWasContacted(PROD_LIE), true);
  assert.equal(agencyRequestAlreadyOpen(PROD_LIE), true);

  const guarded = ensureConfirmQuestion(PROD_LIE, { hotelSpecial: true, requestOpen: true });
  assert.equal(guarded.includes("Rien n’est réservé"), false);
  assert.equal(guarded.includes("Souhaitez-vous que je transmette"), false);

  const stripped = ensureConfirmQuestion(PROD_BUG, { hotelSpecial: true, requestOpen: true });
  assert.equal(/est envoyée[\s\S]*Souhaitez-vous que je transmette/.test(stripped), false);

  const honest = hotelSpecialTransmittedReply({ message: ASK, dossier: montpellierDossier(), now: NOW });
  assertHonestHotelSpecial(withConciergeSignature(honest));
});

test("Peux-tu demander à l’hôtel à Montpellier un late check-out : réponse vérace, sans contradiction", async () => {
  const dossier = montpellierDossier();
  const engine = await runConciergeEngine({
    message: VOICE,
    dossier,
    history: [],
    now: NOW,
    generate: async ({ tools }) => {
      tools.lire_sejour();
      tools.ouvrir_demande("Late check-out Montpellier.", "question");
      return { text: PROD_LIE };
    },
    web: fixtureWebProvider(),
  });
  assert.equal(engine.handoff, "question");
  assertHonestHotelSpecial(withConciergeSignature(engine.reply));

  const phase = await planPhase2({
    phone: "+33601020304",
    message: ASK,
    dossier,
    now: NOW,
    engineGenerate: async () => ({ text: PROD_LIE }),
    agent: { sources: [], documents: [], companions: [] },
  });
  assert.equal(phase.turn.handoff, "question");
  assertHonestHotelSpecial(phase.turn.text);
  assert.equal(phase.turn.interactive ?? null, null);
  assert.equal(phase.hotelCase, true);
});

test("si la transmission n’est pas encore faite, les boutons Oui transmettre / Non merci restent cohérents", () => {
  const ask = "Je peux organiser un chauffeur privé. Souhaitez-vous que je transmette cette demande à l’agence ?";
  const plan = agencyTransmitInteractive(ask);
  assert.equal(plan?.kind, "quick-reply");
  if (plan?.kind !== "quick-reply") return;
  assert.deepEqual(
    plan.actions.map((action) => action.title),
    ["Oui, transmettre", "Non merci"]
  );
  assert.equal(
    resolveConciergeInteractive({
      fields: readWhatsappInteractive({ ButtonPayload: "agence:transmettre:oui", ButtonText: "Oui, transmettre" }),
    })?.message,
    "oui"
  );
  assert.equal(
    resolveConciergeInteractive({
      fields: readWhatsappInteractive({ ButtonPayload: "agence:transmettre:non", ButtonText: "Non merci" }),
    })?.message,
    "non"
  );
  assert.equal(agencyTransmitInteractive(PROD_BUG), null);
  assert.equal(
    agencyTransmitInteractive(
      "La demande de départ tardif est transmise à l’équipe Travel BA. Souhaitez-vous que je transmette cette demande à l’agence ?"
    ),
    null
  );
});
