import assert from "node:assert/strict";
import { test } from "node:test";
import { flightDepartureInstant } from "./airport-time";
import { FLIGHT_TICKET_LEAD_MS, planFlightTicketSends } from "./flight-ticket-send";

const CARD = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  title: "Paris → Tel Aviv",
  supplier: "Air France",
  startAt: "2026-12-21 10:00:00+00",
  visible: true,
  hidden: false,
  cancelled: false,
  details: { from: "CDG", to: "TLV", flight_number: "AF 1620" },
};

const DOC = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
  itemId: CARD.id,
  kind: "billet",
  fileName: "billet.pdf",
  mime: "application/pdf",
  retired: false,
};

const PASS = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
  itemId: CARD.id,
  kind: "carte d'embarquement",
  fileName: "BFE59D_VB6398_CUN_ACA.pdf",
  mime: "application/pdf",
  retired: false,
};

test("le billet d’avion part dans les 24 h avant le départ, pas avant", () => {
  const instant = flightDepartureInstant(CARD.startAt, CARD.details)?.getTime() || 0;
  assert.equal(FLIGHT_TICKET_LEAD_MS, 24 * 60 * 60 * 1000);
  const due = planFlightTicketSends({
    now: instant - 23 * 60 * 60 * 1000,
    bookingVisible: true,
    customerReady: true,
    cards: [CARD],
    documents: [DOC],
  });
  assert.equal(due.length, 1);
  assert.equal(due[0]?.flight, "AF 1620");
  assert.equal(
    planFlightTicketSends({
      now: instant - 25 * 60 * 60 * 1000,
      bookingVisible: true,
      customerReady: true,
      cards: [CARD],
      documents: [DOC],
    }).length,
    0
  );
});

test("une carte d’embarquement n’est pas renvoyée comme billet d’avion", () => {
  const instant = flightDepartureInstant(CARD.startAt, CARD.details)?.getTime() || 0;
  const sends = planFlightTicketSends({
    now: instant - 23 * 60 * 60 * 1000,
    bookingVisible: true,
    customerReady: true,
    cards: [{ ...CARD, details: { ...CARD.details, flight_number: "VB 6398" } }],
    documents: [PASS],
  });
  assert.equal(sends.length, 0);
});
