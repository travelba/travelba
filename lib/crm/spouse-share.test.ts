import assert from "node:assert/strict";
import test from "node:test";
import {
  planSpouseTravelDeliveries,
  selectTravelWhatsappAudience,
  travelTextForTwin,
  type TravelAudienceCompanion,
  type TravelAudienceHolder,
  type TravelAudienceTraveler,
  type TravelAudienceTwin,
} from "./travel-whatsapp-audience";
import {
  SPOUSE_EXCLUDED_BOOKING_REFERENCE,
  spouseSharesBooking,
  type ShareCompanion,
  type ShareSpouse,
  type ShareTraveler,
} from "./spouse-share";

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SPOUSE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const camille: ShareSpouse = {
  id: SPOUSE,
  first_name: "Camille",
  last_name: "Martin",
  birth_date: "1988-04-02",
};

function companion(patch: Partial<ShareCompanion> & Pick<ShareCompanion, "id" | "customerId">): ShareCompanion {
  return {
    first_name: "Noa",
    last_name: "Martin",
    relationship: "enfant",
    ...patch,
  };
}

function traveler(patch: Partial<ShareTraveler> = {}): ShareTraveler {
  return { isAccountHolder: false, ...patch };
}

function see(travelers: ShareTraveler[], companions: ShareCompanion[] = []) {
  return spouseSharesBooking({ ownerId: OWNER, spouse: camille, travelers, companions });
}

test("un conjoint seul : l’autre ne voit pas le dossier", () => {
  const alone = see([traveler({ isAccountHolder: true, firstName: "Hugo", lastName: "Martin" })]);
  assert.equal(alone.shared, false);
  assert.equal(alone.reason, "seul");

  const friend = companion({
    id: "ami",
    customerId: OWNER,
    first_name: "Léa",
    last_name: "Bernard",
    relationship: "ami",
  });
  const withFriend = see(
    [traveler({ isAccountHolder: true, firstName: "Hugo", lastName: "Martin" }), traveler({ companionId: "ami" })],
    [friend]
  );
  assert.equal(withFriend.shared, false);
  assert.equal(withFriend.reason, "seul");
});

test("Margot Amar reconnaît Margot Marion Dessaint, nom de passeport différent", () => {
  const margot: ShareSpouse = {
    id: SPOUSE,
    first_name: "Margot",
    last_name: "Amar",
  };
  const companion = {
    id: "margot-passeport",
    customerId: OWNER,
    first_name: "Margot Marion",
    last_name: "Dessaint",
    relationship: null,
    birth_date: "1986-12-03",
  };
  const trip = spouseSharesBooking({
    ownerId: OWNER,
    spouse: margot,
    travelers: [
      traveler({ isAccountHolder: true, firstName: "Benjamin Salomon", lastName: "Amar" }),
      traveler({ companionId: "margot-passeport", firstName: "Margot Marion", lastName: "Dessaint" }),
    ],
    companions: [companion],
    reference: "TB-2026-0151",
  });
  assert.equal(trip.shared, true);
  assert.equal(trip.reason, "voyageur");
});

test("nom de jeune fille, prénoms multiples, accents et nom d’usage d’un seul côté", () => {
  const lea: ShareSpouse = {
    id: SPOUSE,
    first_name: "Léa",
    last_name: "Martin",
    usage_name: "Cohen",
  };
  const maiden = spouseSharesBooking({
    ownerId: OWNER,
    spouse: { id: SPOUSE, first_name: "Béatrice", last_name: "Boukris" },
    travelers: [
      traveler({ isAccountHolder: true, firstName: "Guy", lastName: "Boukris" }),
      traveler({ firstName: "Beatrice Jacqueline Michelle", lastName: "Halpern" }),
    ],
    companions: [],
  });
  assert.equal(maiden.shared, true);

  const compound = spouseSharesBooking({
    ownerId: OWNER,
    spouse: { id: SPOUSE, first_name: "Ilana Joane Perle", last_name: "Taieb" },
    travelers: [
      traveler({ isAccountHolder: true, firstName: "Elad", lastName: "Taieb" }),
      traveler({ firstName: "Ilana", lastName: "Taieb" }),
    ],
    companions: [],
  });
  assert.equal(compound.shared, true);

  const usageOnly = spouseSharesBooking({
    ownerId: OWNER,
    spouse: lea,
    travelers: [
      traveler({ isAccountHolder: true, firstName: "Hugo", lastName: "Martin" }),
      traveler({ firstName: "Lea Marie", lastName: "Dupont", usageName: "Cohen" }),
    ],
    companions: [],
  });
  assert.equal(usageOnly.shared, true);
});

test("deux voyageurs au même premier prénom, sans identité, restent ambigus", () => {
  const trip = spouseSharesBooking({
    ownerId: OWNER,
    spouse: { id: SPOUSE, first_name: "Margot", last_name: "Amar" },
    travelers: [
      traveler({ isAccountHolder: true, firstName: "Benjamin", lastName: "Amar" }),
      traveler({ firstName: "Margot", lastName: "Dessaint" }),
      traveler({ firstName: "Margot", lastName: "Bernard" }),
    ],
    companions: [],
  });
  assert.equal(trip.shared, false);
  assert.equal(trip.reason, "seul");
});

test("une date de naissance contradictoire écarte le premier prénom", () => {
  const trip = spouseSharesBooking({
    ownerId: OWNER,
    spouse: { id: SPOUSE, first_name: "Margot", last_name: "Amar", birth_date: "1986-12-03" },
    travelers: [
      traveler({ isAccountHolder: true, firstName: "Benjamin", lastName: "Amar" }),
      traveler({ firstName: "Margot Marion", lastName: "Dessaint", birthDate: "1990-01-01" }),
    ],
    companions: [],
  });
  assert.equal(trip.shared, false);
});

test("le couple : les deux voient le dossier", () => {
  const both = see([
    traveler({ isAccountHolder: true, firstName: "Hugo", lastName: "Martin" }),
    traveler({ companionId: "camille", firstName: "Camille", lastName: "Martin" }),
  ], [
    companion({
      id: "camille",
      customerId: OWNER,
      first_name: "Camille",
      last_name: "Martin",
      birth_date: "1988-04-02",
      relationship: "conjoint",
    }),
  ]);
  assert.equal(both.shared, true);
  assert.equal(both.reason, "voyageur");
});

test("avec les enfants : les deux parents voient le dossier", () => {
  const child = companion({ id: "noa", customerId: OWNER, relationship: "enfant" });
  const trip = see(
    [
      traveler({ isAccountHolder: true, firstName: "Hugo", lastName: "Martin" }),
      traveler({ companionId: "noa", firstName: "Noa", lastName: "Martin" }),
    ],
    [child]
  );
  assert.equal(trip.shared, true);
  assert.equal(trip.reason, "famille");
});

test("enfants seuls : les deux parents voient le dossier", () => {
  const child = companion({ id: "noa", customerId: OWNER, relationship: "enfant" });
  const only = see([traveler({ companionId: "noa", firstName: "Noa", lastName: "Martin" })], [child]);
  assert.equal(only.shared, true);
  assert.equal(only.reason, "famille");
});

test("un accompagnant présent sur les deux fiches ouvre le dossier", () => {
  const nanny = companion({
    id: "nounou",
    customerId: OWNER,
    first_name: "Inès",
    last_name: "Colin",
    relationship: "ami",
    birth_date: "1992-01-01",
  });
  const same = companion({
    id: "nounou-b",
    customerId: SPOUSE,
    first_name: "Inès",
    last_name: "Colin",
    relationship: "ami",
    birth_date: "1992-01-01",
  });
  const trip = see([traveler({ companionId: "nounou" })], [nanny, same]);
  assert.equal(trip.shared, true);
  assert.equal(trip.reason, "famille");
});

const holder: TravelAudienceHolder = {
  id: OWNER,
  phone: "+33601020304",
  firstName: "Hugo",
  optInAt: "2026-01-01T00:00:00Z",
  optOutAt: null,
};

const twinPhone = "+33699001122";

const twin: TravelAudienceTwin = {
  id: SPOUSE,
  phone: twinPhone,
  firstName: "Camille",
  lastName: "Martin",
  birthDate: "1988-04-02",
  optInAt: "2026-02-01T00:00:00Z",
  optOutAt: null,
};

function childCompanion(): TravelAudienceCompanion {
  return {
    id: "noa",
    customerId: OWNER,
    relationship: "enfant",
    phone: null,
    firstName: "Noa",
    lastName: "Martin",
    optOutAt: null,
    introSentAt: null,
  };
}

function childTraveler(): TravelAudienceTraveler {
  return {
    id: "trav-noa",
    companionId: "noa",
    isAccountHolder: false,
    whatsappTravelUpdates: true,
    firstName: "Noa",
    lastName: "Martin",
  };
}

const BODY = "Vol AF123 Paris → Tel Aviv.\nhttps://travelba.fr/mon-compte/reservations/TB-1";

test("enfants seuls : les deux conjoints reçoivent le même WhatsApp", () => {
  const selected = selectTravelWhatsappAudience({
    holder,
    travelers: [childTraveler()],
    companions: [childCompanion()],
    twins: [twin],
  });
  assert.equal(selected.recipients.some((row) => row.role === "holder"), true);
  const copy = selected.recipients.find((row) => row.role === "jumeau");
  assert.equal(copy?.phone, twinPhone);
  assert.equal(copy?.introSent, true);
  const plan = planSpouseTravelDeliveries({
    kind: "vol",
    visible: true,
    body: BODY,
    dossier: "Tel Aviv",
    audience: selected,
  });
  assert.equal(plan.length, 1);
  assert.equal(plan[0]?.intro, null);
  assert.equal(plan[0]?.body, travelTextForTwin(BODY));
  assert.match(plan[0]?.body || "", /AF123/);
  assert.match(plan[0]?.body || "", /mon-compte\/reservations\/TB-1/);

  const hidden = planSpouseTravelDeliveries({
    kind: "vol",
    visible: false,
    body: BODY,
    dossier: "Tel Aviv",
    audience: selected,
  });
  assert.equal(hidden.length, 0);
});

test("enfants seuls, même numéro : un seul envoi", () => {
  const selected = selectTravelWhatsappAudience({
    holder,
    travelers: [childTraveler()],
    companions: [childCompanion()],
    twins: [{ ...twin, phone: holder.phone }],
  });
  assert.equal(selected.recipients.filter((row) => row.phone === holder.phone).length, 1);
  assert.equal(selected.skipped.some((row) => row.reason === "doublon"), true);
  const plan = planSpouseTravelDeliveries({
    kind: "vol",
    visible: true,
    body: BODY,
    dossier: "Tel Aviv",
    audience: selected,
  });
  assert.equal(plan.length, 0);
});

test("TB-2026-0033 n’est jamais partagé et n’envoie aucun WhatsApp au conjoint", () => {
  const child = companion({ id: "noa", customerId: OWNER, relationship: "enfant" });
  const travelers = [
    traveler({ isAccountHolder: true, firstName: "Simon", lastName: "Albilila" }),
    traveler({ companionId: "noa", firstName: "Noa", lastName: "Martin" }),
  ];
  const open = spouseSharesBooking({
    ownerId: OWNER,
    spouse: camille,
    travelers,
    companions: [child],
    reference: "TB-2026-0001",
  });
  assert.equal(open.shared, true);
  const closed = spouseSharesBooking({
    ownerId: OWNER,
    spouse: camille,
    travelers,
    companions: [child],
    reference: SPOUSE_EXCLUDED_BOOKING_REFERENCE,
  });
  assert.equal(closed.shared, false);
  assert.equal(closed.reason, "exclu");
  assert.equal(SPOUSE_EXCLUDED_BOOKING_REFERENCE, "TB-2026-0033");

  const spouse: TravelAudienceCompanion = {
    id: "spouse",
    customerId: OWNER,
    relationship: "conjoint",
    phone: "+33611223344",
    firstName: "Camille",
    lastName: "Martin",
    optOutAt: null,
    introSentAt: null,
  };
  const selected = selectTravelWhatsappAudience({
    holder,
    travelers: [childTraveler(), { id: "trav-spouse", companionId: "spouse", isAccountHolder: false, whatsappTravelUpdates: true, firstName: "Camille", lastName: "Martin" }],
    companions: [childCompanion(), spouse],
    twins: [twin],
    reference: "tb-2026-0033",
  });
  assert.equal(selected.recipients.some((row) => row.role === "holder"), true);
  assert.equal(selected.recipients.some((row) => row.role === "jumeau" || row.role === "spouse"), false);
  assert.equal(selected.skipped.some((row) => row.reason === "exclu"), true);
  const plan = planSpouseTravelDeliveries({
    kind: "vol",
    visible: true,
    body: BODY,
    dossier: "Surprise",
    audience: {
      recipients: [
        {
          role: "jumeau",
          phone: twinPhone,
          customerId: SPOUSE,
          companionId: null,
          travelerId: null,
          firstName: "Camille",
          introSent: true,
        },
        {
          role: "spouse",
          phone: "+33611223344",
          customerId: null,
          companionId: "spouse",
          travelerId: "trav-spouse",
          firstName: "Camille",
          introSent: true,
        },
      ],
    },
    reference: SPOUSE_EXCLUDED_BOOKING_REFERENCE,
  });
  assert.equal(plan.length, 0);
});
