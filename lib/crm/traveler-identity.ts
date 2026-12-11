import { companionKey, holderKey } from "@/lib/crm/household";
import { foldName, namesReferToSamePerson, type PersonName } from "@/lib/crm/person-match";

export type AttachCompanion = PersonName & { id: string };

export type AttachPlan =
  | { action: "create" }
  | { action: "link"; companionId: string }
  | { action: "missing" }
  | {
      action: "ask";
      titulaire: boolean;
      compagnons: { compagnon_id: string; prenom: string; nom: string; date_naissance: string | null }[];
    };

function birthDay(value: string | null | undefined) {
  const raw = (value || "").trim();
  return raw ? raw.slice(0, 10) : "";
}

/** Deux dates présentes et différentes : ce n’est pas la même personne. */
export function birthConflicts(a: string | null | undefined, b: string | null | undefined) {
  const left = birthDay(a);
  const right = birthDay(b);
  return Boolean(left && right && left !== right);
}

function looksLike(recorded: PersonName, query: PersonName) {
  if (birthConflicts(recorded.birth_date, query.birth_date)) return false;
  return namesReferToSamePerson(recorded, query);
}

/**
 * Rattacher un voyageur de dossier à la fiche.
 * Un homonyme (ou le titulaire) est proposé. Rien n’est fusionné tout seul.
 * `nouveau` crée quand même. `compagnon_id` lie celui que l’agence a choisi.
 */
export function companionAttachPlan(input: {
  person: PersonName;
  holder: PersonName;
  companions: AttachCompanion[];
  compagnonId?: string | null;
  nouveau?: boolean;
}): AttachPlan {
  const compagnonId = (input.compagnonId || "").trim();
  if (compagnonId) {
    const found = input.companions.some((row) => row.id === compagnonId);
    if (!found) return { action: "missing" };
    return { action: "link", companionId: compagnonId };
  }
  if (input.nouveau) return { action: "create" };
  const matches = input.companions.filter((row) => looksLike(row, input.person));
  const titulaire = looksLike(input.holder, input.person);
  if (matches.length || titulaire) {
    return {
      action: "ask",
      titulaire,
      compagnons: matches.map((row) => ({
        compagnon_id: row.id,
        prenom: (row.first_name || "").trim(),
        nom: (row.last_name || "").trim(),
        date_naissance: birthDay(row.birth_date) || null,
      })),
    };
  }
  return { action: "create" };
}

export function travelerPartyKey(person: { companion_id?: string | null; is_account_holder?: boolean }) {
  if (person.is_account_holder) return holderKey();
  if (person.companion_id) return companionKey(person.companion_id);
  return "";
}

function printed(person: PersonName) {
  return [person.first_name, person.last_name]
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(" ");
}

/** Même prénom et même nom imprimés, accents et casse ignorés. Pas d’homonyme proche. */
export function samePrintedName(a: PersonName, b: PersonName) {
  const first = foldName(a.first_name);
  const last = foldName(a.last_name);
  if (!first && !last) return false;
  return first === foldName(b.first_name) && last === foldName(b.last_name);
}

function asPerson(value: unknown): PersonName | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { first_name?: unknown; last_name?: unknown };
  const first = typeof row.first_name === "string" ? row.first_name : null;
  const last = typeof row.last_name === "string" ? row.last_name : null;
  if (!first && !last) return null;
  return { first_name: first, last_name: last };
}

function replaceGuestText(value: string, before: PersonName, afterName: string) {
  let changed = false;
  const next = value.split(",").map((part) => {
    const trimmed = part.trim();
    if (!trimmed) return part;
    const parsed = (() => {
      const words = trimmed.split(/\s+/);
      if (words.length < 2) return null;
      return { first_name: words.slice(0, -1).join(" "), last_name: words[words.length - 1] || null };
    })();
    const hit =
      (parsed && samePrintedName(before, parsed)) || foldName(trimmed) === foldName(printed(before));
    if (!hit) return part;
    changed = true;
    return part.replace(trimmed, afterName);
  });
  return changed ? next.join(",") : null;
}

/**
 * Le nom suit sur les passagers et les hôtes. Les clés, les sièges,
 * les billets et les autres voyageurs restent.
 */
export function renameTravelerOnCard(
  details: Record<string, unknown>,
  before: PersonName,
  after: PersonName,
  matchKey = ""
): Record<string, unknown> | null {
  const afterName = printed(after);
  if (!afterName || samePrintedName(before, after)) return null;
  let changed = false;
  const next: Record<string, unknown> = { ...details };
  const partyKeys = Array.isArray(details.party_keys) ? details.party_keys.map(String) : null;

  if (Array.isArray(details.passengers)) {
    const passengers = details.passengers;
    const renamed = passengers.map((row, index) => {
      const person = asPerson(row);
      if (!person || !row || typeof row !== "object") return row;
      const keyHit = Boolean(matchKey && partyKeys && partyKeys.length === passengers.length && partyKeys[index] === matchKey);
      if (!keyHit && !samePrintedName(before, person)) return row;
      if (samePrintedName(person, after)) return row;
      changed = true;
      return { ...(row as Record<string, unknown>), first_name: after.first_name, last_name: after.last_name };
    });
    if (changed) next.passengers = renamed;
  }

  if (typeof details.guests === "string") {
    const guests = replaceGuestText(details.guests, before, afterName);
    if (guests != null) {
      changed = true;
      next.guests = guests;
    }
  }

  if (Array.isArray(details.rooms)) {
    next.rooms = details.rooms.map((room) => {
      if (!room || typeof room !== "object") return room;
      const guests = (room as { guests?: unknown }).guests;
      if (typeof guests !== "string") return room;
      const replaced = replaceGuestText(guests, before, afterName);
      if (replaced == null) return room;
      changed = true;
      return { ...(room as Record<string, unknown>), guests: replaced };
    });
  }

  return changed ? next : null;
}
