import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { assignCatalogCountries, leCancellationText, ratesFromLeAvailability, searchLittleEmperorsRates } from "./hotel-providers/little-emperors-provider";
import { LE_CITY_HOTEL_CAP, littleEmperorsCityPreferIds, pairedLittleEmperorsIds } from "./hotel-providers/search-bounds";
import { activeHotelRateProviders } from "./hotel-providers/registry";
import type { CanonicalMemory, SupplierLinkRecord } from "./hotel-providers/canonical";
import type { NormalizedRate } from "./hotel-providers/types";

const root = process.cwd();
const NOW = new Date("2026-06-01T12:00:00.000Z");

function payload() {
  return [
    {
      hotel_id: 15,
      hotel_name: "Le Bristol",
      session_id: "SESS-BRISTOL",
      is_available: true,
      hotel_info: {
        location: "Paris, France",
        address: "112 rue du Faubourg Saint-Honoré",
        country_code: "FR",
        star_rating: 5,
        coords: [48.8717, 2.3146],
        benefits: ["Daily breakfast"],
        benefits_footnotes: ["Offert pour deux personnes."],
        images: [{ url: "https://cdn.example/bristol.jpg" }],
      },
      room_types: [
        {
          name: "Deluxe",
          images: [{ url: "https://cdn.example/deluxe.jpg" }, { url: "http://insecure.example/x.jpg" }],
          rates: [
            {
              title: "Room only",
              rate_index: "RATE-300",
              total_to_book: 300,
              rate: 100,
              net: 10,
              net_rate: 50,
              currency_code: "EUR",
              can_cancel: false,
              cancellation_policy: "Non refundable",
              requires_cvc: false,
              payment_description: "No deposit",
            },
          ],
        },
        {
          name: "Suite",
          rates: [
            {
              title: "Flexible",
              rate_index: "RATE-223",
              total_to_book: 223.83,
              total_to_book_in_requested_currency: 223.83,
              requested_currency_code: "EUR",
              rate: 200,
              currency_code: "EUR",
              can_cancel: true,
              cancellation_policy: "Free cancellation before 18:00",
              cancellation_deadline: "2026-11-01T18:00:00Z",
              benefits: ["Half board"],
              commission_percentage: "10",
              requires_cvc: true,
              payment_description: "Guarantee",
              taxes: [
                { amount: 20, included: true, currency_code: "EUR" },
                { amount: 5.5, included: false, currency_code: "EUR" },
              ],
            },
          ],
        },
      ],
      lowest_rate: { rate: 10, total_to_book: 10, currency_code: "EUR" },
    },
    {
      hotel_id: 42,
      hotel_name: "Hôtel fermé",
      is_available: false,
      room_types: [{ name: "Double", rates: [{ total_to_book: 80, currency_code: "EUR" }] }],
    },
    {
      hotel_id: 8,
      hotel_name: "La Mamounia",
      session_id: "SESS-MAMOUNIA",
      is_available: true,
      hotel_info: { location: "Marrakech, Morocco", country_code: "MA" },
      room_types: [
        {
          name: "Chambre jardin",
          rates: [
            {
              title: "Pay at hotel",
              rate_index: "RATE-180",
              total_to_book_in_requested_currency: 180,
              requested_currency_code: "EUR",
              currency_code: "MAD",
              can_cancel: false,
              payment_description: "Pay at hotel",
              commission_amount: 15,
              is_tax_included: false,
              tax_amount: 12,
            },
          ],
        },
      ],
    },
  ];
}

function withEnv(values: Record<string, string | undefined>, run: () => Promise<void>) {
  const previous = new Map<string, string | undefined>();
  for (const key of Object.keys(values)) previous.set(key, process.env[key]);
  return (async () => {
    try {
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await run();
    } finally {
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  })();
}

test("chaque chambre et chaque tarif restent, triés par le prix demandé", () => {
  const { rates, memory } = ratesFromLeAvailability(payload(), { city: "Paris", now: NOW });
  assert.deepEqual(
    rates.map((rate) => rate.netCents),
    [18000, 22383, 30000]
  );
  assert.equal(rates.length, 3);
  const suite = rates[1];
  assert.equal(suite.provider, "little_emperors");
  assert.equal(suite.providerHotelId, "15");
  assert.equal(suite.roomName, "Suite");
  assert.equal(suite.board.code, "HB");
  assert.equal(suite.board.label, "Demi-pension");
  assert.equal(suite.currency, "EUR");
  assert.equal(suite.netCents, 22383);
  assert.equal(suite.price.totalInclusiveCents, 22383);
  assert.equal(suite.commission?.percent, 10);
  assert.equal(suite.commission?.amountCents, 2238);
  assert.equal(suite.agency.commissionCents, 2238);
  assert.equal(suite.agency.commissionPct, 10);
  assert.equal(suite.taxesIncludedCents, 2000);
  assert.equal(suite.taxesExcludedCents, 550);
  assert.equal(suite.dueAtPropertyCents, 550);
  assert.equal(suite.cancellation.refundable, true);
  assert.equal(suite.cancellation.freeUntil, "2026-11-01T18:00:00Z");
  assert.equal(suite.cancellation.text, "Annulation gratuite jusqu’au 1 novembre 2026 à 18:00");
  assert.equal(suite.cancellation.text.includes("Free cancellation"), false);
  assert.equal(suite.paymentMode, "client_card_frame");
  assert.equal(suite.payment.needsCard, true);
  assert.equal(suite.rapidProfile, null);
  assert.equal(suite.canonicalId, rates.find((rate) => rate.roomName === "Deluxe")?.canonicalId);
  assert.ok(suite.canonicalId);
  assert.notEqual(suite.canonicalId, rates[0].canonicalId);
  const token = suite.providerRateToken as { sessionId?: string; rateIndex?: string; hotelId?: number };
  assert.equal(token.sessionId, "SESS-BRISTOL");
  assert.equal(token.rateIndex, "RATE-223");
  assert.equal(token.hotelId, 15);
  assert.equal(suite.hotel.city, "Paris");
  assert.equal(suite.hotel.country, "FR");
  assert.equal(suite.hotel.stars, 5);
  assert.equal(suite.hotel.coords?.lat, 48.8717);
  assert.equal(suite.room.images?.[0], "https://cdn.example/bristol.jpg");
  const deluxe = rates.find((rate) => rate.roomName === "Deluxe");
  assert.equal(deluxe?.cancellation.text, "Non remboursable");
  assert.equal(deluxe?.room.images?.[0], "https://cdn.example/deluxe.jpg");
  assert.equal(deluxe?.room.images?.includes("http://insecure.example/x.jpg"), false);
  assert.match(suite.perks.join(" "), /Petit-déjeuner/);
  assert.equal(suite.legalLines[0], "Offert pour deux personnes.");
  assert.equal(suite.expiresAt, "2026-06-01T12:15:00.000Z");
  assert.equal("sellCents" in suite, false);
  assert.equal(JSON.stringify(suite).includes("net_rate"), false);

  assert.equal(deluxe?.commission, null);
  assert.equal(deluxe?.agency.commissionCents, null);
  assert.equal(deluxe?.board.code, "BB");
  assert.equal(deluxe?.paymentMode, "supplier_collect");
  assert.equal(deluxe?.cancellation.refundable, false);
  assert.equal(deluxe?.netCents, 30000);

  const mamounia = rates[0];
  assert.equal(mamounia.roomName, "Chambre jardin");
  assert.equal(mamounia.currency, "EUR");
  assert.equal(mamounia.paymentMode, "property_collect");
  assert.equal(mamounia.payment.collect, "property");
  assert.equal(mamounia.commission?.amountCents, 1500);
  assert.equal(mamounia.taxesExcludedCents, 1200);
  assert.equal(mamounia.dueAtPropertyCents, 1200);
  assert.equal(memory.links.filter((link) => link.provider === "little_emperors").length, 2);
  assert.equal(memory.canonicals.length, 2);
});

test("sans chambres, le tarif le plus bas reste une ligne, et un lien rejeté ne se rattache pas", () => {
  const memory: CanonicalMemory = {
    canonicals: [],
    links: [
      {
        canonicalId: "canon:refuse",
        provider: "little_emperors",
        providerHotelId: "4",
        providerName: "Ritz",
        confidence: 1,
        method: "import",
        status: "rejected",
      },
    ],
    hotels: [],
  };
  const { rates } = ratesFromLeAvailability(
    {
      data: [
        {
          hotel_id: 4,
          hotel_name: "Ritz Paris",
          is_available: true,
          hotel_info: { location: "Paris, France" },
          lowest_rate: { total_to_book_in_requested_currency: 400, requested_currency_code: "EUR" },
        },
      ],
    },
    { memory, now: NOW }
  );
  assert.equal(rates.length, 1);
  assert.equal(rates[0]?.netCents, 40000);
  assert.equal(rates[0]?.canonicalId, null);
  assert.equal(rates[0]?.roomName, "Chambre");
  assert.equal(rates[0]?.commission, null);
  assert.equal(rates[0]?.hotel.country, "FR");
});

test("le même tarif Little Emperors n’apparaît qu’une fois, et le nom de pays devient un code", () => {
  const { rates } = ratesFromLeAvailability(
    [
      {
        hotel_id: 15,
        hotel_name: "Ritz Paris",
        is_available: true,
        hotel_info: { location: "Paris, France", country: "France", address: "15 place Vendôme" },
        room_types: [
          {
            name: "Chambre supérieure",
            rates: [
              { rate_index: "a", title: "Flexible", total_to_book: 900, currency_code: "EUR", can_cancel: false, cancellation_policy: "Non refundable" },
              { rate_index: "b", title: "Flexible", total_to_book: 900, currency_code: "EUR", can_cancel: false, cancellation_policy: "Non-refundable" },
              {
                rate_index: "c",
                title: "Flexible",
                total_to_book: 900,
                currency_code: "EUR",
                can_cancel: true,
                cancellation_deadline: "2026-12-20T18:00:00Z",
                cancellation_policy: "Free cancellation before 18:00",
              },
            ],
          },
        ],
      },
      {
        hotel_id: 8,
        hotel_name: "La Mamounia",
        is_available: true,
        hotel_info: { location: "Marrakech, Morocco", country: "Morocco" },
        room_types: [{ name: "Jardin", rates: [{ rate_index: "m", total_to_book: 400, currency_code: "EUR", can_cancel: false }] }],
      },
    ],
    { city: "Paris", now: NOW, hotelCap: 1, rateCap: 6, preferHotelIds: [15] }
  );
  assert.equal(rates.length, 2);
  assert.equal(rates.every((rate) => rate.providerHotelId === "15"), true);
  assert.equal(rates.filter((rate) => rate.cancellation.refundable).length, 1);
  assert.equal(rates.filter((rate) => !rate.cancellation.refundable).length, 1);
  assert.equal(rates[0]?.hotel.country, "FR");
  assert.equal(rates[0]?.hotel.address, "15 place Vendôme");
  assert.equal(leCancellationText({ policy: "Free cancellation until 18:00 on 12 Mar 2026", refundable: true, freeUntil: null }).text, "Annulation gratuite jusqu’au 12 mars 2026, 18 h");
  const bare = rates[0];
  if (bare) bare.hotel = { ...bare.hotel, country: undefined };
  assignCatalogCountries(rates, [{ le_hotel_id: 15, country: "France" }]);
  assert.equal(rates[0]?.hotel.country, "FR");
  assert.deepEqual(
    pairedLittleEmperorsIds([
      { canonicalId: "a", provider: "ratehawk", providerHotelId: "9", providerName: null, confidence: 1, method: "import", status: "confirmed" },
      { canonicalId: "a", provider: "little_emperors", providerHotelId: "7395", providerName: null, confidence: 1, method: "import", status: "confirmed" },
      { canonicalId: "b", provider: "little_emperors", providerHotelId: "1", providerName: null, confidence: 1, method: "import", status: "confirmed" },
    ]),
    [7395]
  );
});

test("l’indicateur fermé n’appelle pas Little Emperors", async () => {
  await withEnv({ HOTEL_PROVIDER_LE_ENABLED: undefined, LITTLE_EMPERORS_API_KEY: "test-key" }, async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      throw new Error("ne pas appeler");
    };
    const result = await searchLittleEmperorsRates({
      destination: "Paris",
      checkIn: "2026-11-12",
      checkOut: "2026-11-14",
      rooms: [{ adults: 2, children: [] }],
      fetchImpl,
      now: NOW,
    });
    assert.deepEqual(result, { ok: false, reason: "disabled", rates: [] });
    assert.equal(called, false);
    assert.equal(activeHotelRateProviders().length, 0);
  });
});

test("sans clé, l’indicateur ouvert renvoie un échec sans appel", async () => {
  await withEnv({ HOTEL_PROVIDER_LE_ENABLED: "1", LITTLE_EMPERORS_API_KEY: undefined }, async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return new Response("[]", { status: 200 });
    };
    const result = await searchLittleEmperorsRates({
      destination: "Paris",
      checkIn: "2026-11-12",
      checkOut: "2026-11-14",
      rooms: [{ adults: 2, children: [{ age: 4 }] }],
      fetchImpl,
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "unconfigured");
    assert.equal(called, false);
    assert.equal(activeHotelRateProviders().length, 0);
  });
});

test("une recherche par ville lit tous les tarifs et le corps demandé", async () => {
  await withEnv({ HOTEL_PROVIDER_LE_ENABLED: "true", LITTLE_EMPERORS_API_KEY: "test-key" }, async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ url, body });
      if (url.includes("/v2/search")) {
        return Response.json([
          { id: 1, text: "Paris Hotel", type: "hotel", location: "Paris, France" },
          { id: 9, text: "Paris", type: "location", location: "France" },
        ]);
      }
      if (url.includes("/v2/hotels/availability")) return Response.json(payload());
      return new Response("no", { status: 404 });
    };
    const result = await searchLittleEmperorsRates({
      destination: "Paris",
      checkIn: "2026-11-12",
      checkOut: "2026-11-14",
      rooms: [{ adults: 2, children: [{ age: 7 }] }],
      fetchImpl,
      now: NOW,
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.rates.length, 3);
      assert.deepEqual(
        result.rates.map((rate: NormalizedRate) => rate.roomName),
        ["Chambre jardin", "Suite", "Deluxe"]
      );
    }
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /\/v2\/search/);
    const body = calls[1]?.body as {
      location_id?: number;
      currency?: string;
      start_date?: string;
      rooms?: unknown;
    };
    assert.equal(body.location_id, 9);
    assert.equal(body.currency, "EUR");
    assert.equal(body.start_date, "2026-11-12");
    assert.deepEqual(body.rooms, [{ adults: 2, children: [{ age: 7 }] }]);
    assert.equal("credit_card" in body, false);
    assert.equal(activeHotelRateProviders().length, 1);
    assert.equal(activeHotelRateProviders()[0]?.id, "little_emperors");
  });
});

test("une liste d’hôtels garde les réussites et un délai seul est un échec", async () => {
  await withEnv({ HOTEL_PROVIDER_LE_ENABLED: "on", LITTLE_EMPERORS_API_KEY: "test-key" }, async () => {
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body || "{}")) as { hotel_id?: number };
      if (body.hotel_id === 2) {
        const err = new Error("timeout");
        err.name = "TimeoutError";
        throw err;
      }
      return Response.json([
        {
          hotel_id: body.hotel_id,
          hotel_name: "Hôtel de test",
          is_available: true,
          session_id: "SESS",
          hotel_info: { location: "Paris, France" },
          room_types: [
            { name: "A", rates: [{ rate_index: "a", total_to_book: 210, currency_code: "EUR" }] },
            { name: "B", rates: [{ rate_index: "b", total_to_book: 190, currency_code: "EUR" }] },
          ],
        },
      ]);
    };
    const partial = await searchLittleEmperorsRates({
      hotelIds: [1, 2, 1],
      checkIn: "2026-11-12",
      checkOut: "2026-11-14",
      rooms: [{ adults: 1, children: [] }],
      fetchImpl,
      now: NOW,
    });
    assert.equal(partial.ok, true);
    if (partial.ok) {
      assert.equal(partial.rates.length, 2);
      assert.deepEqual(
        partial.rates.map((rate) => rate.netCents),
        [19000, 21000]
      );
      assert.equal(partial.rates.every((rate) => rate.providerHotelId === "1"), true);
      assert.equal(partial.rates[0]?.canonicalId, partial.rates[1]?.canonicalId);
    }

    const timeoutFetch: typeof fetch = async () => {
      const err = new Error("timeout");
      err.name = "TimeoutError";
      throw err;
    };
    const failed = await searchLittleEmperorsRates({
      destination: "Paris",
      target: { kind: "ville", id: 9 },
      checkIn: "2026-11-12",
      checkOut: "2026-11-14",
      rooms: [{ adults: 2, children: [] }],
      fetchImpl: timeoutFetch,
    });
    assert.deepEqual(failed, { ok: false, reason: "timeout", rates: [] });

    const refused: typeof fetch = async () => new Response(JSON.stringify({ message: "nope" }), { status: 500 });
    const upstream = await searchLittleEmperorsRates({
      hotelIds: [3],
      checkIn: "2026-11-12",
      checkOut: "2026-11-14",
      rooms: [{ adults: 2, children: [] }],
      fetchImpl: refused,
    });
    assert.equal(upstream.ok, false);
    if (!upstream.ok) assert.equal(upstream.reason, "unavailable");

    const empty = await searchLittleEmperorsRates({
      checkIn: "2026-11-12",
      checkOut: "2026-11-14",
      rooms: [],
      fetchImpl: timeoutFetch,
    });
    assert.equal(empty.ok, false);
    if (!empty.ok) assert.equal(empty.reason, "empty");
  });
});

test("une ville de plus de 200 hôtels garde les palaces 5 étoiles liés", () => {
  const palaces = [
    { le: 7395, hid: 6595223, name: "Ritz Paris" },
    { le: 10505, hid: 7822859, name: "Le Meurice" },
    { le: 7136, hid: 7947215, name: "Four Seasons Hotel George V" },
    { le: 8065, hid: 7575606, name: "Mandarin Oriental Lutetia" },
    { le: 7027, hid: 7857611, name: "Shangri-La Paris" },
    { le: 9433, hid: 10119642, name: "Cheval Blanc Paris" },
  ];
  const ordinary = 210;
  const links: SupplierLinkRecord[] = [];
  const canonicals: { id: string; stars: null }[] = [];
  const stars = new Map<number, number>();
  const payload: unknown[] = [];

  function add(index: number, le: number, hid: number, name: string, star: number) {
    const id = `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    canonicals.push({ id, stars: null });
    const common = { canonicalId: id, providerName: null, confidence: 1, method: "import" as const, status: "confirmed" as const };
    links.push({ ...common, provider: "little_emperors", providerHotelId: String(le) });
    links.push({ ...common, provider: "ratehawk", providerHotelId: String(hid) });
    stars.set(hid, star);
    payload.push({
      hotel_id: le,
      hotel_name: name,
      is_available: true,
      room_types: [{ name: "Chambre", rates: [{ rate_index: `r-${le}`, total_to_book: 100 + index, currency_code: "EUR" }] }],
    });
  }

  for (let index = 1; index <= ordinary; index += 1) add(index, index, 100_000 + index, `Hôtel ${index}`, 3);
  palaces.forEach((palace, index) => add(ordinary + 1 + index, palace.le, palace.hid, palace.name, 5));

  const preferred = littleEmperorsCityPreferIds(links, canonicals, stars);
  assert.equal(preferred.length, ordinary + palaces.length);
  for (const palace of palaces) assert.ok(preferred.indexOf(palace.le) < LE_CITY_HOTEL_CAP);
  const legacy = pairedLittleEmperorsIds(links);
  assert.equal(legacy.includes(7395), false);
  assert.equal(legacy.includes(7136), false);

  const { rates } = ratesFromLeAvailability(payload, {
    city: "Paris",
    now: NOW,
    hotelCap: LE_CITY_HOTEL_CAP,
    rateCap: 6,
    preferHotelIds: preferred,
  });
  const kept = new Set(rates.map((rate) => rate.providerHotelId));
  assert.equal(kept.size, LE_CITY_HOTEL_CAP);
  for (const palace of palaces) assert.equal(kept.has(String(palace.le)), true, palace.name);
  assert.equal(kept.has(String(ordinary)), false);
  assert.equal(kept.has("1"), true);
});

test("le parcours client ne charge pas l’adaptateur", () => {
  const files = [
    "app/api/client/hotels/search/route.ts",
    "lib/crm/hotel-search.ts",
    "lib/crm/little-emperors.ts",
    "lib/crm/little-emperors-availability.ts",
    "lib/crm/little-emperors-search.ts",
  ];
  for (const file of files) {
    const source = readFileSync(join(root, file), "utf8");
    assert.equal(source.includes("little-emperors-provider"), false, file);
    assert.equal(source.includes("HOTEL_PROVIDER_LE_ENABLED"), false, file);
  }
});
