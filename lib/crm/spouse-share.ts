import { sameRecordedIdentity, type PersonIdentity } from "./person-match";
import { foldLetters } from "./text";

/**
 * Visibilité d’un dossier entre deux conjoints liés (comptes jumeaux).
 * Le titulaire du dossier le voit toujours. L’autre le voit s’il voyage,
 * ou si un enfant ou un accompagnant commun de la famille voyage.
 * Des enfants seuls, sans les parents, sont vus par les deux.
 * Un conjoint seul, sans membre commun, reste le seul à voir le dossier.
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

export type ShareReason = "voyageur" | "famille" | "seul" | "exclu";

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
}): { shared: boolean; reason: ShareReason } {
  if (spouseBookingIsPrivate(input.reference)) return { shared: false, reason: "exclu" };
  const byId = new Map(input.companions.map((row) => [row.id, row]));
  const spouse = personOf(input.spouse);
  const common = commonCompanions(input.companions, input.ownerId, input.spouse.id);
  let spouseTravels = false;
  let familyTravels = false;
  for (const traveler of input.travelers) {
    if (traveler.isAccountHolder) continue;
    const party = travelerParty(traveler, byId);
    if (sameRecordedIdentity(spouse, party)) spouseTravels = true;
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
