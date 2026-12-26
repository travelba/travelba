import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { applyDeskFilters, DEFAULT_DESK_FILTERS } from "./hotel-providers/desk-filters";
import { formatComparedNet, formatNet, ratehawkAgencyPriceNote } from "./hotel-providers/desk-view";
import {
  agencyComparedCents,
  applyRatehawkAgencyMarkup,
  RATEHAWK_AGENCY_MARKUP_MULTIPLIER,
  RATEHAWK_AGENCY_MARKUP_RATE,
  ratehawkAgencyCommissionCents,
  ratehawkAgencyDisplayCents,
  sortRatesByAgencyCompare,
} from "./hotel-providers/ratehawk-agency-markup";
import { groupEquivalentRooms } from "./hotel-providers/room-grouping";
import { sortShownHotelRates } from "./hotel-providers/unified-rooms-view";
import { groupRatesByCanonical } from "./hotel-providers/unified-search";
import { rateFromShownRate, type ShownRateLike } from "./hotel-providers/rates";
import type { NormalizedRate, ProviderId } from "./hotel-providers/types";
import type { CanonicalMemory } from "./hotel-providers/canonical";

const root = process.cwd();

function shown(net: string): ShownRateLike {
  return {
    book_hash: `h-${net}`,
    room_name: "Chambre",
    meal_code: "nomeal",
    meal_label: "Sans repas",
    payment_type: "deposit",
    net_amount: net,
    net_currency_code: "EUR",
    amount: net,
    currency_code: "EUR",
    free_cancellation_before: null,
  };
}

function rate(input: { provider: ProviderId; id: string; name: string; net: string; lat?: number; lng?: number }): NormalizedRate {
  const built = rateFromShownRate(shown(input.net), {
    hotelId: input.id,
    name: input.name,
    city: "Paris",
    coords: { lat: input.lat ?? 48.86, lng: input.lng ?? 2.33 },
  });
  assert.ok(built);
  return {
    ...built,
    provider: input.provider,
    providerHotelId: input.id,
    hotel: { ...built.hotel, stars: 5 },
  };
}

test("100 € net RateHawk s’affiche 110 € avec 10 € de commission", () => {
  assert.equal(RATEHAWK_AGENCY_MARKUP_RATE, 0.1);
  assert.equal(RATEHAWK_AGENCY_MARKUP_MULTIPLIER, 1.1);
  assert.equal(ratehawkAgencyDisplayCents(10000), 11000);
  assert.equal(ratehawkAgencyCommissionCents(10000), 1000);
  const marked = applyRatehawkAgencyMarkup({ source: "ratehawk", netCents: 10000, currency: "EUR" });
  assert.equal(marked.netCents, 10000);
  assert.equal(marked.supplierNetCents, 10000);
  assert.equal(marked.displayCents, 11000);
  assert.equal(marked.commissionCents, 1000);
  assert.equal(marked.agencyMarkupApplied, true);
  assert.match(formatComparedNet(marked), /110,00/);
  assert.equal(
    ratehawkAgencyPriceNote(marked),
    `Net RateHawk : ${formatNet(10000, "EUR")} · Commission +10 % : ${formatNet(1000, "EUR")} (10 %)`
  );
});

test("l’arrondi se fait au centime, et Little Emperors comme Expedia restent au net", () => {
  assert.equal(ratehawkAgencyDisplayCents(80800), 88880);
  assert.equal(ratehawkAgencyCommissionCents(80800), 8080);
  assert.equal(ratehawkAgencyDisplayCents(10001), 11001);
  assert.equal(ratehawkAgencyCommissionCents(10001), 1000);
  assert.equal(agencyComparedCents({ source: "little_emperors", netCents: 84200 }), 84200);
  assert.equal(agencyComparedCents({ source: "expedia", netCents: 84200 }), 84200);
  assert.equal(agencyComparedCents({ source: "ratehawk", netCents: 80800 }), 88880);
  const le = applyRatehawkAgencyMarkup({ source: "little_emperors", netCents: 84200, currency: "EUR" });
  assert.equal(le.displayCents, 84200);
  assert.equal(le.agencyMarkupApplied, false);
  assert.equal(ratehawkAgencyPriceNote(le), null);
});

test("la majoration est idempotente : un second passage ne multiplie pas une seconde fois", () => {
  const once = applyRatehawkAgencyMarkup({ source: "ratehawk", netCents: 10000, currency: "EUR" });
  const twice = applyRatehawkAgencyMarkup(once);
  assert.equal(twice.netCents, 10000);
  assert.equal(twice.displayCents, 11000);
  assert.equal(twice.commissionCents, 1000);
  assert.equal(agencyComparedCents(twice), 11000);
  assert.equal(agencyComparedCents(once), 11000);
});

test("RateHawk 808 € net passe après Little Emperors 842 €", () => {
  const rows = sortRatesByAgencyCompare([
    { source: "ratehawk", netCents: 80800, currency: "EUR" },
    { source: "little_emperors", netCents: 84200, currency: "EUR" },
  ]);
  assert.deepEqual(
    rows.map((row) => row.source),
    ["little_emperors", "ratehawk"]
  );
  assert.equal(rows[1]?.netCents, 80800);

  const shown = sortShownHotelRates([
    {
      source: "ratehawk",
      providerHotelId: "1",
      roomName: "Deluxe",
      board: { label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
      netCents: 80800,
      currency: "EUR",
    },
    {
      source: "little_emperors",
      providerHotelId: "2",
      roomName: "Deluxe",
      board: { label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
      netCents: 84200,
      currency: "EUR",
    },
  ]);
  assert.equal(shown[0]?.source, "little_emperors");
  assert.equal(shown[1]?.netCents, 80800);

  const groups = groupEquivalentRooms(shown);
  assert.equal(groups[0]?.best.source, "little_emperors");
  assert.equal(groups[0]?.rates[1]?.netCents, 80800);
});

test("le filtre prix et le tri des hôtels suivent le prix affiché, le net RateHawk reste exact", () => {
  const hotels = [
    {
      canonical: { id: "rh", name: "RateHawk seul", stars: 5, latitude: 48.86, longitude: 2.33 },
      providers: ["ratehawk"],
      rates: [
        {
          source: "ratehawk",
          board: { code: "RO" },
          cancellation: { refundable: true },
          netCents: 80800,
          currency: "EUR",
        },
      ],
    },
    {
      canonical: { id: "le", name: "Little Emperors seul", stars: 5, latitude: 48.86, longitude: 2.33 },
      providers: ["little_emperors"],
      rates: [
        {
          source: "little_emperors",
          board: { code: "RO" },
          cancellation: { refundable: true },
          netCents: 84200,
          currency: "EUR",
        },
      ],
    },
  ];
  const sorted = applyDeskFilters(hotels, DEFAULT_DESK_FILTERS);
  assert.deepEqual(
    sorted.map((hotel) => hotel.canonical.id),
    ["le", "rh"]
  );
  assert.equal(sorted[1]?.bestRate?.netCents, 80800);
  const under = applyDeskFilters(hotels, { ...DEFAULT_DESK_FILTERS, priceMax: "850" });
  assert.deepEqual(
    under.map((hotel) => hotel.canonical.id),
    ["le"]
  );
  const over = applyDeskFilters(hotels, { ...DEFAULT_DESK_FILTERS, priceMin: "850" });
  assert.deepEqual(
    over.map((hotel) => hotel.canonical.id),
    ["rh"]
  );

  const memory: CanonicalMemory = { canonicals: [], links: [], hotels: [] };
  const grouped = groupRatesByCanonical(
    [
      rate({ provider: "ratehawk", id: "900", name: "RateHawk seul", net: "808.00", lat: 48.86, lng: 2.33 }),
      rate({ provider: "little_emperors", id: "10", name: "Little Emperors seul", net: "842.00", lat: 48.87, lng: 2.35 }),
    ],
    memory
  );
  assert.deepEqual(
    grouped.hotels.map((hotel) => hotel.canonical.name),
    ["Little Emperors seul", "RateHawk seul"]
  );
  assert.equal(grouped.hotels[1]?.rates[0]?.netCents, 80800);
  assert.equal(grouped.hotels[1]?.rates[0]?.source, "ratehawk");
});

test("la réservation RateHawk signe encore le net, le parcours client ignore la majoration", () => {
  const reserve = readFileSync(join(root, "lib/crm/hotel-providers/ratehawk-reserve.ts"), "utf8");
  assert.match(reserve, /rate\.netCents \/ 100/);
  assert.equal(reserve.includes("ratehawk-agency-markup"), false);
  assert.equal(reserve.includes("RATEHAWK_AGENCY_MARKUP"), false);
  for (const file of [
    "components/account/HotelSearch.tsx",
    "lib/crm/city-names.ts",
    "app/mon-compte/hotels/page.tsx",
    "components/admin/WhatsappDock.tsx",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("ratehawk-agency-markup"), false, file);
    assert.equal(src.includes("RATEHAWK_AGENCY_MARKUP"), false, file);
  }
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  const compare = readFileSync(join(root, "components/admin/UnifiedHotelRateCompare.tsx"), "utf8");
  const view = readFileSync(join(root, "lib/crm/hotel-providers/desk-view.ts"), "utf8");
  assert.match(compare, /ratehawkAgencyPriceNote/);
  assert.match(view, /Net RateHawk/);
  assert.match(view, /Commission \+10 %/);
  assert.match(search, /min-h-\[44px\]/);
  assert.match(search, /Réserver/);
});
