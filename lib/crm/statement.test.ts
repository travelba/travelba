import assert from "node:assert/strict";
import test from "node:test";
import { shapeClientLedger } from "./client-ledger";
import { ledgerTravelerLabel } from "./ledger-travelers";
import { pdfPlainText } from "./pdf-raster";
import {
  buildStatement,
  formatStatementMoney,
  statementAmountLabel,
  statementDossierTitle,
  statementDossierTotals,
  statementHolderLines,
  statementNumber,
  statementObjectPath,
  statementWhatsappBody,
  statementWhatsappFailure,
  type StatementHolder,
} from "./statement";
import { renderStatementPdf } from "./statement-pdf";
import { statementTransfer, statementWireFromParts } from "./statement-wire";
import type { CrmTransaction } from "./types";

const ISSUED = new Date("2026-10-06T12:00:00.000Z");

function tx(partial: Partial<CrmTransaction> & Pick<CrmTransaction, "id" | "direction" | "kind" | "amount">): CrmTransaction {
  return {
    customer_id: "c1",
    booking_id: null,
    currency: "EUR",
    occurred_on: "2026-10-06",
    label: "Mouvement",
    source: "manual",
    external_id: null,
    status: "posted",
    created_at: "2026-10-06T00:00:00Z",
    updated_at: "2026-10-06T00:00:00Z",
    ...partial,
  };
}

const holder: StatementHolder = {
  company_name: "Atelier Exemple",
  email: "camille.morel@exemple.invalid",
  address_line: "1 place de l'Exemple",
  postal_code: "69002",
  city: "Lyon",
  country: "FR",
};

function ledger() {
  return shapeClientLedger({
    companyRole: null,
    travelerBookingIds: [],
    walletBalance: -300,
    currency: "EUR",
    audience: "client",
    bookings: [
      {
        id: "b1",
        title: "Rome",
        destination: "Rome",
        reference: "TB-2026-0038",
        start_date: "2026-10-12",
        end_date: "2026-10-18",
        visible_to_client: true,
      },
    ],
    rows: [
      tx({ id: "debit", direction: "debit", kind: "booking", amount: 500, booking_id: "b1", label: "Séjour Rome" }),
      tx({ id: "credit", direction: "credit", kind: "transfer", amount: 200, label: "Virement" }),
    ],
  });
}

test("le relevé reprend l’encours signé et les mouvements visibles", () => {
  const model = buildStatement({
    view: ledger(),
    holderName: "Camille Morel",
    holderLines: statementHolderLines(holder),
    issuedAt: ISSUED,
  });
  assert.equal(model.title, "Relevé de compte");
  assert.equal(model.number, "REL-20261006");
  assert.match(model.issuedOn, /6 octobre 2026/);
  assert.equal(model.holderName, "Camille Morel");
  assert.deepEqual(model.holderLines, [
    "Atelier Exemple",
    "1 place de l'Exemple",
    "69002 Lyon",
    "camille.morel@exemple.invalid",
  ]);
  assert.equal(model.summaries[0]?.value, "-300,00 EUR");
  assert.match(model.summaries[0]?.hint || "", /Reste à régler/);
  assert.equal(model.summaries[1]?.value, "500,00 EUR");
  assert.equal(model.summaries[2]?.value, "200,00 EUR");
  assert.equal(model.emptyNote, null);
  const stays = model.sections.flatMap((section) => section.stays);
  const rows = [
    ...model.sections.flatMap((section) => section.rows),
    ...stays.flatMap((stay) => stay.rows),
  ];
  assert.equal(stays.some((stay) => stay.title.includes("TB-2026-0038")), true);
  assert.equal(rows.some((row) => row.title === "Séjour" && row.debit.includes("500,00")), true);
  assert.equal(rows.some((row) => row.title === "Virement" && row.credit.includes("200,00")), true);
  assert.equal(model.sections.some((section) => section.rows.some((row) => row.title === "Virement")), true);
});

test("le relevé imprime les voyageurs du débit", async () => {
  const view = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: [],
    walletBalance: -2190,
    currency: "EUR",
    audience: "client",
    bookings: [
      {
        id: "b1",
        title: "Milan",
        destination: "Milan",
        reference: "TB-2026-0145",
        start_date: "2027-02-03",
        end_date: "2027-02-08",
        visible_to_client: true,
      },
    ],
    parties: {
      cards: [
        {
          id: "viu",
          booking_id: "b1",
          details: { rooms: [{ guests: "Sid Ahmed Badsi" }] },
        },
      ],
    },
    rows: [
      tx({
        id: "hotel",
        direction: "debit",
        kind: "booking",
        amount: 2190,
        booking_id: "b1",
        external_id: "booking:b1:item:viu",
        label: "Hôtel · VIU Milan",
      }),
    ],
  });
  const model = buildStatement({
    view,
    holderName: "Benjamin Amar",
    holderLines: [],
    issuedAt: ISSUED,
  });
  const row = model.sections.flatMap((section) => [...section.rows, ...section.stays.flatMap((stay) => stay.rows)])[0];
  assert.equal(ledgerTravelerLabel(view.movements[0]?.travelerNames, 0), "Voyageur : Sid Ahmed Badsi");
  assert.match(row?.meta || "", /Voyageur : Sid Ahmed Badsi/);
  assert.match(row?.meta || "", /TB-2026-0145/);
  const bytes = await renderStatementPdf(model);
  const { text } = await pdfPlainText(bytes);
  assert.match(text, /Sid Ahmed Badsi/);
  assert.match(text, /VIU Milan|Hôtel/);
});

test("un collaborateur reçoit un relevé de frais, pas l’encours société", () => {
  const view = shapeClientLedger({
    companyRole: "member",
    travelerBookingIds: ["b1"],
    walletBalance: 4000,
    currency: "EUR",
    audience: "client",
    bookings: [],
    rows: [tx({ id: "fee", direction: "debit", kind: "booking", amount: 80, booking_id: "b1", label: "Train" })],
  });
  const model = buildStatement({
    view,
    holderName: "Camille Morel",
    holderLines: [],
    issuedAt: ISSUED,
  });
  assert.equal(model.title, "Relevé de frais");
  assert.equal(model.summaries.length, 1);
  assert.equal(model.summaries[0]?.label, "Total de vos dossiers");
  assert.equal(model.summaries[0]?.value, "80,00 EUR");
  assert.equal(model.sections[0]?.heading, "Frais de voyage");
});

test("sans mouvement, le relevé le dit", () => {
  const view = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: [],
    walletBalance: 0,
    currency: "EUR",
    audience: "client",
    bookings: [],
    rows: [],
  });
  const model = buildStatement({
    view,
    holderName: "Camille Morel",
    holderLines: [],
    issuedAt: ISSUED,
  });
  assert.equal(model.emptyNote, "Aucun mouvement comptabilisé à cette date.");
});

test("montants, chemin et message WhatsApp", () => {
  assert.equal(formatStatementMoney(-20036.04, "EUR"), "-20 036,04 EUR");
  assert.equal(statementAmountLabel("+1\u202f234,50\u00a0€"), "1 234,50 EUR");
  assert.equal(statementNumber(ISSUED), "REL-20261006");
  assert.equal(statementObjectPath("exemple-client"), null);
  assert.equal(
    statementObjectPath("11111111-1111-4111-8111-111111111111"),
    "customers/11111111-1111-4111-8111-111111111111/releves/releve-de-compte.pdf"
  );
  const body = statementWhatsappBody("Camille\nMorel", false);
  assert.match(body, /^Bonjour Camille Morel,/);
  assert.match(body, /Voici votre relevé de compte/);
  assert.doesNotMatch(body, /336/);
  assert.match(statementWhatsappFailure("no_phone", "client"), /Ajoutez-le dans Vous/);
  assert.match(statementWhatsappFailure("no_phone", "staff"), /n’est pas renseigné dans sa fiche/);
  assert.match(statementWhatsappFailure("not_configured", "staff"), /n’est pas disponible/);
  assert.equal(statementHolderLines({ country: "France", city: "Lyon" }).includes("France"), false);
});

test("le PDF porte l’agence, le titulaire et les mouvements", async () => {
  const model = buildStatement({
    view: ledger(),
    holderName: "Camille Morel",
    holderLines: statementHolderLines(holder),
    issuedAt: ISSUED,
  });
  const bytes = await renderStatementPdf(model);
  assert.equal(Buffer.from(bytes.subarray(0, 5)).toString("utf8"), "%PDF-");
  // Le badge TBA est embarqué en image dans l’en-tête, pas un carré tracé.
  assert.match(Buffer.from(bytes).toString("latin1"), /\/Subtype \/Image/);
  const { text, pages } = await pdfPlainText(bytes);
  assert.equal(pages, 1);
  assert.match(text, /TRAVEL BUSINESS AGENCY/);
  assert.match(text, /RELEVÉ DE COMPTE/);
  assert.match(text, /Camille Morel/);
  assert.match(text, /Atelier Exemple/);
  assert.match(text, /69002 Lyon/);
  assert.match(text, /REL-20261006/);
  assert.match(text, /-300,00 EUR/);
  assert.match(text, /Séjour/);
  assert.match(text, /TB-2026-0038/);
  assert.match(text, /Virement/);
  assert.match(text, /991 614 694 00016/);
  assert.match(text, /pas une facture/);
  assert.equal(model.transfer, null);
  assert.doesNotMatch(text, /Règlement par virement/);
});

test("le PDF indique le virement, l’IBAN groupé et la référence du dossier", async () => {
  const wire = statementWireFromParts(
    { holder: "Travel Business Agency", iban: "FR7630006000011234567890189", bic: "REVOFRP2" },
    null,
    null
  );
  const base = buildStatement({
    view: ledger(),
    holderName: "Camille Morel",
    holderLines: statementHolderLines(holder),
    issuedAt: ISSUED,
  });
  const transfer = statementTransfer(wire, "TB-2026-0038");
  assert.equal(transfer?.iban, "FR76 3000 6000 0112 3456 7890 189");
  assert.equal(transfer?.bank, "Revolut");
  assert.doesNotMatch(
    [transfer?.holder, transfer?.iban, transfer?.bic, transfer?.bank, transfer?.reference].join(" "),
    /IATA|APST/
  );
  const bytes = await renderStatementPdf({ ...base, transfer });
  const { text } = await pdfPlainText(bytes);
  assert.match(text, /Règlement par virement/);
  assert.match(text, /Travel Business Agency/);
  assert.match(text, /FR76 3000 6000 0112 3456 7890 189/);
  assert.match(text, /REVOFRP2/);
  assert.match(text, /Banque/);
  assert.match(text, /Revolut/);
  assert.match(text, /Référence à indiquer/);
  assert.match(text, /TB-2026-0038/);
  assert.match(text, /ordre de virement/);
  assert.doesNotMatch(text, /IATA/);
});

test("sans banque, le PDF garde le virement et omet la ligne Banque", async () => {
  const wire = statementWireFromParts(null, null, {
    holder: "Travel Business Agency",
    iban: "FR7630006000011234567890189",
    bic: "REVOFRP2",
  });
  const base = buildStatement({
    view: ledger(),
    holderName: "Camille Morel",
    holderLines: statementHolderLines(holder),
    issuedAt: ISSUED,
  });
  const bytes = await renderStatementPdf({
    ...base,
    transfer: statementTransfer(wire, base.number),
  });
  const { text } = await pdfPlainText(bytes);
  assert.match(text, /Règlement par virement/);
  assert.match(text, /FR76 3000 6000 0112 3456 7890 189/);
  assert.match(text, /REL-20261006/);
  assert.doesNotMatch(text, /Banque/);
  assert.doesNotMatch(text, /IATA/);
});

test("un long relevé tient sur plusieurs pages", async () => {
  const rows = Array.from({ length: 40 }, (_, index) =>
    tx({
      id: `row-${index}`,
      direction: "debit",
      kind: "adjustment",
      amount: 10 + index,
      label: `Ligne ${String(index + 1).padStart(2, "0")}`,
      external_id: `line-${index}`,
    })
  );
  const view = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: [],
    walletBalance: -1000,
    currency: "EUR",
    audience: "client",
    bookings: [],
    rows,
  });
  const bytes = await renderStatementPdf(
    buildStatement({
      view,
      holderName: "Camille Morel",
      holderLines: statementHolderLines(holder),
      issuedAt: ISSUED,
    })
  );
  const { text, pages } = await pdfPlainText(bytes);
  assert.ok(pages >= 2);
  assert.match(text, /Ligne 01/);
  assert.match(text, /Ligne 40/);
  assert.match(text, /2 \/ /);
});

test("le relevé d’un dossier ne reprend que ses lignes et son solde", async () => {
  const view = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: ["b1", "b2"],
    walletBalance: -900,
    currency: "EUR",
    audience: "staff",
    bookings: [
      {
        id: "b1",
        title: "Madrid",
        destination: "Madrid",
        reference: "TB-2026-0055",
        start_date: "2026-12-07",
        end_date: "2026-12-12",
        visible_to_client: true,
      },
      {
        id: "b2",
        title: "Rome",
        destination: "Rome",
        reference: "TB-2026-0099",
        start_date: "2026-11-01",
        end_date: "2026-11-04",
        visible_to_client: true,
      },
    ],
    rows: [
      tx({ id: "stay", direction: "debit", kind: "booking", amount: 400, booking_id: "b1", label: "Hôtel Madrid" }),
      tx({ id: "paid", direction: "credit", kind: "transfer", amount: 100, booking_id: "b1", source: "stripe", external_id: "pi_1", label: "Règlement" }),
      tx({ id: "other", direction: "debit", kind: "booking", amount: 800, booking_id: "b2", label: "Hôtel Rome" }),
    ],
  });
  const { clientLedgerForBooking } = await import("./client-ledger");
  const scoped = clientLedgerForBooking(view, "b1");
  const model = buildStatement({
    view: scoped,
    holderName: "Camille Morel",
    holderLines: [],
    issuedAt: ISSUED,
    dossier: { reference: "TB-2026-0055" },
  });
  assert.equal(model.title, "Relevé du dossier TB-2026-0055");
  assert.equal(statementDossierTitle("TB-2026-0055"), model.title);
  assert.deepEqual(statementDossierTotals(scoped.movements), { debits: 400, credits: 100, balance: -300 });
  assert.equal(model.summaries[0]?.label, "Encours du dossier");
  assert.equal(model.summaries[0]?.value, "-300,00 EUR");
  assert.equal(model.summaries[0]?.hint, "Reste à régler");
  const printed = JSON.stringify(model.sections);
  assert.equal(printed.includes("Rome"), false);
  assert.equal(model.summaries[1]?.value, "400,00 EUR");
  assert.equal(model.summaries[2]?.value, "100,00 EUR");
  const bytes = await renderStatementPdf(model);
  const { text } = await pdfPlainText(bytes);
  assert.match(text, /Relevé du dossier TB-2026-0055|RELEVE DU DOSSIER TB-2026-0055/i);
  assert.equal(/Rome/.test(text), false);
  assert.equal(
    statementWhatsappBody("Camille", false, "TB-2026-0055").includes("Voici le relevé du dossier TB-2026-0055."),
    true
  );
  assert.equal(statementWhatsappBody("Camille", false).includes("Voici votre relevé de compte."), true);
  assert.equal(
    statementObjectPath("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"),
    "customers/11111111-1111-4111-8111-111111111111/releves/releve-dossier-22222222-2222-4222-8222-222222222222.pdf"
  );
});
