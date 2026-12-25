import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  criteriaGroupHeading,
  filterRatesByCriteria,
  frenchGroupedRoomName,
  groupEquivalentRooms,
  groupRatesByCriteria,
  isCheapestRateInGroup,
  parseRoomIdentity,
  rateBoardKind,
  rateCancellationKind,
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

test("The Loft et Garden Suite gardent leur vrai nom, sans fusion générique", () => {
  assert.deepEqual(parseRoomIdentity({ roomName: "The Loft" }).named, ["loft"]);
  const loft = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "The Loft", netCents: 120000 }),
    rate({ source: "ratehawk", roomName: "Chambre", netCents: 110000 }),
  ]);
  assert.equal(loft.length, 2);
  assert.equal(loft.find((group) => group.rates[0]?.roomName === "The Loft")?.name, "The Loft");
  const garden = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "Garden Suite", netCents: 180000 }),
    rate({ source: "little_emperors", roomName: "Corner Suite", netCents: 190000 }),
  ]);
  assert.equal(garden.length, 2);
  assert.equal(garden.find((group) => group.rates[0]?.roomName === "Garden Suite")?.name, "Garden Suite");
  const grouped = groupEquivalentRooms([
    rate({ source: "little_emperors", roomName: "The Loft", netCents: 120000 }),
    rate({ source: "ratehawk", roomName: "Loft", netCents: 118000 }),
  ]);
  assert.equal(grouped.length, 1);
  assert.match(grouped[0]?.name || "", /loft/i);
});

test("le libellé fournisseur reste visible s’il diffère du titre unifié", () => {
  assert.equal(supplierRoomLabelDiffers("Chambre deluxe, lit king", "Deluxe King Room"), true);
  assert.equal(supplierRoomLabelDiffers("Chambre deluxe", "Chambre deluxe"), false);
});

test("l’écran agence groupe les chambres équivalentes, le client ne lit pas ce module", () => {
  const search = readFileSync(join(root, "components/admin/UnifiedHotelSearch.tsx"), "utf8");
  const compare = readFileSync(join(root, "components/admin/UnifiedHotelRateCompare.tsx"), "utf8");
  assert.match(search, /groupEquivalentRooms/);
  assert.match(search, /groupRatesByCriteria/);
  assert.match(compare, /Le moins cher/);
  assert.match(search, /Petit-déjeuner inclus/);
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
    assert.equal(src.includes("groupRatesByCriteria"), false, file);
  }
});

test("annulable et non remboursable restent deux catégories", () => {
  assert.equal(
    rateCancellationKind({
      cancellation: { text: "Annulation gratuite jusqu’au 1 juin 2027", refundable: true },
    }),
    "refundable"
  );
  assert.equal(
    rateCancellationKind({
      cancellation: { text: "Remboursable.", refundable: true },
    }),
    "refundable"
  );
  assert.equal(
    rateCancellationKind({
      cancellation: { text: "Non remboursable.", refundable: false },
    }),
    "non_refundable"
  );
});

test("une condition inconnue n’est jamais classée annulable", () => {
  assert.equal(rateCancellationKind({ cancellation: { text: "", refundable: false } }), "unknown");
  assert.equal(rateCancellationKind({ cancellation: { text: "", refundable: true } }), "refundable");
  assert.equal(rateCancellationKind({}), "unknown");
  assert.equal(
    rateCancellationKind({
      cancellation: { text: "Annulation gratuite", refundable: false },
    }),
    "unknown"
  );
  assert.equal(
    rateCancellationKind({
      cancellation: { text: "Non remboursable.", refundable: true },
    }),
    "unknown"
  );
});

test("petit-déjeuner, sans petit-déjeuner et les autres pensions restent distincts", () => {
  assert.equal(rateBoardKind({ board: { code: "BB", label: "Petit-déjeuner" } }), "breakfast");
  assert.equal(rateBoardKind({ board: { code: "RO", label: "Sans repas" } }), "room_only");
  assert.equal(rateBoardKind({ board: { code: "HB", label: "Demi-pension" } }), "half_board");
  assert.equal(rateBoardKind({ board: { code: "FB", label: "Pension complète" } }), "full_board");
  assert.equal(rateBoardKind({ board: { code: "AI", label: "Tout compris" } }), "all_inclusive");
  assert.equal(rateBoardKind({ board: { label: "Demi-pension" } }), "half_board");
  assert.equal(rateBoardKind({}), "unknown");
});

test("dans une chambre, les critères se regroupent et le moins cher passe devant", () => {
  const input = [
    rate({
      source: "little_emperors",
      roomName: "Deluxe Room",
      netCents: 49000,
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: null },
    }),
    rate({
      source: "ratehawk",
      roomName: "Chambre Deluxe",
      netCents: 42000,
      board: { code: "RO", label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
    }),
    rate({
      source: "expedia",
      roomName: "Deluxe Room",
      netCents: 45000,
      board: { code: "RO", label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
    }),
    rate({
      source: "ratehawk",
      roomName: "Deluxe Room",
      netCents: 51000,
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite jusqu’au 2027-06-01.", refundable: true, freeUntil: "2027-06-01" },
    }),
    rate({
      source: "little_emperors",
      roomName: "Deluxe Room",
      netCents: 56000,
      board: { code: "HB", label: "Demi-pension" },
      cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: null },
    }),
    rate({
      source: "expedia",
      roomName: "Deluxe Room",
      netCents: 40000,
      board: { code: "RO", label: "Sans repas" },
      cancellation: { text: "", refundable: false, freeUntil: null },
    }),
  ];
  const rooms = groupEquivalentRooms(input);
  assert.equal(rooms.length, 1);
  const groups = groupRatesByCriteria(rooms[0]!.rates);
  assert.equal(
    groups.reduce((count, group) => count + group.rates.length, 0),
    input.length
  );
  assert.deepEqual(
    groups.map((group) => `${group.cancellationLabel} · ${group.boardLabel}`),
    [
      "Conditions à vérifier · Sans petit-déjeuner",
      "Non remboursable · Sans petit-déjeuner",
      "Annulable · Petit-déjeuner inclus",
      "Annulable · Demi-pension",
    ]
  );
  assert.deepEqual(
    groups.map((group) => group.best.netCents),
    [40000, 45000, 49000, 56000]
  );
  const cheapestRoomOnly = groups[1]!;
  assert.deepEqual(
    cheapestRoomOnly.rates.map((row) => row.netCents),
    [45000, 42000]
  );
  assert.equal(cheapestRoomOnly.rates[0]?.source, "expedia");
  assert.equal(isCheapestRateInGroup(cheapestRoomOnly.rates, cheapestRoomOnly.rates[0]!), true);
  assert.equal(isCheapestRateInGroup(cheapestRoomOnly.rates, cheapestRoomOnly.rates[1]!), false);
  assert.equal(cheapestRoomOnly.providers.length, 2);
  assert.equal(
    criteriaGroupHeading(cheapestRoomOnly, "450 €"),
    "Non remboursable · Sans petit-déjeuner · dès 450 € · 2 fournisseurs"
  );
  const unknown = groups[0]!;
  assert.equal(isCheapestRateInGroup(unknown.rates, unknown.rates[0]!), false);
});

test("les filtres rapides gardent tous les tarifs tant que Tous est actif", () => {
  const input = [
    rate({
      source: "ratehawk",
      roomName: "Deluxe Room",
      netCents: 42000,
      board: { code: "RO", label: "Sans repas" },
      cancellation: { text: "Non remboursable.", refundable: false, freeUntil: null },
    }),
    rate({
      source: "little_emperors",
      roomName: "Deluxe Room",
      netCents: 49000,
      board: { code: "BB", label: "Petit-déjeuner" },
      cancellation: { text: "Annulation gratuite", refundable: true, freeUntil: null },
    }),
  ];
  assert.equal(filterRatesByCriteria(input, "all").length, 2);
  assert.deepEqual(
    filterRatesByCriteria(input, "refundable").map((row) => row.netCents),
    [49000]
  );
  assert.deepEqual(
    filterRatesByCriteria(input, "breakfast").map((row) => row.netCents),
    [49000]
  );
});
