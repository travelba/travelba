import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decideMailImport, extractForDecision } from "./email-decision";
import { mailCarriesMixedCards } from "./email-service-deposit";
import { emptyBookingExtract, type BookingExtract } from "./ingest-types";
import { EMAIL_INBOX_QUEUE_STATUSES } from "./types";

function stay(): BookingExtract {
  return {
    ...emptyBookingExtract(),
    document_status: "confirmed",
    destination: "Paris",
    start_date: "2027-06-01",
    end_date: "2027-06-08",
    travelers: [{ first_name: "Léa", last_name: "Martin" }],
    items: [
      {
        kind: "flight",
        title: "Tel Aviv → Paris",
        supplier: "El Al",
        confirmation_ref: "AB12CD",
        start_at: "2027-06-01T10:00:00",
        end_at: "2027-06-01T14:00:00",
        amount: 900,
        details: { flight_number: "LY 325", pnr: "AB12CD", from: "TLV", to: "CDG", document_amount: 900 },
      },
      {
        kind: "transfer",
        title: "Transfert aéroport",
        supplier: "Talixo",
        confirmation_ref: "TR-9",
        start_at: "2027-06-01T15:00:00",
        end_at: null,
        amount: 80,
        details: { pickup: "CDG", dropoff: "Paris", document_amount: 80 },
      },
    ],
  };
}

describe("décision d’import, effets", () => {
  it("laisse le séjour caché, sans invitation, sans écraser le prix de vente", () => {
    const extract = stay();
    const decision = decideMailImport({
      extract,
      wave1: true,
      receivedAt: "2027-05-01T08:00:00.000Z",
      candidates: [
        {
          booking_id: "dossier",
          customer_id: "client",
          label: "Paris",
          reason: "Référence fournisseur",
          score: 95,
          covers_passengers: true,
        },
      ],
    });
    assert.equal(mailCarriesMixedCards(extract), true);
    assert.equal(decision.action, "attach");
    assert.equal(decision.journal.effets.visible_to_client, false);
    assert.equal(decision.journal.effets.invitation, false);
    assert.equal(decision.journal.effets.prix_vente_conserve, true);
    assert.equal(decision.journal.effets.cartes_masquees, true);
    assert.equal(decision.journal.etapes.every((row) => row.issue === "deposee"), true);
    const written = extractForDecision(extract, decision);
    assert.equal(written.items?.length, 2);
    assert.equal(written.items?.some((item) => item.kind === "flight"), true);
    assert.equal(written.items?.some((item) => item.kind === "transfer"), true);
  });

  it("ignore un mail d’avant la coupure et une annulation qui ouvrirait un dossier", () => {
    const before = decideMailImport({ extract: stay(), wave1: false, receivedAt: "2020-01-01" });
    assert.equal(before.action, "skip");
    const cancelled = decideMailImport({
      extract: { ...stay(), document_status: "cancelled" },
      wave1: true,
      receivedAt: "2027-05-01",
    });
    assert.equal(cancelled.action, "hold");
    assert.equal(cancelled.journal.regle, "annulation");
    assert.equal(cancelled.journal.effets.invitation, false);
  });

  it("la file garde les mails non traités, y compris reçus et en erreur", () => {
    assert.deepEqual(EMAIL_INBOX_QUEUE_STATUSES, ["received", "parsed", "matched", "error"]);
  });
});
