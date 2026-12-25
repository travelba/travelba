import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  applyDeskFilters,
  DEFAULT_DESK_FILTERS,
  deskFilterCountLabel,
  deskHotelCommissionPct,
  deskStarBadge,
  deskStarsLabel,
  deskProviderFilterOptions,
  rateHasBreakfast,
  visibleDeskRates,
} from "./hotel-providers/desk-filters";
import { hotelResultsMapRows } from "./hotel-providers/desk-map-rows";
import {
  formatLittleEmperorsDeskImages,
  formatRatehawkDeskImages,
  pickDeskHotelPhotos,
} from "./hotel-providers/desk-photos";
import { enrichUnifiedHotelPhotos, searchUnifiedHotels } from "./hotel-providers/unified-search";
import { rateFromShownRate, type ShownRateLike } from "./hotel-providers/rates";
import type { NormalizedRate, ProviderId } from "./hotel-providers/types";
import type { CanonicalMemory } from "./hotel-providers/canonical";

const root = process.cwd();

function shown(net: string, meal = "breakfast"): ShownRateLike {
  return {
    book_hash: `h-${net}-${meal}`,
    room_name: "Chambre supérieure",
    meal_code: meal,
    meal_label: meal === "breakfast" ? "Petit-déjeuner" : "Sans repas",
    payment_type: "deposit",
    net_amount: net,
    net_currency_code: "EUR",
    amount: net,
    currency_code: "EUR",
    free_cancellation_before: meal === "breakfast" ? "2027-06-01T18:00:00Z" : null,
    commission_info: { charge: { amount_gross: net, amount_commission: "10.00" } },
  };
}

function rate(input: {
  provider: ProviderId;
  id: string;
  name: string;
  net: string;
  meal?: string;
  refundable?: boolean;
  images?: string[];
  stars?: number;
}): NormalizedRate {
  const built = rateFromShownRate(shown(input.net, input.meal), {
    hotelId: input.id,
    name: input.name,
    city: "Paris",
    coords: { lat: 48.86, lng: 2.33 },
  });
  assert.ok(built);
  return {
    ...built,
    provider: input.provider,
    providerHotelId: input.id,
    hotel: { ...built.hotel, stars: input.stars ?? 5 },
    room: { ...built.room, images: input.images },
    cancellation: {
      ...built.cancellation,
      refundable: input.refundable ?? built.cancellation.refundable,
    },
  };
}

function hotel(partial: {
  id: string;
  name: string;
  stars?: number | null;
  providers: string[];
  rates: {
    source: string;
    board: { code?: string; label?: string };
    cancellation: { refundable: boolean };
    netCents: number;
    currency: string;
    commission?: { amountCents: number | null; percent: number | null } | null;
  }[];
  names?: string[];
}) {
  return {
    canonical: { id: partial.id, name: partial.name, stars: partial.stars ?? 5, latitude: 48.86, longitude: 2.33 },
    names: partial.names,
    providers: partial.providers,
    rates: partial.rates,
  };
}

test("les photos RateHawk posent 640x400, Little Emperors garde le cloudfront", () => {
  const template = "https://cdn.worldota.net/t/{size}/content/abc.jpeg";
  assert.deepEqual(formatRatehawkDeskImages([template]), ["https://cdn.worldota.net/t/640x400/content/abc.jpeg"]);
  assert.deepEqual(formatRatehawkDeskImages([], [{ url: template }]), ["https://cdn.worldota.net/t/640x400/content/abc.jpeg"]);
  const le = "https://d13bre0qp8legl.cloudfront.net/hotel.jpg";
  assert.deepEqual(formatLittleEmperorsDeskImages([le, "http://insecure.example/x.jpg"]), [le]);
  const picked = pickDeskHotelPhotos({
    ratehawkImages: [template],
    littleEmperorsImages: [le],
  });
  assert.equal(picked.imageUrl, "https://cdn.worldota.net/t/640x400/content/abc.jpeg");
  const fallback = pickDeskHotelPhotos({ ratehawkImages: [], littleEmperorsImages: [le] });
  assert.equal(fallback.imageUrl, le);
});

test("les filtres nom, étoiles, annulation, petit-déjeuner, fournisseur et tri restent côté écran", () => {
  const rows = [
    hotel({
      id: "a",
      name: "Hôtel de Crillon",
      names: ["Crillon Palace"],
      stars: 5,
      providers: ["ratehawk", "little_emperors"],
      rates: [
        { source: "ratehawk", board: { code: "RO" }, cancellation: { refundable: false }, netCents: 30000, currency: "EUR" },
        { source: "little_emperors", board: { code: "BB" }, cancellation: { refundable: true }, netCents: 28000, currency: "EUR" },
      ],
    }),
    hotel({
      id: "b",
      name: "Ibis Paris",
      stars: 3,
      providers: ["ratehawk"],
      rates: [{ source: "ratehawk", board: { code: "RO" }, cancellation: { refundable: true }, netCents: 9000, currency: "EUR" }],
    }),
    hotel({
      id: "c",
      name: "Lutetia",
      stars: 4,
      providers: ["little_emperors"],
      rates: [{ source: "little_emperors", board: { code: "HB" }, cancellation: { refundable: false }, netCents: 21000, currency: "EUR" }],
    }),
  ];

  const byName = applyDeskFilters(rows, { ...DEFAULT_DESK_FILTERS, name: "crillon palace" });
  assert.deepEqual(
    byName.map((row) => row.canonical.id),
    ["a"]
  );

  const five = applyDeskFilters(rows, { ...DEFAULT_DESK_FILTERS, stars: "5" });
  assert.deepEqual(
    five.map((row) => row.canonical.id),
    ["a"]
  );
  const four = applyDeskFilters(rows, { ...DEFAULT_DESK_FILTERS, stars: "4" });
  assert.deepEqual(
    four.map((row) => row.canonical.id),
    ["c"]
  );
  const luxury = applyDeskFilters(rows, DEFAULT_DESK_FILTERS);
  assert.equal(
    luxury.some((row) => row.canonical.id === "b"),
    false
  );

  const refundable = applyDeskFilters(rows, { ...DEFAULT_DESK_FILTERS, refundableOnly: true });
  assert.deepEqual(
    refundable.map((row) => row.canonical.id),
    ["a"]
  );
  assert.equal(refundable.find((row) => row.canonical.id === "a")?.visibleRates.length, 1);
  assert.equal(refundable.find((row) => row.canonical.id === "a")?.bestRate?.netCents, 28000);

  const breakfast = applyDeskFilters(rows, { ...DEFAULT_DESK_FILTERS, breakfastOnly: true });
  assert.deepEqual(
    breakfast.map((row) => row.canonical.id),
    ["c", "a"]
  );
  assert.equal(breakfast.find((row) => row.canonical.id === "a")?.bestRate?.netCents, 28000);
  assert.equal(rateHasBreakfast({ board: { code: "AI" } }), true);
  assert.equal(rateHasBreakfast({ board: { code: "RO" } }), false);
  assert.equal(visibleDeskRates(rows[0]!.rates, { refundableOnly: false, breakfastOnly: true }).length, 1);

  const compared = applyDeskFilters(rows, { ...DEFAULT_DESK_FILTERS, provider: "compared" });
  assert.deepEqual(
    compared.map((row) => row.canonical.id),
    ["a"]
  );
  const leOnly = applyDeskFilters(rows, { ...DEFAULT_DESK_FILTERS, provider: "little_emperors" });
  assert.deepEqual(
    leOnly.map((row) => row.canonical.id),
    ["c", "a"]
  );

  const expensive = applyDeskFilters(rows, { ...DEFAULT_DESK_FILTERS, sort: "price_desc" });
  assert.deepEqual(
    expensive.map((row) => row.canonical.id),
    ["a", "c"]
  );
  const stars = applyDeskFilters(rows, { ...DEFAULT_DESK_FILTERS, sort: "stars_desc" });
  assert.deepEqual(
    stars.map((row) => row.canonical.id),
    ["a", "c"]
  );
  const many = applyDeskFilters(rows, { ...DEFAULT_DESK_FILTERS, sort: "rates_desc" });
  assert.equal(many[0]?.canonical.id, "a");

  const commissionRows = [
    hotel({
      id: "low",
      name: "Low Commission",
      stars: 5,
      providers: ["little_emperors"],
      rates: [
        {
          source: "little_emperors",
          board: { code: "RO" },
          cancellation: { refundable: true },
          netCents: 20000,
          currency: "EUR",
          commission: { amountCents: 1000, percent: 5 },
        },
      ],
    }),
    hotel({
      id: "high",
      name: "High Commission",
      stars: 5,
      providers: ["expedia"],
      rates: [
        {
          source: "expedia",
          board: { code: "RO" },
          cancellation: { refundable: true },
          netCents: 40000,
          currency: "EUR",
          commission: { amountCents: 8000, percent: 20 },
        },
      ],
    }),
    hotel({
      id: "none",
      name: "Sans commission",
      stars: 5,
      providers: ["little_emperors"],
      rates: [
        {
          source: "little_emperors",
          board: { code: "RO" },
          cancellation: { refundable: true },
          netCents: 15000,
          currency: "EUR",
          commission: null,
        },
      ],
    }),
    hotel({
      id: "rh",
      name: "RateHawk Dix",
      stars: 5,
      providers: ["ratehawk"],
      rates: [
        {
          source: "ratehawk",
          board: { code: "RO" },
          cancellation: { refundable: true },
          netCents: 18000,
          currency: "EUR",
          commission: null,
        },
      ],
    }),
  ];
  const byCommission = applyDeskFilters(commissionRows, { ...DEFAULT_DESK_FILTERS, sort: "commission_desc" });
  assert.deepEqual(
    byCommission.map((row) => row.canonical.id),
    ["high", "rh", "low", "none"]
  );
  assert.equal(deskHotelCommissionPct(commissionRows[3]!), 10);
  assert.equal(deskHotelCommissionPct(commissionRows[2]!), null);

  const mapped = hotelResultsMapRows(
    [
      {
        canonical: { id: "gps", name: "Avec GPS", stars: 5, latitude: 16.8, longitude: -99.8 },
        providers: ["ratehawk", "little_emperors"],
        bestRate: { currency: "EUR" },
      },
      {
        canonical: { id: "nogps", name: "Sans GPS", stars: 4, latitude: null, longitude: null },
        providers: ["ratehawk"],
        bestRate: { currency: "EUR" },
      },
    ],
    () => "266 €"
  );
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0]?.priceLabel, "266 €");
  assert.equal(mapped[0]?.providerCount, 2);
  assert.equal(mapped[0]?.starLabel, "★★★★★");

  assert.equal(deskFilterCountLabel(2, 3), "2 sur 3 hôtels");
  assert.equal(deskStarsLabel(5), "★★★★★");
  assert.equal(deskStarsLabel(null), "");
  assert.deepEqual(deskStarBadge(5, ["ratehawk"]), { kind: "stars", label: "★★★★★" });
  assert.deepEqual(deskStarBadge(null, ["little_emperors"]), { kind: "luxury", label: "Sélection luxe" });
  assert.equal(deskStarBadge(null, ["ratehawk"]), null);
});

test("la recherche unifiée pose la photo RateHawk du catalogue, sinon Little Emperors", async () => {
  const lePhoto = "https://d13bre0qp8legl.cloudfront.net/crillon.jpg";
  const rhTemplate = "https://cdn.worldota.net/t/{size}/content/crillon.jpeg";
  const memory: CanonicalMemory = { canonicals: [], links: [], hotels: [] };
  const withLe = await searchUnifiedHotels(
    { destination: "Paris", checkIn: "2027-06-10", checkOut: "2027-06-12", rooms: [{ adults: 2, children: [] }] },
    {
      enabled: () => true,
      memory,
      providers: [
        {
          id: "little_emperors",
          enabled: () => true,
          search: async () => ({
            rates: [rate({ provider: "little_emperors", id: "10", name: "Crillon", net: "200.00", images: [lePhoto] })],
          }),
        },
      ],
    }
  );
  assert.equal(withLe.hotels[0]?.imageUrl, lePhoto);
  assert.equal(withLe.hotels[0]?.littleEmperorsRoomsComplete, false);

  const withCatalog = await searchUnifiedHotels(
    { destination: "Paris", checkIn: "2027-06-10", checkOut: "2027-06-12", rooms: [{ adults: 2, children: [] }] },
    {
      enabled: () => true,
      memory,
      loadRatehawkImages: async (hids) => {
        assert.deepEqual(hids, [900]);
        return new Map([[900, formatRatehawkDeskImages([rhTemplate])]]);
      },
      providers: [
        {
          id: "little_emperors",
          enabled: () => true,
          search: async () => ({
            rates: [rate({ provider: "little_emperors", id: "10", name: "Crillon", net: "200.00", images: [lePhoto] })],
          }),
        },
        {
          id: "ratehawk",
          enabled: () => true,
          search: async () => ({
            rates: [rate({ provider: "ratehawk", id: "900", name: "Crillon", net: "190.00" })],
          }),
        },
      ],
    }
  );
  assert.equal(withCatalog.hotels.length, 1);
  assert.equal(withCatalog.hotels[0]?.imageUrl, "https://cdn.worldota.net/t/640x400/content/crillon.jpeg");
  assert.equal(JSON.stringify(withCatalog).includes("sellCents"), false);
  assert.equal(JSON.stringify(withCatalog).toLowerCase().includes("marge"), false);

  const kept = await enrichUnifiedHotelPhotos(withLe.hotels, {
    loadRatehawkImages: async () => new Map(),
  });
  assert.equal(kept[0]?.imageUrl, lePhoto);
});

test("le filtre fournisseur masque Expedia tant que Rapid est désactivé", () => {
  assert.deepEqual(
    deskProviderFilterOptions(false).map((row) => row.value),
    ["all", "compared", "ratehawk", "little_emperors"]
  );
  assert.equal(
    deskProviderFilterOptions(false).some((row) => row.value === "expedia" || row.label === "Expedia"),
    false
  );
  assert.equal(deskProviderFilterOptions(true).some((row) => row.value === "expedia"), true);
  const filters = readFileSync(join(root, "components/admin/hotel-search/HotelResultsFilters.tsx"), "utf8");
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  const page = readFileSync(join(root, "app/admin/hotels/recherche/page.tsx"), "utf8");
  assert.match(filters, /deskProviderFilterOptions\(expediaEnabled\)/);
  assert.equal(filters.includes('<option value="expedia">Expedia</option>'), false);
  assert.match(search, /expediaEnabled=\{expediaEnabled\}/);
  assert.match(search, /SearchResults/);
  assert.match(page, /expediaSearchEnabled\(\)/);
  assert.match(page, /expediaEnabled=\{expediaSearchEnabled\(\)\}/);
});

test("l’écran agence n’ajoute ni prix de vente ni parcours client", () => {
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  const filters = readFileSync(join(root, "components/admin/hotel-search/HotelResultsFilters.tsx"), "utf8");
  const map = readFileSync(join(root, "components/admin/UnifiedHotelMap.tsx"), "utf8");
  const resultsMap = readFileSync(join(root, "components/admin/hotel-search/HotelResultsMap.tsx"), "utf8");
  const photos = readFileSync(join(root, "lib/crm/hotel-providers/desk-photos.ts"), "utf8");
  const compare = readFileSync(join(root, "components/admin/UnifiedHotelRateCompare.tsx"), "utf8");
  const helpers = readFileSync(join(root, "lib/crm/hotel-providers/desk-rate-compare.ts"), "utf8");
  assert.match(compare, /À partir de/);
  assert.match(helpers, /net fournisseur/);
  assert.match(search, /HotelResultsFilters/);
  assert.match(search, /HotelResultsMap/);
  assert.match(search, /QuoteSelectionBar/);
  assert.match(search, /AddHotelToDossierModal/);
  assert.match(filters, /Réinitialiser les filtres/);
  assert.match(filters, /rounded-full border border-\[var\(--admin-navy\)\]/);
  assert.match(filters, /Annulation gratuite uniquement/);
  assert.match(filters, /4★ & 5★/);
  assert.match(filters, /Multi-fournisseurs uniquement/);
  assert.match(filters, /5★ uniquement/);
  assert.match(filters, /Commission décroissante/);
  assert.match(filters, /Filtrer les résultats/);
  assert.match(filters, /Filtres avancés/);
  assert.match(search, /Afficher plus/);
  assert.match(search, /deskStayGuestLabel|1 enfant/);
  assert.equal(filters.includes("3★ et moins"), false);
  assert.match(map, /NEXT_PUBLIC_MAPBOX_TOKEN/);
  assert.match(map, /Google Maps/);
  assert.match(map, /hover:z-50/);
  assert.match(map, /Voir les chambres/);
  assert.match(resultsMap, /UnifiedHotelMap/);
  const mapbox = readFileSync(join(root, "components/admin/UnifiedHotelMapbox.tsx"), "utf8");
  assert.match(mapbox, /hover:z-50/);
  assert.match(mapbox, /zIndex = "50"/);
  assert.match(photos, /640x400/);
  assert.equal(search.toLowerCase().includes("marge"), false);
  assert.equal(filters.toLowerCase().includes("prix de vente"), false);
  for (const file of [
    "app/api/client/hotels/search/route.ts",
    "app/mon-compte/hotels/page.tsx",
    "lib/crm/hotel-search.ts",
    "components/account/HotelSearch.tsx",
    "lib/crm/city-names.ts",
    "lib/crm/ratehawk/serp-slim.ts",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("desk-filters"), false, file);
    assert.equal(src.includes("UnifiedHotelMap"), false, file);
    assert.equal(src.includes("HotelResultsMap"), false, file);
    assert.equal(src.includes("HotelResultsFilters"), false, file);
    assert.equal(src.includes("desk-photos"), false, file);
  }
});
