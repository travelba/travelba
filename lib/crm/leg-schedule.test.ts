import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CarnetItinerary } from "../../components/account/CarnetItinerary";
import { compactTerminal, legScheduleLine, scheduleClock } from "./leg-schedule";
import type { CrmBookingItem } from "./types";
import type { PublicBooking } from "./public-booking";

const at641 = {
  kind: "flight" as const,
  start_at: "2026-12-18T06:15:00+00:00",
  end_at: "2026-12-18T09:35:00+00:00",
  details: {
    from: "ORY",
    to: "RAK",
    city_from: "Paris",
    city_to: "Marrakech",
    terminal_depart: "T4",
    terminal_arrivee: "T1",
    flight_number: "AT 641",
  },
};

test("le vol AT 641 affiche les heures locales, les codes et les terminaux", () => {
  assert.equal(legScheduleLine(at641), "06h15 ORY T4 → 09h35 RAK T1");
  assert.equal(legScheduleLine({ ...at641, start_at: "2026-12-18 06:15:00+00" }), "06h15 ORY T4 → 09h35 RAK T1");
});

test("une heure manquante est omise, sans chiffre inventé", () => {
  assert.equal(
    legScheduleLine({ ...at641, start_at: "2026-12-18" }),
    "ORY T4 → 09h35 RAK T1"
  );
  assert.equal(
    legScheduleLine({ ...at641, end_at: null }),
    "06h15 ORY T4 → RAK T1"
  );
  assert.equal(
    legScheduleLine({ ...at641, start_at: "2026-12-18T00:00:00+00:00", end_at: "2026-12-18T00:00:00+00:00" }),
    "ORY T4 → RAK T1"
  );
  assert.equal(scheduleClock("2026-12-18T00:00:00"), "");
  assert.equal(scheduleClock("2026-12-18", "25:99"), "");
  assert.equal(
    legScheduleLine({ kind: "flight", start_at: null, end_at: null, details: { from: "ORY", to: "RAK" } }),
    "ORY → RAK"
  );
});

test("l’arrivée le lendemain porte J+1, et J+2 si deux jours séparent les dates", () => {
  assert.equal(
    legScheduleLine({
      kind: "flight",
      start_at: "2026-12-18T22:10:00",
      end_at: "2026-12-19T06:40:00",
      details: { from: "CDG", to: "JFK", terminal: "2E", terminal_destination: "4" },
    }),
    "22h10 CDG T2E → 06h40 J+1 JFK T4"
  );
  assert.equal(
    legScheduleLine({
      kind: "flight",
      start_at: "2026-12-18T22:10:00",
      end_at: "2026-12-20T06:40:00",
      details: { from: "CDG", to: "JFK" },
    }),
    "22h10 CDG → 06h40 J+2 JFK"
  );
  assert.equal(
    legScheduleLine({
      kind: "flight",
      start_at: "2026-12-18T22:10:00",
      end_at: "2026-12-19",
      details: { from: "CDG", to: "JFK" },
    }),
    "22h10 CDG → JFK"
  );
});

test("les terminaux numériques et « Terminal … » se compactent, un libellé libre reste", () => {
  assert.equal(compactTerminal("4"), "T4");
  assert.equal(compactTerminal("2E"), "T2E");
  assert.equal(compactTerminal("Terminal 2E"), "T2E");
  assert.equal(compactTerminal("t1"), "T1");
  assert.equal(compactTerminal("4 - Orly 4"), "4 - Orly 4");
  assert.equal(compactTerminal("S"), "S");
  assert.equal(
    legScheduleLine({
      kind: "flight",
      start_at: "2026-12-18T06:15:00",
      end_at: "2026-12-18T09:35:00",
      details: { from: "ory", to: "rak", terminal: "4", terminal_arrivee: "1" },
    }),
    "06h15 ORY T4 → 09h35 RAK T1"
  );
});

test("le train montre les gares et les heures, et se tait s’il n’y a rien", () => {
  assert.equal(
    legScheduleLine({
      kind: "rail",
      start_at: "2026-12-20T07:54:00+00:00",
      end_at: "2026-12-20T11:41:00+00:00",
      details: { gare_depart: "Paris Gare de Lyon", gare_arrivee: "Lyon Part-Dieu", from: "Paris", to: "Lyon" },
    }),
    "07h54 Paris Gare de Lyon → 11h41 Lyon Part-Dieu"
  );
  assert.equal(
    legScheduleLine({
      kind: "rail",
      start_at: "2026-12-20",
      end_at: "2026-12-20",
      details: { heure_depart: "7h54", heure_arrivee: "11:41", from: "Paris Gare de Lyon", to: "Lyon Part-Dieu" },
    }),
    "07h54 Paris Gare de Lyon → 11h41 Lyon Part-Dieu"
  );
  assert.equal(
    legScheduleLine({
      kind: "rail",
      start_at: "2026-12-20T07:54:00",
      end_at: "2026-12-20T11:41:00",
      details: { heure_depart: "09:00", from: "Paris Gare de Lyon" },
    }),
    "07h54 Paris Gare de Lyon → 11h41"
  );
  assert.equal(legScheduleLine({ kind: "rail", details: {} }), "");
  assert.equal(legScheduleLine({ kind: "hotel", start_at: "2026-12-18T15:00:00", end_at: "2026-12-19T11:00:00" }), "");
});

function bookingItem(
  partial: Pick<CrmBookingItem, "id" | "kind" | "title"> &
    Partial<Pick<CrmBookingItem, "start_at" | "end_at" | "amount" | "details">>
): CrmBookingItem {
  return {
    id: partial.id,
    booking_id: "b1",
    kind: partial.kind,
    title: partial.title,
    supplier: null,
    confirmation_ref: null,
    start_at: partial.start_at ?? null,
    end_at: partial.end_at ?? null,
    amount: partial.amount === undefined ? null : partial.amount,
    include_in_ledger: false,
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
  reference: "TB-2026-0001",
  title: "Marrakech",
  destination: "Marrakech",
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

test("le carnet client montre l’horaire du vol et du train, sans prix ni mention IATA", () => {
  const html = renderToStaticMarkup(
    createElement(CarnetItinerary, {
      booking,
      docs: [],
      items: [
        bookingItem({
          id: "vol",
          kind: "flight",
          title: "Paris → Marrakech",
          start_at: at641.start_at,
          end_at: at641.end_at,
          amount: null,
          details: at641.details,
        }),
        bookingItem({
          id: "train",
          kind: "rail",
          title: "Paris → Lyon",
          start_at: "2026-12-20T07:54:00+00:00",
          end_at: "2026-12-21T11:41:00+00:00",
          amount: null,
          details: { gare_depart: "Paris Gare de Lyon", gare_arrivee: "Lyon Part-Dieu", city_from: "Paris", city_to: "Lyon" },
        }),
      ],
    })
  );
  assert.match(html, /06h15 ORY T4 → 09h35 RAK T1/);
  assert.match(html, /07h54 Paris Gare de Lyon → 11h41 J\+1 Lyon Part-Dieu/);
  assert.equal(html.includes("Sans prix"), false);
  assert.equal(html.includes("IATA"), false);
  assert.equal(html.includes("APST"), false);
  assert.equal(html.includes("€"), false);
});

test("la ligne fermée de l’agence porte le même horaire", async () => {
  const nodeRequire = createRequire(import.meta.url);
  const Module = nodeRequire("module") as { _load: (...args: unknown[]) => unknown };
  const load = Module._load;
  Module._load = function (request: unknown, parent: unknown, isMain: unknown) {
    if (request === "next/navigation") return { useRouter: () => ({ refresh() {}, push() {} }) };
    return load.call(this, request, parent, isMain);
  };
  try {
    const { BookingItemsPanel } = await import("../../components/admin/BookingItemsPanel");
    const html = renderToStaticMarkup(
      createElement(BookingItemsPanel, {
        bookingId: "b1",
        currency: "EUR",
        stayPriceMode: "cartes",
        stayVisible: true,
        items: [
          bookingItem({
            id: "vol",
            kind: "flight",
            title: "Paris → Marrakech",
            start_at: at641.start_at,
            end_at: at641.end_at,
            amount: null,
            details: { ...at641.details, price_mode: "sans" },
          }),
        ],
      })
    );
    assert.match(html, /06h15 ORY T4 → 09h35 RAK T1/);
    assert.match(html, /Paris → Marrakech/);
    assert.match(html, /Sans prix/);
    assert.equal(html.includes("00h00"), false);
  } finally {
    Module._load = load;
  }
});
