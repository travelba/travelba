import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountBalanceCard, AgencyAccountBalances } from "../../components/admin/AccountBalance";
import { PliantAccountBalance, PliantAccountBalanceCard } from "../../components/admin/PliantCardDesk";
import { formatMoney } from "./money";
import {
  dashboardRevolutPocket,
  dashboardStripePocket,
  pliantBalancePocket,
  revolutBalancePockets,
  stripeBalancePockets,
  stripeMinorToMajor,
} from "./account-balances";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("soldes des comptes", () => {
  it("convertit les centimes Stripe, y compris le yen", () => {
    assert.equal(stripeMinorToMajor(12345, "eur"), 123.45);
    assert.equal(stripeMinorToMajor(500, "jpy"), 500);
    assert.equal(stripeMinorToMajor(1234, "kwd"), 1.234);
  });

  it("met le disponible Stripe en grand et l’attente à part", () => {
    const [pocket] = stripeBalancePockets({
      available: [
        { amount: 10000, currency: "eur" },
        { amount: 2500, currency: "eur", source_types: { card: 2500 } },
      ],
      pending: [{ amount: 8000, currency: "eur" }],
    });
    assert.equal(pocket.amount, 125);
    assert.equal(pocket.pending, 80);
    assert.equal(pocket.name, null);
    assert.equal(pocket.currency, "EUR");
  });

  it("ordonne les devises Stripe, euros d’abord", () => {
    const pockets = stripeBalancePockets({
      available: [
        { amount: 500, currency: "usd" },
        { amount: 200, currency: "eur" },
      ],
      pending: [],
    });
    assert.deepEqual(
      pockets.map((pocket) => [pocket.name, pocket.amount, pocket.currency]),
      [
        ["EUR", 2, "EUR"],
        ["USD", 5, "USD"],
      ]
    );
  });

  it("un appel Stripe raté ne fabrique pas un zéro", () => {
    const [pocket] = stripeBalancePockets(null);
    assert.equal(pocket.amount, null);
  });

  it("ignore un compte Revolut inactif et place Main euros devant", () => {
    const pockets = revolutBalancePockets([
      { name: "Dollar", currency: "USD", state: "active", balance: 40 },
      { name: "Ancien", currency: "EUR", state: "inactive", balance: 999 },
      { name: "Main", currency: "EUR", state: "active", balance: "1234.5" },
      { name: "Sans solde", currency: "GBP", state: "active" },
    ]);
    assert.deepEqual(
      pockets.map((pocket) => [pocket.name, pocket.amount, pocket.currency]),
      [
        ["Main", 1234.5, "EUR"],
        ["Dollar", 40, "USD"],
      ]
    );
  });

  it("un seul compte Revolut n’affiche pas le nom de poche", () => {
    const [pocket] = revolutBalancePockets([{ name: "Main", currency: "EUR", state: "active", balance: 0 }]);
    assert.equal(pocket.name, null);
    assert.equal(pocket.amount, 0);
  });

  it("le tableau de bord garde Main et la trésorerie, pas les autres poches", () => {
    const pockets = revolutBalancePockets([
      { name: "MYKONOS BB", currency: "EUR", state: "active", balance: 1054.38 },
      { name: "Trésorerie", currency: "EUR", state: "active", balance: 5012.99 },
      { name: "Main", currency: "EUR", state: "active", balance: 202.91 },
      { name: "Main", currency: "GBP", state: "active", balance: 0 },
      { name: "Main", currency: "USD", state: "active", balance: 0 },
    ]);
    assert.deepEqual(
      pockets.map((pocket) => pocket.name),
      ["Main", "Trésorerie", "MYKONOS BB", "Main", "Main"]
    );
    assert.deepEqual(
      dashboardRevolutPocket(pockets).map((pocket) => [pocket.name, pocket.amount, pocket.currency]),
      [
        ["Main", 202.91, "EUR"],
        ["Trésorerie", 5012.99, "EUR"],
      ]
    );
    const only = revolutBalancePockets([{ name: "Main", currency: "EUR", state: "active", balance: 12 }]);
    assert.equal(dashboardRevolutPocket(only)[0].name, "Main");
    const treasury = revolutBalancePockets([{ name: "treso", currency: "EUR", state: "active", balance: 40 }]);
    assert.equal(dashboardRevolutPocket(treasury)[0].name, "Trésorerie");
    assert.equal(dashboardRevolutPocket(treasury)[0].amount, 40);
    assert.equal(dashboardRevolutPocket(null)[0].amount, null);
  });

  it("le tableau de bord Stripe montre le montant en attente", () => {
    const pockets = stripeBalancePockets({
      available: [{ amount: 0, currency: "eur" }],
      pending: [{ amount: 4976449, currency: "eur" }],
    });
    const [card] = dashboardStripePocket(pockets);
    assert.equal(card.name, "En attente");
    assert.equal(card.amount, 49764.49);
    assert.equal(card.pending, null);
    assert.equal(dashboardStripePocket(null)[0].amount, null);
  });

  it("Pliant reprend le disponible en euros", () => {
    assert.equal(pliantBalancePocket({ availableCents: 150000, currency: "EUR" })[0].amount, 1500);
    assert.equal(pliantBalancePocket({ availableCents: null, currency: "EUR" })[0].amount, null);
    assert.equal(pliantBalancePocket(null)[0].amount, null);
  });

  it("la carte reprend le libellé du solde Pliant", () => {
    const html = renderToStaticMarkup(
      createElement(AccountBalanceCard, {
        pockets: [{ name: null, amount: 1234.5, currency: "EUR", pending: 80 }],
      })
    );
    assert.match(html, /Solde du compte/);
    assert.ok(html.includes(formatMoney(1234.5)));
    assert.match(html, /En attente/);
    assert.ok(html.includes(formatMoney(80)));
    assert.equal(html.includes("payer_email"), false);
  });

  it("le tableau de bord affiche Main, la trésorerie, l’attente Stripe et Pliant", () => {
    const html = renderToStaticMarkup(
      createElement(AgencyAccountBalances, {
        accounts: [
          {
            label: "Revolut",
            href: "/admin/argent?onglet=comptes",
            pockets: dashboardRevolutPocket(
              revolutBalancePockets([
                { name: "Main", currency: "EUR", state: "active", balance: 202.91 },
                { name: "Trésorerie", currency: "EUR", state: "active", balance: 5012.99 },
                { name: "MYKONOS BB", currency: "EUR", state: "active", balance: 1054.38 },
              ])
            ),
          },
          {
            label: "Stripe",
            href: "/admin/argent?onglet=comptes",
            pockets: dashboardStripePocket(
              stripeBalancePockets({
                available: [{ amount: 0, currency: "eur" }],
                pending: [{ amount: 4976449, currency: "eur" }],
              })
            ),
          },
          {
            label: "Pliant",
            href: "/admin/argent?onglet=comptes",
            pockets: pliantBalancePocket({ availableCents: 226142, currency: "EUR" }),
          },
        ],
      })
    );
    assert.equal((html.match(/href=/g) || []).length, 4);
    assert.match(html, /Main/);
    assert.match(html, /Trésorerie/);
    assert.match(html, /En attente/);
    assert.equal(html.includes("MYKONOS"), false);
    assert.ok(html.includes(formatMoney(202.91)));
    assert.ok(html.includes(formatMoney(5012.99)));
    assert.ok(html.includes(formatMoney(49764.49)));
    assert.ok(html.includes(formatMoney(2261.42)));
  });

  it("le tableau de bord relie Revolut, Stripe et Pliant", () => {
    const html = renderToStaticMarkup(
      createElement(AgencyAccountBalances, {
        accounts: [
          { label: "Revolut", href: "/admin/argent?onglet=comptes", pockets: [{ name: null, amount: 10, currency: "EUR", pending: null }] },
          { label: "Stripe", href: "/admin/argent?onglet=comptes", pockets: [{ name: null, amount: null, currency: "EUR", pending: null }] },
          { label: "Pliant", href: "/admin/argent?onglet=comptes", pockets: [{ name: null, amount: 20, currency: "EUR", pending: null }] },
        ],
      })
    );
    assert.match(html, /Soldes des comptes/);
    assert.equal((html.match(/href="\/admin\/argent\?onglet=comptes"/g) || []).length, 3);
    assert.match(html, /Indisponible/);
    assert.ok(html.includes(formatMoney(10)));
  });

  it("chaque compte a sa carte et son solde", () => {
    const html = renderToStaticMarkup(
      createElement(AgencyAccountBalances, {
        bare: true,
        accounts: [
          {
            label: "Revolut",
            href: "/admin/argent?onglet=comptes",
            pockets: [
              { name: "Main", amount: 1234.5, currency: "EUR", pending: null },
              { name: "Dollar", amount: 40, currency: "USD", pending: null },
            ],
          },
        ],
      })
    );
    assert.equal((html.match(/href="\/admin\/argent\?onglet=comptes"/g) || []).length, 2);
    assert.match(html, /Main/);
    assert.match(html, /Dollar/);
    assert.ok(html.includes(formatMoney(1234.5)));
    assert.ok(html.includes(formatMoney(40, "USD")));
  });

  it("le solde Pliant s’affiche même à zéro, et reste lisible s’il manque", () => {
    const funded = renderToStaticMarkup(
      createElement(PliantAccountBalance, { account: { availableCents: 226142, currency: "EUR" } })
    );
    assert.match(funded, /Solde du compte/);
    assert.ok(funded.includes(formatMoney(2261.42)));
    const empty = renderToStaticMarkup(
      createElement(PliantAccountBalance, { account: { availableCents: 0, currency: "EUR" } })
    );
    assert.ok(empty.includes(formatMoney(0)));
    assert.equal(empty.includes("Indisponible"), false);
    const missing = renderToStaticMarkup(
      createElement(PliantAccountBalance, { account: { availableCents: null, currency: "EUR" } })
    );
    assert.match(missing, /Indisponible/);
    assert.equal(renderToStaticMarkup(createElement(PliantAccountBalance, { account: null })), "");
    const card = renderToStaticMarkup(
      createElement(PliantAccountBalanceCard, { account: { availableCents: 226142, currency: "EUR" } })
    );
    assert.match(card, /Solde du compte/);
    assert.match(card, /Alimentez-le si ce solde ne couvre pas la carte/);
    assert.ok(card.includes(formatMoney(2261.42)));
    const unread = renderToStaticMarkup(createElement(PliantAccountBalanceCard, { account: null }));
    assert.match(unread, /Indisponible/);
    assert.match(unread, /Alimentez-le si ce solde ne couvre pas la carte/);
  });

  it("le bloc Carte Pliant de l’onglet Argent affiche toujours le solde Pliant", () => {
    const page = readFileSync(join(root, "app/admin/reservations/[id]/page.tsx"), "utf8");
    const editor = readFileSync(join(root, "components/admin/BookingEditor.tsx"), "utf8");
    const balance = readFileSync(join(root, "components/admin/DossierPliantBalance.tsx"), "utf8");
    assert.match(balance, /loadPliantAccountBalance/);
    assert.match(balance, /PliantAccountBalanceCard/);
    assert.match(page, /DossierPliantBalance/);
    assert.match(page, /<Suspense/);
    const argent = editor.slice(editor.indexOf('{tab === "argent" ? ('));
    const pliant = argent.slice(argent.indexOf('className="order-7'));
    assert.match(pliant, /Carte Pliant/);
    assert.match(pliant, /pliantBalance/);
    assert.match(pliant, /<BookingCards/);
    assert.equal(editor.includes('tab === "cartes"'), false);
  });

  it("l’accueil et l’onglet Comptes d’Argent affichent ces soldes", () => {
    const home = readFileSync(join(root, "app/admin/accueil-blocks.tsx"), "utf8");
    const comptes = readFileSync(join(root, "components/admin/argent/ComptesPanel.tsx"), "utf8");
    assert.match(home, /AgencyAccountBalances/);
    assert.match(home, /loadAgencyAccounts/);
    assert.match(comptes, /AccountBalanceCard/);
    assert.match(comptes, /loadStripeAccountBalance/);
    assert.match(comptes, /loadRevolutAccountBalances/);
    assert.match(comptes, /PliantAccountBalanceCard/);
  });
});
