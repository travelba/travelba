import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { groupedInvoiceDocument } from "./grouped-invoice";
import {
  applyComplementLabels,
  complementDeltaLines,
  complementReferenceNote,
  complementSections,
  type ComplementLedgerLine,
} from "./grouped-invoice-complement";

const B0077 = "2037d022-6564-4333-b5eb-eab7f4f542e3";
const B0211 = "dbf4eeab-9f44-4f48-94e5-9c6c26b44aab";
const B0212 = "20958336-f6a6-42e5-bdd2-c514b7282f23";

function line(
  bookingId: string,
  reference: string,
  transactionId: string,
  label: string,
  amount: number,
  createdAt: string,
  updatedAt = createdAt
): ComplementLedgerLine {
  return { bookingId, reference, transactionId, label, amount, createdAt, updatedAt };
}

/** Livre actuel des trois dossiers de FG-2026-0009, après les visas du 7 décembre. */
function raphaelCurrent(): ComplementLedgerLine[] {
  return [
    line(B0077, "TB-2026-0077", "7b191182-6600-4cea-8da5-6924843a0602", "Dépense · Frais de billeterie (1 billet) — TB-2026-0077", 25, "2026-10-13T09:57:40.531Z", "2026-11-30T14:39:55.160Z"),
    line(B0077, "TB-2026-0077", "2ed9b7e5-5ad3-4e4c-8d2a-db7cfed8437a", "Hôtel · Le Méridien Frankfurt — TB-2026-0077", 331, "2026-10-13T09:57:40.615Z", "2026-11-30T14:39:55.160Z"),
    line(B0077, "TB-2026-0077", "01a1c732-208e-4fed-b6b3-2df7143f246b", "Vol · Francfort → Tel Aviv — TB-2026-0077", 894.89, "2026-10-13T09:57:40.691Z", "2026-11-30T14:39:55.160Z"),
    line(B0077, "TB-2026-0077", "ecd9f14c-505f-4947-9a8f-378c831f1e15", "Vol · Tel Aviv → Francfort — TB-2026-0077", 276.2, "2026-10-13T09:57:40.731Z", "2026-11-30T14:39:55.160Z"),
    line(B0211, "TB-2026-0211", "b168ac87-f39d-420c-ba62-41776b2dc153", "Dépense · Frais de billeterie (1 billet) — TB-2026-0211", 25, "2026-11-17T15:40:35.377Z", "2026-12-08T17:12:23.044Z"),
    line(B0211, "TB-2026-0211", "04ae5921-7dfc-4046-9fca-ef46a8989adf", "Vol · Tel Aviv → Addis Abeba — TB-2026-0211", 1852, "2026-11-17T15:40:35.421Z", "2026-12-08T17:12:22.979Z"),
    line(B0211, "TB-2026-0211", "6ffcd98f-1683-4b06-83b5-12bef59afb1d", "Dépense · Frais hôtel — TB-2026-0211", 15, "2026-11-18T10:06:35.108Z", "2026-12-08T17:12:22.843Z"),
    line(B0211, "TB-2026-0211", "05636356-ce25-4265-be3e-d72e55338e8e", "Hôtel · Radisson Blu Anchorage Hotel — TB-2026-0211", 1699.15, "2026-11-18T10:34:17.003Z", "2026-12-08T17:12:23.112Z"),
    line(B0211, "TB-2026-0211", "f4d740fb-81e0-4b16-bc8b-3bc8a6bfc32e", "Dépense · Frais de visa (e-Visa Nigeria) — TB-2026-0211", 65, "2026-12-07T09:17:39.279Z"),
    line(B0211, "TB-2026-0211", "a5bf642d-6216-4f2c-a058-d1a88d6eae3e", "Dépense · Evisa — TB-2026-0211", 253.48, "2026-12-07T09:21:00.747Z"),
    line(B0212, "TB-2026-0212", "0597baa0-2a97-46a4-b5ac-4cdb9040dc30", "Dépense · Frais de billeterie — TB-2026-0212", 25, "2026-11-17T15:41:41.246Z", "2026-12-08T17:12:25.054Z"),
    line(B0212, "TB-2026-0212", "fa3d3174-bff9-49b7-9bf5-fb7981f9b578", "Vol · Tel Aviv → Addis Abeba — TB-2026-0212", 1852, "2026-11-17T15:41:41.291Z", "2026-12-08T17:12:25.120Z"),
    line(B0212, "TB-2026-0212", "62304904-7d0b-410b-9468-2c6f6597b144", "Commission d’agence", 219.55, "2026-11-17T16:01:29.553Z", "2026-12-08T17:12:25.381Z"),
    line(B0212, "TB-2026-0212", "18ff78b3-18c8-4e03-a27f-fbda4b482748", "Dépense · Frais de visa (e-Visa Nigeria) — TB-2026-0212", 65, "2026-12-07T09:17:40.541Z"),
    line(B0212, "TB-2026-0212", "02e892a0-d0a3-41e4-88c9-a454a4411250", "Dépense · Evisa — TB-2026-0212", 253.48, "2026-12-07T09:21:01.347Z"),
  ];
}

test("Raphael : le complément de FG-2026-0009 vaut 668,81 € sans reprendre les paiements", () => {
  const deltas = complementDeltaLines({
    current: raphaelCurrent(),
    invoiceCreatedAt: "2026-11-23T16:20:16.807Z",
    invoiceTotal: 7182.94,
  });
  const total = deltas.reduce((sum, row) => sum + row.amount, 0);
  assert.equal(Math.round(total * 100) / 100, 668.81);
  assert.equal(deltas.some((row) => row.reference === "TB-2026-0077"), false);
  const visas = deltas.filter((row) => /visa|Evisa/i.test(row.label));
  assert.equal(visas.reduce((sum, row) => sum + row.amount, 0), 636.96);
  const commission = deltas.find((row) => row.transactionId === "62304904-7d0b-410b-9468-2c6f6597b144");
  assert.equal(commission?.previousAmount, 187.7);
  assert.equal(commission?.amount, 31.85);
  const edited = applyComplementLabels(deltas, [
    { key: commission?.key, libelle: "Commission d'agence sur visas" },
  ]);
  assert.equal(edited.find((row) => row.amount === 31.85)?.label, "Commission d'agence sur visas");
  const sections = complementSections(edited, new Map());
  const doc = groupedInvoiceDocument({
    number: "FG-2026-0016",
    billTo: ["Nilos Financial Services Ltd."],
    payerLabel: "Nilos Financial Services Ltd.",
    sections,
    walletCredits: [],
    complementOf: complementReferenceNote("FG-2026-0009"),
    now: new Date("2026-12-29T12:00:00.000Z"),
  });
  assert.equal(doc.complementOf, "Complément de FG-2026-0009");
  assert.equal(doc.total, 668.81);
  assert.equal(doc.paid, 0);
  assert.equal(doc.balance, 668.81);
  assert.equal(doc.walletPayments.length, 0);
  assert.match(doc.clientText, /Complément de FG-2026-0009/);
  assert.match(doc.clientText, /Commission d'agence sur visas/);
  assert.equal(doc.sections.some((section) => section.reference === "TB-2026-0077"), false);
});

test("un instantané déjà facturé ne reprend que la hausse", () => {
  const deltas = complementDeltaLines({
    current: [
      line(B0212, "TB-2026-0212", "fee", "Commission d’agence", 219.55, "2026-11-17T16:01:29.553Z"),
      line(B0212, "TB-2026-0212", "visa", "Dépense · Evisa — TB-2026-0212", 253.48, "2026-12-07T09:21:01.347Z"),
    ],
    billed: [{ bookingId: B0212, transactionId: "fee", label: "Commission d’agence", amount: 187.7 }],
    invoiceCreatedAt: "2026-11-23T16:20:16.807Z",
    invoiceTotal: 187.7,
  });
  assert.deepEqual(
    deltas.map((row) => [row.label, row.amount]),
    [
      ["Commission d’agence", 31.85],
      ["Dépense · Evisa — TB-2026-0212", 253.48],
    ]
  );
});

test("régénérer un complément garde son numéro et n’inclut pas ses propres lignes déjà facturées", () => {
  const run = readFileSync(new URL("./grouped-invoice-run.ts", import.meta.url), "utf8");
  assert.match(run, /regenerateGroupedComplement/);
  assert.match(run, /exceptInvoiceId/);
  assert.match(run, /Cette facture n’est pas un complément/);
  const generate = run.slice(run.indexOf("export async function generateGroupedInvoice"), run.indexOf("async function loadGroupedInvoice"));
  assert.match(generate, /snap\.complementOf/);
  assert.match(generate, /regenerateGroupedComplement/);
});

test("le complément et l’action mb3m reprennent le client MB3M de l’origine", () => {
  const run = readFileSync(new URL("./grouped-invoice-run.ts", import.meta.url), "utf8");
  const generate = run.slice(run.indexOf("export async function generateGroupedComplement"), run.indexOf("export function groupedPublicPreview"));
  assert.match(generate, /readGroupedMb3m\(admin, originInvoiceId\)/);
  assert.match(generate, /customerUid: originCustomerUid/);
  const push = run.slice(run.indexOf("export async function pushGroupedInvoiceToMb3m"), run.indexOf("async function groupedInvoiceTarget"));
  assert.match(push, /complementMb3mRetry/);
  assert.match(push, /originCustomerUid/);
  assert.match(push, /complement: Boolean\(retry\)/);
  const sync = run.slice(run.indexOf("async function syncGroupedMb3m"), run.indexOf("async function orderedBookingIds"));
  assert.match(sync, /readSharedMb3mParty\(service, shared\.profile\.id, billingCompanyId\)/);
  assert.match(sync, /originMb3mCustomerUid/);
});
