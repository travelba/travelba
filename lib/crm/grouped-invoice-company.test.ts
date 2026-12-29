import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  assertGroupedSelection,
  groupedBookingRefusal,
  groupedInvoiceDocument,
  postedGroupedAmount,
  samePayer,
  sharedPayerId,
  type GroupedBookingRow,
} from "./grouped-invoice";
import {
  companyInvoiceDesk,
  companyInvoiceOwner,
  sharedCompanyBillTo,
  sharedCompanyBillingFallback,
  sharedCompanyDesk,
  sharedCompanyEmail,
  type GroupedSepaSchedule,
  type SharedDeskBooking,
} from "./grouped-invoice-company";
import { loadSchedules } from "./grouped-invoice-run";
import type { SaleLedgerRow } from "./trip-costs";
import { GROUPED_INVOICE_MB3M_CALLS, emitGroupedMb3mPiece, type GroupedMb3mDeps } from "./grouped-invoice-mb3m";
import type { Mb3mInvoiceContext } from "./mb3m-invoice";

/**
 * Société JOHN DALIA. Les identifiants reprennent le début des fiches réelles.
 * Rien n’est lu ni écrit en base.
 */
const COMPANY = "70bae776-1111-4111-8111-111111111111";
const BENJAMIN = "bdcec465-2222-4222-8222-222222222222";
const JONATHAN = "661586c3-3333-4333-8333-333333333333";
const OTHER = "40b32cb2-4444-4444-8444-444444444444";
const BILL_B = "ae1b0c08-5555-4555-8555-555555555555";
const BILL_J = "a56b13c7-6666-4666-8666-666666666666";
const TRANCHE_1 = "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const CREDIT = "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1";

const COMPANY_ROW = {
  id: COMPANY,
  legalName: "JOHN DALIA",
  addressLine: "11bis rue de la Planche",
  postalCode: "75007",
  city: "Paris",
  country: "FR",
  email: "john@johndalia.com",
  siret: null,
  vatNumber: null,
};

const MEMBERS = [
  { customerId: BENJAMIN, companyId: COMPANY, role: "co_admin", active: true, name: "Benjamin Salomon Amar" },
  { customerId: JONATHAN, companyId: COMPANY, role: "co_admin", active: true, name: "Jonathan David Amar" },
];

const LINKS = [
  { id: BILL_B, customerId: BENJAMIN, sharedCompanyId: COMPANY, email: "john@johndalia.com" },
  { id: BILL_J, customerId: JONATHAN, sharedCompanyId: COMPANY, email: "john@johndalia.com" },
];

const DOSSIERS: { ref: string; amount: number; owner: string; billing: string; travelers: string[] }[] = [
  { ref: "0272", amount: 14190.88, owner: BENJAMIN, billing: BILL_B, travelers: ["Benjamin Salomon Amar"] },
  { ref: "0151", amount: 747, owner: BENJAMIN, billing: BILL_B, travelers: ["Benjamin Salomon Amar"] },
  { ref: "0145", amount: 2532.89, owner: BENJAMIN, billing: BILL_B, travelers: ["Benjamin Salomon Amar"] },
  { ref: "0146", amount: 2018.72, owner: BENJAMIN, billing: BILL_B, travelers: ["Benjamin Salomon Amar"] },
  { ref: "0143", amount: 1500.72, owner: JONATHAN, billing: BILL_J, travelers: ["Voyageur 0143"] },
  { ref: "0144", amount: 1500.72, owner: JONATHAN, billing: BILL_J, travelers: ["Voyageur 0144"] },
  { ref: "0282", amount: 648.59, owner: JONATHAN, billing: BILL_J, travelers: ["Jonathan David Amar"] },
  { ref: "0317", amount: 0, owner: BENJAMIN, billing: BILL_B, travelers: ["Benjamin Salomon Amar"] },
  { ref: "0318", amount: 0, owner: JONATHAN, billing: BILL_J, travelers: ["Jonathan David Amar"] },
];

function bookingId(ref: string) {
  const n = Number(ref);
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function deskBooking(row: (typeof DOSSIERS)[number], patch: Partial<SharedDeskBooking> = {}): SharedDeskBooking {
  return {
    id: bookingId(row.ref),
    reference: `TB-2026-${row.ref}`,
    title: `Séjour ${row.ref}`,
    dates: "",
    customerId: row.owner,
    billingCustomerId: row.owner,
    payerKind: "company",
    billingCompanyId: row.billing,
    companyId: null,
    amount: row.amount,
    currency: "EUR",
    status: "confirmed",
    archived: false,
    travelers: row.travelers,
    ...patch,
  };
}

function selectionRow(row: SharedDeskBooking): GroupedBookingRow {
  return {
    id: row.id,
    reference: row.reference,
    customer_id: row.customerId,
    billing_customer_id: row.billingCustomerId,
    payer_kind: row.payerKind,
    billing_company_id: row.billingCompanyId,
    company_id: row.companyId,
    status: row.status || "confirmed",
    archived_at: row.archived ? "2026-01-01" : null,
    currency: row.currency || "EUR",
  };
}

const SCHEDULE: GroupedSepaSchedule = {
  id: "ccccccc1-cccc-4ccc-8ccc-ccccccccccc1",
  customerId: JONATHAN,
  companyId: null,
  payerKind: "company",
  status: "active",
  tranches: [
    { id: TRANCHE_1, position: 1, count: 3, amount: 10000, status: "encaissee", plannedOn: "2026-11-30", transactionId: CREDIT },
    { id: "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaa2", position: 2, count: 3, amount: 10000, status: "en_cours", plannedOn: "2026-12-07" },
    { id: "aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaa3", position: 3, count: 3, amount: 2139.88, status: "attente", plannedOn: "2026-12-14" },
  ],
};

function johnDesk(opened: string) {
  const bookings = DOSSIERS.map((row) => deskBooking(row));
  bookings.push(
    deskBooking(
      { ref: "0073", amount: 900, owner: OTHER, billing: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", travelers: ["Jonathan Amar"] },
      { customerId: OTHER, billingCustomerId: OTHER, payerKind: "company", companyId: null }
    )
  );
  bookings.push(
    deskBooking(DOSSIERS[0], {
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      reference: "TB-2026-0099",
      customerId: BENJAMIN,
      payerKind: "personal",
      billingCompanyId: null,
      amount: 400,
      travelers: ["Benjamin Salomon Amar"],
    })
  );
  return sharedCompanyDesk({
    openedCustomerId: opened,
    company: COMPANY_ROW,
    members: MEMBERS,
    links: LINKS,
    bookings,
    schedules: [SCHEDULE],
    wallet: [
      {
        id: CREDIT,
        booking_id: null,
        customer_id: JONATHAN,
        payer_kind: "company",
        external_id: `sepa-tranche:${TRANCHE_1}`,
        direction: "credit",
        status: "posted",
        currency: "EUR",
        amount: 10000,
        label: "Prélèvement SEPA",
        occurred_on: "2026-11-30",
      },
    ],
    grouped: [{ bookingId: bookingId("0317"), number: "FG-2026-0003", removed: false }],
  });
}

test("JOHN DALIA : les deux admins voient les 9 dossiers, pas le compte hors société", () => {
  const fromBenjamin = johnDesk(BENJAMIN);
  const fromJonathan = johnDesk(JONATHAN);
  assert.ok(fromBenjamin);
  assert.ok(fromJonathan);
  const refs = fromBenjamin.dossiers.map((row) => row.reference);
  assert.deepEqual(refs, [
    "TB-2026-0143",
    "TB-2026-0144",
    "TB-2026-0145",
    "TB-2026-0146",
    "TB-2026-0151",
    "TB-2026-0272",
    "TB-2026-0282",
    "TB-2026-0317",
    "TB-2026-0318",
  ]);
  assert.deepEqual(
    fromJonathan.dossiers.map((row) => row.reference),
    refs
  );
  assert.equal(refs.includes("TB-2026-0073"), false);
  assert.equal(refs.includes("TB-2026-0099"), false);
  assert.equal(fromBenjamin.total, 23139.52);
  assert.equal(fromBenjamin.deduction, 22139.88);
  assert.equal(fromBenjamin.reste, 999.64);
  assert.equal(fromBenjamin.wallet.length, 0);
  assert.equal(fromBenjamin.tranches.length, 3);
  assert.match(fromBenjamin.tranches[2]?.label || "", /À venir/);
  assert.match(fromBenjamin.tranches[0]?.label || "", /Encaissée/);
  assert.match(fromBenjamin.tranches[1]?.label || "", /En cours/);
  const trip143 = fromBenjamin.dossiers.find((row) => row.reference.endsWith("0143"));
  const trip144 = fromBenjamin.dossiers.find((row) => row.reference.endsWith("0144"));
  assert.equal(trip143?.compte, "Jonathan David Amar");
  assert.deepEqual(trip143?.voyageurs, ["Voyageur 0143"]);
  assert.deepEqual(trip144?.voyageurs, ["Voyageur 0144"]);
  assert.notEqual(trip143?.voyageurs[0], trip144?.voyageurs[0]);
  assert.equal(fromBenjamin.dossiers.find((row) => row.reference.endsWith("0272"))?.compte, "Benjamin Salomon Amar");
  const hidden = fromBenjamin.dossiers.find((row) => row.reference.endsWith("0317"));
  assert.equal(hidden?.dejaFacture, true);
  assert.equal(hidden?.facture, "FG-2026-0003");
  assert.equal(fromBenjamin.dossiers.filter((row) => row.dejaFacture).length, 1);
  assert.deepEqual(sharedCompanyBillTo(COMPANY_ROW).lines.slice(0, 4), [
    "JOHN DALIA",
    "11bis rue de la Planche",
    "75007 Paris",
    "France",
  ]);
  assert.equal(fromBenjamin.billTo.includes("john@johndalia.com"), true);
  assert.equal(johnDesk(OTHER), null);
});

test("le payeur commun est la société partagée, pas la fiche société", () => {
  const rows = DOSSIERS.map((row) => selectionRow(deskBooking(row)));
  const scope = {
    companyId: COMPANY,
    billingToShared: new Map([
      [BILL_B, COMPANY],
      [BILL_J, COMPANY],
    ]),
    activeMemberIds: new Set([BENJAMIN, JONATHAN]),
  };
  assert.equal(samePayer(rows, scope), true);
  assert.equal(samePayer([rows[0], rows[4]]), false);
  assert.equal(groupedBookingRefusal(rows[4], BENJAMIN, scope), null);
  assert.match(groupedBookingRefusal(rows[4], BENJAMIN) || "", /n’est pas sur cette fiche/);
  const outsider = selectionRow(
    deskBooking(
      { ref: "0073", amount: 900, owner: OTHER, billing: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", travelers: [] },
      { customerId: OTHER, billingCustomerId: OTHER }
    )
  );
  assert.match(groupedBookingRefusal(outsider, BENJAMIN, scope) || "", /n’est pas sur cette fiche/);
  assert.equal(assertGroupedSelection(rows, BENJAMIN, scope), null);
  assert.match(assertGroupedSelection([...rows, outsider], BENJAMIN, scope) || "", /n’est pas sur cette fiche/);
});

test("la pro forma déduit les trois tranches, pas seulement l’encaissé", () => {
  const desk = johnDesk(BENJAMIN);
  assert.ok(desk);
  const doc = groupedInvoiceDocument({
    number: "FG-2026-0011",
    billTo: desk.billTo,
    payerLabel: desk.label,
    sections: desk.dossiers.map((row) => ({
      bookingId: row.id,
      reference: row.reference,
      destination: row.title,
      dates: row.dates,
      travelers: row.voyageurs,
      commission: false,
      lines: [{ label: "Séjour", amount: row.amount }],
      payments: [],
    })),
    schedulePayments: desk.schedulePayments,
    walletCredits: desk.wallet,
    now: new Date("2026-12-09T10:00:00.000Z"),
  });
  assert.equal(doc.payerLabel, "JOHN DALIA");
  assert.equal(doc.total, 23139.52);
  assert.equal(doc.schedulePayments.reduce((sum, row) => sum + row.amount, 0), 22139.88);
  assert.equal(doc.paid, 22139.88);
  assert.equal(doc.balance, 999.64);
  assert.equal(doc.walletPayments.length, 0);
  assert.match(doc.clientText, /11bis rue de la Planche/);
  assert.match(doc.clientText, /À venir/);
});

test("un client sans société partagée reste sur sa fiche", () => {
  const own = selectionRow(deskBooking(DOSSIERS[0]));
  const otherCompany = selectionRow(
    deskBooking(DOSSIERS[4], { customerId: BENJAMIN, billingCustomerId: BENJAMIN })
  );
  assert.equal(samePayer([own, { ...own, id: bookingId("0151"), reference: "TB-2026-0151" }]), true);
  assert.equal(samePayer([own, otherCompany]), false);
  assert.match(assertGroupedSelection([own, otherCompany], BENJAMIN) || "", /même entité/);
  assert.match(groupedBookingRefusal(selectionRow(deskBooking(DOSSIERS[4])), BENJAMIN) || "", /n’est pas sur cette fiche/);
});

function johnContext(reference: string, companyId: string): Mb3mInvoiceContext {
  return {
    bookingId: bookingId(reference.slice(-4)),
    reference,
    title: reference,
    currency: "EUR",
    amount: 100,
    dateStart: "2026-06-01",
    dateEnd: "2026-06-04",
    destination: "Paris",
    destinationIso: "FR",
    payerKind: "company",
    customerId: companyId === BILL_B ? BENJAMIN : JONATHAN,
    person: null,
    company: {
      id: companyId,
      name: "Fiche admin",
      email: "autre@example.com",
      countryCode: "FR",
      address: {
        name: "Fiche admin",
        line1: "1 rue ailleurs",
        postalCode: "75001",
        city: "Paris",
        countryCode: "FR",
      },
      sharedCompanyId: COMPANY,
      anchorBillingCompanyId: companyId,
    },
    travelers: [],
    visibleToClient: false,
    configured: true,
    lines: [
      {
        transactionId: `tx-${reference}`,
        label: "Hôtel",
        amount: 100,
        activityId: 7,
        margin: 10,
        providerId: null,
        note: null,
      },
    ],
    hadExpenses: true,
  };
}

test("MB3M crée un seul client au nom de la société, et ne remplace pas une pièce lettrée", async () => {
  assert.equal(GROUPED_INVOICE_MB3M_CALLS.some((call) => /supplier|fournisseur/i.test(call)), false);
  assert.equal(GROUPED_INVOICE_MB3M_CALLS.includes("CustomerService/Save"), true);
  const drafts: { name: string; email?: string; line: string; postal: string; city: string }[] = [];
  const base = (): GroupedMb3mDeps => ({
    linkedCompany: async () => {
      throw new Error("lien de fiche");
    },
    linkedSharedCompany: async () => null,
    findCompanies: async () => [],
    saveCompany: async (draft) => {
      drafts.push({
        name: draft.name,
        email: draft.email,
        line: draft.address.line1,
        postal: draft.address.postalCode,
        city: draft.address.city,
      });
      return { uid: "uid-john", partnerId: "JOHN" };
    },
    savePerson: async () => {
      throw new Error("personne");
    },
    rememberSharedCompany: async (input) => {
      assert.equal(input.sharedCompanyId, COMPANY);
      assert.equal(input.billingCompanyId, BILL_B);
    },
    saveFolder: async (input) => ({ id: input.id || "22-1", uid: "dossier" }),
    addInvoice: async () => ({ number: "8801", uid: "piece" }),
    findPiece: async () => "missing",
    readLettrage: async () => ({ lettered: false, amount: null, balance: null, seen: true }),
    cancelInvoice: async () => undefined,
    agencyUid: async () => null,
  });
  const previous = { pieceNumber: null, folderId: null, customerUid: null };
  const contexts = [johnContext("TB-2026-0272", BILL_B), johnContext("TB-2026-0143", BILL_J)];
  contexts[0].company = {
    ...contexts[0].company!,
    name: "JOHN DALIA",
    commercialName: "JOHN DALIA",
    email: "john@johndalia.com",
    address: {
      name: "JOHN DALIA",
      line1: "11bis rue de la Planche",
      postalCode: "75007",
      city: "Paris",
      countryCode: "FR",
    },
  };
  contexts[1].company = { ...contexts[0].company!, id: BILL_J, anchorBillingCompanyId: BILL_J };
  delete process.env.VERCEL_ENV;
  process.env.MB3M_API_USER = "agent@partner";
  process.env.MB3M_API_PASSWORD = "secret-value";
  const created = await emitGroupedMb3mPiece(
    { customerId: BENJAMIN, invoiceId: "22222222-2222-4222-8222-222222222222", number: "FG-2026-0011", contexts, previous },
    base()
  );
  assert.equal(created.number, "8801");
  assert.equal(created.customerUid, "uid-john");
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.name, "JOHN DALIA");
  assert.equal(drafts[0]?.email, "john@johndalia.com");
  assert.equal(drafts[0]?.line, "11bis rue de la Planche");
  assert.equal(drafts[0]?.postal, "75007");
  assert.equal(drafts[0]?.city, "Paris");

  const again = await emitGroupedMb3mPiece(
    { customerId: JONATHAN, invoiceId: "22222222-2222-4222-8222-222222222222", number: "FG-2026-0011", contexts, previous },
    { ...base(), linkedSharedCompany: async () => ({ uid: "uid-john", partnerId: "JOHN" }), saveCompany: async () => {
      throw new Error("second client");
    } }
  );
  assert.equal(again.customerUid, "uid-john");
  assert.equal(drafts.length, 1);

  const lettered = await emitGroupedMb3mPiece(
    {
      customerId: BENJAMIN,
      invoiceId: "22222222-2222-4222-8222-222222222222",
      number: "FG-2026-0011",
      contexts,
      previous: { pieceNumber: "4542", folderId: "22-1", customerUid: "uid-john" },
    },
    {
      ...base(),
      findPiece: async () => "open",
      readLettrage: async () => ({ lettered: true, amount: 23139.52, balance: 999.64, seen: true }),
      saveCompany: async () => {
        throw new Error("remplacement");
      },
      addInvoice: async () => {
        throw new Error("remplacement");
      },
    }
  );
  assert.equal(lettered.statut, "bloque_lettrage");
  assert.equal(lettered.replaced, false);
  assert.equal(lettered.number, "4542");
  assert.match(lettered.avertissement || "", /pas remplacée/);
  assert.equal(drafts.length, 1);
});

const COLLECTED = "b16b67ea-1111-4111-8111-111111111111";
const LEDGER = 25146.31;

test("la tranche encaissée n’est pas déduite deux fois quand transaction_id vient du chargement", async () => {
  const scheduleId = "ccccccc1-cccc-4ccc-8ccc-ccccccccccc1";
  const selects: string[] = [];
  function chain(table: string) {
    const api = {
      select(columns: string) {
        selects.push(`${table} ${columns}`);
        return api;
      },
      eq() {
        return api;
      },
      in() {
        return api;
      },
      then(resolve: (value: { data: unknown[]; error: null }) => unknown, reject?: (reason: unknown) => unknown) {
        const data =
          table === "crm_sepa_tranches"
            ? [
                {
                  id: "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
                  schedule_id: scheduleId,
                  position: 1,
                  total_count: 3,
                  amount: 10000,
                  planned_on: "2026-11-30",
                  status: "encaissee",
                  transaction_id: COLLECTED,
                },
                {
                  id: "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
                  schedule_id: scheduleId,
                  position: 2,
                  total_count: 3,
                  amount: 10000,
                  planned_on: "2026-12-07",
                  status: "en_cours",
                  transaction_id: null,
                },
                {
                  id: "aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
                  schedule_id: scheduleId,
                  position: 3,
                  total_count: 3,
                  amount: 2139.88,
                  planned_on: "2026-12-14",
                  status: "attente",
                  transaction_id: null,
                },
              ]
            : [
                {
                  id: scheduleId,
                  customer_id: JONATHAN,
                  company_id: null,
                  payer_kind: "company",
                  status: "active",
                },
              ];
        return Promise.resolve({ data, error: null as null }).then(resolve, reject);
      },
    };
    return api;
  }
  const loaded = await loadSchedules({ from: (table: string) => chain(table) } as never, COMPANY, [JONATHAN]);
  assert.match(selects.join("\n"), /transaction_id/);
  assert.equal(loaded[0]?.tranches.find((row) => row.position === 1)?.transactionId, COLLECTED);
  const desk = sharedCompanyDesk({
    openedCustomerId: BENJAMIN,
    company: { ...COMPANY_ROW, email: null },
    members: MEMBERS,
    links: LINKS,
    bookings: [
      deskBooking(
        { ref: "0272", amount: LEDGER, owner: BENJAMIN, billing: BILL_B, travelers: ["Benjamin Salomon Amar"] },
        { amount: LEDGER }
      ),
    ],
    schedules: loaded,
    wallet: [
      {
        id: COLLECTED,
        booking_id: null,
        customer_id: JONATHAN,
        payer_kind: "company",
        external_id: "pi_collected",
        direction: "credit",
        status: "posted",
        currency: "EUR",
        amount: 10000,
        label: "Prélèvement SEPA",
        occurred_on: "2026-11-30",
      },
    ],
  });
  assert.ok(desk);
  assert.equal(desk.total, LEDGER);
  assert.equal(desk.deduction, 22139.88);
  assert.equal(desk.reste, 3006.43);
  assert.equal(desk.wallet.length, 0);
  const doc = groupedInvoiceDocument({
    number: "FG-2026-0012",
    billTo: desk.billTo,
    payerLabel: desk.label,
    sections: [
      {
        bookingId: bookingId("0272"),
        reference: "TB-2026-0272",
        destination: "Séjour",
        dates: "",
        travelers: [],
        commission: false,
        lines: [{ label: "Séjour", amount: LEDGER }],
        payments: [],
      },
    ],
    schedulePayments: desk.schedulePayments,
    walletCredits: desk.wallet,
  });
  assert.equal(doc.total, 25146.31);
  assert.equal(doc.paid, 22139.88);
  assert.equal(doc.balance, 3006.43);
  assert.equal(doc.walletPayments.length, 0);
});

test("l’e-mail de la société est stable, puis celui de la fiche liée la plus ancienne", () => {
  const links = [
    {
      id: BILL_B,
      customerId: BENJAMIN,
      sharedCompanyId: COMPANY,
      email: "ben@johndalia.com",
      createdAt: "2026-03-01T00:00:00.000Z",
    },
    {
      id: BILL_J,
      customerId: JONATHAN,
      sharedCompanyId: COMPANY,
      email: "john@johndalia.com",
      createdAt: "2026-01-15T00:00:00.000Z",
    },
  ];
  assert.equal(sharedCompanyEmail(links, COMPANY, "factures@johndalia.com"), "factures@johndalia.com");
  assert.equal(sharedCompanyEmail(links, COMPANY, "  "), "john@johndalia.com");
  assert.equal(sharedCompanyEmail(links, COMPANY, null), "john@johndalia.com");
  const fromBenjamin = sharedCompanyDesk({
    openedCustomerId: BENJAMIN,
    company: { ...COMPANY_ROW, email: null },
    members: MEMBERS,
    links,
    bookings: [deskBooking(DOSSIERS[0]), deskBooking(DOSSIERS[4])],
    schedules: [],
    wallet: [],
  });
  const fromJonathan = sharedCompanyDesk({
    openedCustomerId: JONATHAN,
    company: { ...COMPANY_ROW, email: null },
    members: MEMBERS,
    links,
    bookings: [deskBooking(DOSSIERS[0]), deskBooking(DOSSIERS[4])],
    schedules: [],
    wallet: [],
  });
  assert.equal(fromBenjamin?.billTo.includes("john@johndalia.com"), true);
  assert.equal(fromBenjamin?.billTo.includes("ben@johndalia.com"), false);
  assert.deepEqual(fromBenjamin?.billTo, fromJonathan?.billTo);
});

test("le montant affiché suit les débits postés, et retombe sur le total du dossier sans ligne", () => {
  const booking = bookingId("0272");
  const stay: SaleLedgerRow = {
    id: "d-stay",
    booking_id: booking,
    direction: "debit",
    kind: "booking",
    status: "posted",
    currency: "EUR",
    amount: 23139.52,
    label: "Séjour",
    external_id: `booking:${booking}:item:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
  };
  const fees: SaleLedgerRow = {
    id: "d-fee",
    booking_id: booking,
    direction: "debit",
    kind: "adjustment",
    status: "posted",
    currency: "EUR",
    amount: 2006.79,
    label: "Frais",
    external_id: `booking:${booking}:agency-commission`,
  };
  assert.equal(postedGroupedAmount(booking, [stay, fees], 23139.52), 25146.31);
  assert.equal(postedGroupedAmount(bookingId("0318"), [], 648.59), 648.59);
  const source = readFileSync(new URL("./grouped-invoice-run.ts", import.meta.url), "utf8");
  assert.match(source, /postedGroupedAmount\(booking\.id/);
});

test("une fiche société non liée à la société partagée n’y rattache pas le dossier", () => {
  const scope = {
    companyId: COMPANY,
    billingToShared: new Map([[BILL_B, COMPANY]]),
    activeMemberIds: new Set([BENJAMIN, JONATHAN]),
  };
  const other = "99999999-9999-4999-8999-999999999999";
  assert.equal(
    sharedPayerId(
      {
        company_id: null,
        billing_company_id: other,
        payer_kind: "company",
        customer_id: JONATHAN,
        billing_customer_id: JONATHAN,
      },
      scope
    ),
    null
  );
  assert.equal(
    sharedPayerId(
      {
        company_id: null,
        billing_company_id: null,
        payer_kind: "company",
        customer_id: JONATHAN,
        billing_customer_id: JONATHAN,
      },
      scope
    ),
    COMPANY
  );
  assert.equal(
    sharedPayerId(
      {
        company_id: null,
        billing_company_id: BILL_B,
        payer_kind: "company",
        customer_id: BENJAMIN,
        billing_customer_id: BENJAMIN,
      },
      scope
    ),
    COMPANY
  );
});

const NILOS = "43a19fc1-36ba-4814-87d1-38f507192514";
const RAPHAEL = "30c1eaff-a968-4e1e-9387-05450e90e024";
const EYTAN = "f41a588d-4c27-48fc-9506-0b24c2daffeb";
const BILL_R = "ee270a86-c679-47c6-bb37-33f8e65fd45a";
const BILL_E = "34301497-a484-42d2-a198-2e7c62cc610b";

const NILOS_COMPANY = {
  id: NILOS,
  legalName: "Nilos Financial Services Ltd.",
  addressLine: null,
  postalCode: null,
  city: null,
  country: null,
  email: null,
  siret: null,
  vatNumber: null,
};

const NILOS_MEMBERS = [
  { customerId: RAPHAEL, companyId: NILOS, role: "co_admin", active: true, name: "Raphael Haim Fettaya" },
  { customerId: EYTAN, companyId: NILOS, role: "co_admin", active: true, name: "Eytan Messika" },
];

const NILOS_LINKS = [
  {
    id: BILL_R,
    customerId: RAPHAEL,
    sharedCompanyId: NILOS,
    email: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    addressLine: "HaArbaa 18",
    postalCode: "6100000",
    city: "Tel Aviv",
    country: "IL",
  },
  {
    id: BILL_E,
    customerId: EYTAN,
    sharedCompanyId: NILOS,
    email: null,
    createdAt: "2026-01-02T00:00:00.000Z",
    addressLine: "HaArbaa 18",
    postalCode: "6100000",
    city: "Tel Aviv",
    country: "IL",
  },
];

function nilosBooking(
  ref: string,
  amount: number,
  owner: string,
  billing: string,
  patch: Partial<SharedDeskBooking> = {}
): SharedDeskBooking {
  return {
    id: `00000000-0000-4000-8000-${ref.padStart(12, "0")}`,
    reference: `TB-2026-${ref}`,
    title: `Séjour ${ref}`,
    dates: "",
    customerId: owner,
    billingCustomerId: owner,
    payerKind: "company",
    billingCompanyId: billing,
    companyId: NILOS,
    amount,
    currency: "EUR",
    status: "confirmed",
    archived: false,
    travelers: [owner === RAPHAEL ? "Raphael Haim Fettaya" : "Eytan Messika"],
    ...patch,
  };
}

test("Nilos : tous les dossiers cochés, le reste est l’encours 1 889,71 €", () => {
  const bookings = [
    nilosBooking("0077", 1527.09, RAPHAEL, BILL_R),
    nilosBooking("0079", 4986.86, EYTAN, BILL_E),
    nilosBooking("0087", 372, EYTAN, BILL_E),
    nilosBooking("0211", 3909.63, RAPHAEL, BILL_R),
    nilosBooking("0212", 2415.03, RAPHAEL, BILL_R),
    nilosBooking("0078", 0, RAPHAEL, BILL_R, { archived: true, status: "draft" }),
    nilosBooking("0394", 0, EYTAN, BILL_E, { status: "draft" }),
    nilosBooking("0099", 120, RAPHAEL, BILL_R, {
      payerKind: "personal",
      billingCompanyId: null,
      companyId: null,
    }),
  ];
  const desk = companyInvoiceDesk({
    company: NILOS_COMPANY,
    members: NILOS_MEMBERS,
    links: NILOS_LINKS,
    bookings,
    schedules: [],
    wallet: [
      {
        id: "b690a3e0-49d6-42c7-b8cb-c81b2ee3082a",
        booking_id: null,
        customer_id: RAPHAEL,
        company_id: NILOS,
        payer_kind: "company",
        direction: "credit",
        status: "posted",
        currency: "EUR",
        amount: 11320.9,
        label: "Virement Revolut Nilos Financial Services Ltd · compte société",
        occurred_on: "2026-11-30",
      },
    ],
  });
  assert.ok(desk);
  assert.deepEqual(
    desk.dossiers.map((row) => row.reference),
    ["TB-2026-0077", "TB-2026-0079", "TB-2026-0087", "TB-2026-0211", "TB-2026-0212"]
  );
  assert.equal(desk.dossiers.some((row) => row.reference === "TB-2026-0394"), false);
  assert.equal(desk.dossiers.some((row) => row.reference === "TB-2026-0099"), false);
  assert.equal(desk.dossiers.find((row) => row.reference === "TB-2026-0079")?.compte, "Eytan Messika");
  assert.equal(desk.dossiers.find((row) => row.reference === "TB-2026-0211")?.compte, "Raphael Haim Fettaya");
  assert.equal(desk.total, 13210.61);
  assert.equal(desk.wallet.length, 1);
  assert.equal(desk.deduction, 11320.9);
  assert.equal(desk.reste, 1889.71);
  assert.equal(desk.encours, 1889.71);
  assert.equal(desk.label, "Nilos Financial Services Ltd.");
  assert.equal(desk.billTo.includes("HaArbaa 18"), true);
  assert.equal(companyInvoiceOwner(NILOS_MEMBERS, NILOS), RAPHAEL);
  const filled = sharedCompanyBillingFallback(NILOS_COMPANY, NILOS_LINKS);
  assert.equal(filled.legalName, "Nilos Financial Services Ltd.");
  assert.equal(filled.city, "Tel Aviv");
  const doc = groupedInvoiceDocument({
    number: "FG-2026-0099",
    billTo: desk.billTo,
    payerLabel: desk.label,
    sections: desk.dossiers.map((row) => ({
      bookingId: row.id,
      reference: row.reference,
      destination: row.title,
      dates: row.dates,
      travelers: row.voyageurs,
      commission: false,
      lines: [{ label: "Séjour", amount: row.amount }],
      payments: [],
    })),
    walletCredits: desk.wallet,
    now: new Date("2026-12-29T10:00:00.000Z"),
  });
  assert.equal(doc.payerLabel, "Nilos Financial Services Ltd.");
  assert.equal(doc.total, 13210.61);
  assert.equal(doc.paid, 11320.9);
  assert.equal(doc.balance, 1889.71);
  assert.equal(doc.walletPayments.length, 1);
  assert.equal(doc.walletPayments[0]?.amount, 11320.9);
});

test("la page société porte le bouton Facture société", () => {
  const page = readFileSync(new URL("../../app/admin/societes/[id]/page.tsx", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../../components/admin/GroupedInvoicePanel.tsx", import.meta.url), "utf8");
  assert.match(page, /GroupedInvoicePanel/);
  assert.match(page, /companyId=\{account\.id\}/);
  assert.match(panel, /Facture société/);
  assert.match(panel, /facture-societe/);
  assert.match(panel, /Rien n’est envoyé/);
});
