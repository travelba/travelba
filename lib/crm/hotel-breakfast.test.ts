import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BREAKFAST_EXCLUDED_LABEL,
  BREAKFAST_INCLUDED_LABEL,
  applyHotelBreakfastChoice,
  normalizeHotelBreakfastDetails,
  resolveHotelBreakfastStatus,
} from "./hotel-breakfast";
import { hotelStayFacts } from "./hotel-gallery";

function hotel(details: Record<string, unknown>) {
  return { kind: "hotel", details };
}

describe("statut petit-déjeuner hôtel", () => {
  it("lit BB, Bed and Breakfast et Petit-déjeuner inclus", () => {
    for (const board of ["BB", "Saver BB", "Bed & Breakfast", "Breakfast", "Petit-déjeuner", "Petit déjeuner inclus"]) {
      const status = resolveHotelBreakfastStatus(hotel({ board }));
      assert.equal(status.included, true, board);
      assert.equal(status.label, BREAKFAST_INCLUDED_LABEL);
    }
  });

  it("lit Room Only, chambre seule et petit-déjeuner exclu", () => {
    for (const board of [
      "RO",
      "Room Only",
      "Chambre seule",
      "Hébergement seul",
      "Sans petit déjeuner",
      "Petit déjeuner non inclus",
      "Breakfast not included",
      "Logement seul",
      "Sans repas",
    ]) {
      const status = resolveHotelBreakfastStatus(hotel({ board }));
      assert.equal(status.included, false, board);
      assert.equal(status.label, BREAKFAST_EXCLUDED_LABEL);
    }
  });

  it("demi-pension, pension complète et tout inclus gardent le régime", () => {
    const half = resolveHotelBreakfastStatus(hotel({ board: "Demi-pension" }));
    assert.equal(half.included, true);
    assert.equal(half.pensionLine, "Demi-pension");
    assert.equal(half.face, "Demi-pension · Petit déjeuner inclus");

    const full = resolveHotelBreakfastStatus(hotel({ board: "Half Board" }));
    assert.equal(full.face, "Half Board · Petit déjeuner inclus");

    const all = resolveHotelBreakfastStatus(hotel({ board: "All Inclusive" }));
    assert.equal(all.included, true);
    assert.equal(all.pensionLine, "All Inclusive");

    const french = resolveHotelBreakfastStatus(hotel({ board: "Pension complète" }));
    assert.equal(french.face, "Pension complète · Petit déjeuner inclus");
  });

  it("un avantage Little Emperors Daily breakfast compte, un crédit non", () => {
    const daily = resolveHotelBreakfastStatus(
      hotel({ included: ["Daily breakfast for two guests", "USD 100 hotel credit"] })
    );
    assert.equal(daily.included, true);
    assert.equal(daily.label, BREAKFAST_INCLUDED_LABEL);

    const offered = resolveHotelBreakfastStatus(hotel({ included: ["Petit déjeuner offert"] }));
    assert.equal(offered.included, true);

    const credit = resolveHotelBreakfastStatus(
      hotel({ included: ["Crédit petit-déjeuner quotidien pour 2 personnes"] })
    );
    assert.equal(credit.included, false);
    assert.equal(credit.stated, false);
  });

  it("lit le régime chambre par chambre, et le champ vide", () => {
    const rooms = resolveHotelBreakfastStatus(
      hotel({
        rooms: [{ room: "Deluxe", board: "Petit-déjeuner inclus" }, { room: "Suite", regime: "BB" }],
      })
    );
    assert.equal(rooms.included, true);

    const mixedHint = resolveHotelBreakfastStatus(
      hotel({ rooms: [{ room: "Standard", board: "Chambre seule (sans petit-déjeuner)" }] })
    );
    assert.equal(mixedHint.included, false);

    const empty = resolveHotelBreakfastStatus(hotel({ hotel_name: "Maison" }));
    assert.equal(empty.included, false);
    assert.equal(empty.label, BREAKFAST_EXCLUDED_LABEL);
    assert.equal(empty.stated, false);
    assert.equal(empty.face, BREAKFAST_EXCLUDED_LABEL);
  });

  it("n’affiche pas deux fois Petit déjeuner inclus", () => {
    const status = resolveHotelBreakfastStatus(hotel({ board: "Petit-déjeuner inclus" }));
    assert.equal(status.face, BREAKFAST_INCLUDED_LABEL);
    assert.equal(status.pensionLine, "");
    assert.equal(status.face.includes("Petit déjeuner inclus · Petit déjeuner inclus"), false);

    const facts = hotelStayFacts({
      kind: "hotel",
      start_at: "2026-11-02",
      end_at: "2026-11-05",
      details: { hotel_name: "Maison", board: "Petit-déjeuner inclus" },
    });
    const breakfast = facts.filter((row) => "value" in row && row.value === BREAKFAST_INCLUDED_LABEL);
    assert.equal(breakfast.length, 1);
    assert.equal(facts.some((row) => row.label === "Pension"), false);
  });

  it("un nom de tarif sans repas lit les avantages, sans écraser le tarif", () => {
    const status = resolveHotelBreakfastStatus(
      hotel({ board: "Virtuoso", included: ["Petit-déjeuner quotidien pour deux personnes"] })
    );
    assert.equal(status.included, true);
    assert.equal(status.pensionLine, "Virtuoso");
    assert.equal(status.face, "Virtuoso · Petit déjeuner inclus");
  });

  it("normalise board depuis les avantages, sans inventer un régime absent", () => {
    const filled = normalizeHotelBreakfastDetails({
      included: ["Daily breakfast for two guests"],
    });
    assert.equal(filled.board, "Petit-déjeuner inclus");

    const silent = normalizeHotelBreakfastDetails({ hotel_name: "Maison" });
    assert.equal(silent.board, undefined);

    const kept = normalizeHotelBreakfastDetails({ board: "Demi-pension" });
    assert.equal(kept.board, "Demi-pension");
  });

  it("le formulaire pose inclus ou non inclus", () => {
    const on = applyHotelBreakfastChoice({ board: "Virtuoso" }, true);
    assert.equal(on.board, "Petit-déjeuner inclus");
    const off = applyHotelBreakfastChoice({ board: "Petit-déjeuner inclus" }, false);
    assert.equal(off.board, BREAKFAST_EXCLUDED_LABEL);
    const keep = applyHotelBreakfastChoice({ board: "Demi-pension" }, true);
    assert.equal(keep.board, "Demi-pension");
  });
});
