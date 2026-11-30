import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { redactMcp } from "./mcp-redact";
import {
  JOHN_DALIA_IBAN_LAST4,
  JOHN_DALIA_SIRET,
  REPRISE_WRITE_REFUSED,
  RIB_TO_RENEW,
  TEAM_RIB_NOTE,
  applySharedCompanyReprise,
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
  type RepriseApplyResult,
  type RepriseWorld,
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
  assert.match(script, /crm_shared_company_reprise\(true, '53049523300021'\)/);
  assert.equal(/^\s*select\s+\*\s+from\s+public\.crm_shared_company_reprise\(true/im.test(script), false);
});

const OTHER_COMPANIES = [
  ["10000000000001", "MESSIKA GROUP"],
  ["10000000000002", "BCS GROUP"],
  ["10000000000003", "EXPONENTIEL"],
  ["10000000000004", "TRESOLEND"],
  ["10000000000005", "ACRC"],
  ["10000000000006", "BETV CAPITAL"],
] as const;

function repriseFixture(iban: string | null = IBAN): RepriseWorld {
  const others = OTHER_COMPANIES.map(([siret, legalName], index) => ({
    id: `c${index}000000-dddd-4ddd-8ddd-dddddddddddd`,
    customerId: `other-${index}`,
    legalName,
    siret,
  }));
  return {
    companies: [
      { id: "a56b13c7-aaaa-4aaa-8aaa-aaaaaaaaaaaa", customerId: JON, legalName: "JOHN DALIA", siret: "530 495 233 00021" },
      { id: "ae1b0c08-bbbb-4bbb-8bbb-bbbbbbbbbbbb", customerId: BEN, legalName: "JOHN DALIA", siret: "53049523300021" },
      { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", customerId: JON, legalName: "JOHN DALIA", siret: "53049523300021" },
      { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", customerId: "other-client", legalName: "Sans siret", siret: null },
      ...others,
    ],
    customers: [
      { id: JON, iban },
      { id: BEN, iban: "FR7600000000000000000000999" },
    ],
    bookings: [
      { id: "b0143", reference: "TB-2026-0143", customerId: BEN, payerKind: "company" },
      { id: "b0144", reference: "TB-2026-0144", customerId: BEN, payerKind: "company" },
      { id: "b0145", reference: "TB-2026-0145", customerId: BEN, payerKind: "company" },
      { id: "b0151", reference: "TB-2026-0151", customerId: BEN, payerKind: "company" },
      { id: "b0146", reference: "TB-2026-0146", customerId: JON, payerKind: "company" },
      { id: "b0272", reference: "TB-2026-0272", customerId: JON, payerKind: null },
      { id: "b0199", reference: "TB-2026-0199", customerId: BEN, payerKind: "personal" },
      { id: "b0999", reference: "TB-2026-0999", customerId: "other-0", payerKind: "company" },
    ],
    transactions: [
      { id: "t0143", bookingId: "b0143", payerKind: "company" },
      { id: "t0144", bookingId: "b0144", payerKind: "personal" },
      { id: "t0272", bookingId: "b0272", payerKind: null },
      { id: "t0999", bookingId: "b0999", payerKind: "company" },
    ],
    sharedCompanies: [{ id: "already-other", legalName: "MESSIKA GROUP", siret: "10000000000001", ibanLast4: null }],
    members: [],
    billingLinks: [],
  };
}

function otherBillingUntouched(result: RepriseApplyResult, before: RepriseWorld) {
  const johnBills = new Set(["a56b13c7-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "ae1b0c08-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]);
  for (const link of result.world.billingLinks) {
    if (johnBills.has(link.id)) continue;
    const previous = before.billingLinks.find((row) => row.id === link.id);
    assert.equal(link.sharedCompanyId, previous?.sharedCompanyId ?? null);
  }
  const created = new Set(result.createdCompanySirets);
  assert.equal(created.has("10000000000001"), false);
  assert.equal(result.world.sharedCompanies.some((company) => company.siret !== JOHN_DALIA_SIRET && created.has(company.siret)), false);
  assert.equal(result.world.sharedCompanies.filter((company) => company.legalName === "MESSIKA GROUP").length, 1);
  assert.equal(result.mergesCustomers, false);
  assert.equal(JSON.stringify(result).includes(IBAN), false);
}

test("l’écriture sans SIRET, ou avec un autre SIRET, ne crée aucune société", () => {
  const world = repriseFixture();
  const before = structuredClone(world);
  for (const call of [
    applySharedCompanyReprise({ apply: true, ...world }),
    applySharedCompanyReprise({ apply: true, siret: "", ...world }),
    applySharedCompanyReprise({ apply: true, siret: "10000000000001", ...world }),
    applySharedCompanyReprise({ apply: true, siret: IBAN, ...world }),
  ]) {
    assert.equal(call.mode, "refuse");
    assert.equal(call.wrote, false);
    assert.equal(call.note, REPRISE_WRITE_REFUSED);
    assert.deepEqual(call.createdCompanySirets, []);
    assert.deepEqual(call.billingIdsWritten, []);
    assert.deepEqual(call.bookingReferences, []);
    assert.deepEqual(call.transactionIds, []);
    assert.equal(call.johnDalia, null);
    otherBillingUntouched(call, before);
    assert.deepEqual(
      call.world.sharedCompanies.map((company) => company.siret),
      ["10000000000001"]
    );
  }
  const ibanRefused = applySharedCompanyReprise({ apply: true, siret: IBAN, ...world });
  assert.equal(ibanRefused.siret, null);
  const otherRefused = applySharedCompanyReprise({ apply: true, siret: "10000000000001", ...world });
  assert.equal(otherRefused.siret, "10000000000001");
});

test("l’aperçu liste les autres SIRET et n’écrit rien", () => {
  const world = repriseFixture();
  const preview = applySharedCompanyReprise({ apply: false, siret: "10000000000002", ...world });
  assert.equal(preview.mode, "apercu");
  assert.equal(preview.wrote, false);
  assert.equal(preview.johnDalia?.status, "pret");
  assert.equal(preview.groups.find((group) => group.legalName === "BCS GROUP")?.status, "a_valider");
  assert.equal(preview.groups.find((group) => group.legalName === "EXPONENTIEL")?.status, "a_valider");
  assert.equal(preview.groups.some((group) => group.status === "sans_siret"), true);
  assert.deepEqual(preview.createdCompanySirets, []);
  assert.deepEqual(preview.billingIdsWritten, []);
  assert.equal(preview.world.billingLinks.every((link) => link.sharedCompanyId == null), true);
  assert.equal(JSON.stringify(preview).includes(IBAN), false);
});

test("l’écriture JOHN DALIA ne crée aucune autre société et ne modifie aucune autre ligne", () => {
  const world = repriseFixture();
  const before = structuredClone(world);
  const applied = applySharedCompanyReprise({ apply: true, siret: "530 495 233 00021", ...world });
  assert.equal(applied.mode, "applique");
  assert.equal(applied.wrote, true);
  assert.deepEqual(applied.createdCompanySirets, [JOHN_DALIA_SIRET]);
  assert.equal(applied.world.sharedCompanies.filter((company) => company.siret === JOHN_DALIA_SIRET).length, 1);
  assert.equal(applied.world.sharedCompanies.find((company) => company.siret === JOHN_DALIA_SIRET)?.legalName, "JOHN DALIA");
  assert.equal(applied.world.sharedCompanies.find((company) => company.siret === JOHN_DALIA_SIRET)?.ibanLast4, "0707");
  assert.deepEqual(applied.billingIdsWritten.slice().sort(), [
    "a56b13c7-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "ae1b0c08-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  ]);
  const third = applied.world.billingLinks.find((link) => link.id.startsWith("ffffffff"));
  assert.equal(third?.sharedCompanyId, null);
  assert.deepEqual(applied.memberCustomerIds.slice().sort(), [BEN, JON].slice().sort());
  assert.deepEqual(applied.bookingReferences.slice().sort(), [
    "TB-2026-0143",
    "TB-2026-0144",
    "TB-2026-0145",
    "TB-2026-0146",
    "TB-2026-0151",
    "TB-2026-0272",
  ]);
  assert.equal(applied.world.bookings.find((booking) => booking.reference === "TB-2026-0199")?.companyId ?? null, null);
  assert.equal(applied.world.bookings.find((booking) => booking.reference === "TB-2026-0999")?.companyId ?? null, null);
  assert.equal(applied.world.bookings.find((booking) => booking.reference === "TB-2026-0272")?.payerKind, "company");
  assert.deepEqual(applied.transactionIds.slice().sort(), ["t0143", "t0272"]);
  assert.equal(applied.world.transactions.find((line) => line.id === "t0144")?.companyId ?? null, null);
  assert.equal(applied.world.transactions.find((line) => line.id === "t0999")?.companyId ?? null, null);
  assert.equal(applied.mergesCustomers, false);
  assert.equal(new Set(applied.memberCustomerIds).size, 2);
  otherBillingUntouched(applied, before);
  assertNoFullIban(applied, [IBAN, "FR7600000000000000000000999"]);

  const again = applySharedCompanyReprise({
    apply: true,
    siret: JOHN_DALIA_SIRET,
    companies: applied.world.companies,
    customers: world.customers,
    bookings: applied.world.bookings,
    transactions: applied.world.transactions,
    sharedCompanies: applied.world.sharedCompanies,
    members: applied.world.members,
    billingLinks: applied.world.billingLinks,
  });
  assert.equal(again.mode, "applique");
  assert.equal(again.wrote, false);
  assert.deepEqual(again.createdCompanySirets, []);
  assert.deepEqual(again.billingIdsWritten, []);
  assert.deepEqual(again.memberCustomerIds, []);
  assert.deepEqual(again.bookingReferences, []);
  assert.deepEqual(again.transactionIds, []);
  assert.equal(again.world.sharedCompanies.filter((company) => company.siret === JOHN_DALIA_SIRET).length, 1);
  assert.equal(again.world.members.length, 2);
});

test("un IBAN qui ne finit pas par 0707 n’écrit pas JOHN DALIA", () => {
  const world = repriseFixture("FR7630006000011234567890999");
  const applied = applySharedCompanyReprise({ apply: true, siret: JOHN_DALIA_SIRET, ...world });
  assert.equal(applied.mode, "a_valider");
  assert.equal(applied.wrote, false);
  assert.deepEqual(applied.createdCompanySirets, []);
  assert.deepEqual(applied.billingIdsWritten, []);
  assert.equal(applied.world.sharedCompanies.some((company) => company.siret === JOHN_DALIA_SIRET), false);
  assert.equal(JSON.stringify(applied).includes("FR7630006000011234567890999"), false);
});

function stripSqlComments(sql: string) {
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
}

function auditRepriseSql(sql: string) {
  const reasons: string[] = [];
  if (!/drop function if exists public\.crm_shared_company_reprise\(boolean\)\s*;/.test(sql)) {
    reasons.push("la signature (boolean) n’est pas retirée");
  }
  if (!/p_siret text/.test(sql)) reasons.push("p_siret absent");
  if (!/security definer/.test(sql)) reasons.push("security definer absent");
  if (!/set search_path = public/.test(sql)) reasons.push("search_path absent");
  if (!/revoke all on function public\.crm_shared_company_reprise\(boolean, text\) from public, anon, authenticated/.test(sql)) {
    reasons.push("revoke incomplet");
  }
  if (!/grant execute on function public\.crm_shared_company_reprise\(boolean, text\) to service_role/.test(sql)) {
    reasons.push("grant service_role absent");
  }
  const bodyMatch = sql.match(/\$fn\$([\s\S]*)\$fn\$/);
  if (!bodyMatch) {
    reasons.push("corps absent");
    return reasons;
  }
  const body = bodyMatch[1];
  const start = body.indexOf("-- reprise_ecriture_debut");
  const end = body.indexOf("-- reprise_ecriture_fin");
  if (start < 0 || end < 0 || end < start) {
    reasons.push("bloc d’écriture introuvable");
    return reasons;
  }
  const prefix = body.slice(0, start);
  const inside = body.slice(start, end);
  const suffix = body.slice(end);
  const outside = stripSqlComments(prefix + suffix);
  if (/\b(insert\s+into|update\s+(?:public\.)?crm_|delete\s+from|merge\s+into|do\s+update)\b/i.test(outside)) {
    reasons.push("écriture hors du SIRET JOHN DALIA");
  }
  if (!/siret_asked is distinct from '53049523300021'/.test(prefix) || !/statut := 'refuse'/.test(prefix)) {
    reasons.push("true sans SIRET ne refuse pas avant d’écrire");
  }
  if (!prefix.includes(REPRISE_WRITE_REFUSED)) reasons.push("message de refus absent");
  const writes = stripSqlComments(inside);
  if (!/siret_asked = '53049523300021'/.test(writes)) reasons.push("le bloc d’écriture n’exige pas le SIRET");
  if (!/insert into public\.crm_companies[\s\S]*'JOHN DALIA', '53049523300021'/.test(writes)) {
    reasons.push("l’insert n’est pas limité à JOHN DALIA");
  }
  if (/rec\.siret_key|id = any \(rec\.ids\)/.test(writes)) reasons.push("l’écriture reprend encore tous les SIRET");
  if (!/where id in \(bill_a, bill_b\)/.test(writes)) reasons.push("les lignes de facturation ne sont pas limitées à a56b13c7 et ae1b0c08");
  for (const token of ["a56b13c7", "ae1b0c08", "661586c3", "bdcec465", "0143", "0144", "0145", "0151", "0146", "0272", "0707", "co_admin"]) {
    if (!body.includes(token)) reasons.push(`JOHN DALIA incomplet : ${token}`);
  }
  if (!/on conflict \(siret\) where siret is not null/.test(writes)) reasons.push("la société n’est pas idempotente");
  if (!/crm_transactions/.test(writes) || !/crm_bookings/.test(writes)) reasons.push("dossiers ou grand livre absents");
  return reasons;
}

test("la nouvelle migration n’écrit que JOHN DALIA, l’ancienne fonction ne suffit pas", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const fixed = readFileSync(join(root, "supabase/migrations/20261130150000_shared_company_reprise_siret.sql"), "utf8");
  const applied = readFileSync(join(root, "supabase/migrations/20261130121500_shared_company.sql"), "utf8");
  assert.deepEqual(auditRepriseSql(fixed), []);
  assert.ok(auditRepriseSql(applied).length > 0);
  assert.match(applied, /id = any \(rec\.ids\)/);
  const poisoned = fixed.replace(
    "-- reprise_ecriture_debut",
    "insert into public.crm_companies (legal_name, siret) values ('MESSIKA GROUP', '10000000000001');\n  -- reprise_ecriture_debut"
  );
  assert.ok(auditRepriseSql(poisoned).some((reason) => reason.includes("hors du SIRET")));
  assert.ok(fixed.includes(REPRISE_WRITE_REFUSED));
  assert.equal(/^[0-9]{14}/.test("20261130150000") && "20261130150000" > "20261130125923", true);
});
