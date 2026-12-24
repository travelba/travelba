import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  frenchGroupedRoomName,
  groupEquivalentRooms,
  parseRoomIdentity,
  supplierRoomLabelDiffers,
  type GroupableRoomRate,
} from "./hotel-providers/room-grouping";

const root = process.cwd();

function rate(partial: Partial<GroupableRoomRate> & Pick<GroupableRoomRate, "source" | "roomName" | "netCents">): GroupableRoomRate {
  return {
    providerHotelId: partial.providerHotelId || partial.source,
    board: partial.board || { code: "RO", label: "Sans repas" },
    cancellation: partial.cancellation || { text: "Non remboursable.", refundable: false, freeUntil: null },
    currency: partial.currency || "EUR",
    eurCents: partial.eurCents ?? null,
    ...partial,
  };
}

function namesOf(groups: ReturnType<typeof groupEquivalentRooms>) {
  return groups.map((group) => group.rates.map((row) => `${row.source}:${row.roomName}`).sort());
}

test("Deluxe Room et Chambre Deluxe sont la même chambre", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Deluxe Room", netCents: 82000 }),
    rate({ source: "ratehawk", roomName: "Chambre Deluxe", netCents: 78500 }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.rates.length, 2);
  assert.equal(groups[0]?.providers.length, 2);
  assert.match(groups[0]?.name || "", /deluxe/i);
});

test("Superior Double et Chambre Double Supérieure se regroupent", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Superior Double", netCents: 64000 }),
    rate({ source: "ratehawk", roomName: "Chambre Double Supérieure", netCents: 61000 }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(parseRoomIdentity({ roomName: "Superior Double" }).bed, "double");
  assert.equal(parseRoomIdentity({ roomName: "Chambre Double Supérieure" }).qualities[0], "superior");
});

test("Junior Suite Sea View et Suite Junior Vue Mer se regroupent", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Junior Suite Sea View", netCents: 120000 }),
    rate({ source: "expedia", roomName: "Suite Junior Vue Mer", netCents: 118000 }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(parseRoomIdentity({ roomName: "Junior Suite Sea View" }).kind, "junior_suite");
  assert.equal(parseRoomIdentity({ roomName: "Suite Junior Vue Mer" }).view, "sea");
});

test("le bruit tarifaire ne sépare pas deux Deluxe Room", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Deluxe Room - Breakfast Included", netCents: 90000 }),
    rate({ source: "ratehawk", roomName: "Deluxe Room Non-refundable", netCents: 84000 }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.rates.length, 2);
});

test("Deluxe et Junior Suite ne fusionnent jamais", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Deluxe Room", netCents: 80000 }),
    rate({ source: "ratehawk", roomName: "Junior Suite", netCents: 110000 }),
  ]);
  assert.equal(groups.length, 2);
});

test("King et Twin ne fusionnent jamais", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "ratehawk", roomName: "Deluxe King Room", netCents: 80000 }),
    rate({ source: "ratehawk", roomName: "Deluxe Twin Room", netCents: 79000 }),
  ]);
  assert.equal(groups.length, 2);
});

test("City View et Sea View ne fusionnent jamais", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Deluxe Room City View", netCents: 80000 }),
    rate({ source: "ratehawk", roomName: "Deluxe Room Sea View", netCents: 88000 }),
  ]);
  assert.equal(groups.length, 2);
});

test("Standard et Standard with Balcony restent séparés", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Standard Room", netCents: 50000 }),
    rate({ source: "ratehawk", roomName: "Standard Room with Balcony", netCents: 54000 }),
  ]);
  assert.equal(groups.length, 2);
});

test("1 Bedroom Suite et 2 Bedroom Suite restent séparés", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "1 Bedroom Suite", netCents: 150000 }),
    rate({ source: "ratehawk", roomName: "2 Bedroom Suite", netCents: 210000 }),
  ]);
  assert.equal(groups.length, 2);
});

test("Deluxe Room sans lit rejoint Deluxe King s’il n’y a pas d’ambiguïté", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Deluxe Room", netCents: 82000 }),
    rate({ source: "ratehawk", roomName: "Deluxe King Room", netCents: 78500 }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.rates.length, 2);
  assert.match(groups[0]?.name || "", /king/i);
});

test("Deluxe Room reste seule si King et Twin existent tous les deux", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Deluxe Room", netCents: 82000 }),
    rate({ source: "ratehawk", roomName: "Deluxe King Room", netCents: 78500 }),
    rate({ source: "ratehawk", roomName: "Deluxe Twin Room", netCents: 77000 }),
  ]);
  assert.equal(groups.length, 3);
  assert.equal(
    groups.reduce((count, group) => count + group.rates.length, 0),
    3
  );
});

test("The Norman : Little Emperors et RateHawk se regroupent par type de chambre", () => {
  const input = [
    rate({ source: "little_emperors", roomName: "Deluxe Room", netCents: 82000 }),
    rate({ source: "little_emperors", roomName: "Superior Room", netCents: 74000 }),
    rate({ source: "little_emperors", roomName: "Corner Suite", netCents: 160000 }),
    rate({
      source: "ratehawk",
      roomName: "Deluxe King Room",
      netCents: 78500,
      rgExt: { class: 3, quality: 6, bedding: 3 },
    }),
    rate({
      source: "ratehawk",
      roomName: "Superior Queen Room",
      netCents: 71000,
      rgExt: { class: 3, quality: 5, bedding: 3 },
    }),
    rate({ source: "ratehawk", roomName: "Corner Suite", netCents: 155000, rgExt: { class: 5 } }),
  ];
  const groups = groupEquivalentRooms(input);
  assert.equal(groups.length, 3);
  assert.equal(
    groups.reduce((count, group) => count + group.rates.length, 0),
    input.length
  );
  const deluxe = groups.find((group) => /deluxe/i.test(group.name));
  const superior = groups.find((group) => /supérieure|superior/i.test(group.name));
  const corner = groups.find((group) => /angle|corner/i.test(group.name));
  assert.equal(deluxe?.rates.length, 2);
  assert.equal(superior?.rates.length, 2);
  assert.equal(corner?.rates.length, 2);
  assert.deepEqual(
    groups.map((group) => group.best.netCents),
    [74000, 82000, 160000]
  );
  assert.equal(groups.some((group) => group.rates.some((row) => row.source === "ratehawk" && row.netCents === 71000)), true);
});

test("les tarifs d’une chambre et les chambres suivent le prix net croissant", () => {
  const groups = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Suite", netCents: 200000 }),
    rate({ source: "ratehawk", roomName: "Deluxe Room", netCents: 90000 }),
    rate({ source: "expedia", roomName: "Chambre Deluxe", netCents: 85000 }),
    rate({ source: "little_emperors", roomName: "Deluxe Room", netCents: 88000 }),
  ]);
  assert.equal(groups.length, 2);
  assert.deepEqual(
    groups[0]?.rates.map((row) => row.netCents),
    [85000, 88000, 90000]
  );
  assert.equal(groups[1]?.best.netCents, 200000);
});

test("un tarif isolé reste dans sa propre carte, sans perte", () => {
  const input = [
    rate({ source: "little_emperors", roomName: "Patio Room", netCents: 70000 }),
    rate({ source: "ratehawk", roomName: "Studio Terrace", netCents: 76000 }),
    rate({ source: "expedia", roomName: "Villa", netCents: 240000 }),
  ];
  const groups = groupEquivalentRooms(input);
  assert.equal(groups.length, 3);
  assert.deepEqual(
    groups.flatMap((group) => group.rates.map((row) => row.roomName)).sort(),
    input.map((row) => row.roomName).sort()
  );
  assert.deepEqual(namesOf(groups).flat().sort(), [
    "expedia:Villa",
    "little_emperors:Patio Room",
    "ratehawk:Studio Terrace",
  ]);
});

test("rg_ext complète un nom RateHawk trop court", () => {
  const identity = parseRoomIdentity({
    roomName: "Room",
    rgExt: { class: 4, quality: 6, bedding: 4, view: 31, balcony: 1 },
  });
  assert.equal(identity.kind, "junior_suite");
  assert.equal(identity.qualities[0], "deluxe");
  assert.equal(identity.bed, "twin");
  assert.equal(identity.view, "sea");
  assert.ok(identity.extras.includes("balcony"));
  assert.match(frenchGroupedRoomName(identity, "Room"), /Suite junior/);
});

test("le libellé fournisseur reste visible s’il diffère du titre unifié", () => {
  assert.equal(supplierRoomLabelDiffers("Chambre deluxe, lit king", "Deluxe King Room"), true);
  assert.equal(supplierRoomLabelDiffers("Chambre deluxe", "Chambre deluxe"), false);
});

test("l’écran agence groupe les chambres équivalentes, le client ne lit pas ce module", () => {
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  assert.match(search, /groupEquivalentRooms/);
  assert.match(search, /fournisseurs/);
  assert.match(search, /dès/);
  assert.match(search, /min-h-\[44px\]/);
  assert.equal(search.toLowerCase().includes("marge"), false);
  const page = readFileSync(join(root, "app/admin/hotels/recherche/page.tsx"), "utf8");
  assert.match(page, /pb-\[calc\(7rem\+env\(safe-area-inset-bottom\)\)\]/);
  assert.match(page, /lg:pb-0/);
  for (const file of [
    "components/account/HotelSearch.tsx",
    "components/account/HotelJourney.tsx",
    "lib/crm/city-names.ts",
    "components/admin/WhatsappDock.tsx",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.equal(src.includes("room-grouping"), false, file);
    assert.equal(src.includes("groupEquivalentRooms"), false, file);
  }
});
