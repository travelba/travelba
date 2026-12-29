import "./router-mock";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClientTransactionsPanel } from "../../components/account/ClientTransactionsPanel";
import { shapeClientLedger } from "./client-ledger";
import { boukrisStatementView, nilosStatementView } from "./statement-preview-fixture";
import { groupCompanyStatement, groupLedgerByDossier } from "./statement-groups";
import { buildStatement } from "./statement";
import { renderStatementPdf } from "./statement-pdf";
import { pdfPlainText } from "./pdf-raster";

test("Nilos : le relevé se lit par dossier, le virement reste global, le solde ne bouge pas", () => {
  const view = nilosStatementView();
  assert.equal(view.shared?.company.wallet.balanceValue, -8148.29);
  assert.equal(view.shared?.company.wallet.debits, 19469.19);
  assert.equal(view.shared?.company.credits, 11320.9);
  const groups = groupLedgerByDossier(view.shared?.company.movements || [], view.statementBookings || []);
  assert.deepEqual(
    groups.dossiers.map((dossier) => dossier.reference),
    ["TB-2026-0394", "TB-2026-0212", "TB-2026-0211", "TB-2026-0079", "TB-2026-0077", "TB-2026-0087"]
  );
  assert.equal(groups.dossiers[0]?.startDate, "2027-01-10");
  assert.equal(groups.globalPayments.length, 1);
  assert.equal(groups.globalPayments[0]?.amountValue, 11320.9);
  assert.equal(groups.dossiers.every((dossier) => dossier.paid === 0), true);
  const billed = groups.dossiers.reduce((sum, dossier) => sum + dossier.billed, 0);
  assert.equal(Math.round(billed * 100) / 100, 19469.19);
  assert.equal(groups.dossiers.find((dossier) => dossier.reference === "TB-2026-0394")?.remaining, 7464.51);
  assert.equal(groups.dossiers.find((dossier) => dossier.reference === "TB-2026-0087")?.settled, false);
  const sections = groupCompanyStatement(groups);
  assert.equal(sections.some((section) => section.key === "a_confirmer"), true);

  const html = renderToStaticMarkup(createElement(ClientTransactionsPanel, { view, statementAudience: "staff" }));
  assert.match(html, /TB-2026-0394/);
  assert.match(html, /Paiements globaux/);
  assert.match(html, /11.?320,90/);
  assert.match(html, /Sous-total/);
  assert.equal(html.includes("Paiements reçus"), false);
  assert.equal(html.includes("Reste à payer"), false);
  assert.match(html, /Encours Nilos Financial Services Ltd/);
  assert.equal(html.includes("8") && html.includes("148,29"), true);

  const model = buildStatement({
    view,
    holderName: "Raphael Haim Fettaya",
    holderLines: [],
    issuedAt: new Date("2026-12-29T12:00:00.000Z"),
  });
  assert.equal(model.summaries.find((row) => row.label.startsWith("Encours · Nilos"))?.value, "-8 148,29 EUR");
  assert.equal(model.summaries.find((row) => row.label.startsWith("Règlements · Nilos"))?.value, "11 320,90 EUR");
  assert.equal(model.sections[0]?.stays[0]?.title.includes("TB-2026-0394"), true);
  assert.equal(model.sections[0]?.rows.some((row) => row.credit.includes("11 320,90")), true);
});

test("le relevé client Boukris garde le solde et range chaque dossier", async () => {
  const view = boukrisStatementView();
  assert.equal(view.balanceValue, -10995.86);
  const groups = groupLedgerByDossier(view.movements, view.statementBookings || []);
  assert.deepEqual(
    groups.dossiers.map((dossier) => dossier.reference),
    ["TB-2026-0110", "TB-2026-0390", "TB-2026-0075", "TB-2026-0089"]
  );
  assert.equal(groups.globalPayments.length, 0);
  assert.equal(groups.dossiers.find((dossier) => dossier.reference === "TB-2026-0075")?.billed, 9925.86);
  const model = buildStatement({
    view,
    holderName: "Benjamin Boukris",
    holderLines: [],
    issuedAt: new Date("2026-12-29T12:00:00.000Z"),
  });
  assert.equal(model.summaries[0]?.value, "-10 995,86 EUR");
  assert.equal(model.sections[0]?.stays.length, 4);
  const bytes = await renderStatementPdf(model);
  const { text } = await pdfPlainText(bytes);
  assert.match(text, /TB-2026-0075/);
  assert.match(text, /Sous-total|SOUS-TOTAL/);
  assert.equal(/Paiements reçus|Paiements recus/i.test(text), false);
  assert.equal(/Reste à payer|Reste a payer/i.test(text), false);
  assert.match(text, /10 995,86/);
});

test("un dossier soldé est marqué, un paiement de dossier reste dans son bloc", () => {
  const groups = groupLedgerByDossier(
    [
      {
        id: "d1",
        credit: false,
        title: "Hôtel",
        amountLabel: "−100,00 €",
        occurredLabel: "1 mars 2026",
        kindLabel: "Réservation",
        whenWhere: null,
        reference: "TB-2026-0001",
        carnetHref: null,
        bookingId: "b1",
        amountValue: 100,
      },
      {
        id: "c1",
        credit: true,
        title: "Virement",
        amountLabel: "+100,00 €",
        occurredLabel: "2 mars 2026",
        kindLabel: "Virement",
        whenWhere: null,
        reference: "TB-2026-0001",
        carnetHref: null,
        bookingId: "b1",
        amountValue: 100,
      },
    ],
    [
      {
        id: "b1",
        reference: "TB-2026-0001",
        title: "Rome",
        destination: "Rome",
        startDate: "2026-04-01",
        endDate: "2026-04-04",
        statusLabel: "Visible",
        travelers: ["Camille Morel"],
        holder: null,
        tripPurpose: "pro",
      },
    ]
  );
  assert.equal(groups.dossiers[0]?.settled, true);
  assert.equal(groups.dossiers[0]?.remaining, 0);
  assert.equal(groups.dossiers[0]?.payments.length, 1);
  assert.equal(groups.globalPayments.length, 0);
});

test("un dossier masqué garde sa référence, sa destination et ses dates", () => {
  const view = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: [],
    walletBalance: -1474.04,
    currency: "EUR",
    audience: "staff",
    bookings: [
      {
        id: "b-hidden",
        title: "Vols Marrakech 14-21 février",
        destination: "Marrakech",
        reference: "TB-2026-0393",
        start_date: "2027-02-14",
        end_date: "2027-02-21",
        visible_to_client: false,
        status: "draft",
      },
    ],
    rows: [
      {
        id: "vol",
        customer_id: "c1",
        booking_id: "b-hidden",
        direction: "debit",
        kind: "booking",
        amount: 1474.04,
        currency: "EUR",
        occurred_on: "2026-12-29",
        label: "Vol · Paris → Marrakech — TB-2026-0393",
        source: "manual",
        external_id: "booking:b-hidden:item:vol",
        status: "posted",
        created_at: "2026-12-29T00:00:00Z",
        updated_at: "2026-12-29T00:00:00Z",
      },
    ],
  });
  assert.equal(view.movements[0]?.reference, "TB-2026-0393");
  assert.match(view.movements[0]?.whenWhere || "", /Marrakech/);
  const groups = groupLedgerByDossier(view.movements, view.statementBookings || []);
  assert.equal(groups.dossiers[0]?.reference, "TB-2026-0393");
  assert.equal(groups.dossiers[0]?.destination, "Marrakech");
  assert.match(groups.dossiers[0]?.dates || "", /2027/);
  assert.equal(groups.dossiers[0]?.statusLabel, "Non visible");
  const model = buildStatement({
    view,
    holderName: "Yanik Benamara",
    holderLines: [],
    issuedAt: new Date("2026-12-29T12:00:00.000Z"),
  });
  assert.match(model.sections[0]?.stays[0]?.title || "", /TB-2026-0393/);
  assert.match(model.sections[0]?.stays[0]?.title || "", /Marrakech/);
  assert.match(model.sections[0]?.stays[0]?.meta || "", /2027/);
  assert.equal(model.summaries[0]?.value, "-1 474,04 EUR");
});
