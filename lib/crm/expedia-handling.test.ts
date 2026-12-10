import assert from "node:assert/strict";
import test from "node:test";
import { buildAdditionalHandling } from "./expedia/additional-handling";
import { EXPEDIA_PROFILES } from "./expedia/profiles";

const stay = { total: "606.84", currency: "EUR", checkIn: "2027-01-15", checkOut: "2027-01-17" };

test("additional_handling seulement pour l’hôtel collect en carte virtuelle", () => {
  for (const id of ["616818", "616819"] as const) {
    const handling = buildAdditionalHandling(EXPEDIA_PROFILES[id], stay);
    assert.ok(handling);
    assert.equal(handling.authorized_expenses, "total_booking_amount");
    assert.deepEqual(handling.total_charges_allowed, { value: "606.84", currency: "EUR" });
    assert.equal(handling.is_cvc_required, true);
    assert.equal(handling.authorizing_company, process.env.EXPEDIA_VCC_AUTHORIZING_COMPANY || "Travel Business Agency");
    assert.equal(handling.card_contact.email, "reservations@travelba.fr");
    assert.equal(handling.card_contact.phone.number, "756841315");
    assert.equal(handling.payment_allowable_period_start, "2027-01-15");
    assert.equal(handling.payment_allowable_period_end, "2027-01-24");
    assert.equal(handling.specified_incidental_expenses, undefined);
  }
  for (const id of ["616820", "616821", "616822"] as const) {
    assert.equal(buildAdditionalHandling(EXPEDIA_PROFILES[id], stay), undefined);
  }
});

test("total_plus_incidentals exige une liste, les autres modes ne l’envoient pas", () => {
  assert.throws(() => buildAdditionalHandling(EXPEDIA_PROFILES["616819"], { ...stay, authorized_expenses: "total_plus_incidentals" }));
  const withList = buildAdditionalHandling(EXPEDIA_PROFILES["616819"], {
    ...stay,
    authorized_expenses: "total_plus_incidentals",
    specified_incidental_expenses: ["breakfast"],
  });
  assert.deepEqual(withList?.specified_incidental_expenses, ["breakfast"]);
  const plain = buildAdditionalHandling(EXPEDIA_PROFILES["616818"], {
    ...stay,
    authorized_expenses: "total_booking_amount",
    specified_incidental_expenses: ["breakfast"],
  });
  assert.equal(plain?.specified_incidental_expenses, undefined);
  const prestay = buildAdditionalHandling(EXPEDIA_PROFILES["616818"], {
    ...stay,
    authorized_expenses: "prestay_expenses_only",
    specified_incidental_expenses: ["internet"],
  });
  assert.equal(prestay?.specified_incidental_expenses, undefined);
});
