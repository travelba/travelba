import assert from "node:assert/strict";
import test from "node:test";
import type { ExtractedIdentity } from "./identity";
import {
  PASSPORT_REVIEW_DOUBT,
  PASSPORT_REVIEW_REPLACE,
  decidePassportIntake,
  passportCoversTrip,
  travelersNeedingPassportPhoto,
} from "./passport-intake";
import type { CrmBookingTraveler, CrmTravelDocument } from "./types";

function traveler(partial: Partial<CrmBookingTraveler>): CrmBookingTraveler {
  return {
    id: "lea",
    booking_id: "stay",
    companion_id: null,
    is_account_holder: false,
    first_name: "Léa",
    last_name: "Martin",
    created_at: "",
    ...partial,
  };
}

function paper(partial: Partial<ExtractedIdentity> = {}): ExtractedIdentity {
  return {
    doc_type: "passport",
    number: "12AB34567",
    issuing_country: "FR",
    issued_on: "2020-01-15",
    expires_on: "2030-01-14",
    first_name: "Léa",
    last_name: "Martin",
    usage_name: null,
    birth_date: "1990-04-02",
    place_of_birth: "Paris",
    nationality: "FR",
    sex: "F",
    authority: null,
    personal_number: null,
    address_line: null,
    postal_code: null,
    city: null,
    country: null,
    format: null,
    valid: true,
    ...partial,
  };
}

function stored(partial: Partial<CrmTravelDocument>): CrmTravelDocument {
  return {
    id: "doc",
    customer_id: "client",
    companion_id: null,
    booking_id: null,
    traveler_id: null,
    doc_type: "passport",
    number: "99ZZ00000",
    issuing_country: "FR",
    issued_on: "2018-01-01",
    expires_on: "2028-06-01",
    first_name: "Léa",
    last_name: "Martin",
    birth_date: "1990-04-02",
    nationality: "FR",
    sex: "F",
    place_of_birth: null,
    authority: null,
    personal_number: null,
    storage_path: "customers/client/documents/ancien.jpg",
    file_name: "passeport.jpg",
    mime_type: "image/jpeg",
    created_at: "",
    updated_at: "",
    ...partial,
  };
}

const today = "2026-06-01";
const back = "2026-09-01";

test("un passeport valable couvre le retour et les six mois qui suivent", () => {
  assert.equal(passportCoversTrip("2027-04-01", back, today), true);
  assert.equal(passportCoversTrip("2026-09-01", back, today), false);
  assert.equal(passportCoversTrip("2026-12-01", back, today), false);
  assert.equal(passportCoversTrip("2026-05-01", back, today), false);
});

test("la demande nomme le voyageur sans passeport, expiré ou trop court", () => {
  const lea = traveler({});
  const paul = traveler({
    id: "paul",
    first_name: "Paul",
    last_name: "Martin",
    is_account_holder: true,
  });
  const missing = travelersNeedingPassportPhoto([lea, paul], [], { today, returnOn: back });
  assert.deepEqual(
    missing.map((row) => [row.travelerId, row.kind]),
    [
      ["lea", "manquant"],
      ["paul", "manquant"],
    ]
  );
  const expired = travelersNeedingPassportPhoto(
    [lea],
    [stored({ expires_on: "2026-08-01", traveler_id: "lea", booking_id: "stay" })],
    { today, returnOn: back }
  );
  assert.equal(expired[0]?.kind, "expire");
  assert.equal(expired[0]?.givenName, "Léa");
  const short = travelersNeedingPassportPhoto(
    [lea],
    [stored({ expires_on: "2026-12-01", traveler_id: "lea", booking_id: "stay" })],
    { today, returnOn: back }
  );
  assert.equal(short[0]?.kind, "insuffisant");
  const covered = travelersNeedingPassportPhoto(
    [lea],
    [stored({ expires_on: "2028-01-01", traveler_id: "lea", booking_id: "stay" })],
    { today, returnOn: back }
  );
  assert.equal(covered.length, 0);
  const waiting = travelersNeedingPassportPhoto(
    [lea],
    [stored({ needs_review: true, first_name: "Léa", last_name: "Martin" })],
    { today, returnOn: back }
  );
  assert.equal(waiting.length, 0);
});

test("des prénoms en plus et le nom d’épouse rattachent le bon voyageur", () => {
  const lea = traveler({ usage_name: "Martin", last_name: "Durand" });
  const filed = decidePassportIntake({
    identities: [paper({ first_name: "Léa Marie", last_name: "Durand", usage_name: null })],
    travelers: [lea, traveler({ id: "paul", first_name: "Paul", last_name: "Durand" })],
    documents: [],
    today,
    returnOn: back,
  });
  assert.equal(filed.outcome, "attached");
  assert.equal(filed.travelerId, "lea");
  assert.equal(filed.needsReview, false);
  assert.match(filed.reply?.fr || "", /Léa/);
  assert.equal((filed.reply?.fr || "").includes("12AB"), false);

  const wife = traveler({ id: "marie", first_name: "Marie", last_name: "Martin", usage_name: "Dupont" });
  const maiden = decidePassportIntake({
    identities: [paper({ first_name: "Marie", last_name: "Dupont", usage_name: "Martin", number: "55EE11111" })],
    travelers: [wife],
    documents: [],
    today,
    returnOn: back,
  });
  assert.equal(maiden.outcome, "attached");
  assert.equal(maiden.travelerId, "marie");

  const spouseOnPassport = decidePassportIntake({
    identities: [paper({ first_name: "Marie", last_name: "Dupont", usage_name: "Martin", number: "55EE22222" })],
    travelers: [traveler({ id: "marie", first_name: "Marie", last_name: "Martin" })],
    documents: [],
    today,
    returnOn: back,
  });
  assert.equal(spouseOnPassport.outcome, "attached");
  assert.equal(spouseOnPassport.companionId, null);
});

test("un doute ou un passeport déjà valable n’écrase rien", () => {
  const lea = traveler({ birth_date: "1990-04-02" });
  const conflict = decidePassportIntake({
    identities: [paper({ birth_date: "2015-04-02" })],
    travelers: [lea],
    documents: [],
    today,
    returnOn: back,
  });
  assert.equal(conflict.outcome, "pending");
  assert.equal(conflict.travelerId, null);
  assert.equal(conflict.reviewReason, PASSPORT_REVIEW_DOUBT);
  assert.equal(conflict.request, true);
  assert.equal((conflict.agencyNote || "").includes("12AB"), false);

  const twins = decidePassportIntake({
    identities: [paper({ first_name: "Léa" })],
    travelers: [lea, traveler({ id: "lea-2", first_name: "Léa", last_name: "Martin" })],
    documents: [],
    today,
    returnOn: back,
  });
  assert.equal(twins.outcome, "pending");
  assert.equal(twins.travelerId, null);

  const valid = decidePassportIntake({
    identities: [paper({ number: "77NEW0001", expires_on: "2032-01-01" })],
    travelers: [lea],
    documents: [stored({ expires_on: "2028-01-01", traveler_id: "lea", booking_id: "stay" })],
    today,
    returnOn: back,
  });
  assert.equal(valid.outcome, "pending");
  assert.equal(valid.reviewReason, PASSPORT_REVIEW_REPLACE);
  assert.equal(valid.travelerId, "lea");
  assert.equal(valid.needsReview, true);
  assert.match(valid.reply?.fr || "", /déjà au coffre/);

  const expired = decidePassportIntake({
    identities: [paper({ number: "77NEW0002" })],
    travelers: [lea],
    documents: [stored({ expires_on: "2026-07-01", traveler_id: "lea", booking_id: "stay" })],
    today,
    returnOn: back,
  });
  assert.equal(expired.outcome, "attached");
  assert.equal(expired.needsReview, false);

  const same = decidePassportIntake({
    identities: [paper()],
    travelers: [lea],
    documents: [stored({ number: "12 AB 34567", traveler_id: "lea", booking_id: "stay", expires_on: "2026-07-01" })],
    today,
    returnOn: back,
  });
  assert.equal(same.outcome, "already");
  assert.equal(same.agencyNote, null);

  const blank = decidePassportIntake({
    identities: [paper({ doc_type: "id_card", first_name: null, last_name: null })],
    travelers: [lea],
    documents: [],
    today,
    returnOn: back,
  });
  assert.equal(blank.outcome, "ignored");
});

test("le titulaire et l’accompagnateur restent au coffre, pas sur un second voyageur", () => {
  const holder = traveler({ id: "camille", first_name: "Camille", last_name: "Martin", is_account_holder: true });
  const filed = decidePassportIntake({
    identities: [paper({ first_name: "Camille", last_name: "Martin", number: "88HOLD" })],
    travelers: [holder],
    holder: { first_name: "Camille", last_name: "Martin", usage_name: null, birth_date: "1990-04-02" },
    documents: [],
    today,
    returnOn: back,
  });
  assert.equal(filed.outcome, "attached");
  assert.equal(filed.bookingId, null);
  assert.equal(filed.companionId, null);
  assert.equal(filed.journalBookingId, "stay");

  const companion = traveler({
    id: "noah",
    first_name: "Noah",
    last_name: "Martin",
    companion_id: "comp-noah",
  });
  const child = decidePassportIntake({
    identities: [paper({ first_name: "Noah", last_name: "Martin", number: "88KID", sex: "M" })],
    travelers: [companion],
    companions: [{ id: "comp-noah", first_name: "Noah", last_name: "Martin", usage_name: null }],
    documents: [],
    today,
    returnOn: back,
  });
  assert.equal(child.outcome, "attached");
  assert.equal(child.companionId, "comp-noah");
  assert.equal(child.bookingId, null);
});
