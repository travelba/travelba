import assert from "node:assert/strict";
import test from "node:test";
import { initialCreditChoice, pendingSharedCompany } from "./shared-company-credit";
import {
  canonicalInvoiceNumber,
  invoiceNumbersIn,
  resolveInvoiceNumbers,
  resolveStoredInvoice,
  type Mb3mPartyLink,
  type StoredMb3mInvoice,
} from "./revolut-invoice";

const ENERGY = "bfb41b87-3525-5ee5-8611-1ca40a72c921";
const ENERGY_CO = "6199c3fe-088a-5ba3-b63f-a344d478ca3c";
const UID = "88c34835-4023-4af7-b18c-7124bffe8144";

const party: Mb3mPartyLink = {
  customerId: ENERGY,
  billingCompanyId: ENERGY_CO,
  mb3mUid: UID,
  realm: "production",
};

test("FAC, FACTURE, N°, INV et les zéros de tête désignent 2296", () => {
  assert.deepEqual(invoiceNumbersIn("ACOMPTE FAC 002296"), ["2296"]);
  assert.deepEqual(invoiceNumbersIn("FACTURE 2296"), ["2296"]);
  assert.deepEqual(invoiceNumbersIn("FACT 002296"), ["2296"]);
  assert.deepEqual(invoiceNumbersIn("INV-002296"), ["2296"]);
  assert.deepEqual(invoiceNumbersIn("N°002296"), ["2296"]);
  assert.deepEqual(invoiceNumbersIn("mipim 2027"), []);
  assert.deepEqual(invoiceNumbersIn("20429.00"), []);
  assert.equal(canonicalInvoiceNumber("002296"), "2296");
});

test("la facture locale passe par le compte MB3M avant tout appel", async () => {
  const stored: StoredMb3mInvoice[] = [
    { number: "002296", customerUid: UID, realm: "production" },
  ];
  let remote = 0;
  const hints = await resolveInvoiceNumbers(["2296"], stored, [party], async () => {
    remote += 1;
    return "ne-pas-appeler";
  });
  assert.equal(remote, 0);
  assert.equal(hints.get("2296")?.customerId, ENERGY);
  assert.equal(hints.get("2296")?.billingCompanyId, ENERGY_CO);
});

test("sans pièce locale, la lecture MB3M retrouve la fiche et n’écrit rien", async () => {
  const calls: string[] = [];
  const hints = await resolveInvoiceNumbers(
    ["2296"],
    [],
    [],
    async (number) => {
      calls.push(number);
      return UID;
    },
    async () => [party]
  );
  assert.deepEqual(calls, ["2296"]);
  assert.equal(hints.get("2296")?.customerId, ENERGY);
  assert.equal(hints.get("2296")?.billingCompanyId, ENERGY_CO);
  assert.equal(resolveStoredInvoice("2296", [], [party]), null);
});

test("deux fiches pour la même facture ne sont pas départagées", () => {
  const other: Mb3mPartyLink = { ...party, customerId: "autre", mb3mUid: "uid-2" };
  const found = resolveStoredInvoice(
    "2296",
    [
      { number: "2296", customerId: ENERGY, realm: "production" },
      { number: "2296", customerId: "autre", realm: "production" },
    ],
    [party, other]
  );
  assert.equal(found, "ambiguous");
});

test("Energies Ouest dit qu’un compte société manque, et la personne reste choisie", () => {
  const pending = pendingSharedCompany("S.a.s. Energies Ouest ACOMPTE FAC 002296", [], [
    { customerId: ENERGY, legalName: "Energy Ouest", siret: null, sharedCompanyId: null },
  ]);
  assert.equal(pending?.legalName, "Energy Ouest");
  assert.match(pending?.detail || "", /Compte société à créer/);
  assert.match(pending?.detail || "", /Rien n’est créé/);
  assert.deepEqual(initialCreditChoice({ companyIds: [], personId: ENERGY }), { kind: "person", id: ENERGY });
});
