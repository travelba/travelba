import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { planCanonicalSeed, type CatalogHotel } from "./hotel-providers/canonical";
import { activeHotelProviders, ratehawkHotelProvider } from "./hotel-providers/registry";
import {
  RATEHAWK_ADAPTER_RATE_LIMIT,
  limitRatehawkCards,
  searchRatehawkRates,
  type RatehawkAdapterQuery,
  type RatehawkSearchPost,
} from "./hotel-providers/ratehawk-search";
import { loadRatehawkConfig, ratehawkSearchEnabled, ratehawkSearchTimeoutSeconds, type RatehawkConfig } from "./ratehawk/config";
import type { EtgCall } from "./ratehawk/client";

const root = process.cwd();

const config = {
  environment: "sandbox",
  baseUrl: "https://api-sandbox.ratehawk.com",
  keyId: "key",
  apiKey: "secret",
  proxy: null,
  paymentType: "deposit",
  priceIncreasePercent: 10,
  marginPercent: 12,
  searchTimeoutSeconds: 30,
  prebookTimeoutMs: 60_000,
  bookingCutoffSeconds: 180,
  orderInfoDelaySeconds: 60,
  currency: "EUR",
  language: "fr",
  agencyEmail: "agence@travelba.fr",
  agencyPhone: "12345",
  webhookToken: "",
} satisfies RatehawkConfig;

const stay: RatehawkAdapterQuery = {
  checkIn: "2027-03-10",
  checkOut: "2027-03-12",
  rooms: [{ adults: 2, children: [{ age: 4 }] }],
  city: "Paris",
  residency: "IT",
};

function ok(data: unknown): EtgCall {
  return { httpStatus: 200, status: "ok", error: null, data, durationMs: 1 };
}

function deposit(show: string, amount: string, extra: Record<string, unknown> = {}) {
  return {
    type: "deposit",
    amount,
    currency_code: extra.currency_code || "EUR",
    show_amount: show,
    show_currency_code: "EUR",
    ...extra,
  };
}

function crillonRates() {
  return [
    {
      book_hash: "h-suite",
      room_name: "Suite",
      meal: "breakfast",
      payment_options: {
        payment_types: [
          deposit("900.00", "820.00", {
            currency_code: "USD",
            commission_info: {
              show: { amount_gross: "900.00", amount_net: "80.00", amount_commission: "10.00" },
              charge: { amount_gross: "900.00", amount_net: "80.00", amount_commission: "10.00" },
            },
            tax_data: {
              taxes: [
                { name: "vat", included_by_supplier: true, amount: "8.00", currency_code: "EUR" },
                { name: "city_tax", included_by_supplier: false, amount: "12.50", currency_code: "EUR" },
              ],
            },
            cancellation_penalties: {
              free_cancellation_before: "2026-11-01T18:00:00",
              policies: [
                { start_at: null, end_at: "2026-11-01T18:00:00", amount_show: "0.00", amount_charge: "0.00" },
                { start_at: "2026-11-01T18:00:00", end_at: null, amount_show: "80.00", amount_charge: "80.00" },
              ],
            },
          }),
        ],
      },
    },
    {
      book_hash: "h-standard",
      room_name: "Standard",
      meal: "nomeal",
      payment_options: {
        payment_types: [
          deposit("200.00", "120.00", {
            cancellation_penalties: {
              free_cancellation_before: null,
              policies: [{ start_at: "2026-12-01T00:00:00", end_at: null, percent: "100" }],
            },
          }),
        ],
      },
    },
    {
      book_hash: "h-deluxe",
      room_name: "Deluxe",
      meal: "half-board",
      payment_options: { payment_types: [deposit("100.00", "300.00")] },
    },
    {
      book_hash: "h-hotel",
      room_name: "Ignorée",
      meal: "nomeal",
      payment_options: {
        payment_types: [{ type: "hotel", amount: "10.00", currency_code: "EUR", show_amount: "10.00", show_currency_code: "EUR" }],
      },
    },
  ];
}

function crillonHotel() {
  return {
    hid: 902,
    name: "Hotel de Crillon",
    address: "10 place de la Concorde",
    country_code: "fr",
    star_rating: 5,
    latitude: 48.868,
    longitude: 2.3215,
    rates: crillonRates(),
  };
}

function memoryOfCrillon() {
  const le: CatalogHotel = {
    supplier: "little_emperors",
    id: "10",
    name: "Hôtel de Crillon",
    city: "Paris",
    latitude: 48.8679,
    longitude: 2.3214,
  };
  const seeded = planCanonicalSeed({ pairs: [], hotels: [le], existing: { canonicals: [], links: [] } });
  return { canonicals: seeded.canonicals, links: seeded.links, hotels: [le] };
}

test("le délai de l’adaptateur se lit à part, l’écran reste à 30 s", () => {
  assert.equal(ratehawkSearchTimeoutSeconds({}), 30);
  assert.equal(ratehawkSearchTimeoutSeconds({ RATEHAWK_SEARCH_TIMEOUT_SECONDS: "5" }), 5);
  assert.equal(ratehawkSearchTimeoutSeconds({ RATEHAWK_SEARCH_TIMEOUT_SECONDS: "0" }), 1);
  assert.equal(ratehawkSearchTimeoutSeconds({ RATEHAWK_SEARCH_TIMEOUT_SECONDS: "1000" }), 100);
  assert.equal(ratehawkSearchTimeoutSeconds({ RATEHAWK_SEARCH_TIMEOUT_SECONDS: "abc" }), 30);
  const fixed = loadRatehawkConfig({
    RATEHAWK_ENV: "sandbox",
    RATEHAWK_KEY_ID: "key",
    RATEHAWK_API_KEY: "secret",
    RATEHAWK_SEARCH_TIMEOUT_SECONDS: "5",
  });
  assert.equal(fixed.searchTimeoutSeconds, 30);
  assert.equal(Number.isFinite(RATEHAWK_ADAPTER_RATE_LIMIT), false);
});

test("RateHawk coupé ne part pas, et une erreur revient sans exception", async () => {
  const query = { ...stay, hids: [902] };
  const off = await ratehawkHotelProvider().search(query, {
    post: async () => {
      throw new Error("appel");
    },
  });
  assert.equal(off.ok, true);
  if (off.ok) {
    assert.equal(off.enabled, false);
    assert.equal(off.rates.length, 0);
  }
  assert.equal(ratehawkHotelProvider().configured(), false);
  assert.equal(activeHotelProviders().some((provider) => provider.id === "ratehawk"), false);
  assert.equal(
    ratehawkSearchEnabled({ RATEHAWK_SEARCH_ENABLED: "1", RATEHAWK_KEY_ID: "key", RATEHAWK_API_KEY: "secret" }),
    true
  );

  const broken = await searchRatehawkRates(query, {
    enabled: () => true,
    config,
    post: async () => {
      throw new Error("boom secret");
    },
  });
  assert.equal(broken.ok, false);
  if (!broken.ok) {
    assert.equal(broken.error.includes("boom"), false);
    assert.equal(broken.error.includes("secret"), false);
  }
  const timedOut = await searchRatehawkRates(query, {
    enabled: () => true,
    config,
    post: async () => ({ httpStatus: 0, status: null, error: "timeout", data: null, durationMs: 1 }),
  });
  assert.equal(timedOut.ok, false);
  if (!timedOut.ok) assert.match(timedOut.error, /pas répondu à temps/);
  const refused = await searchRatehawkRates(query, {
    enabled: () => true,
    config,
    post: async () => ({ httpStatus: 500, status: "error", error: "unknown", data: null, durationMs: 1 }),
  });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.match(refused.error, /échoué\. \(unknown\)/);
  let called = false;
  const empty = await searchRatehawkRates(
    { ...stay },
    {
      enabled: () => true,
      config,
      post: async () => {
        called = true;
        return ok({ hotels: [] });
      },
    }
  );
  assert.equal(called, false);
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.error, "Recherche incomplète.");
});

test("une recherche géo renvoie chaque tarif, au net, sur la fiche canonique", async () => {
  const calls: { path: string; body: Record<string, unknown>; timeoutMs: number }[] = [];
  const post: RatehawkSearchPost = async (path, body, timeoutMs) => {
    calls.push({ path, body: body as Record<string, unknown>, timeoutMs });
    return ok({ hotels: [crillonHotel()] });
  };
  const memory = memoryOfCrillon();
  const result = await searchRatehawkRates(
    { ...stay, coords: { lat: 48.868, lng: 2.321 }, memory },
    { enabled: () => true, config, timeoutSeconds: 7, post }
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/api/b2b/v3/search/serp/geo/");
  assert.equal(calls[0].timeoutMs, 12_000);
  assert.equal(calls[0].body.timeout, 7);
  assert.equal(calls[0].body.language, "fr");
  assert.equal(calls[0].body.residency, "it");
  assert.equal(calls[0].body.currency, "EUR");
  assert.equal(calls[0].body.latitude, 48.868);
  assert.equal(calls[0].body.longitude, 2.321);
  assert.equal(calls[0].body.radius, 5_000);
  assert.deepEqual(calls[0].body.guests, [{ adults: 2, children: [4] }]);
  assert.equal(calls.some((call) => /prebook|\/book\//.test(call.path)), false);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.enabled, true);
  assert.deepEqual(
    result.rates.map((rate) => rate.roomName),
    ["Suite", "Standard", "Deluxe"]
  );
  assert.deepEqual(
    result.rates.map((rate) => rate.netCents),
    [8000, 12000, 30000]
  );
  const suite = result.rates[0];
  assert.equal(suite.provider, "ratehawk");
  assert.equal(suite.canonicalId, memory.canonicals[0]?.id);
  assert.equal(suite.providerHotelId, "902");
  assert.equal(suite.currency, "EUR");
  assert.equal(suite.price.totalInclusiveCents, 8000);
  assert.equal(suite.board.code, "BB");
  assert.equal(suite.board.label, "Petit-déjeuner");
  assert.equal(suite.commission?.amountCents, 1000);
  assert.equal(suite.commission?.percent, 1.11);
  assert.equal(suite.taxesIncludedCents, 800);
  assert.equal(suite.taxesExcludedCents, 1250);
  assert.equal(suite.dueAtPropertyCents, 1250);
  assert.equal(suite.paymentMode, "deposit");
  assert.equal(suite.rapidProfile, null);
  assert.equal(suite.cancellation.refundable, true);
  assert.equal(suite.cancellation.freeUntil, "2026-11-01T18:00:00");
  assert.equal(suite.cancellation.penalties[1]?.kind, "amount");
  assert.equal(suite.cancellation.penalties[1]?.value, "80.00");
  assert.equal(suite.hotel.name, "Hotel de Crillon");
  assert.equal(suite.hotel.city, "Paris");
  assert.equal(suite.hotel.country, "FR");
  assert.equal(suite.hotel.stars, 5);
  assert.equal(suite.hotel.address, "10 place de la Concorde");
  assert.deepEqual(suite.hotel.coords, { lat: 48.868, lng: 2.3215 });
  assert.deepEqual(suite.providerRateToken, { bookHash: "h-suite", checkIn: "2027-03-10", checkOut: "2027-03-12" });
  const standard = result.rates[1];
  assert.equal(standard.commission, null);
  assert.equal(standard.board.code, "RO");
  assert.equal(standard.cancellation.refundable, false);
  assert.equal(standard.cancellation.penalties[0]?.kind, "percent");
  assert.equal(standard.cancellation.penalties[0]?.value, "100");
  assert.equal(result.rates[2].board.code, "HB");
  assert.equal(result.rates[2].board.label, "Demi-pension");
  assert.equal(result.rates.every((rate) => rate.canonicalId === suite.canonicalId), true);
  assert.equal(result.memory.canonicals.length, 1);
  assert.equal(
    result.memory.links.some((link) => link.provider === "ratehawk" && link.providerHotelId === "902" && link.status === "confirmed"),
    true
  );
  const dumped = JSON.stringify(result.rates);
  assert.equal(dumped.includes("1008"), false);
  assert.equal(dumped.includes("820.00"), false);
  assert.equal(dumped.includes("sell"), false);
});

test("la région et la liste d’hôtels gardent toutes les chambres", async () => {
  const regionCalls: string[] = [];
  const region = await searchRatehawkRates(
    { ...stay, regionId: 2734 },
    {
      enabled: () => true,
      config,
      timeoutSeconds: 7,
      post: async (path, body) => {
        regionCalls.push(path);
        assert.equal((body as { region_id?: number }).region_id, 2734);
        return ok({
          hotels: [
            crillonHotel(),
            {
              hid: 77,
              name: "Villa Isolée",
              rates: [
                {
                  book_hash: "h-villa",
                  room_name: "Chambre",
                  meal: "nomeal",
                  payment_options: { payment_types: [deposit("40.00", "40.00")] },
                },
              ],
            },
          ],
        });
      },
    }
  );
  assert.deepEqual(regionCalls, ["/api/b2b/v3/search/serp/region/"]);
  assert.equal(region.ok, true);
  if (region.ok) {
    assert.equal(region.rates.length, 4);
    assert.equal(region.rates[0].roomName, "Chambre");
    assert.equal(region.rates[0].netCents, 4000);
    assert.equal(region.memory.canonicals.length, 2);
    assert.equal(new Set(region.rates.map((rate) => rate.canonicalId)).size, 2);
  }

  const sent: number[] = [];
  const byHid = await searchRatehawkRates(
    { ...stay, hids: [902, 902, 77], regionId: 2734, coords: { lat: 48.86, lng: 2.32 } },
    {
      enabled: () => true,
      config,
      post: async (path, body) => {
        assert.equal(path, "/api/b2b/v3/search/hp/");
        const hid = (body as { hid: number }).hid;
        assert.equal((body as { hids?: unknown }).hids, undefined);
        sent.push(hid);
        const hotel =
          hid === 902
            ? crillonHotel()
            : {
                hid,
                name: "Villa Isolée",
                rates: [
                  {
                    book_hash: "h-villa",
                    room_name: "Chambre",
                    meal: "nomeal",
                    payment_options: { payment_types: [deposit("40.00", "40.00")] },
                  },
                ],
              };
        return ok({ hotels: [hotel] });
      },
    }
  );
  assert.deepEqual(sent, [902, 77]);
  assert.equal(byHid.ok, true);
  if (byHid.ok) assert.equal(byHid.rates.length, 4);

  let chunks = 0;
  const tooMany = await searchRatehawkRates(
    { ...stay, hids: Array.from({ length: 301 }, (_, index) => index + 1) },
    {
      enabled: () => true,
      config,
      post: async (_path, body) => {
        chunks += 1;
        const hids = (body as { hids: number[] }).hids;
        if (chunks === 1) {
          assert.equal(hids.length, 300);
          return ok({ hotels: [] });
        }
        assert.equal(hids, [301]);
        return { httpStatus: 0, status: null, error: "timeout", data: null, durationMs: 1 };
      },
    }
  );
  assert.equal(chunks, 2);
  assert.equal(tooMany.ok, false);
});

test("un lien rejeté ne rattache pas le tarif, réserver reste fermé", async () => {
  const memory = memoryOfCrillon();
  memory.links.push({
    canonicalId: memory.canonicals[0]?.id || "canon:refus",
    provider: "ratehawk",
    providerHotelId: "900",
    providerName: "Hôtel Refusé",
    confidence: 1,
    method: "manual",
    status: "rejected",
  });
  const before = memory.links.length;
  const result = await searchRatehawkRates(
    { ...stay, hids: [900], memory },
    {
      enabled: () => true,
      config,
      post: async () =>
        ok({
          hotels: [
            {
              hid: 900,
              name: "Hôtel Refusé",
              rates: [
                {
                  book_hash: "h-refus",
                  room_name: "Chambre",
                  meal: "nomeal",
                  payment_options: { payment_types: [deposit("50.00", "50.00")] },
                },
              ],
            },
          ],
        }),
    }
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.rates.length, 1);
    assert.equal(result.rates[0].canonicalId, null);
    assert.equal(result.memory.links.length, before);
    assert.equal(result.memory.canonicals.length, memory.canonicals.length);
  }
  const provider = ratehawkHotelProvider();
  const quote = {
    idempotencyKey: "k",
    hotelName: "Crillon",
    checkIn: "2027-03-10",
    checkOut: "2027-03-12",
    netCents: 8000,
    currency: "EUR",
    expiresAt: "2027-03-01T00:00:00.000Z",
    partnerRate: false,
  };
  assert.deepEqual(provider.priceCheck(quote, "2027-03-01T00:00:00.000Z"), { ok: false, reason: "not_open" });
  assert.deepEqual(provider.book(quote), { ok: false, reason: "not_open" });
  assert.deepEqual(provider.cancel({ idempotencyKey: "k", confirmation: null, paid: false }), { ok: false, reason: "not_open" });
  assert.equal(provider.capabilities.bookApi, false);
});

test("un nom absent est repris du catalogue RateHawk", async () => {
  const named = await searchRatehawkRates(
    { ...stay, coords: { lat: 48.868, lng: 2.328 } },
    {
      enabled: () => true,
      config,
      loadCatalogFacts: async (hids) => {
        assert.deepEqual(hids, [847291]);
        return new Map([
          [
            847291,
            {
              name: "Hôtel Ritz Paris",
              address: "15 Place Vendôme",
              city: "Paris",
              latitude: 48.868,
              longitude: 2.3287,
              countryCode: "FR",
              stars: 5,
            },
          ],
        ]);
      },
      post: async () =>
        ok({
          hotels: [
            {
              hid: 847291,
              rates: [
                {
                  book_hash: "h-ritz",
                  room_name: "Chambre",
                  meal: "breakfast",
                  payment_options: { payment_types: [deposit("900.00", "800.00")] },
                },
              ],
            },
          ],
        }),
    }
  );
  assert.equal(named.ok, true);
  if (!named.ok) return;
  assert.equal(named.rates[0]?.hotel.name, "Hôtel Ritz Paris");
  assert.equal(named.rates[0]?.hotel.address, "15 Place Vendôme");
  assert.equal(named.rates[0]?.hotel.city, "Paris");
  assert.equal(named.rates[0]?.hotel.coords?.lat, 48.868);
});

function pageRate(room: string, amount: string, refundable: boolean, commission?: string) {
  return {
    book_hash: `h-${room}`,
    room_name: room,
    meal: refundable ? "breakfast" : "nomeal",
    payment_options: {
      payment_types: [
        deposit(amount, amount, {
          ...(commission
            ? { commission_info: { charge: { amount_gross: amount, amount_commission: commission } } }
            : {}),
          cancellation_penalties: {
            free_cancellation_before: refundable ? "2027-01-01T18:00:00" : null,
            policies: [],
          },
        }),
      ],
    },
  };
}

test("une recherche par nom interroge hotelpage et garde tous les tarifs", async () => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const result = await searchRatehawkRates(
    { ...stay, residency: undefined, hids: [7947215, 7947215], currency: "EUR" },
    {
      enabled: () => true,
      config,
      post: async (path, body) => {
        calls.push({ path, body: body as Record<string, unknown> });
        return ok({
          hotels: [
            {
              hid: 7947215,
              name: "Four Seasons Hotel George V",
              rates: [
                pageRate("Suite", "3000.00", true),
                pageRate("Chambre cour", "1600.00", false),
                pageRate("Deluxe", "2500.00", false),
                pageRate("Supérieure", "1840.00", false),
                pageRate("Deluxe jardin", "2100.00", true),
                pageRate("Supérieure vue", "1924.00", true, "15.00"),
              ],
            },
          ],
        });
      },
    }
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.path, "/api/b2b/v3/search/hp/");
  assert.equal(calls[0]?.body.hid, 7947215);
  assert.equal(calls[0]?.body.hids, undefined);
  assert.equal(calls[0]?.body.residency, "fr");
  assert.equal(calls[0]?.body.currency, "EUR");
  assert.deepEqual(calls[0]?.body.guests, [{ adults: 2, children: [4] }]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.rates.length, 6);
  assert.deepEqual(
    result.rates.map((rate) => rate.netCents),
    [160000, 184000, 192400, 210000, 250000, 300000]
  );
  assert.deepEqual(
    result.rates.map((rate) => rate.cancellation.refundable),
    [false, false, true, true, false, true]
  );
  const flexible = result.rates.find((rate) => rate.netCents === 192400);
  assert.equal(flexible?.roomName, "Supérieure vue");
  assert.equal(flexible?.commission?.amountCents, 1500);
  assert.equal(flexible?.currency, "EUR");
});

test("trois hôtels précis passent par hotelpage, quatre restent sur la liste", async () => {
  const precise: string[] = [];
  const three = await searchRatehawkRates(
    { ...stay, hids: [11, 12, 13] },
    {
      enabled: () => true,
      config,
      post: async (path, body) => {
        precise.push(path);
        const hid = (body as { hid: number }).hid;
        return ok({
          hotels: [
            {
              hid,
              name: `Hôtel ${hid}`,
              rates: [pageRate("Chambre", "100.00", true), pageRate("Suite", "200.00", false)],
            },
          ],
        });
      },
    }
  );
  assert.deepEqual(precise, [
    "/api/b2b/v3/search/hp/",
    "/api/b2b/v3/search/hp/",
    "/api/b2b/v3/search/hp/",
  ]);
  assert.equal(three.ok, true);
  if (three.ok) assert.equal(three.rates.length, 6);

  const listed: string[] = [];
  const four = await searchRatehawkRates(
    { ...stay, hids: [11, 12, 13, 14] },
    {
      enabled: () => true,
      config,
      post: async (path, body) => {
        listed.push(path);
        assert.deepEqual((body as { hids: number[] }).hids, [11, 12, 13, 14]);
        return ok({ hotels: [] });
      },
    }
  );
  assert.deepEqual(listed, ["/api/b2b/v3/search/serp/hotels/"]);
  assert.equal(four.ok, true);

  const cappedPaths: string[] = [];
  const capped = await searchRatehawkRates(
    { ...stay, hids: [7947215], rateLimit: 4 },
    {
      enabled: () => true,
      config,
      post: async (path) => {
        cappedPaths.push(path);
        return ok({
          hotels: [
            {
              hid: 7947215,
              name: "Four Seasons Hotel George V",
              rates: [
                pageRate("A", "100.00", false),
                pageRate("B", "200.00", true),
                pageRate("C", "300.00", false),
                pageRate("D", "400.00", true),
                pageRate("E", "500.00", false),
              ],
            },
          ],
        });
      },
    }
  );
  assert.deepEqual(cappedPaths, ["/api/b2b/v3/search/serp/hotels/"]);
  assert.equal(capped.ok, true);
  if (capped.ok) assert.equal(capped.rates.length, 4);
});

test("une ville résout un slug et écarte un hôtel sans nom", async () => {
  const result = await searchRatehawkRates(
    { ...stay, regionId: 2734, city: "Paris", rateLimit: 4 },
    {
      enabled: () => true,
      config,
      post: async () =>
        ok({
          hotels: [
            { hid: 10480189, id: "hotel_10480189", rates: [pageRate("Chambre", "100.00", true)] },
            { hid: 8583792, id: "hotel_le_bristol_paris", rates: [pageRate("Chambre", "200.00", true)] },
          ],
        }),
    }
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.rates.length, 1);
  assert.equal(result.rates[0]?.providerHotelId, "8583792");
  assert.equal(result.rates[0]?.hotel.name, "Hotel Le Bristol Paris");
  assert.equal(result.memory.canonicals.some((row) => row.id.includes("10480189")), false);
  assert.equal(result.memory.canonicals.some((row) => row.id.startsWith("canon:hotel|")), false);
  assert.match(result.memory.canonicals[0]?.id || "", /bristol/);
});

test("un plafond de destination garde les hôtels demandés et peu de tarifs", async () => {
  const kept = limitRatehawkCards(
    [
      { hid: 2, name: "B", address: null, star_rating: null, region_id: null, rates: [], images: [] },
      { hid: 1, name: "A", address: null, star_rating: null, region_id: null, rates: [], images: [] },
    ],
    [1],
    1
  );
  assert.deepEqual(kept.map((hotel) => hotel.hid), [1]);
  const result = await searchRatehawkRates(
    { ...stay, hids: [902], rateLimit: 1, hotelCap: 1 },
    {
      enabled: () => true,
      config,
      timeoutSeconds: 7,
      post: async () => ok({ hotels: [crillonHotel(), { ...crillonHotel(), hid: 903, name: "Autre" }] }),
    }
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.rates.length, 1);
  assert.equal(result.rates[0]?.providerHotelId, "902");
});

test("l’écran, la certification et le parcours client ne prennent pas l’adaptateur", () => {
  const search = readFileSync(join(root, "lib/crm/ratehawk/search.ts"), "utf8");
  assert.match(search, /rateLimit = RATEHAWK_SERP_RATE_LIMIT/);
  const route = readFileSync(join(root, "app/api/admin/ratehawk/search/route.ts"), "utf8");
  assert.equal(route.includes("RATEHAWK_ADAPTER_RATE_LIMIT"), false);
  assert.match(route, /searchGeo\(/);
  const lookup = readFileSync(join(root, "lib/crm/ratehawk/lookup.ts"), "utf8");
  assert.equal(lookup.includes("RATEHAWK_ADAPTER_RATE_LIMIT"), false);
  const client = readFileSync(join(root, "app/api/client/hotels/search/route.ts"), "utf8");
  assert.equal(client.includes("hotel-providers"), false);
  assert.equal(client.includes("ratehawk"), false);
  const hotelSearch = readFileSync(join(root, "lib/crm/hotel-search.ts"), "utf8");
  assert.equal(hotelSearch.includes("ratehawk-search"), false);
  assert.equal(hotelSearch.includes("ratehawkHotelProvider"), false);
  const account = readFileSync(join(root, "components/account/HotelSearch.tsx"), "utf8");
  assert.equal(account.includes("hotel-providers"), false);
  const adapter = readFileSync(join(root, "lib/crm/hotel-providers/ratehawk-search.ts"), "utf8");
  assert.doesNotMatch(adapter, /prebook|\/book\//);
});
