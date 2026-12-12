import type { ExtractedIdentity } from "./identity";
import { greetingGivenName, shownPersonName } from "./identity";
import { distinctPassportPeople } from "./passport-extract";
import {
  identitiesCouldBeSame,
  isPlaceholderTraveler,
  namesReferToSamePerson,
  type PersonIdentity,
} from "./person-match";
import {
  passportMatchesTraveler,
  passportPendingForTraveler,
  travelersPassportUncertain,
  type PassportCompanion,
} from "./trip-documents";
import type { CrmBookingTraveler, CrmTravelDocument } from "./types";

/** L’agence valide : le livret reçu remplace celui qui est déjà valable. */
export const PASSPORT_REVIEW_REPLACE = "Un passeport valable est déjà au coffre.";

/** L’agence rattache : le voyageur n’est pas certain. */
export const PASSPORT_REVIEW_DOUBT = "Le voyageur n’est pas certain.";

export type PassportAskKind = "manquant" | "expire" | "insuffisant";

export type PassportPhotoAsk = {
  travelerId: string;
  givenName: string;
  kind: PassportAskKind;
  /** AAAA-MM-JJ */
  expiresOn: string | null;
  /** AAAA-MM-JJ */
  returnOn: string | null;
};

export type PassportReply = { fr: string; en: string; he: string };

export type PassportFiling = {
  outcome: "ignored" | "already" | "attached" | "pending";
  reply: PassportReply | null;
  /** Voyageur certain. Null si le doute empêche le rattachement. */
  traveler: CrmBookingTraveler | null;
  /** Ligne coffre : pas de dossier. Ligne de séjour : dossier + voyageur. */
  bookingId: string | null;
  travelerId: string | null;
  companionId: string | null;
  needsReview: boolean;
  reviewReason: string | null;
  /** Journal et file agence. Sans numéro. */
  agencyNote: string | null;
  /** Vrai : une demande ouverte pour l’agence. */
  request: boolean;
  identity: ExtractedIdentity | null;
  /** Dossier du journal, même si la pièce reste au coffre. */
  journalBookingId: string | null;
};

type StayDates = { id: string; end_date?: string | null; start_date?: string | null };

function isoDay(value: string | null | undefined) {
  const day = (value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : "";
}

function addMonths(iso: string, months: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const cursor = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate();
  cursor.setUTCDate(Math.min(day, last));
  return cursor.toISOString().slice(0, 10);
}

function plusDays(iso: string, days: number) {
  const date = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function numberKey(value: string | null | undefined) {
  return (value || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

function partyOf(travelers: CrmBookingTraveler[]) {
  const named = travelers.filter((traveler) => !isPlaceholderTraveler(traveler.first_name, traveler.last_name));
  return named.length ? named : travelers.filter((traveler) => traveler.first_name || traveler.last_name);
}

function personOf(
  traveler: CrmBookingTraveler,
  holder: PersonIdentity | null,
  companions: PassportCompanion[]
): PersonIdentity {
  const linked = traveler.companion_id ? companions.find((row) => row.id === traveler.companion_id) : null;
  const asHolder = traveler.is_account_holder === true;
  return {
    first_name: traveler.first_name || linked?.first_name || (asHolder ? holder?.first_name : null) || null,
    last_name: traveler.last_name || linked?.last_name || (asHolder ? holder?.last_name : null) || null,
    usage_name: traveler.usage_name || linked?.usage_name || (asHolder ? holder?.usage_name : null) || null,
    birth_date: traveler.birth_date || linked?.birth_date || (asHolder ? holder?.birth_date : null) || null,
  };
}

function identityPerson(identity: ExtractedIdentity): PersonIdentity {
  return {
    first_name: identity.first_name,
    last_name: identity.last_name,
    usage_name: identity.usage_name,
    birth_date: identity.birth_date,
  };
}

/** Le prénom du voyageur est sur le passeport. Des prénoms en plus ne gênent pas. */
function nameFit(identity: ExtractedIdentity, person: PersonIdentity): "yes" | "maybe" | "no" {
  const paper = identityPerson(identity);
  const left = isoDay(paper.birth_date);
  const right = isoDay(person.birth_date);
  const names = namesReferToSamePerson(paper, person);
  if (left && right && left !== right) return names ? "maybe" : "no";
  if (names) return "yes";
  if (identitiesCouldBeSame(paper, person)) return "maybe";
  return "no";
}

function tripReturn(traveler: CrmBookingTraveler, stays: StayDates[], fallback: string | null) {
  const stay = stays.find((row) => row.id === traveler.booking_id);
  return isoDay(stay?.end_date) || isoDay(stay?.start_date) || isoDay(fallback);
}

/** Valable le jour du retour, et encore six mois après. Sans date de retour : six mois à partir d’aujourd’hui. */
export function passportCoversTrip(expiresOn: string | null | undefined, returnOn: string | null | undefined, today: string) {
  const expires = isoDay(expiresOn);
  if (!expires) return true;
  const day = isoDay(today);
  if (day && expires <= day) return false;
  const back = isoDay(returnOn);
  if (!back) return !day || expires > plusDays(day, 180);
  if (expires <= back) return false;
  return expires >= addMonths(back, 6);
}

function given(traveler: CrmBookingTraveler) {
  const name = greetingGivenName(traveler.first_name);
  if (!name || name.length > 40 || /[%]|https?:|mot de passe/i.test(name)) return null;
  return name;
}

/**
 * Voyageurs à qui demander une photo : passeport absent, expiré,
 * ou plus valable six mois après le retour. Un livret en attente de validation
 * coupe la relance. Un homonyme du coffre aussi : l’agence tranche, pas le client.
 */
export function travelersNeedingPassportPhoto(
  travelers: CrmBookingTraveler[],
  docs: CrmTravelDocument[],
  options: {
    today: string;
    holder?: PersonIdentity | null;
    companions?: PassportCompanion[];
    returnOn?: string | null;
  }
): PassportPhotoAsk[] {
  const holder = options.holder ?? null;
  const companions = options.companions ?? [];
  const fallback = isoDay(options.returnOn);
  const uncertain = new Set(
    travelersPassportUncertain(travelers, docs, { holder, companions, returnOn: fallback || null }).map(
      (traveler) => traveler.id
    )
  );
  const asks: PassportPhotoAsk[] = [];
  for (const traveler of partyOf(travelers)) {
    if (uncertain.has(traveler.id)) continue;
    const name = given(traveler);
    if (!name) continue;
    if (docs.some((doc) => passportPendingForTraveler(doc, traveler, holder, companions))) continue;
    const back = tripReturn(traveler, [], fallback);
    const held = docs.filter((doc) => passportMatchesTraveler(doc, traveler, holder, companions));
    if (held.some((doc) => passportCoversTrip(doc.expires_on, back, options.today))) continue;
    if (!held.length) {
      asks.push({ travelerId: traveler.id, givenName: name, kind: "manquant", expiresOn: null, returnOn: back || null });
      continue;
    }
    const dated = held
      .map((doc) => isoDay(doc.expires_on))
      .filter(Boolean)
      .sort()
      .at(-1) || null;
    const beforeReturn = Boolean(back && dated && dated <= back);
    asks.push({
      travelerId: traveler.id,
      givenName: name,
      kind: beforeReturn ? "expire" : "insuffisant",
      expiresOn: dated,
      returnOn: back || null,
    });
  }
  return asks;
}

function placement(traveler: CrmBookingTraveler) {
  if (traveler.companion_id) {
    return { bookingId: null, travelerId: null, companionId: traveler.companion_id };
  }
  if (traveler.is_account_holder) {
    return { bookingId: null, travelerId: null, companionId: null };
  }
  return { bookingId: traveler.booking_id, travelerId: traveler.id, companionId: null };
}

function lines(fr: string, en: string, he: string): PassportReply {
  return { fr, en, he };
}

function named(name: string | null, fr: (who: string) => string, en: (who: string) => string, he: (who: string) => string): PassportReply {
  const who = name || "";
  return lines(fr(who), en(who), he(who));
}

function filingBase(partial: Omit<PassportFiling, "traveler" | "bookingId" | "travelerId" | "companionId" | "journalBookingId"> & {
  traveler?: CrmBookingTraveler | null;
}): PassportFiling {
  const traveler = partial.traveler ?? null;
  const place = traveler ? placement(traveler) : { bookingId: null, travelerId: null, companionId: null };
  return {
    outcome: partial.outcome,
    reply: partial.reply,
    traveler,
    bookingId: place.bookingId,
    travelerId: place.travelerId,
    companionId: place.companionId,
    needsReview: partial.needsReview,
    reviewReason: partial.reviewReason,
    agencyNote: partial.agencyNote,
    request: partial.request,
    identity: partial.identity,
    journalBookingId: traveler?.booking_id || null,
  };
}

function label(traveler: CrmBookingTraveler | null, identity: ExtractedIdentity | null) {
  if (traveler) {
    const name = shownPersonName(traveler);
    if (name && name !== "Voyageur") return name;
  }
  const fromPaper = shownPersonName(identity);
  return fromPaper || "un voyageur";
}

/**
 * Photo reçue sur WhatsApp.
 * Nom et prénom suffisent : un prénom de plus sur le passeport reste la même personne.
 * Le nom d’usage (épouse) et le nom de naissance se comparent des deux côtés.
 * Doute, ou passeport déjà valable : la photo est gardée, rien n’est écrasé.
 */
export function decidePassportIntake(input: {
  identities: ExtractedIdentity[];
  travelers: CrmBookingTraveler[];
  holder?: PersonIdentity | null;
  companions?: PassportCompanion[];
  documents: CrmTravelDocument[];
  today: string;
  returnOn?: string | null;
  stays?: StayDates[];
}): PassportFiling {
  const people = distinctPassportPeople(input.identities).filter(
    (identity) => (identity.doc_type === "passport" || identity.doc_type === "id_card") && identity.first_name && identity.last_name
  );
  const passports = people.filter((identity) => identity.doc_type === "passport");
  const identity = (passports.length ? passports : people)[0] || null;
  if (!identity || identity.doc_type !== "passport") {
    return filingBase({
      outcome: "ignored",
      reply: null,
      needsReview: false,
      reviewReason: null,
      agencyNote: null,
      request: false,
      identity: null,
    });
  }

  const holder = input.holder ?? null;
  const companions = input.companions ?? [];
  const party = partyOf(input.travelers);
  const key = numberKey(identity.number);
  if (key) {
    const same = input.documents.filter((doc) => doc.doc_type === "passport" && numberKey(doc.number) === key);
    if (same.some((doc) => doc.needs_review !== true)) {
      const traveler = party.find((row) => nameFit(identity, personOf(row, holder, companions)) === "yes") || null;
      const who = greetingGivenName(traveler?.first_name) || greetingGivenName(identity.first_name);
      return filingBase({
        outcome: "already",
        traveler,
        reply: named(
          who,
          (name) => (name ? `Le passeport de ${name} est déjà au coffre.` : "Ce passeport est déjà au coffre."),
          (name) => (name ? `${name}’s passport is already in the vault.` : "This passport is already in the vault."),
          (name) => (name ? `הדרכון של ${name} כבר בכספת.` : "הדרכון כבר בכספת.")
        ),
        needsReview: false,
        reviewReason: null,
        agencyNote: null,
        request: false,
        identity,
      });
    }
    if (same.length) {
      return filingBase({
        outcome: "already",
        reply: lines(
          "Ce passeport est déjà en attente de vérification.",
          "This passport is already waiting for a check.",
          "הדרכון כבר ממתין לבדיקה."
        ),
        needsReview: false,
        reviewReason: null,
        agencyNote: null,
        request: false,
        identity,
      });
    }
  }

  if (passports.length > 1) {
    return filingBase({
      outcome: "pending",
      reply: lines(
        "J’ai reçu un passeport. L’agence vérifie à qui il correspond avant de l’enregistrer.",
        "I’ve received a passport. The agency will check who it belongs to before saving it.",
        "קיבלתי דרכון. הסוכנות בודקת למי הוא שייך לפני השמירה."
      ),
      needsReview: true,
      reviewReason: PASSPORT_REVIEW_DOUBT,
      agencyNote: "Passeport reçu sur WhatsApp. Plusieurs personnes sur la photo : rien n’est rattaché.",
      request: true,
      identity,
    });
  }

  const fits = party.map((traveler) => ({
    traveler,
    fit: nameFit(identity, personOf(traveler, holder, companions)),
  }));
  const certain = fits.filter((row) => row.fit === "yes");
  const maybe = fits.filter((row) => row.fit === "maybe");
  if (certain.length !== 1) {
    const who = label(null, identity);
    return filingBase({
      outcome: "pending",
      reply: lines(
        "J’ai reçu un passeport. L’agence vérifie à qui il correspond avant de l’enregistrer.",
        "I’ve received a passport. The agency will check who it belongs to before saving it.",
        "קיבלתי דרכון. הסוכנות בודקת למי הוא שייך לפני השמירה."
      ),
      needsReview: true,
      reviewReason: PASSPORT_REVIEW_DOUBT,
      agencyNote:
        certain.length > 1
          ? `Passeport reçu sur WhatsApp pour ${who}. Plusieurs voyageurs correspondent : rien n’est rattaché.`
          : `Passeport reçu sur WhatsApp pour ${who}. Le voyageur n’est pas certain : rien n’est rattaché.`,
      request: true,
      identity,
    });
  }

  const traveler = certain[0].traveler;
  const who = greetingGivenName(traveler.first_name) || greetingGivenName(identity.first_name);
  const back = tripReturn(traveler, input.stays || [], isoDay(input.returnOn));
  const held = input.documents.filter((doc) => passportMatchesTraveler(doc, traveler, holder, companions));
  const valid = held.some((doc) => passportCoversTrip(doc.expires_on, back, input.today));
  if (maybe.length && !valid) {
    const person = label(traveler, identity);
    return filingBase({
      outcome: "pending",
      reply: lines(
        "J’ai reçu un passeport. L’agence vérifie à qui il correspond avant de l’enregistrer.",
        "I’ve received a passport. The agency will check who it belongs to before saving it.",
        "קיבלתי דרכון. הסוכנות בודקת למי הוא שייך לפני השמירה."
      ),
      needsReview: true,
      reviewReason: PASSPORT_REVIEW_DOUBT,
      agencyNote: `Passeport reçu sur WhatsApp pour ${person}. Un autre voyageur est trop proche : rien n’est rattaché.`,
      request: true,
      identity,
    });
  }
  if (valid) {
    const person = label(traveler, identity);
    return filingBase({
      outcome: "pending",
      traveler,
      reply: named(
        who,
        (name) =>
          name
            ? `J’ai reçu le passeport de ${name}. L’agence le vérifie avant de remplacer celui qui est déjà au coffre.`
            : "J’ai reçu un passeport. L’agence le vérifie avant de l’enregistrer.",
        (name) =>
          name
            ? `I’ve received ${name}’s passport. The agency will check it before replacing the one already in the vault.`
            : "I’ve received a passport. The agency will check it before saving it.",
        (name) =>
          name
            ? `קיבלתי את הדרכון של ${name}. הסוכנות בודקת אותו לפני החלפת זה שכבר בכספת.`
            : "קיבלתי דרכון. הסוכנות בודקת אותו לפני השמירה."
      ),
      needsReview: true,
      reviewReason: PASSPORT_REVIEW_REPLACE,
      agencyNote: `Passeport reçu sur WhatsApp pour ${person}. Un passeport valable est déjà au coffre : rien n’est remplacé.`,
      request: true,
      identity,
    });
  }

  const person = label(traveler, identity);
  return filingBase({
    outcome: "attached",
    traveler,
    reply: named(
      who,
      (name) => (name ? `Le passeport de ${name} est enregistré.` : "Le passeport est enregistré."),
      (name) => (name ? `${name}’s passport is saved.` : "The passport is saved."),
      (name) => (name ? `הדרכון של ${name} נשמר.` : "הדרכון נשמר.")
    ),
    needsReview: false,
    reviewReason: null,
    agencyNote: `Passeport enregistré pour ${person}, reçu sur WhatsApp.`,
    request: false,
    identity,
  });
}
