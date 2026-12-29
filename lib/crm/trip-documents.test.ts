import assert from "node:assert/strict";
import test from "node:test";
import {
  missingPassportCount,
  passportClientReminderCount,
  travelersMissingPassport,
  travelersPassportExpiresBeforeReturn,
  travelersPassportUncertain,
  primaryIdentityDoc,
  reusableDocumentsForTraveler,
  tripDocCoverage,
  tripDocumentsForTraveler,
  reviewIdentityPieces,
  clientVaultDocuments,
  receivedVisasShouldOpen,
  vaultDocumentsForPerson,
  vaultDocumentsForTraveler,
} from "./trip-documents";
import type { CrmBookingTraveler, CrmTravelDocument } from "./types";

function traveler(partial: Partial<CrmBookingTraveler>): CrmBookingTraveler {
  return {
    id: "t1",
    booking_id: "b1",
    companion_id: null,
    is_account_holder: true,
    first_name: "Benjamin",
    last_name: "Boukris",
    created_at: "",
    ...partial,
  };
}

function doc(partial: Partial<CrmTravelDocument>): CrmTravelDocument {
  return {
    id: "d1",
    customer_id: "c1",
    companion_id: null,
    booking_id: null,
    traveler_id: null,
    doc_type: "passport",
    number: "12AB",
    issuing_country: "FR",
    issued_on: null,
    expires_on: "2030-01-01",
    first_name: null,
    last_name: null,
    birth_date: null,
    nationality: null,
    sex: null,
    place_of_birth: null,
    authority: null,
    personal_number: null,
    storage_path: null,
    file_name: null,
    mime_type: null,
    created_at: "",
    updated_at: "",
    ...partial,
  };
}

test("un passeport archivé sort du coffre et du séjour", () => {
  const holder = traveler({});
  const archived = doc({ id: "old", archived_at: "2026-01-01T00:00:00Z" });
  const active = doc({ id: "fresh" });
  assert.equal(vaultDocumentsForPerson([archived, active], null)[0]?.id, "fresh");
  assert.equal(vaultDocumentsForPerson([archived], null).length, 0);
  assert.equal(
    tripDocumentsForTraveler([doc({ id: "trip", booking_id: "b1", traveler_id: "t1", archived_at: "2026-01-01T00:00:00Z" })], holder)
      .length,
    0
  );
});

test("vault vs trip documents stay separate", () => {
  const holder = traveler({});
  const vault = [doc({ id: "vault" })];
  const trip = [doc({ id: "trip", booking_id: "b1", traveler_id: "t1" })];
  assert.equal(vaultDocumentsForTraveler(vault, holder)[0]?.id, "vault");
  assert.equal(vaultDocumentsForPerson(vault, null)[0]?.id, "vault");
  assert.equal(tripDocumentsForTraveler(trip, holder)[0]?.id, "trip");
  assert.equal(tripDocumentsForTraveler(vault, holder).length, 0);
  assert.equal(primaryIdentityDoc(trip)?.id, "trip");
  assert.deepEqual(tripDocCoverage([holder], trip), { ready: 1, total: 1 });
  assert.deepEqual(tripDocCoverage([holder], vault), { ready: 0, total: 1 });
  assert.deepEqual(tripDocCoverage([holder], []), { ready: 0, total: 1 });
});

test("le coffre client liste l’ETA d’un séjour montré, pas celle d’un séjour caché", () => {
  const passport = doc({ id: "passport" });
  const shown = doc({
    id: "eta-shown",
    doc_type: "eta",
    booking_id: "stay",
    traveler_id: "child",
    issuing_country: "IL",
    storage_path: "customers/a/eta.pdf",
    file_name: "eta-il.pdf",
  });
  const hidden = doc({
    id: "eta-hidden",
    doc_type: "eta",
    booking_id: "other",
    traveler_id: "child",
    issuing_country: "IL",
    storage_path: "customers/a/other.pdf",
  });
  const tripPassport = doc({ id: "trip-passport", booking_id: "stay", traveler_id: "t1" });
  const listed = clientVaultDocuments([passport, shown, hidden, tripPassport], new Set(["stay"]));
  assert.deepEqual(listed.map((item) => item.id), ["passport", "eta-shown"]);
  assert.equal(clientVaultDocuments([hidden], new Set()).length, 0);
  assert.equal(receivedVisasShouldOpen([shown]), true);
  assert.equal(receivedVisasShouldOpen([passport]), false);
  assert.equal(receivedVisasShouldOpen([doc({ id: "bare", doc_type: "eta", booking_id: "stay", storage_path: null })]), false);
});

test("companion docs never attach to the account holder", () => {
  const holder = traveler({});
  const companion = traveler({
    id: "t2",
    companion_id: "comp-1",
    is_account_holder: false,
    first_name: "Léa",
  });
  const docs = [
    doc({ id: "holder-trip", booking_id: "b1", traveler_id: "t1" }),
    doc({ id: "comp-trip", booking_id: "b1", traveler_id: "t2", companion_id: "comp-1" }),
  ];
  assert.equal(tripDocumentsForTraveler(docs, holder)[0]?.id, "holder-trip");
  assert.equal(tripDocumentsForTraveler(docs, companion)[0]?.id, "comp-trip");
  assert.deepEqual(tripDocCoverage([holder, companion], docs), { ready: 2, total: 2 });
});

test("le coffre et la copie d’un séjour précédent ne font qu’une case", () => {
  const holder = traveler({ id: "t-new", booking_id: "b2" });
  const previous = doc({
    id: "maldives",
    booking_id: "b1",
    traveler_id: "t-old",
    number: "22 DC 3713",
    created_at: "2025-01-01",
  });
  const vault = doc({ id: "vault", number: "22DC3713", created_at: "2024-01-01" });
  const reusable = reusableDocumentsForTraveler([previous, vault], holder);
  assert.deepEqual(
    reusable.map((item) => item.id),
    ["vault"]
  );
  assert.equal(tripDocumentsForTraveler([previous], holder).length, 0);
});

test("un séjour précédent sans coffre reste proposable", () => {
  const holder = traveler({ id: "t-new", booking_id: "b2" });
  const previous = doc({
    id: "maldives",
    booking_id: "b1",
    traveler_id: "t-old",
    number: "99ZZ",
  });
  const other = doc({ id: "renewed", number: "11AA", created_at: "2026-01-01" });
  assert.deepEqual(
    reusableDocumentsForTraveler([previous, other], holder).map((item) => item.id),
    ["renewed", "maldives"]
  );
});

test("le passeport du titulaire rangé sur un accompagnateur du même nom est le sien", () => {
  const holder = traveler({
    first_name: "Simon",
    last_name: "Albilia",
  });
  const other = traveler({
    id: "t2",
    is_account_holder: false,
    companion_id: "lisa",
    first_name: "Lisa",
    last_name: "Garnek",
  });
  const docs = [
    doc({
      id: "simon",
      companion_id: "simon-companion",
      first_name: "ALBILIA Simon",
      last_name: null,
      number: "22AA",
    }),
    doc({
      id: "lisa",
      companion_id: "lisa",
      first_name: "Lisa Sabine",
      last_name: "Garnek",
    }),
  ];
  assert.equal(vaultDocumentsForTraveler(docs, holder)[0]?.id, "simon");
  assert.equal(reusableDocumentsForTraveler(docs, holder)[0]?.id, "simon");
  assert.equal(reusableDocumentsForTraveler(docs, other)[0]?.id, "lisa");
  assert.equal(reusableDocumentsForTraveler(docs, holder).some((item) => item.id === "lisa"), false);
});

test("un voyageur sans lien retrouve le passeport du coffre par le nom", () => {
  const jeremy = traveler({
    is_account_holder: false,
    first_name: "Jeremy",
    last_name: "Martin",
  });
  const camille = traveler({
    id: "t2",
    is_account_holder: false,
    first_name: "Camille",
    last_name: "Beaumont",
  });
  const ghost = traveler({
    id: "t3",
    is_account_holder: false,
    first_name: "Adulte",
    last_name: "2",
  });
  const docs = [
    doc({
      id: "jeremy",
      first_name: "Jérémy Moïse",
      last_name: "Martin",
    }),
    doc({
      id: "camille",
      companion_id: "comp",
      first_name: "Camille Rose",
      last_name: "Bbeaummont",
    }),
  ];
  assert.equal(reusableDocumentsForTraveler(docs, jeremy)[0]?.id, "jeremy");
  assert.equal(reusableDocumentsForTraveler(docs, camille)[0]?.id, "camille");
  assert.equal(reusableDocumentsForTraveler(docs, ghost).length, 0);
  assert.deepEqual(tripDocCoverage([jeremy, camille, ghost], []), { ready: 0, total: 2 });
});

test("le passeport Iony du profil Simon, Iony est celui du titulaire Simon", () => {
  const simon = traveler({
    first_name: "Simon",
    last_name: "Albilia",
    is_account_holder: true,
  });
  const lisa = traveler({
    id: "t2",
    is_account_holder: false,
    companion_id: "lisa",
    first_name: "Lisa Sabine",
    last_name: "Garnek",
  });
  const profile = { first_name: "Simon, Iony", last_name: "Albilila" };
  const docs = [
    doc({
      id: "iony",
      first_name: "Iony",
      last_name: "Albilila",
      number: "11AA",
    }),
    doc({
      id: "lisa",
      companion_id: "lisa",
      first_name: "Lisa Sabine",
      last_name: "Garnek",
      number: "99ZZ",
      storage_path: "vault/lisa",
    }),
  ];
  assert.equal(reusableDocumentsForTraveler(docs, simon).length, 0);
  assert.equal(reusableDocumentsForTraveler(docs, simon, profile)[0]?.id, "iony");
  assert.equal(
    reusableDocumentsForTraveler(docs, simon, profile).some((item) => item.id === "lisa"),
    false
  );
  assert.equal(reusableDocumentsForTraveler(docs, lisa, profile)[0]?.id, "lisa");
});

test("un passeport de coffre valide au retour ne compte pas comme manquant", () => {
  const holder = { first_name: "Camille Louise", last_name: "Martin", birth_date: null as string | null };
  const camille = traveler({
    id: "camille",
    first_name: "Camille Louise",
    last_name: "Martin",
    is_account_holder: false,
    companion_id: null,
  });
  const lea = traveler({
    id: "lea",
    first_name: "Léa",
    last_name: "Bernard",
    is_account_holder: false,
    companion_id: "lea-c",
  });
  const noa = traveler({
    id: "noa",
    first_name: "Noa",
    last_name: "Martin",
    is_account_holder: false,
    companion_id: "noa-c",
  });
  const duplicate = traveler({
    id: "dup",
    first_name: "Camille Louise",
    last_name: "Martin",
    is_account_holder: false,
    companion_id: "camille-c",
  });
  const docs = [
    doc({
      id: "camille-vault",
      first_name: null,
      last_name: null,
      expires_on: "2031-06-14",
      booking_id: null,
      traveler_id: null,
      companion_id: null,
    }),
    doc({
      id: "lea-trip",
      booking_id: "b1",
      traveler_id: "lea",
      companion_id: "lea-c",
      first_name: "Léa",
      last_name: "Bernard",
      expires_on: "2034-12-01",
    }),
    doc({
      id: "noa-vault",
      booking_id: null,
      companion_id: "noa-c",
      first_name: null,
      last_name: null,
      expires_on: "2031-01-07",
    }),
  ];
  const companions = [
    { id: "lea-c", first_name: "Léa", last_name: "Bernard" },
    { id: "noa-c", first_name: "Noa", last_name: "Martin", birth_date: "2021-03-26" },
    { id: "camille-c", first_name: "Camille Louise", last_name: "Martin" },
  ];
  const options = { holder, companions, returnOn: "2027-03-28" };
  assert.equal(missingPassportCount([camille, lea, noa], docs, options), 0);
  assert.equal(missingPassportCount([duplicate], docs, options), 0);
  assert.equal(
    missingPassportCount(
      [traveler({ id: "child", first_name: "Nava", last_name: "Martin", is_account_holder: false, companion_id: null })],
      docs,
      options
    ),
    1
  );
  assert.equal(
    missingPassportCount([camille], [doc({ id: "expired", first_name: null, last_name: null, expires_on: "2027-03-28" })], options),
    0
  );
  const expiredOnReturn = travelersPassportExpiresBeforeReturn(
    [camille],
    [doc({ id: "expired", first_name: null, last_name: null, expires_on: "2027-03-28" })],
    options
  );
  assert.equal(expiredOnReturn.length, 1);
  assert.equal(expiredOnReturn[0]?.givenName, "Camille");
  assert.equal(expiredOnReturn[0]?.expiresOn, "2027-03-28");
  assert.deepEqual(tripDocCoverage([camille], docs), { ready: 0, total: 1 });
});

test("un passeport déposé qui expire avant le retour n’est pas manquant", () => {
  const jonas = traveler({
    id: "jonas",
    first_name: "Jonas",
    last_name: "Martin",
    is_account_holder: false,
  });
  const absent = traveler({
    id: "absent",
    first_name: "Nava",
    last_name: "Martin",
    is_account_holder: false,
  });
  const options = { returnOn: "2027-03-28" };
  const papers = [
    doc({
      id: "jonas-pass",
      first_name: "Jonas",
      last_name: "Martin",
      expires_on: "2027-02-07",
    }),
  ];
  assert.equal(missingPassportCount([jonas], papers, options), 0);
  assert.equal(missingPassportCount([absent], papers, options), 1);
  assert.equal(travelersPassportExpiresBeforeReturn([absent], papers, options).length, 0);
  const expiring = travelersPassportExpiresBeforeReturn([jonas], papers, options);
  assert.equal(expiring.length, 1);
  assert.equal(expiring[0]?.givenName, "Jonas");
  assert.equal(expiring[0]?.expiresOn, "2027-02-07");
  assert.equal(expiring[0]?.returnOn, "2027-03-28");
  assert.equal(
    travelersPassportExpiresBeforeReturn(
      [jonas],
      [doc({ id: "later", first_name: "Jonas", last_name: "Martin", expires_on: "2031-01-01" })],
      options
    ).length,
    0
  );
  assert.equal(travelersPassportExpiresBeforeReturn([jonas], papers, {}).length, 0);
});

test("le coffre du titulaire compte dans chaque dossier, même sans nom de famille ni lien de séjour", () => {
  const holder = { first_name: "Stéphane Elie", last_name: "Martin", birth_date: "1983-12-09" };
  const stephane = traveler({
    id: "holder-trip",
    booking_id: "paris",
    first_name: "Stéphane Elie",
    last_name: "Martin",
    is_account_holder: true,
    companion_id: null,
  });
  const laterStay = traveler({
    id: "holder-later",
    booking_id: "rome",
    first_name: "Stéphane Elie",
    last_name: "Martin",
    is_account_holder: true,
    companion_id: null,
  });
  const jennifer = traveler({
    id: "jennifer",
    booking_id: "paris",
    first_name: "Jennifer Nina",
    last_name: "Cohen",
    is_account_holder: false,
    companion_id: "jennifer-c",
  });
  const emmy = traveler({
    id: "emmy",
    booking_id: "paris",
    first_name: "Emmy",
    last_name: "Martin",
    is_account_holder: false,
    companion_id: "emmy-c",
  });
  const stranger = traveler({
    id: "stranger",
    booking_id: "paris",
    first_name: "Noé",
    last_name: "Bernard",
    is_account_holder: false,
    companion_id: null,
  });
  const docs = [
    doc({
      id: "holder-vault",
      first_name: "Stéphane Elie",
      last_name: null,
      companion_id: null,
      traveler_id: null,
      booking_id: null,
      expires_on: "2035-09-02",
      storage_path: "customers/c1/documents/holder.jpg",
      number: "HIDDEN",
    }),
    doc({
      id: "jennifer-fiche",
      first_name: "Jennifer Nina",
      last_name: "Cohen",
      companion_id: "jennifer-c",
      traveler_id: null,
      booking_id: null,
      expires_on: "2035-09-02",
      number: "HIDDEN-J",
    }),
    doc({
      id: "emmy-fiche",
      first_name: "Emmy",
      last_name: "Martin",
      companion_id: "emmy-c",
      traveler_id: null,
      booking_id: null,
      expires_on: "2030-09-02",
      number: "HIDDEN-E",
    }),
    doc({
      id: "other-vault",
      first_name: "Léa",
      last_name: "Bernard",
      companion_id: null,
      traveler_id: null,
      booking_id: null,
      expires_on: "2034-01-01",
      number: "HIDDEN-L",
    }),
  ];
  const companions = [
    { id: "jennifer-c", first_name: "Jennifer Nina", last_name: "Cohen" },
    { id: "emmy-c", first_name: "Emmy", last_name: "Martin" },
  ];
  const options = { holder, companions, returnOn: "2027-02-22" };
  assert.equal(missingPassportCount([stephane, jennifer, emmy], docs, options), 0);
  assert.equal(missingPassportCount([laterStay], docs, options), 0);
  assert.deepEqual(
    travelersMissingPassport([stephane, jennifer, emmy, stranger], docs, options).map((row) => row.id),
    ["stranger"]
  );
  assert.equal(reusableDocumentsForTraveler(docs, stephane, holder)[0]?.id, "holder-vault");
  assert.equal(
    reusableDocumentsForTraveler(docs, stephane, holder).some((item) => item.id === "other-vault"),
    false
  );
  assert.equal(reusableDocumentsForTraveler(docs, jennifer, holder)[0]?.id, "jennifer-fiche");
  assert.equal(vaultDocumentsForTraveler(docs, stephane).some((item) => item.id === "holder-vault"), true);
  assert.equal(
    missingPassportCount(
      [stephane],
      [doc({ id: "expired", first_name: "Stéphane Elie", last_name: null, expires_on: "2027-02-22", number: "HIDDEN" })],
      options
    ),
    0
  );
  assert.equal(JSON.stringify(docs).includes("12AB"), false);
});

test("la validation ne répète pas le passeport copié sur chaque séjour", () => {
  const pieces = reviewIdentityPieces([
    doc({ id: "vault", number: "12AB34567", storage_path: "customers/c1/passport.jpg" }),
    doc({ id: "trip-a", booking_id: "b1", traveler_id: "t1", number: "12 AB 34567" }),
    doc({ id: "trip-b", booking_id: "b2", traveler_id: "t2", number: "12AB34567" }),
    doc({
      id: "companion",
      companion_id: "c2",
      number: "99ZZ",
      storage_path: "customers/c1/passport.jpg",
    }),
  ]);
  assert.deepEqual(pieces.map((item) => item.id), ["vault", "companion"]);
});

test("John Amar et Yannick Benamara ne déclenchent pas le rappel passeport", () => {
  const john = traveler({
    id: "john",
    first_name: "John",
    last_name: "Amar",
    is_account_holder: false,
    companion_id: null,
  });
  const yannick = traveler({
    id: "yannick",
    first_name: "Yannick",
    last_name: "Benamara",
    is_account_holder: true,
  });
  const saul = traveler({
    id: "saul",
    first_name: "Saul",
    last_name: "Benamara",
    is_account_holder: false,
    companion_id: null,
  });
  const yonatan = traveler({
    id: "yonatan",
    first_name: "Yonatan",
    last_name: "Amar",
    is_account_holder: false,
  });
  const amarVault = doc({
    id: "amar",
    first_name: "Jonathan David",
    last_name: "Amar",
    birth_date: "1986-10-21",
    expires_on: "2028-02-12",
    booking_id: null,
  });
  const yanikVault = doc({
    id: "yanik",
    first_name: "Yanik Rahamim",
    last_name: "Benamara",
    birth_date: "1975-08-05",
    expires_on: "2031-06-17",
    booking_id: null,
  });
  const johnOptions = {
    holder: { first_name: "Jonathan David", last_name: "Amar", birth_date: "1986-10-21" },
    companions: [],
    returnOn: "2026-12-27",
  };
  const benamaraOptions = {
    holder: { first_name: "Yannick", last_name: "Benamara", birth_date: "1975-08-05" },
    companions: [],
    returnOn: "2026-11-30",
  };
  assert.equal(missingPassportCount([john], [amarVault], johnOptions), 0);
  assert.equal(passportClientReminderCount([john], [amarVault], johnOptions), 0);
  assert.equal(travelersPassportUncertain([john], [amarVault], johnOptions).length, 0);
  assert.equal(missingPassportCount([yannick], [yanikVault], benamaraOptions), 0);
  assert.equal(passportClientReminderCount([yannick], [yanikVault], benamaraOptions), 0);
  assert.equal(missingPassportCount([saul], [yanikVault], benamaraOptions), 1);
  assert.equal(passportClientReminderCount([saul], [yanikVault], benamaraOptions), 1);
  assert.equal(missingPassportCount([yonatan], [amarVault], johnOptions), 1);
  assert.deepEqual(
    travelersPassportUncertain([yonatan], [amarVault], johnOptions).map((row) => row.id),
    ["yonatan"]
  );
  assert.equal(passportClientReminderCount([yonatan], [amarVault], johnOptions), 0);
  assert.equal(passportClientReminderCount([saul, yonatan], [yanikVault, amarVault], benamaraOptions), 0);
});
