import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CarnetItinerary } from "../../components/account/CarnetItinerary";
import type { CrmBookingItem } from "./types";
import type { PublicBooking } from "./public-booking";
import { flightPnrRows, locatorTokens, pnrRowsCoverReference } from "./flight-pnr";

function item(
  partial: Pick<CrmBookingItem, "id" | "kind" | "title"> &
    Partial<Pick<CrmBookingItem, "start_at" | "end_at" | "confirmation_ref" | "details" | "amount">>
): CrmBookingItem {
  return {
    id: partial.id,
    booking_id: "b1",
    kind: partial.kind,
    title: partial.title,
    supplier: null,
    confirmation_ref: partial.confirmation_ref ?? null,
    start_at: partial.start_at ?? "2026-12-18T10:30:00",
    end_at: partial.end_at ?? "2026-12-18T16:45:00",
    amount: partial.amount ?? 420,
    include_in_ledger: true,
    sort_order: 0,
    details: partial.details ?? {},
    visible_to_client: true,
    source_document_id: null,
    created_at: "",
    updated_at: "",
  };
}

const booking = {
  id: "b1",
  reference: "TB-2026-0351",
  title: "Bangkok",
  destination: "Bangkok",
  start_date: "2026-12-18",
  end_date: "2026-12-20",
  currency: "EUR",
  status: "confirmed",
  cover_image_path: null,
  cover_credit: null,
  notes_client: null,
  prices_visible: true,
  visible_to_client: true,
  offer_chauffeur: false,
  offer_greeter: false,
  offer_checkin: false,
  offer_visa: false,
  updated_at: "2026-12-01T12:00:00.000Z",
} as PublicBooking;

test("les codes se lisent dans un champ, vides compris", () => {
  assert.deepEqual(locatorTokens("xtk5w3"), ["XTK5W3"]);
  assert.deepEqual(locatorTokens("zzfu5b / zzeuc8"), ["ZZFU5B", "ZZEUC8"]);
  assert.deepEqual(locatorTokens("ZZFU5B;ZZEUC8"), ["ZZFU5B", "ZZEUC8"]);
  assert.deepEqual(locatorTokens("14028540"), ["14028540"]);
  assert.deepEqual(locatorTokens("TG 933"), []);
  assert.deepEqual(locatorTokens(""), []);
  assert.deepEqual(locatorTokens(null), []);
});

test("une carte vol sans PNR n’en invente pas", () => {
  assert.deepEqual(
    flightPnrRows({ kind: "flight", confirmation_ref: null, details: { flight_number: "TG 933" } }),
    []
  );
  assert.deepEqual(flightPnrRows({ kind: "hotel", confirmation_ref: "XTK5W3", details: {} }), []);
});

test("la référence du dossier et le PNR compagnie ne s’affichent qu’une fois", () => {
  assert.deepEqual(
    flightPnrRows({ kind: "flight", confirmation_ref: "xtk5w3", details: { pnr: "XTK5W3" } }),
    [{ code: "XTK5W3", label: null }]
  );
  assert.deepEqual(
    flightPnrRows({ kind: "flight", confirmation_ref: null, details: { pnr: "KDP4AS" } }),
    [{ code: "KDP4AS", label: null }]
  );
  assert.deepEqual(
    flightPnrRows({ kind: "flight", confirmation_ref: "ZU5TCO", details: { pnr: "KDP4AS" } }),
    [
      { code: "ZU5TCO", label: null },
      { code: "KDP4AS", label: null },
    ]
  );
});

test("plusieurs PNR : passager ou trajet, pas le numéro de vol", () => {
  assert.deepEqual(
    flightPnrRows({
      kind: "flight",
      confirmation_ref: "XTK5W3",
      details: {
        flight_number: "TG 933",
        passengers: [
          { first_name: "Camille", last_name: "Durand", pnr: "XTK5W3" },
          { first_name: "Léa", last_name: "Durand", pnr: "ZZEUC8" },
        ],
      },
    }),
    [
      { code: "XTK5W3", label: "Camille Durand" },
      { code: "ZZEUC8", label: "Léa Durand" },
    ]
  );
  assert.deepEqual(
    flightPnrRows({
      kind: "flight",
      confirmation_ref: "XTK5W3",
      details: {
        segments: [
          { from: "BKK", to: "CDG", pnr: "XTK5W3" },
          { city_from: "Paris", city_to: "Nice", pnr: "OTHER1" },
        ],
      },
    }),
    [
      { code: "XTK5W3", label: "BKK → CDG" },
      { code: "OTHER1", label: "Paris → Nice" },
    ]
  );
  const rows = flightPnrRows({ kind: "flight", confirmation_ref: "XTK5W3", details: {} });
  assert.equal(pnrRowsCoverReference({ confirmation_ref: "XTK5W3" }, rows), true);
  assert.equal(pnrRowsCoverReference({ confirmation_ref: "voir billet" }, []), false);
});

function card(partial: Parameters<typeof item>[0]) {
  return renderToStaticMarkup(
    createElement(CarnetItinerary, {
      booking,
      docs: [],
      items: [item(partial)],
    })
  );
}

test("la carte vol client montre le PNR en tête, et rien s’il est vide", () => {
  const withPnr = card({
    id: "tg",
    kind: "flight",
    title: "Bangkok → Paris",
    confirmation_ref: "XTK5W3",
    details: {
      airline: "Thai Airways",
      flight_number: "TG 933",
      from: "BKK",
      to: "CDG",
      city_from: "Bangkok",
      city_to: "Paris",
      cabin: "Économique",
      pnr: "XTK5W3",
      passengers: [{ first_name: "Camille", last_name: "Durand", ticket_number: "2171234567890" }],
    },
  });
  assert.match(withPnr, /data-pnr="XTK5W3"/);
  assert.match(withPnr, />PNR</);
  assert.match(withPnr, /ui-monospace/);
  assert.match(withPnr, /letter-spacing:0\.18em/);
  assert.match(withPnr, /Copier le PNR XTK5W3/);
  assert.match(withPnr, /Bangkok → Paris/);
  assert.equal(withPnr.includes("Réf. XTK5W3"), false);
  assert.equal(withPnr.includes("Réf."), false);
  assert.equal(withPnr.includes("IATA"), false);
  assert.equal(withPnr.includes("APST"), false);
  const pnrAt = withPnr.indexOf('data-pnr="XTK5W3"');
  const titleAt = withPnr.indexOf("Bangkok → Paris");
  assert.ok(pnrAt >= 0 && titleAt > pnrAt);

  const without = card({
    id: "nu",
    kind: "flight",
    title: "Bangkok → Paris",
    confirmation_ref: null,
    details: { flight_number: "TG 933", from: "BKK", to: "CDG", city_from: "Bangkok", city_to: "Paris" },
  });
  assert.equal(without.includes("data-pnr"), false);
  assert.equal(without.includes(">PNR<"), false);
  assert.equal(without.includes("Copier"), false);
  assert.match(without, /Bangkok → Paris/);
  assert.equal(without.includes("IATA"), false);
  assert.equal(without.includes("APST"), false);
});

test("deux PNR sur la même carte restent lisibles", () => {
  const html = card({
    id: "deux",
    kind: "flight",
    title: "Bangkok → Paris",
    confirmation_ref: "XTK5W3",
    details: {
      from: "BKK",
      to: "CDG",
      city_from: "Bangkok",
      city_to: "Paris",
      passengers: [
        { first_name: "Camille", last_name: "Durand", pnr: "XTK5W3" },
        { first_name: "Léa", last_name: "Durand", pnr: "ZZEUC8" },
      ],
    },
  });
  assert.match(html, /data-pnr="XTK5W3"/);
  assert.match(html, /data-pnr="ZZEUC8"/);
  assert.match(html, /Camille Durand/);
  assert.match(html, /Léa Durand/);
  assert.equal((html.match(/Copier le PNR/g) || []).length, 2);
});
