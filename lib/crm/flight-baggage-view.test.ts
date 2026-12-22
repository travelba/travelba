import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CarnetItinerary } from "@/components/account/CarnetItinerary";
import type { CrmBookingItem } from "./types";
import type { PublicBooking } from "./public-booking";

const booking = {
  id: "b1",
  reference: "TB-EXEMPLE",
  title: "Ibiza",
  destination: "Ibiza",
  start_date: "2026-12-25",
  end_date: "2027-01-03",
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
  updated_at: "2026-12-01T00:00:00.000Z",
} as PublicBooking;

function flight(details: Record<string, unknown>): CrmBookingItem {
  return {
    id: "vol",
    booking_id: "b1",
    kind: "flight",
    title: "Paris → Ibiza",
    supplier: "Vueling",
    confirmation_ref: "AB12CD",
    start_at: "2026-12-25T17:35:00",
    end_at: "2026-12-25T19:40:00",
    amount: null,
    include_in_ledger: false,
    sort_order: 0,
    details,
    visible_to_client: true,
    source_document_id: null,
    lifecycle: "active",
    created_at: "",
    updated_at: "",
  };
}

test("la carte vol client montre le total et le détail par passager", () => {
  const html = renderToStaticMarkup(
    createElement(CarnetItinerary, {
      booking,
      docs: [],
      items: [
        flight({
          airline: "Vueling",
          flight_number: "VY3563",
          from: "ORY",
          to: "IBZ",
          city_from: "Paris",
          city_to: "Ibiza",
          passengers: [
            { first_name: "Alex", last_name: "Martin", baggage: "1 valise 20 kg + 1 bagage cabine 10 kg + 1 sac sous le siège" },
            { first_name: "Camille", last_name: "Martin", baggage: "1 valise 20 kg + 1 sac sous le siège" },
            { first_name: "Nora", last_name: "Benali", baggage: "1 valise 20 kg + 1 sac sous le siège" },
            { first_name: "Louis", last_name: "Martin", baggage: "1 sac sous le siège" },
            { first_name: "Adam", last_name: "Martin", baggage: "1 sac sous le siège" },
          ],
        }),
      ],
    })
  );
  assert.match(html, /3 valises en soute \(20 kg\)/);
  assert.match(html, /1 bagage cabine \(10 kg\)/);
  assert.match(html, /5 sacs sous le siège/);
  assert.match(html, /Bagages/);
  assert.match(html, /Alex Martin/);
  assert.match(html, /Adam Martin/);
  assert.match(html, /Non inclus/);
  assert.match(html, /Inclus · 20 kg/);
  assert.match(html, /Inclus · 10 kg/);
  assert.doesNotMatch(html, /0 bagage/);
});

test("une carte vol sans bagage n’invente aucune franchise", () => {
  const html = renderToStaticMarkup(
    createElement(CarnetItinerary, {
      booking,
      docs: [],
      items: [flight({ airline: "Vueling", flight_number: "VY3563", from: "ORY", to: "IBZ", city_from: "Paris", city_to: "Ibiza" })],
    })
  );
  assert.doesNotMatch(html, /data-bagages/);
  assert.doesNotMatch(html, /0 bagage/);
  assert.doesNotMatch(html, /Non inclus/);
});
