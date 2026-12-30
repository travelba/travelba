import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { hotelRefsShareBooking } from "./item-match";
import { decideStayAutoCreate } from "./email-stay-open";
import { flightsDatedBeforeMail } from "./email-flight-deposit";
import { nearbyClientSuggestion, sureClientId } from "./reservation-open";
import { parseTicketPassengers } from "./ingest-parse";
import { passengerIsTariffNoise, withoutTariffPassengers } from "./ticket-party";
import { AUTO_ATTACH_ATTEMPT_CAP, autoAttachGaveUp } from "./email-auto-stop";
import { buildImportProposal } from "./import-proposal";
import {
  cancellationAppliesAutomatically,
  cancellationClick,
  hasWave1Mark,
  horsReservationReason,
  isHorsReservationReason,
  looksLikeCancellation,
  mailUsesWave1,
  mailboxMessageId,
  nonReservationReason,
  obviousNonReservation,
  parseStoredGmailId,
  wave1RematchSince,
  hasReservationCard,
} from "./email-wave1";

const CUTOFF = "2026-12-18T15:00:00.000Z";

test("chaque mail vague 1 du cron écrit son journal avant l’ancien rattachement", () => {
  const ingest = readFileSync(new URL("./email-ingest.ts", import.meta.url), "utf8");
  const row = ingest.slice(ingest.indexOf("export async function processEmailIngestRow"));
  const mark = row.indexOf('file: "vague1"');
  const decide = row.indexOf("applyMailDecision(");
  const legacy = row.indexOf("decideStayAutoAttach");
  const waveReturn = row.indexOf("if (organized?.status", decide);
  assert.ok(mark > 0 && decide > mark);
  assert.ok(legacy > decide);
  assert.ok(waveReturn > decide && waveReturn < legacy);
  assert.match(row.slice(decide, legacy), /apply:\s*!skipSettle/);
  const run = readFileSync(new URL("./email-decision-run.ts", import.meta.url), "utf8");
  const journal = run.indexOf("await persistJournal");
  const settle = run.indexOf("autoSettleStay");
  assert.ok(journal > 0 && journal < settle);
  assert.match(run, /input\.apply === false/);
});

test("un 429 Gmail laisse les mails déjà en file pour le passage suivant", () => {
  const route = readFileSync(new URL("../../app/api/cron/gmail-ingest/route.ts", import.meta.url), "utf8");
  assert.equal(route.includes('gmail("traitement"'), false);
  const helperAt = route.indexOf("async function gmail");
  const parseAt = route.indexOf("processReceivedEmailIngest(10)", helperAt);
  assert.ok(helperAt > 0 && parseAt > helperAt);
  assert.match(route, /processReceivedEmailIngest\(10\)/);
  assert.match(route, /reason: "night"/);
  assert.match(route, /captureBenjaminArrivals/);
  assert.match(route, /captureUnlabeledCancellations/);
});

test("une chaîne tarifaire n’est pas un passager, un vrai nom le reste", () => {
  assert.equal(passengerIsTariffNoise({ first_name: "Penalty No Show Rulesapply", last_name: "Nonendo" }), true);
  assert.equal(passengerIsTariffNoise({ first_name: "Fare", last_name: "Rules" }), true);
  assert.equal(passengerIsTariffNoise({ first_name: "Non", last_name: "Refundable" }), true);
  assert.equal(passengerIsTariffNoise({ first_name: "Yuki", last_name: "Endo" }), false);
  assert.equal(passengerIsTariffNoise({ first_name: "Inès", last_name: "Morel" }), false);
  assert.equal(parseTicketPassengers("PENALTY NO SHOW RULESAPPLY/NONENDO").length, 0);
  assert.equal(parseTicketPassengers("FARE RULES/NON REFUNDABLE").length, 0);
  assert.equal(parseTicketPassengers("MARTIN/LEA MRS").length, 1);
  const cleaned = withoutTariffPassengers({
    customer_first_name: "Fare",
    customer_last_name: "Rules",
    travelers: [
      { first_name: "Penalty", last_name: "No Show" },
      { first_name: "Léa", last_name: "Martin" },
    ],
    items: [
      {
        details: {
          passengers: [
            { first_name: "Non", last_name: "Refundable" },
            { first_name: "Léa", last_name: "Martin" },
          ],
        },
      },
    ],
  });
  assert.equal(cleaned.customer_first_name, null);
  assert.equal(cleaned.travelers?.length, 1);
  assert.equal(cleaned.travelers?.[0]?.last_name, "Martin");
  const passengers = cleaned.items?.[0]?.details?.passengers as { last_name?: string }[];
  assert.deepEqual(passengers.map((row) => row.last_name), ["Martin"]);
});

test("le rematch des prochains mails s’arrête à six tentatives et ignore le passé", () => {
  assert.equal(AUTO_ATTACH_ATTEMPT_CAP, 6);
  assert.equal(autoAttachGaveUp(5), false);
  assert.equal(autoAttachGaveUp(6), true);
  assert.equal(mailUsesWave1("2026-10-22T08:00:00.000Z", CUTOFF), false);
  assert.equal(mailUsesWave1("2026-12-18T15:01:00.000Z", CUTOFF), true);
  const since = wave1RematchSince(CUTOFF);
  assert.ok(Date.parse(since) > Date.parse("2026-12-01T00:00:00.000Z"));
  assert.ok(Date.parse("2026-10-22T08:00:00.000Z") < Date.parse(since));
  const ingest = readFileSync(new URL("./email-ingest.ts", import.meta.url), "utf8");
  const queue = ingest.slice(ingest.indexOf("function rematchQueueQuery"), ingest.indexOf("async function loadRematchBatch"));
  assert.match(queue, /wave1|since/);
  assert.match(queue, /lt\("rematch_attempts"/);
  assert.match(ingest, /REMOVED_CARD_REASON/);
  assert.match(ingest, /if \(autoAttachGaveUp\(row\.rematch_attempts\)\)/);
  assert.equal(ingest.includes("applyCancellationToBooking"), false);
});

test("newsletter, enregistrement, retard et wifi vont au bac hors réservation", () => {
  assert.equal(nonReservationReason("Newsletter de la semaine", "unsubscribe"), "Newsletter");
  assert.equal(nonReservationReason("Votre enregistrement en ligne est ouvert", "Rappel d'enregistrement"), "Enregistrement");
  assert.equal(nonReservationReason("Votre vol est en retard", "Retard de vol AF 12"), "Retard");
  assert.equal(nonReservationReason("Wifi de l’hôtel", "mot de passe du wifi"), "Wifi");
  assert.equal(nonReservationReason("Code de vérification", "mot de passe à usage unique"), "Message opérationnel");
  assert.equal(obviousNonReservation("Votre e-ticket", "Confirmation de réservation PNR ABC123", 0), null);
  assert.equal(obviousNonReservation("Newsletter", "unsubscribe", 1), null);
  assert.equal(nonReservationReason("Annulation confirmée", "has been cancelled"), null);
  assert.equal(looksLikeCancellation("free cancellation until tomorrow"), false);
  assert.equal(isHorsReservationReason(horsReservationReason("Newsletter")), true);
  assert.equal(hasReservationCard({ items: [{ kind: "flight", title: "Paris → Singapour", start_at: "2026-12-20T10:00:00" }] }), true);
  assert.equal(hasReservationCard({ items: [{ kind: "rail", title: "Paris → Chambéry", start_at: "2026-12-20T12:46:00" }] }), true);
  assert.equal(hasReservationCard({ items: [] }), false);
});

test("un billet SNCF qui cite le wifi à bord n’est pas hors réservation", () => {
  const subject = "Vos billets G54RVX pour votre voyage du 20/12/2026";
  const body =
    "SNCF VOYAGEURS vous remercie. Confirmation de voyage. Le wifi est disponible en se connectant au réseau SNCF_WIFI_INOUI, wifi.sncf.";
  assert.equal(nonReservationReason(subject, body), null);
  assert.equal(nonReservationReason("Wifi de l’hôtel", "mot de passe du wifi"), "Wifi");
});

test("une annulation propose de barrer la carte, sans le faire seule et sans créer de dossier", () => {
  assert.equal(cancellationAppliesAutomatically(), false);
  const one = cancellationClick({
    wave1: true,
    cancelled: true,
    conflict: false,
    ops: [{ op: "cancel", itemId: "carte-1", title: "Six Senses Con Dao" }],
  });
  assert.deepEqual(one, { kind: "one", itemId: "carte-1", title: "Six Senses Con Dao" });
  const ambiguous = cancellationClick({
    wave1: true,
    cancelled: true,
    conflict: true,
    ops: [
      { op: "cancel", itemId: "a", title: "Aller" },
      { op: "cancel", itemId: "b", title: "Retour" },
    ],
  });
  assert.equal(ambiguous.kind, "choose");
  assert.equal(cancellationClick({ wave1: false, cancelled: true, ops: [{ op: "cancel", itemId: "a", title: "Vol" }] }).kind, "none");
  assert.equal(cancellationClick({ wave1: true, cancelled: true, ops: [{ op: "attach_mail" }] }).kind, "none");
  const clear = buildImportProposal(
    {
      document_status: "cancelled",
      items: [{ kind: "hotel", title: "Park Hyatt", confirmation_ref: "278358", start_at: "2026-12-21", details: {} }],
    },
    [{ id: "carte-1", kind: "hotel", title: "Park Hyatt", confirmation_ref: "278358", start_at: "2026-12-21", lifecycle: "active" }]
  );
  assert.equal(clear.conflict, false);
  assert.equal(clear.ops.filter((op) => op.op === "cancel").length, 1);
  const vague = buildImportProposal(
    { document_status: "cancelled", items: [{ kind: "hotel", title: "Hôtel", confirmation_ref: "", details: {} }] },
    [
      { id: "a", kind: "hotel", title: "Hôtel A", lifecycle: "active" },
      { id: "b", kind: "hotel", title: "Hôtel B", lifecycle: "active" },
    ]
  );
  assert.equal(vague.conflict, true);
  const route = readFileSync(new URL("../../app/api/admin/email-ingest/[id]/route.ts", import.meta.url), "utf8");
  const block = route.slice(route.indexOf('action === "annuler_carte"'));
  assert.match(block, /visibleToClient: false/);
  assert.match(block, /hasWave1Mark/);
  assert.equal(block.includes("persistNewBookingFromExtract"), false);
  assert.match(route, /Une annulation ne crée pas de dossier/);
});

test("l’identité d’un message est la boîte plus l’identifiant, et benjamin part du curseur courant", () => {
  const contact = mailboxMessageId("contact@travelba.fr", "abc");
  const benjamin = mailboxMessageId("benjamin@travelba.fr", "abc");
  assert.equal(contact, "abc");
  assert.notEqual(benjamin, contact);
  assert.deepEqual(parseStoredGmailId(benjamin), { mailbox: "benjamin@travelba.fr", gmailId: "abc" });
  assert.deepEqual(parseStoredGmailId("legacy-id"), { gmailId: "legacy-id" });
  const run = readFileSync(new URL("./email-wave1-run.ts", import.meta.url), "utf8");
  const init = run.slice(run.indexOf("export async function captureBenjaminArrivals"), run.indexOf("export async function captureUnlabeledCancellations"));
  assert.match(init, /if \(!cursor\)/);
  assert.match(init, /captured: 0/);
  assert.match(init, /currentHistoryId/);
  assert.equal(init.includes("backfill"), false);
  const replies = run.slice(run.indexOf("export async function captureUnlabeledCancellations"));
  assert.match(replies, /mailUsesWave1/);
  assert.match(replies, /after:/);
});

test("un segment déjà parti ne bloque pas le retour encore à venir", () => {
  const received = "2026-12-18T09:00:00.000Z";
  const roundTrip = {
    items: [
      { kind: "flight", title: "Paris → Singapour", start_at: "2026-12-10T22:00:00" },
      { kind: "flight", title: "Singapour → Paris", start_at: "2026-12-28T23:30:00" },
    ],
  };
  assert.equal(flightsDatedBeforeMail(roundTrip as never, received), false);
  assert.equal(
    flightsDatedBeforeMail(
      { items: [{ kind: "flight", title: "Paris → Singapour", start_at: "2026-12-10T22:00:00" }] } as never,
      received
    ),
    true
  );
  assert.equal(flightsDatedBeforeMail({ items: [{ kind: "hotel", title: "Raffles", start_at: "2026-12-11" }] } as never, received), false);
  const ingest = readFileSync(new URL("./email-stay-open.ts", import.meta.url), "utf8");
  assert.match(ingest, /flightsDatedBeforeMail/);
});

test("les invariants historiques restent vrais pour les prochains mails", () => {
  assert.equal(
    decideStayAutoCreate(
      { document_status: "cancelled", items: [{ kind: "flight", title: "Paris → Tel Aviv", start_at: "2027-01-10T09:00:00" }] } as never,
      [{ customer_id: "c1", booking_id: null, score: 100, reason: "E-mail du client" }],
      { receivedAt: "2026-12-18T16:00:00.000Z" }
    ),
    null
  );
  assert.equal(
    decideStayAutoCreate(
      { document_status: "quote", items: [{ kind: "hotel", title: "Devis", start_at: "2027-02-01" }] } as never,
      [{ customer_id: "c1", booking_id: null, score: 95, reason: "Nom et prénom" }],
      { receivedAt: "2026-12-18T16:00:00.000Z" }
    ),
    null
  );
  assert.equal(
    sureClientId([
      { customer_id: "a", score: 92, reason: "Nom et prénom" },
      { customer_id: "b", score: 92, reason: "Nom et prénom" },
    ]),
    null
  );
  assert.equal(
    nearbyClientSuggestion([
      { customer_id: "a", score: 88, reason: "Prénom approchant" },
      { customer_id: "b", score: 88, reason: "Prénom approchant" },
    ]),
    null
  );
  assert.equal(hotelRefsShareBooking("64570SH046795", "64571SH046795"), false);
  assert.equal(hotelRefsShareBooking("64570SH046795", "64570SH046795"), true);
  const ingest = readFileSync(new URL("./email-ingest.ts", import.meta.url), "utf8");
  assert.equal(ingest.includes("visibleToClient: true"), false);
  assert.equal(ingest.includes("inviteCustomer"), false);
  assert.equal(ingest.includes("notifyStayPublished"), false);
  const booking = readFileSync(new URL("./ingest-booking.ts", import.meta.url), "utf8");
  assert.match(booking, /keepSellingPrice: true/);
  assert.equal(hasWave1Mark([{ file: "vague1", message: "prochain" }]), true);
  assert.equal(hasWave1Mark([]), false);
});
