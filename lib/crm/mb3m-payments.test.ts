import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatMoney } from "./money";
import { mb3mReglementNote } from "./mb3m-prep";
import {
  MB3M_PAYMENT_LOOKUP_HOLD,
  applyMb3mPaymentPlans,
  mb3mBilledCustomerKind,
  mb3mIsPaymentGap,
  mb3mPaymentGapMessage,
  mb3mCreditCustomerIds,
  mb3mMissingPaymentNumbers,
  mb3mPaymentsForPlan,
  mb3mWalletCreditRows,
  planMb3mGdsMatchings,
  planMb3mPayments,
  withoutPaymentGap,
  type Mb3mCredit,
  type Mb3mPlannedPayment,
} from "./mb3m-payments";

const BOOKING = "3fd284ef-30b6-4185-9903-dfb62c8779db";
const CREDIT_ID = "0173733f-95a6-4115-8e49-e81cb3e875c5";

function credit(patch: Partial<Mb3mCredit> = {}): Mb3mCredit {
  return {
    id: CREDIT_ID,
    bookingId: null,
    customerId: "e05d2e16-ccd8-47e1-bb2c-538cce26a633",
    billingCompanyId: null,
    amount: 2639.96,
    date: "2026-10-30",
    source: "revolut",
    label: "Virement Revolut",
    ...patch,
  };
}

function plan(
  input: Pick<Parameters<typeof planMb3mPayments>[0], "bookingId" | "invoiceNumber" | "invoiceAmount" | "credits"> &
    Partial<Omit<Parameters<typeof planMb3mPayments>[0], "bookingId" | "invoiceNumber" | "invoiceAmount" | "credits">>
) {
  return planMb3mPayments({ remote: [], remoteReady: true, links: [], otherOpenBookings: 0, ...input });
}

describe("plan des règlements MB3M", () => {
  it("prend un crédit sans dossier quand le séjour est le seul", () => {
    const [row] = plan({
      bookingId: BOOKING,
      invoiceNumber: "2152",
      invoiceAmount: 500,
      credits: [credit({ amount: 500 })],
    });
    assert.equal(row?.matched, 500);
    assert.equal(row?.attributeBooking, true);
    assert.equal(row?.existingNumber, null);
    assert.equal(row?.bank, "REVOLUT");
    assert.equal(row?.reference, `CRM ${CREDIT_ID}`);
  });

  it("lettre le minimum et ne pose le dossier que si le crédit tient", () => {
    const [row] = plan({
      bookingId: BOOKING,
      invoiceNumber: "2152",
      invoiceAmount: 2274.96,
      credits: [credit()],
    });
    assert.equal(row?.matched, 2274.96);
    assert.equal(row?.attributeBooking, false);
  });

  it("laisse un crédit ambigu quand un autre séjour est ouvert", () => {
    const rows = plan({
      bookingId: BOOKING,
      invoiceNumber: "2152",
      invoiceAmount: 2274.96,
      credits: [credit()],
      otherOpenBookings: 1,
    });
    assert.equal(rows.length, 0);
  });

  it("lettre le reste du règlement 2149 même si un autre séjour est ouvert", () => {
    const [row] = plan({
      bookingId: BOOKING,
      invoiceNumber: "2156",
      invoiceAmount: 561.19,
      credits: [credit({ amount: 5330.29, date: "2026-10-15" })],
      otherOpenBookings: 1,
      remote: [
        {
          number: "2149",
          reference: "OZB",
          amount: 5330.29,
          date: "2026-10-15",
          invoiceNumber: "2148",
          unmatched: 561.19,
        },
      ],
    });
    assert.equal(row?.existingNumber, "2149");
    assert.equal(row?.matched, 561.19);
    assert.equal(row?.alreadyMatched, false);
    assert.equal(row?.attributeBooking, false);
  });

  it("prend le crédit déjà posé sur ce séjour", () => {
    const [row] = plan({
      bookingId: BOOKING,
      invoiceNumber: "2152",
      invoiceAmount: 100,
      credits: [credit({ amount: 100, bookingId: BOOKING })],
      otherOpenBookings: 2,
    });
    assert.equal(row?.matched, 100);
    assert.equal(row?.attributeBooking, false);
  });

  it("ignore un crédit déjà lettré et ne réduit le reste qu’avec cette facture", () => {
    const rows = plan({
      bookingId: BOOKING,
      invoiceNumber: "2152",
      invoiceAmount: 2274.96,
      credits: [credit(), credit({ id: "autre", amount: 100, date: "2026-10-31" })],
      links: [
        { transactionId: CREDIT_ID, paymentNumber: "2153", invoiceNumber: "2152", matchedAmount: 0 },
        { transactionId: "ailleurs", paymentNumber: "2148", invoiceNumber: "1000", matchedAmount: 2274.96 },
      ],
    });
    assert.deepEqual(rows.map((row) => row.credit.id), ["autre"]);
    assert.equal(rows[0]?.matched, 100);
  });

  it("relettre sur la nouvelle pro forma le solde d’un règlement déjà envoyé", () => {
    const big = "6bf6dead-a7aa-4cbc-9ca1-2633e0af87cb";
    const small = "fa470272-d84a-4b0c-9d23-290f641be435";
    const rows = plan({
      bookingId: BOOKING,
      invoiceNumber: "2291",
      invoiceAmount: 2339.59,
      credits: [
        credit({ id: big, amount: 1886.67, date: "2026-10-06", source: "stripe", bookingId: null }),
        credit({ id: small, amount: 440.42, date: "2026-10-07", source: "stripe", bookingId: BOOKING }),
      ],
      links: [
        { transactionId: big, paymentNumber: "2289", invoiceNumber: "2288", matchedAmount: 337.69 },
        { transactionId: small, paymentNumber: "2292", invoiceNumber: "2291", matchedAmount: 440.42 },
      ],
      remote: [
        {
          number: "2289",
          reference: `CRM ${big}`,
          amount: 1886.67,
          date: "2026-10-06",
          invoiceNumber: "2288",
          unmatched: 1886.67,
        },
        {
          number: "2292",
          reference: `CRM ${small}`,
          amount: 440.42,
          date: "2026-10-07",
          invoiceNumber: "2291",
          unmatched: 0,
        },
      ],
    });
    const first = rows.find((row) => row.credit.id === big);
    assert.equal(first?.existingNumber, "2289");
    assert.equal(first?.matched, 1886.67);
    assert.equal(first?.alreadyMatched, false);
    assert.equal(first?.targetInvoice, null);
    assert.equal(rows.some((row) => row.credit.id === small), false);
    assert.equal(Math.round((2339.59 - 1886.67 - 440.42) * 100) / 100, 12.5);
  });

  it("ne recrée pas un règlement connu qui manque à la liste, et le dit", () => {
    const rows = plan({
      bookingId: BOOKING,
      invoiceNumber: "2291",
      invoiceAmount: 2339.59,
      credits: [credit({ amount: 1886.67, date: "2026-10-06", bookingId: BOOKING })],
      links: [{ transactionId: CREDIT_ID, paymentNumber: "2289", invoiceNumber: "2288", matchedAmount: 337.69 }],
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.existingNumber, "2289");
    assert.equal(rows[0]?.matched, 0);
    assert.equal(rows[0]?.alreadyMatched, true);
    assert.equal(rows[0]?.targetInvoice, null);
    assert.match(rows[0]?.notice || "", /2289/);
    assert.match(rows[0]?.notice || "", /Aucun second règlement/);
  });

  it("relit par son numéro un règlement absent de la liste du client", async () => {
    const calls: string[] = [];
    const completed = await mb3mPaymentsForPlan(
      [],
      [
        { paymentNumber: "2289" },
        { paymentNumber: "2289" },
        { paymentNumber: "2292" },
      ],
      async (number) => {
        calls.push(number);
        if (number !== "2289") return null;
        return {
          number: "2289",
          reference: "CRM",
          amount: 1886.67,
          date: "2026-10-06",
          invoiceNumber: "2288",
          unmatched: 1886.67,
        };
      }
    );
    assert.deepEqual(calls, ["2289", "2292"]);
    assert.deepEqual(completed.absent, ["2292"]);
    assert.deepEqual(mb3mMissingPaymentNumbers(completed.remote, [{ paymentNumber: "2289" }]), []);
    const rows = plan({
      bookingId: BOOKING,
      invoiceNumber: "2291",
      invoiceAmount: 2339.59,
      credits: [credit({ amount: 1886.67, date: "2026-10-06", bookingId: BOOKING })],
      links: [{ transactionId: CREDIT_ID, paymentNumber: "2289", invoiceNumber: "2288", matchedAmount: 337.69 }],
      remote: completed.remote,
    });
    assert.equal(rows[0]?.existingNumber, "2289");
    assert.equal(rows[0]?.matched, 1886.67);
    assert.equal(rows[0]?.alreadyMatched, false);
    assert.equal(rows[0]?.targetInvoice, null);
  });

  it("recrée les règlements quand les pièces connues sont barrées, sans doubler un règlement actif", () => {
    const big = "6bf6dead-a7aa-4cbc-9ca1-2633e0af87cb";
    const small = "fa470272-d84a-4b0c-9d23-290f641be435";
    const credits = [
      credit({ id: big, amount: 1886.67, date: "2026-10-06", source: "stripe", bookingId: BOOKING }),
      credit({ id: small, amount: 440.42, date: "2026-10-07", source: "stripe", bookingId: BOOKING }),
    ];
    const links = [
      { transactionId: big, paymentNumber: "2289", invoiceNumber: "2291", matchedAmount: 1886.67 },
      { transactionId: small, paymentNumber: "2292", invoiceNumber: "2291", matchedAmount: 440.42 },
    ];
    const barred = plan({
      bookingId: BOOKING,
      invoiceNumber: "2300",
      invoiceAmount: 2339.59,
      credits,
      links,
      remote: [
        { number: "2289", reference: `CRM ${big}`, amount: 1886.67, date: "2026-10-06", invoiceNumber: "2291", unmatched: 0, cancelled: true },
        { number: "2292", reference: `CRM ${small}`, amount: 440.42, date: "2026-10-07", invoiceNumber: "2291", unmatched: 0, cancelled: true },
      ],
    });
    assert.deepEqual(
      barred.map((row) => [row.credit.id, row.existingNumber, row.matched, row.alreadyMatched]),
      [
        [big, null, 1886.67, false],
        [small, null, 440.42, false],
      ]
    );
    const kept = plan({
      bookingId: BOOKING,
      invoiceNumber: "2300",
      invoiceAmount: 2339.59,
      credits: [credits[0]],
      links: [links[0]],
      remote: [
        { number: "2289", reference: "ancien", amount: 1886.67, date: "2026-10-06", invoiceNumber: "2291", unmatched: 0, cancelled: true },
        { number: "2400", reference: `CRM ${big}`, amount: 1886.67, date: "2026-10-06", invoiceNumber: null, unmatched: 1886.67 },
      ],
    });
    assert.equal(kept[0]?.existingNumber, "2400");
    assert.equal(kept[0]?.matched, 1886.67);
    assert.equal(kept[0]?.alreadyMatched, false);
  });

  it("crée les règlements Stripe quand les numéros gardés ne sont pas des règlements", () => {
    const big = "6bf6dead-a7aa-4cbc-9ca1-2633e0af87cb";
    const small = "fa470272-d84a-4b0c-9d23-290f641be435";
    const adjustment = "9895233f-585e-4835-9491-1bd2934120a4";
    const rows = plan({
      bookingId: BOOKING,
      invoiceNumber: "2297",
      invoiceAmount: 2327.09,
      credits: [
        credit({
          id: big,
          amount: 1886.67,
          date: "2026-10-06",
          source: "stripe",
          label: "Règlement Particulier · Apple Pay",
          bookingId: null,
        }),
        credit({
          id: small,
          amount: 440.42,
          date: "2026-10-07",
          source: "stripe",
          label: "Règlement Particulier · Apple Pay",
          bookingId: BOOKING,
        }),
        credit({
          id: adjustment,
          amount: 12.5,
          date: "2026-12-03",
          source: "manual",
          label: "Ajustement de la commission d’agence",
          bookingId: BOOKING,
        }),
      ],
      links: [
        { transactionId: big, paymentNumber: "2289", invoiceNumber: "2288", matchedAmount: 337.69 },
        { transactionId: small, paymentNumber: "2292", invoiceNumber: "2291", matchedAmount: 440.42 },
      ],
      absentPaymentNumbers: ["2289", "2292"],
    });
    assert.deepEqual(
      rows.map((row) => [row.credit.id, row.existingNumber, row.matched, row.mode, row.alreadyMatched]),
      [
        [big, null, 1886.67, "PaymentCard", false],
        [small, null, 440.42, "PaymentCard", false],
      ]
    );
    assert.equal(rows.some((row) => row.credit.id === adjustment), false);
    assert.equal(Math.round((2327.09 - 1886.67 - 440.42) * 100) / 100, 0);
  });

  it("reconnaît un règlement déjà saisi, par référence ou par jour et montant", () => {
    const byReference = plan({
      bookingId: BOOKING,
      invoiceNumber: "3000",
      invoiceAmount: 100,
      credits: [credit({ amount: 100 })],
      remote: [{ number: "2153", reference: `CRM ${CREDIT_ID}`, amount: 100, date: "2026-10-30", invoiceNumber: null, unmatched: 100 }],
    });
    assert.equal(byReference[0]?.existingNumber, "2153");
    assert.equal(byReference[0]?.alreadyMatched, false);
    const byAmount = plan({
      bookingId: BOOKING,
      invoiceNumber: "2152",
      invoiceAmount: 2274.96,
      credits: [credit()],
      remote: [{ number: "2153", reference: "Saisi à la main", amount: 2639.96, date: "2026-10-30", invoiceNumber: "2152", unmatched: 0 }],
    });
    assert.equal(byAmount[0]?.existingNumber, "2153");
    assert.equal(byAmount[0]?.alreadyMatched, true);
    assert.equal(byAmount[0]?.matched, 2274.96);
  });

  it("lettre le reste du 2149 même s’il est dans un autre dossier, et le nomme", () => {
    const [row] = plan({
      bookingId: BOOKING,
      invoiceNumber: "2157",
      invoiceAmount: 561.19,
      folderId: "01-0002007",
      credits: [credit({ amount: 5330.29, date: "2026-10-15" })],
      otherOpenBookings: 1,
      remote: [
        {
          number: "2149",
          reference: "OZB",
          amount: 5330.29,
          date: "2026-09-01",
          folderId: "01-0002000",
          invoiceNumber: "2148",
          unmatched: 561.19,
        },
        {
          number: "9000",
          reference: "",
          amount: 5330.29,
          date: "2026-10-15",
          folderId: "01-0002007",
          invoiceNumber: null,
          unmatched: 10,
        },
      ],
    });
    assert.equal(row?.existingNumber, "9000");
    assert.equal(row?.matched, 10);
    assert.match(row?.notice || "", /9000/);
    assert.match(row?.notice || "", /01-0002007/);
    const [other] = plan({
      bookingId: BOOKING,
      invoiceNumber: "2157",
      invoiceAmount: 561.19,
      folderId: "01-0002007",
      credits: [credit({ amount: 5330.29, date: "2026-10-15" })],
      otherOpenBookings: 1,
      remote: [
        {
          number: "2149",
          reference: "OZB",
          amount: 5330.29,
          date: "2026-10-15",
          folderId: "01-0002000",
          invoiceNumber: "2148",
          unmatched: 561.19,
        },
      ],
    });
    assert.equal(other?.existingNumber, "2149");
    assert.equal(other?.matched, 561.19);
    assert.equal(other?.alreadyMatched, false);
    assert.match(other?.notice || "", /2149/);
    assert.match(other?.notice || "", /01-0002000/);
    assert.match(other?.notice || "", /561,19/);
  });

  it("ne prend que le règlement déjà identifié pour ce crédit", () => {
    const [row] = plan({
      bookingId: BOOKING,
      invoiceNumber: "2157",
      invoiceAmount: 561.19,
      folderId: "01-0002007",
      credits: [credit({ amount: 5330.29, date: "2026-10-15" })],
      links: [{ transactionId: CREDIT_ID, paymentNumber: "2149", invoiceNumber: "2148", matchedAmount: 4769.1 }],
      remote: [
        {
          number: "9000",
          reference: "",
          amount: 5330.29,
          date: "2026-10-15",
          folderId: "01-0002007",
          invoiceNumber: null,
          unmatched: 561.19,
        },
        {
          number: "2149",
          reference: "OZB",
          amount: 5330.29,
          date: "2026-10-15",
          folderId: "01-0002000",
          invoiceNumber: "2148",
          unmatched: 561.19,
        },
      ],
    });
    assert.equal(row?.existingNumber, "2149");
    assert.equal(row?.matched, 561.19);
    assert.equal(row?.notice, null);
  });

  it("lettre le reste d’un règlement déjà pointé sur une autre facture", () => {
    const [row] = plan({
      bookingId: BOOKING,
      invoiceNumber: "2157",
      invoiceAmount: 561.19,
      credits: [credit({ amount: 5330.29, date: "2026-10-15" })],
      otherOpenBookings: 1,
      links: [{ transactionId: CREDIT_ID, paymentNumber: "2149", invoiceNumber: "2148", matchedAmount: 4769.1 }],
      remote: [
        {
          number: "2149",
          reference: "OZB",
          amount: 5330.29,
          date: "2026-10-15",
          invoiceNumber: "2148",
          unmatched: 561.19,
        },
      ],
    });
    assert.equal(row?.existingNumber, "2149");
    assert.equal(row?.matched, 561.19);
    assert.equal(row?.alreadyMatched, false);
  });

  it("dit qu’aucun règlement n’a été trouvé au lieu d’une liste vide", () => {
    const message = mb3mPaymentGapMessage("2157", 561.19);
    assert.match(message, /2157/);
    assert.match(message, /561,19/);
    assert.equal(mb3mIsPaymentGap(message), true);
    assert.equal(mb3mIsPaymentGap("Autre erreur"), false);
    assert.equal(withoutPaymentGap(`Déplacement impossible. ${message}`), "Déplacement impossible.");
  });

  it("lettre seulement le reste d’un règlement saisi à la main, sans le recréer", () => {
    const [row] = plan({
      bookingId: BOOKING,
      invoiceNumber: "3000",
      invoiceAmount: 2000,
      credits: [credit({ amount: 5330.29, date: "2026-09-12" })],
      remote: [
        {
          number: "2149",
          reference: "OZB",
          amount: 5330.29,
          date: "2026-09-12",
          invoiceNumber: "2148",
          unmatched: 561.19,
        },
      ],
    });
    assert.equal(row?.existingNumber, "2149");
    assert.equal(row?.matched, 561.19);
    assert.equal(row?.alreadyMatched, false);
    assert.equal(row?.attributeBooking, false);
  });

  it("ne relettre pas un règlement déjà posé sur une autre facture", () => {
    const [row] = plan({
      bookingId: BOOKING,
      invoiceNumber: "3000",
      invoiceAmount: 100,
      credits: [credit({ amount: 100 })],
      remote: [{ number: "2148", reference: "OZB", amount: 100, date: "2026-10-30", invoiceNumber: "2140", unmatched: 0 }],
    });
    assert.equal(row?.matched, 0);
    assert.equal(row?.lockedInvoice, "2140");
    assert.equal(row?.alreadyMatched, true);
  });

  it("n’envoie rien si la lecture des règlements échoue", () => {
    const [row] = plan({
      bookingId: BOOKING,
      invoiceNumber: "2152",
      invoiceAmount: 100,
      credits: [credit({ amount: 100 })],
      remoteReady: false,
    });
    assert.equal(row?.hold, MB3M_PAYMENT_LOOKUP_HOLD);
    const retry = plan({
      bookingId: BOOKING,
      invoiceNumber: "2152",
      invoiceAmount: 100,
      credits: [credit({ amount: 100 })],
      remoteReady: false,
      links: [{ transactionId: CREDIT_ID, paymentNumber: "2154", invoiceNumber: null, matchedAmount: 0 }],
    });
    assert.equal(retry[0]?.hold, null);
    assert.equal(retry[0]?.existingNumber, "2154");
  });

  it("prend les crédits de la société qui paie le collaborateur, pas ceux d’un autre dossier", () => {
    const ids = mb3mCreditCustomerIds({
      dossierCustomerId: "77b1ddfe-ac74-471a-a84a-5f841dae9837",
      billingCustomerId: "6aa27baa-644a-4ba8-94fe-e8283436969c",
      parties: [
        {
          id: "77b1ddfe-ac74-471a-a84a-5f841dae9837",
          companyRole: "member",
          billingParentId: "6aa27baa-644a-4ba8-94fe-e8283436969c",
        },
        {
          id: "6aa27baa-644a-4ba8-94fe-e8283436969c",
          companyRole: "admin",
          billingParentId: null,
        },
        {
          id: "colleague",
          companyRole: "member",
          billingParentId: "6aa27baa-644a-4ba8-94fe-e8283436969c",
        },
      ],
    });
    assert.deepEqual(ids.sort(), [
      "6aa27baa-644a-4ba8-94fe-e8283436969c",
      "77b1ddfe-ac74-471a-a84a-5f841dae9837",
      "colleague",
    ]);
    const rows = plan({
      bookingId: BOOKING,
      invoiceNumber: "2157",
      invoiceAmount: 561.19,
      folderId: "01-0002007",
      otherOpenBookings: 1,
      credits: [
        credit({
          id: "c47f41ef-f8fe-4072-b610-1640aacf0dd2",
          amount: 5330.29,
          date: "2026-10-15",
          customerId: "6aa27baa-644a-4ba8-94fe-e8283436969c",
        }),
        credit({ id: "autre-dossier", amount: 100, bookingId: "11111111-2222-4333-8444-555555555555", date: "2026-10-01" }),
      ],
      remote: [
        {
          number: "2149",
          reference: "OZB",
          amount: 5330.29,
          date: "2026-10-15",
          folderId: "01-0002000",
          invoiceNumber: "2148",
          unmatched: 561.19,
        },
      ],
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.credit.id, "c47f41ef-f8fe-4072-b610-1640aacf0dd2");
    assert.equal(rows[0]?.existingNumber, "2149");
    assert.equal(rows[0]?.matched, 561.19);
    assert.equal(rows[0]?.alreadyMatched, false);
  });

  it("donne le virement Beelynq à la facture 2203 et le refuse à Lynq", () => {
    const label =
      "Virement Revolut Beelynq L.l.c. — Pagese e fatures N:002203 -Business traveling Kim Atias";
    const beelynq = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const lynq = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const taken = plan({
      bookingId: BOOKING,
      invoiceNumber: "2203",
      invoiceAmount: 2767.61,
      credits: [credit({ amount: 2767.61, label })],
      otherOpenBookings: 1,
      folderCompanyId: beelynq,
      folderCompanyName: "BEELYNQ LLC",
      peers: [{ invoiceNumbers: ["2147"], billingCompanyId: lynq, companyName: "LYNQ CONSULTING" }],
    });
    assert.equal(taken.length, 1);
    assert.equal(taken[0]?.matched, 2767.61);
    assert.equal(taken[0]?.attributeBooking, true);
    assert.equal(taken[0]?.existingNumber, null);
    const refused = plan({
      bookingId: "autre-sejour",
      invoiceNumber: "2147",
      invoiceAmount: 2767.61,
      credits: [credit({ amount: 2767.61, label })],
      otherOpenBookings: 1,
      folderCompanyId: lynq,
      folderCompanyName: "LYNQ CONSULTING",
      peers: [{ invoiceNumbers: ["2203"], billingCompanyId: beelynq, companyName: "BEELYNQ LLC" }],
    });
    assert.equal(refused.length, 0);
  });

  it("prend un crédit au numéro de facture seul, ou à la société seule", () => {
    const beelynq = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const lynq = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const byNumber = plan({
      bookingId: BOOKING,
      invoiceNumber: "2203",
      invoiceAmount: 100,
      credits: [credit({ amount: 100, label: "Encaissement 002203" })],
      otherOpenBookings: 1,
      folderCompanyId: beelynq,
      folderCompanyName: "BEELYNQ LLC",
      peers: [{ invoiceNumbers: ["2147"], billingCompanyId: lynq, companyName: "LYNQ CONSULTING" }],
    });
    assert.equal(byNumber[0]?.matched, 100);
    const byCompany = plan({
      bookingId: BOOKING,
      invoiceNumber: "2203",
      invoiceAmount: 400,
      credits: [credit({ amount: 400, label: "Virement Revolut Beelynq L.l.c.", billingCompanyId: null })],
      otherOpenBookings: 1,
      folderCompanyId: beelynq,
      folderCompanyName: "BEELYNQ LLC",
      peers: [{ invoiceNumbers: ["2147"], billingCompanyId: lynq, companyName: "LYNQ CONSULTING" }],
    });
    assert.equal(byCompany[0]?.matched, 400);
    const posted = plan({
      bookingId: BOOKING,
      invoiceNumber: "2203",
      invoiceAmount: 400,
      credits: [credit({ amount: 400, label: "Virement reçu", billingCompanyId: beelynq })],
      otherOpenBookings: 1,
      folderCompanyId: beelynq,
      folderCompanyName: "BEELYNQ LLC",
      peers: [{ invoiceNumbers: ["2147"], billingCompanyId: lynq, companyName: "LYNQ CONSULTING" }],
    });
    assert.equal(posted[0]?.matched, 400);
    const otherCompany = plan({
      bookingId: "autre-sejour",
      invoiceNumber: "2147",
      invoiceAmount: 400,
      credits: [credit({ amount: 400, label: "Virement Revolut Beelynq L.l.c." })],
      otherOpenBookings: 1,
      folderCompanyId: lynq,
      folderCompanyName: "LYNQ CONSULTING",
      peers: [{ invoiceNumbers: ["2203"], billingCompanyId: beelynq, companyName: "BEELYNQ LLC" }],
    });
    assert.equal(otherCompany.length, 0);
  });

  it("ignore les faux numéros et une société partagée", () => {
    const beelynq = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const lynq = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const peers = [{ invoiceNumbers: ["2147"], billingCompanyId: lynq, companyName: "LYNQ CONSULTING" }];
    for (const label of ["22030", "ref 220", "AB2203", "2203B", "2203,50", "départ 22/03/2026", "Virement 2203"]) {
      const rows = plan({
        bookingId: BOOKING,
        invoiceNumber: "2203",
        invoiceAmount: 2203,
        credits: [credit({ amount: 2203, label })],
        otherOpenBookings: 1,
        folderCompanyId: beelynq,
        folderCompanyName: "BEELYNQ LLC",
        peers,
      });
      assert.equal(rows.length, 0, label);
    }
    const shared = plan({
      bookingId: BOOKING,
      invoiceNumber: "2203",
      invoiceAmount: 400,
      credits: [credit({ amount: 400, label: "Virement Beelynq LLC", billingCompanyId: beelynq })],
      otherOpenBookings: 1,
      folderCompanyId: beelynq,
      folderCompanyName: "BEELYNQ LLC",
      peers: [{ invoiceNumbers: ["2147"], billingCompanyId: beelynq, companyName: "Beelynq L.l.c." }],
    });
    assert.equal(shared.length, 0);
  });

  it("sans liste des autres séjours, laisse le crédit de côté", () => {
    const rows = plan({
      bookingId: BOOKING,
      invoiceNumber: "2203",
      invoiceAmount: 2767.61,
      credits: [
        credit({
          amount: 2767.61,
          label: "Virement Revolut Beelynq L.l.c. — Pagese e fatures N:002203 -Business traveling Kim Atias",
        }),
      ],
      otherOpenBookings: 1,
    });
    assert.equal(rows.length, 0);
  });

  it("ne reprend ni un crédit d’un autre dossier, ni un règlement déjà envoyé", () => {
    const beelynq = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const lynq = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const label = "N:002203";
    const elsewhere = plan({
      bookingId: BOOKING,
      invoiceNumber: "2203",
      invoiceAmount: 100,
      credits: [credit({ amount: 100, label, bookingId: "11111111-2222-4333-8444-555555555555" })],
      otherOpenBookings: 1,
      folderCompanyId: beelynq,
      folderCompanyName: "BEELYNQ LLC",
      peers: [{ invoiceNumbers: ["2147"], billingCompanyId: lynq, companyName: "LYNQ CONSULTING" }],
    });
    assert.equal(elsewhere.length, 0);
    const sent = plan({
      bookingId: BOOKING,
      invoiceNumber: "2203",
      invoiceAmount: 2767.61,
      credits: [credit({ amount: 2767.61, label: `Virement ${label}` })],
      otherOpenBookings: 1,
      folderCompanyId: beelynq,
      folderCompanyName: "BEELYNQ LLC",
      peers: [{ invoiceNumbers: ["2147"], billingCompanyId: lynq, companyName: "LYNQ CONSULTING" }],
      links: [{ transactionId: CREDIT_ID, paymentNumber: "8801", invoiceNumber: "2203", matchedAmount: 2767.61 }],
    });
    assert.equal(sent.length, 0);
  });

  it("garde un crédit sans société sur un séjour société", () => {
    const rows = mb3mWalletCreditRows("f9e5b60d-8731-40fb-bb62-d8bdb6dfc658", [
      {
        id: CREDIT_ID,
        booking_id: null,
        customer_id: "e05d2e16-ccd8-47e1-bb2c-538cce26a633",
        billing_company_id: null,
        amount: 2639.96,
        occurred_on: "2026-10-30",
        source: "revolut",
        label: "Virement",
        status: "posted",
        direction: "credit",
        currency: "EUR",
      },
      {
        id: "autre-societe",
        booking_id: null,
        customer_id: "e05d2e16-ccd8-47e1-bb2c-538cce26a633",
        billing_company_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        amount: 10,
        occurred_on: "2026-10-30",
        source: "revolut",
        label: "Autre",
        status: "posted",
        direction: "credit",
        currency: "EUR",
      },
    ]);
    assert.deepEqual(rows.map((row) => row.id), [CREDIT_ID]);
  });
});

describe("lettrage Amadeus après la facture CRM", () => {
  it("lettre d’abord la facture CRM, puis le reste sur la facture GDS", () => {
    const credits = [credit({ amount: 300 })];
    const primary = plan({
      bookingId: BOOKING,
      invoiceNumber: "2152",
      invoiceAmount: 100,
      credits,
    });
    const extra = planMb3mGdsMatchings({
      bookingId: BOOKING,
      crmInvoiceNumber: "2152",
      credits,
      primary,
      links: [],
      gdsInvoices: [
        { number: "3001", amount: 250 },
        { number: "3002", amount: 80 },
      ],
      otherOpenBookings: 0,
    });
    assert.equal(primary[0]?.matched, 100);
    assert.equal(primary[0]?.targetInvoice, null);
    assert.deepEqual(
      extra.map((row) => [row.targetInvoice, row.matched, row.existingNumber]),
      [
        ["3001", 200, null],
      ]
    );
  });

  it("lettre le reste sur Amadeus quand le crédit cite la facture du séjour", () => {
    const credits = [credit({ amount: 300, label: "N:002203" })];
    const peers = [{ invoiceNumbers: ["2147"], billingCompanyId: "societe-b", companyName: "Autre SAS" }];
    const primary = plan({
      bookingId: BOOKING,
      invoiceNumber: "2203",
      invoiceAmount: 100,
      credits,
      otherOpenBookings: 1,
      folderCompanyId: "societe-a",
      folderCompanyName: "BEELYNQ LLC",
      peers,
    });
    const extra = planMb3mGdsMatchings({
      bookingId: BOOKING,
      crmInvoiceNumber: "2203",
      credits,
      primary,
      links: [],
      gdsInvoices: [{ number: "3001", amount: 250 }],
      otherOpenBookings: 1,
      folderCompanyId: "societe-a",
      folderCompanyName: "BEELYNQ LLC",
      peers,
    });
    assert.equal(primary[0]?.matched, 100);
    assert.deepEqual(
      extra.map((row) => [row.targetInvoice, row.matched]),
      [["3001", 200]]
    );
  });
});

describe("envoi des règlements", () => {
  function planned(patch: Partial<Mb3mPlannedPayment> = {}): Mb3mPlannedPayment {
    return {
      credit: credit({ amount: 100 }),
      matched: 100,
      attributeBooking: true,
      existingNumber: null,
      alreadyMatched: false,
      lockedInvoice: null,
      hold: null,
      targetInvoice: null,
      bank: "REVOLUT",
      mode: "BankTransfer",
      customModeId: null,
      reference: `CRM ${CREDIT_ID}`,
      notice: null,
      ...patch,
    };
  }

  it("crée le règlement, le lettre, puis pose le dossier", async () => {
    const calls: string[] = [];
    const rows = await applyMb3mPaymentPlans(
      { folderId: "01-0002007", invoiceNumber: "2152", plans: [planned()] },
      {
        savePayment: async (row) => {
          calls.push(`save:${row.credit.amount}`);
          return { number: "2154" };
        },
        writeMatching: async (row, number) => {
          calls.push(`match:${number}:${row.matched}`);
          return { id: "m-1" };
        },
        remember: async (_row, number, matchingId, settled) => {
          calls.push(`remember:${number}:${matchingId}:${settled}`);
        },
        attributeBooking: async (id) => {
          calls.push(`booking:${id}`);
        },
      }
    );
    assert.deepEqual(calls, [
      "save:100",
      "remember:2154::false",
      "match:2154:100",
      "remember:2154:m-1:true",
      `booking:${CREDIT_ID}`,
    ]);
    assert.equal(rows[0]?.statut, "envoye");
    assert.equal(rows[0]?.numero_mb3m, "2154");
  });

  it("ne rappelle pas SavePayment ni WriteMatching pour un règlement déjà lettré", async () => {
    let saved = 0;
    let matched = 0;
    const rows = await applyMb3mPaymentPlans(
      {
        folderId: "01-0002007",
        invoiceNumber: "2152",
        plans: [planned({ existingNumber: "2153", alreadyMatched: true, attributeBooking: false })],
      },
      {
        savePayment: async () => {
          saved += 1;
          return { number: "x" };
        },
        writeMatching: async () => {
          matched += 1;
          return { id: "x" };
        },
        remember: async () => undefined,
        attributeBooking: async () => undefined,
      }
    );
    assert.equal(saved, 0);
    assert.equal(matched, 0);
    assert.equal(rows[0]?.statut, "deja_dans_mb3m");
    assert.equal(rows[0]?.numero_mb3m, "2153");
  });

  it("ne réécrit pas le lien d’un règlement connu qui n’a pas été relu", async () => {
    let saved = 0;
    let matched = 0;
    let remembered = 0;
    const rows = await applyMb3mPaymentPlans(
      {
        folderId: "01-0002027",
        invoiceNumber: "2291",
        plans: [
          planned({
            matched: 0,
            existingNumber: "2289",
            alreadyMatched: true,
            attributeBooking: false,
            notice: "Le règlement MB3M n° 2289 identifié pour ce crédit n’a pas été retrouvé. Aucun second règlement.",
            credit: credit({ amount: 1886.67, date: "2026-10-06" }),
          }),
        ],
      },
      {
        savePayment: async () => {
          saved += 1;
          return { number: "x" };
        },
        writeMatching: async () => {
          matched += 1;
          return { id: "x" };
        },
        remember: async () => {
          remembered += 1;
        },
        attributeBooking: async () => undefined,
      }
    );
    assert.equal(saved, 0);
    assert.equal(matched, 0);
    assert.equal(remembered, 0);
    assert.equal(rows[0]?.statut, "deja_dans_mb3m");
    assert.equal(rows[0]?.numero_mb3m, "2289");
    assert.equal(rows[0]?.montant, 0);
    assert.match(rows[0]?.avertissement || "", /2289/);
  });

  it("lettre le reste d’un règlement déjà saisi sans le recréer", async () => {
    const calls: string[] = [];
    const rows = await applyMb3mPaymentPlans(
      {
        folderId: "01-0002007",
        invoiceNumber: "3000",
        plans: [planned({ matched: 561.19, existingNumber: "2149", attributeBooking: false, credit: credit({ amount: 5330.29, date: "2026-09-12" }) })],
      },
      {
        savePayment: async () => {
          calls.push("save");
          return { number: "x" };
        },
        writeMatching: async (row, number) => {
          calls.push(`match:${number}:${row.matched}`);
          return { id: "m-2149" };
        },
        remember: async () => undefined,
        attributeBooking: async () => {
          calls.push("booking");
        },
      }
    );
    assert.deepEqual(calls, ["match:2149:561.19"]);
    assert.equal(rows[0]?.statut, "deja_dans_mb3m");
    assert.equal(rows[0]?.montant, 561.19);
    assert.equal(rows[0]?.numero_mb3m, "2149");
  });

  it("garde l’erreur d’un règlement sans retirer les autres", async () => {
    const rows = await applyMb3mPaymentPlans(
      {
        folderId: "01-0002007",
        invoiceNumber: "2152",
        plans: [planned({ hold: MB3M_PAYMENT_LOOKUP_HOLD }), planned({ credit: credit({ id: "ok", amount: 40 }), matched: 40 })],
      },
      {
        savePayment: async () => ({ number: "1" }),
        writeMatching: async () => ({ id: "m" }),
        remember: async () => undefined,
        attributeBooking: async () => undefined,
      }
    );
    assert.equal(rows[0]?.statut, "erreur");
    assert.match(rows[0]?.erreur || "", /n’ont pas pu être lus/);
    assert.equal(rows[1]?.statut, "envoye");
  });
});

describe("type du client facturé", () => {
  it("société si le dossier, le payer ou la fiche est une société ; personne sinon ; inconnu sans signal", () => {
    assert.equal(mb3mBilledCustomerKind({ billingCompanyId: "co-1" }), "company");
    assert.equal(mb3mBilledCustomerKind({ payerKind: "company" }), "company");
    assert.equal(mb3mBilledCustomerKind({ company: true }), "company");
    assert.equal(mb3mBilledCustomerKind({ payerKind: "personal" }), "person");
    assert.equal(mb3mBilledCustomerKind({ company: false }), "person");
    assert.equal(mb3mBilledCustomerKind({ payerKind: "personal", billingCompanyId: "co-1" }), "company");
    assert.equal(mb3mBilledCustomerKind({}), null);
    assert.equal(mb3mBilledCustomerKind({ payerKind: null, billingCompanyId: null, company: null }), null);
  });
});

describe("phrase des règlements", () => {
  it("nomme le numéro MB3M", () => {
    const note = mb3mReglementNote([
      { montant: 2639.96, numero_mb3m: "2153", statut: "deja_dans_mb3m" },
      { montant: 10, numero_mb3m: null, statut: "erreur", erreur: "Refus." },
    ]);
    assert.match(note, /déjà dans MB3M \(n° 2153\)/);
    assert.ok(note.includes(formatMoney(2639.96)));
    assert.match(note, /Refus/);
  });
});
