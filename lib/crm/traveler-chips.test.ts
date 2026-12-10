import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CarnetItinerary } from "../../components/account/CarnetItinerary";
import { TravelerChips } from "../../components/crm/TravelerChips";
import type { TicketTravelerFace } from "./document-passengers";
import { flightPartySourcesFromExtract, withFlightPartyPassengers } from "./flight-party";
import type { CrmBookingItem, CrmBookingTraveler } from "./types";
import type { PublicBooking } from "./public-booking";

function item(
  partial: Pick<CrmBookingItem, "id" | "kind" | "title" | "sort_order"> &
    Partial<Pick<CrmBookingItem, "start_at" | "end_at" | "details">>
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
    amount: null,
    include_in_ledger: false,
    sort_order: partial.sort_order,
    details: partial.details ?? {},
    visible_to_client: true,
    source_document_id: null,
    created_at: "",
    updated_at: "",
  };
}

const booking = {
  id: "b1",
  reference: "TB-EXEMPLE",
  title: "Annecy",
  destination: "Annecy",
  start_date: "2026-12-20",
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
  updated_at: "2026-09-01T12:00:00.000Z",
} as PublicBooking;

const party = [
  ["Camille", "Martin"],
  ["Inès", "Martin"],
  ["Léa", "Durand"],
  ["Noa", "Bernard"],
  ["Adam", "Petit"],
  ["Lina", "Robert"],
  ["Hugo", "Morel"],
];

test("une carte train à sept voyageurs montre des pastilles, pas une phrase", () => {
  const html = renderToStaticMarkup(
    createElement(CarnetItinerary, {
      booking,
      docs: [],
      items: [
        item({
          id: "train",
          kind: "rail",
          title: "Lyon → Annecy",
          sort_order: 0,
          start_at: "2026-12-20T08:41:00",
          end_at: "2026-12-20T12:56:00",
          details: {
            city_from: "Lyon",
            city_to: "Annecy",
            from: "Lyon Part-Dieu",
            to: "Annecy",
            passengers: party.map(([first, last], index) => ({
              first_name: first,
              last_name: last,
              ...(index === 0 ? { seat: "12", voiture: "2" } : {}),
              ...(index === 1 ? { seat: "17", voiture: "11" } : {}),
            })),
          },
        }),
      ],
    })
  );

  assert.match(html, /Voyageurs/);
  assert.match(html, /Camille Martin/);
  assert.match(html, /voiture 2 · place 12/);
  assert.match(html, /Inès Martin/);
  assert.match(html, /voiture 11 · place 17/);
  assert.match(html, />CM</);
  assert.match(html, /\+3/);
  assert.match(html, /Afficher 3 voyageurs de plus : Adam Petit, Lina Robert, Hugo Morel/);
  assert.equal(html.includes("Camille Martin, Inès Martin"), false);
  assert.match(html, /Lyon → Annecy/);
  assert.match(html, /Lyon Part-Dieu → Annecy/);
});

test("la voiture de la carte et la chaîne des places s’affichent sur chaque pastille", () => {
  const places =
    "Camille Martin 320, Inès 322, Léa Durand 323, Noa 325, Adam Petit 326, Lina 328, Hugo Morel 329, et une suite pour dépasser quarante-huit caractères";
  const html = renderToStaticMarkup(
    createElement(CarnetItinerary, {
      booking,
      docs: [],
      items: [
        item({
          id: "train",
          kind: "rail",
          title: "Paris → Lausanne",
          sort_order: 0,
          start_at: "2026-12-20T07:54:00",
          end_at: "2026-12-20T11:41:00",
          details: {
            city_from: "Paris",
            city_to: "Lausanne",
            from: "Paris Gare de Lyon",
            to: "Lausanne",
            voiture: "13",
            places,
            passengers: party.map(([first, last]) => ({ first_name: first, last_name: last })),
          },
        }),
      ],
    })
  );
  assert.match(html, /voiture 13 · place 320/);
  assert.match(html, /voiture 13 · place 322/);
  assert.match(html, /Inès Martin/);
});

test("un vol avec plusieurs billets dit Voyageurs et la classe de chacun", () => {
  const card = item({
    id: "af650",
    kind: "flight",
    title: "Paris → Cancún",
    sort_order: 0,
    start_at: "2026-12-15T13:10:00",
    end_at: "2026-12-15T18:25:00",
    details: {
      airline: "Air France",
      flight_number: "AF650",
      from: "CDG",
      to: "CUN",
      city_from: "Paris",
      city_to: "Cancún",
      cabin: "Economy",
      terminal: "2E",
      pnr: "X453NW",
      passengers: [{ first_name: "Eden", last_name: "Martin" }],
    },
  });
  const sources = ["Victoria", "Eliott", "Benjamin"].flatMap((first) =>
    flightPartySourcesFromExtract({
      travelers: [{ first_name: first, last_name: "Martin" }],
      items: [
        {
          kind: "flight",
          confirmation_ref: "X453NW",
          start_at: "2026-12-15T13:10:00",
          details: { flight_number: "AF650", from: "CDG", to: "CUN", pnr: "X453NW", cabin: "Economy" },
        },
      ],
    })
  );
  const html = renderToStaticMarkup(
    createElement(CarnetItinerary, {
      booking,
      docs: [],
      calendarBase: "/agenda.ics",
      items: withFlightPartyPassengers([{ ...card, confirmation_ref: "X453NW" }], sources),
    })
  );
  assert.match(html, /Ajouter tout le séjour/);
  assert.match(html, />Voyageurs</);
  assert.equal(html.includes(">Voyageur<"), false);
  for (const name of ["Eden Martin", "Victoria Martin", "Eliott Martin", "Benjamin Martin"]) {
    assert.match(html, new RegExp(name));
  }
  assert.match(html, /Economy/);
  assert.equal(html.includes("billet manquant"), false);
});

test("au-delà de quatre noms, le reste est derrière +N", () => {
  const people: TicketTravelerFace[] = party.map(([first, last]) => ({
    name: `${first} ${last}`,
    initials: `${first[0]}${last[0]}`,
    detail: null,
  }));
  const html = renderToStaticMarkup(createElement(TravelerChips, { people }));
  assert.match(html, /data-voyageurs-action="ouvrir"/);
  assert.match(html, /\+3/);
  assert.match(html, /Noa Bernard/);
  assert.equal(html.includes(">Adam Petit<"), false);
  assert.equal(html.includes("Réduire"), false);
  assert.equal(html.includes("Camille Martin, Inès Martin, Léa Durand"), false);
});

test("la carte T8TNGL ne dit pas billet manquant pour Lisa cochée sous son nom d’usage", async () => {
  const nodeRequire = createRequire(import.meta.url);
  const Module = nodeRequire("module") as { _load: (...args: unknown[]) => unknown };
  const load = Module._load;
  Module._load = function (request: unknown, parent: unknown, isMain: unknown) {
    if (request === "next/navigation") return { useRouter: () => ({ refresh() {}, push() {} }) };
    return load.call(this, request, parent, isMain);
  };
  const lisa = "d354bcaa";
  const travelers: CrmBookingTraveler[] = [
    {
      id: "t-lisa",
      booking_id: "b1",
      companion_id: lisa,
      is_account_holder: false,
      first_name: "Lisa Sabine",
      last_name: "Garnek",
      created_at: "",
    },
    {
      id: "t-paul",
      booking_id: "b1",
      companion_id: null,
      is_account_holder: true,
      first_name: "Paul",
      last_name: "Martin",
      created_at: "",
    },
  ];
  const card: CrmBookingItem = {
    ...item({
      id: "to3458",
      kind: "flight",
      title: "Paris → Tel Aviv",
      sort_order: 0,
      start_at: "2026-06-12T10:00:00",
      details: {
        airline: "Transavia",
        flight_number: "TO 3458",
        from: "ORY",
        to: "TLV",
        pnr: "T8TNGL",
        party_keys: [`companion:${lisa}`],
        passengers: [{ first_name: "Lisa Sabine", last_name: "Albilia" }],
      },
    }),
    confirmation_ref: "T8TNGL",
    supplier: "Transavia",
  };
  let html = "";
  try {
    const { BookingItemsPanel } = await import("../../components/admin/BookingItemsPanel");
    html = renderToStaticMarkup(
      createElement(BookingItemsPanel, {
        bookingId: "b1",
        items: [card],
        travelers,
        companions: [
          { id: lisa, first_name: "Lisa Sabine", last_name: "Garnek ep ALBILIA", usage_name: "Albilia", birth_date: null },
        ],
        flightSources: [],
        reference: "TB-2026-0033",
      })
    );
  } finally {
    Module._load = load;
  }
  assert.match(html, /TO 3458|T8TNGL|Transavia/);
  assert.equal(html.includes("billet manquant"), false);
  assert.equal(html.includes("data-billet-manquant"), false);
});