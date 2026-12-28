import assert from "node:assert/strict";
import test from "node:test";
import { planTravelerInsert } from "./document-passengers";
import {
  anyVariantMatches,
  firstNameOnlyMatches,
  firstNamesMatch,
  isDerivedOccupancyTraveler,
  isOccupancyGuestLabel,
  isPlaceholderTraveler,
  lastNamesMatch,
  matchTravelerToParty,
  namesReferToSamePerson,
  parseGuestLabel,
  holderMatchesAddedTraveler,
  identitiesCouldBeSame,
  sameAddedTraveler,
  sameRecordedIdentity,
  sameRecordedTraveler,
  travelerNameVariants,
} from "./person-match";

test("un prénom parmi plusieurs et un nom à deux caractères près désignent la même personne", () => {
  assert.equal(firstNamesMatch("Jérémy Moïse", "Jeremy"), true);
  assert.equal(firstNamesMatch("Camille Rose", "Camille"), true);
  assert.equal(firstNamesMatch("Noah, Eli, David", "Noah"), true);
  assert.equal(firstNamesMatch("Ali", "Alice"), false);
  assert.equal(lastNamesMatch("Beaumont", "Bbeaummont"), true);
  assert.equal(lastNamesMatch("Beaumont", "Zzzumont"), false);
  assert.equal(lastNamesMatch("Lee", "Lea"), false);
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Jeremy", last_name: "Martin" },
      { first_name: "Jérémy Moïse", last_name: "Martin" }
    ),
    true
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Camille", last_name: "Beaumont" },
      { first_name: "Camille Rose", last_name: "Bbeaummont" }
    ),
    true
  );
});

test("un nom imparfait désigne la même personne", () => {
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Simon", last_name: "Albilia" },
      { first_name: "Simon, Albilia", last_name: null }
    ),
    true
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Simon", last_name: "Albilia" },
      { first_name: "ALBILIA Simon", last_name: null }
    ),
    true
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Simon", last_name: "Albilia" },
      { first_name: "Albilia", last_name: "Simon" }
    ),
    true
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Leoh", last_name: "Albilia" },
      { first_name: "Leo", last_name: "Albilia" }
    ),
    true
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Ali", last_name: "Martin" },
      { first_name: "Alice", last_name: "Martin" }
    ),
    false
  );
});

test("un libellé d’occupation n’est pas un voyageur", () => {
  const labels = [
    "2 adultes, 2 enfants (1 an, 5 ans)",
    "2 adultes",
    "2 enfants (1 an",
    "5 ans)",
    "1 Adult",
    "2 Adults",
    "2 Adulte(s)",
    "1 personne(s)",
    "1 Enfant",
    "1 adulte",
    "2 adultes, 2 enfants de 5 et 8 ans",
    "1 adulte, 1 enfant de moins d’un an",
    "1 bébé",
    "2 Bébés",
    "1 child",
    "2 children",
    "1 kid",
    "2 kids",
    "1 baby",
    "1 infant",
    "2 pax",
    "1 guest",
    "2 guests",
    "1 occupant",
    "1 chambre",
    "1 room",
    "1 personne",
    "2 personnes",
    "1 person",
    "2 persons",
    "1 an",
    "5 ans",
    "2 years",
    "moins d’un an",
  ];
  for (const label of labels) {
    assert.equal(isOccupancyGuestLabel(label), true, label);
    assert.equal(parseGuestLabel(label), null, label);
  }
  const split = [
    ["2", "adultes"],
    ["2 enfants (1", "an"],
    ["5", "ans)"],
    ["1", "Adult"],
    ["2", "Adults"],
    ["2", "Adulte(s)"],
    ["1", "personne(s)"],
    ["1", "Enfant"],
    ["1", "bébé"],
    ["2", "children"],
    ["1", "guest"],
    ["1", "chambre"],
    ["2", "rooms"],
    ["5", "ans"],
    ["1", "year"],
  ] as const;
  for (const [first, last] of split) {
    assert.equal(isPlaceholderTraveler(first, last), true, `${first} ${last}`);
    assert.equal(isDerivedOccupancyTraveler(first, last), true, `${first} ${last}`);
    assert.equal(parseGuestLabel(`${first} ${last}`), null, `${first} ${last}`);
  }
  assert.equal(isPlaceholderTraveler("Adulte", "2"), true);
  assert.equal(isDerivedOccupancyTraveler("Adulte", "2"), false);
  assert.equal(isPlaceholderTraveler("Camille", "2"), false);
  assert.equal(isPlaceholderTraveler("Benjamin", "Boukris"), false);
  assert.equal(isPlaceholderTraveler("Jean-Pierre", "D'Arc"), false);
  assert.equal(isPlaceholderTraveler("An", "Nguyen"), false);
  assert.equal(isPlaceholderTraveler("Guest", "A"), false);
  assert.equal(isPlaceholderTraveler("Madame", "Benillouche"), true);
  assert.equal(isPlaceholderTraveler("Chère", "Madame"), true);
  assert.equal(isPlaceholderTraveler("Saver", "End"), true);
  assert.equal(isPlaceholderTraveler("Camille", "Martin"), false);
  assert.equal(isPlaceholderTraveler("Max", "Martin"), false);
  assert.equal(isPlaceholderTraveler("Yuki", "Endo"), false);
  assert.deepEqual(parseGuestLabel("Benjamin Boukris"), { first_name: "Benjamin", last_name: "Boukris" });
  assert.deepEqual(parseGuestLabel("Jean-Pierre D'Arc"), { first_name: "Jean-Pierre", last_name: "D'Arc" });
  assert.deepEqual(parseGuestLabel("Jean-Pierre D’Arc"), { first_name: "Jean-Pierre", last_name: "D’Arc" });
  assert.deepEqual(parseGuestLabel("An Nguyen"), { first_name: "An", last_name: "Nguyen" });
  assert.deepEqual(parseGuestLabel("Guest A"), { first_name: "Guest", last_name: "A" });
  assert.deepEqual(parseGuestLabel("Pax Test"), { first_name: "Pax", last_name: "Test" });
});

test("un placeholder et un nom trop différent ne matchent pas", () => {
  assert.equal(isPlaceholderTraveler("Adulte", "2"), true);
  assert.equal(isPlaceholderTraveler("Camille", "2"), false);
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Adulte", last_name: "2" },
      { first_name: "Camille", last_name: "Beaumont" }
    ),
    false
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Louise", last_name: "Moreau" },
      { first_name: "Moreau Ines Claire", last_name: "Moreau Ines Claire" }
    ),
    false
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Louise", last_name: "Moreau" },
      { first_name: "Noah", last_name: "Moreau" }
    ),
    false
  );
});

test("un prénom seul se rattache au foyer, une seule fois", () => {
  assert.equal(firstNameOnlyMatches("Charles-Elie", "Charles Elie John Haim"), true);
  assert.equal(firstNameOnlyMatches("CHARLES ELIE", "Charles-Elie"), true);
  assert.equal(firstNameOnlyMatches("Meryl", "Méryl"), true);
  assert.equal(firstNameOnlyMatches("Elie", "Charles Elie John Haim"), false);
  assert.equal(firstNameOnlyMatches("Nathan", "Nathanael"), false);
  const holder = { first_name: "Nathanaël", last_name: "Martin" };
  const companions = [
    { id: "meryl", first_name: "Méryl", last_name: "Martin" },
    { id: "charles", first_name: "Charles Elie John Haim", last_name: "Martin" },
    { id: "daniel", first_name: "Daniel", last_name: "Martin" },
  ];
  assert.deepEqual(
    matchTravelerToParty({ first_name: "Nathanael", last_name: null }, holder, companions),
    { kind: "holder" }
  );
  assert.deepEqual(
    matchTravelerToParty({ first_name: "Charles-Elie", last_name: "" }, holder, companions),
    { kind: "companion", id: "charles" }
  );
  assert.deepEqual(
    matchTravelerToParty({ first_name: "meryl", last_name: null }, holder, companions),
    { kind: "companion", id: "meryl" }
  );
  assert.equal(
    matchTravelerToParty({ first_name: "Daniel", last_name: null }, holder, [
      ...companions,
      { id: "daniel-2", first_name: "Daniel", last_name: "Bernard" },
    ]),
    null
  );
  assert.equal(
    matchTravelerToParty({ first_name: "Daniel", last_name: null }, { first_name: "Daniel", last_name: "Martin" }, [
      { id: "daniel-2", first_name: "Daniel", last_name: "Bernard" },
    ]),
    null
  );
  assert.equal(
    matchTravelerToParty({ first_name: "Meryl", last_name: "Dupont" }, holder, companions),
    null
  );
  assert.equal(
    matchTravelerToParty({ first_name: "Gary", last_name: null }, holder, companions),
    null
  );
});

test("le rattachement exige un seul candidat", () => {
  const holder = { first_name: "Jérémy Moïse", last_name: "Martin" };
  const companion = {
    id: "c1",
    first_name: "Camille Rose",
    last_name: "Bbeaummont",
  };
  assert.deepEqual(
    matchTravelerToParty({ first_name: "Jeremy", last_name: "Martin" }, holder, [companion]),
    { kind: "holder" }
  );
  assert.deepEqual(
    matchTravelerToParty({ first_name: "Camille", last_name: "Beaumont" }, holder, [companion]),
    { kind: "companion", id: "c1" }
  );
  assert.equal(
    matchTravelerToParty({ first_name: "Adulte", last_name: "2" }, holder, [companion]),
    null
  );
  assert.equal(
    matchTravelerToParty({ first_name: "Camille", last_name: "Martin" }, holder, [
      { id: "a", first_name: "Camille", last_name: "Martin" },
      { id: "b", first_name: "Camille", last_name: "Martin" },
    ]),
    null
  );
  assert.equal(
    matchTravelerToParty({ first_name: "Camille", last_name: "Martin" }, { first_name: "Camille", last_name: "Martin" }, [
      { id: "a", first_name: "Camille", last_name: "Martin" },
    ]),
    null
  );
});

test("le premier prénom et le nom d’usage désignent la même personne", () => {
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Victoria", last_name: "Martin" },
      { first_name: "Victoria Marie Rebecca", last_name: "Tetard", usage_name: "Martin" }
    ),
    true
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Rebecca", last_name: "Martin" },
      { first_name: "Victoria Marie Rebecca", last_name: "Tetard", usage_name: "Martin" }
    ),
    true
  );
});

test("le nom d’épouse désigne la même personne que le nom de naissance", () => {
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Marie", last_name: "Martin" },
      { first_name: "Marie", last_name: "Dupont", usage_name: "Martin" }
    ),
    true
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Marie", last_name: "Dupont", usage_name: "Martin" },
      { first_name: "Claire", last_name: "Martin" }
    ),
    false
  );
});

test("le titulaire ajouté au séjour n’est pas un second compagnon", () => {
  const holder = { first_name: "Camille", last_name: "Martin", birth_date: null };
  assert.equal(
    holderMatchesAddedTraveler(holder, {
      first_name: "Camille Louise",
      last_name: "Martin",
      birth_date: "1988-04-02",
    }),
    true
  );
  assert.equal(
    holderMatchesAddedTraveler(
      { first_name: "Camille Louise", last_name: "Martin", birth_date: "1988-04-02" },
      { first_name: "Camille", last_name: "Martin" }
    ),
    true
  );
  assert.equal(
    holderMatchesAddedTraveler(holder, { first_name: "Louise", last_name: "Martin", birth_date: "2021-03-26" }),
    false
  );
  assert.equal(
    holderMatchesAddedTraveler(
      { first_name: "Camille Louise", last_name: "Martin", birth_date: "1988-04-02" },
      { first_name: "Camille Louise", last_name: "Martin", birth_date: "2021-03-26" }
    ),
    false
  );
  assert.equal(
    holderMatchesAddedTraveler(
      { first_name: "Élise Emmanuelle Alexandra", last_name: "Saada", usage_name: "Chocron" },
      { first_name: "Joseph Elie Jacob", last_name: "Chocron", birth_date: "2022-05-21" }
    ),
    false
  );
});

test("un enfant homonyme ne prend pas la fiche d’un autre Chocron", () => {
  const elise = {
    first_name: "Élise Emmanuelle Alexandra",
    last_name: "Saada",
    usage_name: "Chocron",
    birth_date: "1990-03-12",
  };
  const joseph = {
    first_name: "Joseph Elie Jacob",
    last_name: "Chocron",
    birth_date: "2022-05-21",
  };
  // Le rapprochement des pièces confond encore « Elie » et « Élise ». L’ajout ne s’en sert pas.
  assert.equal(namesReferToSamePerson(joseph, elise), true);
  assert.equal(sameAddedTraveler(elise, joseph), false);
  assert.equal(
    sameAddedTraveler(
      { first_name: "Joseph", last_name: "Chocron", birth_date: "2018-01-04" },
      joseph
    ),
    false
  );
  assert.equal(
    sameAddedTraveler(
      { first_name: "Joseph Elie Jacob", last_name: "Chocron", birth_date: "2022-05-21" },
      joseph
    ),
    true
  );
  assert.equal(
    sameAddedTraveler({ first_name: "Joseph Elie Jacob", last_name: "Chocron", birth_date: null }, joseph),
    false
  );
  assert.equal(sameAddedTraveler({ first_name: "Naomi", last_name: "Chocron" }, { first_name: "", last_name: "Chocron" }), false);
  assert.equal(
    sameAddedTraveler(
      { first_name: "Victoria Marie Rebecca", last_name: "Tetard", usage_name: "Martin" },
      { first_name: "Victoria", last_name: "Martin" }
    ),
    true
  );
});

test("un second import ne dédouble pas la même personne", () => {
  assert.equal(
    sameRecordedTraveler(
      { first_name: "Jeremy", last_name: "Martin" },
      { first_name: "Jérémy Moïse", last_name: "Martin" }
    ),
    true
  );
  assert.equal(
    sameRecordedTraveler(
      { first_name: "Adulte", last_name: "1" },
      { first_name: "Adulte", last_name: "2" }
    ),
    false
  );
});

test("John et Jonathan, Yanik et Yannick, sont la même personne", () => {
  assert.equal(
    namesReferToSamePerson(
      { first_name: "John", last_name: "Amar" },
      { first_name: "Jonathan David", last_name: "Amar" }
    ),
    true
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Yannick", last_name: "Benamara" },
      { first_name: "Yanik Rahamim", last_name: "Benamara" }
    ),
    true
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Nathan", last_name: "Martin" },
      { first_name: "Nathanael", last_name: "Martin" }
    ),
    false
  );
  assert.equal(
    sameRecordedIdentity(
      { first_name: "Clara", last_name: "Martin", birth_date: "1990-01-01" },
      { first_name: "Claire", last_name: "Martin", birth_date: "1990-01-01" }
    ),
    true
  );
  assert.equal(
    sameRecordedIdentity(
      { first_name: "Clara", last_name: "Martin", birth_date: "1990-01-01" },
      { first_name: "Claire", last_name: "Martin", birth_date: "1991-02-02" }
    ),
    false
  );
  assert.equal(
    sameRecordedIdentity({ first_name: "Clara", last_name: "Martin" }, { first_name: "Claire", last_name: "Martin" }),
    false
  );
  assert.equal(
    identitiesCouldBeSame(
      { first_name: "Yonatan", last_name: "Amar" },
      { first_name: "Jonathan David", last_name: "Amar" }
    ),
    true
  );
  assert.equal(
    identitiesCouldBeSame(
      { first_name: "John", last_name: "Amar" },
      { first_name: "Jonathan David", last_name: "Amar" }
    ),
    false
  );
});

test("le nom d’usage et les particules rapprochent Lisa pour l’alerte, pas pour fusionner", () => {
  const variants = travelerNameVariants(
    { id: "t-lisa", first_name: "Lisa Sabine", last_name: "Garnek", companion_id: "d354bcaa" },
    {
      companions: [
        { id: "d354bcaa", first_name: "Lisa Sabine", last_name: "Garnek ep ALBILIA", usage_name: "Albilia" },
      ],
      identityDocs: [
        {
          doc_type: "passport",
          companion_id: "d354bcaa",
          first_name: "Lisa Sabine",
          last_name: "Garnek",
          usage_name: "Albilia",
        },
      ],
    }
  );
  assert.equal(anyVariantMatches(variants, { first_name: "Lisa", last_name: "Albilia" }), true);
  assert.equal(anyVariantMatches(variants, { first_name: "Lisa Sabine", last_name: "Albilia" }), true);
  for (const last of ["Garnek ép. Albilia", "GARNEK EPOUSE ALBILIA", "Albilia née Garnek"]) {
    assert.equal(
      anyVariantMatches([{ first_name: "Lisa", last_name: last }], { first_name: "Lisa", last_name: "Albilia" }),
      true,
      last
    );
    assert.equal(
      anyVariantMatches([{ first_name: "Lisa", last_name: last }], { first_name: "Lisa", last_name: "Garnek" }),
      true,
      last
    );
  }
  const particle = { first_name: "Lisa", last_name: "Garnek ep ALBILIA" };
  const ticket = { first_name: "Lisa", last_name: "Albilia" };
  assert.equal(holderMatchesAddedTraveler(particle, ticket), false);
  const typed = { first_name: "Meryl", last_name: "Levy" };
  const slip = { first_name: "Meryl", last_name: "Lavy" };
  assert.equal(anyVariantMatches([typed], slip), true);
  assert.equal(namesReferToSamePerson(typed, slip), false);
  assert.equal(sameRecordedTraveler(typed, slip), false);
  assert.equal(holderMatchesAddedTraveler(typed, slip), false);
  assert.equal(
    matchTravelerToParty(slip, { first_name: "Paul", last_name: "Martin" }, [{ id: "meryl", ...typed }]),
    null
  );
  assert.deepEqual(planTravelerInsert([{ id: "meryl", ...typed }], slip), { action: "insert" });
});

test("une civilité collée, un nom composé et un nom d’usage comptent pour l’alerte", () => {
  assert.equal(
    anyVariantMatches(
      [{ first_name: "Benjaminmr", last_name: "Cymerman" }],
      { first_name: "Benjamin", last_name: "Cymerman" }
    ),
    true
  );
  assert.equal(
    namesReferToSamePerson(
      { first_name: "Benjaminmr", last_name: "Cymerman" },
      { first_name: "Benjamin", last_name: "Cymerman" }
    ),
    false
  );
  assert.equal(
    anyVariantMatches(
      travelerNameVariants(
        { first_name: "Maya", last_name: "Sidou", companion_id: "maya" },
        {
          companions: [
            { id: "maya", first_name: "Maya", last_name: "SIDOU CANDASSAMY MAIDERY", usage_name: "Khiari" },
          ],
        }
      ),
      { first_name: "Maya", last_name: "Khiari" }
    ),
    true
  );
  assert.equal(
    anyVariantMatches(
      [{ first_name: "Maya", last_name: "SIDOU CANDASSAMY MAIDERY" }],
      { first_name: "Maya", last_name: "Maidery" }
    ),
    true
  );
  assert.equal(
    anyVariantMatches(
      travelerNameVariants(
        { first_name: "Meryl", last_name: "Levy", is_account_holder: true },
        { holder: { first_name: "Meryl", last_name: "Levy", usage_name: "Toledano" } }
      ),
      { first_name: "Méryl", last_name: "Toledano" }
    ),
    true
  );
});

test("l’alerte ne confond pas les prénoms proches ni deux dates de naissance", () => {
  const different = [
    ["Jean", "Jeanne"],
    ["Patrick", "Patricia"],
    ["Ali", "Alice"],
    ["Benjamin", "Jonathan"],
  ] as const;
  for (const [left, right] of different) {
    assert.equal(
      anyVariantMatches([{ first_name: left, last_name: "Amar" }], { first_name: right, last_name: "Amar" }),
      false,
      `${left}/${right}`
    );
  }
  assert.equal(
    anyVariantMatches(
      [{ first_name: "Jonathan", last_name: "Amar", birth_date: "1980-04-01" }],
      { first_name: "Jonathan David", last_name: "Amar", birth_date: "2012-06-02" }
    ),
    false
  );
  assert.equal(
    matchTravelerToParty(
      { first_name: "Benjaminmr", last_name: "Cymerman" },
      { first_name: "Paul", last_name: "Martin" },
      [{ id: "b", first_name: "Benjamin", last_name: "Cymerman" }]
    ),
    null
  );
});
