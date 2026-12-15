import { firstNameOnlyMatches, foldName, nameTokens, sameRecordedIdentity, type PersonIdentity } from "./person-match";
import { toE164 } from "./phone";
import { spouseBookingIsPrivate, spouseSharesBooking } from "./spouse-share";
import { foldLetters } from "./text";

/**
 * Infos voyage WhatsApp pour un conjoint et pour un compte jumeau du titulaire.
 * L’argent, le compte et l’espace client n’entrent pas dans cet éventail.
 * Le jumeau a son propre espace : pas de message d’intro, et les liens de séjour restent.
 * Il les reçoit si le dossier est partagé : il voyage, ou un enfant ou un accompagnant commun voyage.
 * Des enfants seuls préviennent les deux. Un conjoint seul, sans membre commun, ne prévient que lui.
 */

const SPOUSE_KEYS = new Set([
  "conjoint",
  "conjointe",
  "epouse",
  "epoux",
  "mari",
  "femme",
  "spouse",
  "wife",
  "husband",
]);

/** Libellés hors liste : épouse, époux, mari, femme, et le libellé Conjoint(e). */
export function isSpouseRelationship(value: string | null | undefined) {
  const key = foldLetters(value);
  return SPOUSE_KEYS.has(key);
}

export const SPOUSE_TRAVEL_INTRO_TEMPLATE = {
  name: "infos_voyage_conjoint",
  env: "TWILIO_CONTENT_INFOS_VOYAGE_CONJOINT",
  /** {{1}} prénom, {{2}} nom du séjour. Pas de lien, pas de compte. */
  body: "Bonjour {{1}}, l’agence vous enverra les informations de voyage de {{2}}. Répondez Stop pour arrêter.",
} as const;

export const TRAVEL_NOTICE_KINDS = [
  "sejour",
  "pieces",
  "passeport",
  "formalite",
  "autorisation",
  "esta",
  "eta",
  "vol",
  "carte_embarquement",
  "restaurant",
  "touchpoint",
] as const;

export type TravelNoticeKind = (typeof TRAVEL_NOTICE_KINDS)[number];

/** Encours, relevé, facture, connexion, invitation, option Hôtels, vœux, dépenses d’équipe. */
export const ACCOUNT_NOTICE_KINDS = [
  "encours",
  "relance_encours",
  "releve",
  "facture",
  "connexion",
  "espace_client",
  "option_hotel",
  "invitation",
  "voeux",
  "club",
  "depense",
  "depense_equipe",
] as const;

export function isTravelNoticeKind(kind: string): kind is TravelNoticeKind {
  return (TRAVEL_NOTICE_KINDS as readonly string[]).includes(kind);
}

export function isAccountNoticeKind(kind: string) {
  return (ACCOUNT_NOTICE_KINDS as readonly string[]).includes(kind);
}

export function dossierTravelLabel(input: { title?: string | null; reference?: string | null }) {
  const title = (input.title || "").replace(/\s+/g, " ").trim();
  if (title) return title;
  const reference = (input.reference || "").replace(/\s+/g, " ").trim();
  return reference || "votre séjour";
}

export function spouseTravelIntroText(input: { firstName?: string | null; dossier: string }) {
  const name = (input.firstName || "").replace(/[\r\n]+/g, " ").trim();
  const hello = name ? `Bonjour ${name}` : "Bonjour";
  const dossier = input.dossier.replace(/[\r\n]+/g, " ").trim() || "votre séjour";
  return `${hello}, l’agence vous enverra les informations de voyage de ${dossier}. Répondez Stop pour arrêter.`;
}

/** Retire l’espace client et les liens de connexion. Le texte voyage reste. */
export function travelTextForSpouse(body: string) {
  return body
    .split("\n")
    .filter((line) => !/\/mon-compte\b|\/e\/[A-Za-z0-9]/i.test(line))
    .map((line) =>
      line
        .replace(/https?:\/\/\S*\/mon-compte\S*/gi, "")
        .replace(/https?:\/\/\S*\/e\/\S*/gi, "")
        .trim()
    )
    .filter(Boolean)
    .join("\n")
    .trim();
}

/**
 * Le jumeau ouvre son propre espace. Le chemin /mon-compte reste.
 * Le lien magique /e/ du titulaire est retiré : il ouvrirait l’autre compte.
 */
export function travelTextForTwin(body: string) {
  return body
    .split("\n")
    .map((line) => line.replace(/https?:\/\/\S*\/e\/\S*/gi, "").replace(/[ \t]{2,}/g, " ").trim())
    .filter((line) => line && !/\/e\/[A-Za-z0-9]/i.test(line))
    .join("\n")
    .trim();
}

const COMPANION_ACCOUNT =
  /encours|reste a payer|solde|transaction|coffre|passeport|mon-compte|espace personnel|ouvrir mon espace|relev[eé]|facture/i;

/** Réponse entrante d’un conjoint : voyage seulement, sans lien vers l’espace du titulaire. */
export function companionSafeText(body: string) {
  const kept = body
    .split("\n")
    .map((line) => line.replace(/https?:\/\/\S+/g, "").trim())
    .filter((line) => line && !COMPANION_ACCOUNT.test(line) && !/\/mon-compte\b|\/e\/[A-Za-z0-9]/i.test(line));
  const text = kept.join("\n").trim();
  if (text.length < 8) {
    return "Je transmets votre message à l’agence. Cet échange reste sur les informations de voyage.";
  }
  return text;
}

export type TravelAudienceHolder = {
  id: string;
  phone: string | null;
  phoneSecondary?: string | null;
  firstName?: string | null;
  optInAt?: string | null;
  optOutAt?: string | null;
};

export type TravelAudienceTraveler = {
  id: string;
  companionId: string | null;
  isAccountHolder: boolean;
  /** Absent ou vrai : coché. Faux : l’agence a retiré ce dossier. */
  whatsappTravelUpdates?: boolean | null;
  firstName?: string | null;
  lastName?: string | null;
};

export type TravelAudienceCompanion = {
  id: string;
  customerId: string;
  relationship: string | null;
  phone: string | null;
  firstName?: string | null;
  lastName?: string | null;
  usageName?: string | null;
  birthDate?: string | null;
  optOutAt?: string | null;
  introSentAt?: string | null;
};

/** Fiche jumelée au titulaire. L’opt-in est le sien, pas celui du conjoint. */
export type TravelAudienceTwin = {
  id: string;
  phone: string | null;
  phoneSecondary?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  usageName?: string | null;
  birthDate?: string | null;
  optInAt?: string | null;
  optOutAt?: string | null;
};

export type TravelAudienceRecipient = {
  role: "holder" | "spouse" | "jumeau";
  phone: string;
  customerId: string | null;
  companionId: string | null;
  travelerId: string | null;
  firstName: string;
  introSent: boolean;
};

export type TravelAudienceSkip = {
  companionId: string | null;
  travelerId: string | null;
  customerId?: string | null;
  reason: string;
};

function handset(value: string | null | undefined) {
  const text = (value || "").trim();
  if (!text) return null;
  return toE164(text, "FR");
}

function holderPhones(holder: TravelAudienceHolder) {
  return [handset(holder.phone), handset(holder.phoneSecondary)].filter((value): value is string => Boolean(value));
}

function twinPhone(twin: TravelAudienceTwin) {
  return handset(twin.phone) || handset(twin.phoneSecondary);
}

function birthDay(value: string | null | undefined) {
  const raw = (value || "").trim();
  return raw ? raw.slice(0, 10) : "";
}

/**
 * Le jumeau est voyageur de ce dossier.
 * D’abord l’identité déjà en fiche (prénom et nom de naissance ou d’usage, date s’il y en a une).
 * Sinon le compagnon du titulaire qui le représente : le premier prénom est le sien,
 * un seul voyageur du dossier le porte, et une date de naissance différente l’écarte.
 * Deux prénoms pareils sans nom commun : personne n’est choisi.
 */
export function twinTravelsOnBooking(input: {
  twin: TravelAudienceTwin;
  holderId: string;
  travelers: TravelAudienceTraveler[];
  companions: TravelAudienceCompanion[];
}) {
  const companions = new Map(input.companions.map((row) => [row.id, row]));
  const parties: PersonIdentity[] = [];
  for (const traveler of input.travelers) {
    if (traveler.isAccountHolder) continue;
    const companion = traveler.companionId ? companions.get(traveler.companionId) : undefined;
    if (companion && companion.customerId === input.holderId) {
      parties.push({
        first_name: companion.firstName || traveler.firstName || null,
        last_name: companion.lastName || traveler.lastName || null,
        usage_name: companion.usageName,
        birth_date: companion.birthDate,
      });
      continue;
    }
    parties.push({
      first_name: traveler.firstName || null,
      last_name: traveler.lastName || null,
    });
  }
  const self: PersonIdentity = {
    first_name: input.twin.firstName || null,
    last_name: input.twin.lastName || null,
    usage_name: input.twin.usageName,
    birth_date: input.twin.birthDate,
  };
  if (!nameTokens(self.first_name).length && !foldName(self.last_name)) return false;
  if (parties.some((party) => sameRecordedIdentity(self, party))) return true;
  const aligned = parties.filter((party) => {
    const left = birthDay(self.birth_date);
    const right = birthDay(party.birth_date);
    if (left && right && left !== right) return false;
    return (
      firstNameOnlyMatches(self.first_name, party.first_name) ||
      firstNameOnlyMatches(party.first_name, self.first_name)
    );
  });
  return aligned.length === 1;
}

function dedupeCompanions(rows: TravelAudienceCompanion[]) {
  const seen = new Set<string>();
  const list: TravelAudienceCompanion[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    list.push(row);
  }
  return list;
}

/** Voyageur du dossier, ou enfant / accompagnant commun. Même texte que le titulaire, sans intro. */
export function twinReceivesTravelNotice(
  twin: TravelAudienceTwin,
  holderId: string,
  travelers: TravelAudienceTraveler[],
  companions: TravelAudienceCompanion[],
  reference?: string | null
) {
  if (spouseBookingIsPrivate(reference)) return false;
  if (twinTravelsOnBooking({ twin, holderId, travelers, companions })) return true;
  return spouseSharesBooking({
    ownerId: holderId,
    spouse: {
      id: twin.id,
      first_name: twin.firstName || null,
      last_name: twin.lastName || null,
      usage_name: twin.usageName || null,
      birth_date: twin.birthDate || null,
    },
    travelers: travelers.map((row) => ({
      isAccountHolder: row.isAccountHolder,
      companionId: row.companionId,
      firstName: row.firstName,
      lastName: row.lastName,
    })),
    companions: companions.map((row) => ({
      id: row.id,
      customerId: row.customerId,
      relationship: row.relationship,
      first_name: row.firstName || null,
      last_name: row.lastName || null,
      usage_name: row.usageName || null,
      birth_date: row.birthDate || null,
    })),
  }).shared;
}

/**
 * Titulaire (s’il a déjà accepté WhatsApp), conjoints liés du dossier partagé, puis conjoints cochés de CE dossier.
 * Le compte lié entre si le dossier est partagé, et s’il a un téléphone, un opt-in WhatsApp et pas de Stop. Pas de message d’intro.
 * Même numéro (titulaire, jumeau, conjoint) : un seul envoi. Le jumeau passe avant le conjoint.
 * Le téléphone d’un jumeau n’est pas écarté comme une autre fiche.
 * Un non-conjoint, un téléphone invalide ou une case décochée sort de la liste.
 * Le compte lié reçoit le même texte si le dossier est partagé, y compris quand seuls les enfants voyagent.
 */
export function selectTravelWhatsappAudience(input: {
  holder: TravelAudienceHolder;
  travelers: TravelAudienceTraveler[];
  companions: TravelAudienceCompanion[];
  twins?: TravelAudienceTwin[];
  otherCustomerPhones?: { customerId: string; phone: string | null }[];
  /** Compagnons des deux fiches, y compris ceux qui ne sont pas sur ce dossier. */
  household?: TravelAudienceCompanion[];
  /** Référence du dossier. TB-2026-0033 n’a aucun destinataire conjoint. */
  reference?: string | null;
}): { recipients: TravelAudienceRecipient[]; skipped: TravelAudienceSkip[] } {
  const recipients: TravelAudienceRecipient[] = [];
  const skipped: TravelAudienceSkip[] = [];
  const used = new Set<string>();
  const holderSet = new Set(holderPhones(input.holder));
  const twins = (input.twins || []).filter((row) => row.id !== input.holder.id);
  const household = dedupeCompanions([...input.companions, ...(input.household || [])]);
  const privateBooking = spouseBookingIsPrivate(input.reference);
  const traveling = privateBooking
    ? []
    : twins.filter((row) => twinReceivesTravelNotice(row, input.holder.id, input.travelers, household, input.reference));
  const twinIds = new Set(traveling.map((row) => row.id));
  const twinHandsets = new Set(traveling.map(twinPhone).filter((value): value is string => Boolean(value)));
  const otherPhones = new Set<string>();
  for (const row of input.otherCustomerPhones || []) {
    if (row.customerId === input.holder.id || twinIds.has(row.customerId)) continue;
    const phone = handset(row.phone);
    if (!phone || twinHandsets.has(phone)) continue;
    otherPhones.add(phone);
  }

  const holderPhone = handset(input.holder.phone);
  const holderAllowed = Boolean(input.holder.optInAt) && !input.holder.optOutAt && Boolean(holderPhone);
  if (holderAllowed && holderPhone) {
    recipients.push({
      role: "holder",
      phone: holderPhone,
      customerId: input.holder.id,
      companionId: null,
      travelerId: null,
      firstName: (input.holder.firstName || "").trim(),
      introSent: true,
    });
    used.add(holderPhone);
  }

  const stoppedTwinPhones = new Set<string>();
  for (const twin of twins) {
    if (!twinIds.has(twin.id)) {
      skipped.push({
        companionId: null,
        travelerId: null,
        customerId: twin.id,
        reason: privateBooking ? "exclu" : "voyageur",
      });
      continue;
    }
    const phone = twinPhone(twin);
    if (twin.optOutAt) {
      if (phone) stoppedTwinPhones.add(phone);
      skipped.push({ companionId: null, travelerId: null, customerId: twin.id, reason: "stop" });
      continue;
    }
    if (!phone) {
      skipped.push({ companionId: null, travelerId: null, customerId: twin.id, reason: "telephone" });
      continue;
    }
    if (!twin.optInAt) {
      skipped.push({ companionId: null, travelerId: null, customerId: twin.id, reason: "optin" });
      continue;
    }
    if (holderSet.has(phone) || used.has(phone)) {
      skipped.push({ companionId: null, travelerId: null, customerId: twin.id, reason: "doublon" });
      continue;
    }
    used.add(phone);
    recipients.push({
      role: "jumeau",
      phone,
      customerId: twin.id,
      companionId: null,
      travelerId: null,
      firstName: (twin.firstName || "").trim(),
      introSent: true,
    });
  }

  const companions = new Map(input.companions.map((row) => [row.id, row]));
  if (privateBooking) return { recipients, skipped };
  for (const traveler of input.travelers) {
    if (traveler.isAccountHolder || !traveler.companionId) continue;
    const companion = companions.get(traveler.companionId);
    if (!companion || companion.customerId !== input.holder.id) {
      skipped.push({ companionId: traveler.companionId, travelerId: traveler.id, reason: "compagnon" });
      continue;
    }
    if (!isSpouseRelationship(companion.relationship)) {
      skipped.push({ companionId: companion.id, travelerId: traveler.id, reason: "lien" });
      continue;
    }
    if (traveler.whatsappTravelUpdates === false) {
      skipped.push({ companionId: companion.id, travelerId: traveler.id, reason: "decoche" });
      continue;
    }
    const phone = handset(companion.phone);
    if (!phone) {
      skipped.push({ companionId: companion.id, travelerId: traveler.id, reason: "telephone" });
      continue;
    }
    if (companion.optOutAt || stoppedTwinPhones.has(phone)) {
      skipped.push({ companionId: companion.id, travelerId: traveler.id, reason: "stop" });
      continue;
    }
    if (holderSet.has(phone) || used.has(phone)) {
      skipped.push({ companionId: companion.id, travelerId: traveler.id, reason: "doublon" });
      continue;
    }
    if (otherPhones.has(phone)) {
      skipped.push({ companionId: companion.id, travelerId: traveler.id, reason: "autre_fiche" });
      continue;
    }
    used.add(phone);
    recipients.push({
      role: "spouse",
      phone,
      customerId: null,
      companionId: companion.id,
      travelerId: traveler.id,
      firstName: (companion.firstName || "").trim(),
      introSent: Boolean(companion.introSentAt),
    });
  }

  return { recipients, skipped };
}

export type SpouseDelivery = {
  phone: string;
  companionId: string | null;
  travelerId: string | null;
  firstName: string;
  intro: string | null;
  body: string;
};

/** Messages à préparer. Rien n’est envoyé ici. Les kinds d’argent renvoient une liste vide. */
export function planSpouseTravelDeliveries(input: {
  kind: string;
  visible: boolean;
  body: string;
  dossier: string;
  audience: { recipients: TravelAudienceRecipient[] };
  exceptPhones?: string[];
  reference?: string | null;
}): SpouseDelivery[] {
  if (spouseBookingIsPrivate(input.reference)) return [];
  if (!input.visible || !isTravelNoticeKind(input.kind) || isAccountNoticeKind(input.kind)) return [];
  const text = travelTextForSpouse(input.body);
  const except = new Set((input.exceptPhones || []).map((value) => handset(value)).filter((value): value is string => Boolean(value)));
  const deliveries: SpouseDelivery[] = [];
  for (const row of input.audience.recipients) {
    if (except.has(row.phone)) continue;
    if (row.role === "jumeau") {
      const twinBody = travelTextForTwin(input.body);
      if (!twinBody) continue;
      deliveries.push({
        phone: row.phone,
        companionId: null,
        travelerId: null,
        firstName: row.firstName,
        intro: null,
        body: twinBody,
      });
      continue;
    }
    if (row.role !== "spouse" || !row.companionId || !text) continue;
    deliveries.push({
      phone: row.phone,
      companionId: row.companionId,
      travelerId: row.travelerId,
      firstName: row.firstName,
      intro: row.introSent ? null : spouseTravelIntroText({ firstName: row.firstName, dossier: input.dossier }),
      body: text,
    });
  }
  return deliveries;
}
