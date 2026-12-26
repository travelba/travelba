import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { deskRateDeltaLabel } from "./hotel-providers/desk-rate-compare";
import { formatNet } from "./hotel-providers/desk-view";
import { groupEquivalentRooms } from "./hotel-providers/room-grouping";
import {
  comparableGroupHeading,
  comparableOffersLabel,
  comparableRateKey,
  deskTaxesOnSiteLabel,
  groupComparableRates,
  hiddenRatesToggleLabel,
  pickVisibleSupplierRates,
  roomRateCounters,
  taxesOnSiteBucket,
  type ComparableHotelRate,
} from "./hotel-providers/rate-dedupe";
import { ratehawkAgencyDisplayCents } from "./hotel-providers/ratehawk-agency-markup";

const root = process.cwd();

function rate(
  partial: Partial<ComparableHotelRate> & Pick<ComparableHotelRate, "source" | "roomName" | "netCents">
): ComparableHotelRate {
  return {
    providerHotelId: partial.providerHotelId || partial.source,
    board: partial.board || { code: "RO", label: "Sans repas" },
    cancellation: partial.cancellation || { text: "Non remboursable.", refundable: false, freeUntil: null },
    currency: partial.currency || "EUR",
    eurCents: partial.eurCents ?? null,
    ...partial,
  };
}

function banyanTreeAcapulco(): ComparableHotelRate[] {
  const room = "Ocean View King";
  const rates: ComparableHotelRate[] = [];
  for (let index = 0; index < 12; index += 1) {
    rates.push(
      rate({
        source: "ratehawk",
        providerHotelId: "banyan-acapulco",
        roomName: room,
        netCents: 42000 + index * 350,
        board: { code: "BB", label: "Petit-déjeuner" },
        cancellation: {
          text: "Annulation gratuite jusqu’au 2027-03-10T18:00:00.",
          refundable: true,
          freeUntil: "2027-03-10T18:00:00",
        },
        dueAtPropertyCents: 0,
        taxesExcludedCents: 0,
      })
    );
  }
  rates.push(
    rate({
      source: "little_emperors",
      providerHotelId: "le-banyan",
      roomName: "Chambre King Vue Mer",
      netCents: 51000,
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: {
        text: "Annulation gratuite jusqu’au 10 mars 2027 à 18:00",
        refundable: true,
        freeUntil: "2027-03-10T18:00:00",
      },
      dueAtPropertyCents: 0,
      perks: ["$100 hotel credit per stay", "Priority upgrade at check-in"],
    })
  );
  return rates;
}

test("Banyan Tree Acapulco : RateHawk ne montre que le tarif le moins cher à critères égaux", () => {
  const input = banyanTreeAcapulco();
  const rooms = groupEquivalentRooms(input);
  assert.equal(rooms.length, 1);
  const groups = groupComparableRates(rooms[0]!.rates);
  assert.equal(groups.length, 2);
  const ratehawk = groups.find((group) => group.visible.some((row) => row.source === "ratehawk"));
  const emperors = groups.find((group) => group.visible.some((row) => row.source === "little_emperors"));
  assert.equal(ratehawk?.visible.length, 1);
  assert.equal(ratehawk?.visible[0]?.netCents, 42000);
  assert.equal(ratehawk?.hidden.length, 11);
  assert.equal(ratehawk?.hiddenByProvider.ratehawk, 11);
  assert.equal(emperors?.visible.length, 1);
  assert.equal(emperors?.hidden.length, 0);
  const counters = roomRateCounters(groups);
  assert.deepEqual(counters, { comparable: 2, hidden: 11, total: 13 });
  assert.equal(comparableOffersLabel(counters), "2 offres comparables · 11 tarifs repliés");
  assert.equal(hiddenRatesToggleLabel(11, "ratehawk"), "+ 11 autres tarifs RateHawk");
  assert.equal(
    groups.reduce((count, group) => count + group.visible.length + group.hidden.length, 0),
    input.length
  );
});

test("petit-déjeuner, annulation, taxes sur place et avantages restent des catégories distinctes", () => {
  const input = [
    rate({
      source: "ratehawk",
      roomName: "Deluxe Room",
      netCents: 40000,
      board: { code: "RO", label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
      dueAtPropertyCents: 0,
    }),
    rate({
      source: "ratehawk",
      roomName: "Deluxe Room",
      netCents: 46000,
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
      dueAtPropertyCents: 0,
    }),
    rate({
      source: "ratehawk",
      roomName: "Deluxe Room",
      netCents: 48000,
      board: { code: "RO", label: "Sans repas" },
      cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: "2027-06-01T12:00:00" },
      dueAtPropertyCents: 0,
    }),
    rate({
      source: "ratehawk",
      roomName: "Deluxe Room",
      netCents: 41000,
      board: { code: "RO", label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
      dueAtPropertyCents: 2500,
    }),
    rate({
      source: "little_emperors",
      roomName: "Deluxe Room",
      netCents: 53000,
      board: { code: "RO", label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
      dueAtPropertyCents: 0,
      perks: ["Daily breakfast for two guests"],
    }),
  ];
  const keys = new Set(input.map((row) => comparableRateKey(row)));
  assert.equal(keys.size, 5);
  const groups = groupComparableRates(input);
  assert.equal(groups.length, 5);
  assert.equal(roomRateCounters(groups).hidden, 0);
  assert.equal(taxesOnSiteBucket(input[3]!), "on_site:2500");
  assert.equal(deskTaxesOnSiteLabel(input[0]!), "Taxes incluses");
  assert.equal(deskTaxesOnSiteLabel(input[3]!), `+ ${formatNet(2500, "EUR")} sur place`);
  assert.equal(deskTaxesOnSiteLabel(rate({ source: "ratehawk", roomName: "Deluxe Room", netCents: 1 })), null);
});

test("RateHawk et Little Emperors se comparent dans la même catégorie, écart en euros", () => {
  const cheapest = rate({
    source: "ratehawk",
    roomName: "Deluxe Room",
    netCents: 80000,
    board: { code: "BB", label: "Petit-déjeuner" },
    cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: "2027-06-01T10:00:00" },
    dueAtPropertyCents: 0,
  });
  const emperors = rate({
    source: "little_emperors",
    roomName: "Deluxe Room",
    netCents: 92000,
    board: { code: "BB", label: "Petit-déjeuner" },
    cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: "2027-06-01T12:00:00" },
    dueAtPropertyCents: 0,
  });
  const groups = groupComparableRates([emperors, cheapest]);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0]?.visible.map((row) => row.source),
    ["ratehawk", "little_emperors"]
  );
  assert.equal(groups[0]?.best.source, "ratehawk");
  assert.equal(ratehawkAgencyDisplayCents(80000), 88000);
  assert.equal(deskRateDeltaLabel(emperors, cheapest), `+${formatNet(4000, "EUR")}`);
  assert.equal(
    comparableGroupHeading(groups[0]!, "880 €"),
    "Petit-déjeuner inclus · Annulable · Taxes incluses · dès 880 € · 2 fournisseurs"
  );
  assert.equal(groups[0]?.visible[0]?.netCents, 80000);
  assert.equal(groups[0]?.visible[1]?.netCents, 92000);
});

test("un second tarif remboursable RateHawk n’est gardé que si l’échéance recule d’au moins 24 h", () => {
  const base = {
    source: "ratehawk" as const,
    roomName: "Deluxe Room",
    board: { code: "BB", label: "Petit-déjeuner" },
    dueAtPropertyCents: 0,
  };
  const cheapest = rate({
    ...base,
    netCents: 50000,
    cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: "2027-06-01T12:00:00" },
  });
  const sameWindow = rate({
    ...base,
    netCents: 53000,
    cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: "2027-06-01T18:00:00" },
  });
  const later = rate({
    ...base,
    netCents: 56000,
    cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: "2027-06-03T12:00:00" },
  });
  const picked = pickVisibleSupplierRates([sameWindow, later, cheapest]);
  assert.deepEqual(
    picked.visible.map((row) => row.netCents),
    [50000, 56000]
  );
  assert.deepEqual(
    picked.hidden.map((row) => row.netCents),
    [53000]
  );
  const groups = groupComparableRates([cheapest, sameWindow, later]);
  assert.equal(groups[0]?.visible.length, 2);
  assert.equal(groups[0]?.hidden.length, 1);
  assert.equal(roomRateCounters(groups).comparable, 2);
  assert.equal(hiddenRatesToggleLabel(1, "ratehawk"), "+ 1 autre tarif RateHawk");
});

test("les tarifs repliés restent en mémoire, le net RateHawk n’est pas réécrit", () => {
  const input = [
    rate({ source: "ratehawk", roomName: "Suite", netCents: 100000, jeton: "keep-me" } as ComparableHotelRate & { jeton: string }),
    rate({ source: "ratehawk", roomName: "Suite", netCents: 101000, jeton: "backup" } as ComparableHotelRate & { jeton: string }),
  ];
  const groups = groupComparableRates(input);
  assert.equal(groups[0]?.visible[0]?.netCents, 100000);
  assert.equal((groups[0]?.hidden[0] as ComparableHotelRate & { jeton?: string }).jeton, "backup");
  assert.equal((groups[0]?.visible[0] as ComparableHotelRate & { jeton?: string }).jeton, "keep-me");
});

test("l’écran agence dédoublonne les tarifs, le client ne lit pas ce module", () => {
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  const compare = readFileSync(join(root, "components/admin/UnifiedHotelRateCompare.tsx"), "utf8");
  const searchLib = readFileSync(join(root, "lib/crm/hotel-providers/unified-search.ts"), "utf8");
  assert.match(search, /groupComparableRates/);
  assert.match(search, /comparableOffersLabel/);
  assert.match(search, /hiddenRatesToggleLabel/);
  assert.match(compare, /DeskRateTaxLine|deskTaxesOnSiteLabel|sur place/);
  assert.match(searchLib, /dueAtPropertyCents/);
  assert.match(searchLib, /taxesExcludedCents/);
  assert.equal(search.toLowerCase().includes("marge"), false);
  for (const file of [
    "components/account/HotelSearch.tsx",
    "components/account/HotelJourney.tsx",
    "lib/crm/city-names.ts",
    "app/mon-compte/hotels/page.tsx",
    "components/admin/WhatsappDock.tsx",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("rate-dedupe"), false, file);
    assert.equal(src.includes("groupComparableRates"), false, file);
  }
});
