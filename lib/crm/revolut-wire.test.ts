import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StayPayment } from "../../components/account/StayPayment";
import { WireInstructions } from "../../components/account/WireInstructions";
import { dashboardRevolutPocket, revolutBalancePockets } from "./account-balances";
import {
  collectHiddenRevolutAccounts,
  groupIban,
  parseRevolutAccounts,
  pickEurSepaWire,
  revolutAccountsForBalances,
  treasuryNameFromDescription,
  withRevolutPocketName,
} from "./revolut-wire";

const FR = "FR7630006000011234567890189";
const GB = "GB29REVO00996912345678";

const MAIN_ID = "b8f3c0a1-1111-4111-8111-111111111111";
const TREASURY_ID = "c9e4d1b2-2222-4222-8222-222222222222";

test("le parse Revolut garde le solde et refuse un id invalide", () => {
  const rows = parseRevolutAccounts([
    { id: "not-a-uuid", name: "Main", currency: "EUR", balance: 10 },
    { id: "b8f3c0a1-1111-4111-8111-111111111111", name: "Main", currency: "EUR", state: "active", balance: 1234.5 },
    null,
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].balance, 1234.5);
  assert.equal(rows[0].name, "Main");
});

test("la poche d’épargne absente de la liste devient Trésorerie", () => {
  const labeled = withRevolutPocketName(
    {
      id: TREASURY_ID,
      name: "SP:11111111-1111-4111-8111-111111111111",
      account_type: "other",
      currency: "EUR",
      state: "active",
      balance: 5012.99,
    },
    ["From treso", "Interest earned - treso"]
  );
  assert.equal(labeled.name, "Trésorerie");
  assert.equal(labeled.balance, 5012.99);
  assert.equal(treasuryNameFromDescription("Interest earned - tresorerie"), "Trésorerie");
  assert.equal(withRevolutPocketName({ id: MAIN_ID, name: "Main", account_type: "current" }).name, "Main");
  const clues = collectHiddenRevolutAccounts(
    [
      {
        legs: [
          { account_id: TREASURY_ID, description: "Interest earned - treso", amount: 0.21 },
          { account_id: MAIN_ID, description: "To treso", amount: -1000 },
        ],
      },
      { legs: [{ account_id: "pas-un-uuid", description: "Interest earned - treso" }] },
    ],
    [MAIN_ID]
  );
  assert.deepEqual([...clues.keys()], [TREASURY_ID]);
  assert.deepEqual(clues.get(TREASURY_ID), {
    descriptions: ["Interest earned - treso"],
    balance: null,
    currency: null,
  });
});

test("le chargeur garde la trésorerie quand Revolut ne renvoie pas la poche", () => {
  const listed = [
    { id: MAIN_ID, name: "Main", currency: "EUR", state: "active", balance: 3003.05 },
    { id: "d1e5e2c3-3333-4333-8333-333333333333", name: "MYKONOS BB", currency: "EUR", state: "active", balance: 54.38 },
    { id: "e2f6f3d4-4444-4444-8444-444444444444", name: "Main", currency: "GBP", state: "active", balance: 0 },
    { id: "f3a7a4e5-5555-4555-8555-555555555555", name: "Main", currency: "USD", state: "active", balance: 0 },
    { id: "a4b8b5f6-6666-4666-8666-666666666666", name: "", currency: "EUR", state: "active", balance: 0 },
  ];
  const clues = collectHiddenRevolutAccounts(
    [
      {
        legs: [{ account_id: MAIN_ID, description: "To treso", amount: -30000, balance: 3003.05, currency: "EUR" }],
      },
      {
        legs: [
          { account_id: TREASURY_ID, description: "Interest earned - treso", amount: 2.77, balance: 5012.99, currency: "EUR" },
        ],
      },
      {
        legs: [{ account_id: TREASURY_ID, description: "From treso", amount: -1000, balance: 1000, currency: "EUR" }],
      },
    ],
    listed.map((account) => account.id)
  );
  assert.equal(clues.get(TREASURY_ID)?.balance, 5012.99);
  assert.equal(clues.get(TREASURY_ID)?.currency, "EUR");
  const accounts = revolutAccountsForBalances(listed, clues, new Map([[TREASURY_ID, null]]));
  const pockets = dashboardRevolutPocket(revolutBalancePockets(accounts));
  assert.deepEqual(
    pockets.map((pocket) => [pocket.name, pocket.amount, pocket.currency]),
    [
      ["Main", 3003.05, "EUR"],
      ["Trésorerie", 5012.99, "EUR"],
    ]
  );
  const live = revolutAccountsForBalances(
    listed,
    clues,
    new Map([
      [
        TREASURY_ID,
        {
          id: TREASURY_ID,
          name: "SP:11111111-1111-4111-8111-111111111111",
          account_type: "savings",
          currency: "EUR",
          state: "active",
          balance: 70000,
        },
      ],
    ])
  );
  assert.equal(dashboardRevolutPocket(revolutBalancePockets(live))[1].amount, 70000);
});

test("le virement retient l’IBAN SEPA français du compte euros", () => {
  const wire = pickEurSepaWire(
    [
      { id: "usd", currency: "USD", state: "active", name: "Dollar" },
      { id: "old", currency: "EUR", state: "inactive", name: "Ancien" },
      { id: "eur", currency: "EUR", state: "active", name: "Principal" },
    ],
    [
      { accountId: "usd", rows: [{ iban: FR, bic: "REVOFRP2", schemes: ["sepa"] }] },
      { accountId: "old", rows: [{ iban: "FR7611111111111111111111111", schemes: ["sepa"] }] },
      {
        accountId: "eur",
        rows: [
          { iban: GB, bic: "REVOGB21", schemes: ["chaps"] },
          { iban: ` ${FR.toLowerCase()} `, bic: "revofrp2", beneficiary: "Travel Business Agency", schemes: ["sepa", "swift"] },
        ],
      },
    ]
  );
  assert.equal(wire?.iban, FR);
  assert.equal(wire?.bic, "REVOFRP2");
  assert.equal(wire?.accountHolder, "Travel Business Agency");
  assert.equal(groupIban(FR), "FR76 3000 6000 0112 3456 7890 189");
});

test("le compte Main l’emporte sur une poche euros", () => {
  const pocket = "FR7611111111111111111111111";
  const wire = pickEurSepaWire(
    [
      { id: "pocket", currency: "EUR", state: "active", name: "MYKONOS BB" },
      { id: "main", currency: "EUR", state: "active", name: "Main" },
      { id: "spare", currency: "EUR", state: "active", name: "" },
    ],
    [
      { accountId: "pocket", rows: [{ iban: pocket, bic: "REVOFRP2", schemes: ["sepa", "swift"] }] },
      {
        accountId: "main",
        rows: [
          { iban: ` ${FR.toLowerCase()} `, bic: "revofrp2", beneficiary: "Travel Business Agency", schemes: ["sepa", "swift"] },
          { iban: FR, bic: "REVOFRP2", beneficiary: "Travel Business Agency", schemes: ["sepa", "swift"] },
        ],
      },
      { accountId: "spare", rows: [{ iban: "FR7622222222222222222222222", schemes: ["sepa"] }] },
    ]
  );
  assert.equal(wire?.iban, FR);
  assert.equal(wire?.accountHolder, "Travel Business Agency");
});

test("deux comptes Main distincts ne donnent aucune coordonnée", () => {
  assert.equal(
    pickEurSepaWire(
      [
        { id: "a", currency: "EUR", state: "active", name: "Main" },
        { id: "b", currency: "EUR", state: "active", name: " main " },
      ],
      [
        { accountId: "a", rows: [{ iban: FR, schemes: ["sepa"] }] },
        { accountId: "b", rows: [{ iban: "FR7611111111111111111111111", schemes: ["sepa"] }] },
      ]
    ),
    null
  );
});

test("deux IBAN euros distincts ne donnent aucune coordonnée", () => {
  assert.equal(
    pickEurSepaWire(
      [
        { id: "a", currency: "EUR", state: "active" },
        { id: "b", currency: "EUR", state: "active" },
      ],
      [
        { accountId: "a", rows: [{ iban: FR, schemes: ["sepa"] }] },
        { accountId: "b", rows: [{ iban: "FR7611111111111111111111111", schemes: ["sepa"] }] },
      ]
    ),
    null
  );
});

test("un IBAN sans schéma SEPA explicite reste utilisable s’il est seul", () => {
  const wire = pickEurSepaWire(
    [{ id: "eur", currency: "eur", name: "Agence" }],
    [{ accountId: "eur", rows: [{ iban: FR, bic: "REVOFRP2" }] }]
  );
  assert.equal(wire?.accountHolder, "Agence");
  assert.equal(wire?.iban, FR);
});

test("le virement client n’ouvre plus de virement Stripe", () => {
  const route = readFileSync(new URL("../../app/api/client/ledger/pay/route.ts", import.meta.url), "utf8");
  const pay = readFileSync(new URL("./stripe-pay.ts", import.meta.url), "utf8");
  assert.equal(route.includes("customer_balance"), false);
  assert.equal(route.includes("eu_bank_transfer"), false);
  assert.equal(route.includes("loadAgencyEurWire"), true);
  assert.equal(pay.includes("bankTransferInstructions"), false);
  assert.equal(pay.includes('"revolut"'), true);
});

test("les coordonnées affichées demandent la référence du dossier", () => {
  const html = renderToStaticMarkup(
    createElement(WireInstructions, {
      iban: FR,
      bic: "REVOFRP2",
      accountHolder: "Travel Business Agency",
      reference: "TB-2026-0004",
      amountLabel: "140,00 €",
    })
  );
  assert.match(html, /FR76 3000 6000 0112 3456 7890 189/);
  assert.match(html, /REVOFRP2/);
  assert.match(html, /Travel Business Agency/);
  assert.match(html, /TB-2026-0004/);
  assert.match(html, /140,00 €/);
  assert.match(html, /Montant à virer/);
  assert.match(html, /compte Revolut/);
  assert.equal(html.includes("Stripe"), false);
});

test("le règlement de l’encours distingue société et particulier", () => {
  const personal = renderToStaticMarkup(
    createElement(StayPayment, {
      stripeKey: "pk_test_preview",
      parts: [
        {
          kind: "personal",
          mention: "Particulier",
          amountLabel: "1 000,00 €",
          payable: true,
          canPay: true,
          methods: ["card", "apple_pay", "revolut"],
          companyName: null,
        },
        {
          kind: "company",
          mention: "Société · Horizon SAS",
          amountLabel: "140,00 €",
          payable: true,
          canPay: false,
          methods: ["sepa_debit", "revolut"],
          companyName: "Horizon SAS",
        },
      ],
    })
  );
  assert.match(personal, /Particulier/);
  assert.match(personal, /Société · Horizon SAS/);
  assert.match(personal, /Virement/);
  assert.match(personal, /Apple Pay/);
  assert.match(personal, /Carte bancaire/);
  assert.equal(personal.includes("Prélèvement SEPA"), false);
  assert.match(personal, /Le règlement se fait par Horizon SAS/);
  assert.equal(personal.includes("Régler ce voyage"), false);
  assert.equal(personal.includes("/api/client/bookings/"), false);
});

test("deux parts dues : la société a la carte et Apple Pay dans son bloc", () => {
  const html = renderToStaticMarkup(
    createElement(StayPayment, {
      stripeKey: "pk_test_preview",
      compact: true,
      named: true,
      parts: [
        {
          kind: "company",
          mention: "Société",
          amountLabel: "4 800,00 €",
          payable: true,
          canPay: true,
          methods: ["card", "apple_pay", "sepa_debit", "revolut"],
          companyName: null,
        },
      ],
    })
  );
  assert.match(html, /Société/);
  assert.match(html, /4 800,00 €/);
  assert.match(html, /Carte, Apple Pay, prélèvement ou virement/);
  assert.match(html, /Carte bancaire/);
  assert.match(html, /Apple Pay/);
  assert.match(html, /Prélèvement SEPA/);
  assert.match(html, /Virement/);
});
