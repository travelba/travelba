import {
  firstNameOnlyMatches,
  foldName,
  nameTokens,
  sameRecordedIdentity,
  type PersonIdentity,
} from "./person-match";
import { foldLetters } from "./text";
import { spouseMaySeeTripPurpose } from "./trip-purpose";

/**
 * Visibilité d’un dossier entre deux conjoints liés (comptes jumeaux).
 * Le titulaire du dossier le voit toujours. L’autre le voit seulement
 * s’il voyage et si l’objet est perso ou perso imputé entreprise.
 * Un séjour Pro, un objet encore vide, ou un voyage sans le conjoint restent fermés.
 */

/**
 * Surprise Laufer (Simon Albilila).
 * Ce dossier n’est jamais partagé au conjoint et ne lui envoie aucun WhatsApp,
 * quelle que soit sa visibilité.
 */
export const SPOUSE_EXCLUDED_BOOKING_REFERENCE = "TB-2026-0033";

export function spouseBookingIsPrivate(reference: string | null | undefined) {
  return (reference || "").trim().toUpperCase() === SPOUSE_EXCLUDED_BOOKING_REFERENCE;
}

const HOUSEHOLD = new Set([
  "enfant",
  "fille",
  "fils",
  "famille",
  "parent",
  "mere",
  "pere",
  "child",
  "kid",
]);

/** Enfant, parent ou famille. Un ami d’un seul côté n’entre pas. */
export function isHouseholdRelationship(value: string | null | undefined) {
  const key = foldLetters(value);
  if (!key) return false;
  if (HOUSEHOLD.has(key)) return true;
  return key.startsWith("enfant");
}

export type ShareTraveler = {
  isAccountHolder?: boolean;
  companionId?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  usageName?: string | null;
  birthDate?: string | null;
};

export type ShareCompanion = PersonIdentity & {
  id: string;
  customerId: string;
  relationship?: string | null;
};

export type ShareSpouse = PersonIdentity & { id: string };

export type ShareReason = "voyageur" | "famille" | "seul" | "exclu" | "pro" | "a_confirmer";

function personOf(row: {
  first_name?: string | null;
  last_name?: string | null;
  usage_name?: string | null;
  birth_date?: string | null;
}): PersonIdentity {
  return {
    first_name: row.first_name ?? null,
    last_name: row.last_name ?? null,
    usage_name: row.usage_name,
    birth_date: row.birth_date,
  };
}

function travelerParty(traveler: ShareTraveler, companions: Map<string, ShareCompanion>): PersonIdentity {
  const companion = traveler.companionId ? companions.get(traveler.companionId) : undefined;
  if (companion) {
    return {
      first_name: companion.first_name || traveler.firstName || null,
      last_name: companion.last_name || traveler.lastName || null,
      usage_name: companion.usage_name ?? traveler.usageName,
      birth_date: companion.birth_date ?? traveler.birthDate,
    };
  }
  return {
    first_name: traveler.firstName || null,
    last_name: traveler.lastName || null,
    usage_name: traveler.usageName,
    birth_date: traveler.birthDate,
  };
}

function birthDay(value: string | null | undefined) {
  const raw = (value || "").trim();
  return raw ? raw.slice(0, 10) : "";
}

function birthDatesConflict(left: string | null | undefined, right: string | null | undefined) {
  const a = birthDay(left);
  const b = birthDay(right);
  return Boolean(a && b && a !== b);
}

/** Premier prénom, dans un sens ou dans l’autre : « Margot » = « Margot Marion ». */
export function givenNamesAlign(left: string | null | undefined, right: string | null | undefined) {
  return firstNameOnlyMatches(left, right) || firstNameOnlyMatches(right, left);
}

/**
 * Le conjoint jumelé voyage sur ce dossier.
 * D’abord l’identité déjà en fiche (prénom et nom de naissance ou d’usage).
 * Sinon le premier prénom, s’il désigne un seul voyageur non titulaire,
 * et si les dates de naissance connues des deux côtés ne se contredisent pas.
 * Un nom de passeport différent (Dessaint / Amar) n’écarte pas ce rapprochement.
 */
export function spouseTravelsOnBooking(input: {
  spouse: ShareSpouse;
  travelers: ShareTraveler[];
  companions: ShareCompanion[];
}): boolean {
  const byId = new Map(input.companions.map((row) => [row.id, row]));
  const spouse = personOf(input.spouse);
  if (!nameTokens(spouse.first_name).length && !foldName(spouse.last_name)) return false;
  const parties: PersonIdentity[] = [];
  for (const traveler of input.travelers) {
    if (traveler.isAccountHolder) continue;
    parties.push(travelerParty(traveler, byId));
  }
  if (
    parties.some(
      (party) => sameRecordedIdentity(spouse, party) && !birthDatesConflict(spouse.birth_date, party.birth_date)
    )
  ) {
    return true;
  }
  const aligned = parties.filter((party) => {
    if (birthDatesConflict(spouse.birth_date, party.birth_date)) return false;
    return givenNamesAlign(spouse.first_name, party.first_name);
  });
  return aligned.length === 1;
}

/** Même personne sur les deux fiches : accompagnant commun, quel que soit le lien. */
export function commonCompanions(companions: ShareCompanion[], ownerId: string, spouseId: string) {
  const left = companions.filter((row) => row.customerId === ownerId);
  const right = companions.filter((row) => row.customerId === spouseId);
  return left.filter((row) => right.some((other) => sameRecordedIdentity(personOf(row), personOf(other))));
}

/**
 * L’autre conjoint voit-il ce dossier ?
 * `ownerId` est le titulaire du dossier. `spouse` est la fiche liée.
 */
export function spouseSharesBooking(input: {
  ownerId: string;
  spouse: ShareSpouse;
  travelers: ShareTraveler[];
  companions: ShareCompanion[];
  reference?: string | null;
  tripPurpose?: string | null;
  /** Faux tant que la colonne n’est pas en base : l’ancienne règle famille reste. */
  purposeReady?: boolean;
}): { shared: boolean; reason: ShareReason } {
  if (spouseBookingIsPrivate(input.reference)) return { shared: false, reason: "exclu" };
  // Le titulaire voit toujours son dossier. La règle conjoint ne s’applique qu’à l’autre fiche.
  if (input.spouse.id && input.ownerId && input.spouse.id === input.ownerId) {
    return { shared: true, reason: "voyageur" };
  }
  const purposeReady = input.purposeReady !== false;
  if (purposeReady && !spouseMaySeeTripPurpose(input.tripPurpose)) {
    return { shared: false, reason: input.tripPurpose === "pro" ? "pro" : "a_confirmer" };
  }
  const byId = new Map(input.companions.map((row) => [row.id, row]));
  const common = commonCompanions(input.companions, input.ownerId, input.spouse.id);
  const spouseTravels = spouseTravelsOnBooking({
    spouse: input.spouse,
    travelers: input.travelers,
    companions: input.companions,
  });
  if (purposeReady) {
    if (spouseTravels) return { shared: true, reason: "voyageur" };
    return { shared: false, reason: "seul" };
  }
  let familyTravels = false;
  for (const traveler of input.travelers) {
    if (traveler.isAccountHolder) continue;
    const party = travelerParty(traveler, byId);
    const companion = traveler.companionId ? byId.get(traveler.companionId) : undefined;
    const household = Boolean(
      companion &&
        (companion.customerId === input.ownerId || companion.customerId === input.spouse.id) &&
        isHouseholdRelationship(companion.relationship)
    );
    const sharedPerson = common.some((row) => sameRecordedIdentity(personOf(row), party));
    if (household || sharedPerson) familyTravels = true;
  }
  if (spouseTravels) return { shared: true, reason: "voyageur" };
  if (familyTravels) return { shared: true, reason: "famille" };
  return { shared: false, reason: "seul" };
}
