import { formatDateFr } from "./dates";
import { etaIlFillIsStale, etaIlFillPhrase } from "./eta-il-fill";
import { VISA_EUR, visaFeeTitle } from "./extras";
import {
  acceptVisaDecision,
  authorizationCoversTraveler,
  type AuthorizationStamp,
  type ClientVisaStep,
  formalityName,
  type VisaAcceptDecision,
} from "./visa-flow";
import type { VisaCorridor } from "./visa-fees";

export const TRAVELER_FORMALITY_STATUSES = [
  "non_demande",
  "en_cours",
  "pret",
  "refuse",
  "expire",
  "document_manquant",
] as const;

export type TravelerFormalityStatus = (typeof TRAVELER_FORMALITY_STATUSES)[number];

export const VISA_RELAUNCH_AFTER_DAYS = 3;

export type VisaTravelerRow = StoredTravelerFormality & {
  traveler_id: string;
  customer_id?: string | null;
  country: string;
};

export type StoredTravelerFormality = {
  status?: string | null;
  sent_at?: string | null;
  decided_at?: string | null;
  refusal_reason?: string | null;
  relaunch_count?: number | null;
  last_relaunch_at?: string | null;
  relaunched_by?: string | null;
  external_ref_last4?: string | null;
  fill_state?: string | null;
  updated_at?: string | null;
};

export type FormalityTravelerView = {
  travelerId: string;
  firstName: string;
  status: TravelerFormalityStatus;
  label: string;
  phrase: string;
  button: string | null;
  action: "ouvrir" | "demander" | "refaire" | "renouveler" | "passeport" | "relancer" | null;
  validUntil: string | null;
  sentAt: string | null;
  decidedAt: string | null;
  refusalReason: string | null;
  relaunchCount: number;
  lastRelaunchAt: string | null;
  relaunchedBy: "client" | "agence" | null;
  externalRefLast4: string | null;
  filePath: string | null;
  daysWaiting: number | null;
  fillState: string | null;
  fillStale: boolean;
  updatedAt: string | null;
  storedSentAt: string | null;
};

const STATUS_LABEL: Record<TravelerFormalityStatus, string> = {
  non_demande: "Pas demandée",
  en_cours: "En cours",
  pret: "Prête",
  refuse: "Refusée",
  expire: "Expirée",
  document_manquant: "Passeport manquant",
};

function isStatus(value: string | null | undefined): value is TravelerFormalityStatus {
  return (TRAVELER_FORMALITY_STATUSES as readonly string[]).includes(value || "");
}

function day(value: string | null | undefined) {
  if (!value) return null;
  const iso = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

function daysBetween(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

function sameCountry(left: string | null | undefined, right: string) {
  return (left || "").trim().toUpperCase() === right.trim().toUpperCase();
}

function relaunchActor(value: string | null | undefined): "client" | "agence" | null {
  if (value === "client" || value === "agence") return value;
  return null;
}

/** Quatre derniers caractères. Une référence complète n’est jamais gardée. */
export function last4Reference(value: string | null | undefined) {
  const compact = (value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!compact) return null;
  return compact.slice(-4);
}

/** Motif lisible, sans numéro de pièce. */
export function scrubRefusal(value: string | null | undefined) {
  const flat = (value || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\b(?=[A-Z0-9]*\d)[A-Z0-9]{6,}\b/gi, "")
    .replace(/\d{5,}/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return flat ? flat.slice(0, 240) : null;
}

export function formalityShortName(country: string) {
  if (country === "US") return "ESTA";
  if (country === "GB" || country === "IL") return "ETA";
  return "autorisation";
}

function dated(value: string | null) {
  return value ? formatDateFr(value) : "";
}

type FileHit = { path: string; expires: string | null; covers: boolean; short: boolean };

function travelerFiles(input: {
  travelerId: string;
  country: string;
  bookingId?: string | null;
  documents: AuthorizationStamp[];
  on: string;
  returnOn: string | null;
}): FileHit[] {
  const horizon = input.returnOn && input.returnOn > input.on ? input.returnOn : input.on;
  return input.documents.flatMap((doc) => {
    if (doc.doc_type !== "eta" && doc.doc_type !== "visa") return [];
    if (!doc.storage_path) return [];
    if (doc.traveler_id !== input.travelerId) return [];
    if (!sameCountry(doc.issuing_country, input.country)) return [];
    if (input.bookingId && doc.booking_id && doc.booking_id !== input.bookingId) return [];
    const expires = day(doc.expires_on);
    const covers = authorizationCoversTraveler(doc, {
      travelerId: input.travelerId,
      country: input.country,
      bookingId: input.bookingId,
      on: horizon,
    });
    const short = Boolean(expires && (expires < input.on || (input.returnOn && expires < input.returnOn)));
    return [{ path: doc.storage_path, expires, covers, short }];
  });
}

/**
 * Statut d’un voyageur. Une pièce valable jusqu’au retour passe devant le statut enregistré.
 * Une pièce trop courte est expirée. Le refus, le passeport et la demande complètent.
 */
export function travelerFormality(input: {
  travelerId: string;
  firstName: string;
  country: string;
  on: string;
  returnOn?: string | null;
  hasPassport: boolean;
  documents: AuthorizationStamp[];
  bookingId?: string | null;
  onRequest: boolean;
  requestAccepted: boolean;
  requestStatus?: string | null;
  requestAcceptedAt?: string | null;
  noticeRefused?: boolean;
  nowMs?: number;
  stored?: StoredTravelerFormality | null;
}): FormalityTravelerView {
  const firstName = input.firstName.trim() || "ce voyageur";
  const stored = input.stored || null;
  const files = travelerFiles({
    travelerId: input.travelerId,
    country: input.country,
    bookingId: input.bookingId,
    documents: input.documents,
    on: input.on,
    returnOn: input.returnOn || null,
  });
  const covering = files.find((file) => file.covers);
  const short = files.find((file) => file.short);
  const refused =
    input.noticeRefused === true || (input.requestStatus === "refuse" && input.onRequest);
  let status: TravelerFormalityStatus = "non_demande";
  if (covering) status = "pret";
  else if (short) status = "expire";
  else if (isStatus(stored?.status)) status = stored.status;
  else if (refused) status = "refuse";
  else if (!input.hasPassport) status = "document_manquant";
  else if (input.onRequest && input.requestAccepted) status = "en_cours";

  const storedSent = stored?.sent_at || null;
  const fillState = typeof stored?.fill_state === "string" ? stored.fill_state : null;
  const nowMs = input.nowMs ?? Date.now();
  const fillStale = etaIlFillIsStale(fillState, stored?.updated_at, nowMs);
  const sentAt = storedSent;
  const sentDay = day(sentAt);
  const daysWaiting = sentDay ? Math.max(0, daysBetween(sentDay, input.on)) : null;
  const validUntil = covering?.expires || null;
  const shortName = formalityShortName(input.country);
  let phrase = "Ce voyageur n’a pas encore de demande.";
  let button: string | null = "Demander";
  let action: FormalityTravelerView["action"] = "demander";
  if (status === "pret") {
    phrase = validUntil ? `Valable jusqu’au ${dated(validUntil)}` : "Autorisation prête.";
    button = covering ? `Voir l’${shortName}` : null;
    action = covering ? "ouvrir" : null;
  } else if (status === "expire") {
    phrase = short && short.expires && short.expires >= input.on ? "L’autorisation expire avant le retour." : "L’autorisation est expirée.";
    button = "Refaire";
    action = "renouveler";
  } else if (status === "refuse") {
    phrase = stored?.refusal_reason?.trim()
      ? scrubRefusal(stored.refusal_reason) || "La demande a été refusée."
      : "La demande a été refusée.";
    button = "Refaire";
    action = "refaire";
  } else if (status === "document_manquant") {
    phrase = "Ajoutez le passeport pour lancer la demande.";
    button = "Ajouter le passeport";
    action = "passeport";
  } else if (status === "en_cours") {
    if (daysWaiting != null && daysWaiting >= VISA_RELAUNCH_AFTER_DAYS) {
      phrase = `En attente depuis ${daysWaiting} jours, nous relançons`;
      button = "Relancer";
      action = "relancer";
    } else if (sentDay) {
      phrase = `Demande envoyée le ${dated(sentDay)}, rien à faire`;
      button = null;
      action = null;
    } else if (input.country === "IL" && etaIlFillPhrase(fillState, fillStale)) {
      phrase = etaIlFillPhrase(fillState, fillStale) || "Demande en cours, rien à faire";
      button = null;
      action = null;
    } else {
      phrase = "Demande en cours, rien à faire";
      button = null;
      action = null;
    }
  }

  return {
    travelerId: input.travelerId,
    firstName,
    status,
    label: STATUS_LABEL[status],
    phrase,
    button,
    action,
    validUntil,
    sentAt,
    decidedAt: stored?.decided_at || null,
    refusalReason: scrubRefusal(stored?.refusal_reason),
    relaunchCount: Math.max(0, Math.floor(Number(stored?.relaunch_count) || 0)),
    lastRelaunchAt: stored?.last_relaunch_at || null,
    relaunchedBy: relaunchActor(stored?.relaunched_by),
    externalRefLast4: last4Reference(stored?.external_ref_last4),
    filePath: covering?.path || null,
    daysWaiting: status === "en_cours" ? daysWaiting : null,
    fillState,
    fillStale,
    updatedAt: stored?.updated_at || null,
    storedSentAt: storedSent,
  };
}

export function formalityProgress(statuses: TravelerFormalityStatus[]) {
  const total = statuses.length;
  const ready = statuses.filter((status) => status === "pret").length;
  const percent = total ? Math.round((ready / total) * 100) : 0;
  return { ready, total, percent };
}

export function formalityProgressCopy(ready: number, total: number) {
  const people = total > 1 ? "voyageurs" : "voyageur";
  const adjective = ready > 1 ? "prêts" : "prêt";
  return `${ready} ${people} sur ${total} ${adjective}`;
}

/** Compteur court de la carte client. */
export function formalityCountCopy(ready: number, total: number) {
  const adjective = ready > 1 || ready === 0 ? "prêts" : "prêt";
  return `${ready} sur ${total} ${adjective}`;
}

/** ETA-IL déjà en cours, formulaire jamais prêt. Un envoi déjà noté sans état de remplissage n’est pas relancé. Un « en cours » sans pouls depuis dix minutes l’est. */
export function travelerNeedsPortalFill(input: {
  country: string;
  status: string;
  fillState?: string | null;
  sentAt?: string | null;
  updatedAt?: string | null;
  nowMs?: number;
}) {
  if (input.country !== "IL" || input.status !== "en_cours") return false;
  if (input.fillState === "pret") return false;
  if (input.fillState === "en_cours") return etaIlFillIsStale(input.fillState, input.updatedAt, input.nowMs ?? Date.now());
  if (input.fillState === "a_lancer" || input.fillState === "bloque") return true;
  return !input.sentAt;
}

export type FormalityBoardTraveler = {
  id: string;
  firstName: string;
  hasPassport: boolean;
};

export function buildFormalityBoard(input: {
  travelers: FormalityBoardTraveler[];
  country: string;
  on: string;
  returnOn?: string | null;
  bookingId?: string | null;
  documents: AuthorizationStamp[];
  request?: {
    accepted?: boolean;
    travelerIds?: string[] | null;
    status?: string | null;
    acceptedAt?: string | null;
  } | null;
  stored?: (StoredTravelerFormality & { traveler_id: string })[];
  refusedTravelerIds?: string[];
}) {
  const covered = new Set(input.request?.travelerIds || []);
  const accepted = input.request?.accepted === true;
  const stored = new Map((input.stored || []).map((row) => [row.traveler_id, row]));
  const refused = new Set(input.refusedTravelerIds || []);
  const rows = input.travelers.map((traveler) =>
    travelerFormality({
      travelerId: traveler.id,
      firstName: traveler.firstName,
      country: input.country,
      on: input.on,
      returnOn: input.returnOn,
      hasPassport: traveler.hasPassport,
      documents: input.documents,
      bookingId: input.bookingId,
      onRequest: covered.has(traveler.id),
      requestAccepted: accepted,
      requestStatus: input.request?.status,
      requestAcceptedAt: input.request?.acceptedAt,
      noticeRefused: refused.has(traveler.id),
      stored: stored.get(traveler.id) || null,
    })
  );
  const progress = formalityProgress(rows.map((row) => row.status));
  return { rows, ...progress, headline: formalityProgressCopy(progress.ready, progress.total) };
}

/** Cas TB-2026-0033 : deux pièces sur quatre voyageurs ne font pas 100 %. */
export function partialFormalityPercent(ready: number, total: number) {
  return formalityProgress(Array.from({ length: total }, (_, index) => (index < ready ? "pret" : "non_demande"))).percent;
}

/** Jour civil de Paris, aaaa-mm-jj. */
export function parisDay(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function visaRelaunchAlert(input: { country: VisaCorridor | string; traveler: string; reference: string }) {
  const formality = input.country === "IL" || input.country === "US" || input.country === "GB" ? formalityName(input.country) : "Formalité";
  const name = input.traveler.replace(/[\r\n]+/g, " ").trim().slice(0, 80) || "voyageur";
  const reference = input.reference.replace(/[\r\n]+/g, " ").trim().slice(0, 40);
  return `Relance ${formality} : ${name}, ${reference}`.slice(0, 180);
}

export function visaRelaunchJournal(input: { country: VisaCorridor | string; traveler: string; reference: string }) {
  const formality = input.country === "IL" || input.country === "US" || input.country === "GB" ? formalityName(input.country) : "formalité";
  const name = input.traveler.replace(/[\r\n]+/g, " ").trim().slice(0, 80) || "un voyageur";
  const reference = input.reference.replace(/[\r\n]+/g, " ").trim().slice(0, 40);
  return `A relancé ${formality} pour ${name} sur le séjour ${reference}`.slice(0, 400);
}

export function nextVisaFee(currentPassengers: number, added: number) {
  const base = Math.max(0, Math.floor(currentPassengers) || 0);
  const extra = Math.max(0, Math.floor(added) || 0);
  const passengers = base + extra;
  return {
    passengers,
    amount: passengers * VISA_EUR,
    added: extra,
    title: visaFeeTitle(passengers || 1),
  };
}

export type ClientFormalityPlan =
  | { kind: "refuse"; error: string }
  | {
      kind: "launch";
      travelerIds: string[];
      billIds: string[];
      fillIds: string[];
      step: ClientVisaStep;
      status: "en_cours" | "paye" | "piece" | "refuse";
    }
  | {
      kind: "follow";
      mode: "complement" | "renew" | "both";
      travelerIds: string[];
      billIds: string[];
      fillIds: string[];
      addedIds: string[];
      renewIds: string[];
    };

/** Le client ajoute ou recommence des voyageurs. On ne facture que ceux-là. */
export function decideClientFormality(input: {
  confirm: boolean;
  travelerIds: string[];
  partyIds: string[];
  alreadyAccepted: boolean;
  coveredIds: string[];
  statuses: { id: string; status: TravelerFormalityStatus }[];
  step?: ClientVisaStep | null;
  status?: string | null;
  country: VisaCorridor;
  frenchPassports: number;
}): ClientFormalityPlan {
  if (!input.alreadyAccepted) {
    const decision: VisaAcceptDecision = acceptVisaDecision({
      confirm: input.confirm,
      travelerIds: input.travelerIds,
      partyIds: input.partyIds,
      alreadyAccepted: false,
      step: input.step,
      status: input.status,
    });
    if (!decision.start) return { kind: "refuse", error: decision.error };
    return {
      kind: "launch",
      travelerIds: decision.travelerIds,
      billIds: decision.travelerIds,
      fillIds: decision.travelerIds,
      step: decision.step,
      status: decision.status,
    };
  }
  if (!input.confirm) return { kind: "refuse", error: "Confirmez la demande avant de lancer le parcours." };
  const party = new Set(input.partyIds);
  if (input.travelerIds.some((id) => !party.has(id))) {
    return { kind: "refuse", error: "Un voyageur indiqué ne fait pas partie du dossier." };
  }
  if (!input.travelerIds.length) return { kind: "refuse", error: "Choisissez au moins un voyageur." };
  const covered = new Set(input.coveredIds);
  const byStatus = new Map(input.statuses.map((row) => [row.id, row.status]));
  const addedIds: string[] = [];
  const renewIds: string[] = [];
  for (const id of input.travelerIds) {
    const status = byStatus.get(id) || (covered.has(id) ? "en_cours" : "non_demande");
    if (status === "document_manquant") {
      return { kind: "refuse", error: "Ajoutez le passeport de ce voyageur avant de lancer la demande." };
    }
    if (status === "refuse" || status === "expire") {
      renewIds.push(id);
      continue;
    }
    if (!covered.has(id) && (status === "non_demande" || status === "en_cours")) {
      addedIds.push(id);
      continue;
    }
  }
  if (!addedIds.length && !renewIds.length) {
    return { kind: "refuse", error: "Le parcours est déjà lancé." };
  }
  if (input.frenchPassports < 1) {
    return { kind: "refuse", error: "Passeport français manquant. Ajoutez un passeport français avec son numéro au coffre du client avant de lancer la demande." };
  }
  const billIds = [...addedIds, ...renewIds];
  const travelerIds = [...new Set([...input.coveredIds, ...addedIds, ...renewIds])];
  const mode = addedIds.length && renewIds.length ? "both" : renewIds.length ? "renew" : "complement";
  return {
    kind: "follow",
    mode,
    travelerIds,
    billIds,
    fillIds: billIds,
    addedIds,
    renewIds,
  };
}

export function canRelaunchTraveler(row: FormalityTravelerView, on: string) {
  if (row.status !== "en_cours" || row.action !== "relancer") return false;
  const sent = day(row.sentAt);
  if (!sent) return false;
  return daysBetween(sent, on) >= VISA_RELAUNCH_AFTER_DAYS;
}
