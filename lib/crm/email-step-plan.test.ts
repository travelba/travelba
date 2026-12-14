import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planEmailSteps, type StepCard } from "./email-step-plan";

const PASSENGERS = [
  { first_name: "Camille", last_name: "Martin" },
  { first_name: "Louis", last_name: "Martin" },
  { first_name: "Alice", last_name: "Martin" },
  { first_name: "Hugo", last_name: "Martin" },
  { first_name: "Léa", last_name: "Martin" },
];

function flight(partial: Partial<StepCard> & { id: string }): StepCard {
  return {
    kind: "flight",
    title: "Vol",
    confirmation_ref: null,
    start_at: null,
    end_at: null,
    supplier: null,
    amount: null,
    lifecycle: "active",
    details: {},
    ...partial,
  };
}

describe("mise à jour des étapes depuis un mail", () => {
  it("remplit l’étape vide Transavia et ouvre le retour NHN3QN en seconde carte", () => {
    const blank = flight({
      id: "vide",
      title: "Tel Aviv",
      start_at: "2026-04-02",
      end_at: "2026-04-09",
      amount: null,
      details: { to: "TLV", city_to: "Tel Aviv" },
    });
    const preview = planEmailSteps([blank], {
      travelers: PASSENGERS,
      items: [
        {
          kind: "flight",
          title: "Paris → Tel Aviv",
          supplier: "Transavia",
          confirmation_ref: "NHN3QN",
          start_at: "2026-04-02T06:30:00",
          end_at: "2026-04-02T11:40:00",
          amount: 890,
          details: {
            pnr: "NHN3QN",
            flight_number: "TO3458",
            from: "ORY",
            to: "TLV",
            airline: "Transavia",
            document_amount: 890,
          },
        },
        {
          kind: "flight",
          title: "Tel Aviv → Paris",
          supplier: "Transavia",
          confirmation_ref: "NHN3QN",
          start_at: "2026-04-09T12:15:00",
          end_at: "2026-04-09T16:40:00",
          amount: 890,
          details: {
            pnr: "NHN3QN",
            flight_number: "TO3451",
            from: "TLV",
            to: "ORY",
            airline: "Transavia",
            document_amount: 890,
          },
        },
      ],
    });

    assert.equal(preview.etapes.length, 2);
    assert.equal(preview.etapes[0]?.action, "completer");
    assert.equal(preview.etapes[0]?.carte_id, "vide");
    assert.equal(preview.etapes[0]?.confirmation, "NHN3QN");
    assert.equal(preview.etapes[0]?.vol, "TO3458");
    assert.equal(preview.etapes[0]?.trajet, "ORY → TLV");
    assert.equal(preview.etapes[0]?.prix_fournisseur, 890);
    assert.equal(preview.etapes[0]?.prix_vente, 0);
    assert.equal(preview.etapes[0]?.changements.some((row) => row.champ === "prix"), false);
    assert.equal(preview.etapes[0]?.voyageurs.length, 5);
    assert.equal(preview.etapes[1]?.action, "creer");
    assert.equal(preview.etapes[1]?.vol, "TO3451");
    assert.equal(preview.etapes[1]?.prix_vente, 0);
    assert.equal(preview.aller_retour.length, 1);
    assert.equal(preview.aller_retour[0]?.pnr, "NHN3QN");
    assert.deepEqual(preview.aller_retour[0]?.lignes, ["Paris → Tel Aviv", "Tel Aviv → Paris"]);
  });

  it("montre un champ déjà rempli qui diffère, et ne remplit pas un vol qui a déjà un numéro", () => {
    const named = flight({
      id: "af",
      title: "Paris → Rome",
      confirmation_ref: null,
      start_at: "2026-04-02T08:00:00",
      end_at: "2026-04-02T10:00:00",
      supplier: "Air France",
      amount: 400,
      details: { flight_number: "AF1204", from: "CDG", to: "FCO", airline: "Air France" },
    });
    const preview = planEmailSteps([named], {
      travelers: [{ first_name: "Camille", last_name: "Martin" }],
      items: [
        {
          kind: "flight",
          title: "Paris → Tel Aviv",
          supplier: "Transavia",
          confirmation_ref: "NHN3QN",
          start_at: "2026-04-02T06:30:00",
          details: { flight_number: "TO3458", from: "ORY", to: "TLV", airline: "Transavia", document_amount: 200 },
        },
      ],
    });
    assert.equal(preview.etapes.length, 1);
    assert.equal(preview.etapes[0]?.action, "creer");
    assert.equal(preview.etapes[0]?.carte_id, null);
    assert.equal(preview.etapes[0]?.prix_vente, 0);

    const sameDayBlank = flight({
      id: "vide",
      title: "Paris → Rome",
      start_at: "2026-05-01T09:00:00",
      supplier: "Air France",
      amount: 400,
      details: { from: "CDG", to: "FCO" },
    });
    const filled = planEmailSteps([sameDayBlank], {
      travelers: [],
      items: [
        {
          kind: "flight",
          title: "Paris → Tel Aviv",
          supplier: "Transavia",
          confirmation_ref: "NHN3QN",
          start_at: "2026-05-01T06:30:00",
          details: { flight_number: "TO3458", from: "ORY", to: "TLV", airline: "Transavia" },
        },
      ],
    });
    assert.equal(filled.etapes[0]?.action, "completer");
    assert.equal(filled.etapes[0]?.carte_id, "vide");
    assert.equal(filled.etapes[0]?.prix_vente, 400);
    const title = filled.etapes[0]?.changements.find((row) => row.champ === "titre");
    assert.equal(title?.avant, "Paris → Rome");
    assert.equal(title?.apres, "Paris → Tel Aviv");
    assert.equal(filled.etapes[0]?.changements.some((row) => row.champ === "prix"), false);
  });

  it("écarte l’hôtel masqué et complète la location du même jour", () => {
    const existing: StepCard = {
      id: "voiture",
      kind: "car",
      title: "Location",
      supplier: "Europcar",
      confirmation_ref: null,
      start_at: "2027-04-04T10:30:00",
      end_at: "2027-04-11T09:00:00",
      amount: 0,
      lifecycle: "active",
      details: {},
    };
    const preview = planEmailSteps([existing], {
      items: [
        {
          kind: "hotel",
          title: "Hôtel",
          confirmation_ref: "•••",
          start_at: null,
          amount: 337.23,
          details: { document_amount: 337.23 },
        },
        {
          kind: "car",
          title: "Peugeot 3008 ou similaire",
          supplier: "Europcar",
          confirmation_ref: "81899756",
          start_at: "2027-04-04T10:30:00",
          end_at: "2027-04-11T09:00:00",
          amount: null,
          details: { document_amount: 337.23, vehicle: "Peugeot 3008 ou similaire" },
        },
      ],
    });
    assert.equal(preview.etapes.length, 1);
    assert.equal(preview.etapes[0]?.action, "completer");
    assert.equal(preview.etapes[0]?.carte_id, "voiture");
    assert.equal(preview.etapes[0]?.prix_fournisseur, 337.23);
    assert.equal(preview.etapes[0]?.prix_vente, 0);
  });

  it("un mail identique à la carte API rattache les pièces, sans créer d’étape", () => {
    const api: StepCard = {
      id: "api-hotel",
      kind: "hotel",
      title: "Hotel Central Park",
      supplier: "Little Emperors",
      confirmation_ref: "64570SH046795",
      start_at: "2026-11-02",
      end_at: "2026-11-05",
      amount: 1200,
      lifecycle: "active",
      details: {
        hotel_name: "Hotel Central Park",
        source_family: "little_emperors",
        le_hotel_id: 15,
        le_api: true,
        supplier_net: 1200,
        supplier_currency: "EUR",
        rooms: [{ type: "Deluxe King" }],
      },
    };
    const preview = planEmailSteps([api], {
      document_status: "confirmed",
      items: [
        {
          kind: "hotel",
          title: "Hotel Central Park",
          supplier: "Little Emperors",
          confirmation_ref: "64570SH046795",
          start_at: "2026-11-02",
          end_at: "2026-11-05",
          amount: 1200,
          details: {
            hotel_name: "Hotel Central Park",
            source_family: "little_emperors",
            supplier_net: 1200,
            supplier_currency: "EUR",
            rooms: [{ type: "Deluxe King" }],
          },
        },
      ],
    });
    assert.equal(preview.etapes.length, 1);
    assert.equal(preview.etapes[0]?.action, "rattacher");
    assert.equal(preview.etapes[0]?.carte_id, "api-hotel");
    assert.equal(preview.etapes[0]?.changements.length, 0);
  });

  it("ouvre deux cartes pour deux chambres Alpaga", () => {
    const preview = planEmailSteps([], {
      travelers: [{ first_name: "Camille", last_name: "Martin" }],
      items: ["71986SH009279", "71986SH009280"].map((ref) => ({
        kind: "hotel",
        title: "L'Alpaga",
        supplier: "Little Emperors",
        confirmation_ref: ref,
        start_at: "2026-12-13",
        end_at: "2026-12-18",
        amount: null,
        details: { hotel_name: "L'Alpaga", city: "Megève", document_amount: 900 },
      })),
    });
    assert.equal(preview.etapes.length, 2);
    assert.deepEqual(
      preview.etapes.map((step) => step.action),
      ["creer", "creer"]
    );
    assert.deepEqual(
      preview.etapes.map((step) => step.confirmation).sort(),
      ["71986SH009279", "71986SH009280"]
    );
    assert.equal(preview.etapes[0]?.prix_vente, 0);
  });
});
