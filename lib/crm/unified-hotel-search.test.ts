import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { resolveCanonical, type CanonicalMemory, type CanonicalRecord, type SupplierLinkRecord } from "./hotel-providers/canonical";
import { rateFromExpediaNormalized, rateFromShownRate, type ShownRateLike } from "./hotel-providers/rates";
import { applyHotelName, hotelNameMatches, hotelNameMatchesAny, matchCanonicalByName } from "./hotel-providers/hotel-name-search";
import { expandInternalDuplicateHids } from "./hotel-providers/internal-duplicate";
import { pickRatehawkHotelsByName, scopeCanonicalMemory } from "./hotel-providers/destination-scope";
import { cityMatchKey } from "./hotel-providers/matching";
import { canonicalStarsFromFacts, DESTINATION_HID_CHUNK, linkedNumericIds, mergeBoundedRates } from "./hotel-providers/search-bounds";
import { agencyHotelName } from "./ratehawk/display";
import {
  collectRatehawkDestination,
  destinationLinkedHids,
  groupRatesByCanonical,
  parseUnifiedHotelSearch,
  presentUnifiedHotels,
  searchUnifiedHotels,
  supplierLinkCanBeStored,
  unifiedHotelSearchEnabled,
  type UnifiedHotelSearchInput,
  type UnifiedProviderRunner,
} from "./hotel-providers/unified-search";
import type { NormalizedRate, ProviderId } from "./hotel-providers/types";

const root = process.cwd();
const CANON = "11111111-1111-4111-8111-111111111111";

const stay = {
  destination: "Paris",
  checkIn: "2027-06-10",
  checkOut: "2027-06-12",
  rooms: [{ adults: 2, children: [{ age: 4 }] }],
};

function shown(net: string): ShownRateLike {
  return {
    book_hash: `h-${net}`,
    room_name: "Chambre supérieure",
    meal_code: "breakfast",
    meal_label: "Petit-déjeuner",
    payment_type: "deposit",
    net_amount: net,
    net_currency_code: "EUR",
    amount: net,
    currency_code: "EUR",
    free_cancellation_before: "2027-06-01T18:00:00Z",
    commission_info: { charge: { amount_gross: net, amount_commission: "10.00" } },
  };
}

function rate(input: {
  provider: ProviderId;
  id: string;
  name: string;
  city?: string;
  net: string;
  lat?: number;
  lng?: number;
  address?: string;
  stars?: number;
  room?: string;
  commission?: boolean;
}): NormalizedRate {
  const built = rateFromShownRate(shown(input.net), {
    hotelId: input.id,
    name: input.name,
    city: input.city || "Paris",
    address: input.address,
    stars: input.stars ?? 5,
    coords: input.lat == null || input.lng == null ? null : { lat: input.lat, lng: input.lng },
  });
  assert.ok(built);
  const next: NormalizedRate = {
    ...built,
    provider: input.provider,
    providerHotelId: input.id,
    roomName: input.room || built.roomName,
  };
  if (input.provider === "expedia" || input.commission === false) {
    return rateFromExpediaNormalized({ ...next, provider: "expedia" });
  }
  return next;
}

function canonical(partial: Partial<CanonicalRecord> = {}): CanonicalRecord {
  return {
    id: CANON,
    name: "Hôtel de Crillon",
    nameKey: "hotel de crillon",
    city: "Paris",
    cityKey: "paris",
    countryCode: "FR",
    address: "10 place de la Concorde",
    latitude: 48.868,
    longitude: 2.3214,
    stars: 5,
    ...partial,
  };
}

function link(partial: Partial<SupplierLinkRecord> & Pick<SupplierLinkRecord, "provider" | "providerHotelId" | "status">): SupplierLinkRecord {
  return {
    canonicalId: CANON,
    providerName: "Hôtel de Crillon",
    confidence: 1,
    method: "geo_name",
    ...partial,
  };
}

function memory(partial: Partial<CanonicalMemory> = {}): CanonicalMemory {
  return { canonicals: [], links: [], hotels: [], ...partial };
}

function runner(id: ProviderId, search: UnifiedProviderRunner["search"], enabled = true): UnifiedProviderRunner {
  return { id, enabled: () => enabled, search };
}

test("l’indicateur de recherche unifiée est fermé par défaut", () => {
  assert.equal(unifiedHotelSearchEnabled({}), false);
  assert.equal(unifiedHotelSearchEnabled({ UNIFIED_HOTEL_SEARCH_ENABLED: "0" }), false);
  assert.equal(unifiedHotelSearchEnabled({ UNIFIED_HOTEL_SEARCH_ENABLED: "1" }), true);
});

test("trois fournisseurs confirmés tiennent sur une seule fiche, triés par net", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({ provider: "expedia", id: "e1", name: "Hôtel de Crillon", net: "300.00", lat: 48.868, lng: 2.3214, commission: false }),
      rate({ provider: "little_emperors", id: "10", name: "Hôtel de Crillon", net: "100.00", lat: 48.86805, lng: 2.32145 }),
      rate({ provider: "ratehawk", id: "900", name: "Hôtel de Crillon", net: "200.00", lat: 48.8681, lng: 2.3215 }),
    ],
    memory()
  );
  assert.equal(grouped.hotels.length, 1);
  const hotel = grouped.hotels[0];
  assert.deepEqual(hotel?.providers, ["little_emperors", "ratehawk", "expedia"]);
  assert.deepEqual(
    hotel?.rates.map((row) => row.netCents),
    [10000, 20000, 30000]
  );
  assert.equal(hotel?.lien, "confirme");
  assert.equal(grouped.proposedLinks.length, 0);
});

test("des liens confirmés regroupent des noms différents", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({ provider: "little_emperors", id: "10", name: "Alpha", net: "80.00" }),
      rate({ provider: "expedia", id: "e9", name: "Beta", net: "90.00", commission: false }),
    ],
    memory({
      canonicals: [canonical({ name: "Crillon" })],
      links: [
        link({ provider: "little_emperors", providerHotelId: "10", status: "confirmed" }),
        link({ provider: "expedia", providerHotelId: "e9", status: "confirmed" }),
      ],
    })
  );
  assert.equal(grouped.hotels.length, 1);
  assert.equal(grouped.hotels[0]?.canonical.id, CANON);
  assert.deepEqual(grouped.hotels[0]?.providers, ["little_emperors", "expedia"]);
});

test("un hôtel présent chez un seul fournisseur reste affiché", () => {
  const grouped = groupRatesByCanonical([rate({ provider: "ratehawk", id: "1", name: "Maison Souquet", net: "150.00" })]);
  assert.equal(grouped.hotels.length, 1);
  assert.deepEqual(grouped.hotels[0]?.providers, ["ratehawk"]);
  assert.equal(grouped.hotels[0]?.rates[0]?.netCents, 15000);
  assert.equal(grouped.hotels[0]?.lien, "confirme");
});

test("les hôtels sont triés par leur meilleur prix net", () => {
  const grouped = groupRatesByCanonical([
    rate({ provider: "little_emperors", id: "1", name: "Cher", net: "400.00", lat: 48.86, lng: 2.35 }),
    rate({ provider: "ratehawk", id: "2", name: "Moins cher", net: "90.00", lat: 41.9, lng: 12.5 }),
    rate({ provider: "little_emperors", id: "1", name: "Cher", net: "250.00", lat: 48.86, lng: 2.35 }),
  ]);
  assert.deepEqual(
    grouped.hotels.map((hotel) => hotel.canonical.name),
    ["Moins cher", "Cher"]
  );
  assert.deepEqual(
    grouped.hotels[1]?.rates.map((row) => row.netCents),
    [25000, 40000]
  );
});

test("un score douteux reste séparé, sans badge ni regroupement proposed", async () => {
  const stored: SupplierLinkRecord[] = [];
  const crillon = canonical();
  const result = await searchUnifiedHotels(stay, {
    enabled: () => true,
    memory: memory({
      canonicals: [crillon],
      links: [link({ provider: "little_emperors", providerHotelId: "10", status: "confirmed" })],
    }),
    persist: async (links) => {
      stored.push(...links);
    },
    providers: [
      runner("little_emperors", async () => ({
        rates: [rate({ provider: "little_emperors", id: "10", name: "Hôtel de Crillon", net: "100.00", lat: 48.868, lng: 2.3214 })],
      })),
      runner("ratehawk", async () => ({ rates: [] })),
      runner("expedia", async () => ({
        rates: [
          rate({
            provider: "expedia",
            id: "palace",
            name: "Crillon Palace",
            net: "220.00",
            lat: 48.86802,
            lng: 2.32142,
            commission: false,
          }),
        ],
      })),
    ],
  });
  assert.equal(result.hotels.length, 2);
  const confirmed = result.hotels.find((hotel) => hotel.canonical.id === CANON);
  const apart = result.hotels.find((hotel) => hotel.providers.includes("expedia"));
  assert.equal(confirmed?.canonical.name, "Hôtel de Crillon");
  assert.equal(confirmed?.lien, "confirme");
  assert.equal(confirmed?.aVerifier, false);
  assert.deepEqual(confirmed?.providers, ["little_emperors"]);
  assert.equal(apart?.lien, "aucun");
  assert.equal(apart?.aVerifier, false);
  assert.equal(apart?.rates[0]?.aVerifier, false);
  assert.notEqual(apart?.rates[0]?.linkStatus, "proposed");
  assert.equal(result.proposedLinks.length, 0);
  assert.equal(stored.length, 0);
  assert.equal(supplierLinkCanBeStored({ canonicalId: CANON, provider: "expedia", providerHotelId: "palace", providerName: "Crillon Palace", confidence: 0.5, method: "geo_name", status: "proposed" }), true);
  assert.equal(supplierLinkCanBeStored({ canonicalId: "canon:crillon|paris", provider: "expedia", providerHotelId: "palace", providerName: "Crillon Palace", confidence: 0.5, method: "geo_name", status: "proposed" }), false);
});

test("un lien rejeté n’est pas reproposé", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({ provider: "little_emperors", id: "10", name: "Hôtel de Crillon", net: "100.00", lat: 48.868, lng: 2.3214 }),
      rate({ provider: "expedia", id: "palace", name: "Hôtel de Crillon", net: "110.00", lat: 48.868, lng: 2.3214, commission: false }),
    ],
    memory({
      canonicals: [canonical()],
      links: [
        link({ provider: "little_emperors", providerHotelId: "10", status: "confirmed" }),
        link({ provider: "expedia", providerHotelId: "palace", status: "rejected" }),
      ],
    })
  );
  assert.equal(grouped.hotels.length, 2);
  assert.equal(grouped.proposedLinks.length, 0);
  assert.equal(grouped.confirmedLinks.length, 0);
  assert.equal(grouped.hotels.find((hotel) => hotel.providers.includes("expedia"))?.lien, "aucun");
});

test("l’échec d’un fournisseur laisse les autres tarifs", async () => {
  let called = false;
  const result = await searchUnifiedHotels(stay, {
    enabled: () => true,
    memory: memory(),
    providers: [
      runner("little_emperors", async () => {
        throw new Error("boom secret");
      }),
      runner("ratehawk", async () => ({
        rates: [rate({ provider: "ratehawk", id: "7", name: "Ritz", net: "180.00" })],
      })),
      runner("expedia", async () => {
        called = true;
        return { rates: [], disabled: true };
      }, false),
    ],
  });
  assert.equal(called, false);
  assert.equal(result.hotels.length, 1);
  assert.equal(result.hotels[0]?.rates[0]?.source, "ratehawk");
  const little = result.providers.find((row) => row.provider === "little_emperors");
  assert.equal(little?.status, "erreur");
  assert.equal(little?.message, "La recherche a échoué.");
  assert.equal(JSON.stringify(result).includes("boom secret"), false);
  assert.equal(result.providers.find((row) => row.provider === "expedia")?.status, "desactive");
  assert.equal(result.providers.find((row) => row.provider === "ratehawk")?.status, "ok");
});

test("un fournisseur trop lent n’empêche pas les autres", async () => {
  const result = await searchUnifiedHotels(stay, {
    enabled: () => true,
    timeoutMs: 30,
    providers: [
      runner("little_emperors", () => new Promise(() => {})),
      runner("ratehawk", async () => ({
        rates: [rate({ provider: "ratehawk", id: "7", name: "Ritz", net: "180.00" })],
      })),
      runner("expedia", async () => ({ rates: [] }), false),
    ],
  });
  const little = result.providers.find((row) => row.provider === "little_emperors");
  const hawk = result.providers.find((row) => row.provider === "ratehawk");
  assert.equal(little?.status, "delai");
  assert.ok((little?.durationMs || 0) >= 25);
  assert.ok((hawk?.durationMs || 0) < (little?.durationMs || 0));
  assert.equal(result.hotels.length, 1);
  assert.equal(result.hotels[0]?.providers[0], "ratehawk");
});

test("une ville interroge d’abord les hôtels reliés, et le lot lent n’efface pas l’autre", async () => {
  const links = [
    link({ provider: "ratehawk", providerHotelId: "7", status: "confirmed" }),
    link({ provider: "ratehawk", providerHotelId: "8", status: "rejected" }),
    link({ provider: "ratehawk", providerHotelId: "9", status: "proposed" }),
    link({ provider: "little_emperors", providerHotelId: "15", status: "confirmed" }),
  ];
  assert.deepEqual(linkedNumericIds(links, "ratehawk", 80), [7, 9]);
  const many: SupplierLinkRecord[] = [];
  const canonicals: CanonicalRecord[] = [];
  for (let index = 1; index <= 79; index += 1) {
    const id = `33333333-3333-4333-8333-${String(index).padStart(12, "0")}`;
    canonicals.push(canonical({ id, name: `Hôtel ${index}`, stars: 3 }));
    many.push(link({ canonicalId: id, provider: "ratehawk", providerHotelId: String(index), status: "confirmed" }));
  }
  const palace = "44444444-4444-4444-8444-444444444444";
  canonicals.push(canonical({ id: palace, name: "Palace", stars: 5 }));
  many.push(link({ canonicalId: palace, provider: "ratehawk", providerHotelId: "900001", status: "confirmed" }));
  const george = "55555555-5555-4555-8555-555555555555";
  canonicals.push(canonical({ id: george, name: "Four Seasons Hotel George V", stars: 5 }));
  many.push(link({ canonicalId: george, provider: "ratehawk", providerHotelId: "7947215", status: "confirmed" }));
  many.push(link({ canonicalId: george, provider: "little_emperors", providerHotelId: "7136", status: "confirmed" }));
  const kept = linkedNumericIds(many, "ratehawk", 80, canonicals);
  assert.equal(kept.length, 80);
  assert.equal(kept[0], 7947215);
  assert.equal(kept[1], 900001);
  assert.equal(kept.includes(79), false);
  assert.equal(kept.includes(1), true);
  const withoutStars = canonicals.map((row) => ({ ...row, stars: null }));
  const fromCatalog = canonicalStarsFromFacts(
    withoutStars,
    many,
    new Map<number, number>([
      [7947215, 5],
      [900001, 5],
    ])
  );
  const keptFromCatalog = linkedNumericIds(many, "ratehawk", 80, fromCatalog);
  assert.equal(keptFromCatalog[0], 7947215);
  assert.equal(keptFromCatalog[1], 900001);
  assert.equal(keptFromCatalog.includes(79), false);
  assert.equal(fromCatalog.find((row) => row.id === george)?.stars, 5);
  const merged = mergeBoundedRates(
    [{ providerHotelId: "7", room: "a" }],
    [
      { providerHotelId: "7", room: "doublon" },
      { providerHotelId: "3", room: "b" },
    ],
    10
  );
  assert.deepEqual(merged, [
    { providerHotelId: "7", room: "a" },
    { providerHotelId: "3", room: "b" },
  ]);

  const calls: string[] = [];
  const started = Date.now();
  const collected = await collectRatehawkDestination(
    {
      linkedHids: [7],
      regionId: null,
      coords: { lat: 48.86, lng: 2.35 },
      checkIn: "2027-06-10",
      checkOut: "2027-06-12",
      rooms: [{ adults: 2, children: [] }],
      city: "Paris",
    },
    async (query) => {
      calls.push(query.hids?.length ? "lies" : "lot");
      if (query.hids?.length) {
        assert.equal(query.rateLimit, 4);
        assert.equal(query.hotelCap, 1);
        return { rates: [rate({ provider: "ratehawk", id: "7", name: "Ritz", net: "180.00" })], error: null };
      }
      assert.equal(query.radius, 2_000);
      assert.equal(query.hotelCap, 48);
      await new Promise(() => {});
      return { rates: [], error: null };
    },
    { guardMs: () => 40 }
  );
  assert.ok(Date.now() - started < 1_000);
  assert.deepEqual(calls.sort(), ["lies", "lot"]);
  assert.equal(collected.rates[0]?.providerHotelId, "7");
});

test("une ville découpe les hid liés et interroge la région, même avec un point", async () => {
  const linkedHids = Array.from({ length: DESTINATION_HID_CHUNK + 1 }, (_, index) => index + 1);
  linkedHids[linkedHids.length - 1] = 7947215;
  const batches: number[][] = [];
  let sawRegion = false;
  const collected = await collectRatehawkDestination(
    {
      linkedHids,
      regionId: 2734,
      coords: { lat: 48.86, lng: 2.35 },
      checkIn: "2027-01-08",
      checkOut: "2027-01-09",
      rooms: [{ adults: 2, children: [] }],
      city: "Paris",
    },
    async (query) => {
      if (query.hids?.length) {
        batches.push(query.hids);
        if (query.hids[0] === 1) return { rates: [], error: "RateHawk n’a pas répondu à temps." };
        assert.equal(query.hotelCap, query.hids.length);
        assert.equal(query.rateLimit, 4);
        return { rates: [rate({ provider: "ratehawk", id: "7947215", name: "Four Seasons Hotel George V", net: "900.00" })], error: null };
      }
      assert.equal(query.regionId, 2734);
      assert.equal(query.coords, undefined);
      assert.equal(query.radius, undefined);
      sawRegion = true;
      return { rates: [rate({ provider: "ratehawk", id: "3", name: "Autre", net: "120.00" })], error: null };
    },
    { guardMs: () => 1_000 }
  );
  assert.equal(sawRegion, true);
  assert.equal(batches.length, 2);
  assert.equal(batches[0]?.length, DESTINATION_HID_CHUNK);
  assert.deepEqual(batches[1], [7947215]);
  assert.deepEqual(
    collected.rates.map((row) => row.providerHotelId),
    ["7947215", "3"]
  );
});

test("un nom générique ne fusionne pas deux hôtels, un slug lisible redevient un nom", () => {
  assert.equal(agencyHotelName({ stored: null, live: "Hôtel", slug: "hotel_10480189", hid: 10480189 }), null);
  assert.equal(agencyHotelName({ stored: null, live: null, slug: "hotel_le_bristol_paris", hid: 8583792 }), "Hotel Le Bristol Paris");
  assert.equal(
    agencyHotelName({ stored: "Ritz Paris Hotel", live: "Hôtel", slug: "ritz", hid: 6595223 }),
    "Ritz Paris Hotel"
  );
  assert.equal(agencyHotelName({ linked: "Le Meurice - Dorchester Collection", live: "Hôtel", hid: 7822859 }), "Le Meurice - Dorchester Collection");

  const blank = { canonicals: [], links: [], hotels: [] };
  const hotel = (id: string): Parameters<typeof resolveCanonical>[3] => ({
    supplier: "ratehawk",
    id,
    name: "Hôtel",
    city: "Paris",
    latitude: null,
    longitude: null,
  });
  const first = resolveCanonical("ratehawk", "10480189", blank, hotel("10480189"));
  assert.equal(first.resolution.ok, true);
  if (!first.resolution.ok) return;
  const second = resolveCanonical("ratehawk", "10480190", first.memory, hotel("10480190"));
  assert.equal(second.resolution.ok, true);
  if (!second.resolution.ok) return;
  assert.equal(first.resolution.canonical.id, "canon:rh 10480189|paris");
  assert.equal(second.resolution.canonical.id, "canon:rh 10480190|paris");
  assert.equal(first.resolution.canonical.id.includes("canon:hotel"), false);
  assert.notEqual(first.resolution.canonical.id, second.resolution.canonical.id);

  const grouped = groupRatesByCanonical(
    [
      rate({ provider: "little_emperors", id: "6106", name: "Le Bristol Paris", net: "900.00", lat: 48.871, lng: 2.315 }),
      rate({ provider: "ratehawk", id: "8583792", name: "Hotel Le Bristol Paris", net: "880.00", lat: 48.8711, lng: 2.3151 }),
    ],
    memory()
  );
  assert.equal(grouped.hotels.length, 1);
  assert.notEqual(grouped.hotels[0]?.canonical.name, "Hôtel");
  assert.equal(grouped.hotels[0]?.canonical.id.includes("canon:hotel|"), false);
});

test("l’adresse et le pays d’un fournisseur complètent la fiche", () => {
  const stored = canonical({ address: null, countryCode: null });
  const built = rate({ provider: "little_emperors", id: "15", name: "Ritz Paris", net: "900.00", lat: 48.868, lng: 2.329 });
  built.hotel = { ...built.hotel, address: "15 place Vendôme", country: "France" };
  const grouped = groupRatesByCanonical([built], memory({ canonicals: [stored], links: [link({ provider: "little_emperors", providerHotelId: "15", status: "confirmed" })] }));
  assert.equal(grouped.hotels[0]?.canonical.address, "15 place Vendôme");
  assert.equal(grouped.hotels[0]?.canonical.countryCode, "FR");
});

test("la commission Expedia reste nulle et se lit « non communiquée »", () => {
  const grouped = groupRatesByCanonical([
    rate({ provider: "expedia", id: "4242", name: "Ritz", net: "240.00", commission: false }),
  ]);
  const row = grouped.hotels[0]?.rates[0];
  assert.equal(row?.source, "expedia");
  assert.equal(row?.commission, null);
  assert.equal(row?.commissionLabel, "non communiquée");
  assert.equal(row?.roomName, "Chambre supérieure");
  assert.equal(row?.board.code, "BB");
  assert.equal(row?.cancellation.refundable, true);
  const payload = JSON.stringify(grouped);
  assert.equal(payload.includes("providerRateToken"), false);
  assert.equal(payload.includes("bookHash"), false);
  assert.equal(payload.includes("marge"), false);
  assert.equal(payload.includes("prixVente"), false);
});

test("l’indicateur fermé n’interroge aucun fournisseur", async () => {
  let called = false;
  const result = await searchUnifiedHotels(stay, {
    enabled: () => false,
    providers: [
      runner("little_emperors", async () => {
        called = true;
        return { rates: [] };
      }),
      runner("ratehawk", async () => ({ rates: [] })),
      runner("expedia", async () => ({ rates: [] })),
    ],
  });
  assert.equal(called, false);
  assert.equal(result.enabled, false);
  assert.equal(result.hotels.length, 0);
  assert.equal(result.providers.every((row) => row.status === "desactive"), true);
});

test("la saisie demande une destination ou un hôtel, des dates et une occupation", () => {
  assert.equal(parseUnifiedHotelSearch({}).ok, false);
  const parsed = parseUnifiedHotelSearch({
    hotel: "Ritz",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, children: [] }],
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.query.hotelName, "Ritz");
});

test("un nom RateHawk repris du catalogue se regroupe avec Little Emperors", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({ provider: "little_emperors", id: "42", name: "Ritz Paris", net: "900.00", lat: 48.868, lng: 2.3287 }),
      rate({ provider: "ratehawk", id: "847291", name: "Ritz Paris", net: "880.00", lat: 48.86805, lng: 2.3288 }),
    ],
    memory()
  );
  assert.equal(grouped.hotels.length, 1);
  assert.deepEqual(grouped.hotels[0]?.providers, ["little_emperors", "ratehawk"]);
  assert.notEqual(grouped.hotels[0]?.canonical.name, "Hôtel");
});

test("la recherche par nom interroge les identifiants de la fiche, pas toute la ville", async () => {
  const ritz = canonical({
    id: CANON,
    name: "Ritz Paris",
    nameKey: "ritz paris",
    city: "Paris",
    cityKey: "paris",
  });
  const crillon = canonical({
    id: "22222222-2222-4222-8222-222222222222",
    name: "Hôtel de Crillon",
    nameKey: "hotel de crillon",
  });
  const found = matchCanonicalByName("ritz", [ritz, crillon]);
  assert.deepEqual(found.map((row) => row.name), ["Ritz Paris"]);
  const accent = matchCanonicalByName("hôtel de crillon", [ritz, crillon], "Paris");
  assert.deepEqual(accent.map((row) => row.name), ["Hôtel de Crillon"]);
  const elsewhere = matchCanonicalByName("Ritz Paris", [ritz], "Lyon");
  assert.deepEqual(elsewhere.map((row) => row.name), ["Ritz Paris"]);
  const lyonRitz = canonical({
    id: "33333333-3333-4333-8333-333333333333",
    name: "Ritz Lyon",
    nameKey: "ritz lyon",
    city: "Lyon",
    cityKey: "lyon",
    latitude: 45.76,
    longitude: 4.83,
  });
  const onlyLyon = matchCanonicalByName("ritz", [ritz, lyonRitz], "Lyon");
  assert.deepEqual(onlyLyon.map((row) => row.name), ["Ritz Lyon"]);

  const seen: UnifiedHotelSearchInput[] = [];
  const query: UnifiedHotelSearchInput = {
    hotelName: "Ritz Paris",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, children: [] }],
    coords: { lat: 48.85, lng: 2.35 },
  };
  const result = await searchUnifiedHotels(query, {
    enabled: () => true,
    memory: memory({
      canonicals: [ritz],
      links: [
        link({ provider: "little_emperors", providerHotelId: "42", status: "confirmed" }),
        link({ provider: "ratehawk", providerHotelId: "847291", status: "confirmed" }),
        link({ provider: "expedia", providerHotelId: "99", status: "confirmed" }),
        link({ provider: "ratehawk", providerHotelId: "1", status: "rejected" }),
      ],
    }),
    providers: [
      runner("little_emperors", async (input) => {
        seen.push(input);
        return {
          rates: [rate({ provider: "little_emperors", id: "42", name: "Ritz Paris", net: "900.00", lat: 48.868, lng: 2.329 })],
        };
      }),
      runner("ratehawk", async () => ({
        rates: [rate({ provider: "ratehawk", id: "847291", name: "Hôtel Ritz Paris", net: "880.00", lat: 48.868, lng: 2.329 })],
      })),
      runner("expedia", async () => ({
        rates: [rate({ provider: "expedia", id: "99", name: "Ritz Paris", net: "910.00", lat: 48.868, lng: 2.329, commission: false })],
      })),
    ],
  });
  assert.equal(seen[0]?.restrictToIds, true);
  assert.deepEqual(seen[0]?.leHotelIds, [42]);
  assert.deepEqual(seen[0]?.hids, [847291]);
  assert.deepEqual(seen[0]?.expediaPropertyIds, ["99"]);
  assert.equal(result.hotels.length, 1);
  assert.deepEqual(result.hotels[0]?.providers, ["little_emperors", "ratehawk", "expedia"]);
  const untouched = applyHotelName(query, memory());
  assert.equal(untouched.restrictToIds, undefined);

  const quiet = await searchUnifiedHotels(query, {
    enabled: () => true,
    memory: memory({
      canonicals: [ritz],
      links: [link({ provider: "little_emperors", providerHotelId: "42", status: "confirmed" })],
    }),
    providers: [
      runner("little_emperors", async () => ({ rates: [] })),
      runner("ratehawk", async () => ({ rates: [] })),
      runner("expedia", async () => ({ rates: [] })),
    ],
  });
  assert.equal(quiet.hotels.length, 0);
});

test("Barcelone retrouve les hid RateHawk reliés, y compris sans alias explicite", () => {
  assert.equal(cityMatchKey("Barcelone"), "barcelona");
  assert.equal(cityMatchKey("Vienne"), "vienna");
  assert.equal(cityMatchKey("Paris"), "paris");
  const wId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const palaceId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const barcelona = canonical({
    id: wId,
    name: "W Barcelona",
    nameKey: "w barcelona",
    city: "Barcelona",
    cityKey: "barcelona",
    countryCode: "ES",
    latitude: 41.368777,
    longitude: 2.190583,
    stars: 5,
  });
  const palace = canonical({
    id: palaceId,
    name: "Hotel Arts Barcelona",
    nameKey: "hotel arts barcelona",
    city: "Barcelona",
    cityKey: "barcelona",
    countryCode: "ES",
    latitude: 41.386887,
    longitude: 2.196223,
    stars: 5,
  });
  const paris = canonical();
  const catalog = memory({
    canonicals: [barcelona, palace, paris],
    links: [
      link({ canonicalId: wId, provider: "ratehawk", providerHotelId: "7572740", status: "confirmed" }),
      link({ canonicalId: palaceId, provider: "ratehawk", providerHotelId: "7566391", status: "confirmed" }),
      link({ canonicalId: CANON, provider: "ratehawk", providerHotelId: "900", status: "confirmed" }),
    ],
  });
  const coords = { lat: 41.38258, lng: 2.17707 };
  const byAlias = destinationLinkedHids(catalog, { destination: "Barcelone", city: "Barcelone", coords });
  assert.ok(byAlias.includes(7572740));
  assert.ok(byAlias.includes(7566391));
  assert.equal(byAlias.includes(900), false);
  const byGps = destinationLinkedHids(catalog, { destination: "Ciutat Comtal", city: "Ciutat Comtal", coords });
  assert.ok(byGps.includes(7572740));
  assert.ok(byGps.includes(7566391));
  assert.equal(byGps.includes(900), false);
  const scoped = scopeCanonicalMemory(catalog, { city: "Barcelone", coords });
  assert.deepEqual(
    scoped.canonicals.map((row) => row.name).sort(),
    ["Hotel Arts Barcelona", "W Barcelona"]
  );
});

test("W Barcelona avec destination Barcelone pose restrictToIds et le hid 7572740", async () => {
  const wId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const w = canonical({
    id: wId,
    name: "W Barcelona",
    nameKey: "w barcelona",
    city: "Barcelona",
    cityKey: "barcelona",
    countryCode: "ES",
    latitude: 41.368777,
    longitude: 2.190583,
    stars: 5,
  });
  const catalog = memory({
    canonicals: [w],
    links: [
      link({
        canonicalId: wId,
        provider: "ratehawk",
        providerHotelId: "7572740",
        providerName: "W Barcelona Hotel",
        status: "confirmed",
      }),
    ],
  });
  const query: UnifiedHotelSearchInput = {
    hotelName: "W Barcelona",
    destination: "Barcelone",
    city: "Barcelone",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, children: [] }],
    coords: { lat: 41.38258, lng: 2.17707 },
  };
  const named = applyHotelName(query, catalog);
  assert.equal(named.restrictToIds, true);
  assert.deepEqual(named.hids, [7572740]);
  const seen: UnifiedHotelSearchInput[] = [];
  await searchUnifiedHotels(query, {
    enabled: () => true,
    memory: catalog,
    lookupRatehawkByName: async () => {
      throw new Error("le catalogue RateHawk ne doit pas remplacer la fiche canonique");
    },
    providers: [
      runner("ratehawk", async (input) => {
        seen.push(input);
        return { rates: [] };
      }),
    ],
  });
  assert.equal(seen[0]?.restrictToIds, true);
  assert.deepEqual(seen[0]?.hids, [7572740]);
  assert.equal(seen[0]?.hotelName, "W Barcelona");
});

test("un nom absent du référentiel canonique interroge crm_ratehawk_hotels", async () => {
  const hid = pickRatehawkHotelsByName(
    "Mandarin Oriental Barcelona",
    [
      {
        hid: 1234567,
        name: "Mandarin Oriental Barcelona",
        city: "Barcelone",
        latitude: 41.388,
        longitude: 2.166,
      },
      {
        hid: 7572740,
        name: "W Barcelona Hotel",
        city: "Barcelone",
        latitude: 41.36863,
        longitude: 2.190268,
      },
    ],
    { city: "Barcelone", coords: { lat: 41.38258, lng: 2.17707 } }
  );
  assert.deepEqual(hid, [1234567]);
  const seen: UnifiedHotelSearchInput[] = [];
  await searchUnifiedHotels(
    {
      hotelName: "Mandarin Oriental Barcelona",
      destination: "Barcelone",
      city: "Barcelone",
      checkIn: "2027-06-10",
      checkOut: "2027-06-12",
      rooms: [{ adults: 2, children: [] }],
      coords: { lat: 41.38258, lng: 2.17707 },
    },
    {
      enabled: () => true,
      memory: memory(),
      lookupRatehawkByName: async (name, scope) => {
        assert.equal(name, "Mandarin Oriental Barcelona");
        assert.equal(scope.city, "Barcelone");
        return [1234567];
      },
      providers: [
        runner("ratehawk", async (input) => {
          seen.push(input);
          return { rates: [] };
        }),
      ],
    }
  );
  assert.equal(seen[0]?.restrictToIds, true);
  assert.deepEqual(seen[0]?.hids, [1234567]);
});

test("Paris reste sur sa clé et ses fiches", () => {
  assert.equal(cityMatchKey("Paris"), "paris");
  const catalog = memory({
    canonicals: [canonical()],
    links: [link({ provider: "ratehawk", providerHotelId: "900", status: "confirmed" })],
  });
  const hids = destinationLinkedHids(catalog, {
    destination: "Paris",
    city: "Paris",
    coords: { lat: 48.85341, lng: 2.3488 },
  });
  assert.deepEqual(hids, [900]);
  const ritz = canonical({ name: "Ritz Paris", nameKey: "ritz paris" });
  assert.deepEqual(
    matchCanonicalByName("ritz", [ritz], "Paris").map((row) => row.name),
    ["Ritz Paris"]
  );
});

test("W Barcelona ne garde que cet hôtel, sans voisin ni fiche vide", async () => {
  assert.equal(hotelNameMatches("W Barcelona", "W Barcelona"), true);
  assert.equal(hotelNameMatches("W Barcelona", "W Barcelona Hotel"), true);
  assert.equal(hotelNameMatches("W Barcelona", "Hotel Arts Barcelona"), false);
  assert.equal(hotelNameMatches("W Barcelona", "OD Barcelona"), false);
  assert.equal(hotelNameMatches("W Barcelona", "SLS Barcelona"), false);
  const wId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const artsId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const odId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const w = canonical({
    id: wId,
    name: "W Barcelona",
    nameKey: "w barcelona",
    city: "Barcelona",
    cityKey: "barcelona",
    countryCode: "ES",
    latitude: 41.368777,
    longitude: 2.190583,
    stars: 5,
  });
  const arts = canonical({
    id: artsId,
    name: "Hotel Arts Barcelona",
    nameKey: "hotel arts barcelona",
    city: "Barcelona",
    cityKey: "barcelona",
    countryCode: "ES",
    latitude: 41.386887,
    longitude: 2.196223,
    stars: 5,
  });
  const od = canonical({
    id: odId,
    name: "OD Barcelona",
    nameKey: "od barcelona",
    city: "Barcelona",
    cityKey: "barcelona",
    countryCode: "ES",
    latitude: 41.39,
    longitude: 2.17,
    stars: 4,
  });
  const catalog = memory({
    canonicals: [w, arts, od],
    links: [
      link({ canonicalId: wId, provider: "little_emperors", providerHotelId: "801", status: "confirmed" }),
      link({ canonicalId: wId, provider: "ratehawk", providerHotelId: "7572740", status: "confirmed" }),
      link({ canonicalId: artsId, provider: "little_emperors", providerHotelId: "802", status: "confirmed" }),
      link({ canonicalId: artsId, provider: "ratehawk", providerHotelId: "7566391", status: "confirmed" }),
    ],
  });
  assert.deepEqual(
    matchCanonicalByName("W Barcelona", catalog.canonicals, "Barcelone").map((row) => row.name),
    ["W Barcelona"]
  );
  const hid = pickRatehawkHotelsByName(
    "W Barcelona",
    [
      { hid: 7572740, name: "W Barcelona Hotel", city: "Barcelona", latitude: 41.36863, longitude: 2.190268 },
      { hid: 7566391, name: "Hotel Arts Barcelona", city: "Barcelona", latitude: 41.386887, longitude: 2.196223 },
      { hid: 111, name: "SLS Barcelona", city: "Barcelona", latitude: 41.39, longitude: 2.19 },
      { hid: 222, name: "OD Barcelona", city: "Barcelona", latitude: 41.39, longitude: 2.17 },
    ],
    { city: "Barcelone", coords: { lat: 41.38258, lng: 2.17707 } }
  );
  assert.deepEqual(hid, [7572740]);

  const seen: UnifiedHotelSearchInput[] = [];
  const result = await searchUnifiedHotels(
    {
      hotelName: "W Barcelona",
      destination: "Barcelone",
      city: "Barcelone",
      checkIn: "2027-06-10",
      checkOut: "2027-06-12",
      rooms: [{ adults: 2, children: [] }],
      coords: { lat: 41.38258, lng: 2.17707 },
    },
    {
      enabled: () => true,
      memory: catalog,
      lookupRatehawkByName: async () => {
        throw new Error("le catalogue RateHawk ne doit pas remplacer la fiche canonique");
      },
      providers: [
        runner("little_emperors", async (input) => {
          seen.push(input);
          return {
            rates: [
              rate({
                provider: "little_emperors",
                id: "801",
                name: "W Barcelona",
                city: "Barcelona",
                net: "420.00",
                lat: 41.368777,
                lng: 2.190583,
              }),
              rate({
                provider: "little_emperors",
                id: "802",
                name: "Hotel Arts Barcelona",
                city: "Barcelona",
                net: "380.00",
                lat: 41.386887,
                lng: 2.196223,
              }),
            ],
          };
        }),
        runner("ratehawk", async (input) => {
          seen.push(input);
          return {
            rates: [
              rate({
                provider: "ratehawk",
                id: "7572740",
                name: "W Barcelona Hotel",
                city: "Barcelona",
                net: "390.00",
                lat: 41.368777,
                lng: 2.190583,
              }),
              rate({
                provider: "ratehawk",
                id: "7566391",
                name: "Hotel Arts Barcelona",
                city: "Barcelona",
                net: "350.00",
                lat: 41.386887,
                lng: 2.196223,
              }),
              rate({
                provider: "ratehawk",
                id: "999",
                name: "Nobu Hotel Barcelona",
                city: "Barcelona",
                net: "310.00",
                lat: 41.39,
                lng: 2.18,
              }),
            ],
          };
        }),
        runner("expedia", async () => ({ rates: [] })),
      ],
    }
  );
  assert.equal(seen[0]?.restrictToIds, true);
  assert.deepEqual(seen[0]?.leHotelIds, [801]);
  assert.deepEqual(seen.find((row) => row.hids)?.hids, [7572740]);
  assert.equal(result.hotels.length, 1);
  assert.equal(result.hotels[0]?.canonical.name, "W Barcelona");
  assert.ok((result.hotels[0]?.rates.length || 0) > 0);
  assert.equal(
    result.hotels.some((hotel) => hotel.canonical.name.includes("Arts") || hotel.canonical.name.includes("Nobu") || hotel.canonical.name.includes("OD")),
    false
  );
  assert.equal(
    result.hotels.some((hotel) => hotel.rates.length === 0),
    false
  );
  assert.deepEqual(
    result.hotels[0]?.rates.map((row) => row.netCents),
    [42000, 39000]
  );
  assert.equal(result.hotels[0]?.rates[1]?.source, "ratehawk");
});

test("un lien RateHawk proposed reste séparé, un rejected aussi, un confirmed regroupe", () => {
  const triest = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "little_emperors",
        id: "501",
        name: "Radisson Blu Das Triest Hotel, Vienna",
        city: "Vienna",
        net: "210.00",
        lat: 48.19,
        lng: 16.36,
      }),
      rate({
        provider: "ratehawk",
        id: "8801",
        name: "Radisson Blu Das Triest Hotel, Vienna",
        city: "Vienna",
        net: "180.00",
        lat: 48.1901,
        lng: 16.3601,
      }),
      rate({
        provider: "little_emperors",
        id: "502",
        name: "Hotel Sans Souci, Vienna",
        city: "Vienna",
        net: "260.00",
        lat: 48.2,
        lng: 16.36,
      }),
      rate({
        provider: "ratehawk",
        id: "8802",
        name: "Hotel Sans Souci Wien",
        city: "Vienna",
        net: "240.00",
        lat: 48.2001,
        lng: 16.3601,
      }),
    ],
    memory({
      canonicals: [
        canonical({
          id: triest,
          name: "Radisson Blu Das Triest Hotel, Vienna",
          nameKey: "radisson blu das triest hotel vienna",
          city: "Vienna",
          cityKey: "vienna",
          countryCode: "AT",
          latitude: 48.19,
          longitude: 16.36,
        }),
        canonical({
          id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          name: "Hotel Sans Souci, Vienna",
          nameKey: "hotel sans souci vienna",
          city: "Vienna",
          cityKey: "vienna",
          countryCode: "AT",
          latitude: 48.2,
          longitude: 16.36,
        }),
      ],
      links: [
        link({
          canonicalId: triest,
          provider: "little_emperors",
          providerHotelId: "501",
          providerName: "Radisson Blu Das Triest Hotel, Vienna",
          status: "confirmed",
        }),
        link({
          canonicalId: triest,
          provider: "ratehawk",
          providerHotelId: "8801",
          providerName: "Radisson Blu Das Triest Hotel, Vienna",
          status: "proposed",
        }),
        link({
          canonicalId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          provider: "little_emperors",
          providerHotelId: "502",
          providerName: "Hotel Sans Souci, Vienna",
          status: "confirmed",
        }),
        link({
          canonicalId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          provider: "ratehawk",
          providerHotelId: "8802",
          providerName: "Hotel Sans Souci Wien",
          status: "rejected",
        }),
      ],
    })
  );
  const triestHotel = grouped.hotels.find((hotel) => hotel.canonical.id === triest);
  assert.ok(triestHotel);
  assert.equal(grouped.hotels.filter((hotel) => hotel.canonical.name.includes("Triest")).length, 2);
  assert.deepEqual(triestHotel?.providers, ["little_emperors"]);
  assert.equal(triestHotel?.lien, "confirme");
  assert.equal(triestHotel?.aVerifier, false);
  const triestRh = grouped.hotels.find((hotel) => hotel.providers.includes("ratehawk") && hotel.canonical.name.includes("Triest"));
  assert.equal(triestRh?.lien, "aucun");
  assert.equal(triestRh?.aVerifier, false);
  assert.notEqual(triestRh?.rates[0]?.linkStatus, "proposed");
  const souci = grouped.hotels.filter((hotel) => hotel.canonical.name.includes("Sans Souci"));
  assert.equal(souci.length, 2);
  assert.equal(souci.find((hotel) => hotel.providers.includes("ratehawk"))?.lien, "aucun");
  assert.equal(souci.find((hotel) => hotel.providers.includes("ratehawk"))?.aVerifier, false);
  assert.equal(grouped.proposedLinks.length, 0);
});

test("les faux positifs de production ne se regroupent jamais", () => {
  const pairs: Array<{ left: string; right: string; city: string; lat?: number; lng?: number }> = [
    { left: "Grand Hotel Mercure Biedermeier Wien", right: "Grand Hotel Wien", city: "Vienna" },
    { left: "Four Seasons Hotel Tokyo at Otemachi", right: "Four Seasons Hotel Tokyo at Marunouchi", city: "Tokyo" },
    { left: "Tivoli Avenida Liberdade", right: "Avani Avenida Liberdade", city: "Lisbon" },
    { left: "Hyatt Regency Izmir IstinyePark", right: "Grand Hyatt Izmir Istinyepark", city: "Izmir" },
    { left: "King David Hotel", right: "King David Residence Luxury 3 BD", city: "Jerusalem" },
    { left: "W Fort Lauderdale", right: "Bnb Hyperion | Modern 2B Getaway", city: "Fort Lauderdale" },
    { left: "Bellagio", right: "Paris Las Vegas", city: "Las Vegas" },
  ];
  for (const pair of pairs) {
    const grouped = groupRatesByCanonical(
      [
        rate({
          provider: "little_emperors",
          id: "1",
          name: pair.left,
          city: pair.city,
          net: "200.00",
          lat: pair.lat,
          lng: pair.lng,
        }),
        rate({
          provider: "ratehawk",
          id: "2",
          name: pair.right,
          city: pair.city,
          net: "180.00",
          lat: pair.lat,
          lng: pair.lng,
        }),
      ],
      memory()
    );
    assert.equal(grouped.hotels.length, 2, `${pair.left} / ${pair.right}`);
    assert.equal(
      grouped.hotels.some((hotel) => hotel.providers.length > 1),
      false,
      `${pair.left} / ${pair.right}`
    );
    assert.equal(grouped.hotels.every((hotel) => hotel.aVerifier === false), true);
  }
});

test("un lien confirmed regroupe RateHawk et Little Emperors par prix net croissant", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "little_emperors",
        id: "501",
        name: "Radisson Blu Das Triest Hotel, Vienna",
        city: "Vienna",
        net: "210.00",
        lat: 48.19,
        lng: 16.36,
      }),
      rate({
        provider: "ratehawk",
        id: "8801",
        name: "Radisson Blu Das Triest Hotel, Vienna",
        city: "Vienna",
        net: "180.00",
        lat: 48.1901,
        lng: 16.3601,
      }),
    ],
    memory({
      canonicals: [
        canonical({
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          name: "Radisson Blu Das Triest Hotel, Vienna",
          nameKey: "radisson blu das triest hotel vienna",
          city: "Vienna",
          cityKey: "vienna",
          countryCode: "AT",
          latitude: 48.19,
          longitude: 16.36,
        }),
      ],
      links: [
        link({
          canonicalId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          provider: "little_emperors",
          providerHotelId: "501",
          status: "confirmed",
        }),
        link({
          canonicalId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          provider: "ratehawk",
          providerHotelId: "8801",
          status: "confirmed",
        }),
      ],
    })
  );
  assert.equal(grouped.hotels.length, 1);
  assert.deepEqual(grouped.hotels[0]?.providers, ["little_emperors", "ratehawk"]);
  assert.equal(grouped.hotels[0]?.lien, "confirme");
  assert.equal(grouped.hotels[0]?.aVerifier, false);
  assert.deepEqual(
    grouped.hotels[0]?.rates.map((row) => row.netCents),
    [18000, 21000]
  );
});

test("un second identifiant RateHawk ne rejoint pas la fiche, sauf doublon interne", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({ provider: "little_emperors", id: "10", name: "Hôtel de Crillon", net: "100.00", lat: 48.868, lng: 2.3214 }),
      rate({ provider: "ratehawk", id: "900", name: "Hôtel de Crillon", net: "90.00", lat: 48.86805, lng: 2.32145 }),
      rate({ provider: "ratehawk", id: "901", name: "Hôtel de Crillon", net: "95.00", lat: 48.86806, lng: 2.32146 }),
    ],
    memory({
      canonicals: [canonical()],
      links: [
        link({ provider: "little_emperors", providerHotelId: "10", status: "confirmed" }),
        link({ provider: "ratehawk", providerHotelId: "900", status: "confirmed" }),
        link({ provider: "ratehawk", providerHotelId: "901", status: "confirmed" }),
      ],
    })
  );
  const main = grouped.hotels.find((hotel) => hotel.canonical.id === CANON);
  assert.ok(main);
  const hawkIds = new Set(main?.rates.filter((row) => row.source === "ratehawk").map((row) => row.providerHotelId));
  assert.equal(hawkIds.size, 2);
  assert.equal(grouped.hotels.length, 1);

  const far = groupRatesByCanonical(
    [
      rate({ provider: "little_emperors", id: "10", name: "Hôtel de Crillon", net: "100.00", lat: 48.868, lng: 2.3214 }),
      rate({ provider: "ratehawk", id: "900", name: "Hôtel de Crillon", net: "90.00", lat: 48.86805, lng: 2.32145 }),
      rate({ provider: "ratehawk", id: "777", name: "Autre Palace Paris", net: "80.00", lat: 48.87, lng: 2.33 }),
    ],
    memory({
      canonicals: [canonical()],
      links: [
        link({ provider: "little_emperors", providerHotelId: "10", status: "confirmed" }),
        link({ provider: "ratehawk", providerHotelId: "900", status: "confirmed" }),
        link({ provider: "ratehawk", providerHotelId: "777", status: "confirmed" }),
      ],
    })
  );
  const kept = far.hotels.find((hotel) => hotel.canonical.id === CANON);
  const hawk = new Set(kept?.rates.filter((row) => row.source === "ratehawk").map((row) => row.providerHotelId));
  assert.equal(hawk.size, 1);
  assert.equal(far.hotels.length, 2);
});

const nestroy = { lat: 48.21642, lng: 16.38651 };
const nestroyNear = { lat: 48.216438, lng: 16.38651 };

test("deux fiches RateHawk Imlauer à 2 m fusionnent, tarifs triés, métadonnées intactes", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "ratehawk",
        id: "71001",
        name: "IMLAUER Hotel Nestroy Wien",
        city: "Vienna",
        address: "Rotensterngasse 12",
        net: "210.00",
        lat: nestroy.lat,
        lng: nestroy.lng,
        room: "Deluxe Nestroy",
        stars: 4,
      }),
      rate({
        provider: "ratehawk",
        id: "71002",
        name: "Hotel Imlauer Vienna",
        city: "Vienna",
        address: "Rotensterngasse 10-12",
        net: "175.00",
        lat: nestroyNear.lat,
        lng: nestroyNear.lng,
        room: "Superior Imlauer",
        stars: 4,
      }),
    ],
    memory()
  );
  assert.equal(grouped.hotels.length, 1);
  const hotel = grouped.hotels[0];
  assert.ok(hotel);
  assert.deepEqual(
    hotel.rates.map((row) => row.netCents),
    [17500, 21000]
  );
  assert.deepEqual(
    hotel.rates.map((row) => row.providerHotelId),
    ["71002", "71001"]
  );
  assert.equal(hotel.rates[0]?.roomName, "Superior Imlauer");
  assert.equal(hotel.rates[1]?.roomName, "Deluxe Nestroy");
  assert.equal(hotel.rates[0]?.source, "ratehawk");
  assert.equal(hotel.rates[1]?.source, "ratehawk");
  assert.equal(hotel.rates[0]?.board.code, "BB");
  assert.ok(hotel.canonical.address);
  assert.equal(grouped.confirmedLinks.length, 0);
});

test("une fiche RateHawk orpheline rejoint la fiche canonique déjà reliée à RateHawk et Little Emperors", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "little_emperors",
        id: "501",
        name: "Hotel Imlauer Vienna",
        city: "Vienna",
        address: "Rotensterngasse 10-12",
        net: "240.00",
        lat: nestroy.lat,
        lng: nestroy.lng,
      }),
      rate({
        provider: "ratehawk",
        id: "8801",
        name: "Hotel Imlauer Vienna",
        city: "Vienna",
        address: "Rotensterngasse 10-12",
        net: "200.00",
        lat: nestroy.lat,
        lng: nestroy.lng,
      }),
      rate({
        provider: "ratehawk",
        id: "8802",
        name: "IMLAUER Hotel Nestroy Wien",
        city: "Vienna",
        address: "Rotensterngasse 12",
        net: "180.00",
        lat: nestroy.lat + 0.000045,
        lng: nestroy.lng,
        room: "Nestroy Twin",
      }),
    ],
    memory({
      canonicals: [
        canonical({
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          name: "Hotel Imlauer Vienna",
          nameKey: "hotel imlauer vienna",
          city: "Vienna",
          cityKey: "vienna",
          countryCode: "AT",
          address: "Rotensterngasse 10-12",
          latitude: nestroy.lat,
          longitude: nestroy.lng,
          stars: 4,
        }),
      ],
      links: [
        link({
          canonicalId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          provider: "little_emperors",
          providerHotelId: "501",
          providerName: "Hotel Imlauer Vienna",
          status: "confirmed",
        }),
        link({
          canonicalId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          provider: "ratehawk",
          providerHotelId: "8801",
          providerName: "Hotel Imlauer Vienna",
          status: "confirmed",
        }),
      ],
    })
  );
  assert.equal(grouped.hotels.length, 1);
  const hotel = grouped.hotels[0];
  assert.equal(hotel?.canonical.id, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(hotel?.canonical.name, "Hotel Imlauer Vienna");
  assert.deepEqual(hotel?.providers, ["little_emperors", "ratehawk"]);
  assert.deepEqual(
    hotel?.rates.map((row) => row.netCents),
    [18000, 20000, 24000]
  );
  const orphan = hotel?.rates.find((row) => row.providerHotelId === "8802");
  assert.equal(orphan?.roomName, "Nestroy Twin");
  assert.equal(orphan?.source, "ratehawk");
  assert.equal(grouped.confirmedLinks.some((row) => row.providerHotelId === "8802"), false);
});

test("deux enseignes au même immeuble restent deux fiches", () => {
  const pairs = [
    { left: "Novotel Wien Hauptbahnhof", right: "ibis Wien Hauptbahnhof" },
    { left: "Marriott Vienna", right: "JW Marriott Vienna" },
  ];
  for (const pair of pairs) {
    const grouped = groupRatesByCanonical(
      [
        rate({
          provider: "ratehawk",
          id: "1",
          name: pair.left,
          city: "Vienna",
          address: "Hauptbahnhof 1",
          net: "200.00",
          lat: 48.185,
          lng: 16.377,
        }),
        rate({
          provider: "ratehawk",
          id: "2",
          name: pair.right,
          city: "Vienna",
          address: "Hauptbahnhof 1",
          net: "180.00",
          lat: 48.18509,
          lng: 16.377,
        }),
      ],
      memory()
    );
    assert.equal(grouped.hotels.length, 2, `${pair.left} / ${pair.right}`);
  }
});

test("hôtel et résidence à la même adresse restent deux fiches", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "ratehawk",
        id: "11",
        name: "King David Hotel",
        city: "Jerusalem",
        address: "23 King David Street",
        net: "300.00",
        lat: 31.774,
        lng: 35.222,
      }),
      rate({
        provider: "ratehawk",
        id: "12",
        name: "King David Residence",
        city: "Jerusalem",
        address: "23 King David Street",
        net: "220.00",
        lat: 31.77404,
        lng: 35.222,
      }),
    ],
    memory()
  );
  assert.equal(grouped.hotels.length, 2);
});

test("deux hôtels voisins qui ne partagent que des mots génériques restent séparés", () => {
  const pairs = [
    { left: "Grand Hotel Wien", right: "Grand Hotel Mercure Biedermeier Wien" },
    { left: "Hotel Wien", right: "City Hotel Wien" },
  ];
  for (const pair of pairs) {
    const grouped = groupRatesByCanonical(
      [
        rate({
          provider: "ratehawk",
          id: "21",
          name: pair.left,
          city: "Vienna",
          address: "Karntner Ring 9",
          net: "190.00",
          lat: 48.201,
          lng: 16.371,
        }),
        rate({
          provider: "ratehawk",
          id: "22",
          name: pair.right,
          city: "Vienna",
          address: "Karntner Ring 8",
          net: "160.00",
          lat: 48.20113,
          lng: 16.371,
        }),
      ],
      memory()
    );
    assert.equal(grouped.hotels.length, 2, `${pair.left} / ${pair.right}`);
  }
});

test("le même mot distinctif loin et dans une autre rue reste deux fiches", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "ratehawk",
        id: "31",
        name: "IMLAUER Hotel Nestroy Wien",
        city: "Vienna",
        address: "Rotensterngasse 12",
        net: "180.00",
        lat: nestroy.lat,
        lng: nestroy.lng,
      }),
      rate({
        provider: "ratehawk",
        id: "32",
        name: "Hotel Imlauer Vienna",
        city: "Vienna",
        address: "Mariahilfer Strasse 80",
        net: "170.00",
        lat: nestroy.lat + 0.003,
        lng: nestroy.lng,
      }),
    ],
    memory()
  );
  assert.equal(grouped.hotels.length, 2);
});

test("Crivi's Hotel et Hotel Crivi's fusionnent malgré l’ordre des mots et les codes Mi IT", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "ratehawk",
        id: "7500804",
        name: "Crivi's Hotel",
        city: "Milan",
        address: "Corso di Porta Vigentina, 46, Milan",
        net: "77.00",
        lat: 45.452972,
        lng: 9.196165,
      }),
      rate({
        provider: "ratehawk",
        id: "11252167",
        name: "Hotel Crivi's",
        city: "Milan",
        address: "Corso di Porta Vigentina, 46 , Milan , Mi , IT , 20122, Milan",
        net: "86.00",
        lat: 45.45295,
        lng: 9.196285,
      }),
    ],
    memory()
  );
  assert.equal(grouped.hotels.length, 1);
  assert.deepEqual(
    grouped.hotels[0]?.rates.map((row) => row.providerHotelId),
    ["7500804", "11252167"]
  );
  assert.equal(grouped.confirmedLinks.every((link) => !supplierLinkCanBeStored(link)), true);
});

test("Four Seasons George V et Prince de Galles restent deux fiches RateHawk", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "ratehawk",
        id: "7947215",
        name: "Four Seasons George V Hotel",
        city: "Paris",
        address: "Avenue George V 31, Paris",
        net: "900.00",
        lat: 48.868744,
        lng: 2.300932,
      }),
      rate({
        provider: "ratehawk",
        id: "7571978",
        name: "Prince de Galles, a Luxury Collection Hotel, Paris",
        city: "Paris",
        address: "Avenue George V 33, Paris",
        net: "820.00",
        lat: 48.869102,
        lng: 2.300798,
      }),
    ],
    memory()
  );
  assert.equal(grouped.hotels.length, 2);
});

test("SIRO One Za'abeel et One&Only One Za'abeel restent deux fiches RateHawk", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "ratehawk",
        id: "11167781",
        name: "SIRO One Za'abeel",
        city: "Dubai",
        address: "Za'abeel Street, Zabeel 1, Dubaï",
        net: "410.00",
        lat: 25.22773,
        lng: 55.29099,
      }),
      rate({
        provider: "ratehawk",
        id: "10680371",
        name: "One&Only One Za'abeel",
        city: "Dubai",
        address: "Za'abeel Street, Za'abeel 1, Dubaï",
        net: "980.00",
        lat: 25.22791,
        lng: 55.29116,
      }),
    ],
    memory()
  );
  assert.equal(grouped.hotels.length, 2);
});

test("le nom seul, sans GPS ni adresse, ne fusionne pas deux fiches RateHawk", () => {
  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "ratehawk",
        id: "41",
        name: "IMLAUER Hotel Nestroy Wien",
        city: "Vienna",
        net: "180.00",
      }),
      rate({
        provider: "ratehawk",
        id: "42",
        name: "Hotel Imlauer Vienna",
        city: "Vienna",
        net: "170.00",
      }),
    ],
    memory()
  );
  assert.equal(grouped.hotels.length, 2);
});

const imlauerCatalog = [
  {
    hid: 7815230,
    name: "IMLAUER Hotel Nestroy Wien",
    city: "Vienna",
    address: "Rotensterngasse 12",
    lat: nestroy.lat,
    lng: nestroy.lng,
  },
  {
    hid: 7446000,
    name: "Hotel Imlauer Vienna",
    city: "Vienna",
    address: "Rotensterngasse 10-12",
    lat: nestroyNear.lat,
    lng: nestroyNear.lng,
  },
];

function expandFromCatalog(
  seeds: number[],
  catalog: typeof imlauerCatalog,
  extras: typeof imlauerCatalog = []
) {
  const rows = [...catalog, ...extras];
  const seedRows = rows.filter((row) => seeds.includes(row.hid));
  return expandInternalDuplicateHids(seedRows, rows);
}

test("l’ancien nom IMLAUER Hotel Nestroy Wien ramène les deux fiches et passe le filtre", async () => {
  const imlauerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const catalog = memory({
    canonicals: [
      canonical({
        id: imlauerId,
        name: "Hotel Imlauer Vienna",
        nameKey: "hotel imlauer vienna",
        city: "Vienna",
        cityKey: "vienna",
        countryCode: "AT",
        address: "Rotensterngasse 10-12",
        latitude: nestroy.lat,
        longitude: nestroy.lng,
        stars: 4,
      }),
    ],
    links: [
      link({
        canonicalId: imlauerId,
        provider: "ratehawk",
        providerHotelId: "7446000",
        providerName: "Hotel Imlauer Vienna",
        status: "confirmed",
      }),
      link({
        canonicalId: imlauerId,
        provider: "ratehawk",
        providerHotelId: "7815230",
        providerName: "IMLAUER Hotel Nestroy Wien",
        status: "confirmed",
      }),
    ],
  });
  assert.deepEqual(
    matchCanonicalByName("IMLAUER Hotel Nestroy Wien", catalog.canonicals, "Vienne", null, catalog.links).map((row) => row.name),
    ["Hotel Imlauer Vienna"]
  );
  const nestroyQuery: UnifiedHotelSearchInput = {
    hotelName: "IMLAUER Hotel Nestroy Wien",
    destination: "Vienne",
    city: "Vienne",
    checkIn: "2027-06-10",
    checkOut: "2027-06-12",
    rooms: [{ adults: 2, children: [] }],
  };
  const named = applyHotelName(nestroyQuery, catalog);
  assert.equal(named.restrictToIds, true);
  assert.deepEqual(named.hids?.slice().sort((a, b) => a - b), [7446000, 7815230]);
  assert.equal(hotelNameMatches("IMLAUER Hotel Nestroy Wien", "Hotel Imlauer Vienna"), false);
  assert.equal(
    hotelNameMatchesAny("IMLAUER Hotel Nestroy Wien", ["Hotel Imlauer Vienna", "IMLAUER Hotel Nestroy Wien"]),
    true
  );

  const grouped = groupRatesByCanonical(
    [
      rate({
        provider: "ratehawk",
        id: "7815230",
        name: "IMLAUER Hotel Nestroy Wien",
        city: "Vienna",
        address: "Rotensterngasse 12",
        net: "210.00",
        lat: nestroy.lat,
        lng: nestroy.lng,
        room: "Deluxe Nestroy",
      }),
      rate({
        provider: "ratehawk",
        id: "7446000",
        name: "Hotel Imlauer Vienna",
        city: "Vienna",
        address: "Rotensterngasse 10-12",
        net: "175.00",
        lat: nestroyNear.lat,
        lng: nestroyNear.lng,
        room: "Superior Imlauer",
      }),
    ],
    catalog
  );
  assert.equal(grouped.hotels.length, 1);
  assert.equal(grouped.hotels[0]?.canonical.name, "Hotel Imlauer Vienna");
  const presented = presentUnifiedHotels(
    grouped.hotels,
    { hotelName: "IMLAUER Hotel Nestroy Wien", city: "Vienne", destination: "Vienne" },
    catalog.canonicals,
    catalog.links
  );
  assert.equal(presented.length, 1);
  assert.equal(presented[0]?.canonical.name, "Hotel Imlauer Vienna");

  const seen: UnifiedHotelSearchInput[] = [];
  const result = await searchUnifiedHotels(
    {
      hotelName: "IMLAUER Hotel Nestroy Wien",
      destination: "Vienne",
      city: "Vienne",
      checkIn: "2027-06-10",
      checkOut: "2027-06-12",
      rooms: [{ adults: 2, children: [] }],
      coords: { lat: 48.2082, lng: 16.3738 },
    },
    {
      enabled: () => true,
      memory: memory(),
      lookupRatehawkByName: async (name) => {
        assert.equal(name, "IMLAUER Hotel Nestroy Wien");
        return [7815230];
      },
      expandRatehawkDuplicates: async (hids) => {
        assert.deepEqual(hids, [7815230]);
        return expandFromCatalog(hids, imlauerCatalog);
      },
      providers: [
        runner("ratehawk", async (input) => {
          seen.push(input);
          const wanted = new Set((input.hids || []).map(String));
          return {
            rates: [
              rate({
                provider: "ratehawk",
                id: "7815230",
                name: "IMLAUER Hotel Nestroy Wien",
                city: "Vienna",
                address: "Rotensterngasse 12",
                net: "210.00",
                lat: nestroy.lat,
                lng: nestroy.lng,
                room: "Deluxe Nestroy",
              }),
              rate({
                provider: "ratehawk",
                id: "7446000",
                name: "Hotel Imlauer Vienna",
                city: "Vienna",
                address: "Rotensterngasse 10-12",
                net: "175.00",
                lat: nestroyNear.lat,
                lng: nestroyNear.lng,
                room: "Superior Imlauer",
              }),
            ].filter((row) => wanted.has(row.providerHotelId)),
          };
        }),
      ],
    }
  );
  assert.equal(seen[0]?.restrictToIds, true);
  assert.deepEqual(seen[0]?.hids?.slice().sort((a, b) => a - b), [7446000, 7815230]);
  assert.equal(result.hotels.length, 1);
  assert.equal(result.hotels[0]?.canonical.name, "Hotel Imlauer Vienna");
  assert.deepEqual(
    result.hotels[0]?.rates.map((row) => row.providerHotelId),
    ["7446000", "7815230"]
  );
  assert.deepEqual(
    result.hotels[0]?.rates.map((row) => row.netCents),
    [17500, 21000]
  );
});

test("l’expansion par nom n’ajoute ni une autre enseigne, ni une résidence, ni un hôtel loin", async () => {
  const extras = [
    {
      hid: 9001,
      name: "ibis Wien Hauptbahnhof",
      city: "Vienna",
      address: "Rotensterngasse 12",
      lat: nestroy.lat,
      lng: nestroy.lng,
    },
    {
      hid: 9002,
      name: "JW Marriott Vienna",
      city: "Vienna",
      address: "Rotensterngasse 10-12",
      lat: nestroy.lat,
      lng: nestroy.lng,
    },
    {
      hid: 9003,
      name: "Imlauer Residence",
      city: "Vienna",
      address: "Rotensterngasse 12",
      lat: nestroy.lat,
      lng: nestroy.lng,
    },
    {
      hid: 9004,
      name: "Hotel Imlauer Vienna",
      city: "Vienna",
      address: "Mariahilfer Strasse 80",
      lat: nestroy.lat + 0.003,
      lng: nestroy.lng,
    },
  ];
  assert.deepEqual(expandFromCatalog([7815230], imlauerCatalog, extras), [7815230, 7446000]);

  const seen: UnifiedHotelSearchInput[] = [];
  const result = await searchUnifiedHotels(
    {
      hotelName: "Novotel Wien Hauptbahnhof",
      destination: "Vienne",
      city: "Vienne",
      checkIn: "2027-06-10",
      checkOut: "2027-06-12",
      rooms: [{ adults: 2, children: [] }],
    },
    {
      enabled: () => true,
      memory: memory(),
      lookupRatehawkByName: async () => [501],
      expandRatehawkDuplicates: async () =>
        expandInternalDuplicateHids(
          [
            {
              hid: 501,
              name: "Novotel Wien Hauptbahnhof",
              city: "Vienna",
              address: "Hauptbahnhof 1",
              lat: 48.185,
              lng: 16.377,
            },
          ],
          [
            {
              hid: 501,
              name: "Novotel Wien Hauptbahnhof",
              city: "Vienna",
              address: "Hauptbahnhof 1",
              lat: 48.185,
              lng: 16.377,
            },
            {
              hid: 502,
              name: "ibis Wien Hauptbahnhof",
              city: "Vienna",
              address: "Hauptbahnhof 1",
              lat: 48.18509,
              lng: 16.377,
            },
          ]
        ),
      providers: [
        runner("ratehawk", async (input) => {
          seen.push(input);
          return {
            rates: [
              rate({
                provider: "ratehawk",
                id: "501",
                name: "Novotel Wien Hauptbahnhof",
                city: "Vienna",
                address: "Hauptbahnhof 1",
                net: "200.00",
                lat: 48.185,
                lng: 16.377,
              }),
            ],
          };
        }),
      ],
    }
  );
  assert.deepEqual(seen[0]?.hids, [501]);
  assert.equal(result.hotels.length, 1);
  assert.equal(result.hotels[0]?.canonical.name, "Novotel Wien Hauptbahnhof");
});

test("W Barcelona reste une fiche, sans voisin, même avec l’expansion des doublons", async () => {
  const seen: UnifiedHotelSearchInput[] = [];
  const result = await searchUnifiedHotels(
    {
      hotelName: "W Barcelona",
      destination: "Barcelone",
      city: "Barcelone",
      checkIn: "2027-06-10",
      checkOut: "2027-06-12",
      rooms: [{ adults: 2, children: [] }],
      coords: { lat: 41.38258, lng: 2.17707 },
    },
    {
      enabled: () => true,
      memory: memory(),
      lookupRatehawkByName: async () => [7572740],
      expandRatehawkDuplicates: async (hids) => {
        assert.deepEqual(hids, [7572740]);
        return expandInternalDuplicateHids(
          [{ hid: 7572740, name: "W Barcelona Hotel", city: "Barcelona", address: "Placa Rosa dels Vents 1", lat: 41.36863, lng: 2.190268 }],
          [
            { hid: 7572740, name: "W Barcelona Hotel", city: "Barcelona", address: "Placa Rosa dels Vents 1", lat: 41.36863, lng: 2.190268 },
            { hid: 7566391, name: "Hotel Arts Barcelona", city: "Barcelona", address: "Carrer de la Marina 19-21", lat: 41.386887, lng: 2.196223 },
            { hid: 111, name: "SLS Barcelona", city: "Barcelona", address: "Carrer de la Pau 1", lat: 41.39, lng: 2.19 },
          ]
        );
      },
      providers: [
        runner("ratehawk", async (input) => {
          seen.push(input);
          return {
            rates: [
              rate({
                provider: "ratehawk",
                id: "7572740",
                name: "W Barcelona Hotel",
                city: "Barcelona",
                net: "390.00",
                lat: 41.368777,
                lng: 2.190583,
              }),
              rate({
                provider: "ratehawk",
                id: "7566391",
                name: "Hotel Arts Barcelona",
                city: "Barcelona",
                net: "350.00",
                lat: 41.386887,
                lng: 2.196223,
              }),
            ].filter((row) => (input.hids || []).map(String).includes(row.providerHotelId)),
          };
        }),
      ],
    }
  );
  assert.deepEqual(seen[0]?.hids, [7572740]);
  assert.equal(result.hotels.length, 1);
  assert.equal(result.hotels[0]?.canonical.name, "W Barcelona Hotel");
  assert.equal(result.hotels.some((hotel) => hotel.rates.length === 0), false);
  assert.equal(
    result.hotels.some((hotel) => hotel.canonical.name.includes("Arts") || hotel.canonical.name.includes("SLS")),
    false
  );
});

test("une recherche Milan écarte les hôtels RateHawk de l’Ohio", async () => {
  const result = await searchUnifiedHotels(
    { destination: "Milan", checkIn: "2027-03-10", checkOut: "2027-03-12", rooms: [{ adults: 2, children: [] }], coords: { lat: 45.4642, lng: 9.19 } },
    {
      enabled: () => true,
      memory: memory(),
      providers: [
        runner("little_emperors", async () => ({ rates: [] }), false),
        runner("ratehawk", async () => ({
          rates: [
            {
              ...rate({ provider: "ratehawk", id: "1", name: "Days Inn Milan", city: "Milan", net: "80.00", lat: 41.29, lng: -82.6 }),
              hotel: {
                ...rate({ provider: "ratehawk", id: "1", name: "Days Inn Milan", city: "Milan", net: "80.00", lat: 41.29, lng: -82.6 }).hotel,
                country: "US",
              },
            },
            {
              ...rate({ provider: "ratehawk", id: "2", name: "Bulgari Hotel Milano", city: "Milan", net: "900.00", lat: 45.467, lng: 9.191 }),
              hotel: {
                ...rate({ provider: "ratehawk", id: "2", name: "Bulgari Hotel Milano", city: "Milan", net: "900.00", lat: 45.467, lng: 9.191 }).hotel,
                country: "IT",
              },
            },
          ],
        })),
        runner("expedia", async () => ({ rates: [] }), false),
      ],
    }
  );
  assert.equal(result.hotels.length, 1);
  assert.equal(result.hotels[0]?.canonical.name, "Bulgari Hotel Milano");
  assert.equal(result.providers.find((row) => row.provider === "ratehawk")?.rateCount, 1);
});

test("la route agence est coupée par défaut et le parcours client ne la lit pas", () => {
  const route = readFileSync(join(root, "app/api/admin/hotels/recherche/route.ts"), "utf8");
  assert.match(route, /requireStaff/);
  assert.match(route, /unifiedHotelSearchEnabled/);
  assert.equal(route.includes("hotel-search"), false);
  const registry = readFileSync(join(root, "lib/crm/hotel-providers/registry.ts"), "utf8");
  assert.match(registry, /littleEmperorsRateProvider/);
  assert.match(registry, /searchRatehawkRates/);
  assert.match(registry, /searchExpediaCatalog/);
  for (const file of [
    "app/api/client/hotels/search/route.ts",
    "lib/crm/hotel-search.ts",
    "lib/crm/little-emperors.ts",
    "components/account/HotelSearch.tsx",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("unified-search"), false, file);
    assert.equal(src.includes("UNIFIED_HOTEL_SEARCH_ENABLED"), false, file);
  }
});
