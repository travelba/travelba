import assert from "node:assert/strict";
import test from "node:test";
import { isLooseCredit } from "./attach-credit";
import {
  BOOKING_AND_PAYER_REQUIRED,
  COMPANY_REQUIRED,
  NO_BOOKING_OPTION,
  PAYER_REQUIRED,
  creditTargetError,
  postedCreditShape,
} from "./credit-target";
import { owedByPayer } from "./payer";

const CLIENT = "22222222-2222-4222-8222-222222222222";
const DOSSIER = "33333333-3333-4333-8333-333333333333";
const SOCIETE = "11111111-1111-4111-8111-111111111111";

test("le sélecteur nomme le crédit sans dossier", () => {
  assert.equal(NO_BOOKING_OPTION, "Sans dossier (crédit au compte du client)");
});

test("un crédit avec dossier et payeur entre sur le dossier", () => {
  const posted = postedCreditShape({
    customerId: CLIENT,
    amount: 2100,
    currency: "EUR",
    target: { bookingId: DOSSIER, payerKind: "company", companyId: SOCIETE },
  });
  assert.equal(posted.ok, true);
  if (!posted.ok) return;
  assert.equal(posted.row.booking_id, DOSSIER);
  assert.equal(posted.row.payer_kind, "company");
  assert.equal(posted.row.billing_company_id, SOCIETE);
  assert.equal(posted.row.direction, "credit");
  assert.equal(posted.row.customer_id, CLIENT);
  assert.equal(posted.row.amount, 2100);
  assert.equal(
    isLooseCredit({
      direction: posted.row.direction,
      status: posted.row.status,
      booking_id: posted.row.booking_id,
      payer_kind: posted.row.payer_kind,
      billing_company_id: posted.row.billing_company_id,
    }),
    false
  );
});

test("un crédit sans dossier reste au compte du payeur", () => {
  const company = postedCreditShape({
    customerId: CLIENT,
    amount: 2100,
    currency: "EUR",
    target: { bookingId: "", payerKind: "company", companyId: SOCIETE },
  });
  assert.equal(company.ok, true);
  if (!company.ok) return;
  assert.equal(company.row.booking_id, null);
  assert.equal(company.row.payer_kind, "company");
  assert.equal(company.row.billing_company_id, SOCIETE);
  assert.equal(
    isLooseCredit({
      direction: company.row.direction,
      status: company.row.status,
      booking_id: company.row.booking_id,
      payer_kind: company.row.payer_kind,
      billing_company_id: company.row.billing_company_id,
    }),
    false
  );

  const personal = postedCreditShape({
    customerId: CLIENT,
    amount: 80,
    currency: "EUR",
    target: { bookingId: null, payerKind: "personal", companyId: SOCIETE },
  });
  assert.equal(personal.ok, true);
  if (!personal.ok) return;
  assert.equal(personal.row.booking_id, null);
  assert.equal(personal.row.payer_kind, "personal");
  assert.equal(personal.row.billing_company_id, null);

  const split = owedByPayer(
    [
      { direction: "debit", amount: 3000, booking_id: DOSSIER, payer_kind: "company", status: "posted", currency: "EUR" },
      { direction: "debit", amount: 400, booking_id: "autre", status: "posted", currency: "EUR" },
      {
        direction: "credit",
        amount: company.row.amount,
        booking_id: company.row.booking_id,
        payer_kind: "company",
        billing_company_id: SOCIETE,
        status: "posted",
        currency: "EUR",
      },
      {
        direction: "credit",
        amount: personal.row.amount,
        booking_id: null,
        payer_kind: "personal",
        status: "posted",
        currency: "EUR",
      },
    ],
    new Map([
      [DOSSIER, "company"],
      ["autre", "personal"],
    ]),
    "EUR"
  );
  assert.equal(split.company, 900);
  assert.equal(split.personal, 320);
  assert.equal(split.open, 0);
});

test("un crédit sans payeur est refusé, le rattachement exige encore le dossier", () => {
  assert.equal(
    creditTargetError({ bookingId: DOSSIER, payerKind: "", companyId: "" }, { bookingOptional: true }),
    PAYER_REQUIRED
  );
  assert.equal(
    creditTargetError({ bookingId: "", payerKind: null, companyId: null }, { bookingOptional: true }),
    PAYER_REQUIRED
  );
  assert.equal(postedCreditShape({
    customerId: CLIENT,
    amount: 2100,
    currency: "EUR",
    target: { bookingId: null, payerKind: "", companyId: "" },
  }).ok, false);
  assert.equal(
    creditTargetError({ bookingId: null, payerKind: "company", companyId: "" }, { bookingOptional: true }),
    COMPANY_REQUIRED
  );
  assert.equal(
    creditTargetError({ bookingId: "", payerKind: "personal", companyId: "" }),
    BOOKING_AND_PAYER_REQUIRED
  );
  assert.equal(
    creditTargetError({ bookingId: DOSSIER, payerKind: "personal", companyId: "" }),
    null
  );
});
