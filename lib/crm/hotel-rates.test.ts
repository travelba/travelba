import assert from "node:assert/strict";
import test from "node:test";
import { parseExpediaContent } from "./expedia/content-parse";
import { normalizeExpediaProperty } from "./expedia/normalize";
import {
  rateFromExpediaNormalized,
  rateFromHotelOffer,
  rateFromShownRate,
  sortRatesByNet,
  type ShownRateLike,
} from "./hotel-providers/rates";
import type { HotelOffer } from "./hotel-search";

function shown(partial: Partial<ShownRateLike> = {}): ShownRateLike {
  return {
    book_hash: "h-test",
    room_name: "Chambre supérieure",
    meal_code: "breakfast",
    meal_label: "Petit-déjeuner",
    payment_type: "deposit",
    net_amount: "100.50",
    net_currency_code: "EUR",
    amount: "110.00",
    currency_code: "EUR",
    show_amount: "180.00",
    sell_amount: "140.00",
    commission_info: { charge: { amount_gross: "110.00", amount_net: "100.50", amount_commission: "9.50" } },
    excluded_taxes: [{ amount: "12.00", currency_code: "EUR" }],
    taxes: [
      { amount: "8.00", included: true, currency_code: "EUR" },
      { amount: "12.00", included: false, currency_code: "EUR" },
    ],
    free_cancellation_before: "2026-11-01T18:00:00Z",
    needs_card: false,
    ...partial,
  };
}

test("RateHawk : net, pension, commission, sans le prix majoré", () => {
  const rate = rateFromShownRate(shown(), { hotelId: "900", name: "Hôtel de Crillon", city: "Paris" });
  assert.ok(rate);
  assert.equal(rate?.netCents, 10050);
  assert.equal(rate?.price.totalInclusiveCents, 10050);
  assert.equal(rate?.board.code, "BB");
  assert.equal(rate?.board.label, "Petit-déjeuner");
  assert.equal(rate?.commission?.amountCents, 950);
  assert.equal(rate?.commission?.percent, 8.64);
  assert.equal(rate?.dueAtPropertyCents, 1200);
  assert.equal(rate?.taxesIncludedCents, 800);
  assert.equal(rate?.paymentMode, "deposit");
  assert.equal(rate?.rapidProfile, null);
  assert.equal(rate?.providerRateToken && typeof rate.providerRateToken === "object" ? (rate.providerRateToken as { bookHash?: string }).bookHash : "", "h-test");
  assert.equal(JSON.stringify(rate).includes("140.00"), false);
  assert.equal("sellCents" in (rate || {}), false);
  const silent = rateFromShownRate(shown({ commission_info: undefined, meal_code: "nomeal", meal_label: "Sans repas" }), {
    hotelId: "1",
    name: "Ritz",
    city: "Paris",
  });
  assert.equal(silent?.commission, null);
  assert.equal(silent?.board.code, "RO");
  assert.equal(silent?.board.label, "Sans repas");
  const fromShow = rateFromShownRate(
    shown({
      commission_info: { show: { amount_gross: "100.00", amount_commission: "5.00" } },
      cancellation_policies: [
        { start_at: "2026-11-01T18:00:00Z", end_at: null, amount_charge: "40.00", currency_code: "EUR" },
        { start_at: "2026-11-02T00:00:00Z", end_at: null, nights: 2 },
      ],
    }),
    { hotelId: "1", name: "Ritz", city: "Paris" }
  );
  assert.equal(fromShow?.commission?.amountCents, 500);
  assert.equal(fromShow?.cancellation.penalties[0]?.kind, "amount");
  assert.equal(fromShow?.cancellation.penalties[0]?.value, "40.00");
  assert.equal(fromShow?.cancellation.penalties[0]?.currency, "EUR");
  assert.equal(fromShow?.cancellation.penalties[0]?.start, "2026-11-01T18:00:00Z");
  assert.equal(fromShow?.cancellation.penalties[1]?.kind, "nights");
  assert.equal(fromShow?.cancellation.penalties[1]?.value, "2");
});

test("Expedia Rapid : commission toujours vide, profil et pension lus", () => {
  const content = parseExpediaContent({
    "4242": {
      property_id: "4242",
      name: "Hôtel Ritz Paris",
      address: { line_1: "15 Place Vendôme", city: "Paris", country_code: "FR" },
      ratings: { property: { rating: "5.0", type: "Star" } },
      location: { coordinates: { latitude: 48.86801, longitude: 2.32815 } },
    },
  })[0];
  const rate = normalizeExpediaProperty({
    now: new Date("2026-06-01T12:00:00Z"),
    rooms: [{ adults: 2, children: [] }],
    content,
    profileId: "616820",
    rateType: "member",
    property: {
      property_id: "4242",
      rooms: [
        {
          room_name: "Chambre supérieure",
          rates: [
            {
              id: "rate-a",
              status: "available",
              refundable: false,
              merchant_of_record: "expedia",
              amenities: { "1": { name: "Free breakfast" } },
              occupancy_pricing: {
                "2": {
                  totals: {
                    inclusive: { request_currency: { value: "240.00", currency: "EUR" } },
                    exclusive: { request_currency: { value: "200.00", currency: "EUR" } },
                  },
                  fees: { mandatory_tax: { request_currency: { value: "10.00", currency: "EUR" } } },
                },
              },
            },
          ],
        },
      ],
    },
  });
  assert.ok(rate);
  assert.equal(rate?.netCents, 24000);
  assert.equal(rate?.board.code, "BB");
  assert.equal(rate?.board.label, "Petit-déjeuner");
  assert.equal(rate?.commission, null);
  assert.equal(rate?.agency.commissionCents, null);
  assert.equal(rate?.rapidProfile, "616820");
  assert.equal(rate?.rateType, "member");
  assert.equal(rate?.paymentMode, "agency_vcc");
  assert.equal(rate?.dueAtPropertyCents, 1000);
  assert.equal("markupCents" in (rate?.agency || {}), false);
  assert.equal("sellCents" in (rate || {}), false);
  const forced = rateFromExpediaNormalized({
    ...rate!,
    commission: { amountCents: 500, percent: 5 },
    agency: { commissionCents: 500, commissionPct: 5 },
  });
  assert.equal(forced.commission, null);
  assert.equal(forced.agency.commissionCents, null);
});

test("Little Emperors : l’offre existante devient un tarif net, sans prix de vente", () => {
  const offer: HotelOffer = {
    account: "little_emperors",
    hotelName: "Hôtel de Crillon",
    city: "Paris",
    roomLabel: "Chambre deluxe",
    currency: "EUR",
    benefits: ["Daily breakfast"],
    proposed: 223.83,
    net: null,
    hotelCommission: null,
    hotelId: 10,
    freeCancellation: true,
    cancellationDeadline: "2026-11-01T18:00:00Z",
    cancellation: "Annulation gratuite",
    sessionId: "sess",
    rateIndex: "3",
    rateKey: "r3",
    rateTitle: "Flexible",
  };
  const rate = rateFromHotelOffer(offer, { canonicalId: "canon:crillon|paris" });
  assert.ok(rate);
  assert.equal(rate?.provider, "little_emperors");
  assert.equal(rate?.canonicalId, "canon:crillon|paris");
  assert.equal(rate?.providerHotelId, "10");
  assert.equal(rate?.roomName, "Chambre deluxe");
  assert.equal(rate?.netCents, 22383);
  assert.equal(rate?.board.code, "BB");
  assert.equal(rate?.commission, null);
  assert.equal(rate?.cancellation.refundable, true);
  assert.equal(rate?.cancellation.freeUntil, "2026-11-01T18:00:00Z");
  assert.equal(rate?.rapidProfile, null);
  assert.equal("sellCents" in (rate || {}), false);
  assert.equal("markupCents" in (rate || {}), false);
  const half = rateFromHotelOffer({ ...offer, benefits: ["Half board"], proposed: 300, hotelCommission: 20 });
  assert.equal(half?.board.code, "HB");
  assert.equal(half?.board.label, "Demi-pension");
  assert.equal(half?.commission?.amountCents, 2000);
  assert.equal(half?.commission?.percent, null);
});

test("des devises différentes ne se trient pas comme des euros", () => {
  const board = { date: "2026-12-01", rates: { USD: 1.1, EUR: 1 } };
  const fx = { board, day: "2026-12-01" };
  const converted = sortRatesByNet(
    [
      { id: "eur", netCents: 10_000, currency: "EUR" },
      { id: "usd", netCents: 10_000, currency: "USD" },
    ],
    fx
  );
  assert.deepEqual(converted.map((rate) => rate.id), ["usd", "eur"]);
  const apart = sortRatesByNet(
    [
      { id: "usd", netCents: 100, currency: "USD" },
      { id: "eur", netCents: 50_000, currency: "EUR" },
    ],
    { board: null, day: "2026-12-01" }
  );
  assert.deepEqual(apart.map((rate) => rate.id), ["eur", "usd"]);
});

test("les tarifs se trient par prix net", () => {
  const rates = sortRatesByNet([
    { id: "c", netCents: 300 },
    { id: "a", netCents: 100 },
    { id: "b", netCents: 100 },
  ]);
  assert.deepEqual(
    rates.map((rate) => rate.id),
    ["a", "b", "c"]
  );
});
