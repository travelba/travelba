import "./router-mock";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClientTransactionsPanel } from "../../components/account/ClientTransactionsPanel";
import { shapeClientLedger } from "./client-ledger";
import {
  companyCollectedCredits,
  companySignedBalance,
  mergeSharedCompanyLedger,
  seesSharedCompanyEncours,
  splitViewerRows,
} from "./shared-company-ledger";
import { sharedCompanyStatement, type SharedMember } from "./shared-company";
import { buildStatement } from "./statement";
import type { CrmTransaction } from "./types";

const NILOS = "43a19fc1-36ba-4814-87d1-38f507192514";
const RAPHAEL = "30c1eaff-a968-4e1e-9387-05450e90e024";
const EYTAN = "f41a588d-4c27-48fc-9506-0b24c2daffeb";
const SHIRLEY = "5f6d3019-0fb4-4daf-8d37-b2766cad19bd";
const BOOK_R = "dbf4eeab-9f44-4f48-94e5-9c6c26b44aab";
const BOOK_R2 = "20958336-f6a6-42e5-bdd2-c514b7282f23";
const BOOK_E = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const BOOK_PERSO = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";

const members: SharedMember[] = [
  { customerId: RAPHAEL, companyId: NILOS, role: "co_admin", name: "Raphael Haim Fettaya" },
  { customerId: EYTAN, companyId: NILOS, role: "co_admin", name: "Eytan Messika" },
];

function tx(
  partial: Partial<CrmTransaction> & Pick<CrmTransaction, "id" | "customer_id" | "direction" | "kind" | "amount">
): CrmTransaction {
  return {
    booking_id: null,
    currency: "EUR",
    occurred_on: "2026-11-02",
    label: "Mouvement",
    source: "manual",
    external_id: null,
    status: "posted",
    created_at: "2026-11-02T00:00:00Z",
    updated_at: "2026-11-02T00:00:00Z",
    payer_kind: "company",
    company_id: NILOS,
    ...partial,
  };
}

/** Cas Nilos après rattachement des 4 visas : 13 210,61 de débits, 11 320,90 de règlement. */
function nilosLines(): CrmTransaction[] {
  return [
    tx({
      id: "wire",
      customer_id: RAPHAEL,
      direction: "credit",
      kind: "transfer",
      amount: 11320.9,
      label: "Virement Revolut",
      booking_id: null,
      company_id: NILOS,
      payer_kind: "company",
    }),
    tx({
      id: "raphael-sejour",
      customer_id: RAPHAEL,
      direction: "debit",
      kind: "booking",
      amount: 7214.79,
      booking_id: BOOK_R,
      label: "Séjour Raphael",
      external_id: `booking:${BOOK_R}:item:stay`,
    }),
    tx({
      id: "visa-0211-a",
      customer_id: RAPHAEL,
      direction: "debit",
      kind: "booking",
      amount: 65,
      booking_id: BOOK_R,
      label: "Dépense · Frais de visa (e-Visa Nigeria) — TB-2026-0211",
      external_id: `booking:${BOOK_R}:expense:visa-a`,
    }),
    tx({
      id: "visa-0211-b",
      customer_id: RAPHAEL,
      direction: "debit",
      kind: "booking",
      amount: 253.48,
      booking_id: BOOK_R,
      label: "Dépense · Evisa — TB-2026-0211",
      external_id: `booking:${BOOK_R}:expense:visa-b`,
    }),
    tx({
      id: "visa-0212-a",
      customer_id: RAPHAEL,
      direction: "debit",
      kind: "booking",
      amount: 65,
      booking_id: BOOK_R2,
      label: "Dépense · Frais de visa (e-Visa Nigeria) — TB-2026-0212",
      external_id: `booking:${BOOK_R2}:expense:visa-a`,
    }),
    tx({
      id: "visa-0212-b",
      customer_id: RAPHAEL,
      direction: "debit",
      kind: "booking",
      amount: 253.48,
      booking_id: BOOK_R2,
      label: "Dépense · Evisa — TB-2026-0212",
      external_id: `booking:${BOOK_R2}:expense:visa-b`,
    }),
    tx({
      id: "eytan-sejour",
      customer_id: EYTAN,
      direction: "debit",
      kind: "booking",
      amount: 5358.86,
      booking_id: BOOK_E,
      label: "Séjour Eytan",
      external_id: `booking:${BOOK_E}:item:stay`,
    }),
    tx({
      id: "raphael-perso",
      customer_id: RAPHAEL,
      direction: "debit",
      kind: "booking",
      amount: 120,
      booking_id: BOOK_PERSO,
      label: "Séjour particulier",
      payer_kind: "personal",
      company_id: null,
      external_id: `booking:${BOOK_PERSO}:item:perso`,
    }),
  ];
}

const bookings = [
  {
    id: BOOK_R,
    title: "Lagos",
    destination: "Lagos",
    reference: "TB-2026-0211",
    start_date: "2026-11-10",
    end_date: "2026-11-14",
    visible_to_client: true,
    payer_kind: "company" as const,
    company_id: NILOS,
    customer_id: RAPHAEL,
  },
  {
    id: BOOK_R2,
    title: "Lagos",
    destination: "Lagos",
    reference: "TB-2026-0212",
    start_date: "2026-11-10",
    end_date: "2026-11-14",
    visible_to_client: true,
    payer_kind: "company" as const,
    company_id: NILOS,
    customer_id: RAPHAEL,
  },
  {
    id: BOOK_E,
    title: "Singapour",
    destination: "Singapour",
    reference: "TB-2026-0079",
    start_date: "2026-10-01",
    end_date: "2026-10-08",
    visible_to_client: true,
    payer_kind: "company" as const,
    company_id: NILOS,
    customer_id: EYTAN,
  },
  {
    id: BOOK_PERSO,
    title: "Week-end",
    destination: "Deauville",
    reference: "TB-2026-0099",
    start_date: "2026-12-01",
    end_date: "2026-12-03",
    visible_to_client: true,
    payer_kind: "personal" as const,
    company_id: null,
    customer_id: RAPHAEL,
  },
];

function ledgerFor(viewerId: string) {
  const lines = nilosLines();
  const split = splitViewerRows({ viewerId, companyId: NILOS, rows: lines, bookings });
  const companyView = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: split.companyRows.map((row) => row.booking_id).filter(Boolean) as string[],
    rows: split.companyRows,
    walletBalance: 0,
    currency: "EUR",
    bookings,
    audience: "staff",
    viewerId,
  });
  const personalCredits = split.personalRows
    .filter((row) => row.direction === "credit")
    .reduce((sum, row) => sum + Number(row.amount), 0);
  const personalDebits = split.personalRows
    .filter((row) => row.direction === "debit")
    .reduce((sum, row) => sum + Number(row.amount), 0);
  const personalView = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: split.personalRows.map((row) => row.booking_id).filter(Boolean) as string[],
    rows: split.personalRows,
    walletBalance: personalCredits - personalDebits,
    currency: "EUR",
    bookings,
    audience: "staff",
    viewerId,
  });
  return mergeSharedCompanyLedger({
    companyId: NILOS,
    legalName: "Nilos Financial Services Ltd.",
    role: "co_admin",
    members,
    lines,
    bookings,
    companyView,
    personalView,
  });
}

test("Nilos : Eytan et Raphael voient le même encours société −1 889,71 €", () => {
  const raphael = ledgerFor(RAPHAEL);
  const eytan = ledgerFor(EYTAN);
  assert.equal(raphael.balanceValue, -1889.71);
  assert.equal(eytan.balanceValue, -1889.71);
  assert.equal(raphael.shared?.company.wallet.balanceValue, -1889.71);
  assert.equal(eytan.shared?.company.wallet.balanceValue, -1889.71);
  assert.equal(raphael.shared?.company.credits, 11320.9);
  assert.equal(eytan.shared?.company.credits, 11320.9);
  assert.equal(raphael.shared?.statement.companyDebit, 13210.61);
  assert.equal(eytan.shared?.statement.companyDebit, 13210.61);
  assert.equal(raphael.shared?.company.movements.filter((row) => row.credit).length, 1);
  assert.equal(eytan.shared?.company.movements.filter((row) => row.credit).length, 1);
  assert.equal(raphael.shared?.personal.wallet.balanceValue, -120);
  assert.equal(eytan.shared?.personal.wallet.balanceValue, 0);
  assert.equal(raphael.shared?.personal.movements.some((row) => row.title.includes("particulier") || row.bookingId === BOOK_PERSO), true);
  assert.equal(eytan.shared?.personal.movements.length, 0);
  assert.equal(raphael.remaining > 0, true);
  assert.equal(eytan.remaining > 0, true);
});

test("aucun relevé Nilos n’affiche Soldé tant que la société doit", () => {
  for (const viewer of [RAPHAEL, EYTAN]) {
    const view = ledgerFor(viewer);
    const model = buildStatement({
      view,
      holderName: viewer === RAPHAEL ? "Raphael Haim Fettaya" : "Eytan Messika",
      holderLines: [],
      issuedAt: new Date("2026-12-29T12:00:00.000Z"),
    });
    const companyEncours = model.summaries.find((row) => row.label.startsWith("Encours · Nilos"));
    const companyCredits = model.summaries.find((row) => row.label.startsWith("Règlements · Nilos"));
    assert.equal(companyEncours?.value, "-1 889,71 EUR");
    assert.notEqual(companyEncours?.hint, "Soldé");
    assert.equal(companyCredits?.value, "11 320,90 EUR");
    assert.equal(model.sections[0]?.heading, "Société Nilos Financial Services Ltd.");
    assert.equal(model.sections[1]?.heading, "Particulier");
    assert.equal(
      model.summaries.some((row) => row.hint === "Soldé" && row.label.startsWith("Encours · Nilos")),
      false
    );
    const html = renderToStaticMarkup(createElement(ClientTransactionsPanel, { view, statementAudience: "client" }));
    assert.match(html, /Encours Nilos Financial Services Ltd/);
    assert.match(html, /Particulier/);
    assert.equal(html.includes("Soldé"), false);
  }
});

test("les visas sans company_id suivent le dossier société", () => {
  const lines = nilosLines().map((row) =>
    row.id.startsWith("visa-") ? { ...row, company_id: null } : row
  );
  const split = splitViewerRows({ viewerId: EYTAN, companyId: NILOS, rows: lines, bookings });
  assert.equal(split.companyRows.some((row) => row.id === "visa-0211-a"), true);
  const statement = sharedCompanyStatement({
    companyId: NILOS,
    members,
    lines: split.companyRows.map((row) => ({
      customerId: row.customer_id,
      bookingId: row.booking_id,
      companyId: row.company_id || NILOS,
      direction: row.direction,
      amount: row.amount,
      status: row.status,
      currency: row.currency,
      payerKind: row.payer_kind,
    })),
  });
  assert.equal(companySignedBalance(statement), -1889.71);
  assert.equal(companyCollectedCredits(statement), 11320.9);
});

test("un membre simple et un conjoint ne voient pas l’encours société", () => {
  assert.equal(seesSharedCompanyEncours("membre"), false);
  assert.equal(seesSharedCompanyEncours("co_admin"), true);
  assert.equal(seesSharedCompanyEncours("admin_payeur"), true);
  const memberView = shapeClientLedger({
    companyRole: "member",
    travelerBookingIds: [BOOK_E],
    walletBalance: 0,
    currency: "EUR",
    audience: "client",
    bookings,
    rows: nilosLines().filter((row) => row.customer_id === EYTAN),
  });
  const memberStatement = buildStatement({
    view: memberView,
    holderName: "Membre",
    holderLines: [],
    issuedAt: new Date("2026-12-29T12:00:00.000Z"),
  });
  assert.equal(memberView.shared ?? null, null);
  assert.equal(memberStatement.summaries.some((row) => /Nilos|société/i.test(row.label)), false);
  assert.equal(memberStatement.title, "Relevé de frais");

  const spouseView = shapeClientLedger({
    companyRole: "spouse_admin",
    travelerBookingIds: [],
    walletBalance: 0,
    currency: "EUR",
    audience: "client",
    bookings: [],
    rows: [
      tx({
        id: "spouse-perso",
        customer_id: SHIRLEY,
        direction: "debit",
        kind: "booking",
        amount: 80,
        payer_kind: "personal",
        company_id: null,
        label: "Séjour perso",
      }),
    ],
  });
  const spouseStatement = buildStatement({
    view: spouseView,
    holderName: "Shirley",
    holderLines: [],
    issuedAt: new Date("2026-12-29T12:00:00.000Z"),
  });
  assert.equal(spouseView.shared ?? null, null);
  assert.equal(spouseStatement.summaries.some((row) => /Nilos|société/i.test(`${row.label} ${row.value}`)), false);
});

test("la migration pose le trigger et n’écrit aucune donnée", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const sql = readFileSync(join(root, "supabase/migrations/20261229180000_shared_company_ledger.sql"), "utf8");
  assert.match(sql, /crm_stamp_transaction_company/);
  assert.match(sql, /crm_propagate_booking_company/);
  assert.match(sql, /crm_company_balances/);
  assert.match(sql, /crm_customer_balances/);
  assert.match(sql, /coalesce\(t\.company_id, b\.company_id\)/);
  assert.equal(/insert\s+into\s+public\.crm_(companies|transactions|bookings)/i.test(sql), false);
  assert.equal(/update\s+public\.crm_transactions[\s\S]*f4d740fb/i.test(sql), false);
  assert.match(sql, /Non appliquée/);
  const proof = readFileSync(join(root, "scripts/check-creer-societe-partagee.sql"), "utf8");
  assert.match(proof, /TB-NILOS-AIL' and t\.company_id is distinct from decoy/);
});
