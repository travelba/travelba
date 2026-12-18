import { foldName, isPlaceholderTraveler, matchTravelerToParty, namesReferToSamePerson } from "./person-match";
import type { CrmCompanion, CrmCustomer } from "./types";

export type HouseholdMember = {
  key: string;
  first_name: string;
  last_name: string;
  companion_id: string | null;
  is_account_holder: boolean;
  birth_date: string | null;
  label: string;
};

export type LinkedTraveler = {
  first_name?: string | null;
  last_name?: string | null;
  companion_id?: string | null;
  is_account_holder?: boolean | null;
};

export function holderKey() {
  return "holder";
}

export function companionKey(id: string) {
  return `companion:${id}`;
}

export function personLabel(first: string | null | undefined, last: string | null | undefined) {
  return [first, last].filter(Boolean).join(" ").trim();
}

export function householdMembers(
  holder: Pick<CrmCustomer, "first_name" | "last_name"> & { birth_date?: string | null },
  companions: Pick<CrmCompanion, "id" | "first_name" | "last_name" | "birth_date">[]
): HouseholdMember[] {
  const holderName = personLabel(holder.first_name, holder.last_name) || "Titulaire";
  const people: HouseholdMember[] = [
    {
      key: holderKey(),
      first_name: holder.first_name,
      last_name: holder.last_name,
      companion_id: null,
      is_account_holder: true,
      birth_date: holder.birth_date || null,
      label: `${holderName} (titulaire)`,
    },
  ];
  for (const companion of companions) {
    people.push({
      key: companionKey(companion.id),
      first_name: companion.first_name,
      last_name: companion.last_name,
      companion_id: companion.id,
      is_account_holder: false,
      birth_date: companion.birth_date,
      label: personLabel(companion.first_name, companion.last_name) || "Voyageur",
    });
  }
  return people;
}

export function memberByKey(members: HouseholdMember[], key: string | null | undefined) {
  return members.find((row) => row.key === key) || null;
}

export function travelerIsLinked(traveler: LinkedTraveler) {
  if (traveler.is_account_holder) return true;
  return Boolean(traveler.companion_id);
}

export function travelerNeedsHousehold(traveler: LinkedTraveler) {
  if (isPlaceholderTraveler(traveler.first_name, traveler.last_name)) return false;
  const named = Boolean(
    (traveler.first_name || "").trim() || (traveler.last_name || "").trim()
  );
  return named && !travelerIsLinked(traveler);
}

export function attachTravelerToHousehold(
  traveler: LinkedTraveler,
  holder: { first_name: string | null; last_name: string | null },
  companions: (Pick<CrmCompanion, "id" | "first_name" | "last_name">)[]
): LinkedTraveler {
  if (travelerIsLinked(traveler) || isPlaceholderTraveler(traveler.first_name, traveler.last_name)) {
    return traveler;
  }
  const match = matchTravelerToParty(
    { first_name: traveler.first_name ?? null, last_name: traveler.last_name ?? null },
    holder,
    companions
  );
  if (!match) return traveler;
  const firstNameOnly = !foldName(traveler.last_name);
  if (match.kind === "holder") {
    return {
      ...traveler,
      is_account_holder: true,
      companion_id: null,
      first_name: fullerGivenName(traveler.first_name, holder.first_name),
      last_name: firstNameOnly ? holder.last_name || traveler.last_name : traveler.last_name || holder.last_name,
    };
  }
  const companion = companions.find((row) => row.id === match.id);
  return {
    ...traveler,
    is_account_holder: false,
    companion_id: match.id,
    first_name: fullerGivenName(traveler.first_name, companion?.first_name),
    last_name: firstNameOnly
      ? companion?.last_name || traveler.last_name
      : traveler.last_name || companion?.last_name || null,
  };
}

/** Le reçu dit « Noa ». La fiche dit « Noa Rachel ». On garde le prénom complet. */
export function fullerGivenName(ticket: string | null | undefined, household: string | null | undefined) {
  const short = (ticket || "").trim();
  const full = (household || "").trim();
  if (!full) return short || null;
  if (!short) return full;
  const same = namesReferToSamePerson(
    { first_name: short, last_name: "Nom" },
    { first_name: full, last_name: "Nom" }
  );
  if (same && full.split(/\s+/).length >= short.split(/\s+/).length) return full;
  return short;
}

type TicketPerson = {
  first_name?: string | null;
  last_name?: string | null;
  [key: string]: unknown;
};

/**
 * Rapproche BOUGANIM/NOA de « Noa Rachel Bouganim » et pose les party_keys.
 * Un homonyme n’est pas choisi.
 */
export function alignTicketParty<T extends TicketPerson>(
  passengers: T[],
  holder: { first_name: string | null; last_name: string | null },
  companions: { id: string; first_name: string | null; last_name: string | null }[]
) {
  const keys: string[] = [];
  const next = passengers.map((person) => {
    const match = matchTravelerToParty(
      { first_name: person.first_name ?? null, last_name: person.last_name ?? null },
      holder,
      companions
    );
    if (!match) return person;
    const key = match.kind === "holder" ? holderKey() : companionKey(match.id);
    if (!keys.includes(key)) keys.push(key);
    const known = match.kind === "holder" ? holder : companions.find((row) => row.id === match.id);
    return {
      ...person,
      first_name: fullerGivenName(person.first_name, known?.first_name) || person.first_name,
      last_name: person.last_name || known?.last_name || null,
    };
  });
  return { passengers: next, party_keys: keys };
}

export function linkExtractTravelers<T extends LinkedTraveler>(
  travelers: T[],
  holder: { first_name: string | null; last_name: string | null },
  companions: (Pick<CrmCompanion, "id" | "first_name" | "last_name">)[]
): T[] {
  return travelers.map((traveler) => attachTravelerToHousehold(traveler, holder, companions) as T);
}

export function guestsLabelFromKeys(keys: string[], members: HouseholdMember[]) {
  return keys
    .map((key) => {
      const member = memberByKey(members, key);
      return member ? personLabel(member.first_name, member.last_name) : "";
    })
    .filter(Boolean)
    .join(", ");
}

export function roomPartyKeys(room: { party_keys?: unknown }) {
  return Array.isArray(room.party_keys)
    ? room.party_keys.map((key) => String(key || "")).filter(Boolean)
    : [];
}

export function applyRoomGuestLabels<T extends { guests?: string | null; party_keys?: string[] }>(
  rooms: T[],
  members: HouseholdMember[]
): T[] {
  return rooms.map((room) => {
    const keys = roomPartyKeys(room);
    const guests = guestsLabelFromKeys(keys, members);
    return guests ? { ...room, guests } : room;
  });
}

export function memberFromTravelerLink(
  traveler: LinkedTraveler,
  members: HouseholdMember[]
) {
  if (traveler.is_account_holder) return members.find((row) => row.is_account_holder) || null;
  if (traveler.companion_id) {
    return members.find((row) => row.companion_id === traveler.companion_id) || null;
  }
  return null;
}
