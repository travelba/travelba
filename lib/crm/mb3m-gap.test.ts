import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assembleGroupedMb3m } from "./grouped-invoice-mb3m";
import { buildMb3mInvoiceContext, MB3M_MIN_NET, type Mb3mInvoiceContext } from "./mb3m-invoice";
import {
  assertMb3mSend,
  assertMb3mSoapTotal,
  mb3mSendCheck,
  mb3mSoapLines,
  Mb3mSendBlocked,
} from "./mb3m-conform";
import type { Mb3mAccountLine } from "./mb3m-account";
import type { TripCost } from "./trip-costs";

/**
 * Forme anonymisée d’une facture groupée à 14 322,77 €.
 * Aucun nom, aucun identifiant de production.
 */

const CRM_TOTAL = 14322.77;

type Spec = {
  reference: string;
  title: string;
  lines: {
    key: string;
    kind: string;
    label: string;
    amount: number;
    supplier?: string;
    details?: Record<string, unknown>;
    charge: "item" | "expense" | "stay" | "commission" | "ticketing";
  }[];
};

const FOLDERS: Spec[] = [
  {
    reference: "TB-2099-9001",
    title: "Séjour A",
    lines: [{ key: "h1", kind: "hotel", label: "Hôtel A", amount: 6244, supplier: "Hôtel A", charge: "item" }],
  },
  {
    reference: "TB-2099-9002",
    title: "Séjour B",
    lines: [
      { key: "h2", kind: "hotel", label: "Hôtel B", amount: 994.08, supplier: "Hôtel B", charge: "item" },
      { key: "v2", kind: "visa", label: "Visa", amount: 25, supplier: "Visa", charge: "item" },
      {
        key: "f2",
        kind: "flight",
        label: "Vol Paris → Amsterdam",
        amount: 977.88,
        supplier: "Air France",
        details: { airline_iata: "AF", airline: "Air France", sale_channel: "amadeus", pnr: "AAA111" },
        charge: "item",
      },
      { key: "t2", kind: "expense", label: "Frais de billeterie (2 billets)", amount: 50, charge: "ticketing" },
    ],
  },
  {
    reference: "TB-2099-9003",
    title: "Séjour C",
    lines: [
      { key: "stay", kind: "package", label: "Réservation TB-2099-9003", amount: 210.02, charge: "stay" },
      { key: "c3", kind: "fee", label: "Commission d’agence", amount: 21, charge: "commission" },
    ],
  },
  {
    reference: "TB-2099-9004",
    title: "Séjour D",
    lines: [
      { key: "h4", kind: "hotel", label: "Hôtel D", amount: 660, supplier: "Hôtel D", charge: "item" },
      { key: "e4", kind: "expense", label: "Dépense · Extra", amount: 134.48, charge: "expense" },
      { key: "c4", kind: "fee", label: "Commission d’agence", amount: 79.45, charge: "commission" },
    ],
  },
  {
    reference: "TB-2099-9005",
    title: "Séjour E",
    lines: [
      {
        key: "f5",
        kind: "flight",
        label: "Vol Paris → Nice",
        amount: 1049.85,
        supplier: "Air France",
        details: { airline_iata: "AF", airline: "Air France", sale_channel: "amadeus", pnr: "BBB222" },
        charge: "item",
      },
      { key: "car", kind: "car", label: "Voiture", amount: 337.23, supplier: "EUROPCAR", charge: "item" },
      { key: "t5", kind: "expense", label: "Frais de billeterie (3 billets)", amount: 75, charge: "ticketing" },
      { key: "saf", kind: "fee", label: "Dépense · Contribution SAF", amount: 50, charge: "item" },
      { key: "c5", kind: "fee", label: "Commission d’agence", amount: 151.21, charge: "commission" },
    ],
  },
  {
    reference: "TB-2099-9006",
    title: "Séjour F",
    lines: [
      { key: "h6", kind: "hotel", label: "Hôtel F", amount: 731.9, supplier: "Hôtel F", charge: "item" },
      { key: "c6", kind: "fee", label: "Commission d’agence", amount: 73.19, charge: "commission" },
    ],
  },
  {
    reference: "TB-2099-9007",
    title: "Séjour G",
    lines: [
      { key: "h7", kind: "hotel", label: "Hôtel G", amount: 1685.97, supplier: "Hôtel G", charge: "item" },
      {
        key: "f7a",
        kind: "flight",
        label: "Vol Paris → Tel Aviv",
        amount: 214,
        supplier: "Transavia",
        details: { airline_iata: "TO", airline: "Transavia", sale_channel: "site", pnr: "CCC333" },
        charge: "item",
      },
      {
        key: "f7b",
        kind: "flight",
        label: "Vol Tel Aviv → Paris",
        amount: 285.01,
        supplier: "EL AL",
        details: { airline_iata: "LY", airline: "EL AL", sale_channel: "amadeus", pnr: "DDD444" },
        charge: "item",
      },
      { key: "t7", kind: "expense", label: "Frais de billeterie (2 billets)", amount: 50, charge: "ticketing" },
      { key: "c7", kind: "fee", label: "Commission d’agence", amount: 223.5, charge: "commission" },
    ],
  },
];

function idFor(reference: string, key: string) {
  const n = reference.slice(-4) + key;
  const hex = Buffer.from(n).toString("hex").padEnd(32, "0").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function contextOf(spec: Spec): Mb3mInvoiceContext {
  const bookingId = idFor(spec.reference, "booking");
  const items = spec.lines
    .filter((line) => line.charge !== "stay" && line.charge !== "commission" && line.charge !== "ticketing")
    .map((line) => ({
      id: idFor(spec.reference, line.key),
      kind: line.kind,
      title: line.label,
      supplier: line.supplier || null,
      amount: line.amount,
      details: { supplier_net_eur: line.amount, supplier_currency: "EUR", ...(line.details || {}) },
    }));
  const charges = spec.lines.map((line) => {
    const itemId = idFor(spec.reference, line.key);
    const external =
      line.charge === "stay"
        ? null
        : line.charge === "commission"
          ? `booking:${bookingId}:agency-commission`
          : line.charge === "ticketing"
            ? `booking:${bookingId}:ticketing-fee`
            : line.charge === "expense"
              ? `booking:${bookingId}:expense:${itemId}`
              : `booking:${bookingId}:item:${itemId}`;
    return {
      id: idFor(spec.reference, `tx-${line.key}`),
      direction: "debit" as const,
      status: "posted",
      currency: "EUR",
      amount: line.amount,
      label: line.label,
      external_id: external,
      booking_id: bookingId,
    };
  });
  return buildMb3mInvoiceContext({
    booking: {
      id: bookingId,
      reference: spec.reference,
      title: spec.title,
      currency: "EUR",
      destination: spec.title,
      start_date: "2026-06-01",
      end_date: "2026-06-08",
      status: "confirmed",
      agency_commission: true,
      visible_to_client: true,
      payer_kind: "personal",
      billing_company_id: null,
      agency_fee_rate: 0.1,
    },
    items,
    travelers: [{ first_name: "Alex", last_name: "Martin" }],
    payer: {
      id: "11111111-1111-4111-8111-111111111111",
      first_name: "Alex",
      last_name: "Martin",
      email: "alex@example.invalid",
      billing_email: null,
      billing_address_line: null,
      billing_postal_code: null,
      billing_city: null,
      billing_country: null,
      address_line: "1 rue du Test",
      postal_code: "75001",
      city: "Paris",
      country: "France",
      sex: null,
      birth_date: null,
      nationality: null,
    },
    companies: [],
    charges,
    discountEuros: 0,
  });
}

function soapTotal(contexts: Mb3mInvoiceContext[]) {
  const built = assembleGroupedMb3m(contexts);
  const total = built.lines.reduce((sum, line) => sum + (line.netPriceTotal || 0) + (line.marginUnit || 0), 0);
  return { built, total: Math.round(total * 100) / 100 };
}

describe("facture groupée, aucune ligne perdue", () => {
  const previous = process.env.MB3M_FLIGHT_EURO_COMMISSION;

  it("envoie 14 322,77 €, vols en 22, séjour sans carte et contribution SAF compris", () => {
    process.env.MB3M_FLIGHT_EURO_COMMISSION = "0";
    try {
      const contexts = FOLDERS.map(contextOf);
      const check = mb3mSendCheck(contexts.flatMap((ctx) => ctx.lines));
      assert.equal(check.bloque, true);
      assert.match(check.message || "", /Réservation TB-2099-9003/);
      assert.match(check.message || "", /prix d'achat manquant/);
      assert.equal(check.totalCrm, CRM_TOTAL);
      const stay = contexts[2].lines.find((line) => line.amount === 210.02);
      assert.equal(stay?.activityId, 22);
      assert.equal(stay?.rollup, false);
      assert.equal(stay?.label, "Réservation TB-2099-9003");
      const flights = contexts.flatMap((ctx) => ctx.lines).filter((line) => line.label.startsWith("Vol "));
      assert.equal(flights.length, 4);
      assert.ok(flights.every((line) => line.activityId === 22 && line.held === false && line.providerName !== "Divers terrestre"));
      const saf = contexts[4].lines.find((line) => line.label.includes("SAF") || line.amount === 50 && line.chargeKind === "expense");
      assert.equal(saf?.activityId, 22);
      assert.equal(saf?.customCode ?? null, null);
      assert.notEqual(saf?.label, "Frais Agence Tourisme");
      const fees = contexts.flatMap((ctx) => ctx.lines).filter((line) => line.customCode === "12" || line.customCode === "401");
      assert.ok(fees.every((line) => line.customCode === "12" || line.customCode === "401"));
      assert.equal(contexts.flatMap((ctx) => ctx.lines).some((line) => line.customCode === "13"), false);
      const { built, total } = soapTotal(contexts);
      assert.equal(total, Math.round((CRM_TOTAL - 210.02) * 100) / 100);
      assert.equal(built.skipped.length, 0);
      assert.equal(built.lines.some((line) => line.activityId === 2 || line.activityId === 27 || line.activityId === 1001), false);
    } finally {
      if (previous === undefined) delete process.env.MB3M_FLIGHT_EURO_COMMISSION;
      else process.env.MB3M_FLIGHT_EURO_COMMISSION = previous;
    }
  });
});

describe("contrôle du total MB3M", () => {
  const dropped: Mb3mAccountLine = {
    transactionId: "tx-drop",
    label: "Vol non parti",
    amount: 40,
    activityId: 2,
    held: true,
  };
  const kept: Mb3mAccountLine = {
    transactionId: "tx-keep",
    label: "Hôtel",
    amount: 60,
    activityId: 7,
    providerId: "013428ca-a71c-4d2a-90a7-75c279281f82",
  };

  it("liste la ligne écartée et attend une confirmation", () => {
    const check = mb3mSendCheck([kept, dropped], "TB-2099-9001");
    assert.equal(check.confirmation, true);
    assert.equal(check.bloque, false);
    assert.equal(check.totalCrm, 100);
    assert.equal(check.totalEnvoye, 60);
    assert.equal(check.ecart, 40);
    assert.equal(check.lignes[0]?.dossier, "TB-2099-9001");
    assert.equal(check.lignes[0]?.libelle, "Vol non parti");
    assert.equal(check.lignes[0]?.montant, 40);
    assert.match(check.message || "", /40,00/);
    assert.throws(() => assertMb3mSend(check, false), Mb3mSendBlocked);
    assert.doesNotThrow(() => assertMb3mSend(check, true));
  });

  it("bloque un écart que les lignes listées n’expliquent pas", () => {
    assert.throws(
      () =>
        assertMb3mSoapTotal([kept], [{ netPriceTotal: 50, marginUnit: 0 }], "TB-2099-9001"),
      (error: unknown) => {
        assert.ok(error instanceof Mb3mSendBlocked);
        assert.equal(error.check.bloque, true);
        assert.equal(error.check.confirmation, false);
        assert.match(error.message, /Envoi bloqué/);
        assert.match(error.message, /inexpliqué/);
        return true;
      }
    );
  });
});

describe("coût d’achat et débit Pliant", () => {
  const bookingId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const hotelId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const extraId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

  function priced(input: { purchase?: number; pliantOn: "hotel" | "extra" | "none" }) {
    const costs: TripCost[] = [];
    if (input.pliantOn !== "none") {
      costs.push({
        id: "cost-1",
        bookingId,
        bookingItemId: input.pliantOn === "hotel" ? hotelId : extraId,
        source: "pliant",
        sourceId: "pliant-1",
        amountEur: 134.48,
        originalAmount: 134.48,
        originalCurrency: "EUR",
        supplier: "Commerçant",
        occurredOn: "2026-06-02",
        instrument: "pliant_card",
        instrumentDetail: "4242",
      });
    }
    return buildMb3mInvoiceContext({
      booking: {
        id: bookingId,
        reference: "TB-2099-9018",
        title: "Séjour D",
        currency: "EUR",
        destination: "Séjour D",
        start_date: "2026-06-01",
        end_date: "2026-06-03",
        status: "confirmed",
        agency_commission: false,
        visible_to_client: true,
        payer_kind: "personal",
        billing_company_id: null,
      },
      items: [
        {
          id: hotelId,
          kind: "hotel",
          title: "Hôtel D",
          supplier: "Hôtel D",
          amount: 660,
          details: input.purchase == null ? {} : { supplier_net_eur: input.purchase, supplier_currency: "EUR" },
        },
        { id: extraId, kind: "expense", title: "Extra", amount: 134.48, details: {} },
      ],
      travelers: [],
      payer: null,
      companies: [],
      costs,
      charges: [
        {
          id: "hotel-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 660,
          label: "Hôtel D",
          external_id: `booking:${bookingId}:item:${hotelId}`,
          booking_id: bookingId,
        },
        {
          id: "extra-debit",
          direction: "debit",
          status: "posted",
          currency: "EUR",
          amount: 134.48,
          label: "Dépense · Extra",
          external_id: `booking:${bookingId}:expense:${extraId}`,
          booking_id: bookingId,
        },
      ],
    });
  }

  function netOf(ctx: Mb3mInvoiceContext, label: string) {
    const line = ctx.lines.find((row) => row.label.includes(label));
    if (!line) throw new Error(label);
    const soap = mb3mSoapLines([line], MB3M_MIN_NET)[0];
    return soap?.netPriceUnit;
  }

  it("prend le prix d’achat quand le débit Pliant est plus bas", () => {
    const ctx = priced({ purchase: 500, pliantOn: "hotel" });
    assert.equal(netOf(ctx, "Hôtel"), 500);
  });

  it("garde le débit sur la carte où il est rattaché, et le plancher sur la dépense sans coût", () => {
    const ctx = priced({ pliantOn: "hotel" });
    assert.equal(netOf(ctx, "Hôtel"), 134.48);
    assert.equal(ctx.lines.find((line) => line.label.includes("Extra"))?.purchaseMissing, true);
    assert.equal(mb3mSoapLines(ctx.lines, MB3M_MIN_NET).some((line) => line.label.includes("Extra")), false);
    const sent = mb3mSoapLines(ctx.lines, MB3M_MIN_NET).reduce(
      (sum, line) => sum + line.netPriceTotal + (line.marginUnit || 0),
      0
    );
    assert.equal(Math.round(sent * 100) / 100, 660);
  });
});
