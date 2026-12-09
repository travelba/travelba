import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { mb3mInvoiceAction, mb3mLineSignature, mb3mPieceTransactionIds, mb3mUnbilledLines } from "./mb3m-account";
import { mb3mSendCheck, mb3mSoapLines } from "./mb3m-conform";
import type { TripCost } from "./trip-costs";
import { Mb3mError, MB3M_CREDIT_NOTE_REFUSAL, linesXml, mb3mAddInvoice, mb3mCancelInvoice, mb3mFindPiece, mb3mReadLettrage } from "./mb3m";
import {
  buildMb3mInvoiceContext,
  mb3mInvoiceBlocker,
  mb3mInvoiceLine,
  mb3mLettrageWarning,
  mb3mReplacementHold,
  mb3mStoreErrorMessage,
  reissueMb3mInvoice,
  runMb3mInvoice,
  storeMb3mPdf,
  type Mb3mInvoiceContext,
  type Mb3mInvoiceDeps,
  type Mb3mStoredPiece,
} from "./mb3m-invoice";
import { assembleGroupedMb3m } from "./grouped-invoice-mb3m";
import { mb3mInvoiceChip, mb3mLettrageHoldNotice, mb3mPreparationView } from "./mb3m-prep";
import { formatMoney } from "./money";

const previous = {
  user: process.env.MB3M_API_USER,
  password: process.env.MB3M_API_PASSWORD,
  activity: process.env.MB3M_ACTIVITY_ID,
  allow: process.env.MB3M_SYNC_CUSTOMER_IDS,
  vercel: process.env.VERCEL_ENV,
};

afterEach(() => {
  restore("MB3M_API_USER", previous.user);
  restore("MB3M_API_PASSWORD", previous.password);
  restore("MB3M_ACTIVITY_ID", previous.activity);
  restore("MB3M_SYNC_CUSTOMER_IDS", previous.allow);
  restore("VERCEL_ENV", previous.vercel);
});

describe("mb3mInvoiceLine", () => {
  it("envoie vente − marge en net : MB3M facture Net + Marge, la pièce fait le prix vendu", () => {
    const hotel = mb3mInvoiceLine({ transactionId: "tx-1", label: "Hôtel", amount: 9900, activityId: 7, margin: 990, note: "Fournisseur : RIAD" });
    assert.equal(hotel.netPriceUnit, 8910);
    assert.equal(hotel.netPriceTotal, 8910);
    assert.equal(hotel.marginUnit, 990);
    const fee = mb3mInvoiceLine({ transactionId: "tx-2", label: "Frais d’agence 10 %", amount: 2279.24, activityId: 22, margin: 2279.24 });
    assert.equal(fee.netPriceUnit, 0);
    assert.equal(fee.netPriceTotal, 0);
    assert.equal(fee.marginUnit, 2279.24);
    const over = mb3mInvoiceLine({ transactionId: "tx-5", label: "Taxi", amount: 235, activityId: 22, margin: 300 });
    assert.equal(over.netPriceUnit, -65);
    assert.equal(over.marginUnit, 300);
    const cent = mb3mInvoiceLine({ transactionId: "tx-6", label: "Arrondi", amount: 0.01, activityId: 22, margin: 0.01 });
    assert.equal(cent.netPriceUnit, 0);
    assert.equal(cent.marginUnit, 0.01);
    const cents = mb3mInvoiceLine({ transactionId: "tx-3", label: "DJ", amount: 401.28, activityId: 22, margin: 0.1 });
    assert.equal(cents.netPriceUnit, 401.18);
    const hotelZero = mb3mInvoiceLine({ transactionId: "tx-7", label: "Hôtel", amount: 400, activityId: 7, margin: 0 });
    assert.equal(hotelZero.netPriceUnit, 400);
    assert.equal(hotelZero.marginUnit, 0);
  });

  it("vol, train et low cost : net et marge réels, le train part en 22, le TTC reste celui du CRM", () => {
    const sold = (line: { netPriceUnit: number; marginUnit?: number | null }) =>
      Math.round((line.netPriceUnit + (line.marginUnit || 0)) * 100) / 100;
    for (const activityId of [2, 5, 27, 22]) {
      const sent = activityId;
      const priced = mb3mInvoiceLine({
        transactionId: "tx-flight",
        label: "Air France",
        amount: 1198.44,
        activityId,
        margin: 1000.44,
      });
      assert.equal(priced.activityId, sent);
      assert.equal(priced.netPriceUnit, 198);
      assert.equal(priced.netPriceTotal, 198);
      assert.equal(priced.marginUnit, 1000.44);
      assert.equal(sold(priced), 1198.44);
      const zero = mb3mInvoiceLine({
        transactionId: "tx-zero",
        label: "Train",
        amount: 362,
        activityId,
        margin: 0,
      });
      assert.equal(zero.activityId, sent);
      assert.equal(zero.netPriceUnit, 362);
      assert.equal(zero.marginUnit, 0);
      assert.equal(sold(zero), 362);
    }
    const pure = mb3mInvoiceLine({
      transactionId: "tx-pure",
      label: "Vol sans coût",
      amount: 842.4,
      activityId: 2,
      margin: 842.4,
    });
    assert.equal(pure.netPriceUnit, 0);
    assert.equal(pure.marginUnit, 842.4);
    assert.equal(sold(pure), 842.4);
  });
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function arm() {
  delete process.env.VERCEL_ENV;
  delete process.env.MB3M_SYNC_CUSTOMER_IDS;
  process.env.MB3M_API_USER = "agent@partner";
  process.env.MB3M_API_PASSWORD = "secret-value";
  process.env.MB3M_ACTIVITY_ID = "3";
}

const bookingId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const payerId = "11111111-2222-4333-8444-555555555555";

function payer(overrides: Record<string, string | null> = {}) {
  return {
    id: payerId,
    first_name: "Ada",
    last_name: "Lovelace",
    email: "ada@example.invalid",
    billing_email: null,
    billing_address_line: null,
    billing_postal_code: null,
    billing_city: null,
    billing_country: null,
    address_line: "1 rue du Test",
    postal_code: "75001",
    city: "Paris",
    country: "France",
    ...overrides,
  };
}

function booking(overrides: Record<string, unknown> = {}) {
  return {
    id: bookingId,
    reference: "TBA-42",
    title: "Semaine à Avoriaz",
    currency: "EUR",
    destination: "Avoriaz",
    start_date: "2026-12-01",
    end_date: "2026-12-08",
    status: "confirmed" as const,
    agency_commission: false,
    visible_to_client: false,
    payer_kind: "personal" as const,
    billing_company_id: null as string | null,
    ...overrides,
  };
}

function context(overrides: Partial<Mb3mInvoiceContext> = {}): Mb3mInvoiceContext {
  return {
    bookingId,
    reference: "TBA-42",
    title: "Semaine à Avoriaz",
    currency: "EUR",
    amount: 1050,
    dateStart: "2026-12-01",
    dateEnd: "2026-12-08",
    destination: "Avoriaz",
    destinationIso: null,
    payerKind: "personal",
    person: {
      id: payerId,
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.invalid",
      address: {
        name: "Ada Lovelace",
        line1: "1 rue du Test",
        postalCode: "75001",
        city: "Paris",
        countryCode: "FR",
      },
    },
    company: null,
    travelers: [{ firstName: "Ada", lastName: "Lovelace" }],
    visibleToClient: false,
    configured: true,
    lines: [{ transactionId: "tx-1", label: "Hôtel", amount: 1050, activityId: 3, providerId: "013428ca-a71c-4d2a-90a7-75c279281f82" }],
    hadExpenses: true,
    ...overrides,
  };
}

function blankPiece(patch: Partial<Mb3mStoredPiece> = {}): Mb3mStoredPiece {
  return {
    id: "piece-1",
    bookingId,
    customerUid: null,
    folderId: null,
    folderUid: null,
    pieceNumber: null,
    pieceUid: null,
    amount: null,
    documentId: null,
    updatedAt: new Date().toISOString(),
    printedAt: null,
    signature: null,
    transactionIds: [],
    lines: [],
    attemptStatus: null,
    attemptError: null,
    attemptStartedAt: null,
    attemptStartedBy: null,
    ...patch,
  };
}

const hotelItemId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function pliantCost(amountEur: number, patch: Partial<TripCost> = {}): TripCost {
  return {
    id: "cost-1",
    bookingId,
    bookingItemId: hotelItemId,
    source: "pliant",
    sourceId: "pliant-1",
    amountEur,
    originalAmount: amountEur,
    originalCurrency: "EUR",
    supplier: "Sporthotel Victoria",
    occurredOn: "2026-12-01",
    instrument: "pliant_card",
    instrumentDetail: "4242",
    ...patch,
  };
}

function gstaadContext(input: { sale?: number; details?: Record<string, unknown>; costs?: TripCost[] }) {
  const sale = input.sale ?? 4320;
  return buildMb3mInvoiceContext({
    booking: booking({ reference: "TB-2026-0280", destination: "Gstaad", title: "Gstaad" }),
    items: [
      {
        id: hotelItemId,
        kind: "hotel",
        title: "Sporthotel Victoria Gstaad",
        amount: sale,
        lifecycle: "active",
        supplier: "Sporthotel Victoria",
        details: input.details ?? {},
      },
    ],
    travelers: [{ first_name: "Ada", last_name: "Lovelace" }],
    payer: payer(),
    companies: [],
    costs: input.costs,
    charges: [
      {
        id: "hotel-debit",
        direction: "debit",
        status: "posted",
        currency: "EUR",
        amount: sale,
        label: "Sporthotel Victoria Gstaad",
        external_id: `booking:${bookingId}:item:${hotelItemId}`,
        booking_id: bookingId,
      },
    ],
  });
}

function sentHotel(ctx: Mb3mInvoiceContext) {
  const line = ctx.lines.find((row) => row.transactionId === "hotel-debit");
  if (!line) throw new Error("ligne hôtel absente");
  const soap = mb3mSoapLines(ctx.lines, 0.01).find((row) => row.label.includes("Sporthotel"));
  if (!soap) throw new Error("ligne hôtel non envoyée");
  return { account: line, soap };
}

describe("net provisoire MB3M", () => {
  it("sans débit pointé, le prix d’achat saisi fait le net : 4 006,11 et marge 313,89", () => {
    arm();
    const { account, soap } = sentHotel(
      gstaadContext({
        details: { supplier_net: 3639.6, supplier_currency: "CHF", supplier_net_eur: 4006.11 },
      })
    );
    assert.equal(account.activityId, 7);
    assert.equal(account.customCode ?? null, null);
    assert.equal(account.margin, 313.89);
    assert.equal(soap.netPriceUnit, 4006.11);
    assert.equal(soap.netPriceTotal, 4006.11);
    assert.equal(soap.marginUnit, 313.89);
    assert.equal(Math.round(((soap.netPriceUnit || 0) + (soap.marginUnit || 0)) * 100) / 100, 4320);
    assert.equal(soap.note ?? null, null);
  });

  it("un débit pointé plus haut que le prix d’achat l’emporte", () => {
    arm();
    const { soap } = sentHotel(
      gstaadContext({
        details: { supplier_net_eur: 4006.11 },
        costs: [pliantCost(1800, { id: "cost-a", sourceId: "pliant-a" }), pliantCost(2400, { id: "cost-b", sourceId: "pliant-b" })],
      })
    );
    assert.equal(soap.netPriceUnit, 4200);
    assert.equal(soap.marginUnit, 120);
  });

  it("un débit pointé plus bas que le prix d’achat laisse le prix d’achat", () => {
    arm();
    const { soap } = sentHotel(
      gstaadContext({
        details: { supplier_net_eur: 4006.11 },
        costs: [pliantCost(1800, { id: "cost-a", sourceId: "pliant-a" }), pliantCost(1800, { id: "cost-b", sourceId: "pliant-b" })],
      })
    );
    assert.equal(soap.netPriceUnit, 4006.11);
    assert.equal(soap.marginUnit, 313.89);
  });

  it("ni débit ni prix d’achat en euros : la ligne est refusée, pas ramenée à un centime", () => {
    arm();
    const ctx = gstaadContext({ details: { supplier_net: 3639.6, supplier_currency: "CHF" } });
    const account = ctx.lines.find((line) => line.label.includes("Sporthotel"));
    assert.equal(account?.purchaseMissing, true);
    assert.equal(mb3mSoapLines(ctx.lines, 0.01).length, 0);
    const check = mb3mSendCheck(ctx.lines, "TB-2026-0280");
    assert.equal(check.bloque, true);
    assert.match(check.message || "", /prix d'achat manquant/);
  });

  it("vol, train et transfert lisent le prix d’achat en euros déjà saisi", () => {
    arm();
    const ctx = buildMb3mInvoiceContext({
      booking: booking({ reference: "TB-2026-0280" }),
      items: [
        {
          id: "flight-1",
          kind: "flight",
          title: "Paris → Genève",
          amount: 400,
          lifecycle: "active",
          supplier: "Air France",
          details: { airline: "Air France", airline_iata: "AF", flight_number: "AF 123", document_amount: 198, document_currency: "EUR" },
        },
        {
          id: "rail-1",
          kind: "rail",
          title: "Paris → Gstaad",
          amount: 120,
          lifecycle: "active",
          supplier: "SNCF",
          details: { supplier_net: 80, supplier_currency: "EUR" },
        },
        {
          id: "transfer-1",
          kind: "transfer",
          title: "Transfert gare",
          amount: 90,
          lifecycle: "active",
          supplier: "Transfert",
          details: { document_amount: "70" },
        },
      ],
      travelers: [{ first_name: "Ada", last_name: "Lovelace" }],
      payer: payer(),
      companies: [],
      charges: [
        {
          id: "flight-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 400,
          label: "Vol Air France",
          external_id: `booking:${bookingId}:item:flight-1`,
          booking_id: bookingId,
        },
        {
          id: "rail-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 120,
          label: "Train SNCF",
          external_id: `booking:${bookingId}:item:rail-1`,
          booking_id: bookingId,
        },
        {
          id: "transfer-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 90,
          label: "Transfert gare",
          external_id: `booking:${bookingId}:item:transfer-1`,
          booking_id: bookingId,
        },
      ],
    });
    const netOf = (id: string) => {
      const line = ctx.lines.find((row) => row.transactionId === id);
      if (!line) throw new Error(id);
      return mb3mInvoiceLine(line);
    };
    assert.equal(netOf("flight-debit").netPriceUnit, 198);
    assert.equal(netOf("flight-debit").marginUnit, 202);
    assert.equal(netOf("rail-debit").netPriceUnit, 80);
    assert.equal(netOf("rail-debit").marginUnit, 40);
    assert.equal(netOf("transfer-debit").netPriceUnit, 70);
    assert.equal(netOf("transfer-debit").marginUnit, 20);
  });

  it("une autorisation en attente ne remplace pas le prix d’achat", () => {
    arm();
    const { soap } = sentHotel(
      gstaadContext({
        details: { supplier_net_eur: 4006.11 },
        costs: [pliantCost(5000, { state: "pending" })],
      })
    );
    assert.equal(soap.netPriceUnit, 4006.11);
    assert.equal(soap.marginUnit, 313.89);
  });

  it("un débit pointé plus haut que le net provisoire change la signature et remplace la pro forma ouverte", () => {
    arm();
    const provisional = gstaadContext({ details: { supplier_net_eur: 4006.11 } });
    const higher = gstaadContext({ details: { supplier_net_eur: 4006.11 }, costs: [pliantCost(4200)] });
    const lower = gstaadContext({ details: { supplier_net_eur: 4006.11 }, costs: [pliantCost(3500)] });
    const same = gstaadContext({ details: { supplier_net_eur: 4006.11 }, costs: [pliantCost(4006.11)] });
    assert.equal(mb3mInvoiceAction(provisional.lines, higher.lines), "replace");
    assert.notEqual(mb3mLineSignature(provisional.lines), mb3mLineSignature(higher.lines));
    assert.equal(mb3mInvoiceAction(provisional.lines, lower.lines), "keep");
    assert.equal(mb3mLineSignature(provisional.lines), mb3mLineSignature(lower.lines));
    assert.equal(mb3mInvoiceAction(provisional.lines, same.lines), "keep");
  });
});

describe("facture MB3M", () => {
  it("prépare une ligne par dépense déjà au grand livre", () => {
    arm();
    const items = [
      { id: "hotel-1", kind: "hotel", amount: 1000, lifecycle: "active", details: { supplier_net_eur: 800 } },
      { id: "fee-1", kind: "expense", amount: 50, lifecycle: "active", details: { supplier_net_eur: 50 } },
      { kind: "hotel", amount: 9000, lifecycle: "cancelled" },
    ];
    const ctx = buildMb3mInvoiceContext({
      booking: booking({ agency_commission: true, destination: "France" }),
      items,
      travelers: [{ first_name: "Ada", last_name: "Lovelace" }],
      payer: payer(),
      companies: [],
      charges: [
        {
          id: "hotel-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 1000,
          label: "Hôtel · Avoriaz",
          external_id: "booking:b:item:hotel-1",
          booking_id: bookingId,
        },
        {
          id: "fee-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 50,
          label: "Dépense · Extra",
          external_id: "booking:b:expense:fee-1",
          booking_id: bookingId,
        },
      ],
    });
    assert.equal(ctx.amount, 1050);
    assert.equal(ctx.lines.some((line) => line.transactionId === "remise-commerciale"), false);
    const expense = ctx.lines.find((line) => line.transactionId === "fee-debit");
    assert.equal(expense?.activityId, 22);
    assert.equal(expense?.customCode ?? null, null);
    assert.equal(expense?.agencyProvider ?? false, false);
    assert.equal(expense?.providerName, "Divers terrestre");
    assert.equal(expense?.amount, 50);
    assert.equal(expense?.label, "Dépense · Extra — TBA-42");
    assert.equal(expense?.note ?? null, null);
    assert.deepEqual(
      ctx.lines.map((line) => [line.transactionId, line.amount, line.activityId]),
      [
        ["fee-debit", 50, 22],
        ["hotel-debit", 1000, 7],
      ]
    );
    assert.equal(ctx.currency, "EUR");
    assert.equal(ctx.destinationIso, "FR");
    assert.equal(ctx.destination, "France");
    assert.equal(mb3mInvoiceBlocker(ctx), null);
  });

  it("facture une dépense en activité 22 et laisse la billeterie en 401, sur la pièce simple et la pièce groupée", () => {
    arm();
    const hotelFee = {
      id: "exp-hotel",
      kind: "expense",
      title: "Frais hôtel",
      amount: 15,
      lifecycle: "active",
    };
    const ticketExpense = {
      id: "exp-ticket",
      kind: "expense",
      title: "Frais de billetterie",
      amount: 25,
      lifecycle: "active",
    };
    const autoTicket = {
      id: "auto-ticket",
      kind: "expense",
      title: "Frais de billeterie (1 billet)",
      amount: 25,
      lifecycle: "active",
      details: { auto_fee: "ticketing" },
    };
    const charge = (
      id: string,
      amount: number,
      label: string,
      itemId: string,
      booking: string
    ) => ({
      id,
      direction: "debit" as const,
      status: "posted",
      currency: "EUR",
      amount,
      label,
      external_id: `booking:${booking}:expense:${itemId}`,
      booking_id: bookingId,
    });
    const first = buildMb3mInvoiceContext({
      booking: booking({ reference: "TB-2026-0211", destination: "Tel Aviv" }),
      items: [hotelFee, autoTicket],
      travelers: [{ first_name: "Camille", last_name: "Martin" }],
      payer: payer(),
      companies: [],
      charges: [
        charge("hotel-fee", 15, "Dépense · Frais hôtel — TB-2026-0211", "exp-hotel", bookingId),
        charge("auto-fee", 25, "Frais de billeterie (1 billet)", "auto-ticket", bookingId),
      ],
    });
    const second = buildMb3mInvoiceContext({
      booking: booking({ reference: "TB-2026-0212", destination: "Tel Aviv" }),
      items: [ticketExpense],
      travelers: [{ first_name: "Camille", last_name: "Martin" }],
      payer: payer(),
      companies: [],
      charges: [charge("ticket-fee", 25, "Dépense · Frais de billetterie — TB-2026-0212", "exp-ticket", bookingId)],
    });
    const hotel = first.lines.find((line) => line.transactionId === "hotel-fee");
    const auto = first.lines.find((line) => line.transactionId === "auto-fee");
    const manual = second.lines.find((line) => line.transactionId === "ticket-fee");
    assert.equal(hotel?.activityId ?? null, null);
    assert.equal(hotel?.customCode, "13");
    assert.equal(hotel?.agencyProvider, true);
    assert.equal(hotel?.margin ?? null, null);
    assert.equal(hotel?.amount, 15);
    assert.match(hotel?.label || "", /^Frais agence · /);
    assert.equal(hotel?.note ?? null, null);
    assert.equal(auto?.customCode, "401");
    assert.equal(auto?.label, "Frais Agence Billetterie");
    assert.equal(auto?.amount, 25);
    assert.equal(manual?.activityId ?? null, null);
    assert.equal(manual?.customCode, "401");
    assert.equal(manual?.agencyProvider, true);
    assert.equal(manual?.margin ?? null, null);
    assert.equal(manual?.amount, 25);
    assert.equal(manual?.label, "Frais Agence Billetterie");
    const manualSoap = mb3mSoapLines(second.lines, 0.01);
    assert.equal(manualSoap[0]?.type, "Custom");
    assert.equal(manualSoap[0]?.customType?.complementary, "401");
    assert.equal(manualSoap[0]?.netPriceUnit, 25);
    assert.equal(manualSoap[0]?.marginUnit ?? null, null);
    assert.equal(manualSoap[0]?.activityId ?? null, null);

    const agency = "ba3e9d2d-c2a5-4872-b5d2-99e74b483831";
    const simple = linesXml("InvoiceLine", mb3mSoapLines(first.lines, 0.01), agency);
    const hotelAt = simple.indexOf("Frais hôtel");
    const hotelXml = simple.slice(simple.lastIndexOf("<InvoiceLine>", hotelAt), simple.indexOf("</InvoiceLine>", hotelAt));
    assert.match(hotelXml, /<Complementary>13<\/Complementary>/);
    assert.match(hotelXml, /<Type>Custom<\/Type>/);
    assert.match(hotelXml, /Frais hôtel/);
    assert.equal(hotelXml.includes("<ActivityId>"), false);
    assert.equal(hotelXml.includes("<MarginUnit>"), false);
    assert.equal(hotelXml.includes("<Note>"), false);
    assert.match(simple, /<Label>Frais Agence Billetterie<\/Label>/);
    assert.match(simple, /<Complementary>401<\/Complementary>/);
    assert.equal(simple.includes("<Complementary>12</Complementary>"), false);
    assert.match(simple, /<NetPriceUnit>25<\/NetPriceUnit>/);
    assert.equal(simple.includes("<Note>"), false);
    assert.match(simple, new RegExp(`<ProviderId>${agency}</ProviderId>`));

    const grouped = assembleGroupedMb3m([first, second]);
    const groupedXml = linesXml("InvoiceLine", grouped.lines, agency);
    assert.match(groupedXml, /Frais hôtel/);
    assert.equal(groupedXml.includes("Dépense · Frais de billetterie"), false);
    assert.match(groupedXml, /<Complementary>13<\/Complementary>/);
    assert.match(groupedXml, /Frais Agence Billetterie/);
    assert.match(groupedXml, /<Complementary>401<\/Complementary>/);
    assert.match(groupedXml, /TB-2026-0211/);
    assert.equal(groupedXml.includes("<Note>"), false);
    assert.equal(groupedXml.includes("<Complementary>12</Complementary>"), false);
    assert.equal(grouped.lines.every((line) => !line.note), true);
    const spent = grouped.lines.filter((line) => line.customType?.complementary === "13");
    assert.equal(spent.length, 1);
    assert.equal(spent[0]?.type, "Custom");
    assert.equal(spent[0]?.marginUnit ?? null, null);
    assert.equal(spent[0]?.netPriceUnit, 15);
  });

  it("note seulement la dépense payée par Pliant, sur la facture et l’avoir", () => {
    arm();
    const thin = "\u202f";
    const ctx = buildMb3mInvoiceContext({
      booking: booking({ reference: "TB-2026-0211" }),
      items: [
        {
          id: "exp-pliant",
          kind: "expense",
          title: "Extra chambre",
          amount: 15,
          lifecycle: "active",
          details: { pliant_transaction_id: "tx-pliant", pliant_amount: 200, supplier_net_eur: 15 },
        },
        { id: "exp-libre", kind: "expense", title: "Pourboire", amount: 10, lifecycle: "active", details: { supplier_net_eur: 10 } },
        { id: "hotel-1", kind: "hotel", title: "Avoriaz", amount: 1000, lifecycle: "active", details: { supplier_net_eur: 800 } },
      ],
      travelers: [{ first_name: "Ada", last_name: "Lovelace" }],
      payer: payer(),
      companies: [],
      costs: [
        {
          id: "cost-1",
          bookingId,
          bookingItemId: "exp-pliant",
          source: "pliant",
          sourceId: "tx-pliant",
          amountEur: 1245,
          originalAmount: 1350,
          originalCurrency: "USD",
          supplier: "Hôtel",
          occurredOn: "2026-03-04",
          instrument: "pliant_card",
          instrumentDetail: "4242",
        },
      ],
      charges: [
        {
          id: "pliant-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 15,
          label: "Dépense · Extra chambre — TB-2026-0211",
          external_id: "booking:b:expense:exp-pliant",
          booking_id: bookingId,
        },
        {
          id: "free-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 10,
          label: "Dépense · Pourboire — TB-2026-0211",
          external_id: "booking:b:expense:exp-libre",
          booking_id: bookingId,
        },
        {
          id: "hotel-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 1000,
          label: "Hôtel · Avoriaz",
          external_id: "booking:b:item:hotel-1",
          booking_id: bookingId,
        },
      ],
    });
    const agency = "ba3e9d2d-c2a5-4872-b5d2-99e74b483831";
    const xml = linesXml("InvoiceLine", mb3mSoapLines(ctx.lines, 0.01), agency);
    const block = (label: string) => {
      const at = xml.indexOf(`<Label>${label}</Label>`);
      return xml.slice(xml.lastIndexOf("<InvoiceLine>", at), xml.indexOf("</InvoiceLine>", at));
    };
    const pliant = block("Dépense · Extra chambre — TB-2026-0211");
    assert.match(pliant, /<ActivityId>22<\/ActivityId>/);
    assert.match(pliant, /<Type>Standard<\/Type>/);
    assert.equal(pliant.includes("<Complementary>"), false);
    assert.match(pliant, new RegExp(`<Note>Pliant : 1${thin}245,00 €</Note>`));
    const tip = block("Dépense · Pourboire — TB-2026-0211");
    assert.equal(tip.includes("<Note>"), false);
    assert.match(tip, /<ActivityId>22<\/ActivityId>/);
    assert.equal(tip.includes("<Complementary>"), false);
    const hotel = block("Hôtel · Avoriaz");
    assert.equal(hotel.includes("<Note>"), false);
    assert.match(hotel, /<Type>Standard<\/Type>/);
    assert.match(hotel, /<ActivityId>7<\/ActivityId>/);
    assert.match(hotel, /<ProviderId>013428ca-a71c-4d2a-90a7-75c279281f82<\/ProviderId>/);
    const grouped = assembleGroupedMb3m([ctx]);
    const groupedHotel = grouped.lines.find((line) => line.label.includes("Avoriaz"));
    assert.equal(groupedHotel?.providerId, "013428ca-a71c-4d2a-90a7-75c279281f82");
    assert.equal(groupedHotel?.activityId, 7);
    const groupedPliant = grouped.lines.find((line) => line.label.includes("Extra chambre"));
    assert.equal(groupedPliant?.type, "Standard");
    assert.equal(groupedPliant?.activityId, 22);
    assert.equal(groupedPliant?.note, `Pliant : 1${thin}245,00 €`);
    assert.equal(grouped.lines.filter((line) => line.note).length, 1);
    const credit = linesXml(
      "CreditNoteLine",
      [
        {
          label: "Dépense · Extra chambre — TB-2026-0211",
          quantity: 1,
          netPriceUnit: 15,
          netPriceTotal: 15,
          activityId: 22,
          type: "Standard",
          note: `Pliant : 1${thin}245,00 €`,
        },
        {
          label: "Hôtel · Avoriaz",
          quantity: 1,
          netPriceUnit: 1000,
          netPriceTotal: 1000,
          activityId: 7,
          type: "Standard",
          note: "Fournisseur : RIAD",
        },
        {
          label: "Frais Agence Billetterie",
          quantity: 1,
          netPriceUnit: 25,
          netPriceTotal: 25,
          type: "Custom",
          customType: { complementary: "401", lineType: 4 },
          providerRole: "agency",
          note: "Pliant : 25,00 €",
        },
      ],
      agency
    );
    assert.equal(credit.match(/<Note>/g)?.length, 1);
    assert.match(credit, new RegExp(`<Note>Pliant : 1${thin}245,00 €</Note>`));
    assert.match(credit, /<ActivityId>22<\/ActivityId>/);
    assert.match(credit, /<Label>Dépense · Extra chambre — TB-2026-0211<\/Label>/);
    assert.equal(credit.includes("Fournisseur"), false);
    assert.equal(credit.includes("Débit Pliant"), false);
    assert.equal(credit.includes("<Complementary>12</Complementary>"), false);
  });

  it("envoie SEJOUR MONTAGNE et ETA-IL en Dépense, et les 10 % en Frais agence", () => {
    arm();
    const charge = (id: string, amount: number, label: string, externalId: string) => ({
      id,
      direction: "debit" as const,
      status: "posted",
      currency: "EUR",
      amount,
      label,
      external_id: externalId,
      booking_id: bookingId,
    });
    const ctx = buildMb3mInvoiceContext({
      booking: booking({
        reference: "TB-2026-0028",
        payer_kind: "company",
        billing_company_id: "co-1",
        agency_commission: true,
        agency_fee_rate: 0.1,
        destination: "Courchevel",
      }),
      items: [
        { id: "montagne", kind: "expense", title: "SEJOUR MONTAGNE", amount: 1200, lifecycle: "active", details: { supplier_net_eur: 1000 } },
        {
          id: "eta",
          kind: "expense",
          title: "ETA-IL ELETRONIC TRAVE",
          amount: 40,
          lifecycle: "active",
          details: { pliant_transaction_id: "tx-eta", pliant_amount: 40, supplier_net_eur: 40 },
        },
        {
          id: "auto-ticket",
          kind: "expense",
          title: "Frais de billeterie (1 billet)",
          amount: 25,
          lifecycle: "active",
          details: { auto_fee: "ticketing" },
        },
      ],
      travelers: [{ first_name: "Ada", last_name: "Lovelace" }],
      payer: payer(),
      companies: [
        {
          id: "co-1",
          sort_order: 1,
          company_name: "Travelba",
          siret: null,
          billing_email: null,
          billing_address_line: "1 rue du Test",
          billing_postal_code: "75001",
          billing_city: "Paris",
          billing_country: "France",
        },
      ],
      costs: [
        {
          id: "cost-eta",
          bookingId,
          bookingItemId: "eta",
          source: "pliant",
          sourceId: "tx-eta",
          amountEur: 40,
          originalAmount: 40,
          originalCurrency: "EUR",
          supplier: "ETA",
          occurredOn: "2026-03-04",
          instrument: "pliant_card",
          instrumentDetail: "4242",
        },
      ],
      charges: [
        charge("montagne", 1200, "Dépense · SEJOUR MONTAGNE — TB-2026-0028", "booking:b:expense:montagne"),
        charge("eta", 40, "Dépense · ETA-IL ELETRONIC TRAVE — TB-2026-0028", "booking:b:expense:eta"),
        charge("billets", 25, "Frais de billeterie (1 billet)", "booking:b:expense:auto-ticket"),
        charge("commission", 126.5, "Commission d’agence", "booking:b:agency-commission"),
      ],
    });
    const montagne = ctx.lines.find((line) => line.transactionId === "montagne");
    const eta = ctx.lines.find((line) => line.transactionId === "eta");
    const tickets = ctx.lines.find((line) => line.transactionId === "billets");
    const fee = ctx.lines.find((line) => line.transactionId === "commission");
    assert.equal(montagne?.label, "Dépense · SEJOUR MONTAGNE — TB-2026-0028");
    assert.equal(montagne?.activityId, 22);
    assert.equal(montagne?.customCode ?? null, null);
    assert.equal(montagne?.providerName, "Divers terrestre");
    assert.equal(montagne?.note ?? null, null);
    assert.equal(eta?.label, "Dépense · ETA-IL ELETRONIC TRAVE — TB-2026-0028");
    assert.equal(eta?.activityId, 22);
    assert.equal(eta?.note, "Pliant : 40,00 €");
    assert.equal(tickets?.customCode, "401");
    assert.equal(tickets?.label, "Frais Agence Billetterie");
    assert.equal(tickets?.note ?? null, null);
    assert.equal(fee?.customCode, "12");
    assert.equal(fee?.agencyProvider, true);
    assert.equal(fee?.label, "Frais agence 10 % · TB-2026-0028");
    assert.equal(fee?.note ?? null, null);
    assert.equal(fee?.activityId ?? null, null);

    const reduced = buildMb3mInvoiceContext({
      booking: booking({ reference: "TB-2026-0028", agency_fee_rate: "0.0750" }),
      items: [],
      travelers: [],
      payer: payer(),
      companies: [],
      charges: [charge("commission", 90, "Commission d’agence", "booking:b:agency-commission")],
    });
    assert.equal(reduced.lines[0]?.label, "Frais agence 7,5 % · TB-2026-0028");
    assert.equal(reduced.lines[0]?.customCode, "12");

    const agency = "ba3e9d2d-c2a5-4872-b5d2-99e74b483831";
    const xml = linesXml("InvoiceLine", mb3mSoapLines(ctx.lines, 0.01), agency);
    const block = (label: string) => {
      const at = xml.indexOf(`<Label>${label}</Label>`);
      return xml.slice(xml.lastIndexOf("<InvoiceLine>", at), xml.indexOf("</InvoiceLine>", at));
    };
    const montagneXml = block("Dépense · SEJOUR MONTAGNE — TB-2026-0028");
    assert.match(montagneXml, /<ActivityId>22<\/ActivityId>/);
    assert.match(montagneXml, /<Type>Standard<\/Type>/);
    assert.equal(montagneXml.includes("<Note>"), false);
    assert.equal(montagneXml.includes("<Complementary>"), false);
    const etaXml = block("Dépense · ETA-IL ELETRONIC TRAVE — TB-2026-0028");
    assert.match(etaXml, /<ActivityId>22<\/ActivityId>/);
    assert.match(etaXml, /<Note>Pliant : 40,00 €<\/Note>/);
    assert.equal(etaXml.includes("Fournisseur"), false);
    const feeXml = block("Frais agence 10 % · TB-2026-0028");
    assert.match(feeXml, /<Complementary>12<\/Complementary>/);
    assert.match(feeXml, /<LineType>4<\/LineType>/);
    assert.match(feeXml, /<Type>Custom<\/Type>/);
    assert.equal(feeXml.includes("<Note>"), false);
    assert.equal(feeXml.includes("<ActivityId>"), false);
    assert.equal(feeXml.includes("<MarginUnit>"), false);
    const ticketXml = block("Frais Agence Billetterie");
    assert.match(ticketXml, /<Complementary>401<\/Complementary>/);
    assert.equal(ticketXml.includes("<Note>"), false);
    assert.equal(xml.match(/<Note>/g)?.length, 1);

    const grouped = assembleGroupedMb3m([ctx]);
    assert.equal(
      grouped.lines.find((line) => line.label.startsWith("Dépense · SEJOUR"))?.activityId,
      22
    );
    assert.equal(grouped.lines.find((line) => line.label.includes("ETA-IL"))?.note, "Pliant : 40,00 €");
    assert.equal(grouped.lines.find((line) => line.customType?.complementary === "12")?.label, "Frais agence 10 % · TB-2026-0028");
    const ticketsGrouped = grouped.lines.find((line) => line.customType?.complementary === "401");
    assert.equal(ticketsGrouped?.label.startsWith("Frais Agence Billetterie"), true);
    assert.equal(ticketsGrouped?.note ?? null, null);
    const credit = linesXml("CreditNoteLine", mb3mSoapLines(ctx.lines, 0.01), agency);
    assert.equal(credit.match(/<Note>/g)?.length, 1);
    assert.match(credit, /<Note>Pliant : 40,00 €<\/Note>/);
    assert.match(credit, /<Label>Dépense · SEJOUR MONTAGNE — TB-2026-0028<\/Label>/);
    assert.match(credit, /<Label>Frais agence 10 % · TB-2026-0028<\/Label>/);
    assert.match(credit, /<Complementary>401<\/Complementary>/);
  });

  it("porte la remise en ligne négative Custom, avec les actions déjà autorisées", () => {
    arm();
    const ctx = buildMb3mInvoiceContext({
      booking: booking({ remise_type: "percent", remise_value: 10 }),
      items: [
        { id: "hotel-1", kind: "hotel", amount: 1000, lifecycle: "active", details: { supplier_net_eur: 800 } },
        { id: "fee-1", kind: "expense", amount: 50, lifecycle: "active", details: { supplier_net_eur: 40 } },
      ],
      travelers: [{ first_name: "Ada", last_name: "Lovelace" }],
      payer: payer(),
      companies: [],
      charges: [
        {
          id: "hotel-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 1000,
          label: "Hôtel · Avoriaz",
          external_id: "booking:b:item:hotel-1",
          booking_id: bookingId,
        },
        {
          id: "fee-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 50,
          label: "Dépense · Extra",
          external_id: "booking:b:expense:fee-1",
          booking_id: bookingId,
        },
      ],
    });
    const remise = ctx.lines.find((line) => line.transactionId === "remise-commerciale");
    assert.equal(remise?.amount, -105);
    assert.equal(remise?.customCode, "4");
    assert.equal(ctx.amount, 945);
    const soap = mb3mSoapLines(ctx.lines, 0.01).find((line) => line.customType?.complementary === "4");
    assert.equal(soap?.type, "Custom");
    assert.equal(soap?.label, "Remise commerciale");
    assert.equal(soap?.netPriceUnit, -105);
    assert.equal(soap?.customType?.lineType, 4);
  });

  it("n’invente pas un pays à partir d’une station et reprend l’adresse du domicile", () => {
    arm();
    const ctx = buildMb3mInvoiceContext({
      booking: booking(),
      items: [{ kind: "hotel", amount: 800, lifecycle: "active" }],
      travelers: [{ first_name: "Ada", last_name: "" }],
      payer: payer(),
      companies: [],
    });
    assert.equal(ctx.destinationIso, null);
    assert.equal(ctx.destination, "Avoriaz");
    assert.equal(ctx.person?.address?.line1, "1 rue du Test");
    assert.equal(ctx.travelers.length, 0);
    assert.equal(ctx.amount, 0);
    assert.equal(ctx.lines.length, 0);
  });

  it("préfère l’adresse de facturation et reste éteint sans prix, sans adresse ou sans accès", async () => {
    arm();
    const billed = buildMb3mInvoiceContext({
      booking: booking(),
      items: [{ kind: "hotel", amount: 100, lifecycle: "active" }],
      travelers: [],
      payer: payer({
        billing_address_line: "9 avenue du Compte",
        billing_postal_code: "69001",
        billing_city: "Lyon",
        billing_country: "France",
      }),
      companies: [],
    });
    assert.equal(billed.person?.address?.city, "Lyon");
    assert.equal(
      mb3mInvoiceBlocker(context({ lines: [], hadExpenses: false })),
      "Aucune dépense de ce séjour n’est au grand livre."
    );
    assert.equal(
      mb3mInvoiceBlocker(context({ person: { ...context().person!, address: null } })),
      "L’adresse du client manque sur sa fiche (rue, code postal, ville) : c’est elle qui sert à la facture."
    );
    assert.equal(mb3mInvoiceBlocker(context({ configured: false })), "L’accès MB3M n’est pas configuré.");
    assert.equal(
      mb3mInvoiceBlocker(context({ lines: [{ transactionId: "tx-1", label: "Hôtel", amount: 10, activityId: null }] })),
      "L’activité MB3M n’est pas configurée."
    );
    assert.equal(mb3mInvoiceBlocker(context({ currency: "USD" })), "Le séjour n’est pas en euros.");
    const company = buildMb3mInvoiceContext({
      booking: booking({ payer_kind: "company", billing_company_id: "co-1" }),
      items: [{ kind: "hotel", amount: 100, lifecycle: "active" }],
      travelers: [],
      payer: payer(),
      companies: [
        {
          id: "co-1",
          sort_order: 1,
          company_name: "Travelba",
          billing_email: "compta@example.invalid",
          billing_address_line: null,
          billing_postal_code: null,
          billing_city: null,
          billing_country: null,
        },
      ],
    });
    assert.equal(mb3mInvoiceBlocker(company), "L’adresse de facturation de la société est incomplète (rue, code postal, ville).");
    assert.equal(company.company?.name, "Travelba");
    const foreign = buildMb3mInvoiceContext({
      booking: booking({ payer_kind: "company", billing_company_id: "co-xk" }),
      items: [{ kind: "hotel", amount: 100, lifecycle: "active" }],
      travelers: [],
      payer: payer(),
      companies: [
        {
          id: "co-xk",
          sort_order: 1,
          company_name: "BEELYNQ LLC",
          billing_email: "agon@beelynq.com",
          billing_address_line: 'Rr. "Tirana", Arberia III, Lokali 12-1',
          billing_postal_code: null,
          billing_city: "Prishtine",
          billing_country: "Kosova",
        },
      ],
    });
    assert.equal(foreign.company?.countryCode, "XK");
    assert.equal(foreign.company?.address?.postalCode, "");
    assert.equal(foreign.company?.address?.countryCode, "RS");
    assert.equal(foreign.company?.address?.city, "Prishtine");
    assert.notEqual(
      mb3mInvoiceBlocker(foreign),
      "L’adresse de facturation de la société est incomplète (rue, code postal, ville)."
    );
  });

  it("dépose le PDF et ne le montre que si le séjour est déjà visible", async () => {
    const inserted: { visibleToClient: boolean }[] = [];
    const hidden = await storeMb3mPdf({
      bookingId,
      documentId: null,
      fileName: "Facture MB3M n° 4531.pdf",
      bytes: Buffer.from("%PDF-1.4"),
      visibleToClient: false,
      loadDocument: async () => null,
      upload: async () => undefined,
      insertDocument: async (row) => {
        inserted.push(row);
        return "doc-hidden";
      },
    });
    const shown = await storeMb3mPdf({
      bookingId,
      documentId: null,
      fileName: "Facture MB3M n° 4531.pdf",
      bytes: Buffer.from("%PDF-1.4"),
      visibleToClient: true,
      loadDocument: async () => null,
      upload: async () => undefined,
      insertDocument: async (row) => {
        inserted.push(row);
        return "doc-shown";
      },
    });
    let reused = false;
    const again = await storeMb3mPdf({
      bookingId,
      documentId: "doc-shown",
      fileName: "Facture MB3M n° 4531.pdf",
      bytes: Buffer.from("%PDF-1.4"),
      visibleToClient: false,
      loadDocument: async () => ({ storagePath: "bookings/x/facture.pdf" }),
      upload: async (path, _bytes, upsert) => {
        reused = path === "bookings/x/facture.pdf" && upsert;
      },
      insertDocument: async () => {
        throw new Error("seconde pièce");
      },
    });
    assert.equal(hidden, "doc-hidden");
    assert.equal(shown, "doc-shown");
    assert.equal(inserted[0]?.visibleToClient, false);
    assert.equal(inserted[1]?.visibleToClient, true);
    assert.equal(again, "doc-shown");
    assert.equal(reused, true);
  });

  it("prépare un pro forma et ne le réémet pas", async () => {
    let stored = blankPiece();
    let invoices = 0;
    let renders = 0;
    let payments = 0;
    const deps: Mb3mInvoiceDeps = {
      now: () => Date.now(),
      claim: async () => ({ piece: { ...stored }, created: stored.pieceNumber == null && stored.customerUid == null }),
      save: async (_id, patch) => {
        stored = {
          ...stored,
          customerUid: patch.customerUid === undefined ? stored.customerUid : patch.customerUid,
          folderId: patch.folderId === undefined ? stored.folderId : patch.folderId,
          folderUid: patch.folderUid === undefined ? stored.folderUid : patch.folderUid,
          pieceNumber: patch.pieceNumber === undefined ? stored.pieceNumber : patch.pieceNumber,
          pieceUid: patch.pieceUid === undefined ? stored.pieceUid : patch.pieceUid,
          documentId: patch.documentId === undefined ? stored.documentId : patch.documentId,
          amount: patch.amount === undefined ? stored.amount : patch.amount,
          printedAt: patch.printedAt === undefined ? stored.printedAt : patch.printedAt,
          signature: patch.signature === undefined ? stored.signature : patch.signature,
          transactionIds: patch.transactionIds === undefined ? stored.transactionIds : patch.transactionIds,
        };
      },
      remove: async () => {
        stored = blankPiece();
      },
      savePerson: async (draft) => {
        assert.equal(draft.firstName, "Ada");
        assert.equal(draft.name, "Lovelace");
        assert.equal("passport" in draft, false);
        return { uid: "customer-uid", partnerId: "11111111222243" };
      },
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async (input) => {
        assert.equal(input.folderType, "Prestation");
        assert.equal(input.destinationIso, undefined);
        assert.equal(input.destination, "Avoriaz");
        return { id: "22-0000099", uid: "folder-uid" };
      },
      addInvoice: async (input) => {
        invoices += 1;
        assert.equal(input.lines[0]?.netPriceTotal, 1050);
        assert.equal(input.lines[0]?.activityId, 3);
        assert.deepEqual(input.travelers, [{ firstName: "Ada", name: "Lovelace" }]);
        return { number: invoices === 1 ? "4531" : "4532", uid: "piece-uid" };
      },
      findPiece: async () => (stored.printedAt ? "printed" : stored.pieceNumber ? "open" : "missing"),
      cancelInvoice: async () => undefined,
      renderPiece: async (number) => {
        renders += 1;
        assert.equal(number, "4531");
        return { bytes: Buffer.from("%PDF-1.4") };
      },
      putPdf: async (input) => {
        assert.equal(input.bytes.subarray(0, 4).toString("utf8"), "%PDF");
        return "doc-1";
      },
      recordPayments: async (input) => {
        payments += 1;
        assert.equal(input.invoiceNumber, "4531");
        assert.equal(input.folderId, "22-0000099");
        if (payments === 1) throw new Error("coupure");
        return [{ date: "2026-10-30", montant: 10, numero_mb3m: "1", statut: "envoye" }];
      },
    };
    await assert.rejects(() => runMb3mInvoice(context(), deps), (error: unknown) => {
      assert.ok(error instanceof Mb3mError);
      assert.equal(error.message, "coupure");
      return true;
    });
    const second = await runMb3mInvoice(context({ amount: 20, visibleToClient: true }), deps);
    assert.equal(second.reglements[0]?.numero_mb3m, "1");
    assert.equal(payments, 2);
    assert.equal(second.created, false);
    assert.equal(second.replaced, false);
    assert.equal(second.number, "4531");
    assert.equal(invoices, 1);
    assert.equal(renders, 0);
  });

  it("crée la nouvelle pro forma avant d’annuler l’ancienne ; un refus MB3M laisse l’ancienne en place", async () => {
    const calls: string[] = [];
    const open = blankPiece({
      customerUid: "customer-uid",
      folderId: "22-0000099",
      folderUid: "folder-uid",
      pieceNumber: "4531",
      amount: 1050,
      signature: "ancienne",
      transactionIds: ["tx-1"],
    });
    let saved: Parameters<Mb3mInvoiceDeps["save"]>[1] | null = null;
    const deps = (addInvoice: Mb3mInvoiceDeps["addInvoice"]): Mb3mInvoiceDeps => ({
      now: () => Date.now(),
      claim: async () => ({ piece: { ...open }, created: false }),
      save: async (_id, patch) => {
        calls.push("save");
        saved = patch;
      },
      remove: async () => undefined,
      savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => ({ id: "22-0000099", uid: "folder-uid" }),
      addInvoice,
      agencyUid: async () => null,
      findPiece: async () => "open",
      readLettrage: async () => ({ lettered: false, amount: 1050, balance: 1050, seen: true }),
      cancelInvoice: async (_folder, number) => {
        calls.push(`cancel ${number}`);
      },
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
    });
    const result = await runMb3mInvoice(
      context(),
      deps(async () => {
        calls.push("add");
        return { number: "4532", uid: "piece-uid" };
      })
    );
    assert.equal(result.replaced, true);
    assert.equal(result.number, "4532");
    assert.deepEqual(calls, ["add", "cancel 4531", "save"]);
    assert.equal((saved as Parameters<Mb3mInvoiceDeps["save"]>[1] | null)?.pieceNumber, "4532");

    calls.length = 0;
    await assert.rejects(
      () =>
        runMb3mInvoice(
          context(),
          deps(async () => {
            calls.push("add");
            throw new Mb3mError("Une erreur s'est produite durant l'enregistrement de la facture.", -504);
          })
        ),
      (error: unknown) => error instanceof Mb3mError && error.resultCode === -504
    );
    assert.deepEqual(calls, ["add", "save"]);

    calls.length = 0;
    const failing = deps(async () => {
      calls.push("add");
      return { number: "4533", uid: "piece-uid-2" };
    });
    failing.cancelInvoice = async (_folder, number) => {
      calls.push(`cancel ${number}`);
      if (number === "4531") throw new Error("refus");
    };
    await assert.rejects(
      () => runMb3mInvoice(context(), failing),
      (error: unknown) => error instanceof Mb3mError && /4531/.test(error.message)
    );
    assert.deepEqual(calls, ["add", "cancel 4531", "cancel 4533", "save"]);
  });

  it("reprend la pro forma 2157 sans nouvelle pièce ni annulation", async () => {
    const lines = context().lines;
    const open = blankPiece({
      customerUid: "customer-uid",
      folderId: "01-0002007",
      folderUid: "b127ebaa-8fcd-4399-99c2-202611021224",
      pieceNumber: "2157",
      amount: 561.19,
      signature: mb3mLineSignature(lines),
      transactionIds: lines.map((line) => line.transactionId),
    });
    let added = 0;
    let cancelled = 0;
    const result = await runMb3mInvoice(context(), {
      now: () => Date.now(),
      claim: async () => ({ piece: { ...open }, created: false, owned: true }),
      save: async () => undefined,
      remove: async () => undefined,
      savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => ({ id: "01-0002007", uid: open.folderUid || "" }),
      addInvoice: async () => {
        added += 1;
        return { number: "2158", uid: "new" };
      },
      findPiece: async () => "open",
      cancelInvoice: async () => {
        cancelled += 1;
      },
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
    });
    assert.equal(result.number, "2157");
    assert.equal(result.created, false);
    assert.equal(result.replaced, false);
    assert.equal(added, 0);
    assert.equal(cancelled, 0);
  });

  it("relance le lettrage sur la pro forma 2297 sans en créer une autre", async () => {
    const lines = context().lines;
    const open = blankPiece({
      customerUid: "customer-uid",
      folderId: "01-0002027",
      folderUid: "folder-uid",
      pieceNumber: "2297",
      amount: 2327.09,
      signature: mb3mLineSignature(lines),
      transactionIds: lines.map((line) => line.transactionId),
    });
    let added = 0;
    const payments: string[] = [];
    const result = await runMb3mInvoice(context(), {
      now: () => Date.now(),
      claim: async () => ({ piece: { ...open }, created: false, owned: true }),
      save: async () => undefined,
      remove: async () => undefined,
      savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => ({ id: "01-0002027", uid: "folder-uid" }),
      addInvoice: async () => {
        added += 1;
        return { number: "2298", uid: "autre" };
      },
      findPiece: async () => "open",
      cancelInvoice: async () => {
        throw new Error("ne pas annuler");
      },
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
      recordPayments: async (input) => {
        payments.push(input.invoiceNumber);
        return [];
      },
    });
    assert.equal(result.number, "2297");
    assert.equal(result.created, false);
    assert.equal(result.replaced, false);
    assert.equal(added, 0);
    assert.deepEqual(payments, ["2297"]);
  });

  it("une pro forma barrée est absente : nouvelle pièce, sans annuler ni effacer l’ancienne", async () => {
    const lines = context().lines;
    const barred = blankPiece({
      customerUid: "customer-uid",
      folderId: "01-0002027",
      folderUid: "folder-uid",
      pieceNumber: "2291",
      amount: 2339.59,
      signature: mb3mLineSignature(lines),
      transactionIds: lines.map((line) => line.transactionId),
    });
    let removed = 0;
    let cancelled = 0;
    const payments: string[] = [];
    const saved: string[] = [];
    const result = await runMb3mInvoice(context(), {
      now: () => Date.now(),
      claim: async () => ({ piece: { ...barred }, created: false, owned: true }),
      save: async (_id, patch) => {
        if (patch.pieceNumber) saved.push(patch.pieceNumber);
      },
      remove: async () => {
        removed += 1;
      },
      savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => ({ id: "01-0002027", uid: "folder-uid" }),
      addInvoice: async () => ({ number: "2300", uid: "nouvelle" }),
      findPiece: async () => "missing",
      cancelInvoice: async () => {
        cancelled += 1;
      },
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
      recordPayments: async (input) => {
        payments.push(input.invoiceNumber);
        return [];
      },
    });
    assert.equal(result.number, "2300");
    assert.equal(result.created, false);
    assert.deepEqual(saved, ["2300"]);
    assert.deepEqual(payments, ["2300"]);
    assert.equal(cancelled, 0);
    assert.equal(removed, 0);
  });

  it("envoie la remise négative et n’écrit pas son identifiant dans les uuid", async () => {
    const hotel = "6bf6dead-a7aa-4cbc-9ca1-2633e0af87cb";
    const discount = "discount:ca3332b9-8190-48ac-9610-5b72b18ed95f";
    const lines = [
      { transactionId: hotel, label: "Vol YM6NIK", amount: 1000, activityId: 22, margin: 999.99, providerId: "7b98a09d-fb77-4dc3-9908-af6a74af18f0" },
      {
        transactionId: discount,
        label: "Ajustement de la commission d'agence",
        amount: -12.5,
        activityId: null,
        customCode: "4" as const,
      },
    ];
    const open = blankPiece({
      customerUid: "customer-uid",
      folderId: "01-0002027",
      folderUid: "folder-uid",
      pieceNumber: "2291",
      amount: 2339.59,
    });
    let storedIds: string[] | null = null;
    let sent: { label: string; netPriceTotal: number; type?: string }[] = [];
    await runMb3mInvoice(context({ lines, amount: 987.5 }), {
      now: () => Date.now(),
      claim: async () => ({ piece: { ...open }, created: false, owned: true }),
      save: async (_id, patch) => {
        if (patch.transactionIds) storedIds = patch.transactionIds;
      },
      remove: async () => undefined,
      savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => ({ id: "01-0002027", uid: "folder-uid" }),
      addInvoice: async (input) => {
        sent = input.lines.map((line) => ({
          label: line.label,
          netPriceTotal: line.netPriceTotal,
          type: line.type,
        }));
        return { number: "2301", uid: "nouvelle" };
      },
      findPiece: async () => "missing",
      cancelInvoice: async () => {
        throw new Error("ne pas annuler");
      },
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
      recordPayments: async () => [],
    });
    assert.deepEqual(storedIds, [hotel]);
    assert.equal(mb3mPieceTransactionIds([hotel, discount, "remise-commerciale"]).join(","), hotel);
    assert.equal(sent.some((line) => line.type === "Custom" && line.netPriceTotal === -12.5), true);
    assert.equal(sent.some((line) => line.label === "Vol YM6NIK" && line.netPriceTotal === 0.01), true);
    const stillThere = mb3mUnbilledLines(lines, {
      transactionIds: [hotel],
      lines: sent.map((line) => ({ type: line.type, netPriceTotal: line.netPriceTotal })),
    });
    assert.equal(stillThere.length, 0);
    assert.match(
      mb3mStoreErrorMessage(
        { message: 'invalid input syntax for type uuid: "discount:ca3332b9-8190-48ac-9610-5b72b18ed95f"' },
        "La facture n’a pas pu être enregistrée."
      ),
      /invalid input syntax for type uuid/
    );
  });

  it("facture imprimée sans nouvelle ligne : n’échoue pas et envoie les règlements en attente", async () => {
    const printed = blankPiece({
      customerUid: "customer-uid",
      folderId: "01-0002010",
      folderUid: "folder-uid",
      pieceNumber: "2203",
      amount: 2767.61,
      printedAt: "2026-11-17T13:01:49.000Z",
      signature: "sig",
      transactionIds: ["tx-1"],
      attemptStatus: "preparing",
    });
    const saved: Parameters<Mb3mInvoiceDeps["save"]>[1][] = [];
    const received: Parameters<NonNullable<Mb3mInvoiceDeps["recordPayments"]>>[0][] = [];
    const calls: string[] = [];
    const deps: Mb3mInvoiceDeps = {
      now: () => Date.now(),
      claim: async () => ({ piece: { ...printed }, created: false, owned: true }),
      save: async (_id, patch) => {
        saved.push(patch);
      },
      remove: async () => {
        calls.push("remove");
      },
      savePerson: async () => {
        calls.push("person");
        return { uid: "customer-uid", partnerId: "11111111222243" };
      },
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => {
        calls.push("folder");
        return { id: "01-0002010", uid: "folder-uid" };
      },
      addInvoice: async () => {
        calls.push("addInvoice");
        return { number: "9999", uid: "x" };
      },
      findPiece: async () => "printed",
      cancelInvoice: async () => {
        calls.push("cancel");
      },
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
      recordPayments: async (input) => {
        received.push(input);
        return [{ date: "2026-11-17", montant: 2767.61, numero_mb3m: "2300", statut: "envoye" }];
      },
    };
    const result = await runMb3mInvoice(context({ lines: [], amount: 0, hadExpenses: true }), deps);
    assert.equal(result.number, "2203");
    assert.equal(result.created, false);
    assert.equal(result.replaced, false);
    assert.equal(result.printed, true);
    assert.equal(result.reglements[0]?.numero_mb3m, "2300");
    assert.equal(received.length, 1);
    assert.equal(received[0]?.invoiceNumber, "2203");
    assert.equal(received[0]?.invoiceAmount, 2767.61);
    assert.equal(received[0]?.folderId, "01-0002010");
    assert.equal(received[0]?.customerUid, "customer-uid");
    assert.equal(received[0]?.customerKind, "person");
    assert.deepEqual(calls, []);
    assert.deepEqual(saved, [{ attemptStatus: null, attemptError: null }]);
  });

  it("facture imprimée sans nouvelle ligne : une erreur de règlement reste une erreur, sans nouvelle pièce", async () => {
    const printed = blankPiece({
      customerUid: "customer-uid",
      folderId: "01-0002010",
      pieceNumber: "2203",
      amount: 2767.61,
      printedAt: "2026-11-17T13:01:49.000Z",
      transactionIds: ["tx-1"],
    });
    let added = 0;
    const deps: Mb3mInvoiceDeps = {
      now: () => Date.now(),
      claim: async () => ({ piece: { ...printed }, created: false, owned: true }),
      save: async () => undefined,
      remove: async () => undefined,
      savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => ({ id: "01-0002010", uid: "folder-uid" }),
      addInvoice: async () => {
        added += 1;
        return { number: "9999", uid: "x" };
      },
      findPiece: async () => "printed",
      cancelInvoice: async () => undefined,
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
      recordPayments: async () => {
        throw new Mb3mError("Le règlement n’a pas abouti.", -1);
      },
    };
    await assert.rejects(
      () => runMb3mInvoice(context({ lines: [], amount: 0, hadExpenses: true }), deps),
      (error: unknown) => error instanceof Mb3mError && /règlement/.test(error.message)
    );
    assert.equal(added, 0);
  });

  it("facture imprimée : claim crée une ligne vide, les règlements partent quand même sur la facture imprimée", async () => {
    const printed = blankPiece({
      id: "printed-piece",
      customerUid: "customer-uid",
      folderId: "01-0002010",
      folderUid: "folder-uid",
      pieceNumber: "2203",
      amount: 2767.61,
      printedAt: "2026-11-17T13:01:49.000Z",
      transactionIds: ["tx-1"],
      attemptStatus: "preparing",
    });
    const saved: { id: string; patch: Parameters<Mb3mInvoiceDeps["save"]>[1] }[] = [];
    const received: Parameters<NonNullable<Mb3mInvoiceDeps["recordPayments"]>>[0][] = [];
    const calls: string[] = [];
    const deps: Mb3mInvoiceDeps = {
      now: () => Date.now(),
      claim: async () => {
        calls.push("claim");
        return { piece: blankPiece({ id: "fresh" }), created: true, owned: true };
      },
      printedInvoice: async () => ({ ...printed }),
      save: async (id, patch) => {
        saved.push({ id, patch });
      },
      remove: async () => {
        calls.push("remove");
      },
      savePerson: async () => {
        calls.push("person");
        return { uid: "customer-uid", partnerId: "11111111222243" };
      },
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => {
        calls.push("folder");
        return { id: "01-0002010", uid: "folder-uid" };
      },
      addInvoice: async () => {
        calls.push("addInvoice");
        return { number: "9999", uid: "x" };
      },
      findPiece: async () => {
        calls.push("findPiece");
        return "printed";
      },
      cancelInvoice: async () => {
        calls.push("cancel");
      },
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
      recordPayments: async (input) => {
        received.push(input);
        return [{ date: "2026-11-17", montant: 2767.61, numero_mb3m: "2300", statut: "envoye" }];
      },
    };
    const result = await runMb3mInvoice(
      context({
        lines: [],
        amount: 0,
        hadExpenses: true,
        payerKind: "company",
        company: { id: "co-beelynq", name: "BEELYNQ", email: null, countryCode: "FR", address: null },
      }),
      deps
    );
    assert.equal(result.number, "2203");
    assert.equal(result.printed, true);
    assert.equal(result.created, false);
    assert.equal(received.length, 1);
    assert.equal(received[0]?.invoiceNumber, "2203");
    assert.equal(received[0]?.invoiceAmount, 2767.61);
    assert.equal(received[0]?.folderId, "01-0002010");
    assert.equal(received[0]?.customerUid, "customer-uid");
    assert.equal(received[0]?.customerKind, "company");
    assert.deepEqual(calls, []);
    assert.deepEqual(saved, [{ id: "printed-piece", patch: { attemptStatus: null, attemptError: null } }]);
  });

  it("facture imprimée : une erreur de règlement reste une erreur, sans ligne vide ni nouvelle pièce", async () => {
    const printed = blankPiece({
      customerUid: "customer-uid",
      folderId: "01-0002010",
      pieceNumber: "2203",
      amount: 2767.61,
      printedAt: "2026-11-17T13:01:49.000Z",
      transactionIds: ["tx-1"],
    });
    let claimed = 0;
    let added = 0;
    const deps: Mb3mInvoiceDeps = {
      now: () => Date.now(),
      claim: async () => {
        claimed += 1;
        return { piece: blankPiece(), created: true, owned: true };
      },
      printedInvoice: async () => ({ ...printed }),
      save: async () => undefined,
      remove: async () => undefined,
      savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => ({ id: "01-0002010", uid: "folder-uid" }),
      addInvoice: async () => {
        added += 1;
        return { number: "9999", uid: "x" };
      },
      findPiece: async () => "printed",
      cancelInvoice: async () => undefined,
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
      recordPayments: async () => {
        throw new Mb3mError("Le règlement n’a pas abouti.", -1);
      },
    };
    await assert.rejects(
      () => runMb3mInvoice(context({ lines: [], amount: 0, hadExpenses: true }), deps),
      (error: unknown) => error instanceof Mb3mError && /règlement/.test(error.message)
    );
    assert.equal(claimed, 0);
    assert.equal(added, 0);
  });

  it("sans facture imprimée, plus de ligne garde l’ancien refus et le claim reste utilisé", async () => {
    let payments = 0;
    let removed = 0;
    const deps: Mb3mInvoiceDeps = {
      now: () => Date.now(),
      claim: async () => ({ piece: blankPiece({ id: "fresh" }), created: true, owned: true }),
      printedInvoice: async () => null,
      save: async () => undefined,
      remove: async () => {
        removed += 1;
      },
      savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => ({ id: "01-0002010", uid: "folder-uid" }),
      addInvoice: async () => ({ number: "9999", uid: "x" }),
      findPiece: async () => "open",
      cancelInvoice: async () => undefined,
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
      recordPayments: async () => {
        payments += 1;
        return [];
      },
    };
    await assert.rejects(
      () => runMb3mInvoice(context({ lines: [], amount: 0, hadExpenses: true }), deps),
      (error: unknown) => error instanceof Mb3mError && /déjà sur une facture validée/.test(error.message)
    );
    assert.equal(payments, 0);
    assert.equal(removed, 1);
  });

  it("sans pièce imprimée, plus de ligne garde l’ancien refus", async () => {
    const open = blankPiece({ customerUid: "customer-uid", folderId: "01-0002010", pieceNumber: "2203", amount: 100, transactionIds: ["tx-1"] });
    let payments = 0;
    const deps: Mb3mInvoiceDeps = {
      now: () => Date.now(),
      claim: async () => ({ piece: { ...open }, created: false, owned: true }),
      save: async () => undefined,
      remove: async () => undefined,
      savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async () => ({ id: "01-0002010", uid: "folder-uid" }),
      addInvoice: async () => ({ number: "9999", uid: "x" }),
      findPiece: async () => "open",
      cancelInvoice: async () => undefined,
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
      recordPayments: async () => {
        payments += 1;
        return [];
      },
    };
    await assert.rejects(
      () => runMb3mInvoice(context({ lines: [], amount: 0, hadExpenses: true }), deps),
      (error: unknown) => error instanceof Mb3mError && /déjà sur une facture validée/.test(error.message)
    );
    assert.equal(payments, 0);
  });

  it("écrit l’erreur quand la reprise de 2157 échoue au rangement", async () => {
    const lines = context().lines;
    const open = blankPiece({
      customerUid: "customer-uid",
      folderId: "01-0002007",
      folderUid: "b127ebaa-8fcd-4399-99c2-202611021224",
      pieceNumber: "2157",
      amount: 561.19,
      signature: mb3mLineSignature(lines),
      transactionIds: lines.map((line) => line.transactionId),
    });
    const noted = { attemptStatus: null as string | null, attemptError: null as string | null };
    await assert.rejects(
      () =>
        runMb3mInvoice(context(), {
          now: () => Date.now(),
          claim: async () => ({ piece: { ...open }, created: false, owned: true }),
          save: async (_id, patch) => {
            noted.attemptStatus = patch.attemptStatus ?? null;
            noted.attemptError = patch.attemptError ?? null;
          },
          remove: async () => undefined,
          savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
          saveCompany: async () => {
            throw new Error("fiche société");
          },
          saveFolder: async () => ({ id: "01-0002007", uid: open.folderUid || "" }),
          addInvoice: async () => ({ number: "2158", uid: "new" }),
          findPiece: async () => "open",
          cancelInvoice: async () => undefined,
          renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
          putPdf: async () => "doc-1",
          finishGds: async () => {
            throw new Mb3mError("La facture Amadeus n° 2005 n’a pas pu être rangée dans le dossier.", -1);
          },
        }),
      (error: unknown) => error instanceof Mb3mError && /2005/.test(error.message)
    );
    assert.equal(noted.attemptStatus, "failed");
    assert.match(noted.attemptError || "", /2005/);
  });

  it("lettre 2149 quand le déplacement de 2005 est seulement un avertissement", async () => {
    const lines = context().lines;
    const open = blankPiece({
      customerUid: "customer-uid",
      folderId: "01-0002007",
      folderUid: "b127ebaa-8fcd-4399-99c2-202611021224",
      pieceNumber: "2157",
      amount: 561.19,
      signature: mb3mLineSignature(lines),
      transactionIds: lines.map((line) => line.transactionId),
    });
    let payments = 0;
    const gdsPlan = {
      covered: [],
      suggestions: [],
      invoices: [{ number: "2005", amount: 1197.44 }],
      customerUid: "customer-uid",
      folderId: "01-0002007",
      warnings: [] as string[],
    };
    const result = await runMb3mInvoice(
      {
        ...context(),
        gdsPlan,
      },
      {
        now: () => Date.now(),
        claim: async () => ({ piece: { ...open }, created: false, owned: true }),
        save: async () => undefined,
        remove: async () => undefined,
        savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
        saveCompany: async () => {
          throw new Error("fiche société");
        },
        saveFolder: async () => ({ id: "01-0002007", uid: open.folderUid || "" }),
        addInvoice: async () => ({ number: "2158", uid: "new" }),
        findPiece: async () => "open",
        cancelInvoice: async () => undefined,
        renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
        putPdf: async () => "doc-1",
        finishGds: async () => {
          gdsPlan.warnings.push("La facture Amadeus n° 2005 n’a pas été déplacée dans MB3M : facture fournisseur soldée.");
          return "01-0002007";
        },
        recordPayments: async (input) => {
          payments += 1;
          assert.equal(input.invoiceNumber, "2157");
          assert.equal(input.invoiceAmount, 561.19);
          return [{ date: "2026-10-15", montant: 561.19, numero_mb3m: "2149", statut: "deja_dans_mb3m" }];
        },
      }
    );
    const noted = result;
    assert.equal(payments, 1);
    assert.equal(noted.number, "2157");
    assert.equal(noted.created, false);
    assert.equal(noted.replaced, false);
    assert.equal(noted.reglements[0]?.numero_mb3m, "2149");
    assert.equal(noted.reglements[0]?.montant, 561.19);
    assert.match(noted.avertissement || "", /soldée/);
  });

  it("verrouille une préparation en cours, puis reprend quand elle est périmée ou en échec", async () => {
    const started = Date.parse("2026-11-02T13:05:00.000Z");
    const running = blankPiece({
      customerUid: "customer-uid",
      folderId: "22-0000099",
      folderUid: "folder-uid",
      attemptStatus: "preparing",
      attemptStartedAt: new Date(started).toISOString(),
      attemptStartedBy: "Camille",
    });
    let invoices = 0;
    const base = (now: number, piece: Mb3mStoredPiece): Mb3mInvoiceDeps => ({
      now: () => now,
      actorName: "Camille",
      claim: async () => ({ piece: { ...piece }, created: false }),
      save: async () => undefined,
      remove: async () => undefined,
      savePerson: async () => {
        throw new Error("fiche en double");
      },
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async (input) => ({ id: input.id || "22-NEW", uid: "folder-uid" }),
      addInvoice: async () => {
        invoices += 1;
        return { number: "4533", uid: "piece-uid" };
      },
      findPiece: async () => "missing",
      cancelInvoice: async () => undefined,
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
    });
    await assert.rejects(
      () => runMb3mInvoice(context(), base(started + 60_000, running)),
      (error: unknown) =>
        error instanceof Mb3mError &&
        error.message === "Préparation en cours (démarrée à 14h05 par Camille), réessaie dans 2 min"
    );
    assert.equal(invoices, 0);

    const stale = await runMb3mInvoice(context(), base(started + 4 * 60_000, running));
    assert.equal(stale.number, "4533");
    assert.equal(invoices, 1);

    const failed = blankPiece({
      customerUid: "customer-uid",
      folderId: "22-0000099",
      folderUid: "folder-uid",
      attemptStatus: "failed",
      attemptError: "Code interne -22 : commission",
      updatedAt: new Date(started).toISOString(),
    });
    const again = await runMb3mInvoice(context(), base(started + 30_000, failed));
    assert.equal(again.number, "4533");
    assert.equal(invoices, 2);
  });

  it("écrit l’erreur MB3M sur la ligne et reprend la même fiche et le même dossier", async () => {
    let stored = blankPiece({
      customerUid: "customer-uid",
      folderId: "22-0000099",
      folderUid: "folder-uid",
    });
    let persons = 0;
    const folders: Array<string | undefined> = [];
    let fail = true;
    const deps: Mb3mInvoiceDeps = {
      now: () => Date.parse("2026-11-02T13:10:00.000Z"),
      actorName: "Camille",
      claim: async () => ({ piece: { ...stored }, created: false }),
      save: async (_id, patch) => {
        stored = {
          ...stored,
          customerUid: patch.customerUid === undefined ? stored.customerUid : patch.customerUid,
          folderId: patch.folderId === undefined ? stored.folderId : patch.folderId,
          folderUid: patch.folderUid === undefined ? stored.folderUid : patch.folderUid,
          pieceNumber: patch.pieceNumber === undefined ? stored.pieceNumber : patch.pieceNumber,
          attemptStatus: patch.attemptStatus === undefined ? stored.attemptStatus : patch.attemptStatus,
          attemptError: patch.attemptError === undefined ? stored.attemptError : patch.attemptError,
          attemptStartedAt: patch.attemptStartedAt === undefined ? stored.attemptStartedAt : patch.attemptStartedAt,
          attemptStartedBy: patch.attemptStartedBy === undefined ? stored.attemptStartedBy : patch.attemptStartedBy,
        };
      },
      remove: async () => undefined,
      savePerson: async () => {
        persons += 1;
        return { uid: "autre-fiche", partnerId: "11111111222243" };
      },
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      agencyUid: async () => "agency-uid",
      saveFolder: async (input) => {
        folders.push(input.id);
        return { id: input.id || "22-NEW", uid: "folder-uid" };
      },
      addInvoice: async () => {
        if (fail) {
          throw new Mb3mError(
            "Une erreur s'est produite durant l'enregistrement de la facture — Code interne -22 : Impossible de sauvegarder la pièce car une prestation de billetterie n'a pas de commission renseignée.",
            -504
          );
        }
        return { number: "4540", uid: "piece-uid" };
      },
      findPiece: async () => "missing",
      cancelInvoice: async () => undefined,
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
    };
    await assert.rejects(
      () => runMb3mInvoice(context(), deps),
      (error: unknown) => error instanceof Mb3mError && error.resultCode === -504
    );
    assert.equal(persons, 0);
    assert.deepEqual(folders, ["22-0000099"]);
    assert.equal(stored.customerUid, "customer-uid");
    assert.equal(stored.folderId, "22-0000099");
    assert.equal(stored.pieceNumber, null);
    assert.equal(stored.attemptStatus, "failed");
    assert.match(stored.attemptError || "", /billetterie/);
    assert.equal(stored.attemptStartedBy, "Camille");

    fail = false;
    const resumed = await runMb3mInvoice(context(), deps);
    assert.equal(resumed.number, "4540");
    assert.equal(persons, 0);
    assert.deepEqual(folders, ["22-0000099", "22-0000099"]);
    assert.equal(stored.attemptStatus, null);
    assert.equal(stored.customerUid, "customer-uid");
  });

  it("pastille : en cours, échouée, ou à préparer", () => {
    const started = Date.parse("2026-11-02T13:05:00.000Z");
    const now = started + 60_000;
    const running = mb3mPreparationView(
      {
        pieceNumber: null,
        attemptStatus: "preparing",
        attemptError: null,
        attemptStartedAt: new Date(started).toISOString(),
        attemptStartedBy: "Camille",
      },
      now
    );
    assert.equal(running.state, "running");
    assert.equal(running.resume, false);
    assert.equal(running.message, "Préparation en cours (démarrée à 14h05 par Camille), réessaie dans 2 min");
    const stale = mb3mPreparationView(
      {
        pieceNumber: null,
        attemptStatus: "preparing",
        attemptError: null,
        attemptStartedAt: new Date(started).toISOString(),
        attemptStartedBy: "Camille",
      },
      started + 4 * 60_000
    );
    assert.equal(stale.state, "failed");
    assert.equal(stale.resume, true);
    assert.match(stale.message || "", /interrompue/);
    const failed = mb3mPreparationView(
      {
        pieceNumber: null,
        attemptStatus: "failed",
        attemptError: "Code interne -22 : commission",
        attemptStartedAt: new Date(started).toISOString(),
        attemptStartedBy: "Camille",
      },
      now
    );
    assert.equal(failed.state, "failed");
    assert.equal(failed.message, "Code interne -22 : commission");
    const numbered = mb3mPreparationView(
      {
        pieceNumber: "2157",
        attemptStatus: "failed",
        attemptError: "La facture Amadeus n° 2005 n’a pas pu être rangée dans le dossier.",
        attemptStartedAt: new Date(started).toISOString(),
        attemptStartedBy: "mcp",
      },
      now
    );
    assert.equal(numbered.state, "failed");
    assert.match(numbered.message || "", /2005/);
    assert.equal(
      mb3mPreparationView(
        {
          pieceNumber: "2157",
          attemptStatus: null,
          attemptError: null,
          attemptStartedAt: null,
          attemptStartedBy: null,
        },
        now
      ).state,
      null
    );
    const legacy = mb3mPreparationView(
      {
        pieceNumber: null,
        attemptStatus: null,
        attemptError: null,
        attemptStartedAt: null,
        attemptStartedBy: null,
      },
      now
    );
    assert.equal(legacy.state, "failed");
    assert.equal(legacy.resume, true);
    assert.equal(
      mb3mInvoiceChip({ marginStale: false, printed: false, number: null, preparation: "running" }).label,
      "Préparation en cours"
    );
    assert.equal(
      mb3mInvoiceChip({ marginStale: false, printed: false, number: null, preparation: "failed" }).label,
      "Préparation échouée"
    );
    assert.equal(
      mb3mInvoiceChip({ marginStale: false, printed: false, number: null, preparation: null }).label,
      "À préparer"
    );
  });

  it("reprend la société déjà dans MB3M, et n’en crée une que s’il n’y en a pas", async () => {
    const companyContext = context({
      payerKind: "company",
      customerId: payerId,
      company: {
        id: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
        name: "BEELYNQ LLC",
        email: "agon@beelynq.com",
        countryCode: "XK",
        siret: null,
        registrationNumber: "810123456",
        address: {
          name: "BEELYNQ LLC",
          line1: "Rr. Tirana",
          postalCode: "10000",
          city: "Prishtine",
          countryCode: "RS",
        },
      },
    });
    const failed = blankPiece({
      attemptStatus: "failed",
      attemptError:
        "Une erreur s'est produite, empêchant la création de la société. — Message : Erreur d'insertion d'une ligne dans la table ContactAddress",
    });
    const hit = {
      uid: "existing-uid",
      name: "BEELYNQ LLC",
      altName: "",
      company: true,
      email: "agon@beelynq.com",
      countryCode: "RS",
      siret: "810123456",
      partnerId: "MANUAL01",
    };
    let stored = { ...failed };
    let created = 0;
    let lookedUp = 0;
    const remembered: { uid: string; partnerId: string | null }[] = [];
    const deps = (find: Mb3mInvoiceDeps["findCompanies"], link: Mb3mInvoiceDeps["linkedCompany"]): Mb3mInvoiceDeps => ({
      now: () => Date.parse("2026-11-16T10:00:00.000Z"),
      actorName: "Camille",
      claim: async () => ({ piece: { ...stored }, created: false, owned: true }),
      save: async (_id, patch) => {
        stored = {
          ...stored,
          customerUid: patch.customerUid === undefined ? stored.customerUid : patch.customerUid,
          folderId: patch.folderId === undefined ? stored.folderId : patch.folderId,
          pieceNumber: patch.pieceNumber === undefined ? stored.pieceNumber : patch.pieceNumber,
          attemptStatus: patch.attemptStatus === undefined ? stored.attemptStatus : patch.attemptStatus,
          attemptError: patch.attemptError === undefined ? stored.attemptError : patch.attemptError,
        };
      },
      remove: async () => undefined,
      savePerson: async () => {
        throw new Error("fiche personne");
      },
      saveCompany: async (draft) => {
        created += 1;
        assert.equal(draft.address.countryCode, "RS");
        assert.equal(draft.name, "BEELYNQ LLC");
        return { uid: "created-uid", partnerId: "COXKPARTNER" };
      },
      linkedCompany: link,
      findCompanies: async (query) => {
        lookedUp += 1;
        assert.equal(query.name, "BEELYNQ LLC");
        assert.equal(query.email, "agon@beelynq.com");
        return find ? find(query) : [];
      },
      rememberCompany: async (input) => {
        remembered.push({ uid: input.uid, partnerId: input.partnerId });
      },
      saveFolder: async (input) => {
        assert.equal(input.customerUid, stored.customerUid);
        return { id: "22-0000159", uid: "folder-uid" };
      },
      addInvoice: async (input) => {
        assert.equal(input.customerUid, stored.customerUid);
        return { number: "4701", uid: "piece-uid" };
      },
      findPiece: async () => "missing",
      cancelInvoice: async () => undefined,
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
    });

    const resumed = await runMb3mInvoice(
      companyContext,
      deps(async () => [hit], async () => null)
    );
    assert.equal(resumed.number, "4701");
    assert.equal(created, 0);
    assert.equal(lookedUp, 1);
    assert.equal(stored.customerUid, "existing-uid");
    assert.equal(stored.attemptStatus, null);
    assert.deepEqual(remembered, [{ uid: "existing-uid", partnerId: "MANUAL01" }]);

    stored = { ...failed, customerUid: null, pieceNumber: null, folderId: null, attemptStatus: "failed" };
    created = 0;
    lookedUp = 0;
    remembered.length = 0;
    const linked = await runMb3mInvoice(
      companyContext,
      deps(async () => {
        throw new Error("recherche inutile");
      }, async () => ({ uid: "linked-uid", partnerId: "DEJA" }))
    );
    assert.equal(linked.number, "4701");
    assert.equal(created, 0);
    assert.equal(lookedUp, 0);
    assert.equal(stored.customerUid, "linked-uid");
    assert.equal(remembered.length, 0);

    stored = { ...failed, customerUid: null, pieceNumber: null, folderId: null, attemptStatus: "failed" };
    created = 0;
    lookedUp = 0;
    remembered.length = 0;
    const fresh = await runMb3mInvoice(
      companyContext,
      deps(async () => [{ ...hit, name: "Autre société", uid: "autre" }], async () => null)
    );
    assert.equal(fresh.number, "4701");
    assert.equal(created, 1);
    assert.equal(stored.customerUid, "created-uid");
    assert.deepEqual(remembered, [{ uid: "created-uid", partnerId: "COXKPARTNER" }]);

    stored = { ...failed, customerUid: null, pieceNumber: null, folderId: null, attemptStatus: null, attemptError: null };
    created = 0;
    await assert.rejects(
      () =>
        runMb3mInvoice(
          companyContext,
          deps(
            async () => [
              { ...hit, email: "", countryCode: "", siret: "" },
              { ...hit, uid: "co-2", email: "", countryCode: "", siret: "" },
            ],
            async () => null
          )
        ),
      (error: unknown) => {
        assert.ok(error instanceof Mb3mError);
        assert.match(error.message, /Plusieurs sociétés MB3M/);
        assert.match(error.message, /BEELYNQ LLC/);
        return true;
      }
    );
    assert.equal(created, 0);
    assert.equal(stored.customerUid, null);
    assert.equal(stored.attemptStatus, "failed");
    assert.match(stored.attemptError || "", /Plusieurs sociétés/);
  });

  it("refuse l’avoir tant que MB3M_ALLOW_CREDIT_NOTE n’est pas true", async () => {
    const previous = process.env.MB3M_ALLOW_CREDIT_NOTE;
    delete process.env.MB3M_ALLOW_CREDIT_NOTE;
    try {
      await assert.rejects(
        () => reissueMb3mInvoice({ from() { throw new Error("base"); } } as never, "dossier"),
        (error: unknown) => error instanceof Mb3mError && error.message === MB3M_CREDIT_NOTE_REFUSAL
      );
    } finally {
      if (previous === undefined) delete process.env.MB3M_ALLOW_CREDIT_NOTE;
      else process.env.MB3M_ALLOW_CREDIT_NOTE = previous;
    }
  });

  it("ne remplace pas une pro forma lettrée, la remplace sinon, et s’arrête si la lecture échoue", async () => {
    arm();
    const gap = mb3mLettrageWarning({
      number: "2217",
      kind: "lettered",
      nextAmount: 5391.65,
      currentAmount: 5404.15,
    });
    assert.match(gap, /pro forma n° 2217/);
    assert.match(gap, /pas remplacée/);
    assert.match(gap, /Délettrez le règlement/);
    assert.equal(gap.replace(/\s/g, " ").includes(formatMoney(-12.5).replace(/\s/g, " ")), true);
    assert.equal(
      mb3mLettrageHoldNotice({ statut: "bloque_lettrage", avertissement: gap }),
      gap.replace(/\s+/g, " ").trim()
    );
    assert.equal(mb3mLettrageHoldNotice({ avertissement: "facture Amadeus" }), null);

    const next = context({
      amount: 5391.65,
      lines: [{ transactionId: "tx-1", label: "Hôtel", amount: 5391.65, activityId: 3, providerId: "013428ca-a71c-4d2a-90a7-75c279281f82" }],
    });
    const open = blankPiece({
      customerUid: "customer-uid",
      folderId: "01-0002217",
      folderUid: "folder-uid",
      pieceNumber: "2217",
      amount: 5404.15,
      signature: "ancienne",
      transactionIds: ["tx-1"],
      attemptStatus: "preparing",
      attemptError: "ancienne erreur",
    });

    const run = async (mode: "lettered" | "open" | "unread" | "printed") => {
      const actions: string[] = [];
      const saves: Parameters<Mb3mInvoiceDeps["save"]>[1][] = [];
      let finds = 0;
      let paymentReads = 0;
      const fetchImpl: typeof fetch = async (_url, init) => {
        const action = String(new Headers(init?.headers).get("SOAPAction"));
        actions.push(action);
        const body = String(init?.body || "");
        if (action.includes("AddPieces")) {
          return new Response(
            `<FolderOperationResponse><ResultCode>1</ResultCode><Invoices><Invoice><Number>2218</Number><Uid>new</Uid></Invoice></Invoices></FolderOperationResponse>`
          );
        }
        if (action.includes("CancelInvoice")) {
          return new Response(`<FolderOperationResponse><ResultCode>1</ResultCode></FolderOperationResponse>`);
        }
        if (mode === "unread" && body.includes("IncludePayments")) {
          return new Response(`<s:Fault><faultstring>lecture impossible</faultstring></s:Fault>`, { status: 500 });
        }
        if (body.includes("IncludePayments")) {
          paymentReads += 1;
          const balance = mode === "lettered" || (mode === "printed" && paymentReads > 1) ? "0.00" : "5404.15";
          return new Response(
            `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>2</TotalCount><Piece><Amount>5404.15</Amount><Balance>${balance}</Balance><Folder><Id>01-0002217</Id></Folder><Identity><Number>2217</Number></Identity><IsPayment>false</IsPayment></Piece><Piece><Amount>5404.15</Amount><Balance>${balance}</Balance><Folder><Id>01-0002217</Id></Folder><Identity><Number>2216</Number></Identity><IsPayment>true</IsPayment><DateCreation>2026-11-18T00:00:00</DateCreation></Piece></FindAllPiecesResponse>`
          );
        }
        finds += 1;
        const printed = mode === "printed" && finds > 1;
        return new Response(
          `<FindAllPiecesResponse><ResultCode>1</ResultCode><TotalCount>1</TotalCount><Invoice><Number>2217</Number>${printed ? "<DatePrint>2026-11-18T10:00:00</DatePrint>" : ""}</Invoice></FindAllPiecesResponse>`
        );
      };
      const deps: Mb3mInvoiceDeps = {
        now: () => Date.now(),
        claim: async () => ({ piece: { ...open }, created: false, owned: true }),
        save: async (_id, patch) => {
          saves.push(patch);
        },
        remove: async () => undefined,
        savePerson: async () => ({ uid: "customer-uid", partnerId: "11111111222243" }),
        saveCompany: async () => {
          throw new Error("fiche société");
        },
        saveFolder: async () => {
          actions.push("Save");
          return { id: "01-0002217", uid: "folder-uid" };
        },
        addInvoice: (input) => mb3mAddInvoice(input, fetchImpl),
        findPiece: (number) => mb3mFindPiece(number, fetchImpl),
        readLettrage: (input) => mb3mReadLettrage(input, fetchImpl),
        cancelInvoice: (folder, number) => mb3mCancelInvoice(folder, number, fetchImpl),
        renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
        putPdf: async () => "doc-1",
      };
      return { actions, saves, result: await runMb3mInvoice(next, deps) };
    };

    const blocked = await run("lettered");
    assert.equal(blocked.actions.some((action) => action.includes("AddPieces") || action.includes("CancelInvoice") || action === "Save"), false);
    assert.equal(blocked.result.statut, "bloque_lettrage");
    assert.equal(blocked.result.number, "2217");
    assert.equal(blocked.result.created, false);
    assert.equal(blocked.result.replaced, false);
    assert.match(blocked.result.avertissement || "", /2217/);
    assert.match(blocked.result.avertissement || "", /pas remplacée/);
    assert.equal((blocked.result.avertissement || "").replace(/\s/g, " ").includes(formatMoney(-12.5).replace(/\s/g, " ")), true);
    assert.equal(blocked.saves.some((patch) => patch.attemptStatus === "failed"), false);
    assert.deepEqual(blocked.saves, [{ attemptStatus: null, attemptError: null }]);

    const replaced = await run("open");
    const writes = replaced.actions.filter((action) => action.includes("AddPieces") || action.includes("CancelInvoice"));
    assert.deepEqual(
      writes.map((action) => (action.includes("AddPieces") ? "AddPieces" : "CancelInvoice")),
      ["AddPieces", "CancelInvoice"]
    );
    assert.equal(replaced.result.replaced, true);
    assert.equal(replaced.result.number, "2218");
    assert.equal(replaced.result.statut, undefined);
    assert.equal(replaced.saves.some((patch) => patch.pieceNumber === "2218"), true);
    assert.equal(replaced.saves.some((patch) => patch.attemptStatus === "failed"), false);

    const unread = await run("unread");
    assert.equal(unread.actions.some((action) => action.includes("AddPieces") || action.includes("CancelInvoice")), false);
    assert.equal(unread.result.statut, "avertissement");
    assert.match(unread.result.avertissement || "", /vérification du lettrage est impossible/);
    assert.match(unread.result.avertissement || "", /2217/);
    assert.equal(unread.saves.some((patch) => patch.attemptStatus === "failed"), false);

    const printed = await run("printed");
    assert.equal(printed.actions.some((action) => action.includes("AddPieces") || action.includes("CancelInvoice")), false);
    assert.equal(printed.result.statut, "bloque_lettrage");
    assert.equal(printed.result.printed, true);
    assert.equal(printed.saves.some((patch) => patch.attemptStatus === "failed"), false);

    const credit = await mb3mReplacementHold((input) => mb3mReadLettrage(input, async () => new Response(
      `<FindAllPiecesResponse><ResultCode>1</ResultCode><Piece><Amount>100</Amount><Balance>0</Balance><Identity><Number>2217</Number></Identity><IsPayment>false</IsPayment></Piece></FindAllPiecesResponse>`
    )), {
      number: "2217",
      folderId: null,
      customerUid: null,
      nextAmount: 100,
      currentAmount: 100,
    });
    assert.equal(credit?.statut, "bloque_lettrage");
    assert.match(credit?.avertissement || "", /2217/);
  });

  it("la pro forma complémentaire reprend le dossier de la pièce imprimée du même séjour", async () => {
    const printed = blankPiece({
      id: "printed",
      customerUid: "customer-uid",
      folderId: "01-0002212",
      folderUid: "folder-2212",
      pieceNumber: "2212",
      amount: 6676.52,
      printedAt: "2026-11-01T10:00:00.000Z",
      transactionIds: ["tx-old"],
    });
    const folders: { id?: string }[] = [];
    const invoices: string[] = [];
    let claims = 0;
    const deps = (printedLookup: boolean): Mb3mInvoiceDeps => ({
      now: () => Date.now(),
      claim: async () => {
        claims += 1;
        if (claims === 1 && !printedLookup) return { piece: { ...printed }, created: false, owned: true };
        return { piece: blankPiece({ id: "complement" }), created: true, owned: true };
      },
      ...(printedLookup ? { printedInvoice: async () => ({ ...printed }) } : {}),
      save: async () => undefined,
      remove: async () => undefined,
      savePerson: async () => {
        throw new Error("fiche en double");
      },
      saveCompany: async () => {
        throw new Error("fiche société");
      },
      saveFolder: async (input) => {
        folders.push({ id: input.id });
        return { id: input.id || "22-NEW", uid: "new-folder" };
      },
      addInvoice: async (input) => {
        invoices.push(input.folderId);
        return { number: "2278", uid: "piece-2278" };
      },
      findPiece: async (number) => (number === "2212" ? "printed" : "missing"),
      cancelInvoice: async () => {
        throw new Error("annulation");
      },
      renderPiece: async () => ({ bytes: Buffer.from("%PDF-1.4") }),
      putPdf: async () => "doc-1",
    });
    const fresh = { transactionId: "tx-new", label: "Transfert", amount: 3083.67, activityId: 22, providerId: "b4159d3b-9632-4bfb-a3a1-7f3cd280c0da" };
    const recursive = await runMb3mInvoice(
      context({
        lines: [
          { transactionId: "tx-old", label: "Hôtel", amount: 6676.52, activityId: 7, providerId: "013428ca-a71c-4d2a-90a7-75c279281f82" },
          { ...fresh, providerId: "b4159d3b-9632-4bfb-a3a1-7f3cd280c0da" },
        ],
        amount: 9760.19,
      }),
      deps(false)
    );
    assert.equal(recursive.number, "2278");
    assert.equal(recursive.created, true);
    assert.deepEqual(invoices, ["01-0002212"]);
    assert.equal(folders.every((folder) => folder.id === "01-0002212"), true);
    assert.equal(folders.some((folder) => !folder.id), false);

    claims = 0;
    invoices.length = 0;
    folders.length = 0;
    const direct = await runMb3mInvoice(
      context({ lines: [fresh], amount: 3083.67, reuseFolder: { folderId: "01-0002212", folderUid: "folder-2212", customerUid: "customer-uid" } }),
      deps(true)
    );
    assert.equal(direct.number, "2278");
    assert.deepEqual(invoices, ["01-0002212"]);
    assert.equal(folders.some((folder) => !folder.id), false);
  });
});
