import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { SUPPRESSED_DOSSIER } from "./booking-suppression";
import { decideMailImport, extractForDecision, looksLikeModification, serviceSegmentKey, withDecisionWarnings } from "./email-decision";
import { guardServiceParty } from "./email-service-deposit";
import { supplierInboxLens } from "./email-inbox-lenses";
import { itemSnapshot, planRevert, withInverses, type ImportInverse } from "./email-inverse";
import { mergeFilledDetails } from "./item-match";
import { withWave1Mark } from "./email-wave1";
import { emptyBookingExtract, type BookingExtract } from "./ingest-types";

const receivedAt = "2027-01-15T10:00:00.000Z";

function rail(partial?: Partial<BookingExtract["items"][number]>): BookingExtract["items"][number] {
  return {
    kind: "rail",
    title: "Paris → Lyon",
    supplier: "SNCF",
    confirmation_ref: "TR-88",
    start_at: "2027-03-02T08:12:00",
    end_at: "2027-03-02T10:12:00",
    amount: 90,
    details: { train_number: "6601", document_amount: 90 },
    ...partial,
  };
}

function stay(items: BookingExtract["items"]): BookingExtract {
  return {
    ...emptyBookingExtract(),
    document_status: "confirmed",
    destination: "Lyon",
    start_date: "2027-03-02",
    end_date: "2027-03-02",
    customer_first_name: "Léa",
    customer_last_name: "Martin",
    travelers: [{ first_name: "Léa", last_name: "Martin" }],
    items,
  };
}

const client = { first_name: "Léa", last_name: "Martin" };
const known = [{ customer_id: "c1", score: 96, reason: "Nom et prénom", label: "Léa Martin" }];

describe("vague 3 — événements, gardes, inverse, vues", () => {
  it("une modification met à jour la carte, sans doublon et sans toucher au prix de vente", () => {
    const extract = stay([rail({ title: "Modification du train Paris → Lyon", end_at: "2027-03-02T11:00:00" })]);
    extract.notes_internal = "Votre réservation a été modifiée";
    assert.equal(looksLikeModification(extract), true);
    const decision = decideMailImport({
      extract,
      wave1: true,
      receivedAt,
      customer: client,
      candidates: known,
      activeServices: [
        {
          bookingId: "b-train",
          customerId: "c1",
          kind: "rail",
          key: serviceSegmentKey(rail()) || "",
          snapshot: {
            title: "Paris → Lyon",
            start_at: "2027-03-02T08:12:00",
            end_at: "2027-03-02T10:12:00",
            confirmation_ref: "TR-88",
            supplier: "SNCF",
            amount: 140,
          },
        },
      ],
    });
    assert.equal(decision.journal.evenement, "modification");
    assert.equal(decision.action, "attach");
    assert.equal(decision.bookingId, "b-train");
    assert.equal(decision.journal.etapes.length, 1);
    assert.equal(decision.journal.etapes[0]?.issue, "modifiee");
    assert.equal(extractForDecision(extract, decision).items?.length, 1);
    const price = decision.journal.diff?.find((row) => row.champ === "prix_vente");
    assert.equal(price?.avant, "140");
    assert.equal(price?.apres, "140");
    assert.equal(decision.journal.effets.prix_vente_conserve, true);
    assert.equal(decision.journal.effets.visible_to_client, false);
    assert.equal(decision.journal.effets.invitation, false);
  });

  it("une modification sans carte unique n’ouvre pas de dossier et n’annule rien", () => {
    const extract = stay([rail({ title: "Modification SNCF" })]);
    const decision = decideMailImport({
      extract,
      wave1: true,
      receivedAt,
      customer: client,
      candidates: known,
    });
    assert.equal(decision.action, "hold");
    assert.equal(decision.journal.evenement, "modification");
    assert.equal(decision.journal.regle, "modification-ambigue");
    assert.equal(extractForDecision(extract, decision).items?.length, 0);
  });

  it("une annulation Little Emperors est un événement, jamais un dossier", () => {
    const extract = stay([
      {
        kind: "hotel",
        title: "Cancellation confirmation",
        supplier: "Little Emperors",
        confirmation_ref: "111SH100",
        start_at: "2027-04-01",
        end_at: "2027-04-04",
        amount: null,
        details: { hotel_name: "Raffles" },
      },
    ]);
    extract.document_status = "confirmed";
    const decision = decideMailImport({
      extract,
      wave1: true,
      receivedAt,
      customer: client,
      candidates: known,
    });
    assert.equal(decision.journal.evenement, "cancellation");
    assert.equal(decision.action, "hold");
    assert.equal(decision.journal.regle, "annulation");
    assert.equal(extractForDecision(extract, decision).items?.length, 0);
    assert.equal(decision.bookingId, null);
  });

  it("deux dossiers pour la même voiture attendent, un seul dossier met à jour", () => {
    const car = {
      kind: "car" as const,
      title: "Sixt Lyon",
      supplier: "SIXT",
      confirmation_ref: "SX-1",
      start_at: "2027-03-02T11:00:00",
      end_at: "2027-03-06T11:00:00",
      amount: 200,
      details: { document_amount: 200 },
    };
    const key = serviceSegmentKey(car) || "";
    const ambiguous = decideMailImport({
      extract: stay([car]),
      wave1: true,
      receivedAt,
      customer: client,
      candidates: known,
      activeServices: [
        { bookingId: "b1", customerId: "c1", kind: "car", key },
        { bookingId: "b2", customerId: "c1", kind: "car", key },
      ],
    });
    assert.equal(ambiguous.action, "hold");
    assert.equal(ambiguous.journal.regle, "conflit-segment");
    assert.equal(ambiguous.journal.etapes[0]?.issue, "conflit");
    assert.equal(extractForDecision(stay([car]), ambiguous).items?.length, 0);
    const one = decideMailImport({
      extract: stay([car]),
      wave1: true,
      receivedAt,
      customer: client,
      candidates: known,
      activeServices: [{ bookingId: "b1", customerId: "c1", kind: "car", key }],
    });
    assert.equal(one.action, "attach");
    assert.equal(one.bookingId, "b1");
    assert.equal(one.journal.etapes[0]?.issue, "retenue");
    assert.notEqual(one.action, "create");
  });

  it("train, transfert et activité passent les gardes du vol, pas un mail d’avant la coupure", () => {
    const before = decideMailImport({
      extract: stay([rail(), { ...rail(), kind: "transfer", confirmation_ref: "TF-1", title: "Transfert" }]),
      wave1: false,
      receivedAt: "2020-01-01",
      activeServices: [{ bookingId: "b1", customerId: "c1", kind: "rail", key: serviceSegmentKey(rail()) || "" }],
    });
    assert.equal(before.action, "skip");
    const guarded = guardServiceParty({
      items: [
        rail({
          amount: 90,
          details: {
            train_number: "6601",
            passengers: [
              { first_name: "Fare", last_name: "Rules" },
              { first_name: "Noa", last_name: "Bouganim" },
            ],
          },
        }),
        {
          kind: "transfer",
          title: "Transfert",
          supplier: "Talixo",
          confirmation_ref: "TF-9",
          start_at: "2027-03-02T12:00:00",
          end_at: null,
          amount: 40,
          details: {},
        },
        {
          kind: "activity",
          title: "Visite",
          supplier: "GetYourGuide",
          confirmation_ref: "ACT-1",
          start_at: "2027-03-03T09:00:00",
          end_at: null,
          amount: 30,
          details: {},
        },
        {
          kind: "hotel",
          title: "Hôtel",
          supplier: "Virtuoso",
          confirmation_ref: "HTL",
          start_at: "2027-03-02",
          end_at: "2027-03-04",
          amount: 400,
          details: { hotel_name: "Hôtel" },
        },
      ],
      travelers: [
        { first_name: "Penalty", last_name: "No Show" },
        { first_name: "Noa", last_name: "Bouganim" },
      ],
      holder: { first_name: "Noa Rachel", last_name: "Bouganim" },
      companions: [],
    });
    assert.deepEqual(guarded.held.sort(), ["Fare Rules", "Penalty No Show"].sort());
    assert.equal(guarded.travelers[0]?.first_name, "Noa Rachel");
    const train = guarded.items.find((item) => item.kind === "rail");
    const trainDetails = (train?.details || {}) as { passengers?: { first_name?: string }[]; client_hidden?: boolean };
    assert.deepEqual((trainDetails.passengers || []).map((row) => row.first_name), ["Noa Rachel"]);
    for (const kind of ["rail", "transfer", "activity"]) {
      const item = guarded.items.find((row) => row.kind === kind);
      const details = (item?.details || {}) as { client_hidden?: boolean };
      assert.equal(item?.amount, 0);
      assert.equal(details.client_hidden, true);
    }
    const hotel = guarded.items.find((item) => item.kind === "hotel");
    const hotelDetails = (hotel?.details || {}) as { client_hidden?: boolean };
    assert.equal(hotel?.amount, 400);
    assert.equal(hotelDetails.client_hidden, undefined);
    assert.equal(mergeFilledDetails({ client_hidden: false, city: "Lyon" }, { client_hidden: true, city: "Lyon" }).client_hidden, false);
  });

  it("l’inverse ignore l’âge et refuse d’écraser une modification de l’agence", () => {
    const apres = itemSnapshot({
      title: "Paris → Lyon",
      supplier: "SNCF",
      confirmation_ref: "TR-88",
      start_at: "2027-03-02T08:12:00",
      end_at: "2027-03-02T10:12:00",
      amount: 0,
      lifecycle: "active",
      visible_to_client: false,
      include_in_ledger: false,
      details: { client_hidden: true },
    });
    const inverse: ImportInverse = {
      version: 1,
      id: "create_item:carte:2020",
      action: "create_item",
      at: "2020-01-01T00:00:00.000Z",
      booking_id: "b1",
      item_id: "carte",
      document_id: null,
      avant: null,
      apres,
    };
    assert.equal(planRevert(inverse, apres).ok, true);
    const edited = { ...apres, amount: 180 };
    const refused = planRevert(inverse, edited);
    assert.equal(refused.ok, false);
    if (!refused.ok) {
      assert.match(refused.message, /prix de vente/);
      assert.match(refused.message, /Rien n’est écrasé/);
    }
    const warnings = withInverses(withWave1Mark([]), [inverse]);
    assert.equal(warnings.some((row) => (row as { file?: string }).file === "vague1"), true);
    assert.match(SUPPRESSED_DOSSIER, /supprim/);
  });

  it("classe les quatre vues et laisse l’historique à sa place", () => {
    const journal = (regle: string, etapes: { issue: "deposee" | "ignoree" | "conflit" | "retenue" | "modifiee" }[], evenement?: "creation" | "modification" | "cancellation") =>
      withDecisionWarnings(withWave1Mark([]), {
        version: 2,
        regle,
        resume: regle,
        candidats: [],
        cible: { action: "hold", booking_id: null, customer_id: null, motif: regle },
        etapes: etapes.map((row, index) => ({
          kind: "rail",
          titre: "Étape",
          cle: String(index),
          issue: row.issue,
          motif: regle,
        })),
        effets: { visible_to_client: false, invitation: false, prix_vente_conserve: true, cartes_masquees: true },
        evenement,
      });
    assert.equal(supplierInboxLens({ status: "matched", warnings: journal("homonyme", [{ issue: "ignoree" }]) }), "decider");
    assert.equal(
      supplierInboxLens({ status: "matched", warnings: journal("annulation", [{ issue: "ignoree" }], "cancellation") }),
      "decider"
    );
    assert.equal(
      supplierInboxLens({
        status: "attached",
        warnings: journal("modification", [{ issue: "modifiee" }, { issue: "ignoree" }], "modification"),
      }),
      "partiel"
    );
    assert.equal(
      supplierInboxLens({ status: "ignored", ignore_reason: "Hors réservation : Newsletter", warnings: withWave1Mark([]) }),
      "hors"
    );
    assert.equal(supplierInboxLens({ status: "error", warnings: withWave1Mark([]), error: "parse" }), "erreur");
    assert.equal(supplierInboxLens({ status: "parsed", warnings: withWave1Mark([]), rematch_attempts: 6 }), "erreur");
    assert.equal(supplierInboxLens({ status: "error", warnings: [], error: "parse" }), null);
    assert.equal(supplierInboxLens({ status: "matched", warnings: [] }), null);
  });

  it("le dépôt et la route citent les gardes et le retour sans limite de 24 h", () => {
    const deposit = readFileSync(new URL("./email-card-deposit-run.ts", import.meta.url), "utf8");
    const route = readFileSync(new URL("../../app/api/admin/email-ingest/[id]/route.ts", import.meta.url), "utf8");
    const inverse = readFileSync(new URL("./email-inverse.ts", import.meta.url), "utf8");
    assert.match(deposit, /guardServiceParty/);
    assert.match(deposit, /hasWave1Mark/);
    assert.match(route, /action === "revenir"/);
    assert.match(route, /cancel_item/);
    assert.equal(inverse.includes("24"), false);
    assert.equal(inverse.includes("appliedSinceIso"), false);
  });
});
