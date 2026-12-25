import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { classifyAgencyRoute } from "./agency-routes";
import { rateFromShownRate, type ShownRateLike } from "./hotel-providers/rates";
import {
  dedupeHotelRoomRates,
  loadExpediaHotelRooms,
  loadUnifiedHotelRooms,
  parseUnifiedHotelRooms,
} from "./hotel-providers/unified-rooms";
import {
  hotelRoomsCacheKey,
  mergeFullHotelRates,
  mergeFullRatehawkRates,
  needsFullHotelRooms,
  needsFullRatehawkRooms,
} from "./hotel-providers/unified-rooms-view";
import { groupRatesByCanonical, ratehawkSearchUsedHotelPage, searchUnifiedHotels } from "./hotel-providers/unified-search";
import type { NormalizedRate, ProviderId } from "./hotel-providers/types";
import type { CanonicalMemory, CanonicalRecord, SupplierLinkRecord } from "./hotel-providers/canonical";

const root = process.cwd();
const CANON = "11111111-1111-4111-8111-111111111111";

const stay = {
  checkIn: "2027-06-10",
  checkOut: "2027-06-12",
  rooms: [{ adults: 2, children: [{ age: 4 }] }],
  currency: "EUR",
};

function shown(net: string, room = "Chambre supérieure", meal = "breakfast"): ShownRateLike {
  return {
    book_hash: `h-${net}-${room}`,
    room_name: room,
    meal_code: meal,
    meal_label: meal === "breakfast" ? "Petit-déjeuner" : "Sans repas",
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
  net: string;
  room?: string;
  meal?: string;
  lat?: number;
  lng?: number;
}): NormalizedRate {
  const built = rateFromShownRate(shown(input.net, input.room, input.meal), {
    hotelId: input.id,
    name: input.name,
    city: "Paris",
    stars: 5,
    coords: input.lat == null || input.lng == null ? null : { lat: input.lat, lng: input.lng },
  });
  assert.ok(built);
  return {
    ...built,
    provider: input.provider,
    providerHotelId: input.id,
    roomName: input.room || built.roomName,
  };
}

function canonical(): CanonicalRecord {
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
  };
}

function link(partial: Pick<SupplierLinkRecord, "provider" | "providerHotelId" | "status">): SupplierLinkRecord {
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

test("la saisie des chambres accepte les identifiants de la fiche et l’occupation", () => {
  const missing = parseUnifiedHotelRooms({ checkIn: stay.checkIn, checkOut: stay.checkOut, rooms: stay.rooms });
  assert.equal(missing.ok, false);
  const parsed = parseUnifiedHotelRooms({
    providerIds: { ratehawk: ["900", "901"], little_emperors: ["10"], expedia: ["e1"] },
    ...stay,
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.query.ratehawkHids, [900, 901]);
  assert.deepEqual(parsed.query.expediaPropertyIds, ["e1"]);
  const party = parseUnifiedHotelRooms({
    ratehawkHids: [900],
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    adults: 2,
    childrenAges: [4],
  });
  assert.equal(party.ok, true);
  if (!party.ok) return;
  assert.equal(party.query.rooms[0]?.adults, 2);
  assert.equal(party.query.rooms[0]?.children[0]?.age, 4);
});

test("deux identifiants RateHawk rendent tous les tarifs, dédoublonnés et triés par net", async () => {
  const seen: number[] = [];
  const result = await loadUnifiedHotelRooms(
    { ratehawkHids: [900, 901], littleEmperorsIds: [], expediaPropertyIds: ["e1"], ...stay },
    {
      enabled: () => true,
      bookingEnabled: () => false,
      searchRatehawk: async (query) => {
        const hid = query.hids?.[0];
        assert.equal(query.hids?.length, 1);
        assert.equal(query.rateLimit, undefined);
        seen.push(hid || 0);
        if (hid === 900) {
          return {
            ok: true,
            enabled: true,
            memory: memory(),
            rates: [
              rate({ provider: "ratehawk", id: "900", name: "Crillon", net: "300.00", room: "Suite" }),
              rate({ provider: "ratehawk", id: "900", name: "Crillon", net: "180.00", room: "Deluxe" }),
            ],
          };
        }
        return {
          ok: true,
          enabled: true,
          memory: memory(),
          rates: [
            rate({ provider: "ratehawk", id: "901", name: "Crillon", net: "180.00", room: "Deluxe" }),
            rate({ provider: "ratehawk", id: "901", name: "Crillon", net: "120.00", room: "Classique", meal: "nomeal" }),
          ],
        };
      },
    }
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(seen.sort(), [900, 901]);
  assert.deepEqual(
    result.rates.map((row) => row.netCents),
    [12000, 18000, 30000]
  );
  assert.equal(result.rates[0]?.source, "ratehawk");
  assert.equal(result.rates[0]?.roomName, "Classique");
  assert.equal(result.rates[0]?.board.label, "Sans repas");
  assert.equal(result.rates[1]?.commission?.amountCents, 1000);
  assert.equal(result.rates.some((row) => "sellCents" in row || "marge" in row), false);
  assert.equal(result.failedHids.length, 0);
  assert.equal(result.leFailed, false);
});

test("un hid en échec laisse les tarifs de l’autre, et un délai total est un échec", async () => {
  const partial = await loadUnifiedHotelRooms(
    { ratehawkHids: [900, 901], littleEmperorsIds: [], expediaPropertyIds: [], ...stay },
    {
      enabled: () => true,
      bookingEnabled: () => false,
      searchRatehawk: async (query) => {
        if (query.hids?.[0] === 901) return { ok: false, error: "RateHawk n’a pas répondu à temps." };
        return {
          ok: true,
          enabled: true,
          memory: memory(),
          rates: [rate({ provider: "ratehawk", id: "900", name: "Crillon", net: "180.00" })],
        };
      },
    }
  );
  assert.equal(partial.ok, true);
  if (!partial.ok) return;
  assert.deepEqual(partial.failedHids, ["901"]);
  assert.equal(partial.rates.length, 1);
  assert.match(partial.error || "", /Certains tarifs/);

  const timed = await loadUnifiedHotelRooms(
    { ratehawkHids: [900], littleEmperorsIds: [], expediaPropertyIds: [], ...stay },
    {
      enabled: () => true,
      timeoutMs: 30,
      searchRatehawk: () => new Promise(() => {}),
    }
  );
  assert.equal(timed.ok, false);
  if (timed.ok) return;
  assert.equal(timed.status, 502);
  assert.match(timed.message, /temps/);
});

test("la fusion garde Little Emperors et retrie par prix croissant", () => {
  const preview = [
    {
      source: "ratehawk",
      providerHotelId: "900",
      roomName: "Aperçu",
      board: { label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
      netCents: 20000,
      currency: "EUR",
    },
    {
      source: "little_emperors",
      providerHotelId: "10",
      roomName: "Membre",
      board: { label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite.", refundable: true, freeUntil: null },
      netCents: 15000,
      currency: "EUR",
    },
  ];
  const full = [
    {
      source: "ratehawk",
      providerHotelId: "900",
      roomName: "Suite",
      board: { label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite.", refundable: true, freeUntil: "2027-06-01" },
      netCents: 30000,
      currency: "EUR",
    },
    {
      source: "ratehawk",
      providerHotelId: "900",
      roomName: "Classique",
      board: { label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
      netCents: 12000,
      currency: "EUR",
    },
  ];
  const merged = mergeFullRatehawkRates(preview, full);
  assert.deepEqual(
    merged.map((row) => `${row.source}:${row.netCents}`),
    ["ratehawk:12000", "little_emperors:15000", "ratehawk:30000"]
  );
  const kept = mergeFullRatehawkRates(preview, full, ["900"]);
  assert.equal(kept.some((row) => row.roomName === "Aperçu"), true);
  assert.equal(kept.some((row) => row.roomName === "Classique"), false);
});

test("une fiche fusionnée porte les deux hid RateHawk, et hotelpage évite un second appel", async () => {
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
  const hotel = grouped.hotels[0];
  assert.deepEqual(hotel?.providerIds.ratehawk.slice().sort(), ["900", "901"]);
  assert.equal(ratehawkSearchUsedHotelPage({ restrictToIds: true, hids: [900, 901] }), true);
  assert.equal(ratehawkSearchUsedHotelPage({ restrictToIds: true, hids: [1, 2, 3, 4] }), false);
  assert.equal(ratehawkSearchUsedHotelPage({ hids: [900] }), false);

  const city = await searchUnifiedHotels(
    { destination: "Paris", checkIn: stay.checkIn, checkOut: stay.checkOut, rooms: stay.rooms },
    {
      enabled: () => true,
      memory: memory(),
      providers: [
        {
          id: "ratehawk",
          enabled: () => true,
          search: async () => ({ rates: [rate({ provider: "ratehawk", id: "900", name: "Crillon", net: "180.00" })] }),
        },
      ],
    }
  );
  assert.equal(city.hotels[0]?.ratehawkRoomsComplete, false);
  assert.equal(needsFullRatehawkRooms(city.hotels[0]!), true);

  const named = await searchUnifiedHotels(
    {
      hotelName: "Crillon",
      destination: "Paris",
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      rooms: stay.rooms,
      hids: [900],
      restrictToIds: true,
    },
    {
      enabled: () => true,
      memory: memory(),
      lookupRatehawkByName: async () => [900],
      expandRatehawkDuplicates: async (hids) => hids,
      providers: [
        {
          id: "ratehawk",
          enabled: () => true,
          search: async () => ({ rates: [rate({ provider: "ratehawk", id: "900", name: "Crillon", net: "180.00" })] }),
        },
      ],
    }
  );
  assert.equal(named.hotels[0]?.ratehawkRoomsComplete, true);
  assert.equal(needsFullRatehawkRooms(named.hotels[0]!), false);
});

test("Expedia Rapid reste un branchement vide, sans appel", async () => {
  const rates = await loadExpediaHotelRooms({
    propertyIds: ["e1"],
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    rooms: stay.rooms,
    currency: "EUR",
  });
  assert.deepEqual(rates, []);
  const source = readFileSync(join(root, "lib/crm/hotel-providers/unified-rooms.ts"), "utf8");
  assert.match(source, /loadExpediaHotelRooms/);
  assert.equal(source.includes("expediaSearchEnabled"), false);
  assert.equal(source.includes("EXPEDIA_SEARCH"), false);
});

test("la route agence exige le personnel, et le parcours client ne la lit pas", () => {
  const route = readFileSync(join(root, "app/api/admin/hotels/recherche/rooms/route.ts"), "utf8");
  assert.match(route, /requireStaff/);
  assert.match(route, /unifiedHotelSearchEnabled/);
  assert.equal(route.includes("sell"), false);
  const classified = classifyAgencyRoute("POST", "/api/admin/hotels/recherche/rooms");
  assert.equal(classified?.permission, "edit_dossiers");
  assert.equal(classified?.journal, true);
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  assert.match(search, /Chargement de toutes les chambres/);
  assert.match(search, /RoomGroupsSkeleton/);
  assert.match(search, /roomsAwaitFullLoad/);
  assert.match(search, /deskStarBadge/);
  assert.match(search, /row\.description\?\.trim\(\) \? row\.description/);
  assert.match(search, /Réessayer/);
  assert.match(search, /\/api\/admin\/hotels\/recherche\/rooms/);
  assert.match(search, /HotelResultsFilters/);
  assert.match(search, /HotelResultsMap/);
  assert.match(search, /loading="lazy"/);
  assert.match(search, /groupRatesByRoom/);
  assert.match(search, /groupEquivalentRooms/);
  assert.match(search, /groupRatesByCriteria/);
  const compare = readFileSync(join(root, "components/admin/UnifiedHotelRateCompare.tsx"), "utf8");
  const helpers = readFileSync(join(root, "lib/crm/hotel-providers/desk-rate-compare.ts"), "utf8");
  assert.match(compare, /Le moins cher/);
  assert.match(search, /fournisseurs/);
  assert.match(helpers, /net fournisseur/);
  assert.match(search, /Lire la suite/);
  assert.equal(search.toLowerCase().includes("marge"), false);
  const slim = readFileSync(join(root, "lib/crm/ratehawk/serp-slim.ts"), "utf8");
  assert.match(slim, /rates: rates\.slice\(0, 2\)/);
  for (const file of [
    "app/api/client/hotels/search/route.ts",
    "app/mon-compte/hotels/page.tsx",
    "lib/crm/hotel-search.ts",
    "components/account/HotelSearch.tsx",
    "lib/crm/city-names.ts",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("recherche/rooms"), false, file);
    assert.equal(src.includes("unified-rooms"), false, file);
  }
});

test("le cache de fiche suit les dates et l’occupation", () => {
  const hotel = {
    canonical: { id: CANON },
    providers: ["ratehawk"],
    rates: [],
    providerIds: { ratehawk: ["901", "900"] },
  };
  const left = hotelRoomsCacheKey(hotel, stay);
  const right = hotelRoomsCacheKey(hotel, { ...stay, checkOut: "2027-06-13" });
  assert.notEqual(left, right);
  assert.match(left, /900,901/);
});

test("la déduplication ignore l’identifiant RateHawk et garde la pension", () => {
  const rows = dedupeHotelRoomRates([
    rate({ provider: "ratehawk", id: "900", name: "Crillon", net: "180.00", room: "Deluxe" }),
    rate({ provider: "ratehawk", id: "901", name: "Crillon", net: "180.00", room: "Deluxe" }),
    rate({ provider: "ratehawk", id: "901", name: "Crillon", net: "180.00", room: "Deluxe", meal: "nomeal" }),
  ]);
  assert.equal(rows.length, 2);
});

test("l’ouverture d’une fiche recharge Little Emperors sans plafond ville, avec RateHawk", async () => {
  const seenLe: number[][] = [];
  const result = await loadUnifiedHotelRooms(
    { ratehawkHids: [900], littleEmperorsIds: ["10"], expediaPropertyIds: [], ...stay },
    {
      enabled: () => true,
      bookingEnabled: () => false,
      searchRatehawk: async () => ({
        ok: true,
        enabled: true,
        memory: memory(),
        rates: [rate({ provider: "ratehawk", id: "900", name: "Crillon", net: "220.00", room: "Deluxe" })],
      }),
      searchLittleEmperors: async (input) => {
        seenLe.push(input.hotelIds || []);
        assert.equal(input.bounds?.rateCap, undefined);
        return {
          ok: true,
          memory: memory(),
          rates: [
            rate({ provider: "little_emperors", id: "10", name: "Crillon", net: "150.00", room: "Membre" }),
            rate({ provider: "little_emperors", id: "10", name: "Crillon", net: "150.00", room: "Membre" }),
            rate({ provider: "little_emperors", id: "10", name: "Crillon", net: "310.00", room: "Suite" }),
          ],
        };
      },
    }
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(seenLe, [[10]]);
  assert.equal(result.leFailed, false);
  assert.deepEqual(
    result.rates.map((row) => `${row.source}:${row.netCents}`),
    ["little_emperors:15000", "ratehawk:22000", "little_emperors:31000"]
  );
  assert.equal(result.rates.some((row) => "sellCents" in row || "marge" in row), false);
});

test("un échec Little Emperors laisse RateHawk, et l’écran garde l’aperçu LE", async () => {
  const result = await loadUnifiedHotelRooms(
    { ratehawkHids: [900], littleEmperorsIds: ["10"], expediaPropertyIds: [], ...stay },
    {
      enabled: () => true,
      bookingEnabled: () => false,
      searchRatehawk: async () => ({
        ok: true,
        enabled: true,
        memory: memory(),
        rates: [rate({ provider: "ratehawk", id: "900", name: "Crillon", net: "180.00" })],
      }),
      searchLittleEmperors: async () => ({ ok: false, reason: "timeout", rates: [] }),
    }
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.leFailed, true);
  assert.equal(result.rates.length, 1);
  assert.equal(result.rates[0]?.source, "ratehawk");
  const preview = [
    {
      source: "little_emperors",
      providerHotelId: "10",
      roomName: "Aperçu membre",
      board: { label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite.", refundable: true, freeUntil: null as string | null },
      netCents: 14000,
      currency: "EUR",
    },
    {
      source: "ratehawk",
      providerHotelId: "900",
      roomName: "Aperçu",
      board: { label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null as string | null },
      netCents: 20000,
      currency: "EUR",
    },
  ];
  const merged = mergeFullHotelRates(preview, result.rates, { failedHids: result.failedHids, leFailed: true });
  assert.equal(merged.some((row) => row.roomName === "Aperçu membre"), true);
  assert.equal(merged.some((row) => row.source === "ratehawk" && row.netCents === 18000), true);
});

test("une fiche Little Emperors seule recharge le détail, sans hotelpage", async () => {
  const result = await loadUnifiedHotelRooms(
    { ratehawkHids: [], littleEmperorsIds: ["10"], expediaPropertyIds: [], ...stay },
    {
      enabled: () => true,
      bookingEnabled: () => false,
      searchRatehawk: async () => {
        throw new Error("RateHawk ne doit pas être appelé");
      },
      searchLittleEmperors: async () => ({
        ok: true,
        memory: memory(),
        rates: [rate({ provider: "little_emperors", id: "10", name: "Crillon", net: "175.00" })],
      }),
    }
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.rates[0]?.source, "little_emperors");
  assert.equal(needsFullHotelRooms({ canonical: { id: CANON }, providers: ["little_emperors"], rates: [], providerIds: { little_emperors: ["10"] } }), true);
  assert.equal(
    needsFullHotelRooms({
      canonical: { id: CANON },
      providers: ["little_emperors"],
      rates: [],
      providerIds: { little_emperors: ["10"] },
      littleEmperorsRoomsComplete: true,
    }),
    false
  );
});
