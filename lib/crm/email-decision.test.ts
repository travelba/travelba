import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decideMailImport,
  extractForDecision,
  readDecisionJournal,
  withDecisionWarnings,
} from "./email-decision";
import { mailCarriesMixedCards } from "./email-service-deposit";
import { emptyBookingExtract, type BookingExtract } from "./ingest-types";
import { SUPPRESSED_DOSSIER } from "./booking-suppression";

function flight(partial?: Partial<BookingExtract["items"][number]>): BookingExtract["items"][number] {
  return {
    kind: "flight",
    title: "Singapour → Paris",
    supplier: "Singapore Airlines",
    confirmation_ref: "XTP3WO",
    start_at: "2027-02-25T23:55:00",
    end_at: "2027-02-26T06:00:00",
    amount: null,
    details: { flight_number: "SQ 336", pnr: "XTP3WO", from: "SIN", to: "CDG" },
    ...partial,
  };
}

function base(): BookingExtract {
  return {
    ...emptyBookingExtract(),
    document_status: "confirmed",
    destination: "Paris",
    start_date: "2027-02-25",
    end_date: "2027-02-26",
    customer_first_name: "Léa",
    customer_last_name: "Martin",
    travelers: [{ first_name: "Léa", last_name: "Martin" }],
    items: [flight()],
  };
}

const receivedAt = "2027-01-15T10:00:00.000Z";

describe("moteur unique extract → décision → effets", () => {
  it("n’applique rien avant la coupure", () => {
    const decision = decideMailImport({
      extract: base(),
      wave1: false,
      receivedAt,
      candidates: [
        {
          booking_id: "b1",
          customer_id: "c1",
          label: "TB-1",
          reason: "Référence fournisseur",
          score: 96,
          covers_passengers: true,
        },
      ],
    });
    assert.equal(decision.action, "skip");
    assert.equal(decision.journal.regle, "avant-coupure");
    assert.equal(decision.journal.effets.visible_to_client, false);
    assert.equal(decision.journal.effets.invitation, false);
    assert.equal(decision.journal.effets.prix_vente_conserve, true);
    assert.equal(decision.journal.effets.cartes_masquees, true);
    assert.equal(extractForDecision(base(), decision).items?.length, 0);
    const warnings = withDecisionWarnings([{ file: "vague1", message: "prochain" }], decision.journal);
    assert.equal(readDecisionJournal(warnings)?.regle, "avant-coupure");
    assert.equal(warnings.some((row) => (row as { file?: string }).file === "vague1"), true);
  });

  it("dépose le vol et l’hôtel du même mail", () => {
    const extract = base();
    extract.items = [
      flight(),
      {
        kind: "hotel",
        title: "Hôtel Raffles",
        supplier: "Raffles",
        confirmation_ref: "HTL-1",
        start_at: "2027-02-20",
        end_at: "2027-02-25",
        amount: 400,
        details: { hotel_name: "Hôtel Raffles", city: "Singapour", document_amount: 400 },
      },
    ];
    assert.equal(mailCarriesMixedCards(extract), true);
    const decision = decideMailImport({
      extract,
      wave1: true,
      receivedAt,
      candidates: [
        {
          booking_id: "b1",
          customer_id: "c1",
          label: "Singapour",
          reason: "Référence fournisseur",
          score: 96,
          covers_passengers: true,
        },
      ],
    });
    assert.equal(decision.action, "attach");
    assert.equal(decision.bookingId, "b1");
    assert.equal(decision.journal.effets.invitation, false);
    assert.equal(decision.journal.effets.cartes_masquees, true);
    const issues = decision.journal.etapes.map((row) => row.issue);
    assert.deepEqual(issues, ["deposee", "deposee"]);
    assert.equal(extractForDecision(extract, decision).items?.length, 2);
    assert.equal(decision.journal.candidats[0]?.retenu, true);
  });

  it("ne crée pas une seconde carte pour le même PNR et le même segment", () => {
    const decision = decideMailImport({
      extract: base(),
      wave1: true,
      receivedAt,
      customer: { first_name: "Léa", last_name: "Martin" },
      candidates: [{ customer_id: "c1", score: 96, reason: "Nom et prénom", label: "Léa Martin" }],
      activeSegments: [
        {
          bookingId: "b-deja",
          customerId: "c1",
          pnr: "XTP3WO",
          flightNumber: "SQ 336",
          day: "2027-02-25",
          label: "TB-deja",
        },
      ],
    });
    assert.equal(decision.action, "attach");
    assert.equal(decision.bookingId, "b-deja");
    assert.equal(decision.journal.regle, "pnr-deja-present");
    assert.equal(decision.journal.etapes[0]?.issue, "retenue");
    assert.equal(decision.journal.effets.prix_vente_conserve, true);
  });

  it("signale le conflit quand le PNR est déjà sur deux dossiers du client", () => {
    const decision = decideMailImport({
      extract: base(),
      wave1: true,
      receivedAt,
      customer: { first_name: "Léa", last_name: "Martin" },
      candidates: [{ customer_id: "c1", score: 96, reason: "Nom et prénom", label: "Léa Martin" }],
      activeSegments: [
        { bookingId: "b1", customerId: "c1", pnr: "XTP3WO", flightNumber: "SQ 336", day: "2027-02-25" },
        { bookingId: "b2", customerId: "c1", pnr: "XTP3WO", flightNumber: "SQ 336", day: "2027-02-25" },
      ],
    });
    assert.equal(decision.action, "hold");
    assert.equal(decision.journal.regle, "conflit-pnr");
    assert.equal(decision.journal.etapes[0]?.issue, "conflit");
    assert.equal(extractForDecision(base(), decision).items?.length, 0);
  });

  it("n’ouvre pas un dossier supprimé et ne choisit pas entre homonymes", () => {
    const suppressed = decideMailImport({
      extract: base(),
      wave1: true,
      receivedAt,
      suppressions: [{ confirmation_refs: ["XTP3WO"] }],
      candidates: [{ customer_id: "c1", score: 96, reason: "Nom et prénom" }],
    });
    assert.equal(suppressed.action, "hold");
    assert.equal(suppressed.journal.regle, "dossier-supprime");
    assert.match(suppressed.journal.resume, new RegExp(SUPPRESSED_DOSSIER.slice(0, 12)));
    const homonym = decideMailImport({
      extract: base(),
      wave1: true,
      receivedAt,
      candidates: [
        { customer_id: "c1", score: 96, reason: "Nom et prénom", label: "Léa Martin" },
        { customer_id: "c2", score: 96, reason: "Nom et prénom", label: "Léa Martin" },
      ],
    });
    assert.equal(homonym.action, "hold");
    assert.equal(homonym.journal.regle, "homonyme");
  });

  it("garde deux numéros SH distincts comme deux cartes", () => {
    const extract = base();
    extract.items = [
      {
        kind: "hotel",
        title: "Raffles",
        supplier: "Little Emperors",
        confirmation_ref: "111SH100",
        start_at: "2027-02-20",
        end_at: "2027-02-25",
        amount: null,
        details: { hotel_name: "Raffles", city: "Singapour" },
      },
      {
        kind: "hotel",
        title: "Raffles",
        supplier: "Little Emperors",
        confirmation_ref: "222SH100",
        start_at: "2027-02-20",
        end_at: "2027-02-25",
        amount: null,
        details: { hotel_name: "Raffles", city: "Singapour" },
      },
    ];
    const decision = decideMailImport({
      extract,
      wave1: true,
      receivedAt,
      customer: { first_name: "Léa", last_name: "Martin" },
      candidates: [
        {
          booking_id: "b1",
          customer_id: "c1",
          label: "Singapour",
          reason: "Référence fournisseur",
          score: 96,
          covers_passengers: true,
          start_date: "2027-02-20",
          end_date: "2027-02-25",
        },
      ],
    });
    assert.equal(decision.journal.etapes.length, 2);
    assert.notEqual(decision.journal.etapes[0]?.cle, decision.journal.etapes[1]?.cle);
    assert.equal(decision.journal.effets.visible_to_client, false);
    assert.equal(decision.journal.effets.invitation, false);
  });
});
