import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  deskCommissionCaption,
  deskRateDeltaLabel,
  deskStartingPriceMeta,
  deskVipPerkBadges,
  formatDeskRateCancellation,
} from "./hotel-providers/desk-rate-compare";
import { formatNet } from "./hotel-providers/desk-view";
import { groupRatesByCriteria } from "./hotel-providers/room-grouping";
import { ratehawkAgencyDisplayCents } from "./hotel-providers/ratehawk-agency-markup";

const root = process.cwd();

test("les avantages VIP du tarif deviennent des pastilles, sans rien inventer", () => {
  assert.deepEqual(
    deskVipPerkBadges([
      "Petit-déjeuner quotidien pour deux personnes",
      "$100 food & beverage credit per stay",
      "Surclassement prioritaire à l'enregistrement",
      "VAT is applicable to Israeli nationals, tourists are exempt",
      "Enregistrement anticipé et départ tardif",
    ]),
    [
      "Petit-déjeuner quotidien pour deux personnes",
      "Crédit 100 $ restauration par séjour",
      "Surclassement prioritaire à l'enregistrement",
      "Enregistrement anticipé et départ tardif",
    ]
  );
  assert.deepEqual(deskVipPerkBadges([]), []);
  assert.deepEqual(deskVipPerkBadges(undefined), []);
});

test("l’écart en euros compare le prix affiché, RateHawk compris", () => {
  const cheapest = { source: "little_emperors", netCents: 78600, currency: "EUR" };
  const next = { source: "little_emperors", netCents: 89400, currency: "EUR" };
  assert.equal(deskRateDeltaLabel(next, cheapest), `+${formatNet(10800, "EUR")}`);
  const ratehawk = { source: "ratehawk", netCents: 87000, currency: "EUR" };
  assert.equal(ratehawkAgencyDisplayCents(87000), 95700);
  assert.equal(deskRateDeltaLabel(ratehawk, cheapest), `+${formatNet(17100, "EUR")}`);
  assert.equal(deskRateDeltaLabel(cheapest, cheapest), null);
});

test("l’annulation gratuite s’affiche en heure de Paris dès la liste", () => {
  assert.equal(
    formatDeskRateCancellation({
      source: "little_emperors",
      cancellation: { text: "Annulation gratuite jusqu’au 5 janvier 2027 à 23:59", refundable: true, freeUntil: "2027-01-05T23:59:00" },
    }),
    "Annulation gratuite jusqu’au 5 janvier 2027 à 23h59 (Paris)"
  );
  assert.equal(
    formatDeskRateCancellation({
      source: "ratehawk",
      cancellation: { text: "Annulation gratuite jusqu’au 2027-01-03T10:00:00.", refundable: true, freeUntil: "2027-01-03T10:00:00" },
    }),
    "Annulation gratuite jusqu’au 3 janvier 2027 à 11h00 (Paris)"
  );
  assert.equal(
    formatDeskRateCancellation({
      source: "ratehawk",
      cancellation: { text: "Annulation gratuite jusqu’au 2027-01-03T00:00:00.", refundable: true, freeUntil: "2027-01-03T00:00:00" },
    }),
    "Annulation gratuite jusqu’au 3 janvier 2027 à 01h00 (Paris)"
  );
  assert.equal(
    formatDeskRateCancellation({
      source: "little_emperors",
      cancellation: { text: "Annulation gratuite jusqu’au 1 juin 2027", refundable: true, freeUntil: "2027-06-01" },
    }),
    "Annulation gratuite jusqu’au 1 juin 2027"
  );
  assert.equal(
    formatDeskRateCancellation({
      source: "ratehawk",
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
    }),
    "Non remboursable."
  );
});

test("le prix d’appel Little Emperors nomme le fournisseur et la commission", () => {
  const meta = deskStartingPriceMeta({
    source: "little_emperors",
    netCents: 78600,
    currency: "EUR",
    commission: null,
    commissionLabel: "non communiquée",
  });
  assert.equal(meta.provider, "Little Emperors");
  assert.equal(meta.netLine, "Little Emperors · net fournisseur · séjour");
  assert.equal(meta.commissionLine, "Commission non communiquée");
  assert.equal(deskCommissionCaption({ source: "little_emperors", netCents: 1, currency: "EUR", commissionLabel: "non communiquée" }), "Commission non communiquée");
  const ratehawk = deskStartingPriceMeta({ source: "ratehawk", netCents: 87000, currency: "EUR" });
  assert.match(ratehawk.netLine || "", /Net RateHawk/);
  assert.match(ratehawk.netLine || "", /Commission \+10 %/);
  assert.equal(ratehawk.commissionLine, null);
});

test("les sous-groupes d’une chambre suivent le prix d’appel croissant", () => {
  const groups = groupRatesByCriteria([
    {
      source: "ratehawk",
      providerHotelId: "1",
      roomName: "Deluxe Room",
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: null },
      netCents: 80000,
      currency: "EUR",
    },
    {
      source: "little_emperors",
      providerHotelId: "2",
      roomName: "Deluxe Room",
      board: { code: "RO", label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
      netCents: 82000,
      currency: "EUR",
    },
    {
      source: "little_emperors",
      providerHotelId: "2",
      roomName: "Deluxe Room",
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: null },
      netCents: 86000,
      currency: "EUR",
    },
  ]);
  assert.deepEqual(
    groups.map((group) => `${group.cancellationLabel} · ${group.boardLabel}`),
    ["Non remboursable · Sans petit-déjeuner", "Annulable · Petit-déjeuner inclus"]
  );
  assert.equal(groups[0]?.best.netCents, 82000);
  assert.equal(groups[1]?.best.source, "little_emperors");
});

test("l’écran agence lit les helpers de comparaison, le client non", () => {
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  const compare = readFileSync(join(root, "components/admin/UnifiedHotelRateCompare.tsx"), "utf8");
  assert.match(search, /DeskStartingPrice/);
  assert.match(search, /DeskRatePerkPills/);
  assert.match(search, /DeskRateCancelLine/);
  assert.match(search, /DeskRatePriceBlock/);
  assert.match(search, /DeskRateTaxLine/);
  assert.match(compare, /DeskRateTaxLine|sur place/);
  assert.match(compare, /Le moins cher/);
  assert.match(compare, /Commission non communiquée|deskCommissionCaption/);
  assert.match(compare, /\(Paris\)|formatDeskRateCancellation/);
  for (const file of [
    "components/account/HotelSearch.tsx",
    "components/account/HotelJourney.tsx",
    "lib/crm/city-names.ts",
    "app/mon-compte/hotels/page.tsx",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("desk-rate-compare"), false, file);
    assert.equal(src.includes("UnifiedHotelRateCompare"), false, file);
  }
});
