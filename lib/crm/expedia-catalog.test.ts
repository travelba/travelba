import assert from "node:assert/strict";
import test from "node:test";
import { parseExpediaContent } from "./expedia/content-parse";
import { dedupeExpediaProfileRates, expediaRateKind, normalizeExpediaRates } from "./expedia/normalize";
import { EXPEDIA_PROFILES } from "./expedia/profiles";
import {
  expediaAvailabilityQuery,
  EXPEDIA_SHOP_RATE_PLANS,
  searchExpediaCatalog,
  snapshotFromExpediaRows,
  type ExpediaCachedProperty,
  type ExpediaCatalogSnapshot,
} from "./hotel-providers/expedia-search";
import { expediaHotelProvider } from "./hotel-providers/registry";
import type { CanonicalMemory } from "./hotel-providers/canonical";
import type { HotelRoomOccupancy } from "./hotel-search";

const NOW = new Date("2026-06-01T12:00:00Z");
const ROOMS: HotelRoomOccupancy[] = [{ adults: 2, children: [] }];
const ENABLED = {
  EXPEDIA_RAPID_ENABLED: "1",
  EXPEDIA_RAPID_ENV: "test",
  EXPEDIA_RAPID_API_KEY: "test-key",
  EXPEDIA_RAPID_SHARED_SECRET: "test-secret",
  EXPEDIA_RAPID_TEST: "off",
};
const RITZ = "11111111-1111-1111-1111-111111111111";

function content() {
  return parseExpediaContent({
    "4242": {
      property_id: "4242",
      name: "Hôtel Ritz Paris",
      address: { line_1: "15 Place Vendôme", city: "Paris", country_code: "FR" },
      ratings: { property: { rating: "5.0", type: "Star" } },
      location: { coordinates: { latitude: 48.868, longitude: 2.328 } },
    },
  })[0];
}

function rapidRate(input: {
  propertyId: string;
  roomId: string;
  id: string;
  inclusive: string;
  exclusive: string;
  currency?: string;
  due?: string;
  breakfast?: boolean;
  refundable?: boolean;
  scenario?: Record<string, boolean> | null;
}) {
  const currency = input.currency || "EUR";
  return {
    id: input.id,
    status: "available",
    refundable: Boolean(input.refundable),
    merchant_of_record: "expedia",
    sale_scenario: input.scenario === null ? undefined : input.scenario || { member: true },
    amenities: input.breakfast ? { "1": { name: "Free breakfast" } } : {},
    cancel_penalties: input.refundable
      ? [{ start: "2026-11-01T18:00:00.000+01:00", end: "2026-12-01T18:00:00.000+01:00", currency: "EUR", amount: "100.00" }]
      : [],
    links: {
      price_check: { href: `/v3/properties/${input.propertyId}/rooms/${input.roomId}/rates/${input.id}?token=opaque-token` },
    },
    occupancy_pricing: {
      "2": {
        totals: {
          inclusive: { request_currency: { value: input.inclusive, currency } },
          exclusive: { request_currency: { value: input.exclusive, currency } },
          marketing_fee: { request_currency: { value: "15.55", currency: "EUR" } },
        },
        fees: input.due ? { mandatory_tax: { request_currency: { value: input.due, currency: "EUR" } } } : {},
      },
    },
  };
}

function property(id: string, rooms: ReturnType<typeof rapidRate>[], names: string[]) {
  return {
    property_id: id,
    rooms: names.map((name, index) => ({
      id: `room-${index}`,
      room_name: name,
      rates: rooms.filter((rate) => String(rate.links.price_check.href).includes(`/rooms/room-${index}/`)),
    })),
  };
}

function memberRoom(propertyId: string, inclusive = "240.00", exclusive = "200.00") {
  return rapidRate({
    propertyId,
    roomId: "room-0",
    id: "rate-member",
    inclusive,
    exclusive,
    due: "10.00",
    breakfast: true,
    refundable: true,
    scenario: { member: true },
  });
}

const cached: ExpediaCachedProperty[] = [
  {
    propertyId: "4242",
    name: "Hôtel Ritz Paris",
    city: "Paris",
    countryCode: "FR",
    address: "15 Place Vendôme",
    latitude: 48.868,
    longitude: 2.328,
    stars: 5,
  },
  {
    propertyId: "9999",
    name: "Villa Isolée",
    city: "Nice",
    countryCode: "FR",
    latitude: 43.7,
    longitude: 7.26,
    stars: 4,
  },
  {
    propertyId: "77",
    name: "Hôtel de Crillon",
    city: "Paris",
    countryCode: "FR",
    latitude: 48.867,
    longitude: 2.321,
    stars: 5,
  },
];

const memory: CanonicalMemory = {
  canonicals: [
    {
      id: RITZ,
      name: "Hôtel Ritz Paris",
      nameKey: "hotel ritz paris",
      city: "Paris",
      cityKey: "paris",
      countryCode: "FR",
      address: "15 Place Vendôme",
      latitude: 48.868,
      longitude: 2.328,
      stars: 5,
    },
  ],
  links: [
    {
      canonicalId: RITZ,
      provider: "expedia",
      providerHotelId: "4242",
      providerName: "Hôtel Ritz Paris",
      confidence: 1,
      method: "manual",
      status: "confirmed",
    },
    {
      canonicalId: RITZ,
      provider: "expedia",
      providerHotelId: "77",
      providerName: "Hôtel de Crillon",
      confidence: 0.2,
      method: "name_city",
      status: "rejected",
    },
  ],
  hotels: [],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("Expedia : toutes les chambres, commission vide, types distincts", () => {
  const priced = normalizeExpediaRates({
    now: NOW,
    rooms: ROOMS,
    content: content(),
    profileId: "616820",
    property: {
      property_id: "4242",
      rooms: [
        {
          id: "deluxe",
          room_name: "Chambre supérieure",
          rates: [
            rapidRate({
              propertyId: "4242",
              roomId: "deluxe",
              id: "member",
              inclusive: "240.00",
              exclusive: "200.00",
              due: "10.00",
              breakfast: true,
              refundable: true,
              scenario: { member: true },
            }),
            rapidRate({
              propertyId: "4242",
              roomId: "deluxe",
              id: "pack",
              inclusive: "180.00",
              exclusive: "150.00",
              breakfast: true,
              scenario: { package: true, member: true },
            }),
          ],
        },
        {
          id: "suite",
          room_name: "Suite",
          rates: [
            rapidRate({
              propertyId: "4242",
              roomId: "suite",
              id: "mobile",
              inclusive: "500.00",
              exclusive: "450.00",
              scenario: { mobile_promotion: true },
            }),
            rapidRate({
              propertyId: "4242",
              roomId: "suite",
              id: "plain",
              inclusive: "90.00",
              exclusive: "80.00",
              currency: "USD",
              scenario: {},
            }),
          ],
        },
      ],
    },
  });
  assert.equal(priced.length, 4);
  const member = priced.find((rate) => rate.providerRateToken && (rate.providerRateToken as { rateId?: string }).rateId === "member");
  assert.ok(member);
  assert.equal(member?.roomName, "Chambre supérieure");
  assert.equal(member?.board.code, "BB");
  assert.equal(member?.netCents, 24000);
  assert.equal(member?.currency, "EUR");
  assert.equal(member?.taxesIncludedCents, 4000);
  assert.equal(member?.dueAtPropertyCents, 1000);
  assert.equal(member?.cancellation.refundable, true);
  assert.equal(member?.cancellation.freeUntil, "2026-11-01T18:00:00.000+01:00");
  assert.equal(member?.cancellation.penalties.length, 1);
  assert.equal(member?.commission, null);
  assert.equal(member?.agency.commissionCents, null);
  assert.equal(member?.agency.commissionPct, null);
  assert.equal(member?.rapidProfile, "616820");
  assert.equal(member?.rateType, "member");
  assert.equal(member?.paymentMode, "agency_vcc");
  const token = member?.providerRateToken as { priceCheck?: string };
  assert.match(token.priceCheck || "", /opaque-token/);
  const pack = priced.find((rate) => (rate.providerRateToken as { rateId?: string }).rateId === "pack");
  assert.equal(pack?.rateType, "package+member");
  assert.equal(expediaRateKind({ sale_scenario: { package: true, member: true } }), "package+member");
  assert.equal(priced.find((rate) => rate.roomName === "Suite")?.rateType, "mobile");
  assert.equal(priced.find((rate) => rate.currency === "USD")?.rateType, "standard");
  const dumped = JSON.stringify(priced);
  assert.equal(dumped.includes("15.55"), false);
  assert.equal(dumped.includes("sellCents"), false);
  assert.equal(dumped.includes("markupCents"), false);
  assert.equal(dumped.includes("earningCents"), false);

  const again = normalizeExpediaRates({
    now: NOW,
    rooms: ROOMS,
    content: content(),
    profileId: "616819",
    property: {
      property_id: "4242",
      rooms: [{ id: "deluxe", room_name: "Chambre supérieure", rates: [memberRoom("4242")] }],
    },
  });
  const card = normalizeExpediaRates({
    now: NOW,
    rooms: ROOMS,
    content: content(),
    profileId: "616821",
    property: {
      property_id: "4242",
      rooms: [{ id: "deluxe", room_name: "Chambre supérieure", rates: [memberRoom("4242")] }],
    },
  });
  const corp = normalizeExpediaRates({
    now: NOW,
    rooms: ROOMS,
    content: content(),
    profileId: "616818",
    property: {
      property_id: "4242",
      rooms: [{ id: "deluxe", room_name: "Chambre supérieure", rates: [memberRoom("4242")] }],
    },
  });
  const first = again[0];
  assert.equal(first?.paymentMode, "agency_vcc");
  assert.equal(corp[0]?.paymentMode, "agency_vcc");
  assert.equal(card[0]?.paymentMode, "client_card_frame");
  const merged = dedupeExpediaProfileRates([first!, { ...first! }, corp[0]!, card[0]!]);
  assert.equal(merged.length, 3);
  assert.deepEqual(
    merged.map((rate) => rate.rapidProfile),
    ["616819", "616819", "616821"]
  );
});

test("la requête Rapid pose les cinq profils, en euros, sans paiement", () => {
  const corporate = expediaAvailabilityQuery({
    profile: EXPEDIA_PROFILES["616820"],
    propertyIds: ["4242"],
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    rooms: ROOMS,
    corporate: true,
  });
  assert.equal(corporate.get("currency"), "EUR");
  assert.equal(corporate.get("rate_plan_count"), String(EXPEDIA_SHOP_RATE_PLANS));
  assert.equal(corporate.get("partner_point_of_sale"), "B2B_VCC_SA_PKG_MOD_CORP");
  assert.equal(corporate.get("travel_purpose"), "business");
  assert.equal(corporate.get("sales_environment"), "hotel_package");
  assert.equal(corporate.get("occupancy"), "2");
  assert.equal(corporate.get("property_id"), "4242");
  assert.equal(corporate.toString().includes("security_code"), false);
  const leisure = expediaAvailabilityQuery({
    profile: EXPEDIA_PROFILES["616822"],
    propertyIds: ["4242"],
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    rooms: [{ adults: 2, children: [{ age: 5 }] }],
  });
  assert.equal(leisure.get("sales_channel"), "website");
  assert.equal(leisure.get("occupancy"), "2-5");
  assert.equal(leisure.get("payment_terms"), "B2C_CC");
});

test("les lignes du cache deviennent une fiche et un lien", () => {
  const snapshot = snapshotFromExpediaRows({
    properties: [
      {
        property_id: "4242",
        name: "Hôtel Ritz Paris",
        city: "Paris",
        country_code: "FR",
        address: "15 Place Vendôme",
        latitude: "48.868",
        longitude: 2.328,
        stars: 5,
        image_url: "http://insecure.example/photo.jpg",
      },
    ],
    links: [
      {
        canonical_id: RITZ,
        provider: "expedia",
        provider_hotel_id: "4242",
        provider_name: "Hôtel Ritz Paris",
        confidence: "0.95",
        method: "manual",
        status: "confirmed",
      },
      {
        canonical_id: RITZ,
        provider: "expedia",
        provider_hotel_id: "1",
        method: "guess",
        status: "confirmed",
      },
    ],
    canonicals: [
      {
        id: RITZ,
        name: "Hôtel Ritz Paris",
        name_key: "hotel ritz paris",
        city: "Paris",
        city_key: "paris",
      },
    ],
  });
  assert.equal(snapshot.properties.length, 1);
  assert.equal(snapshot.properties[0]?.imageUrl, null);
  assert.equal(snapshot.memory.links.length, 1);
  assert.equal(snapshot.memory.links[0]?.status, "confirmed");
  assert.equal(snapshot.memory.canonicals[0]?.id, RITZ);
  assert.equal(snapshot.memory.hotels[0]?.supplier, "expedia");
});

test("Expedia Rapid reste éteint et ne sort pas de test.ean.com", async () => {
  let called = 0;
  const fetchImpl: typeof fetch = async () => {
    called += 1;
    throw new Error("réseau");
  };
  const disabled = await searchExpediaCatalog({
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    rooms: ROOMS,
    propertyIds: ["4242"],
    env: { EXPEDIA_RAPID_API_KEY: "test-key", EXPEDIA_RAPID_SHARED_SECRET: "test-secret" },
    fetchImpl,
  });
  assert.equal(disabled.disabled, true);
  assert.equal(disabled.ok, false);
  assert.equal(disabled.rates.length, 0);
  assert.equal(disabled.failures[0]?.code, "disabled");
  const production = await searchExpediaCatalog({
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    rooms: ROOMS,
    propertyIds: ["4242"],
    env: {
      EXPEDIA_RAPID_ENABLED: "1",
      EXPEDIA_RAPID_ENV: "production",
      EXPEDIA_RAPID_BASE_URL: "https://api.ean.com/v3",
      EXPEDIA_RAPID_API_KEY: "prod-key",
      EXPEDIA_RAPID_SHARED_SECRET: "prod-secret",
    },
    fetchImpl,
  });
  assert.equal(production.disabled, false);
  assert.equal(production.ok, false);
  assert.equal(production.failures[0]?.code, "production_fermee");
  assert.equal(called, 0);
  const provider = expediaHotelProvider();
  assert.equal(provider.search, searchExpediaCatalog);
  assert.deepEqual(provider.book({ idempotencyKey: "x", hotelName: "Ritz", checkIn: "2026-12-10", checkOut: "2026-12-12", netCents: 1, currency: "EUR", expiresAt: NOW.toISOString(), partnerRate: false }), {
    ok: false,
    reason: "not_open",
  });
});

test("les profils agence partent ensemble, un échec n’efface pas les autres tarifs", async () => {
  const urls: string[] = [];
  let inflight = 0;
  let max = 0;
  let release: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ritz = {
    property_id: "4242",
    rooms: [
      {
        id: "room-0",
        room_name: "Chambre supérieure",
        rates: [
          memberRoom("4242"),
          rapidRate({
            propertyId: "4242",
            roomId: "room-0",
            id: "rate-usd",
            inclusive: "80.00",
            exclusive: "70.00",
            currency: "USD",
            scenario: { member: true },
          }),
        ],
      },
      {
        id: "room-1",
        room_name: "Suite",
        rates: [
          rapidRate({
            propertyId: "4242",
            roomId: "room-1",
            id: "rate-suite",
            inclusive: "500.00",
            exclusive: "450.00",
            scenario: {},
          }),
        ],
      },
    ],
  };
  const packageRate = {
    property_id: "4242",
    rooms: [
      {
        id: "room-0",
        room_name: "Chambre supérieure",
        rates: [
          rapidRate({
            propertyId: "4242",
            roomId: "room-0",
            id: "rate-package",
            inclusive: "200.00",
            exclusive: "160.00",
            due: "10.00",
            breakfast: true,
            refundable: true,
            scenario: { package: true },
          }),
        ],
      },
    ],
  };
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    urls.push(url.toString());
    inflight += 1;
    max = Math.max(max, inflight);
    if (max >= 3) release();
    const abort = new Promise<never>((_resolve, reject) => {
      const fail = () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      if (init?.signal?.aborted) fail();
      else init?.signal?.addEventListener("abort", fail, { once: true });
    });
    await Promise.race([opened, abort]);
    inflight -= 1;
    const point = url.searchParams.get("partner_point_of_sale");
    if (point === "B2C_HC_SA_MOD_MOB_LEISURE") return jsonResponse({ type: "service_unavailable" }, 503);
    if (point === "B2B_VCC_SA_PKG_MOD_CORP") return jsonResponse([packageRate]);
    if (point === "B2B_HC_SA_MOD_LEISURE" || point === "B2C_HC_SA_MOD_MOB_CORP") {
      return jsonResponse([property("4242", [memberRoom("4242")], ["Chambre supérieure"])]);
    }
    return jsonResponse([
      ritz,
      property("9999", [rapidRate({ propertyId: "9999", roomId: "room-0", id: "villa", inclusive: "180.00", exclusive: "170.00", scenario: { member: true } })], ["Chambre jardin"]),
      property("77", [rapidRate({ propertyId: "77", roomId: "room-0", id: "crillon", inclusive: "90.00", exclusive: "80.00", scenario: { member: true } })], ["Chambre classique"]),
      property("0001", [rapidRate({ propertyId: "0001", roomId: "room-0", id: "absent", inclusive: "70.00", exclusive: "60.00", scenario: { member: true } })], ["Chambre sans fiche"]),
    ]);
  };
  const result = await searchExpediaCatalog({
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    rooms: ROOMS,
    propertyIds: ["4242", "9999", "77", "0001"],
    now: NOW,
    env: ENABLED,
    fetchImpl,
    catalog: { properties: cached, memory },
    timeoutMs: 2_000,
  });
  assert.equal(max, 3);
  assert.equal(urls.length, 3);
  assert.ok(urls.every((url) => url.startsWith("https://test.ean.com/v3/properties/availability")));
  assert.equal(urls.some((url) => url.includes("api.ean.com")), false);
  assert.equal(urls.some((url) => url.includes("itineraries") || url.includes("price-check")), false);
  const points = urls.map((url) => new URL(url).searchParams.get("partner_point_of_sale")).sort();
  assert.deepEqual(
    points,
    ["B2B_HC_SA_MOD_CORP", "B2B_HC_SA_MOD_LEISURE", "B2B_VCC_SA_PKG_MOD_CORP"].sort()
  );
  assert.equal(points.some((point) => point?.startsWith("B2C_")), false);
  assert.equal(result.ok, true);
  assert.equal(result.disabled, false);
  assert.deepEqual(
    result.rates.map((rate) => rate.netCents),
    [9000, 18000, 20000, 24000, 50000]
  );
  assert.equal(result.rates[3]?.rapidProfile, "616818");
  assert.equal(result.rates[3]?.paymentMode, "agency_vcc");
  assert.equal(result.rates.some((rate) => rate.rapidProfile === "616821" || rate.rapidProfile === "616822"), false);
  assert.equal(result.rates[2]?.rateType, "package");
  assert.equal(result.rates[2]?.rapidProfile, "616820");
  assert.equal(result.rates[2]?.expedia?.packageRate, true);
  assert.equal(result.rates[4]?.rateType, "standard");
  assert.equal(result.rates[4]?.board.code, "RO");
  assert.equal(result.rates[3]?.board.code, "BB");
  assert.equal(result.rates.filter((rate) => rate.providerHotelId === "4242").every((rate) => rate.canonicalId === RITZ), true);
  const villa = result.rates.find((rate) => rate.providerHotelId === "9999");
  assert.ok(villa?.canonicalId);
  assert.notEqual(villa?.canonicalId, RITZ);
  assert.equal(result.rates.find((rate) => rate.providerHotelId === "77")?.canonicalId, null);
  assert.equal(result.rates.some((rate) => rate.providerHotelId === "0001"), false);
  assert.equal(result.rates.some((rate) => rate.currency !== "EUR"), false);
  assert.equal(result.failures.some((item) => item.profileId === "616821" || item.profileId === "616822"), false);
  assert.equal(result.failures.some((item) => item.code === "fiche_absente"), true);
  const dumped = JSON.stringify(result);
  assert.equal(dumped.includes("15.55"), false);
  assert.equal(dumped.includes("test-key"), false);
  assert.equal(dumped.includes("test-secret"), false);
  assert.equal(dumped.includes("sellCents"), false);
  assert.equal(result.rates.every((rate) => rate.commission === null && rate.agency.commissionCents === null), true);
});

test("un profil qui expire laisse les tarifs des autres", async () => {
  const simple = property(
    "4242",
    [rapidRate({ propertyId: "4242", roomId: "room-0", id: "rate-member", inclusive: "100.00", exclusive: "90.00", scenario: { member: true } })],
    ["Chambre supérieure"]
  );
  const fetchImpl: typeof fetch = async (input, init) => {
    const point = new URL(String(input)).searchParams.get("partner_point_of_sale");
    if (point === "B2B_HC_SA_MOD_CORP") {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 5_000);
        const abort = () => {
          clearTimeout(timer);
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        };
        if (init?.signal?.aborted) abort();
        else init?.signal?.addEventListener("abort", abort, { once: true });
      });
    }
    return jsonResponse([simple]);
  };
  const result = await searchExpediaCatalog({
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    rooms: ROOMS,
    propertyIds: ["4242"],
    now: NOW,
    env: ENABLED,
    fetchImpl,
    timeoutMs: 80,
    catalog: { properties: cached.slice(0, 1), memory },
  });
  assert.equal(result.ok, true);
  assert.equal(result.failures.some((item) => item.profileId === "616818" && item.code === "timeout"), true);
  assert.deepEqual(
    result.rates.map((rate) => `${rate.rapidProfile}:${rate.paymentMode}:${rate.netCents}`),
    ["616819:agency_vcc:10000"]
  );
});

test("une destination lit la région puis les disponibilités", async () => {
  const paths: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(String(input));
    paths.push(url.pathname);
    if (url.pathname === "/v3/regions/2734") {
      return jsonResponse({ id: "2734", name: "Paris", type: "city", property_ids: ["4242"] });
    }
    if (url.pathname === "/v3/regions") {
      return jsonResponse([{ id: "2734", name: "Paris", type: "city" }]);
    }
    return jsonResponse([
      property("4242", [memberRoom("4242", "240.00", "200.00")], ["Chambre supérieure"]),
    ]);
  };
  const result = await searchExpediaCatalog({
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    rooms: ROOMS,
    city: "Paris",
    coords: { lat: 48.8566, lng: 2.3522 },
    now: NOW,
    env: ENABLED,
    fetchImpl,
    catalog: { properties: cached.slice(0, 1), memory },
  });
  assert.equal(paths.filter((path) => path === "/v3/regions").length, 1);
  assert.equal(paths.filter((path) => path === "/v3/regions/2734").length, 1);
  assert.equal(paths.filter((path) => path === "/v3/properties/availability").length, 3);
  assert.equal(result.ok, true);
  assert.equal(result.rates[0]?.canonicalId, RITZ);
  assert.equal(result.rates[0]?.netCents, 24000);
  assert.ok(result.rates.length >= 1);
  assert.equal(result.rates.every((rate) => rate.provider === "expedia"), true);
});

test("une fiche illisible ou une recherche incomplète est un échec, pas une exception", async () => {
  let called = 0;
  const fetchImpl: typeof fetch = async () => {
    called += 1;
    return jsonResponse([
      property("4242", [memberRoom("4242")], ["Chambre supérieure"]),
    ]);
  };
  const broken = await searchExpediaCatalog({
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    rooms: ROOMS,
    propertyIds: ["4242"],
    env: ENABLED,
    fetchImpl,
    loadCatalog: async (): Promise<ExpediaCatalogSnapshot> => {
      throw new Error("relation absente");
    },
  });
  assert.equal(broken.ok, false);
  assert.equal(broken.rates.length, 0);
  assert.equal(broken.failures.some((item) => item.code === "catalogue_indisponible"), true);
  assert.equal(called, 3);
  const incomplete = await searchExpediaCatalog({
    checkIn: "2026-12-12",
    checkOut: "2026-12-10",
    rooms: [{ adults: 0, children: [] }],
    env: ENABLED,
    fetchImpl,
  });
  assert.equal(incomplete.failures[0]?.code, "recherche_incomplete");
  assert.equal(called, 3);
  let refusedCalls = 0;
  const refused = await searchExpediaCatalog({
    checkIn: "2026-12-10",
    checkOut: "2026-12-12",
    rooms: ROOMS,
    propertyIds: ["4242"],
    profiles: ["616821", "616822"],
    env: ENABLED,
    fetchImpl: async () => {
      refusedCalls += 1;
      return jsonResponse([]);
    },
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.failures[0]?.code, "profil_refuse");
  assert.equal(refusedCalls, 0);
});
