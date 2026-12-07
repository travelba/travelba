import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyRevolutToCustomer,
  autoMatchUnmatchedRevolut,
  revolutAutoCreditPlan,
  ibanMatchKey,
  matchReasonLabel,
  matchTokens,
  normalizeMatchText,
  proposeRevolutCredit,
  scoreRevolutMatches,
  suggestedCustomerId,
  suggestionsForCustomer,
  tokensSpell,
  type RevolutMatchCustomer,
} from "./revolut-match";
import type { CrmCustomer, CrmRevolutTransaction } from "./types";

function customer(
  partial: Partial<CrmCustomer> & Pick<CrmCustomer, "id" | "first_name" | "last_name">
): RevolutMatchCustomer {
  return {
    id: partial.id,
    first_name: partial.first_name,
    last_name: partial.last_name,
    company_name: partial.company_name ?? null,
    iban: partial.iban ?? null,
  };
}

function row(
  partial: Partial<CrmRevolutTransaction> & Pick<CrmRevolutTransaction, "id">
): CrmRevolutTransaction {
  return {
    id: partial.id,
    revolut_transaction_id: partial.revolut_transaction_id || `rev-${partial.id}`,
    amount: partial.amount ?? 100,
    currency: partial.currency || "EUR",
    direction: partial.direction || "credit",
    counterparty_name: partial.counterparty_name ?? null,
    counterparty_iban: partial.counterparty_iban ?? null,
    reference: partial.reference ?? null,
    booked_at: partial.booked_at ?? "2026-09-01T10:00:00Z",
    raw: partial.raw ?? {},
    category: partial.category,
    stripe_line: partial.stripe_line,
    parent_id: partial.parent_id,
    matched_customer_id: null,
    matched_transaction_id: null,
    status: partial.status || "unmatched",
    created_at: "",
    updated_at: "",
  };
}

describe("revolut-match", () => {
  it("normalizes accents and punctuation", () => {
    assert.equal(normalizeMatchText("Boukris SAS"), "boukrissas");
    assert.equal(normalizeMatchText("BÉNJAMIN"), "benjamin");
  });

  it("auto-matches unique full name in counterparty", () => {
    const customers = [
      customer({ id: "1", first_name: "Benjamin", last_name: "Boukris" }),
      customer({ id: "2", first_name: "Alice", last_name: "Martin" }),
    ];
    const result = scoreRevolutMatches(
      { counterparty_name: "BENJAMIN BOUKRIS", reference: null },
      customers
    );
    assert.equal(result.autoCustomerId, null);
    assert.equal(suggestedCustomerId(result.candidates), "1");
    assert.equal(result.candidates[0]?.reason, "full_name");
  });

  it("auto-matches unique last name only when unique in CRM", () => {
    const customers = [
      customer({ id: "1", first_name: "Benjamin", last_name: "Boukris" }),
      customer({ id: "2", first_name: "Alice", last_name: "Martin" }),
    ];
    const result = scoreRevolutMatches(
      { counterparty_name: "BOUKRIS", reference: "VIR SEPA" },
      customers
    );
    assert.equal(result.autoCustomerId, null);
    assert.equal(suggestedCustomerId(result.candidates), "1");
    assert.equal(result.candidates[0]?.reason, "unique_last_name");
  });

  it("does not auto-match ambiguous last name", () => {
    const customers = [
      customer({ id: "1", first_name: "Benjamin", last_name: "Dupont" }),
      customer({ id: "2", first_name: "Marie", last_name: "Dupont" }),
    ];
    const result = scoreRevolutMatches(
      { counterparty_name: "DUPONT", reference: null },
      customers
    );
    assert.equal(result.autoCustomerId, null);
    assert.equal(result.candidates.length, 2);
    assert.ok(result.candidates.every((c) => c.score < 90));
  });

  it("auto-matches unique company name", () => {
    const customers = [
      customer({
        id: "1",
        first_name: "Benjamin",
        last_name: "Boukris",
        company_name: "Boukris SAS",
      }),
      customer({ id: "2", first_name: "Alice", last_name: "Martin", company_name: "Autre SARL" }),
    ];
    const result = scoreRevolutMatches(
      { counterparty_name: "BOUKRIS SAS", reference: null },
      customers
    );
    assert.equal(result.autoCustomerId, null);
    assert.equal(suggestedCustomerId(result.candidates), "1");
    assert.equal(result.candidates[0]?.reason, "company_name");
  });

  it("suggests rows for a given customer", () => {
    const c = customer({
      id: "1",
      first_name: "Benjamin",
      last_name: "Boukris",
      company_name: "Boukris SAS",
    });
    const rows = [
      row({ id: "a", counterparty_name: "BOUKRIS SAS" }),
      row({ id: "b", counterparty_name: "INCONNU SA" }),
      row({ id: "c", counterparty_name: "BOUKRIS", status: "matched" }),
      row({ id: "d", counterparty_name: "BOUKRIS SAS", direction: "debit" }),
    ];
    const suggestions = suggestionsForCustomer(c, rows);
    assert.equal(suggestions.length, 1);
    assert.equal(suggestions[0].row.id, "a");
  });

  it("matches the sender even if the stored name is the designation", () => {
    const customers = [
      customer({
        id: "1",
        first_name: "Benjamin",
        last_name: "Boukris",
        company_name: "Boukris SAS",
      }),
      customer({ id: "2", first_name: "Alice", last_name: "Martin" }),
    ];
    const result = scoreRevolutMatches(
      {
        counterparty_name: "Acompte stage",
        reference: "Acompte stage",
        raw: { legs: [{ description: "Payment from Boukris SAS" }] },
      },
      customers
    );
    assert.equal(result.autoCustomerId, null);
    assert.equal(suggestedCustomerId(result.candidates), "1");
    assert.equal(result.candidates[0]?.reason, "company_name");
  });

  it("labels reasons in French", () => {
    assert.equal(matchReasonLabel("company_name"), "Société");
    assert.equal(matchReasonLabel("unique_last_name"), "Nom de famille unique");
    assert.equal(matchReasonLabel("iban"), "IBAN du client");
  });

  it("compare des mots entiers, jamais des sous-chaînes", () => {
    assert.deepEqual(matchTokens("Payment from Jean-Pierre MARTINEAU"), ["payment", "from", "jean", "pierre", "martineau"]);
    assert.deepEqual(matchTokens("VIR DUPONT2026 MARTIN123 4x"), ["vir", "dupont", "2026", "martin", "123", "4", "x"]);
    assert.equal(tokensSpell(["jean", "martineau"], "jeanmartin"), false);
    assert.equal(tokensSpell(["jean", "martin"], "jeanmartin"), true);
    assert.equal(tokensSpell(["jean", "pierre", "martin"], "jeanpierremartin"), true);
    assert.equal(tokensSpell(["le", "roy"], "leroy"), true);
    assert.equal(tokensSpell(["leroy"], "roy"), false);
    assert.equal(tokensSpell(["royal", "hotel"], "roy"), false);
    assert.equal(tokensSpell([], "roy"), false);
    assert.equal(tokensSpell(["roy"], ""), false);
  });

  it("Jean Martineau ne crédite pas Jean Martin", () => {
    const customers = [
      customer({ id: "1", first_name: "Jean", last_name: "Martin" }),
      customer({ id: "2", first_name: "Alice", last_name: "Boukris" }),
    ];
    const result = scoreRevolutMatches({ counterparty_name: "JEAN MARTINEAU", reference: "VIR SEPA" }, customers);
    assert.equal(result.autoCustomerId, null);
    assert.equal(result.candidates.length, 0);
    const exact = scoreRevolutMatches({ counterparty_name: "JEAN MARTIN", reference: null }, customers);
    assert.equal(exact.autoCustomerId, null);
    assert.equal(suggestedCustomerId(exact.candidates), "1");
    assert.equal(exact.candidates[0]?.reason, "full_name");
  });

  it("Roy ne matche ni Leroy ni Royal Hotel, mais Le Roy écrit en deux mots", () => {
    const customers = [
      customer({ id: "1", first_name: "Paul", last_name: "Roy" }),
      customer({ id: "2", first_name: "Alice", last_name: "Boukris" }),
    ];
    for (const name of ["LEROY", "ROYAL HOTEL", "Payment from Leroy Merlin"]) {
      const result = scoreRevolutMatches({ counterparty_name: name, reference: null }, customers);
      assert.equal(result.autoCustomerId, null, name);
      assert.equal(result.candidates.length, 0, name);
    }
    const spaced = scoreRevolutMatches(
      { counterparty_name: "LE ROY", reference: null },
      [customer({ id: "3", first_name: "Paul", last_name: "Le Roy" }), customers[1]]
    );
    assert.equal(spaced.autoCustomerId, null);
    assert.equal(suggestedCustomerId(spaced.candidates), "3");
    assert.equal(spaced.candidates[0]?.reason, "unique_last_name");
  });

  it("un nom collé à des chiffres dans la désignation est reconnu", () => {
    const customers = [
      customer({ id: "1", first_name: "Benjamin", last_name: "Dupont" }),
      customer({ id: "2", first_name: "Alice", last_name: "Martin" }),
    ];
    const result = scoreRevolutMatches({ counterparty_name: null, reference: "DUPONT2026" }, customers);
    assert.equal(result.autoCustomerId, null);
    assert.equal(suggestedCustomerId(result.candidates), "1");
    assert.equal(result.candidates[0]?.reason, "unique_last_name");
    const full = scoreRevolutMatches({ counterparty_name: "ALICE MARTIN123", reference: null }, customers);
    assert.equal(full.autoCustomerId, null);
    assert.equal(suggestedCustomerId(full.candidates), "2");
    assert.equal(full.candidates[0]?.reason, "full_name");
  });

  it("deux homonymes : aucune présélection", () => {
    const customers = [
      customer({ id: "1", first_name: "Benjamin", last_name: "Dupont" }),
      customer({ id: "2", first_name: "Marie", last_name: "Dupont" }),
    ];
    const result = scoreRevolutMatches({ counterparty_name: "DUPONT", reference: null }, customers);
    assert.equal(result.candidates.length, 2);
    assert.equal(suggestedCustomerId(result.candidates), "");
    assert.equal(result.autoCustomerId, null);
    const twoStrong = scoreRevolutMatches(
      { counterparty_name: "Benjamin Dupont et Marie Dupont", reference: null },
      customers
    );
    assert.ok(twoStrong.candidates.every((c) => c.score === 100));
    assert.equal(suggestedCustomerId(twoStrong.candidates), "");
    assert.equal(twoStrong.autoCustomerId, null);
  });

  it("présélectionne seulement un candidat certain et unique", () => {
    assert.equal(suggestedCustomerId([]), "");
    assert.equal(suggestedCustomerId([{ customer_id: "a", score: 55 }]), "");
    assert.equal(suggestedCustomerId([{ customer_id: "a", score: 80 }, { customer_id: "b", score: 55 }]), "");
    assert.equal(suggestedCustomerId([{ customer_id: "a", score: 90 }, { customer_id: "b", score: 55 }]), "a");
    assert.equal(suggestedCustomerId([{ customer_id: "a", score: 100 }, { customer_id: "b", score: 90 }]), "");
  });

  it("l’IBAN du client l’emporte, espaces et casse ignorés", () => {
    assert.equal(ibanMatchKey("fr76 3000 6000 0112 3456 7890 189"), "FR7630006000011234567890189");
    assert.equal(ibanMatchKey("12345678"), "");
    assert.equal(ibanMatchKey(null), "");
    const customers = [
      customer({ id: "1", first_name: "Benjamin", last_name: "Dupont", iban: "FR76 3000 6000 0112 3456 7890 189" }),
      customer({ id: "2", first_name: "Marie", last_name: "Dupont" }),
    ];
    const result = scoreRevolutMatches(
      { counterparty_name: "DUPONT", reference: "Acompte", counterparty_iban: "fr7630006000011234567890189" },
      customers
    );
    assert.equal(result.autoCustomerId, null);
    assert.equal(suggestedCustomerId(result.candidates), "1");
    assert.equal(result.candidates[0]?.reason, "iban");
    assert.equal(result.candidates[0]?.score, 100);
    const noName = scoreRevolutMatches(
      { counterparty_name: null, reference: null, counterparty_iban: "FR7630006000011234567890189" },
      customers
    );
    assert.equal(noName.autoCustomerId, null);
    assert.equal(suggestedCustomerId(noName.candidates), "1");
    const otherIban = scoreRevolutMatches(
      { counterparty_name: "DUPONT", reference: null, counterparty_iban: "FR7630006000011234567890999" },
      customers
    );
    assert.equal(otherIban.autoCustomerId, null);
  });

  it("sur la fiche, un homonyme ailleurs dans le CRM retire la certitude", () => {
    const benjamin = customer({ id: "1", first_name: "Benjamin", last_name: "Dupont" });
    const population = [benjamin, customer({ id: "2", first_name: "Marie", last_name: "Dupont" })];
    const rows = [row({ id: "a", counterparty_name: "DUPONT" }), row({ id: "b", counterparty_name: "BENJAMIN DUPONT" })];
    const alone = suggestionsForCustomer(benjamin, rows);
    assert.equal(alone.length, 2);
    assert.ok(alone.every((s) => s.certain));
    const withHomonym = suggestionsForCustomer(benjamin, rows, population);
    assert.equal(withHomonym.length, 2);
    assert.equal(withHomonym.find((s) => s.row.id === "b")?.certain, true);
    assert.equal(withHomonym.find((s) => s.row.id === "a")?.certain, false);
  });

  it("crédite le virement en entier, sans débit de commission", async () => {
    const inserts: { table: string; row: Record<string, unknown> }[] = [];
    const admin = {
      from(table: string) {
        return {
          insert(payload: Record<string, unknown>) {
            inserts.push({ table, row: payload });
            const result = { data: { id: "tx-1", ...payload }, error: null };
            return {
              select() {
                return { single: async () => result };
              },
            };
          },
          update() {
            return { eq: async () => ({ error: null }) };
          },
          select() {
            const chain = {
              eq() {
                return chain;
              },
              limit() {
                return chain;
              },
              maybeSingle: async () => ({ data: null, error: null }),
              then(resolve: (value: { data: unknown; error: null }) => void) {
                resolve({ data: [], error: null });
              },
            };
            return chain;
          },
        };
      },
    };
    const credit = row({
      id: "inbox-1",
      revolut_transaction_id: "rev-1000",
      amount: 1000,
      counterparty_name: "BENJAMIN BOUKRIS",
    });
    const result = await applyRevolutToCustomer(admin, credit, "customer-1");
    assert.equal(result.ok, true);
    assert.equal(inserts.length, 1);
    assert.equal(inserts[0]?.table, "crm_transactions");
    assert.equal(inserts[0]?.row.direction, "credit");
    assert.equal(inserts[0]?.row.kind, "transfer");
    assert.equal(inserts[0]?.row.amount, 1000);
    assert.equal(inserts[0]?.row.external_id, "rev-1000");
    assert.equal(
      inserts.some((entry) => String(entry.row.external_id || "").includes("agency-fee")),
      false
    );
    assert.equal(inserts[0]?.row.billing_company_id, undefined);
  });

  it("crédite avec un dossier, ou seulement le payeur", async () => {
    const inserts: { table: string; row: Record<string, unknown> }[] = [];
    const admin = {
      from(table: string) {
        return {
          insert(payload: Record<string, unknown>) {
            inserts.push({ table, row: payload });
            const result = { data: { id: `tx-${inserts.length}`, ...payload }, error: null };
            return {
              select() {
                return { single: async () => result };
              },
            };
          },
          update() {
            return { eq: async () => ({ error: null }) };
          },
          select() {
            const chain = {
              eq() {
                return chain;
              },
              then(resolve: (value: { data: unknown; error: null }) => void) {
                resolve({ data: [], error: null });
              },
            };
            return chain;
          },
        };
      },
    };
    const dossier = "33333333-3333-4333-8333-333333333333";
    const societe = "11111111-1111-4111-8111-111111111111";
    const withBooking = await applyRevolutToCustomer(
      admin,
      row({ id: "inbox-dossier", revolut_transaction_id: "rev-dossier", amount: 2100 }),
      "customer-1",
      null,
      { bookingId: dossier, payerKind: "personal", companyId: null }
    );
    assert.equal(withBooking.ok, true);
    assert.equal(inserts[0]?.row.booking_id, dossier);
    assert.equal(inserts[0]?.row.payer_kind, "personal");
    assert.equal(inserts[0]?.row.billing_company_id, undefined);
    assert.equal(inserts[0]?.row.amount, 2100);

    const accountOnly = await applyRevolutToCustomer(
      admin,
      row({ id: "inbox-compte", revolut_transaction_id: "rev-compte", amount: 2100 }),
      "customer-1",
      societe,
      { bookingId: null, payerKind: "company", companyId: societe }
    );
    assert.equal(accountOnly.ok, true);
    assert.equal(inserts[1]?.row.booking_id, null);
    assert.equal(inserts[1]?.row.payer_kind, "company");
    assert.equal(inserts[1]?.row.billing_company_id, societe);
    assert.equal(inserts[1]?.row.customer_id, "customer-1");
    assert.equal(inserts[1]?.row.direction, "credit");
  });

  it("deux comptes : le virement attend le choix, puis se pose sur le compte indiqué", async () => {
    const inserts: { table: string; row: Record<string, unknown> }[] = [];
    const companies = [
      { id: "rba", funding: "advance" },
      { id: "pro", funding: "pro" },
    ];
    const admin = {
      from(table: string) {
        return {
          insert(payload: Record<string, unknown>) {
            inserts.push({ table, row: payload });
            const result = { data: { id: "tx-2", ...payload }, error: null };
            return { select() { return { single: async () => result }; } };
          },
          update() {
            return { eq: async () => ({ error: null }) };
          },
          select() {
            const chain = {
              eq() {
                return chain;
              },
              then(resolve: (value: { data: unknown; error: null }) => void) {
                resolve({ data: table === "crm_billing_companies" ? companies : [], error: null });
              },
            };
            return chain;
          },
        };
      },
    };
    const credit = row({ id: "inbox-2", revolut_transaction_id: "rev-2000", amount: 500 });
    const waiting = await applyRevolutToCustomer(admin, credit, "customer-1");
    assert.equal(waiting.ok, false);
    if (!waiting.ok) assert.equal(waiting.error, "account_required");
    assert.equal(inserts.length, 0);
    const posted = await applyRevolutToCustomer(admin, credit, "customer-1", "pro");
    assert.equal(posted.ok, true);
    assert.equal(inserts[0]?.row.billing_company_id, "pro");
    assert.equal(inserts[0]?.row.payer_kind, "company");
  });

  it("aucun crédit n’est écrit sans validation, quel que soit le score", async () => {
    const people = [
      customer({ id: "client", first_name: "Camille", last_name: "Client" }),
      customer({
        id: "nom",
        first_name: "Camille",
        last_name: "Martin",
        company_name: "Atelier Exemple",
        iban: "FR76 3000 6000 0112 3456 7890 189",
      }),
    ];
    const rows = [
      { counterparty_name: "Stripe", reference: "ENCAISSEMENT CLIENT" },
      { counterparty_name: "CAMILLE MARTIN", reference: null },
      { counterparty_name: "ATELIER EXEMPLE", reference: null },
      { counterparty_name: null, reference: null, counterparty_iban: "FR7630006000011234567890189" },
    ];
    const inserts: string[] = [];
    const admin = {
      from() {
        return {
          insert() {
            inserts.push("crm_transactions");
            throw new Error("écriture interdite");
          },
        };
      },
    };
    for (const partial of rows) {
      const scored = scoreRevolutMatches(partial, people);
      assert.equal(scored.autoCustomerId, null);
      const stripe = partial.counterparty_name === "Stripe";
      assert.equal(scored.candidates.length >= 1, !stripe);
      if (scored.autoCustomerId) {
        await applyRevolutToCustomer(admin, row({ id: "inbox", ...partial }), scored.autoCustomerId);
      }
    }
    assert.deepEqual(revolutAutoCreditPlan(rows, people), []);
    assert.equal(inserts.length, 0);
    const auto = await autoMatchUnmatchedRevolut();
    assert.equal(auto.matched, 0);
    assert.equal(auto.scanned, 0);
  });

  it("ne crédite pas un intérêt et crédite le brut d’une ligne Stripe", async () => {
    let writes = 0;
    const blocked = await applyRevolutToCustomer(
      {
        from() {
          return {
            insert() {
              writes += 1;
              throw new Error("interdit");
            },
          };
        },
      },
      row({ id: "interet", amount: 2.13, category: "interet" }),
      "customer-1"
    );
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.error, "not_collectable");
    assert.equal(writes, 0);

    const inserts: Record<string, unknown>[] = [];
    const admin = {
      from(table: string) {
        const api = {
          select() {
            return api;
          },
          eq() {
            return api;
          },
          update() {
            return api;
          },
          insert(payload: Record<string, unknown>) {
            inserts.push({ table, ...payload });
            return {
              select() {
                return { single: async () => ({ data: { id: "tx-brut", ...payload }, error: null }) };
              },
            };
          },
          maybeSingle: async () => ({ data: null, error: null }),
          then(resolve: (value: { data: unknown; error: null }) => void) {
            resolve({ data: [], error: null });
          },
        };
        return api;
      },
    };
    const credited = await applyRevolutToCustomer(
      admin,
      row({
        id: "ligne",
        amount: 600,
        category: "stripe_paiement",
        counterparty_name: "Camille Martin",
        stripe_line: {
          kind: "paiement",
          payment_intent_id: "pi_test",
          name: "Camille Martin",
          gross: 600,
          fee: 15,
          net: 585,
          customer_id: "customer-1",
          booking_id: "22222222-2222-4222-8222-222222222222",
        },
      }),
      "customer-1"
    );
    assert.equal(credited.ok, true);
    assert.equal(inserts[0]?.amount, 600);
    assert.equal(inserts[0]?.source, "stripe");
    assert.equal(inserts[0]?.external_id, "pi_test");
    assert.equal(inserts[0]?.booking_id, "22222222-2222-4222-8222-222222222222");
    assert.equal(inserts.some((row) => row.direction === "debit"), false);
  });

  it("crédite le compte société, avec ou sans dossier", async () => {
    const inserts: { table: string; row: Record<string, unknown> }[] = [];
    const admin = {
      from(table: string) {
        return {
          insert(payload: Record<string, unknown>) {
            inserts.push({ table, row: payload });
            const result = { data: { id: `tx-${inserts.length}`, ...payload }, error: null };
            return { select() { return { single: async () => result }; } };
          },
          update() {
            return { eq: async () => ({ error: null }) };
          },
        };
      },
    };
    const company = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const withoutStay = await applyRevolutToCustomer(
      admin,
      row({ id: "inbox-societe", revolut_transaction_id: "rev-societe", amount: 4200, counterparty_name: "Nilos Financial Services" }),
      "eytan",
      null,
      { bookingId: null, payerKind: "company", sharedCompanyId: company }
    );
    assert.equal(withoutStay.ok, true);
    assert.equal(inserts[0]?.row.company_id, company);
    assert.equal(inserts[0]?.row.payer_kind, "company");
    assert.equal(inserts[0]?.row.booking_id, null);
    assert.equal(inserts[0]?.row.billing_company_id, null);
    assert.equal(inserts[0]?.row.customer_id, "eytan");
    const withStay = await applyRevolutToCustomer(
      admin,
      row({ id: "inbox-dossier-societe", revolut_transaction_id: "rev-dossier-societe", amount: 1800 }),
      "raphael",
      null,
      { bookingId: "dossier-0211", payerKind: "company", sharedCompanyId: company }
    );
    assert.equal(withStay.ok, true);
    assert.equal(inserts[1]?.row.booking_id, "dossier-0211");
    assert.equal(inserts[1]?.row.company_id, company);
  });
});

describe("virements à encaisser du 7 décembre", () => {
  const ENERGY = "bfb41b87-3525-5ee5-8611-1ca40a72c921";
  const ENERGY_CO = "6199c3fe-088a-5ba3-b63f-a344d478ca3c";
  const SOBRY = "01096596-9e9e-4687-849c-28a5524283b9";
  const SANIA = "477a3ff6-697c-4ef7-8eea-ca4eac89bea5";
  const AMATERASU = "37469e40-4e2e-4837-94ba-445c6736f004";
  const NASSER = "94246133-dc73-4eb9-b2e4-3383854ea746";
  const NAS = "e4fd7fc7-ad62-5376-85d7-0b98ffafea47";
  const customers: RevolutMatchCustomer[] = [
    {
      id: ENERGY,
      first_name: "Contact",
      last_name: "Energy Ouest",
      company_name: "Energy Ouest",
      billing_companies: [{ id: ENERGY_CO, company_name: "Energy Ouest" }],
    },
    {
      id: SOBRY,
      first_name: "Contact",
      last_name: "SOBRY ENERGY",
      company_name: "SOBRY ENERGY",
      billing_companies: [{ id: "sobry-co", company_name: "SOBRY ENERGY" }],
    },
    {
      id: SANIA,
      first_name: "Sania",
      last_name: "Ramadane",
      company_name: "AMATERASU PROD",
      billing_companies: [{ id: AMATERASU, company_name: "AMATERASU PROD" }],
    },
    {
      id: NASSER,
      first_name: "Nasser",
      last_name: "Goulamhoussen",
      company_name: null,
      billing_companies: [{ id: NAS, company_name: "NAS PRODUCTION" }],
    },
  ];

  it("Energies Ouest et la facture 2296 proposent Energy Ouest, sans crédit", () => {
    const byName = proposeRevolutCredit(
      { counterparty_name: "S.a.s. Energies Ouest", reference: "ACOMPTE FAC 002296" },
      customers
    );
    assert.equal(byName.autoCustomerId, null);
    assert.equal(byName.selectedCustomerId, ENERGY);
    assert.equal(byName.billingCompanyId, ENERGY_CO);
    assert.equal(byName.candidates[0]?.reason, "company_name");
    assert.ok((byName.candidates[0]?.score || 0) >= 90);
    assert.ok((byName.candidates[0]?.score || 0) < 95);
    assert.equal(byName.candidates.some((item) => item.customer_id === SOBRY), false);

    const byInvoice = proposeRevolutCredit(
      { counterparty_name: "S.a.s. Energies Ouest", reference: "ACOMPTE FAC 002296" },
      customers,
      { customerId: ENERGY, billingCompanyId: ENERGY_CO }
    );
    assert.equal(byInvoice.autoCustomerId, null);
    assert.equal(byInvoice.selectedCustomerId, ENERGY);
    assert.equal(byInvoice.billingCompanyId, ENERGY_CO);
    assert.equal(byInvoice.candidates[0]?.reason, "piece");
    assert.equal(byInvoice.candidates[0]?.score, 98);
    assert.match(byInvoice.candidates[0]?.label || "", /Energy Ouest/);
  });

  it("S.a.s. Amaterasu Prod présélectionne Sania même sans compte société", () => {
    const result = proposeRevolutCredit({ counterparty_name: "S.a.s. Amaterasu Prod", reference: null }, customers);
    assert.equal(result.autoCustomerId, null);
    assert.equal(result.selectedCustomerId, SANIA);
    assert.equal(result.billingCompanyId, AMATERASU);
    assert.equal(result.candidates[0]?.reason, "company_name");
    assert.equal(result.candidates[0]?.score, 95);
  });

  it("Nas Production retrouve la société de facturation, pas le nom vide de la fiche", () => {
    const result = proposeRevolutCredit(
      { counterparty_name: "Nas Production", reference: "VIR DE NAS PRODUCTION" },
      customers
    );
    assert.equal(result.autoCustomerId, null);
    assert.equal(result.selectedCustomerId, NASSER);
    assert.equal(result.billingCompanyId, NAS);
    assert.match(result.candidates[0]?.label || "", /NAS PRODUCTION/);
    assert.equal(result.candidates[0]?.score, 95);
  });

  it("Sas Paf Lease ne propose personne", () => {
    const result = proposeRevolutCredit(
      { counterparty_name: "Sas   Paf Lease", reference: "mipim 2027" },
      customers
    );
    assert.equal(result.autoCustomerId, null);
    assert.equal(result.candidates.length, 0);
    assert.equal(result.selectedCustomerId, "");
    assert.equal(result.billingCompanyId, null);
  });
});
