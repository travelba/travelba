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

function renderFlight(details: Record<string, unknown>) {
  return renderToStaticMarkup(
    createElement(CarnetItinerary, {
      booking,
      docs: [],
      items: [flight(details)],
    })
  );
}

test("la carte vol client dit la soute sous chaque voyageur, sans total en bas", () => {
  const html = renderFlight({
    airline: "Vueling",
    flight_number: "VY3563",
    from: "ORY",
    to: "IBZ",
    city_from: "Paris",
    city_to: "Ibiza",
    baggage: "Valise 20 kg : Alex, Camille, Nora ; bagage cabine 10 kg : Alex ; bagage sous le siège : tous",
    passengers: [
      {
        first_name: "Alex",
        last_name: "Martin",
        seat: "30B",
        baggage: "1 valise 20 kg + 1 bagage cabine 10 kg + 1 sac sous le siège",
      },
      { first_name: "Camille", last_name: "Martin", seat: "30D", baggage: "1 valise 20 kg + 1 sac sous le siège" },
      { first_name: "Nora", last_name: "Benali", seat: "30E", baggage: "1 valise 20 kg + 1 sac sous le siège" },
      { first_name: "Louis", last_name: "Martin", seat: "30A", baggage: "1 sac sous le siège" },
      { first_name: "Adam", last_name: "Martin", seat: "30C", baggage: "1 sac sous le siège" },
    ],
  });
  assert.match(html, /Alex Martin/);
  assert.match(html, /30B/);
  assert.match(html, /Bagage soute inclus/);
  assert.equal((html.match(/Bagage soute inclus/g) || []).length, 3);
  assert.doesNotMatch(html, /Bagage soute non inclus/);
  assert.match(html, /\+1/);
  assert.match(html, /Adam Martin/);
  assert.doesNotMatch(html, /valises en soute/);
  assert.doesNotMatch(html, /bagages? cabine/);
  assert.doesNotMatch(html, /sacs? sous le siège/);
  assert.doesNotMatch(html, /data-bagages/);
  assert.doesNotMatch(html, /0 bagage/);
});

test("la franchise du vol s’applique à chaque voyageur quand elle est commune", () => {
  const html = renderFlight({
    airline: "Air France",
    flight_number: "AF1234",
    from: "CDG",
    to: "NCE",
    city_from: "Paris",
    city_to: "Nice",
    baggage: "1PC",
    passengers: [
      { first_name: "Alex", last_name: "Martin", seat: "12A" },
      { first_name: "Camille", last_name: "Martin", seat: "12B" },
    ],
  });
  assert.equal((html.match(/Bagage soute inclus/g) || []).length, 2);
  assert.doesNotMatch(html, /Bagage soute non inclus/);
  assert.doesNotMatch(html, /valise en soute/);
});

test("deux bagages cabine n’inventent pas une soute non incluse", () => {
  const html = renderFlight({
    airline: "KLM",
    flight_number: "KL686",
    from: "MEX",
    to: "AMS",
    city_from: "Mexico",
    city_to: "Amsterdam",
    baggage: "Par passager : 2 bagages cabine",
    passengers: [{ first_name: "Alex", last_name: "Martin", seat: "12A", baggage: "2 bagages cabine" }],
  });
  assert.match(html, /Alex Martin/);
  assert.doesNotMatch(html, /Bagage soute/);
  assert.doesNotMatch(html, /non inclus/i);
  assert.doesNotMatch(html, /Sans bagage/);
  assert.doesNotMatch(html, /0 bagage/);
});

test("une preuve négative explicite autorise la mention soute non incluse", () => {
  const html = renderFlight({
    airline: "Transavia",
    flight_number: "TO1001",
    from: "ORY",
    to: "TLV",
    city_from: "Paris",
    city_to: "Tel Aviv",
    baggage: "0PC",
    passengers: [{ first_name: "Alex", last_name: "Martin", seat: "12A" }],
  });
  assert.match(html, /Bagage soute non inclus/);
});

test("une carte vol sans bagage n’invente aucune franchise", () => {
  const html = renderFlight({
    airline: "Vueling",
    flight_number: "VY3563",
    from: "ORY",
    to: "IBZ",
    city_from: "Paris",
    city_to: "Ibiza",
    passengers: [{ first_name: "Alex", last_name: "Martin", seat: "30B" }],
  });
  assert.match(html, /Alex Martin/);
  assert.doesNotMatch(html, /Bagage soute/);
  assert.doesNotMatch(html, /data-bagages/);
  assert.doesNotMatch(html, /0 bagage/);
  assert.doesNotMatch(html, /Non inclus/);
});

test("un train ne reçoit pas la mention bagage soute", () => {
  const html = renderToStaticMarkup(
    createElement(CarnetItinerary, {
      booking,
      docs: [],
      items: [
        {
          ...flight({}),
          id: "train",
          kind: "rail",
          title: "Paris → Lyon",
          supplier: "SNCF",
          details: {
            passengers: [{ first_name: "Alex", last_name: "Martin", seat: "12", voiture: "3" }],
          },
        },
      ],
    })
  );
  assert.match(html, /Alex Martin/);
  assert.doesNotMatch(html, /Bagage soute/);
});
