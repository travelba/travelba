import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CarnetItinerary } from "../../components/account/CarnetItinerary";
import { IngestItemCard } from "../../components/crm/IngestItemCard";
import type { BookingExtract } from "./ingest-types";
import {
  formatDurationMinutes,
  journeyDurationLine,
  parseDurationMinutes,
  type DurationLeg,
} from "./journey-duration";
import type { CrmBookingItem } from "./types";
import type { PublicBooking } from "./public-booking";

function leg(partial: DurationLeg): DurationLeg {
  return partial;
}

test("la durée stockée est mise en forme, sans inventer un texte", () => {
  assert.equal(parseDurationMinutes("8h25"), 8 * 60 + 25);
  assert.equal(parseDurationMinutes("01h35"), 95);
  assert.equal(parseDurationMinutes("1h04"), 64);
  assert.equal(parseDurationMinutes("03:45h"), 3 * 60 + 45);
  assert.equal(parseDurationMinutes("01:05"), 65);
  assert.equal(parseDurationMinutes("5h 40m"), 5 * 60 + 40);
  assert.equal(parseDurationMinutes("2h 55m"), 175);
  assert.equal(parseDurationMinutes("52 minutes"), 52);
  assert.equal(parseDurationMinutes("3:10h (Sans escale)"), 3 * 60 + 10);
  assert.equal(parseDurationMinutes("04:15h (sans escale)"), 4 * 60 + 15);
  assert.equal(parseDurationMinutes("PT2H35M"), 2 * 60 + 35);
  assert.equal(parseDurationMinutes("Durée : 1h10"), 70);
  assert.equal(parseDurationMinutes("6 jours consécutifs"), null);
  assert.equal(parseDurationMinutes("8"), null);
  assert.equal(parseDurationMinutes(""), null);
  assert.equal(formatDurationMinutes(2 * 60 + 35), "2 h 35");
  assert.equal(formatDurationMinutes(70), "1 h 10");
  assert.equal(formatDurationMinutes(64), "1 h 04");
  assert.equal(formatDurationMinutes(60), "1 h");
  assert.equal(formatDurationMinutes(52), "52 min");
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        start_at: "2026-12-25T10:00:00",
        end_at: "2026-12-25T12:00:00",
        details: { from: "CDG", to: "ORY", duration: "8h25" },
      })
    ),
    "Durée 8 h 25"
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "transfer",
        start_at: "2026-10-26T08:50:00",
        details: { pickup: "Taghazout", dropoff: "Agadir", duration: "52 minutes" },
      })
    ),
    "Durée 52 min"
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "rail",
        details: { city_from: "Paris", city_to: "Saint-Pierre des Corps", duration: "1h04" },
      })
    ),
    "Durée 1 h 04"
  );
});

test("Paris → Tel Aviv et Nice → Cancún utilisent les fuseaux, pas les heures locales", () => {
  const telAviv = leg({
    id: "tlv",
    kind: "flight",
    start_at: "2026-12-25T10:00:00",
    end_at: "2026-12-25T16:00:00",
    details: { from: "CDG", to: "TLV", city_from: "Paris", city_to: "Tel Aviv" },
  });
  assert.equal(journeyDurationLine(telAviv), "Durée 5 h");
  assert.equal(
    journeyDurationLine(
      leg({
        ...telAviv,
        start_at: "2026-07-15T10:00:00",
        end_at: "2026-07-15T16:00:00",
      })
    ),
    "Durée 5 h"
  );
  assert.equal(
    journeyDurationLine(
      leg({
        id: "cun",
        kind: "flight",
        start_at: "2026-01-15T10:00:00",
        end_at: "2026-01-15T14:00:00",
        details: { from: "NCE", to: "CUN", city_from: "Nice", city_to: "Cancún" },
      })
    ),
    "Durée 10 h"
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        start_at: "2026-12-25T10:00:00",
        end_at: "2026-12-25T16:00:00",
        details: { city_from: "Paris", city_to: "Tel Aviv" },
      })
    ),
    "Durée 5 h"
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        start_at: "2026-01-15T10:00:00",
        end_at: "2026-01-15T14:00:00",
        details: { city_from: "Nice", city_to: "Cancún" },
      })
    ),
    "Durée 10 h"
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        start_at: "2026-12-25T22:00:00",
        end_at: "2026-12-26T04:00:00",
        details: { from: "CDG", to: "TLV" },
      })
    ),
    "Durée 5 h"
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        start_at: "2026-12-25 10:00:00+00",
        end_at: "2026-12-25 11:20:00+00",
        details: { from: "CDG", to: "ORY" },
      })
    ),
    "Durée 1 h 20"
  );
});

test("fuseau inconnu, arrivée avant départ, ou minuit : aucune durée", () => {
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        start_at: "2026-12-25T10:00:00",
        end_at: "2026-12-25T16:00:00",
        details: { from: "ABI", to: "XXX" },
      })
    ),
    null
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        start_at: "2026-12-25T10:00:00",
        end_at: "2026-12-25T16:00:00",
        details: { from: "CDG", to: "ABI" },
      })
    ),
    null
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        start_at: "2026-12-25T15:00:00",
        end_at: "2026-12-25T14:00:00",
        details: { from: "CDG", to: "ORY" },
      })
    ),
    null
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "transfer",
        start_at: "2026-10-22T00:00:00",
        details: { pickup: "Agadir", dropoff: "Taghazout" },
      })
    ),
    null
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        start_at: "2026-12-25T10:00:00",
        details: { from: "CDG", to: "TLV" },
      })
    ),
    null
  );
  assert.equal(journeyDurationLine(leg({ kind: "hotel", details: { duration: "3 nuits" } })), null);
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        details: { from: "ABI", to: "XXX", duration: "2h10" },
      })
    ),
    "Durée 2 h 10"
  );
});

test("un vol avec escale donne chaque segment et la durée totale", () => {
  const card = leg({
    id: "escale",
    kind: "flight",
    start_at: "2026-12-20T08:00:00",
    end_at: "2026-12-20T16:00:00",
    details: {
      from: "CDG",
      to: "TLV",
      segments: [
        { from: "CDG", to: "AMS", start_at: "2026-12-20T08:00:00", end_at: "2026-12-20T09:20:00" },
        { from: "AMS", to: "TLV", start_at: "2026-12-20T10:50:00", end_at: "2026-12-20T16:00:00" },
      ],
    },
  });
  assert.equal(journeyDurationLine(card), "Durée 1 h 20 · 4 h 10 · total 7 h");
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        details: {
          segments: [
            { from: "CDG", to: "AMS", duration: "1h20" },
            { from: "AMS", to: "TLV", start_at: "2026-12-20T10:50:00" },
          ],
        },
      })
    ),
    null
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "flight",
        details: {
          duration: "7h00",
          segments: [
            { from: "CDG", to: "AMS", duration: "1h20" },
            { from: "AMS", to: "TLV", duration: "4h10" },
          ],
        },
      })
    ),
    "Durée 1 h 20 · 4 h 10 · total 7 h"
  );
});

test("deux cartes qui se correspondent montrent le total, un retour non", () => {
  const outbound = leg({
    id: "aller-1",
    kind: "flight",
    start_at: "2026-12-20T08:00:00",
    end_at: "2026-12-20T09:20:00",
    details: { from: "CDG", to: "AMS" },
  });
  const connection = leg({
    id: "aller-2",
    kind: "flight",
    start_at: "2026-12-20T10:50:00",
    end_at: "2026-12-20T16:00:00",
    details: { from: "AMS", to: "TLV" },
  });
  const home = leg({
    id: "retour",
    kind: "flight",
    start_at: "2026-12-27T10:00:00",
    end_at: "2026-12-27T14:30:00",
    details: { from: "TLV", to: "CDG" },
  });
  const peers = [outbound, connection, home];
  assert.equal(journeyDurationLine(outbound, peers), "Durée 1 h 20 · total 7 h");
  assert.equal(journeyDurationLine(connection, peers), "Durée 4 h 10 · total 7 h");
  assert.equal(journeyDurationLine(home, peers), "Durée 5 h 30");

  const hop = leg({
    id: "lys-aller",
    kind: "flight",
    start_at: "2026-12-20T08:00:00",
    end_at: "2026-12-20T09:05:00",
    details: { from: "CDG", to: "LYS" },
  });
  const back = leg({
    id: "lys-retour",
    kind: "flight",
    start_at: "2026-12-20T18:00:00",
    end_at: "2026-12-20T19:10:00",
    details: { from: "LYS", to: "CDG" },
  });
  assert.equal(journeyDurationLine(hop, [hop, back]), "Durée 1 h 05");
  assert.equal(journeyDurationLine(back, [hop, back]), "Durée 1 h 10");
});

test("un train Paris → Strasbourg ou Paris → Lausanne a sa durée", () => {
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "rail",
        start_at: "2026-10-16T10:53:00",
        end_at: "2026-10-16T12:38:00",
        details: { city_from: "Paris Est", city_to: "Strasbourg" },
      })
    ),
    "Durée 1 h 45"
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "rail",
        start_at: "2026-12-20T07:54:00",
        end_at: "2026-12-20T11:41:00",
        details: { from: "Paris Gare de Lyon", to: "Lausanne" },
      })
    ),
    "Durée 3 h 47"
  );
  assert.equal(
    journeyDurationLine(
      leg({
        kind: "rail",
        start_at: "2026-12-09T08:58:00",
        end_at: "2026-12-09T12:15:00",
        details: { city_from: "Milano", city_to: "Roma" },
      })
    ),
    "Durée 3 h 17"
  );
});

function bookingItem(
  partial: Pick<CrmBookingItem, "id" | "kind" | "title"> &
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
  title: "Tel Aviv",
  destination: "Tel Aviv",
  start_date: "2026-12-25",
  end_date: "2026-12-28",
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

test("le carnet client et l’éditeur affichent la durée, sans mention IATA", () => {
  const html = renderToStaticMarkup(
    createElement(CarnetItinerary, {
      booking,
      docs: [],
      items: [
        bookingItem({
          id: "vol",
          kind: "flight",
          title: "Paris → Tel Aviv",
          start_at: "2026-12-25T10:00:00",
          end_at: "2026-12-25T16:00:00",
          details: { from: "CDG", to: "TLV", city_from: "Paris", city_to: "Tel Aviv" },
        }),
        bookingItem({
          id: "train",
          kind: "rail",
          title: "Paris → Strasbourg",
          start_at: "2026-10-16T10:53:00",
          end_at: "2026-10-16T12:38:00",
          details: { city_from: "Paris", city_to: "Strasbourg" },
        }),
      ],
    })
  );
  assert.match(html, /Durée 5 h/);
  assert.match(html, /Durée 1 h 45/);
  assert.equal(html.includes("APST"), false);
  assert.equal(html.includes("IATA"), false);

  const editor = renderToStaticMarkup(
    createElement(IngestItemCard, {
      item: {
        kind: "flight",
        title: "Nice → Cancún",
        start_at: "2026-01-15T10:00:00",
        end_at: "2026-01-15T14:00:00",
        details: { from: "NCE", to: "CUN", city_from: "Nice", city_to: "Cancún" },
      } as BookingExtract["items"][number],
      onChange: () => undefined,
      onRemove: () => undefined,
    })
  );
  assert.match(editor, /Durée 10 h/);
  assert.equal(editor.includes("APST"), false);
  assert.equal(editor.includes("Durée 4 h"), false);
});
