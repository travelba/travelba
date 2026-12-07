import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMPANY_ACCOUNT_OPTION,
  COMPANY_TO_CREATE,
  alignPersonalBalance,
  bookingsOfSharedCompany,
  companyCollectionAfterCredit,
  companyLooseKey,
  companyNameKey,
  initialCreditChoice,
  isSharedCompanyCredit,
  ledgerVisibleTo,
  matchTransferToCompanies,
  payerMember,
  pendingSharedCompany,
  previewSharedCompanyAccount,
  sharedCompanyCreditFields,
  sharedCompanyPickLabel,
  type CreditCompany,
} from "./shared-company-credit";
import type { SharedLine, SharedMember } from "./shared-company";

const NILOS = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RBA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EYTAN = "f41a588d-4c27-48fc-9506-0b24c2daffeb";
const RAPHAEL = "30c1eaff-a968-4e1e-9387-05450e90e024";
const BENILLOUCHE = "59230aa9-3c22-4846-a06f-ae34b34fe74c";
const JORGE = "d8daa421-0580-4cfa-95bb-24efc49568b4";
const GAELLE = "28129168-7142-4780-9567-fb9aecb3e438";

function company(partial: Partial<CreditCompany> & Pick<CreditCompany, "id" | "legalName">): CreditCompany {
  return { siret: null, members: [], ...partial };
}

const nilos = company({
  id: NILOS,
  legalName: "Nilos Financial Services Ltd.",
  members: [
    { customerId: EYTAN, name: "Eytan Messika", role: "co_admin" },
    { customerId: RAPHAEL, name: "Raphael Fettaya", role: "co_admin" },
  ],
});

const rba = company({
  id: RBA,
  legalName: "RB&A",
  siret: "94051290800028",
  members: [
    { customerId: BENILLOUCHE, name: "Raphael Benillouche", role: "admin_payeur" },
    { customerId: "co-2", name: "Camille Directrice", role: "co_admin" },
    { customerId: "co-3", name: "Noah Directeur", role: "co_admin" },
    { customerId: JORGE, name: "Jorge Garcia", role: "membre" },
  ],
});

test("Nilos est proposé avant les personnes, avec ses co-admins", () => {
  const matches = matchTransferToCompanies("Nilos Financial Services", [nilos, rba]);
  assert.equal(matches[0]?.companyId, NILOS);
  assert.equal(matches[0]?.reason, "company_name");
  assert.equal(
    sharedCompanyPickLabel(nilos),
    "Nilos Financial Services Ltd. · co-admins : Eytan Messika, Raphael Fettaya"
  );
  assert.equal(matches.some((match) => match.companyId === RBA), false);
});

test("RB&A se reconnaît au nom, au SIRET et au nom d’un co-admin", () => {
  assert.equal(matchTransferToCompanies("Virement RB&A", [nilos, rba])[0]?.companyId, RBA);
  assert.equal(matchTransferToCompanies("REF 940 512 908 00028", [nilos, rba])[0]?.reason, "siret");
  assert.equal(matchTransferToCompanies("Camille Directrice", [nilos, rba])[0]?.companyId, RBA);
  assert.match(sharedCompanyPickLabel(rba), /admins : Raphael Benillouche, Camille Directrice, Noah Directeur/);
});

test("le nom d’un dirigeant propose la société, la personne reste un second choix", () => {
  const matches = matchTransferToCompanies("Eytan Messika", [nilos]);
  assert.equal(matches[0]?.reason, "member_name");
  const choice = initialCreditChoice({
    companyIds: matches.map((match) => match.companyId),
    personId: EYTAN,
  });
  assert.deepEqual(choice, { kind: "company", id: NILOS });
});

test("sans compte société, l’encaissement le dit et ne crée rien", () => {
  const pending = pendingSharedCompany(
    "Nilos Financial Services",
    [],
    [
      { customerId: EYTAN, legalName: "Nilos Financial Services Ltd.", siret: null, sharedCompanyId: null },
      { customerId: RAPHAEL, legalName: "Nilos Financial Services Ltd.", siret: null, sharedCompanyId: null },
    ]
  );
  assert.equal(pending?.legalName, "Nilos Financial Services Ltd.");
  assert.equal(pending?.ficheCount, 2);
  assert.match(pending?.detail || "", new RegExp(COMPANY_TO_CREATE));
  assert.match(pending?.detail || "", /Rien n’est créé/);
  const choice = initialCreditChoice({ companyIds: [], personId: EYTAN });
  assert.deepEqual(choice, { kind: "person", id: EYTAN });
  assert.equal(initialCreditChoice({ companyIds: [], personId: "" }), null);
  assert.equal(pendingSharedCompany("Nilos Financial Services", [nilos], [
    { customerId: EYTAN, legalName: "Nilos Financial Services Ltd.", siret: null },
  ]), null);
});

test("un crédit société entre avec ou sans dossier, sur company_id", () => {
  const account = sharedCompanyCreditFields({
    customerId: EYTAN,
    companyId: NILOS,
    amount: 4200,
    currency: "EUR",
  });
  assert.equal(account.company_id, NILOS);
  assert.equal(account.payer_kind, "company");
  assert.equal(account.booking_id, null);
  assert.equal(account.billing_company_id, null);
  assert.equal(account.direction, "credit");
  assert.equal(COMPANY_ACCOUNT_OPTION, "Sans dossier (crédit au compte)");
  const linked = sharedCompanyCreditFields({
    customerId: RAPHAEL,
    companyId: NILOS,
    bookingId: "dossier-0211",
    amount: 4200,
    currency: "EUR",
  });
  assert.equal(linked.booking_id, "dossier-0211");
  assert.equal(isSharedCompanyCredit(account), true);
  assert.equal(isSharedCompanyCredit({ ...account, direction: "debit" }), false);
});

test("les deux co-admins voient le crédit, un membre ne voit pas le dossier de l’autre", () => {
  const credit: {
    id: string;
    customer_id: string;
    booking_id: string | null;
    direction: "credit" | "debit";
    company_id: string | null;
    payer_kind: "company" | null;
  } = {
    id: "credit-1",
    customer_id: EYTAN,
    booking_id: null,
    direction: "credit",
    company_id: NILOS,
    payer_kind: "company",
  };
  const lagos = { id: "debit-211", customer_id: RAPHAEL, booking_id: "b-0211", direction: "debit" as const, company_id: null, payer_kind: "company" as const };
  const ownEytan = { id: "debit-eytan", customer_id: EYTAN, booking_id: "b-0079", direction: "debit" as const };
  const memberStay = { id: "debit-membre", customer_id: JORGE, booking_id: "b-jorge", direction: "debit" as const };
  const eytan = ledgerVisibleTo({
    role: "co_admin",
    viewerId: EYTAN,
    ownBookingIds: ["b-0079"],
    ownRows: [ownEytan, credit],
    companyRows: [credit],
  });
  const raphael = ledgerVisibleTo({
    role: "co_admin",
    viewerId: RAPHAEL,
    ownBookingIds: ["b-0211"],
    ownRows: [lagos],
    companyRows: [credit],
  });
  const membre = ledgerVisibleTo({
    role: "membre",
    viewerId: JORGE,
    ownBookingIds: ["b-jorge"],
    ownRows: [memberStay, lagos, credit],
    companyRows: [credit, lagos],
  });
  assert.equal(eytan.some((row) => row.id === "credit-1"), true);
  assert.equal(raphael.some((row) => row.id === "credit-1"), true);
  assert.equal(membre.some((row) => row.id === "credit-1"), false);
  assert.equal(membre.some((row) => row.id === "debit-211"), false);
  assert.deepEqual(membre.map((row) => row.id), ["debit-membre"]);
});

test("le crédit société est déduit du prochain prélèvement", () => {
  const members: SharedMember[] = [
    { customerId: EYTAN, companyId: NILOS, role: "co_admin", name: "Eytan Messika" },
    { customerId: RAPHAEL, companyId: NILOS, role: "co_admin", name: "Raphael Fettaya" },
    { customerId: JORGE, companyId: NILOS, role: "membre", name: "Jorge" },
  ];
  const lines: SharedLine[] = [
    { customerId: EYTAN, companyId: NILOS, direction: "debit", amount: 800, status: "posted", currency: "EUR", payerKind: "company", bookingId: "b-eytan" },
    { customerId: RAPHAEL, companyId: NILOS, direction: "debit", amount: 1200, status: "posted", currency: "EUR", payerKind: "company", bookingId: "b-0211" },
    { customerId: EYTAN, companyId: NILOS, direction: "credit", amount: 500, status: "posted", currency: "EUR", payerKind: "company", bookingId: null },
  ];
  const statement = companyCollectionAfterCredit({ companyId: NILOS, members, lines });
  assert.equal(statement.amount, 1500);
  assert.equal(statement.companyCredit, 500);
  const payer = payerMember(members);
  assert.equal(payer?.customerId, EYTAN);
  const stays = bookingsOfSharedCompany(
    [
      { id: "b-0211", customer_id: RAPHAEL, payer_kind: "company", company_id: null, archived_at: null, status: "confirmed" },
      { id: "b-0212", customer_id: RAPHAEL, payer_kind: "company", company_id: null, archived_at: null, status: "confirmed" },
      { id: "b-perso", customer_id: RAPHAEL, payer_kind: "personal", company_id: null, archived_at: null, status: "confirmed" },
    ],
    NILOS,
    [EYTAN, RAPHAEL]
  );
  assert.deepEqual(stays.map((stay) => stay.id), ["b-0211", "b-0212"]);
});

test("le solde personnel ignore le crédit société, une seule fois", () => {
  const rows = [
    { direction: "debit", amount: 200, status: "posted", currency: "EUR", payer_kind: "personal" },
    { direction: "credit", amount: 5000, status: "posted", currency: "EUR", company_id: NILOS, payer_kind: "company" },
  ];
  assert.equal(alignPersonalBalance(4800, rows, "EUR"), -200);
  assert.equal(alignPersonalBalance(-200, rows, "EUR"), -200);
});

test("l’aperçu Nilos et RB&A ne fusionne rien et n’écrit rien", () => {
  const nilosPlan = previewSharedCompanyAccount({
    names: ["Nilos", "Nilos Financial Services", "Nilos Financial Services Ltd."],
    billing: [
      { customerId: RAPHAEL, legalName: "Nilos Financial Services Ltd.", siret: null, sharedCompanyId: null },
      { customerId: EYTAN, legalName: "Nilos Financial Services Ltd.", siret: null, sharedCompanyId: null },
    ],
    people: [
      { id: RAPHAEL, name: "Raphael Fettaya", companyRole: "admin", companyName: "Nilos Financial Services Ltd." },
      { id: EYTAN, name: "Eytan Messika", companyRole: "admin", companyName: "Nilos Financial Services Ltd." },
    ],
    bookings: [
      { reference: "TB-2026-0211", title: "Lagos", customerId: RAPHAEL, payerKind: "company" },
      { reference: "TB-2026-0212", title: "Lagos", customerId: RAPHAEL, payerKind: "company" },
      { reference: "TB-2026-0079", title: "Singapour", customerId: EYTAN, payerKind: "company" },
      { reference: "TB-2026-0099", title: "Perso", customerId: RAPHAEL, payerKind: "personal" },
    ],
    lines: [
      { customerId: RAPHAEL, direction: "debit", amount: 7182.94, status: "posted", payerKind: "company", currency: "EUR" },
      { customerId: EYTAN, direction: "debit", amount: 5358.86, status: "posted", payerKind: "company", currency: "EUR" },
    ],
    existing: [],
  });
  assert.equal(nilosPlan.status, "a_creer");
  assert.equal(nilosPlan.writes, false);
  assert.equal(nilosPlan.mergesBookings, false);
  assert.equal(nilosPlan.mergesCustomers, false);
  assert.deepEqual(
    nilosPlan.dossiers.map((dossier) => dossier.reference),
    ["TB-2026-0211", "TB-2026-0212", "TB-2026-0079"]
  );
  assert.equal(nilosPlan.coAdmins.length, 2);
  assert.equal(nilosPlan.coAdmins.every((admin) => admin.proposedRole === "co_admin"), true);
  assert.equal(nilosPlan.encours.debits, 12541.8);
  assert.equal(nilosPlan.encours.aPrelever, 12541.8);

  const rbaPlan = previewSharedCompanyAccount({
    names: ["RB&A", "RBA"],
    siret: "94051290800028",
    billing: [
      { customerId: BENILLOUCHE, legalName: "RB&A", siret: "94051290800028", sharedCompanyId: null },
      { customerId: JORGE, legalName: "RB&A", siret: "94051290800028", sharedCompanyId: null },
      { customerId: GAELLE, legalName: "RBA Associés", siret: null, sharedCompanyId: null },
    ],
    people: [
      { id: BENILLOUCHE, name: "Raphael Benillouche", companyRole: "admin", companyName: "RB&A" },
      { id: JORGE, name: "Jorge Garcia Velez", companyRole: "member", companyName: "RB&A" },
      { id: GAELLE, name: "Gaëlle Zerbib", companyRole: "member", companyName: "RBA Associés" },
    ],
    bookings: [
      { reference: "TB-2026-0059", title: "Bordeaux", customerId: BENILLOUCHE, payerKind: "company" },
      { reference: "TB-2026-0253", title: "Cernay-la-ville", customerId: JORGE, payerKind: "company" },
      { reference: "TB-2026-0113", title: "Bordeaux", customerId: BENILLOUCHE, payerKind: "company", archived: true },
    ],
    lines: [
      { customerId: BENILLOUCHE, direction: "credit", amount: 50000, status: "posted", payerKind: "company" },
      { customerId: BENILLOUCHE, direction: "debit", amount: 5195.86, status: "posted", payerKind: "company" },
      { customerId: BENILLOUCHE, direction: "debit", amount: 9524.61, status: "posted", payerKind: null },
    ],
    existing: [],
  });
  assert.equal(rbaPlan.status, "a_creer");
  assert.equal(rbaPlan.writes, false);
  assert.equal(rbaPlan.mergesBookings, false);
  assert.equal(rbaPlan.siret, "94051290800028");
  assert.deepEqual(rbaPlan.coAdmins.map((admin) => admin.name), ["Raphael Benillouche"]);
  assert.equal(rbaPlan.coAdmins[0]?.proposedRole, "admin_payeur");
  assert.deepEqual(rbaPlan.membres.map((member) => member.name), ["Jorge Garcia Velez"]);
  assert.equal(rbaPlan.dossiers.length, 3);
  assert.equal(new Set(rbaPlan.dossiers.map((dossier) => dossier.reference)).size, 3);
  assert.equal(rbaPlan.encours.credits, 50000);
  assert.equal(rbaPlan.encours.debits, 5195.86);
  assert.equal(rbaPlan.encours.net, 44804.14);
  assert.equal(rbaPlan.encours.aPrelever, 0);
  assert.equal(companyNameKey("Nilos Financial Services Ltd."), companyNameKey("Nilos Financial Services"));
  assert.equal(companyNameKey("S.a.s. Energies Ouest"), "energiesouest");
  assert.equal(companyNameKey("S.a.r.l. Horizon"), companyNameKey("SARL Horizon"));
  assert.equal(companyLooseKey("Energies Ouest"), companyLooseKey("Energy Ouest"));
  assert.notEqual(companyNameKey("Energies Ouest"), companyNameKey("Energy Ouest"));
});

test("la migration du solde personnel n’écrit aucune société", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const sql = readFileSync(join(root, "supabase/migrations/20261130143000_company_credit_balance.sql"), "utf8");
  assert.match(sql, /crm_customer_balances/);
  assert.match(sql, /company_id/);
  assert.equal(/insert\s+into\s+public\.crm_companies/i.test(sql), false);
  assert.equal(/crm_shared_company_reprise/i.test(sql), false);
});
