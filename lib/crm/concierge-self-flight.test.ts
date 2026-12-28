import assert from "node:assert/strict";
import { test } from "node:test";
import { twilioRequestSignature } from "./twilio-signature";
import { receiveWhatsappWebhook, type WhatsappStore } from "./whatsapp-inbound";
import { runConciergeEngine } from "./concierge-engine";
import { fixtureWebProvider } from "./concierge-engine-web";
import { planPhase2 } from "./concierge-phase2";
import { agencyRequestAlreadyOpen, ensureConfirmQuestion } from "./concierge-actions";
import {
  announcedCabin,
  asksSelfBookedFlight,
  givesSelfBookedFlightDetails,
  selfBookedFlightReply,
  shouldHandleSelfBookedFlight,
} from "./concierge-self-flight";
import {
  agencyTransmitInteractive,
  readWhatsappInteractive,
  resolveConciergeInteractive,
  selfBookedFlightInteractive,
} from "./concierge-whatsapp-interactive";
import { withConciergeSignature } from "./whatsapp";
import { buildConciergeDossier } from "./whatsapp-concierge";

const NOW = new Date("2026-12-28T21:25:24.000Z");
const ASK = "J’ai prit l’autre vol en buiz";
const DETAILS = "30 décembre à 1h30  vol af655";
const AGENCY_ASK =
  "Afin de mettre à jour votre dossier et retirer votre vol retour initial AF 0659 (demain 29 décembre à 11h00), pourriez-vous me communiquer le numéro et l’horaire de votre nouveau vol retour (ou la confirmation), ainsi que confirmer s’il concerne bien les 4 passagers ?";
const PROD_PASSIVE = "Très bien, c’est noté pour l’autre vol en classe Affaires.";
const PROD_CONTRADICTION =
  "C’est transmis à l’équipe Travel BA pour le vol AF655 du 30 décembre 2026 à 01h30. Elle vérifiera qu’il concerne bien les quatre voyageurs avant la mise à jour du dossier. Rien n’est réservé. Souhaitez-vous que je transmette cette demande à l’agence ?";
const URL_HOOK = "https://travelba.fr/api/webhooks/twilio/whatsapp";
const TOKEN = "twilio-test-token";
process.env.CONCIERGE_AUTOREPLY = "1";

function dubaiDossier() {
  return buildConciergeDossier({
    firstName: "Elad",
    bookings: [
      {
        id: "stay-0325",
        reference: "TB-2026-0325",
        title: "Dubai · Abu Dhabi",
        destination: "Dubaï",
        start_date: "2026-12-16",
        end_date: "2026-12-29",
        currency: "EUR",
        total_amount: 0,
        visible_to_client: true,
        prices_visible: false,
        cover_image_path: null,
        notes_client: null,
        share_code: null,
      },
    ],
    items: [
      {
        id: "fly-out",
        booking_id: "stay-0325",
        kind: "flight" as const,
        title: "Paris → Dubaï",
        start_at: "2026-12-16T23:35:00",
        end_at: "2026-12-17T09:33:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "XB9SB5",
        details: {
          flight_number: "AF658",
          from: "CDG",
          to: "DXB",
          city_from: "Paris",
          city_to: "Dubaï",
        },
      },
      {
        id: "fly-back",
        booking_id: "stay-0325",
        kind: "flight" as const,
        title: "Dubaï → Paris",
        start_at: "2026-12-29T11:00:00",
        end_at: "2026-12-29T16:00:00",
        amount: null,
        visible_to_client: true,
        confirmation_ref: "XB9SB5",
        details: {
          flight_number: "AF659",
          from: "DXB",
          to: "CDG",
          city_from: "Dubaï",
          city_to: "Paris",
        },
      },
    ],
    travelers: [
      { id: "t1", bookingId: "stay-0325", firstName: "Elad", lastName: "Taieb" },
      { id: "t2", bookingId: "stay-0325", firstName: "Ilana", lastName: "Taieb" },
      { id: "t3", bookingId: "stay-0325", firstName: "Liv", lastName: "Taieb" },
      { id: "t4", bookingId: "stay-0325", firstName: "Eytan", lastName: "Taieb" },
    ],
  });
}

function assertActiveReply(text: string) {
  assert.match(text, /classe Affaires/);
  assert.match(text, /AF\s*0?659/);
  assert.match(text, /29 décembre 2026/);
  assert.match(text, /11h00/);
  assert.match(text, /numéro de vol/);
  assert.match(text, /horaire/);
  assert.match(text, /transferts/);
  assert.match(text, /annuler ou ajuster le vol initial/);
  assert.match(text, /4 voyageurs/);
  assert.match(text, /équipe Travel BA/);
  assert.doesNotMatch(text, /c’est noté/i);
  assert.doesNotMatch(text, /Très bien, c’est noté/);
  assert.match(text, /Le Concierge - Travel BA/);
  assert.equal((text.match(/Le Concierge - Travel BA/g) || []).length, 1);
}

test("« buiz » se lit classe Affaires, et l’annonce d’un autre vol est reconnue", () => {
  assert.equal(announcedCabin(ASK), "business");
  assert.equal(announcedCabin("J'ai pris l'autre vol en business"), "business");
  assert.equal(asksSelfBookedFlight(ASK), true);
  assert.equal(asksSelfBookedFlight("J'ai changé mon vol"), true);
  assert.equal(asksSelfBookedFlight("J'ai réservé un autre vol"), true);
  assert.equal(asksSelfBookedFlight("Finalement je rentre sur le vol de 14h"), true);
  assert.equal(asksSelfBookedFlight("Pouvez-vous changer mon vol ?"), false);
  assert.equal(asksSelfBookedFlight("À quelle heure est mon vol de retour ?"), false);
  assert.equal(shouldHandleSelfBookedFlight(ASK, dubaiDossier(), NOW), true);
});

test("J’ai prit l’autre vol en buiz : réponse active, vol AF 0659 rappelé, signature", async () => {
  const dossier = dubaiDossier();
  const honest = selfBookedFlightReply({ message: ASK, dossier, now: NOW });
  assertActiveReply(withConciergeSignature(honest));

  const engine = await runConciergeEngine({
    message: ASK,
    dossier,
    history: [],
    now: NOW,
    generate: async () => ({ text: PROD_PASSIVE }),
    web: fixtureWebProvider(),
  });
  assert.equal(engine.handoff, "change");
  assert.ok((engine.tools || []).includes("ouvrir_demande"));
  assert.match(engine.summary, /Changement de vol annoncé/);
  assertActiveReply(withConciergeSignature(engine.reply));

  const phase = await planPhase2({
    phone: "+33600000000",
    message: ASK,
    dossier,
    now: NOW,
    engineGenerate: async () => ({ text: PROD_PASSIVE }),
    agent: { sources: [], documents: [], companions: [] },
  });
  assert.equal(phase.turn.handoff, "change");
  assertActiveReply(phase.turn.text);
  assert.equal(phase.turn.interactive?.kind, "quick-reply");
  if (phase.turn.interactive?.kind === "quick-reply") {
    assert.deepEqual(
      phase.turn.interactive.actions.map((action) => action.title),
      ["Annuler le vol", "Garder tel quel", "Mettre à jour"]
    );
    for (const action of phase.turn.interactive.actions) {
      assert.ok(action.title.length <= 20, action.title);
    }
  }
});

test("les boutons du vol annoncé restent dans la limite Twilio", () => {
  const plan = selfBookedFlightInteractive(
    withConciergeSignature(selfBookedFlightReply({ message: ASK, dossier: dubaiDossier(), now: NOW }))
  );
  assert.equal(plan?.kind, "quick-reply");
  if (plan?.kind !== "quick-reply") return;
  assert.equal(
    resolveConciergeInteractive({
      fields: readWhatsappInteractive({ ButtonPayload: "vol:annonce:annuler", ButtonText: "Annuler le vol" }),
    })?.message,
    "Je souhaite annuler le vol initial."
  );
  assert.equal(
    resolveConciergeInteractive({
      fields: readWhatsappInteractive({ ButtonPayload: "vol:annonce:garder", ButtonText: "Garder tel quel" }),
    })?.message,
    "Le vol au dossier reste tel quel."
  );
});

test("inbound : l’annonce crée la demande interne, sans message passif", async () => {
  const writes: { table: string; row?: Record<string, unknown> }[] = [];
  const sent: { body: string }[] = [];
  const alerts: unknown[] = [];
  const store: WhatsappStore = {
    async findBySid() {
      return false;
    },
    async customersByPhone() {
      return [{ id: "cust-0325", first_name: "Elad", email: "client@example.test" }];
    },
    async loadDossier() {
      return {
        firstName: "Elad",
        bookings: [
          {
            id: "stay-0325",
            reference: "TB-2026-0325",
            title: "Dubai · Abu Dhabi",
            destination: "Dubaï",
            start_date: "2026-12-16",
            end_date: "2026-12-29",
            currency: "EUR",
            total_amount: 0,
            visible_to_client: true,
            prices_visible: false,
            cover_image_path: null,
            notes_client: null,
            share_code: null,
          },
        ],
        items: [
          {
            id: "fly-back",
            booking_id: "stay-0325",
            kind: "flight" as const,
            title: "Dubaï → Paris",
            start_at: "2026-12-29T11:00:00",
            end_at: "2026-12-29T16:00:00",
            amount: null,
            visible_to_client: true,
            confirmation_ref: "XB9SB5",
            details: {
              flight_number: "AF659",
              from: "DXB",
              to: "CDG",
              city_from: "Dubaï",
              city_to: "Paris",
            },
          },
        ],
        travelers: [
          { id: "t1", bookingId: "stay-0325", firstName: "Elad", lastName: "Taieb" },
          { id: "t2", bookingId: "stay-0325", firstName: "Ilana", lastName: "Taieb" },
          { id: "t3", bookingId: "stay-0325", firstName: "Liv", lastName: "Taieb" },
          { id: "t4", bookingId: "stay-0325", firstName: "Eytan", lastName: "Taieb" },
        ],
      };
    },
    async insertMessage(row) {
      writes.push({ table: "crm_whatsapp_messages", row: row as unknown as Record<string, unknown> });
      return { id: `m${writes.length}` };
    },
    async insertRequest(row) {
      writes.push({ table: "crm_whatsapp_requests", row: row as unknown as Record<string, unknown> });
    },
  };
  const params = {
    From: "whatsapp:+33600001111",
    Body: ASK,
    MessageSid: "SMbuiz0325",
  };
  const result = await receiveWhatsappWebhook({
    url: URL_HOOK,
    signature: twilioRequestSignature(TOKEN, URL_HOOK, params),
    params,
    authToken: TOKEN,
    now: NOW,
    store,
    engineGenerate: async () => ({ text: PROD_PASSIVE }),
    alert: async (row) => {
      alerts.push(row);
    },
    send: async (message) => {
      sent.push(message);
      return { ok: true, sid: "SMout0325" };
    },
  });
  assert.equal(result.status, 200);
  assert.equal(sent.length, 1);
  assertActiveReply(sent[0]!.body);
  const request = writes.find((row) => row.table === "crm_whatsapp_requests");
  assert.equal(request?.row?.kind, "change");
  assert.equal(request?.row?.status, "open");
  assert.match(String(request?.row?.body || ""), /autre vol en buiz/i);
  assert.equal(alerts.length, 1);
});

function assertNoTransmitContradiction(text: string) {
  assert.match(text, /transmis/i);
  assert.match(text, /AF\s*0?655/);
  assert.match(text, /30 décembre 2026/);
  assert.doesNotMatch(text, /Rien n’est réservé/);
  assert.doesNotMatch(text, /Souhaitez-vous que je transmette/);
  assert.match(text, /Le Concierge - Travel BA/);
}

test("« C’est transmis » ne reçoit ni « Rien n’est réservé » ni la question de transmission", () => {
  assert.equal(agencyRequestAlreadyOpen(PROD_CONTRADICTION), true);
  const guarded = ensureConfirmQuestion(PROD_CONTRADICTION, {
    requestOpen: agencyRequestAlreadyOpen(PROD_CONTRADICTION),
  });
  assert.equal(guarded.includes("Rien n’est réservé"), false);
  assert.equal(guarded.includes("Souhaitez-vous que je transmette"), false);
  assert.equal(agencyTransmitInteractive(`${PROD_CONTRADICTION}\n\nLe Concierge - Travel BA`), null);
});

test("30 décembre à 1h30 vol af655 : pas de contradiction transmis / transmettre", async () => {
  const dossier = dubaiDossier();
  const history = [
    { direction: "inbound" as const, body: ASK, at: "2026-12-28T21:25:24.000Z" },
    { direction: "outbound" as const, body: `${AGENCY_ASK}\n\nLe Concierge - Travel BA`, at: "2026-12-28T21:30:18.000Z" },
  ];
  const now = new Date("2026-12-28T21:31:53.000Z");
  assert.equal(givesSelfBookedFlightDetails(DETAILS, dossier, now, history), true);

  const engine = await runConciergeEngine({
    message: DETAILS,
    dossier,
    history,
    now,
    generate: async ({ tools }) => {
      tools.ouvrir_demande("Mise à jour du vol retour.", "change");
      return { text: PROD_CONTRADICTION };
    },
    web: fixtureWebProvider(),
  });
  assert.equal(engine.handoff, "change");
  assertNoTransmitContradiction(withConciergeSignature(engine.reply));

  const phase = await planPhase2({
    phone: "+33600000000",
    message: DETAILS,
    dossier,
    history,
    now,
    engineGenerate: async () => ({ text: PROD_CONTRADICTION }),
    agent: { sources: [], documents: [], companions: [] },
  });
  assert.equal(phase.turn.handoff, "change");
  assertNoTransmitContradiction(phase.turn.text);
  assert.equal(phase.turn.interactive ?? null, null);

  const writes: { table: string; row?: Record<string, unknown> }[] = [];
  const sent: { body: string }[] = [];
  const store: WhatsappStore = {
    async findBySid() {
      return false;
    },
    async customersByPhone() {
      return [{ id: "cust-0325", first_name: "Elad", email: "client@example.test" }];
    },
    async loadDossier() {
      return {
        firstName: "Elad",
        bookings: [
          {
            id: "stay-0325",
            reference: "TB-2026-0325",
            title: "Dubai · Abu Dhabi",
            destination: "Dubaï",
            start_date: "2026-12-16",
            end_date: "2026-12-29",
            currency: "EUR",
            total_amount: 0,
            visible_to_client: true,
            prices_visible: false,
            cover_image_path: null,
            notes_client: null,
            share_code: null,
          },
        ],
        items: [
          {
            id: "fly-back",
            booking_id: "stay-0325",
            kind: "flight" as const,
            title: "Dubaï → Paris",
            start_at: "2026-12-29T11:00:00",
            end_at: "2026-12-29T16:00:00",
            amount: null,
            visible_to_client: true,
            confirmation_ref: "XB9SB5",
            details: {
              flight_number: "AF659",
              from: "DXB",
              to: "CDG",
              city_from: "Dubaï",
              city_to: "Paris",
            },
          },
        ],
        travelers: [
          { id: "t1", bookingId: "stay-0325", firstName: "Elad", lastName: "Taieb" },
          { id: "t2", bookingId: "stay-0325", firstName: "Ilana", lastName: "Taieb" },
          { id: "t3", bookingId: "stay-0325", firstName: "Liv", lastName: "Taieb" },
          { id: "t4", bookingId: "stay-0325", firstName: "Eytan", lastName: "Taieb" },
        ],
      };
    },
    async conversationHistory() {
      return history.map((row, index) => ({
        direction: row.direction,
        body: row.body,
        twilio_sid: `SMhist${index}`,
        created_at: row.at,
      }));
    },
    async insertMessage(row) {
      writes.push({ table: "crm_whatsapp_messages", row: row as unknown as Record<string, unknown> });
      return { id: `m${writes.length}` };
    },
    async insertRequest(row) {
      writes.push({ table: "crm_whatsapp_requests", row: row as unknown as Record<string, unknown> });
    },
  };
  const params = {
    From: "whatsapp:+33600001111",
    Body: DETAILS,
    MessageSid: "SMaf655",
  };
  const result = await receiveWhatsappWebhook({
    url: URL_HOOK,
    signature: twilioRequestSignature(TOKEN, URL_HOOK, params),
    params,
    authToken: TOKEN,
    now,
    store,
    engineGenerate: async () => ({ text: PROD_CONTRADICTION }),
    send: async (message) => {
      sent.push(message);
      return { ok: true, sid: "SMout655" };
    },
  });
  assert.equal(result.status, 200);
  assert.equal(sent.length, 1);
  assertNoTransmitContradiction(sent[0]!.body);
  assert.doesNotMatch(sent[0]!.body, /Oui, transmettre|Non merci/);
  const request = writes.find((row) => row.table === "crm_whatsapp_requests");
  assert.equal(request?.row?.kind, "change");
});
