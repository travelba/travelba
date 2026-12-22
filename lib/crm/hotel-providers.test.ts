import assert from "node:assert/strict";
import test from "node:test";
import { foldProviderRates } from "./hotel-providers/aggregate";
import { decideHotelMatch, distanceKm, hotelNameScore } from "./hotel-providers/matching";
import { expediaNotOpenBook, littleEmperorsBook, littleEmperorsCancel } from "./hotel-providers/outcomes";
import { littleEmperorsPort } from "./hotel-supplier";
import { priceStayOffer, type HotelOffer, type PricedStay } from "./hotel-search";
import { searchPlace } from "./expedia/places";
import type { NormalizedRate } from "./hotel-providers/types";

function stay(partial: HotelOffer): PricedStay {
  const priced = priceStayOffer(partial);
  assert.ok(priced);
  return priced;
}

function expediaRate(partial: Partial<NormalizedRate> & Pick<NormalizedRate, "providerHotelId" | "hotel">): NormalizedRate {
  const price = partial.price || {
    totalInclusiveCents: 30000,
    currency: "EUR",
    baseRateCents: 25000,
    taxesAndServiceFeesCents: 5000,
    dueAtPropertyCents: 0,
    strikethroughCents: null,
    payNowCents: 30000,
    payLaterCents: 0,
  };
  return {
    provider: "expedia",
    canonicalId: null,
    providerRateToken: { propertyId: partial.providerHotelId },
    roomName: partial.room?.label || "Chambre",
    board: { code: "RO", label: "Sans repas" },
    taxesIncludedCents: price.taxesAndServiceFeesCents,
    taxesExcludedCents: price.dueAtPropertyCents,
    dueAtPropertyCents: price.dueAtPropertyCents,
    commission: null,
    paymentMode: "supplier_collect",
    rapidProfile: null,
    rateType: null,
    room: { label: "Chambre" },
    currency: "EUR",
    price,
    agency: {
      commissionPct: null,
      commissionCents: null,
    },
    cancellation: { refundable: false, freeUntil: null, penalties: [], text: "Non remboursable." },
    payment: { collect: "supplier", merchantOfRecord: "supplier", needsCard: true },
    perks: [],
    legalLines: ["Taxes et frais groupés."],
    expiresAt: "2026-12-01T00:00:00.000Z",
    ...partial,
    hotel: partial.hotel,
    providerHotelId: partial.providerHotelId,
    netCents: partial.netCents ?? partial.price?.totalInclusiveCents ?? price.totalInclusiveCents,
  };
}

test("rapprochement : GPS et nom confirment, sans GPS le même nom est à revoir", () => {
  assert.ok((distanceKm({ lat: 48.868, lng: 2.328 }, { lat: 48.8681, lng: 2.3281 }) || 99) < 0.15);
  assert.equal(hotelNameScore("Ritz Paris", "Hôtel Ritz Paris", "Paris"), 1);
  const confirmed = decideHotelMatch(
    { name: "Ritz Paris", city: "Paris", lat: 48.868, lng: 2.328 },
    { name: "Hôtel Ritz Paris", city: "Paris", address: "15 Place Vendôme", lat: 48.86805, lng: 2.32805 }
  );
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.method, "geo_name");
  assert.ok(confirmed.confidence > 0 && confirmed.confidence <= 1);
  const review = decideHotelMatch(
    { name: "Four Seasons George V", city: "Paris" },
    { name: "Four Seasons Hotel George V", city: "Paris", address: "31 avenue George V" }
  );
  assert.equal(review.status, "proposed");
  const far = decideHotelMatch(
    { name: "Ritz Paris", city: "Paris", lat: 48.868, lng: 2.328 },
    { name: "Plaza Athénée", city: "Paris", lat: 48.866, lng: 2.303 }
  );
  assert.equal(far.status, "none");
  const across = decideHotelMatch(
    { name: "Four Seasons Hotel George V", city: "Champs-Élysées" },
    { name: "Four Seasons George V Hotel", city: "Paris" }
  );
  assert.equal(across.status, "none");
  const vienna = decideHotelMatch(
    { name: "Grand Hotel Mercure Biedermeier Wien", city: "Vienna" },
    { name: "Grand Hotel Wien", city: "Vienna" }
  );
  assert.equal(vienna.status, "none");
  const brands = decideHotelMatch(
    { name: "Tivoli Avenida Liberdade", city: "Lisbon", lat: 38.72, lng: -9.145 },
    { name: "Avani Avenida Liberdade", city: "Lisbon", lat: 38.7201, lng: -9.1451 }
  );
  assert.equal(brands.status, "none");
});

test("une recherche par nom d’hôtel garde la ville après la virgule", () => {
  const named = searchPlace("Four Seasons Hotel George V, Paris", "Four Seasons Hotel George V, Paris");
  assert.equal(named.city, "Paris");
  assert.equal(named.hotelName, "Four Seasons Hotel George V");
  assert.ok(named.coords);
  const city = searchPlace("Paris", "Paris");
  assert.equal(city.hotelName, null);
  assert.equal(city.city, "Paris");
  assert.ok(city.coords);
});

test("le George V RateHawk rejoint la carte seulement avec un point GPS", () => {
  const price = {
    totalInclusiveCents: 187400,
    totalInclusive: "1874.00",
    retailCents: 242500,
    retail: "2425.00",
    currency: "EUR",
    baseRateCents: null,
    taxesAndServiceFeesCents: null,
    dueAtPropertyCents: 3186,
    strikethroughCents: null,
    payNowCents: 187400,
    payLaterCents: 3186,
  };
  const le = stay({
    account: "little_emperors",
    hotelName: "Four Seasons Hotel George V, Paris",
    city: "Paris",
    proposed: 3991.86,
    currency: "EUR",
    coords: { lat: 48.8687, lng: 2.3008 },
  });
  const folded = foldProviderRates({
    stays: [le],
    expedia: [],
    nights: 1,
    audience: "agent",
    extra: [
      expediaRate({
        provider: "ratehawk",
        providerHotelId: "99",
        hotel: { name: "Four Seasons George V Hotel", city: "Paris", coords: { lat: 48.8688, lng: 2.3009 } },
        price,
      }),
    ],
  });
  assert.equal(folded.created.length, 0);
  assert.equal(folded.updates[0]?.compares.length, 2);
  const ratehawk = folded.updates[0]?.compares.find((rate) => rate.label === "RateHawk");
  assert.equal(ratehawk?.sellCents, 187400);
  assert.equal(ratehawk?.dueAtPropertyCents, 3186);
  assert.equal(folded.updates[0]?.compares.some((rate) => rate.label === "RateHawk"), true);
  assert.equal(folded.updates[0]?.compares.some((rate) => rate.label === "Little Emperors"), true);

  const apart = foldProviderRates({
    stays: [
      stay({
        account: "little_emperors",
        hotelName: "Four Seasons Hotel George V, Paris",
        city: "Paris",
        proposed: 3991.86,
        currency: "EUR",
      }),
    ],
    expedia: [],
    nights: 1,
    audience: "agent",
    extra: [
      expediaRate({
        provider: "ratehawk",
        providerHotelId: "99",
        hotel: { name: "Four Seasons George V Hotel", city: "Paris" },
        price,
      }),
    ],
  });
  assert.equal(apart.updates.length, 0);
  assert.equal(apart.reviews.length, 1);
  assert.equal(apart.created.length, 1);
});

test("RateHawk sans coordonnées reste une carte, avec le lien de la fiche", () => {
  const folded = foldProviderRates({
    stays: [],
    expedia: [],
    extra: [
      expediaRate({
        provider: "ratehawk",
        providerHotelId: "99",
        providerRateToken: { checkIn: "2027-01-15", checkOut: "2027-01-17" },
        hotel: { name: "Hôtel de Crillon", city: "Paris" },
      }),
    ],
    nights: 2,
    audience: "agent",
  });
  assert.equal(folded.created.length, 1);
  assert.equal(folded.created[0].stay.hotelName, "Hôtel de Crillon");
  assert.equal(folded.created[0].compares[0].label, "RateHawk");
  assert.equal(folded.created[0].compares[0].detailHref, "/admin/ratehawk?hid=99&arrivee=2027-01-15&depart=2027-01-17");
});

test("fusion : deux offres confirmées côte à côte, un nom éloigné reste une carte", () => {
  const le = stay({
    account: "little_emperors",
    hotelName: "Ritz Paris",
    city: "Paris",
    proposed: 280,
    currency: "EUR",
    hotelId: 42,
    coords: { lat: 48.868, lng: 2.328 },
    benefits: ["Petit-déjeuner"],
  });
  const george = stay({
    account: "little_emperors",
    hotelName: "Four Seasons George V",
    city: "Paris",
    proposed: 500,
    currency: "EUR",
  });
  const folded = foldProviderRates({
    stays: [le, george],
    nights: 2,
    audience: "client",
    expedia: [
      expediaRate({
        providerHotelId: "4242",
        hotel: { name: "Hôtel Ritz Paris", city: "Paris", coords: { lat: 48.86805, lng: 2.32805 } },
        price: {
          totalInclusiveCents: 24000,
          currency: "EUR",
          baseRateCents: null,
          taxesAndServiceFeesCents: 2500,
          dueAtPropertyCents: 1000,
          strikethroughCents: null,
          payNowCents: 24000,
          payLaterCents: 1000,
        },
      }),
      expediaRate({
        providerHotelId: "77",
        hotel: { name: "Four Seasons Hotel George V", city: "Paris" },
      }),
      expediaRate({
        providerHotelId: "88",
        hotel: { name: "Hôtel de Crillon", city: "Paris" },
      }),
    ],
  });
  assert.equal(folded.updates.length, 1);
  assert.equal(folded.updates[0]?.hotelKey, le.hotelKey);
  assert.equal(folded.updates[0]?.compares.length, 2);
  assert.equal(folded.updates[0]?.compares[0]?.label, "Offre membre");
  assert.equal(folded.updates[0]?.compares[1]?.label, "Expedia");
  assert.equal(folded.updates[0]?.compares[1]?.sellCents, 24000);
  assert.equal(folded.updates[0]?.compares[1]?.taxesCents, 2500);
  assert.equal(JSON.stringify(folded.updates).includes("Autre tarif"), false);
  const georgeUpdate = folded.updates.find((item) => item.hotelKey === george.hotelKey);
  assert.equal(georgeUpdate, undefined);
  assert.equal(folded.reviews.length, 1);
  assert.equal(folded.created.length, 2);
  assert.equal(folded.created[0]?.compares[0]?.bookable, false);

  const agent = foldProviderRates({
    stays: [le],
    nights: 2,
    audience: "agent",
    expedia: [
      expediaRate({
        providerHotelId: "4242",
        hotel: { name: "Hôtel Ritz Paris", city: "Paris", coords: { lat: 48.86805, lng: 2.32805 } },
      }),
    ],
  });
  assert.deepEqual(
    agent.updates[0]?.compares.map((rate) => rate.label),
    ["Little Emperors", "Expedia"]
  );
});

test("Little Emperors : réserver et annuler restent les issues du port actuel", () => {
  const input = {
    idempotencyKey: "stay-1",
    hotelName: "Ritz",
    checkIn: "2026-12-01",
    checkOut: "2026-12-04",
    netCents: 25000,
    currency: "EUR",
    expiresAt: "2026-12-01T00:00:00.000Z",
    partnerRate: true,
  };
  const quote = { ...input, sellCents: input.netCents };
  assert.deepEqual(littleEmperorsBook(true, input), { ok: true, outcome: littleEmperorsPort(true).book(quote) });
  assert.deepEqual(littleEmperorsBook(false, input), { ok: false, reason: "not_contracted" });
  assert.deepEqual(littleEmperorsCancel(true, { idempotencyKey: "stay-1", confirmation: null, paid: false }), {
    ok: false,
    reason: "not_contracted",
  });
  const closed = expediaNotOpenBook();
  assert.equal(closed.ok, false);
  if (!closed.ok) assert.equal(closed.reason, "not_open");
});
