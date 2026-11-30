import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { redactMcp } from "./mcp-redact";
import {
  JOHN_DALIA_IBAN_LAST4,
  JOHN_DALIA_SIRET,
  RIB_TO_RENEW,
  TEAM_RIB_NOTE,
  assertNoFullIban,
  decideSharedCollection,
  maskIban,
  membershipsOf,
  payerForNewStay,
  planIbanChange,
  planSharedCompanyReprise,
  publicSharedCompany,
  resolveMemberById,
  scrubIbanText,
  sharedCompanyStatement,
  type SharedLine,
  type SharedMember,
} from "./shared-company";

const COMPANY = "11111111-1111-4111-8111-111111111111";
const JON = "661586c3-1111-4111-8111-111111111111";
const BEN = "bdcec465-2222-4222-8222-222222222222";
const IBAN = "FR7630006000011234567890707";

function member(partial: Partial<SharedMember> & Pick<SharedMember, "customerId" | "role">): SharedMember {
  return { companyId: COMPANY, name: partial.role, ...partial };
}

function line(partial: Partial<SharedLine> & Pick<SharedLine, "customerId" | "amount">): SharedLine {
  return { status: "posted", currency: "EUR", companyId: COMPANY, payerKind: "company", direction: "debit", ...partial };
}

const admins: SharedMember[] = [
  member({ customerId: JON, role: "co_admin", name: "Jonathan David Amar" }),
  member({ customerId: BEN, role: "co_admin", name: "Benjamin Salomon Amar" }),
];

test("deux co-admins : un seul prélèvement couvre les deux encours", () => {
  const statement = sharedCompanyStatement({
    companyId: COMPANY,
    members: admins,
    lines: [
      line({ customerId: JON, amount: 1200, bookingId: "b-jon" }),
      line({ customerId: BEN, amount: 800, bookingId: "b-ben" }),
    ],
  });
  assert.equal(statement.amount, 2000);
  assert.equal(statement.byMember.find((row) => row.customerId === JON)?.expenses, 1200);
  assert.equal(statement.byMember.find((row) => row.customerId === BEN)?.expenses, 800);
  const jon = decideSharedCollection({
    role: "co_admin",
    method: "sepa_debit",
    legalName: "JOHN DALIA",
    statement,
    mandate: "active",
    hold: false,
    ibanReady: true,
  });
  const ben = decideSharedCollection({
    role: "admin_payeur",
    method: "sepa_debit",
    legalName: "JOHN DALIA",
    statement,
    mandate: "active",
    hold: false,
    ibanReady: true,
  });
  assert.equal(jon.ok && jon.amount, 2000);
  assert.equal(ben.ok && ben.amount, 2000);
  assert.equal(jon.ok && jon.mention, "Encours société JOHN DALIA");
});

test("un membre reçoit un 403", () => {
  const decision = decideSharedCollection({
    role: "membre",
    method: "sepa_debit",
    legalName: "JOHN DALIA",
    statement: { amount: 500 },
    mandate: "active",
    hold: false,
    ibanReady: true,
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) {
    assert.equal(decision.status, 403);
    assert.equal(decision.relance, false);
  }
  const rib = planIbanChange({ role: "membre", iban: IBAN, legalName: "JOHN DALIA" });
  assert.equal(rib.ok, false);
  if (!rib.ok) assert.equal(rib.status, 403);
});

test("un dossier particulier est exclu, même pour un membre", () => {
  const statement = sharedCompanyStatement({
    companyId: COMPANY,
    members: [...admins, member({ customerId: "m-1", role: "membre", name: "Léa" })],
    lines: [
      line({ customerId: "m-1", amount: 200, payerKind: "company", bookingId: "soc" }),
      line({ customerId: "m-1", amount: 900, payerKind: "personal", share: "personal", bookingId: "perso" }),
    ],
  });
  assert.equal(statement.amount, 200);
  assert.equal(statement.personalExcluded, 900);
  const stay = payerForNewStay({
    explicit: "personal",
    suggested: "company",
    membership: "active",
    companyId: COMPANY,
  });
  assert.deepEqual(stay, { payerKind: "personal", companyId: null });
});

test("un dossier mixte se découpe ligne par ligne", () => {
  const booking = "mixte";
  const statement = sharedCompanyStatement({
    companyId: COMPANY,
    members: admins,
    lines: [
      line({ customerId: JON, amount: 640, bookingId: booking, share: "company" }),
      line({ customerId: JON, amount: 80, bookingId: booking, share: "personal", payerKind: "personal" }),
    ],
  });
  const decision = decideSharedCollection({
    role: "co_admin",
    method: "sepa_debit",
    legalName: "JOHN DALIA",
    statement,
    mandate: "active",
    hold: false,
    ibanReady: true,
  });
  assert.equal(statement.amount, 640);
  assert.equal(statement.personalExcluded, 80);
  assert.equal(decision.ok && decision.amount, 640);
});

test("un membre parti : le passé reste, le nouveau dossier est particulier", () => {
  const gone = member({
    customerId: BEN,
    role: "co_admin",
    name: "Benjamin",
    leftAt: "2026-01-01T00:00:00.000Z",
  });
  const statement = sharedCompanyStatement({
    companyId: COMPANY,
    members: [admins[0], gone],
    lines: [line({ customerId: BEN, amount: 450, bookingId: "ancien" })],
  });
  assert.equal(statement.amount, 450);
  assert.equal(statement.byMember.find((row) => row.customerId === BEN)?.left, true);
  const next = payerForNewStay({
    explicit: null,
    suggested: "company",
    membership: "departed",
    companyId: COMPANY,
  });
  assert.deepEqual(next, { payerKind: "personal", companyId: null });
  const launch = decideSharedCollection({
    role: null,
    method: "sepa_debit",
    legalName: "JOHN DALIA",
    statement,
    mandate: "active",
    hold: false,
    ibanReady: true,
  });
  assert.equal(launch.ok, false);
  if (!launch.ok) assert.equal(launch.status, 403);
});

test("un mandat révoqué passe la société en RIB à renouveler, sans relance", () => {
  const decision = decideSharedCollection({
    role: "co_admin",
    method: "sepa_debit",
    legalName: "JOHN DALIA",
    statement: { amount: 300 },
    mandate: "revoked",
    hold: false,
    ibanReady: true,
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) {
    assert.match(decision.error, new RegExp(RIB_TO_RENEW));
    assert.equal(decision.relance, false);
  }
  const shown = publicSharedCompany({ id: COMPANY, legalName: "JOHN DALIA", mandate: "revoked", role: "co_admin" });
  assert.equal(shown.mandateLabel, RIB_TO_RENEW);
});

test("un crédit libre est déduit du montant et ne bloque pas le prélèvement", () => {
  const statement = sharedCompanyStatement({
    companyId: COMPANY,
    members: admins,
    lines: [
      line({ customerId: JON, amount: 1000 }),
      line({
        customerId: JON,
        direction: "credit",
        amount: 250,
        payerKind: null,
        billingCompanyId: null,
        bookingId: null,
        companyId: null,
      }),
    ],
  });
  assert.equal(statement.freeCredit, 250);
  assert.equal(statement.amount, 750);
  const decision = decideSharedCollection({
    role: "co_admin",
    method: "sepa_debit",
    legalName: "JOHN DALIA",
    statement,
    mandate: "active",
    hold: false,
    ibanReady: true,
  });
  assert.equal(decision.ok, true);
  if (decision.ok) assert.equal(decision.amount, 750);
});

test("un verrou partagé bloque prélèvement, carte et virement pour les deux admins", () => {
  for (const role of ["co_admin", "admin_payeur"] as const) {
    for (const method of ["sepa_debit", "card", "apple_pay", "revolut"] as const) {
      const decision = decideSharedCollection({
        role,
        method,
        legalName: "JOHN DALIA",
        statement: { amount: 2000 },
        mandate: "active",
        hold: true,
        ibanReady: true,
      });
      assert.equal(decision.ok, false, `${role} ${method}`);
      if (!decision.ok) assert.equal(decision.status, 409);
    }
  }
});

test("l’IBAN est masqué partout : vue, journal, texte et MCP", () => {
  assert.equal(maskIban(IBAN), JOHN_DALIA_IBAN_LAST4);
  const shown = publicSharedCompany({
    id: COMPANY,
    legalName: "JOHN DALIA",
    role: "co_admin",
    iban: IBAN,
    mandate: "active",
  });
  assert.equal(shown.ibanLast4, "0707");
  assert.equal(shown.teamNote, TEAM_RIB_NOTE);
  assert.equal(assertNoFullIban(shown, [IBAN]), true);
  const change = planIbanChange({ role: "co_admin", iban: IBAN, legalName: "JOHN DALIA" });
  assert.equal(change.ok, true);
  if (change.ok) {
    assert.equal(change.journal.includes(IBAN), false);
    assert.match(change.journal, /····0707/);
    assert.match(change.journal, /toute l’équipe/);
  }
  assert.equal(scrubIbanText(`RIB ${IBAN} enregistré`).includes(IBAN), false);
  const mcp = redactMcp({ societe_partagee: shown, iban: IBAN });
  assert.equal(JSON.stringify(mcp).includes(IBAN), false);
});

test("les homonymes se rattachent par l’identifiant, et une fiche peut avoir plusieurs sociétés", () => {
  const other = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const members = [
    member({ customerId: JON, role: "co_admin", name: "Amar" }),
    member({ customerId: BEN, role: "co_admin", name: "Amar", companyId: other }),
  ];
  assert.equal(resolveMemberById(members, JON)?.companyId, COMPANY);
  assert.equal(resolveMemberById(members, "Amar"), null);
  assert.equal(resolveMemberById(members, ""), null);
  assert.equal(membershipsOf(BEN, members).length, 1);
  const both = [
    ...members,
    member({ customerId: BEN, role: "membre", companyId: COMPANY }),
  ];
  assert.equal(membershipsOf(BEN, both).length, 2);
});

test("la reprise JOHN DALIA regroupe par SIRET sans fusionner les fiches", () => {
  const plan = planSharedCompanyReprise({
    companies: [
      { id: "a56b13c7-aaaa-4aaa-8aaa-aaaaaaaaaaaa", customerId: JON, legalName: "JOHN DALIA", siret: "530 495 233 00021" },
      { id: "ae1b0c08-bbbb-4bbb-8bbb-bbbbbbbbbbbb", customerId: BEN, legalName: "JOHN DALIA", siret: "53049523300021" },
      { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", customerId: "other-client", legalName: "Autre", siret: null },
      { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", customerId: "c1", legalName: "Alpha", siret: "11111111111111" },
      { id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", customerId: "c2", legalName: "Alpha", siret: "11111111111111" },
    ],
    customers: [
      { id: JON, iban: IBAN },
      { id: BEN, iban: "FR7600000000000000000000999" },
    ],
    bookings: [
      { id: "1", reference: "TB-2026-0143", customerId: BEN, payerKind: "company" },
      { id: "2", reference: "TB-2026-0144", customerId: BEN, payerKind: "company" },
      { id: "3", reference: "TB-2026-0145", customerId: BEN, payerKind: "company" },
      { id: "4", reference: "TB-2026-0151", customerId: BEN, payerKind: "company" },
      { id: "5", reference: "TB-2026-0146", customerId: JON, payerKind: "company" },
      { id: "6", reference: "TB-2026-0272", customerId: JON, payerKind: "company" },
      { id: "7", reference: "TB-2026-0199", customerId: BEN, payerKind: "personal" },
    ],
  });
  assert.ok(plan.johnDalia);
  assert.equal(plan.johnDalia?.siret, JOHN_DALIA_SIRET);
  assert.equal(plan.johnDalia?.status, "pret");
  assert.equal(plan.johnDalia?.mergesCustomers, false);
  assert.deepEqual(plan.johnDalia?.customerIds, [JON, BEN]);
  assert.equal(plan.johnDalia?.ibanLast4, JOHN_DALIA_IBAN_LAST4);
  assert.equal(plan.johnDalia?.bookingReferences.length, 6);
  assert.equal(JSON.stringify(plan).includes(IBAN), false);
  assert.equal(plan.johnDalia?.customerIds.includes("fusion"), false);
  const other = plan.groups.find((group) => group.siret === "11111111111111");
  assert.equal(other?.status, "a_valider");
  assert.deepEqual(other?.customerIds, ["c1", "c2"]);
  assert.match(other?.note || "", /Aucune fiche fusionnée/);
  assert.equal(plan.groups.some((group) => group.status === "sans_siret"), true);
});

test("la reprise SQL est un aperçu par défaut et cite JOHN DALIA", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const migration = readFileSync(join(root, "supabase/migrations/20261130121500_shared_company.sql"), "utf8");
  const script = readFileSync(join(root, "scripts/reprise-societe-partagee.sql"), "utf8");
  assert.match(migration, /crm_companies/);
  assert.match(migration, /crm_company_members/);
  assert.match(migration, /53049523300021/);
  assert.match(migration, /a56b13c7/);
  assert.match(migration, /ae1b0c08/);
  assert.match(migration, /661586c3/);
  assert.match(migration, /bdcec465/);
  assert.match(migration, /0707/);
  assert.match(script, /crm_shared_company_reprise\(false\)/);
  assert.equal(/^\s*select\s+\*\s+from\s+public\.crm_shared_company_reprise\(true\)/im.test(script), false);
});
