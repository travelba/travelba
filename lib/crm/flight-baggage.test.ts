import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyMcpFlightBaggage,
  CHECKED_BAG_EXCLUDED,
  CHECKED_BAG_INCLUDED,
  checkedBagMention,
  flightBaggageView,
  parseBaggageText,
  passengerBaggageFromConfirmation,
  writeFlightBaggage,
} from "./flight-baggage";

const mixed = {
  passengers: [
    {
      first_name: "Alex",
      last_name: "Martin",
      baggage: "1 valise 20 kg + 1 bagage cabine 10 kg + 1 bagage sous le siège",
    },
    { first_name: "Camille", last_name: "Martin", baggage: "1 valise 20 kg + 1 bagage sous le siège" },
    { first_name: "Noa", last_name: "Martin", baggage: "1 bagage sous le siège" },
  ],
};

describe("franchise bagage", () => {
  it("ne montre rien quand aucun bagage n’est renseigné", () => {
    assert.equal(flightBaggageView({}), null);
    assert.equal(flightBaggageView({ baggage: "" }), null);
    assert.equal(flightBaggageView({ baggage: "0 bagage" }), null);
    assert.equal(flightBaggageView({ passengers: [{ first_name: "Alex", last_name: "Martin" }] }), null);
    assert.equal(flightBaggageView({ baggage: "1PC" })?.passagers.length, 0);
  });

  it("lit les codes Amadeus sans inventer un poids", () => {
    assert.deepEqual(parseBaggageText("2PC"), [{ type: "soute", quantite: 2, poids_kg: null, dimensions: null }]);
    assert.deepEqual(parseBaggageText("23K"), [{ type: "soute", quantite: 1, poids_kg: 23, dimensions: null }]);
    const view = flightBaggageView({ baggage: "1PC" });
    assert.equal(view?.resume, "Par passager : 1 valise en soute");
    assert.doesNotMatch(view?.resume || "", /0 bagage/);
  });

  it("ne prend pas le poids pour une quantité", () => {
    assert.deepEqual(parseBaggageText("Valise 20 kg"), [
      { type: "soute", quantite: 1, poids_kg: 20, dimensions: null },
    ]);
    assert.deepEqual(parseBaggageText("bagage cabine 10 kg"), [
      { type: "cabine", quantite: 1, poids_kg: 10, dimensions: null },
    ]);
    const view = flightBaggageView({
      baggage: "Valise 20 kg : Alex, Camille ; bagage cabine 10 kg : Alex ; bagage sous le siège : tous",
      passengers: [
        { first_name: "Alex", last_name: "Martin" },
        { first_name: "Camille", last_name: "Martin" },
        { first_name: "Louis", last_name: "Martin" },
      ],
    });
    assert.equal(view?.pieces.find((piece) => piece.type === "soute")?.quantite, 2);
    assert.equal(view?.pieces.find((piece) => piece.type === "cabine")?.quantite, 1);
    assert.doesNotMatch(view?.resume || "", /20 valises/);
    assert.doesNotMatch(view?.resume || "", /10 bagages cabine/);
  });

  it("additionne une franchise différente selon le passager", () => {
    const view = flightBaggageView(mixed);
    assert.equal(view?.parPassager, false);
    assert.equal(view?.resume, "2 valises en soute (20 kg) · 1 bagage cabine (10 kg) · 3 sacs sous le siège");
    assert.equal(view?.passagers.length, 3);
    assert.match(view?.passagers[0]?.ligne || "", /valise en soute \(20 kg\)/);
    assert.match(view?.passagers[0]?.ligne || "", /bagage cabine \(10 kg\)/);
    assert.equal(view?.passagers[2]?.ligne, "1 sac sous le siège");
    assert.deepEqual(
      view?.passagers[2]?.statuts.map((row) => `${row.type}:${row.libelle}`),
      ["soute:", "cabine:", "sous_siege:Inclus"]
    );
    assert.equal(view?.passagers[0]?.statuts.find((row) => row.type === "cabine")?.libelle, "Inclus · 10 kg");
  });

  it("dit la franchise par passager quand elle est la même pour tous", () => {
    const view = flightBaggageView({
      passengers: [
        { first_name: "Alex", last_name: "Martin", baggage: "23K" },
        { first_name: "Camille", last_name: "Martin", baggage: "23K" },
      ],
    });
    assert.equal(view?.parPassager, true);
    assert.equal(view?.resume, "Par passager : 1 valise en soute (23 kg)");
  });

  it("relit la confirmation où chaque passager a sa ligne", () => {
    const text = [
      "Passagers et services :",
      "- Alex Martin : siège 12A ; 1 bagage à main sous le siège (max 40x30x20 cm) ; 1 valise enregistrée 20 kg ; 1 bagage compartiment supérieur (max 10 kg et 55x40x20 cm)",
      "- Camille Martin : siège 12B ; 1 bagage à main sous le siège ; 1 valise enregistrée 20 kg",
      "- Noa Martin : siège 12C ; 1 bagage à main sous le siège",
    ].join("\n");
    const rows = passengerBaggageFromConfirmation(text);
    assert.equal(rows.length, 3);
    assert.equal(rows[0]?.pieces.some((piece) => piece.type === "cabine" && piece.poids_kg === 10), true);
    assert.equal(rows[0]?.pieces.some((piece) => piece.type === "sous_siege" && piece.dimensions === "40 × 30 × 20 cm"), true);
    assert.equal(rows[2]?.pieces.length, 1);
    const view = flightBaggageView(
      writeFlightBaggage(
        {
          passengers: rows.map((row) => {
            const [first, ...rest] = row.nom.split(" ");
            return { first_name: first, last_name: rest.join(" ") };
          }),
        },
        { passengers: rows }
      )
    );
    assert.equal(view?.resume, "2 valises en soute (20 kg) · 1 bagage cabine (10 kg) · 3 sacs sous le siège");
    assert.equal(
      flightBaggageView({
        passengers: [
          { first_name: "Alex", last_name: "Martin", baggage: "1 sac sous le siège, 40 × 30 × 20 cm" },
          { first_name: "Noa", last_name: "Martin", baggage: "1 sac sous le siège" },
        ],
      })?.pieces.find((piece) => piece.type === "sous_siege")?.quantite,
      2
    );
  });

  it("dit la soute voyageur par voyageur, sinon celle du vol", () => {
    const mixed = {
      passengers: [
        { first_name: "Alex", last_name: "Martin", baggage: "1 valise 20 kg + 1 sac sous le siège" },
        { first_name: "Louis", last_name: "Martin", baggage: "1 sac sous le siège" },
      ],
    };
    assert.equal(checkedBagMention(mixed, "Alex Martin"), CHECKED_BAG_INCLUDED);
    assert.equal(checkedBagMention(mixed, "Louis Martin"), null);
    assert.equal(checkedBagMention({ baggage: "1PC" }, "Alex Martin"), CHECKED_BAG_INCLUDED);
    assert.equal(checkedBagMention({ baggage: "0 bagage" }, "Alex Martin"), CHECKED_BAG_EXCLUDED);
    assert.equal(checkedBagMention({ baggage: "0PC" }, "Alex Martin"), CHECKED_BAG_EXCLUDED);
    assert.equal(checkedBagMention({ baggage: "bagage en soute non inclus" }, "Alex Martin"), CHECKED_BAG_EXCLUDED);
    assert.equal(checkedBagMention({ passengers: [{ first_name: "Alex", last_name: "Martin" }] }, "Alex Martin"), null);
    assert.equal(
      checkedBagMention(
        {
          baggage: "Valise 20 kg : Alex ; bagage sous le siège : tous",
          passengers: [
            { first_name: "Alex", last_name: "Martin" },
            { first_name: "Louis", last_name: "Martin" },
          ],
        },
        "Louis Martin"
      ),
      null
    );
  });

  it("n’affiche pas la soute quand seule la cabine est connue", () => {
    const kl = {
      baggage: "Par passager : 2 bagages cabine",
      baggage_allowance: {
        passengers: [{ nom: "Alex Martin", pieces: [{ type: "cabine", quantite: 2, poids_kg: null, dimensions: null }] }],
      },
      passengers: [{ first_name: "Alex", last_name: "Martin", baggage: "2 bagages cabine" }],
    };
    assert.equal(flightBaggageView(kl)?.resume, "Par passager : 2 bagages cabine");
    assert.equal(checkedBagMention(kl, "Alex Martin"), null);
    assert.equal(checkedBagMention({ baggage: "2 bagages cabine" }, "Alex Martin"), null);
    assert.doesNotMatch(flightBaggageView(kl)?.resume || "", /soute|non inclus|0 bagage/i);
  });

  it("ne colle pas le poids cabine sur la valise en soute", () => {
    const af = "1 Petit sac, +1 Bagages à main max. * 12KG total*, 1 Bagage enregistré max. * 158 CM 23KG chacun*";
    const pieces = parseBaggageText(af);
    assert.equal(pieces.find((piece) => piece.type === "soute")?.poids_kg, 23);
    assert.equal(pieces.some((piece) => piece.type === "soute" && piece.poids_kg === 12), false);
    assert.equal(pieces.find((piece) => piece.type === "sous_siege")?.poids_kg, null);
    assert.equal(flightBaggageView({ baggage: af })?.resume.includes("12 kg"), false);
    assert.match(flightBaggageView({ baggage: af })?.resume || "", /valise en soute \(23 kg\)/);
    assert.deepEqual(parseBaggageText("1 valise en soute"), [
      { type: "soute", quantite: 1, poids_kg: null, dimensions: null },
    ]);
    assert.deepEqual(parseBaggageText("1PC"), [{ type: "soute", quantite: 1, poids_kg: null, dimensions: null }]);
  });

  it("ne transforme pas un bagage à main ambigu en bagage cabine", () => {
    assert.deepEqual(parseBaggageText("1 bagage à main"), []);
    assert.deepEqual(parseBaggageText("hand baggage"), []);
    assert.deepEqual(parseBaggageText("hand luggage"), []);
    assert.equal(flightBaggageView({ baggage: "1 bagage à main" }), null);
    assert.equal(flightBaggageView({ baggage: "No baggage assigned" }), null);
    assert.equal(flightBaggageView({ confirmation_ref: "SB1SUV", baggage: "1 bagage à main" }), null);
    assert.equal(flightBaggageView({ baggage: "1 bagage à main", passengers: [{ first_name: "Lea", last_name: "Martin", baggage: "1 bagage à main" }] }), null);
    const viva = flightBaggageView({ baggage: "1 bagage à main" });
    assert.equal(viva, null);
    assert.doesNotMatch(JSON.stringify(viva), /cabine/);
  });

  it("garde le sac sous le siège Transavia Basic et la cabine seulement avec une preuve", () => {
    assert.deepEqual(parseBaggageText("1 bagage à main 40 × 30 × 20 cm"), [
      { type: "sous_siege", quantite: 1, poids_kg: null, dimensions: "40 × 30 × 20 cm" },
    ]);
    assert.equal(
      flightBaggageView({ baggage: "1 bagage à main 40 × 30 × 20 cm" })?.resume,
      "1 sac sous le siège, 40 × 30 × 20 cm"
    );
    assert.deepEqual(parseBaggageText("bagage cabine 10 kg"), [
      { type: "cabine", quantite: 1, poids_kg: 10, dimensions: null },
    ]);
    assert.deepEqual(parseBaggageText("1 bagage cabine 12 kg"), [
      { type: "cabine", quantite: 1, poids_kg: 12, dimensions: null },
    ]);
    assert.deepEqual(parseBaggageText("1 carry-on 55x40x25"), [
      { type: "cabine", quantite: 1, poids_kg: null, dimensions: "55 × 40 × 25 cm" },
    ]);
    assert.deepEqual(parseBaggageText("1 trolley 56 × 45 × 25 cm"), [
      { type: "cabine", quantite: 1, poids_kg: null, dimensions: "56 × 45 × 25 cm" },
    ]);
    assert.deepEqual(parseBaggageText("1 bagage à main 55 × 40 × 25 cm"), [
      { type: "cabine", quantite: 1, poids_kg: null, dimensions: "55 × 40 × 25 cm" },
    ]);
    const mixed = parseBaggageText("3 valises en soute de 20 kg, 1 bagage cabine de 10 kg, 1 sac sous le siège");
    assert.equal(mixed.find((piece) => piece.type === "soute")?.quantite, 3);
    assert.equal(mixed.find((piece) => piece.type === "cabine")?.poids_kg, 10);
    assert.equal(mixed.find((piece) => piece.type === "sous_siege")?.quantite, 1);
    assert.deepEqual(parseBaggageText("1 bagage cabine 10 kg, 55 × 40 × 25 cm"), [
      { type: "cabine", quantite: 1, poids_kg: 10, dimensions: "55 × 40 × 25 cm" },
    ]);
  });

  it("enregistre la franchise MCP et la retire", () => {
    const details = applyMcpFlightBaggage(
      { passengers: [{ first_name: "Alex", last_name: "Martin" }] },
      {
        bagages_passagers: [
          {
            nom: "Alex Martin",
            bagages: [
              { type: "soute", quantite: 1, poids_kg: 20 },
              { type: "cabine", quantite: 1, poids_kg: 10, dimensions: "55x40x20" },
            ],
          },
        ],
      }
    );
    const view = flightBaggageView(details);
    assert.match(view?.resume || "", /valise en soute \(20 kg\)/);
    assert.match(view?.passagers[0]?.ligne || "", /55 × 40 × 20 cm/);
    const cleared = applyMcpFlightBaggage(details, { bagages: null });
    assert.equal(flightBaggageView(cleared), null);
    assert.equal(cleared.baggage, undefined);
  });
});
