import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { itemSellingAmount } from "./bookings";
import { planTicketOnExistingCard, TICKET_DUPLICATE_MESSAGE } from "./flight-ticket";
import { findFlightCard, findFlightPnrConflict, markImportedSellingTotal, mergeExtractItems, mergeFlightPassengers } from "./item-match";
import { sumFlightTicketCounts } from "./email-flight-deposit";

const outbound = {
  kind: "flight",
  confirmation_ref: "YZSXWY",
  start_at: "2027-04-04T08:20:00",
  title: "Paris → Nice",
  details: {
    flight_number: "AF7304",
    pnr: "YZSXWY",
    from: "CDG",
    to: "NCE",
    passengers: [
      { first_name: "Lea Nessim", last_name: "Martin" },
      { first_name: "Lea", last_name: "Martin" },
    ],
  },
};

const receipt = {
  kind: "flight",
  confirmation_ref: "ABC123",
  start_at: "2027-04-04T08:20:00",
  details: {
    flight_number: "AF 1001",
    pnr: "ABC123",
    seat: "12A",
    passengers: [{ first_name: "Lea", last_name: "Martin", ticket_number: "0572123456789", seat: "12A" }],
  },
};

describe("même vol, autre PNR", () => {
  it("ne fusionne pas deux PNR différents, même vol et même jour", () => {
    const hit = findFlightCard([outbound], { ...receipt, details: { ...receipt.details, flight_number: "AF 7304" } });
    assert.equal(hit, null);
    const stranger = findFlightCard([outbound], {
      ...receipt,
      details: {
        ...receipt.details,
        flight_number: "AF 7304",
        passengers: [{ first_name: "Noa", last_name: "Durand" }],
      },
    });
    assert.equal(stranger, null);
    const samePnr = findFlightCard([outbound], {
      ...outbound,
      details: {
        ...outbound.details,
        passengers: [{ first_name: "Noa", last_name: "Durand" }],
      },
    });
    assert.equal(samePnr?.confirmation_ref, "YZSXWY");
    const conflict = findFlightPnrConflict([outbound], {
      ...receipt,
      details: { ...receipt.details, flight_number: "AF 7304" },
    });
    assert.equal(conflict?.confirmation_ref, "YZSXWY");
    const mixed = mergeFlightPassengers(
      { pnr: "YZSXWY", passengers: outbound.details.passengers },
      { pnr: "ABC123", passengers: receipt.details.passengers }
    );
    assert.deepEqual(
      mixed.map((row) => row.first_name),
      ["Lea Nessim", "Lea"]
    );
    assert.equal(mixed.some((row) => row.ticket_number === "0572123456789"), false);
  });

  it("ne crée pas une seconde carte et n’écrase pas le PNR", () => {
    const plan = planTicketOnExistingCard(outbound, {
      ...receipt,
      details: { ...receipt.details, flight_number: "AF 7304" },
    });
    assert.equal(plan.alert, true);
    assert.equal(plan.confirmationRef, "YZSXWY");
    assert.equal(plan.details.pnr, "YZSXWY");
    assert.equal(plan.details.ticket_numbers, undefined);
    assert.equal(plan.details.seat, undefined);
    assert.equal((plan.details.ticket_duplicate as { message?: string }).message, TICKET_DUPLICATE_MESSAGE);
    assert.match(String(plan.details.review_reason), /doublon de billets/);
    const names = (plan.details.passengers as { first_name: string }[]).map((row) => row.first_name);
    assert.deepEqual(names, ["Lea Nessim"]);
    assert.equal(JSON.stringify(plan.details).includes("birth"), false);
  });

  it("complète une carte sans PNR", () => {
    const empty = {
      ...outbound,
      confirmation_ref: null,
      details: { flight_number: "AF 7304", passengers: [{ first_name: "Lea Nessim", last_name: "Martin" }] },
    };
    const plan = planTicketOnExistingCard(empty, {
      ...receipt,
      details: { ...receipt.details, flight_number: "AF 7304" },
    });
    assert.equal(plan.alert, false);
    assert.equal(plan.confirmationRef, "ABC123");
    assert.equal(plan.details.pnr, "ABC123");
    assert.deepEqual(plan.details.ticket_numbers, ["0572123456789"]);
    assert.equal(plan.details.seat, "12A");
    const person = (plan.details.passengers as { first_name: string; ticket_number?: string; seat?: string }[])[0];
    assert.equal(person?.first_name, "Lea Nessim");
    assert.equal(person?.ticket_number, "0572123456789");
    assert.equal(person?.seat, "12A");
  });

  it("six e-billets sur une carte à 2 506,30 € gardent la vente à 2 506,30 €", () => {
    const existing = {
      kind: "flight",
      confirmation_ref: "LY9K2A",
      start_at: "2026-10-19T10:00:00",
      title: "Paris → Tel Aviv",
      amount: 2506.3,
      details: {
        flight_number: "LY 324",
        pnr: "LY9K2A",
        from: "CDG",
        to: "TLV",
        passengers: [{ first_name: "Lea", last_name: "Martin" }],
      },
    };
    const tickets = Array.from({ length: 6 }, (_, index) => ({
      kind: "flight",
      confirmation_ref: "LY9K2A",
      start_at: "2026-10-19T10:00:00",
      title: "Paris → Tel Aviv",
      details: {
        flight_number: "LY 324",
        pnr: "LY9K2A",
        passengers: [
          {
            first_name: ["Lea", "Noa", "Ines", "Adam", "Jules", "Emma"][index],
            last_name: "Martin",
            ticket_number: `114381245679${index}`,
          },
        ],
      },
    }));
    const merged = mergeExtractItems(tickets);
    assert.equal(merged.length, 1);
    assert.equal((merged[0]?.details as { ticket_count?: number }).ticket_count, undefined);
    const plan = planTicketOnExistingCard(existing, merged[0]!);
    assert.equal(plan.details.ticket_count, undefined);
    const details = { ...plan.details };
    markImportedSellingTotal("flight", details, existing.amount);
    assert.equal(details.amount_is_total, true);
    assert.equal(
      itemSellingAmount({ kind: "flight", amount: existing.amount, details }),
      2506.3
    );
    assert.notEqual(itemSellingAmount({ kind: "flight", amount: existing.amount, details }), 15037.8);

    const summed = sumFlightTicketCounts(
      { items: tickets },
      [existing],
      "mail-billets"
    );
    const card = summed.items?.[0];
    assert.equal((card?.details as { ticket_count?: number } | undefined)?.ticket_count, undefined);
    const kept = { ...((card?.details || {}) as Record<string, unknown>) };
    markImportedSellingTotal("flight", kept, existing.amount);
    assert.equal(itemSellingAmount({ kind: "flight", amount: 2506.3, details: kept }), 2506.3);
  });

  it("fusionne le prénom court sans raccourcir le nom complet", () => {
    const rows = mergeFlightPassengers(
      { passengers: [{ first_name: "Lea Nessim", last_name: "Martin" }] },
      { passengers: [{ first_name: "Lea", last_name: "Martin", ticket_number: "0572123456789" }] }
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.first_name, "Lea Nessim");
    assert.equal(rows[0]?.ticket_number, "0572123456789");
  });
});
