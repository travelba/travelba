import assert from "node:assert/strict";
import test from "node:test";
import {
  customerPliantCardCount,
  etaIlPliantCard,
  pickListedId,
  pickTravelConfig,
  pliantCardCaption,
  pliantCardName,
  pliantDesignation,
  pliantRefusal,
  pliantStayCaption,
} from "./eta-il-fee";
import {
  PLIANT_SINGLE_USE,
  PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300,
  PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D,
  PLIANT_VIRTUAL,
  PLIANT_VIRTUAL_TRAVEL,
  PLIANT_VIRTUAL_TRAVEL_CC,
} from "./pliant-controls";
import { corridorCeilingCents, ECB_SNAPSHOT, centsToEur } from "./visa-fees";
import type { Db } from "../supabase/db";

const NAME_CHARS = /^[A-Za-z0-9äöüÄÖÜ.\-]+$/;

test("le nom sur la carte Pliant n’a que les caractères acceptés", () => {
  assert.equal(pliantCardName("Simon, Iony"), "Simon-Iony");
  assert.equal(pliantCardName("Andréa"), "Andrea");
  assert.equal(pliantCardName("Bensaïd"), "Bensaid");
  assert.equal(pliantCardName("Andréa").includes("-"), false);
});

test("le libellé Pliant montre le client, l’hôtel et la référence", () => {
  const auto = pliantStayCaption({
    client: "Bensaïd",
    hotels: ["Phulay Bay"],
    reference: "TB-2026-0088",
  });
  assert.equal(auto?.label, "Bensaid – Phulay Bay – TB-2026-0088");
  assert.equal(auto?.purpose, "Bensaid – Phulay Bay – TB-2026-0088");

  const shown = pliantStayCaption({
    client: "Bensaïd",
    hotels: ["Phulay Bay"],
    designation: "Visa",
    reference: "TB-2026-0088",
  });
  assert.equal(shown?.label, "Bensaid – Visa – TB-2026-0088");
  assert.equal(shown?.purpose, "Bensaid – Visa · Phulay Bay – TB-2026-0088");
  assert.equal(shown?.label.includes("Phulay"), false);
  assert.equal((shown?.label.length || 0) <= 40, true);
  assert.equal((shown?.purpose.length || 0) <= 200, true);

  const long = pliantCardCaption({
    client: "Bensaid",
    place: "Phulay Bay a Ritz-Carlton Reserve Koh Lanta",
    reference: "TB-2026-0088",
  });
  assert.equal(long?.label.startsWith("Bensaid – "), true);
  assert.equal(long?.label.endsWith("TB-2026-0088"), true);
  assert.equal(long?.label.length <= 40, true);
  assert.equal(long?.purpose.includes("Ritz-Carlton"), true);
  assert.equal(long?.purpose.endsWith("TB-2026-0088"), true);
});

test("plusieurs hôtels : le nom choisi garde cet hôtel dans le libellé", () => {
  const shown = pliantStayCaption({
    client: "Bensaid",
    hotels: ["Anantara Layan", "Phulay Bay"],
    designation: "Phulay Bay",
    reference: "TB-2026-0088",
  });
  assert.equal(shown?.label, "Bensaid – Phulay Bay – TB-2026-0088");
  assert.equal(shown?.purpose, "Bensaid – Phulay Bay – TB-2026-0088");
  assert.equal(shown?.label.includes("Anantara"), false);

  const folded = pliantStayCaption({
    client: "Bensaïd",
    hotels: ["Anantara Layan", "Phulày Bay"],
    designation: "phulay bay",
    reference: "TB-2026-0088",
  });
  assert.equal(folded?.label, "Bensaid – Phulay Bay – TB-2026-0088");

  const copied = pliantStayCaption({
    client: "Bensaïd",
    hotels: ["Anantara Layan", "Phulay Bay"],
    designation: "Bensaid – Phulay Bay – TB-2026-0088",
    reference: "TB-2026-0088",
  });
  assert.equal(copied?.label, "Bensaid – Phulay Bay – TB-2026-0088");
  assert.equal(copied?.purpose, "Bensaid – Phulay Bay – TB-2026-0088");

  const other = pliantStayCaption({
    client: "Bensaid",
    hotels: ["Anantara Layan", "Phulay Bay"],
    designation: "Visa",
    reference: "TB-2026-0088",
  });
  assert.match(other?.purpose || "", /Anantara Layan/);
  assert.match(other?.purpose || "", /Phulay Bay/);
  assert.match(other?.purpose || "", /Visa/);
  assert.equal((other?.purpose || "").split("TB-2026-0088").length, 2);

  const catalog = pliantStayCaption({
    client: "Bensaïd",
    hotels: ["Anantara Layan Phuket Resort", "Phulay Bay, a Ritz-Carlton Reserve"],
    designation: "Phulay Bay",
    reference: "TB-2026-0088",
  });
  assert.equal(catalog?.label, "Bensaid – Phulay Bay – TB-2026-0088");
  assert.equal(catalog?.label.includes("Anantara"), false);
});

test("un nom saisi prime sur l’hôtel dans le libellé Pliant", () => {
  const supplier = pliantStayCaption({
    client: "El Nouchi",
    hotels: ["Can Veri Suites"],
    designation: "Europcar",
    reference: "TB-2026-0208",
  });
  assert.equal(supplier?.label, "El Nouchi – Europcar – TB-2026-0208");
  assert.equal(supplier?.purpose, "El Nouchi – Europcar · Can Veri Suites – TB-2026-0208");
  assert.equal(supplier?.label.includes("Can Veri"), false);
  assert.equal((supplier?.label.length || 0) <= 40, true);

  const fits = pliantStayCaption({
    client: "Lee",
    hotels: ["Ritz"],
    designation: "Taxi",
    reference: "TB-1",
  });
  assert.equal(fits?.label, "Lee – Taxi · Ritz – TB-1");
  assert.equal(fits?.purpose, fits?.label);

  const partial = pliantStayCaption({
    client: "Lee",
    hotels: ["Ritz", "Grand Palace Hotel"],
    designation: "Taxi",
    reference: "TB-1",
  });
  assert.equal(partial?.label, "Lee – Taxi · Ritz – TB-1");
  assert.equal(partial?.label.includes("Grand"), false);
  assert.equal(partial?.purpose, "Lee – Taxi · Ritz · Grand Palace Hotel – TB-1");

  const mentions = pliantStayCaption({
    client: "El Nouchi",
    hotels: ["Anantara Layan", "Can Veri Suites"],
    designation: "Can Veri Suites",
    reference: "TB-2026-0208",
  });
  assert.equal(mentions?.label, "El Nouchi – Can Veri Suit – TB-2026-0208");
  assert.equal(mentions?.purpose, "El Nouchi – Can Veri Suites – TB-2026-0208");
  assert.equal(mentions?.label.includes("Anantara"), false);
  assert.equal(mentions?.purpose.includes("Anantara"), false);
  assert.equal((mentions?.purpose.match(/Can Veri Suites/g) || []).length, 1);

  const named = pliantStayCaption({
    client: "Lee",
    hotels: ["Ritz", "Plaza"],
    designation: "Taxi Ritz",
    reference: "TB-1",
  });
  assert.equal(named?.label, "Lee – Taxi Ritz – TB-1");
  assert.equal(named?.purpose, named?.label);
  assert.equal(named?.label.includes("Plaza"), false);
  assert.equal((named?.label.match(/Ritz/g) || []).length, 1);

  const none = pliantStayCaption({
    client: "El Nouchi",
    hotels: ["Can Veri Suites"],
    designation: "   ",
    reference: "TB-2026-0208",
  });
  assert.equal(none?.label, "El Nouchi – Can Veri Suit – TB-2026-0208");
  assert.equal(none?.purpose, "El Nouchi – Can Veri Suites – TB-2026-0208");

  const exact = pliantStayCaption({
    client: "El Nouchi",
    hotels: ["Inn"],
    designation: "Europcar Taxi",
    reference: "TB-2026-0208",
  });
  assert.equal(exact?.label, "El Nouchi – Europcar Taxi – TB-2026-0208");
  assert.equal(exact?.label.length, 40);
  assert.equal(exact?.purpose, "El Nouchi – Europcar Taxi · Inn – TB-2026-0208");
  assert.equal(exact?.label.includes("Inn"), false);

  const typed = `Europcar ${"x".repeat(80)}`;
  const alone = pliantCardCaption({
    client: "El Nouchi",
    place: typed,
    reference: "TB-2026-0208",
  });
  const long = pliantStayCaption({
    client: "El Nouchi",
    hotels: ["Can Veri Suites"],
    designation: typed,
    reference: "TB-2026-0208",
  });
  assert.equal(long?.label, alone?.label);
  assert.equal(long?.label.startsWith("El Nouchi – Europcar"), true);
  assert.equal(long?.label.endsWith("TB-2026-0208"), true);
  assert.equal(long?.label.includes("Can Veri"), false);
  assert.equal((long?.label.length || 0) <= 40, true);
  assert.equal(long?.purpose.includes("Can Veri Suites"), true);
  assert.equal(long?.purpose.startsWith("El Nouchi – Europcar"), true);
  assert.equal(long?.purpose.endsWith("TB-2026-0208"), true);
  assert.equal((long?.purpose.length || 0) <= 200, true);

  const overflowing = `Europcar ${"y".repeat(190)}`;
  const overflowingAlone = pliantCardCaption({
    client: "El Nouchi",
    place: overflowing,
    reference: "TB-2026-0208",
  });
  const cut = pliantStayCaption({
    client: "El Nouchi",
    hotels: ["Can Veri Suites"],
    designation: overflowing,
    reference: "TB-2026-0208",
  });
  assert.equal(cut?.label, overflowingAlone?.label);
  assert.equal(cut?.purpose, overflowingAlone?.purpose);
  assert.equal(cut?.purpose.includes("Can Veri"), false);
  assert.equal((cut?.purpose.length || 0) <= 200, true);
  assert.equal(cut?.purpose.startsWith("El Nouchi – Europcar"), true);
});

test("la désignation interne garde les accents et tient dans quarante caractères", () => {
  assert.equal(pliantDesignation("  Hôtel d’été  "), "Hôtel d’été");
  assert.equal(pliantDesignation("   "), null);
  assert.equal(pliantDesignation("a".repeat(50))?.length, 40);
});

test("la carte est au nom du client, plafonnée sur les 25 ILS au cours BCE", () => {
  const card = etaIlPliantCard({
    firstName: "Simon, Iony",
    lastName: "Albilila",
    travelerCount: 4,
    bookingReference: "TB-2026-0033",
    organizationId: "org",
    today: "2026-09-24",
    startDate: "2026-12-14",
    endDate: "2026-12-23",
  });
  assert.equal(card.holderFirstName, "Simon-Iony");
  assert.equal(card.holderLastName, "Albilila");
  assert.equal(card.body.label, "Simon-Iony Albilila");
  const cents = corridorCeilingCents("IL", 4, ECB_SNAPSHOT.rates) || 0;
  assert.equal(card.feeIls, 100);
  assert.equal(card.ceilingEur, centsToEur(cents));
  assert.equal(card.body.customFirstName, "Simon-Iony");
  assert.equal(card.body.customLastName, "Albilila");
  assert.equal(card.body.limit.value, cents);
  assert.equal(card.body.limit.currency, "EUR");
  assert.equal(card.body.transactionLimit.value, cents);
  assert.equal(card.body.maxTransactionCount, 4);
  assert.equal(card.body.limitRenewFrequency, "TOTAL");
  assert.equal(card.body.validFrom, "2026-09-24");
  assert.equal(card.body.validTo, "2026-12-23");
  assert.equal("customFields" in card.body, false);
  assert.equal(JSON.stringify(card).includes("pan"), false);
});

function syntheticCard(existingCards: number, firstName = "Prenom", lastName = "Nom") {
  return etaIlPliantCard({
    firstName,
    lastName,
    travelerCount: 1,
    bookingReference: "TB-SYN",
    organizationId: "org",
    today: "2026-09-28",
    existingCards,
  });
}

test("la première carte porte le prénom et le nom, sans préfixe", () => {
  const card = syntheticCard(0);
  assert.equal(card.body.maxTransactionCount, 2);
  assert.equal(card.body.label, "Prenom Nom");
  assert.equal(card.body.customFirstName, "Prenom");
  assert.equal(card.body.customLastName, "Nom");
  assert.equal(card.body.label.includes("ETA-IL"), false);
  assert.equal(card.body.label.startsWith("Visa"), false);
});

test("les cartes suivantes ajoutent un numéro en fin de nom", () => {
  const second = syntheticCard(1);
  const third = syntheticCard(2);
  assert.equal(second.body.label, "Prenom Nom 2");
  assert.equal(second.body.customFirstName, "Prenom");
  assert.equal(second.body.customLastName, "Nom-2");
  assert.equal(third.body.label, "Prenom Nom 3");
  assert.equal(third.body.customFirstName, "Prenom");
  assert.equal(third.body.customLastName, "Nom-3");
  assert.equal(NAME_CHARS.test(second.body.customFirstName), true);
  assert.equal(NAME_CHARS.test(second.body.customLastName), true);
});

test("un nom trop long garde le numéro et reste dans les limites Pliant", () => {
  const card = syntheticCard(1, "A".repeat(50), "B".repeat(50));
  assert.equal(card.body.label.length <= 40, true);
  assert.equal(card.body.label.endsWith(" 2"), true);
  assert.equal(card.body.customFirstName, "A".repeat(50));
  assert.equal(card.body.customLastName.length <= 50, true);
  assert.equal(card.body.customLastName.endsWith("-2"), true);
  assert.equal(card.body.customLastName.startsWith("B"), true);
  assert.equal(NAME_CHARS.test(card.body.customLastName), true);
});

test("le décompte ignore les cartes sans identifiant Pliant", async () => {
  const supabase = {
    from(table: string) {
      const rows =
        table === "crm_bookings"
          ? [{ id: "b1" }, { id: "b2" }]
          : [{ pliant_card_id: "card-1" }, { pliant_card_id: "  " }, { pliant_card_id: null }];
      const builder = {
        select() {
          return builder;
        },
        eq() {
          return Promise.resolve({ data: rows });
        },
        in() {
          return Promise.resolve({ data: rows });
        },
      };
      return builder;
    },
  };
  assert.equal(await customerPliantCardCount(supabase as unknown as Db, "cust-synthetique"), 1);
  const empty = {
    from() {
      const builder = {
        select() {
          return builder;
        },
        eq() {
          return Promise.resolve({ data: [] });
        },
        in() {
          throw new Error("pas de dossiers, pas de lecture des cartes");
        },
      };
      return builder;
    },
  };
  assert.equal(await customerPliantCardCount(empty as unknown as Db, "cust-synthetique"), 0);
});

test("un refus Pliant reste court et sans identifiant", () => {
  const line = pliantRefusal(400, JSON.stringify({ message: "Unknown custom field 123e4567-e89b-12d3-a456-426614174000" }));
  assert.match(line, /Pliant a refusé la carte/);
  assert.equal(line.includes("123e4567"), false);
  assert.equal(pliantRefusal(500, "not-json"), "Pliant a refusé la carte (500).");
});

test("un identifiant Pliant absent est remplacé seulement s’il n’y en a qu’un", () => {
  assert.equal(pickListedId("configured", ["configured", "other"]), "configured");
  assert.equal(pickListedId("missing", ["only"]), "only");
  assert.equal(pickListedId("missing", ["a", "b"]), null);
  assert.equal(
    pickTravelConfig("PLIANT_VIRTUAL_TRAVEL", [
      { cardConfig: "PLIANT_VIRTUAL", type: "VIRTUAL", canBeIssued: true },
      { cardConfig: "PLIANT_VIRTUAL_TRAVEL", type: "VIRTUAL", canBeIssued: true },
    ]),
    "PLIANT_VIRTUAL_TRAVEL"
  );
  assert.equal(
    pickTravelConfig("UNKNOWN", [{ cardConfig: "ORG_VIRTUAL_TRAVEL", type: "VIRTUAL", canBeIssued: true }]),
    null
  );
  assert.equal(
    pickTravelConfig("PLIANT_SINGLE_USE", [
      { cardConfig: "PLIANT_VIRTUAL", type: "VIRTUAL", canBeIssued: true },
      { cardConfig: "PLIANT_SINGLE_USE", type: "SINGLE_USE", canBeIssued: true },
      { cardConfig: "PLIANT_VIRTUAL_TRAVEL", type: "VIRTUAL", canBeIssued: true },
    ]),
    "PLIANT_VIRTUAL_TRAVEL"
  );
  assert.equal(
    pickTravelConfig("PLIANT_SINGLE_USE", [
      { cardConfig: "PLIANT_VIRTUAL_TRAVEL_CC", type: "VIRTUAL", canBeIssued: true },
      { cardConfig: "PLIANT_VIRTUAL_TRAVEL_CC_150", type: "VIRTUAL", canBeIssued: true },
      { cardConfig: "PLIANT_SINGLE_USE", type: "SINGLE_USE", canBeIssued: true },
    ]),
    "PLIANT_SINGLE_USE"
  );
  assert.equal(
    pickTravelConfig("PLIANT_VIRTUAL", [
      { cardConfig: "PLIANT_VIRTUAL_TRAVEL", type: "VIRTUAL", canBeIssued: false },
      { cardConfig: "PLIANT_VIRTUAL", type: "VIRTUAL", canBeIssued: true },
    ]),
    "PLIANT_VIRTUAL"
  );
  assert.equal(
    pickTravelConfig("PLIANT_SINGLE_USE", [{ cardConfig: "PLIANT_VIRTUAL", type: "VIRTUAL", canBeIssued: true }]),
    null
  );
  assert.equal(
    pickTravelConfig("PLIANT_SINGLE_USE", [
      { cardConfig: "ORG_SINGLE_USE", type: "SINGLE_USE", canBeIssued: true },
      { cardConfig: "PLIANT_SINGLE_USE", type: "SINGLE_USE", canBeIssued: false },
    ]),
    "ORG_SINGLE_USE"
  );
});

const catalogue = [
  { cardConfig: "PLIANT_VIRTUAL_TRAVEL_CC", type: "VIRTUAL", canBeIssued: true },
  { cardConfig: "PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_CC", type: "VIRTUAL", canBeIssued: true },
  { cardConfig: PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300, type: "VIRTUAL", canBeIssued: true },
  { cardConfig: PLIANT_VIRTUAL_TRAVEL, type: "VIRTUAL", canBeIssued: true },
  { cardConfig: PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D, type: "VIRTUAL", canBeIssued: true },
  { cardConfig: PLIANT_SINGLE_USE, type: "SINGLE_USE", canBeIssued: true },
  { cardConfig: PLIANT_VIRTUAL, type: "VIRTUAL", canBeIssued: true },
];

test("le défaut est Visa Travel sans 3DS, le 3DS se demande, aucune config _CC", () => {
  assert.equal(pickTravelConfig(PLIANT_SINGLE_USE, catalogue), PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D);
  assert.equal(pickTravelConfig(PLIANT_VIRTUAL, catalogue), PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D);
  assert.equal(pickTravelConfig(PLIANT_VIRTUAL_TRAVEL, catalogue), PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D);
  assert.equal(
    pickTravelConfig(PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300, catalogue),
    PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300
  );
  assert.equal(
    pickTravelConfig(PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300, [
      { cardConfig: PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D, type: "VIRTUAL", canBeIssued: true },
      { cardConfig: PLIANT_VIRTUAL_TRAVEL, type: "VIRTUAL", canBeIssued: true },
      { cardConfig: PLIANT_SINGLE_USE, type: "SINGLE_USE", canBeIssued: true },
    ]),
    null
  );
  assert.equal(
    pickTravelConfig(PLIANT_SINGLE_USE, [
      { cardConfig: PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D, type: "VIRTUAL", canBeIssued: false },
      { cardConfig: PLIANT_VIRTUAL_TRAVEL, type: "VIRTUAL", canBeIssued: true },
      { cardConfig: "PLIANT_VIRTUAL_TRAVEL_CC", type: "VIRTUAL", canBeIssued: true },
      { cardConfig: PLIANT_SINGLE_USE, type: "SINGLE_USE", canBeIssued: true },
    ]),
    PLIANT_VIRTUAL_TRAVEL
  );
  assert.equal(
    pickTravelConfig(PLIANT_VIRTUAL, [
      { cardConfig: PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300, type: "VIRTUAL", canBeIssued: true },
      { cardConfig: PLIANT_VIRTUAL, type: "VIRTUAL", canBeIssued: true },
    ]),
    PLIANT_VIRTUAL
  );
  assert.equal(
    pickTravelConfig(PLIANT_SINGLE_USE, [
      { cardConfig: PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D, type: "VIRTUAL", canBeIssued: false },
      { cardConfig: PLIANT_SINGLE_USE, type: "SINGLE_USE", canBeIssued: true },
    ]),
    PLIANT_SINGLE_USE
  );
  const eta = etaIlPliantCard({
    firstName: "Camille",
    lastName: "Martin",
    travelerCount: 2,
    bookingReference: "TB-2026-0001",
    organizationId: "org",
    today: "2026-11-23",
  });
  assert.equal(eta.body.cardConfig, PLIANT_VIRTUAL);
  assert.equal(eta.body.maxTransactionCount >= 2, true);
  assert.equal(pickTravelConfig(eta.body.cardConfig, catalogue), PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D);
  assert.equal(pickTravelConfig(PLIANT_VIRTUAL_TRAVEL_CC, catalogue), PLIANT_VIRTUAL_TRAVEL_CC);
  assert.equal(
    pickTravelConfig(PLIANT_VIRTUAL_TRAVEL_CC, [
      { cardConfig: PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D, type: "VIRTUAL", canBeIssued: true },
      { cardConfig: PLIANT_VIRTUAL_TRAVEL_CC, type: "VIRTUAL", canBeIssued: false },
    ]),
    null
  );
  assert.equal(pickTravelConfig("PLIANT_VIRTUAL_TRAVEL_CC_150", catalogue), PLIANT_TRAVEL_PURCHASING_VIRTUAL_VISA_300_N3D);
  assert.equal(
    pickTravelConfig(PLIANT_SINGLE_USE, [
      { cardConfig: PLIANT_VIRTUAL_TRAVEL_CC, type: "VIRTUAL", canBeIssued: true },
      { cardConfig: PLIANT_SINGLE_USE, type: "SINGLE_USE", canBeIssued: true },
    ]),
    PLIANT_SINGLE_USE
  );
});
