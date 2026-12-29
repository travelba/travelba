import assert from "node:assert/strict";
import test from "node:test";
import { companyWalletSubject, pickCompanyWallet, spouseBillingWrite } from "./spouse-admin";

const SPOUSE = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";

test("le conjoint, même encore admin, lit son propre compte et pas le wallet société", () => {
  const viewer = {
    id: SPOUSE,
    company_role: "spouse_admin" as const,
    billing_parent_id: null,
    first_name: "Margot",
    last_name: "Amar",
    spending_allowance: 10,
  };
  const wallet = pickCompanyWallet([
    { id: ADMIN, company_role: "admin", billing_parent_id: null, first_name: "Benjamin", last_name: "Amar" },
    { id: "33333333-3333-4333-8333-333333333333", company_role: "member", billing_parent_id: ADMIN },
  ]);
  assert.equal(wallet?.id, ADMIN);
  const linked = companyWalletSubject(viewer, wallet);
  assert.equal(linked.id, SPOUSE);
  assert.equal(linked.company_role, "spouse_admin");
  assert.equal(linked.first_name, "Margot");
  assert.equal(linked.spending_allowance, 10);

  const dropped = companyWalletSubject(viewer, null);
  assert.equal(dropped.id, SPOUSE);
  assert.equal(dropped.company_role, "spouse_admin");

  const particulier = companyWalletSubject({ ...viewer, company_role: null }, wallet);
  assert.equal(particulier.id, SPOUSE);
  assert.equal(pickCompanyWallet([{ id: SPOUSE, company_role: "spouse_admin" }]), null);
});

test("la facturation recopiée ne change pas le rôle conjoint admin", () => {
  const fromAdmin = spouseBillingWrite(
    { company_role: "admin", billing_parent_id: null, iban: "FR00", zero_fees: false },
    "spouse_admin"
  );
  assert.equal("company_role" in fromAdmin, false);
  assert.equal("billing_parent_id" in fromAdmin, false);
  assert.equal(fromAdmin.iban, "FR00");

  const fromSpouse = spouseBillingWrite(
    { company_role: "spouse_admin", billing_parent_id: null, iban: "FR00" },
    "admin"
  );
  assert.equal("company_role" in fromSpouse, false);
  assert.equal(fromSpouse.iban, "FR00");

  const copied = spouseBillingWrite({ company_role: "admin", iban: "FR00" }, null);
  assert.equal(copied.company_role, "admin");
});
