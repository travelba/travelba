import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFormalityBoard,
  decideClientFormality,
  formalityProgress,
  last4Reference,
  nextVisaFee,
  partialFormalityPercent,
  scrubRefusal,
  travelerFormality,
  travelerNeedsPortalFill,
  visaRelaunchAlert,
} from "./visa-traveler";

const on = "2026-12-08";
const ret = "2026-12-20";

function eta(travelerId: string, expires = "2027-06-01") {
  return {
    doc_type: "eta",
    issuing_country: "IL",
    traveler_id: travelerId,
    booking_id: "d2483cfd-0db6-4175-8bf6-a6ebc0cf003b",
    storage_path: `bookings/eta-${travelerId}.pdf`,
    expires_on: expires,
  };
}

test("TB-2026-0033 : 2 voyageurs prêts sur 4, pas 100 %", () => {
  const board = buildFormalityBoard({
    travelers: [
      { id: "simon", firstName: "Simon", hasPassport: true },
      { id: "lisa", firstName: "Lisa", hasPassport: true },
      { id: "leoh", firstName: "Leoh", hasPassport: true },
      { id: "ezra", firstName: "Ezra", hasPassport: true },
    ],
    country: "IL",
    on,
    returnOn: ret,
    bookingId: "d2483cfd-0db6-4175-8bf6-a6ebc0cf003b",
    documents: [eta("leoh"), eta("ezra")],
    request: {
      accepted: true,
      travelerIds: ["leoh", "ezra"],
      status: "en_cours",
      acceptedAt: "2026-12-01T10:00:00.000Z",
    },
  });
  assert.equal(board.ready, 2);
  assert.equal(board.total, 4);
  assert.equal(board.percent, 50);
  assert.equal(partialFormalityPercent(2, 4), 50);
  assert.notEqual(board.percent, 100);
  assert.equal(board.headline, "2 voyageurs sur 4 prêts");
  const byId = new Map(board.rows.map((row) => [row.travelerId, row]));
  assert.equal(byId.get("simon")?.status, "non_demande");
  assert.equal(byId.get("simon")?.button, "Demander");
  assert.equal(byId.get("lisa")?.status, "non_demande");
  assert.equal(byId.get("leoh")?.status, "pret");
  assert.match(byId.get("leoh")?.phrase || "", /Valable jusqu’au/);
  assert.equal(byId.get("leoh")?.button, "Voir l’ETA");
  assert.equal(byId.get("ezra")?.button, "Voir l’ETA");
  assert.equal(formalityProgress(["pret", "pret", "non_demande", "non_demande"]).percent, 50);
});

test("refus, expiration avant le retour, passeport manquant, relance après 3 jours", () => {
  const refused = travelerFormality({
    travelerId: "lisa",
    firstName: "Lisa",
    country: "IL",
    on,
    returnOn: ret,
    hasPassport: true,
    documents: [],
    onRequest: true,
    requestAccepted: true,
    stored: { status: "refuse", refusal_reason: "Dossier incomplet" },
  });
  assert.equal(refused.status, "refuse");
  assert.equal(refused.button, "Refaire");

  const expired = travelerFormality({
    travelerId: "simon",
    firstName: "Simon",
    country: "IL",
    on,
    returnOn: ret,
    hasPassport: true,
    documents: [eta("simon", "2026-12-10")],
    onRequest: true,
    requestAccepted: true,
  });
  assert.equal(expired.status, "expire");
  assert.equal(expired.button, "Refaire");

  const missing = travelerFormality({
    travelerId: "noa",
    firstName: "Noa",
    country: "US",
    on,
    hasPassport: false,
    documents: [],
    onRequest: false,
    requestAccepted: false,
  });
  assert.equal(missing.status, "document_manquant");
  assert.equal(missing.button, "Ajouter le passeport");

  const waiting = travelerFormality({
    travelerId: "leoh",
    firstName: "Leoh",
    country: "IL",
    on,
    hasPassport: true,
    documents: [],
    onRequest: true,
    requestAccepted: true,
    stored: { status: "en_cours", sent_at: "2026-12-01T09:00:00.000Z" },
  });
  assert.equal(waiting.status, "en_cours");
  assert.match(waiting.phrase, /En attente depuis 7 jours/);
  assert.equal(waiting.button, "Relancer");

  const fresh = travelerFormality({
    travelerId: "ezra",
    firstName: "Ezra",
    country: "IL",
    on,
    hasPassport: true,
    documents: [],
    onRequest: true,
    requestAccepted: true,
    stored: { status: "en_cours", sent_at: "2026-12-07T09:00:00.000Z" },
  });
  assert.match(fresh.phrase, /Demande envoyée le/);
  assert.equal(fresh.button, null);

  const simon = travelerFormality({
    travelerId: "simon",
    firstName: "Simon",
    country: "IL",
    on,
    hasPassport: true,
    documents: [],
    onRequest: true,
    requestAccepted: true,
    requestAcceptedAt: "2026-12-01T09:00:00.000Z",
    stored: { status: "en_cours", sent_at: null, fill_state: null },
  });
  assert.equal(simon.status, "en_cours");
  assert.equal(simon.button, null);
  assert.equal(simon.fillState, null);
  assert.equal(
    travelerNeedsPortalFill({ country: "IL", status: simon.status, fillState: simon.fillState, sentAt: simon.storedSentAt }),
    true
  );
  assert.equal(
    travelerNeedsPortalFill({ country: "IL", status: "en_cours", fillState: "pret", sentAt: null }),
    false
  );
  assert.equal(
    travelerNeedsPortalFill({
      country: "IL",
      status: "en_cours",
      fillState: "en_cours",
      sentAt: null,
      updatedAt: "2026-12-08T11:00:00.000Z",
      nowMs: Date.parse("2026-12-08T11:05:00.000Z"),
    }),
    false
  );
  assert.equal(
    travelerNeedsPortalFill({ country: "IL", status: "en_cours", fillState: null, sentAt: "2026-12-01T09:00:00.000Z" }),
    false
  );
  assert.equal(travelerNeedsPortalFill({ country: "US", status: "en_cours", fillState: null, sentAt: null }), false);
  assert.equal(
    travelerNeedsPortalFill({ country: "IL", status: "en_cours", fillState: "a_lancer", sentAt: null }),
    true
  );
});

test("sans date d’envoi, un remplissage en cours ne dit pas que la demande est envoyée", () => {
  const now = Date.parse("2026-12-17T11:30:00.000Z");
  const running = travelerFormality({
    travelerId: "ada",
    firstName: "Ada",
    country: "IL",
    on,
    hasPassport: true,
    documents: [],
    onRequest: true,
    requestAccepted: true,
    requestAcceptedAt: "2026-12-17T11:18:00.000Z",
    nowMs: now,
    stored: {
      status: "en_cours",
      sent_at: null,
      fill_state: "en_cours",
      updated_at: "2026-12-17T11:25:00.000Z",
    },
  });
  assert.equal(running.sentAt, null);
  assert.equal(running.phrase, "Le formulaire officiel est en cours de remplissage.");
  assert.equal(running.phrase.includes("Demande envoyée"), false);
  assert.equal(
    travelerNeedsPortalFill({
      country: "IL",
      status: "en_cours",
      fillState: "en_cours",
      sentAt: null,
      updatedAt: "2026-12-17T11:25:00.000Z",
      nowMs: now,
    }),
    false
  );

  const stuck = travelerFormality({
    travelerId: "ada",
    firstName: "Ada",
    country: "IL",
    on,
    hasPassport: true,
    documents: [],
    onRequest: true,
    requestAccepted: true,
    requestAcceptedAt: "2026-12-17T11:18:00.000Z",
    nowMs: Date.parse("2026-12-17T11:40:00.000Z"),
    stored: {
      status: "en_cours",
      sent_at: null,
      fill_state: "en_cours",
      updated_at: "2026-12-17T11:25:00.000Z",
    },
  });
  assert.equal(stuck.phrase, "Le remplissage n’a pas abouti.");
  assert.equal(stuck.sentAt, null);
  assert.equal(stuck.fillStale, true);
  assert.equal(
    travelerNeedsPortalFill({
      country: "IL",
      status: "en_cours",
      fillState: "en_cours",
      sentAt: null,
      updatedAt: "2026-12-17T11:25:00.000Z",
      nowMs: Date.parse("2026-12-17T11:40:00.000Z"),
    }),
    true
  );

  const ready = travelerFormality({
    travelerId: "ada",
    firstName: "Ada",
    country: "IL",
    on,
    hasPassport: true,
    documents: [],
    onRequest: true,
    requestAccepted: true,
    requestAcceptedAt: "2026-12-17T11:18:00.000Z",
    stored: { status: "en_cours", sent_at: null, fill_state: "pret" },
  });
  assert.equal(ready.phrase, "Formulaire prêt. L’envoi reste à confirmer.");
  assert.equal(ready.phrase.includes("Demande envoyée"), false);
});

test("une pièce valable passe devant un refus enregistré, la référence ne garde que 4 caractères", () => {
  const ready = travelerFormality({
    travelerId: "leoh",
    firstName: "Leoh",
    country: "IL",
    on,
    returnOn: ret,
    hasPassport: true,
    documents: [eta("leoh")],
    onRequest: true,
    requestAccepted: true,
    stored: { status: "refuse", refusal_reason: "ancien refus" },
  });
  assert.equal(ready.status, "pret");
  assert.equal(last4Reference("ETA-IL-998877"), "8877");
  assert.equal(last4Reference("AB12"), "AB12");
  assert.equal(scrubRefusal("refus pièce 123456789"), "refus pièce");
  assert.equal(visaRelaunchAlert({ country: "IL", traveler: "Leoh", reference: "TB-2026-0033" }), "Relance ETA-IL : Leoh, TB-2026-0033");
});

test("le client ajoute ou reprend sans refacturer les voyageurs déjà lancés", () => {
  const added = decideClientFormality({
    confirm: true,
    travelerIds: ["simon", "lisa"],
    partyIds: ["simon", "lisa", "leoh", "ezra"],
    alreadyAccepted: true,
    coveredIds: ["leoh", "ezra"],
    statuses: [
      { id: "simon", status: "non_demande" },
      { id: "lisa", status: "non_demande" },
      { id: "leoh", status: "pret" },
      { id: "ezra", status: "en_cours" },
    ],
    country: "IL",
    frenchPassports: 4,
  });
  assert.equal(added.kind, "follow");
  if (added.kind !== "follow") return;
  assert.deepEqual(added.billIds, ["simon", "lisa"]);
  assert.deepEqual(added.fillIds, ["simon", "lisa"]);
  assert.equal(added.billIds.includes("leoh"), false);
  assert.equal(added.billIds.includes("ezra"), false);

  const renew = decideClientFormality({
    confirm: true,
    travelerIds: ["lisa"],
    partyIds: ["simon", "lisa"],
    alreadyAccepted: true,
    coveredIds: ["simon", "lisa"],
    statuses: [
      { id: "simon", status: "pret" },
      { id: "lisa", status: "expire" },
    ],
    country: "IL",
    frenchPassports: 2,
  });
  assert.equal(renew.kind, "follow");
  if (renew.kind !== "follow") return;
  assert.deepEqual(renew.renewIds, ["lisa"]);
  assert.deepEqual(renew.billIds, ["lisa"]);

  const blocked = decideClientFormality({
    confirm: true,
    travelerIds: ["leoh"],
    partyIds: ["leoh"],
    alreadyAccepted: true,
    coveredIds: ["leoh"],
    statuses: [{ id: "leoh", status: "en_cours" }],
    country: "IL",
    frenchPassports: 1,
  });
  assert.equal(blocked.kind, "refuse");

  const fee = nextVisaFee(2, 2);
  assert.equal(fee.passengers, 4);
  assert.equal(fee.added, 2);
  assert.equal(fee.amount, 100);
});
