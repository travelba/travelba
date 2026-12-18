import { extractReferences } from "@/lib/crm/email-match";
import { hasReservationCard, looksLikeCancellation } from "@/lib/crm/email-wave1";
import { flightNumbersAlign } from "@/lib/crm/item-match";
import { SUPPRESSED_DOSSIER, suppressionMatches, type SuppressionRow } from "@/lib/crm/booking-suppression";
import { decideStayAutoAttach, decideStayAutoCreate, type StayAutoCreate } from "@/lib/crm/email-stay-open";
import type { FlightAutoCandidate } from "@/lib/crm/email-flight-deposit";
import { INBOX_HOLDS, planInboxOrganization, type InboxPlan } from "@/lib/crm/inbox-organize";
import type { BookingExtract } from "@/lib/crm/ingest-types";
import type { ReservationMail } from "@/lib/crm/reservation-open";
import type { TripDossier } from "@/lib/crm/trip-match";

/**
 * Moteur unique de l’import mail (Vague 2) : extraire, décider, puis appliquer.
 * Une seule décision par mail arrivé après la coupure. Rien n’est écrit ici.
 */

export const DECISION_FILE = "decision";
export const DECISION_JOURNAL_FILE = "decision-journal";
export const DECISION_VERSION = 2;

export type DecisionIssue = "deposee" | "retenue" | "modifiee" | "ignoree" | "conflit";

export type MailEvent = "creation" | "modification" | "cancellation";

export type DecisionDiff = {
  cle: string;
  champ: string;
  avant: string | null;
  apres: string | null;
};

export type CardSnapshot = {
  title: string | null;
  start_at: string | null;
  end_at: string | null;
  confirmation_ref: string | null;
  supplier: string | null;
  amount: number | null;
};

export type DecisionCandidate = {
  booking_id: string;
  libelle: string;
  motif: string;
  score: number;
  retenu: boolean;
};

export type DecisionEtape = {
  kind: string;
  titre: string;
  cle: string;
  issue: DecisionIssue;
  motif: string;
};

export type DecisionEffects = {
  visible_to_client: false;
  invitation: false;
  prix_vente_conserve: true;
  cartes_masquees: true;
};

export type MailDecisionJournal = {
  version: 2;
  regle: string;
  resume: string;
  candidats: DecisionCandidate[];
  cible: {
    action: string;
    booking_id: string | null;
    customer_id: string | null;
    motif: string;
  } | null;
  etapes: DecisionEtape[];
  effets: DecisionEffects;
  evenement?: MailEvent;
  diff?: DecisionDiff[];
};

export type ActiveFlightSegment = {
  bookingId: string;
  customerId: string;
  pnr: string;
  flightNumber: string;
  day: string;
  label?: string | null;
  snapshot?: CardSnapshot;
};

export type ServiceGuardKind = "rail" | "car" | "transfer" | "activity" | "hotel";

/** Prestation déjà sur un dossier : même clé, pas de seconde carte. */
export type ActiveServiceSegment = {
  bookingId: string;
  customerId: string;
  kind: ServiceGuardKind;
  key: string;
  label?: string | null;
  snapshot?: CardSnapshot;
};

export type MailCandidate = FlightAutoCandidate & {
  label?: string | null;
};

const EFFECTS: DecisionEffects = {
  visible_to_client: false,
  invitation: false,
  prix_vente_conserve: true,
  cartes_masquees: true,
};

const RULE_LABEL: Record<string, string> = {
  "avant-coupure": "Avant la coupure",
  identite: "Pièce d’identité",
  devis: "Devis",
  annulation: "Annulation",
  "extrait-mince": "Extrait mince",
  "dossier-supprime": "Dossier supprimé",
  homonyme: "Homonymes",
  "sejour-compatible": "Séjour compatible",
  "pnr-deja-present": "PNR déjà sur le dossier",
  "conflit-pnr": "Conflit de PNR",
  "conflit-segment": "Conflit de prestation",
  "reference-deja-presente": "Référence déjà sur le dossier",
  modification: "Modification",
  "modification-ambigue": "Modification à confirmer",
  "creation-client-connu": "Séjour du client connu",
  "creation-client-a-verifier": "Client à vérifier",
  "creation-fiche": "Fiche et séjour",
  "organisation-sejour": "Même voyage",
  "sejour-visible": "Séjour déjà Visible",
  "en-attente": "En attente",
};

export type MailDecisionAction =
  | "attach"
  | "create"
  | "create_customer"
  | "create_provisional"
  | "hold"
  | "skip";

export type MailDecision = {
  wave1: boolean;
  action: MailDecisionAction;
  bookingId: string | null;
  customerId: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  provisional: Extract<StayAutoCreate, { provisional: unknown }>["provisional"] | null;
  journal: MailDecisionJournal;
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function dayOf(value: string | null | undefined) {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] || "";
}

function pnrTokens(item: BookingExtract["items"][number]) {
  const tokens = [text(item.confirmation_ref), text(item.details?.pnr)]
    .map((value) => value.toUpperCase())
    .filter(Boolean);
  return [...new Set(tokens)];
}

function pnrOf(item: BookingExtract["items"][number]) {
  return pnrTokens(item)[0] || "";
}

export function etapeKey(item: BookingExtract["items"][number]) {
  const kind = item.kind || "etape";
  const day = dayOf(item.start_at);
  if (kind === "flight") {
    const number = text(item.details?.flight_number).toUpperCase().replace(/\s+/g, "");
    return `vol:${pnrOf(item)}:${number}:${day}`;
  }
  const ref = text(item.confirmation_ref).toUpperCase();
  return `${kind}:${ref || text(item.title).toLowerCase()}:${day}`;
}

function flightSegment(item: BookingExtract["items"][number]) {
  if ((item.kind || "") !== "flight") return null;
  const pnr = pnrOf(item);
  const flightNumber = text(item.details?.flight_number);
  const day = dayOf(item.start_at);
  if (!pnr || !flightNumber || !day) return null;
  return { pnr, flightNumber, day };
}

function sameSegment(
  item: BookingExtract["items"][number],
  segment: ActiveFlightSegment
) {
  const flight = flightSegment(item);
  if (!flight || flight.day !== segment.day) return false;
  const wanted = segment.pnr.toUpperCase();
  if (!pnrTokens(item).includes(wanted)) return false;
  return flightNumbersAlign(flight.flightNumber, segment.flightNumber);
}

function ruleLabel(rule: string) {
  return RULE_LABEL[rule] || rule;
}

function evaluated(candidates: MailCandidate[], chosenId: string | null): DecisionCandidate[] {
  const seen = new Set<string>();
  const rows: DecisionCandidate[] = [];
  for (const row of candidates) {
    if (!row.booking_id || seen.has(row.booking_id)) continue;
    seen.add(row.booking_id);
    rows.push({
      booking_id: row.booking_id,
      libelle: text(row.label) || row.booking_id,
      motif: text(row.reason) || "Candidat",
      score: typeof row.score === "number" ? row.score : 0,
      retenu: row.booking_id === chosenId,
    });
  }
  return rows.sort((a, b) => b.score - a.score || a.libelle.localeCompare(b.libelle, "fr"));
}

function strongCustomerIds(candidates: MailCandidate[]) {
  const ids = new Set<string>();
  for (const row of candidates) {
    if (!row.customer_id || (row.score || 0) < 85) continue;
    ids.add(row.customer_id);
  }
  return [...ids];
}

type Built = {
  action: MailDecisionAction;
  rule: string;
  bookingId: string | null;
  customerId: string | null;
  motif: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  provisional: MailDecision["provisional"];
  conflicts: Set<string>;
  retained: Set<string>;
  modified?: Set<string>;
  ignored?: Set<string>;
  diffs?: DecisionDiff[];
  event?: MailEvent;
};

function hold(rule: string, motif: string): Built {
  return {
    action: "hold",
    rule,
    bookingId: null,
    customerId: null,
    motif,
    firstName: null,
    lastName: null,
    email: null,
    provisional: null,
    conflicts: new Set(),
    retained: new Set(),
  };
}

function ownersOf(
  extract: BookingExtract,
  segments: ActiveFlightSegment[],
  customerId: string | null
) {
  const ids = new Set<string>();
  if (!customerId) return ids;
  for (const item of extract.items || []) {
    for (const segment of segments) {
      if (segment.customerId !== customerId) continue;
      if (!sameSegment(item, segment)) continue;
      ids.add(segment.bookingId);
    }
  }
  return ids;
}

function applyPnrGuard(built: Built, extract: BookingExtract, segments: ActiveFlightSegment[]) {
  const customerId = built.customerId;
  const owners = ownersOf(extract, segments, customerId);
  if (!owners.size) return built;
  if (owners.size > 1) {
    for (const item of extract.items || []) {
      if (flightSegment(item) && segments.some((segment) => segment.customerId === customerId && sameSegment(item, segment))) {
        built.conflicts.add(etapeKey(item));
      }
    }
    const others = (extract.items || []).filter((item) => !built.conflicts.has(etapeKey(item)));
    if (!others.length) {
      return {
        ...hold(
          "conflit-pnr",
          "Ce PNR et ce segment sont déjà sur plusieurs dossiers du client. La file attend."
        ),
        conflicts: built.conflicts,
      };
    }
    built.rule = "conflit-pnr";
    built.motif = "Le vol n’est pas recopié : le PNR est déjà sur un autre dossier du client.";
    return built;
  }
  const owner = [...owners][0];
  if (built.action === "create" || built.action === "create_customer" || built.action === "create_provisional") {
    built.action = "attach";
    built.bookingId = owner;
    built.rule = "pnr-deja-present";
    built.motif = "Même PNR et même segment : le mail rejoint le dossier déjà ouvert, sans seconde carte.";
    built.provisional = null;
    built.firstName = null;
    built.lastName = null;
    for (const item of extract.items || []) {
      const segment = segments.find((row) => row.bookingId === owner && sameSegment(item, row));
      if (segment) noteUpdate(built, etapeKey(item), segment.snapshot, item);
    }
  } else if (built.action === "attach" && built.bookingId && built.bookingId !== owner) {
    for (const item of extract.items || []) {
      if (flightSegment(item) && segments.some((segment) => segment.bookingId === owner && sameSegment(item, segment))) {
        built.conflicts.add(etapeKey(item));
      }
    }
    built.rule = "conflit-pnr";
    built.motif = "Le vol reste sur le dossier qui a déjà ce PNR. Il n’est pas recopié.";
  } else if (built.action === "attach" && built.bookingId === owner) {
    for (const item of extract.items || []) {
      const segment = segments.find((row) => row.bookingId === owner && sameSegment(item, row));
      if (segment) noteUpdate(built, etapeKey(item), segment.snapshot, item);
    }
    built.rule = "pnr-deja-present";
    built.motif = "Même PNR et même segment : les passagers complètent la carte, sans doublon.";
  }
  return built;
}

function fromInbox(plan: InboxPlan): Built | null {
  if (plan.action === "hold") {
    return hold(plan.message === INBOX_HOLDS.visible ? "sejour-visible" : "en-attente", plan.message);
  }
  if (plan.action === "propose") {
    return hold("sejour-visible", plan.message);
  }
  if (plan.action === "attach") {
    return {
      action: "attach",
      rule: "organisation-sejour",
      bookingId: plan.bookingId,
      customerId: plan.customerId,
      motif: "Même voyage : le mail rejoint le dossier déjà ouvert.",
      firstName: null,
      lastName: null,
      email: null,
      provisional: null,
      conflicts: new Set(),
      retained: new Set(),
    };
  }
  if (plan.action === "create") {
    return {
      action: "create",
      rule: "creation-client-connu",
      bookingId: null,
      customerId: plan.customerId,
      motif: "Aucun séjour compatible : un dossier caché est ouvert sur la fiche.",
      firstName: null,
      lastName: null,
      email: null,
      provisional: null,
      conflicts: new Set(),
      retained: new Set(),
    };
  }
  return {
    action: "create_customer",
    rule: "creation-fiche",
    bookingId: null,
    customerId: null,
    motif: "Fiche au nom du voyageur, séjour caché, client à vérifier si le nom n’est pas prouvé.",
    firstName: plan.firstName,
    lastName: plan.lastName,
    email: plan.email,
    provisional: null,
    conflicts: new Set(),
    retained: new Set(),
  };
}

function sets(built: Built) {
  built.modified ||= new Set();
  built.ignored ||= new Set();
  built.diffs ||= [];
  return built;
}

const DIFF_FIELDS = ["title", "start_at", "end_at", "confirmation_ref", "supplier"] as const;

function snapshotDiff(cle: string, before: CardSnapshot, item: BookingExtract["items"][number]): DecisionDiff[] {
  const after: Record<(typeof DIFF_FIELDS)[number], string | null> = {
    title: text(item.title) || null,
    start_at: text(item.start_at) || null,
    end_at: text(item.end_at) || null,
    confirmation_ref: text(item.confirmation_ref) || null,
    supplier: text(item.supplier) || null,
  };
  const diffs: DecisionDiff[] = [];
  for (const champ of DIFF_FIELDS) {
    const avant = text(before[champ]) || null;
    const apres = after[champ];
    if (!apres || avant === apres) continue;
    diffs.push({ cle, champ, avant, apres });
  }
  const price = before.amount == null ? null : String(before.amount);
  diffs.push({ cle, champ: "prix_vente", avant: price, apres: price });
  return diffs;
}

function noteUpdate(built: Built, cle: string, snapshot: CardSnapshot | undefined, item: BookingExtract["items"][number]) {
  const ready = sets(built);
  if (!snapshot) {
    ready.retained.add(cle);
    return;
  }
  const diffs = snapshotDiff(cle, snapshot, item);
  ready.diffs!.push(...diffs);
  if (diffs.some((row) => row.champ !== "prix_vente")) ready.modified!.add(cle);
  else ready.retained.add(cle);
}

export function serviceKind(kind: string | null | undefined): "rail" | "car" | "transfer" | "activity" | null {
  if (kind === "train" || kind === "rail") return "rail";
  if (kind === "car" || kind === "transfer" || kind === "activity") return kind;
  return null;
}

/** Clé de dédoublonnage : référence fournisseur, ou train et jour. Pas le titre seul. */
export function serviceSegmentKey(item: {
  kind?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  details?: Record<string, unknown> | null;
}) {
  const kind = serviceKind(item.kind);
  if (!kind) return null;
  const day = dayOf(item.start_at);
  const ref = text(item.confirmation_ref).toUpperCase().replace(/\s+/g, "");
  const train = text(item.details?.train_number).toUpperCase().replace(/\s+/g, "");
  if (kind === "rail" && train && day) return `rail:${train}:${day}`;
  if (ref && day) return `${kind}:${ref}:${day}`;
  if (ref) return `${kind}:${ref}`;
  return null;
}

function guardedKey(item: BookingExtract["items"][number]): { key: string } | null {
  if ((item.kind || "") === "hotel") {
    const ref = text(item.confirmation_ref).toUpperCase().replace(/\s+/g, "");
    if (!ref) return null;
    return { key: `hotel:${ref}` };
  }
  const key = serviceSegmentKey(item);
  return key ? { key } : null;
}

function mailText(extract: {
  title?: string | null;
  notes_internal?: string | null;
  notes_client?: string | null;
  items?: { title?: string | null; supplier?: string | null }[] | null;
}) {
  const items = (extract.items || []).map((item) => `${item.title || ""} ${item.supplier || ""}`).join("\n");
  return `${extract.title || ""}\n${extract.notes_internal || ""}\n${extract.notes_client || ""}\n${items}`;
}

export function looksLikeModification(extract: {
  title?: string | null;
  notes_internal?: string | null;
  notes_client?: string | null;
  items?: { title?: string | null; supplier?: string | null }[] | null;
}) {
  return /modifi|amend(?:ed|ment)?|itinerary change|booking change|changement de (?:votre )?(?:r[eé]servation|vol|s[eé]jour|h[oô]tel)|r[eé]servation (?:a [eé]t[eé] |est )(?:modifi|chang)/i.test(
    mailText(extract)
  );
}

function partnerReservation(extract: BookingExtract) {
  return /little emperors|virtuoso|myler/i.test(mailText(extract));
}

function cancellationMail(extract: BookingExtract) {
  if (extract.document_status === "cancelled") return true;
  if (!looksLikeCancellation(mailText(extract))) return false;
  return partnerReservation(extract) || !hasReservationCard(extract);
}

function applyServiceGuard(built: Built, extract: BookingExtract, segments: ActiveServiceSegment[]) {
  const customerId = built.customerId;
  if (!customerId || !segments.length) return built;
  const ready = sets(built);
  const ownersOfItem = (item: BookingExtract["items"][number]) => {
    const guarded = guardedKey(item);
    if (!guarded) return [];
    return segments.filter((segment) => segment.customerId === customerId && segment.key === guarded.key);
  };
  const owners = new Set<string>();
  for (const item of extract.items || []) {
    for (const segment of ownersOfItem(item)) owners.add(segment.bookingId);
  }
  if (!owners.size) return ready;
  const conflicting = (item: BookingExtract["items"][number]) => ownersOfItem(item).length > 1;
  if ([...owners].length > 1 || (extract.items || []).some((item) => conflicting(item) && ownersOfItem(item).length > 1)) {
    for (const item of extract.items || []) {
      if (ownersOfItem(item).length > 1) ready.conflicts.add(etapeKey(item));
    }
  }
  const blocked = (extract.items || []).filter((item) => ready.conflicts.has(etapeKey(item)));
  const others = (extract.items || []).filter((item) => !ready.conflicts.has(etapeKey(item)));
  if (blocked.length && !others.length) {
    return {
      ...hold(
        "conflit-segment",
        "Cette référence est déjà sur plusieurs dossiers du client. La file attend. Aucune carte n’est annulée."
      ),
      conflicts: ready.conflicts,
      diffs: ready.diffs,
    };
  }
  if (owners.size === 1) {
    const owner = [...owners][0];
    const creating = built.action === "create" || built.action === "create_customer" || built.action === "create_provisional";
    if (creating || (built.action === "attach" && built.bookingId === owner)) {
      if (creating) {
        ready.action = "attach";
        ready.bookingId = owner;
        ready.provisional = null;
        ready.firstName = null;
        ready.lastName = null;
        ready.rule = "reference-deja-presente";
        ready.motif = "Même référence : la carte déjà là est mise à jour, sans seconde carte. Le prix de vente ne change pas.";
      }
      for (const item of extract.items || []) {
        const hit = ownersOfItem(item).find((segment) => segment.bookingId === owner);
        if (!hit) continue;
        noteUpdate(ready, etapeKey(item), hit.snapshot, item);
      }
      const fresh = (extract.items || []).some((item) => {
        const cle = etapeKey(item);
        return !ready.modified!.has(cle) && !ready.retained.has(cle) && !ready.conflicts.has(cle);
      });
      if (ready.rule !== "reference-deja-presente" && ready.modified!.size && !fresh) {
        ready.rule = "modification";
        ready.motif = "La carte correspondante est mise à jour. Le prix de vente ne change pas.";
      }
    } else if (built.action === "attach" && built.bookingId && built.bookingId !== owner) {
      for (const item of extract.items || []) {
        if (ownersOfItem(item).some((segment) => segment.bookingId === owner)) ready.conflicts.add(etapeKey(item));
      }
      ready.rule = "conflit-segment";
      ready.motif = "La prestation reste sur le dossier qui a déjà cette référence. Elle n’est pas recopiée.";
    }
  }
  return ready;
}

function applyModificationSignal(built: Built, extract: BookingExtract): Built {
  if (!looksLikeModification(extract) || built.action === "skip" || built.rule === "annulation") return built;
  const ready = sets(built);
  ready.event = "modification";
  if (ready.action === "hold") return ready;
  let matched = 0;
  for (const item of extract.items || []) {
    const cle = etapeKey(item);
    if (ready.modified!.has(cle) || ready.retained.has(cle)) {
      matched += 1;
      continue;
    }
    if (ready.conflicts.has(cle)) continue;
    ready.ignored!.add(cle);
  }
  if (!matched) {
    return {
      ...hold(
        "modification-ambigue",
        "Modification sans carte unique. Aucun dossier n’est créé, aucune carte n’est annulée."
      ),
      event: "modification",
      conflicts: ready.conflicts,
    };
  }
  if (ready.rule !== "conflit-pnr" && ready.rule !== "conflit-segment") {
    ready.rule = "modification";
    ready.motif = "La carte correspondante est mise à jour. Le prix de vente ne change pas. Aucune seconde carte.";
  }
  return ready;
}

function etapesFor(extract: BookingExtract, built: Built): DecisionEtape[] {
  return (extract.items || []).map((item) => {
    const cle = etapeKey(item);
    const titre = text(item.title) || text(item.kind) || "Étape";
    const kind = item.kind || "etape";
    if (built.ignored?.has(cle) && built.action !== "skip" && built.action !== "hold") {
      return {
        kind,
        titre,
        cle,
        issue: "ignoree" as const,
        motif: "Modification non rattachée à une carte. Aucune carte nouvelle.",
      };
    }
    if (built.modified?.has(cle) && built.action !== "skip" && built.action !== "hold") {
      return {
        kind,
        titre,
        cle,
        issue: "modifiee" as const,
        motif: "Carte mise à jour, sans doublon. Le prix de vente ne change pas.",
      };
    }
    if (built.action === "skip" || built.action === "hold") {
      if (built.conflicts.has(cle)) {
        return {
          kind,
          titre,
          cle,
          issue: "conflit" as const,
          motif: "Ce PNR et ce segment sont déjà sur plusieurs dossiers du client.",
        };
      }
      return { kind, titre, cle, issue: "ignoree" as const, motif: built.motif };
    }
    if (built.conflicts.has(cle)) {
      return {
        kind,
        titre,
        cle,
        issue: "conflit" as const,
        motif: "Ce PNR et ce segment sont déjà sur un autre dossier du client. Pas de seconde carte.",
      };
    }
    if (built.retained.has(cle)) {
      return {
        kind,
        titre,
        cle,
        issue: "retenue" as const,
        motif: "Même PNR et même segment : la carte déjà là est complétée, le prix de vente ne change pas.",
      };
    }
    return {
      kind,
      titre,
      cle,
      issue: "deposee" as const,
      motif: "Déposée, cachée au client, prix de vente inchangé.",
    };
  });
}

function resumeOf(built: Built, etapes: DecisionEtape[]) {
  if (built.action === "skip") return "Avant la coupure : le mail n’est ni relu ni appliqué.";
  if (built.action === "hold") return built.motif;
  const deposited = etapes.filter((row) => row.issue === "deposee" || row.issue === "retenue" || row.issue === "modifiee").length;
  const dropped = etapes.filter((row) => row.issue === "ignoree" || row.issue === "conflit").length;
  const count = `${deposited} étape${deposited > 1 ? "s" : ""} déposée${deposited > 1 ? "s" : ""} ou retenue${deposited > 1 ? "s" : ""}`;
  const tail = dropped ? `, ${dropped} écartée${dropped > 1 ? "s" : ""}` : "";
  return `${ruleLabel(built.rule)}. ${count}${tail}.`;
}

function evenementOf(built: Built, etapes: DecisionEtape[], extract: BookingExtract): MailEvent {
  if (built.event) return built.event;
  if (built.rule === "annulation" || extract.document_status === "cancelled") return "cancellation";
  if (built.rule === "modification" || built.rule === "modification-ambigue") return "modification";
  const live = etapes.filter((row) => row.issue === "deposee" || row.issue === "retenue" || row.issue === "modifiee");
  if (live.length && live.every((row) => row.issue === "retenue" || row.issue === "modifiee")) return "modification";
  if (etapes.some((row) => row.issue === "modifiee") && !etapes.some((row) => row.issue === "deposee")) return "modification";
  return "creation";
}

function pack(input: {
  wave1: boolean;
  built: Built;
  extract: BookingExtract;
  candidates: MailCandidate[];
}): MailDecision {
  const etapes = etapesFor(input.extract, input.built);
  const evenement = evenementOf(input.built, etapes, input.extract);
  const chosen = input.built.action === "attach" ? input.built.bookingId : null;
  const journal: MailDecisionJournal = {
    version: 2,
    regle: input.built.rule,
    resume: resumeOf(input.built, etapes),
    candidats: evaluated(input.candidates, chosen),
    cible:
      input.built.action === "skip"
        ? null
        : {
            action: input.built.action,
            booking_id: input.built.bookingId,
            customer_id: input.built.customerId,
            motif: input.built.motif,
          },
    etapes,
    effets: EFFECTS,
    evenement,
    ...(input.built.diffs?.length ? { diff: input.built.diffs } : {}),
  };
  return {
    wave1: input.wave1,
    action: input.built.action,
    bookingId: input.built.bookingId,
    customerId: input.built.customerId,
    firstName: input.built.firstName,
    lastName: input.built.lastName,
    email: input.built.email,
    provisional: input.built.provisional,
    journal,
  };
}

/**
 * Décision déterministe. `wave1` faux : aucune cible, rien à appliquer.
 * Les cartes importées restent masquées, le prix de vente n’est pas écrasé, personne n’est invité.
 */
export function decideMailImport(input: {
  extract: BookingExtract;
  candidates?: MailCandidate[] | null;
  wave1: boolean;
  receivedAt?: string | null;
  fromEmail?: string | null;
  customerId?: string | null;
  customer?: {
    first_name?: string | null;
    last_name?: string | null;
    usage_name?: string | null;
    email?: string | null;
  } | null;
  unreadTicket?: boolean;
  mailId?: string | null;
  siblings?: ReservationMail[] | null;
  dossiers?: TripDossier[] | null;
  suppressions?: SuppressionRow[] | null;
  activeSegments?: ActiveFlightSegment[] | null;
  activeServices?: ActiveServiceSegment[] | null;
}): MailDecision {
  const extract = input.extract;
  const candidates = input.candidates || [];
  if (!input.wave1) {
    return pack({
      wave1: false,
      extract,
      candidates,
      built: {
        action: "skip",
        rule: "avant-coupure",
        bookingId: null,
        customerId: null,
        motif: "Avant la coupure : le mail n’est ni relu ni appliqué.",
        firstName: null,
        lastName: null,
        email: null,
        provisional: null,
        conflicts: new Set(),
        retained: new Set(),
      },
    });
  }
  const refs = [...extractReferences(extract)];
  if ((input.suppressions || []).some((row) => suppressionMatches(row, refs))) {
    return pack({ wave1: true, extract, candidates, built: hold("dossier-supprime", SUPPRESSED_DOSSIER) });
  }
  if (extract.document_status === "identity") {
    return pack({ wave1: true, extract, candidates, built: hold("identite", INBOX_HOLDS.identity) });
  }
  if (extract.document_status === "quote") {
    return pack({ wave1: true, extract, candidates, built: hold("devis", INBOX_HOLDS.quote) });
  }
  if (cancellationMail(extract)) {
    return pack({
      wave1: true,
      extract,
      candidates,
      built: { ...hold("annulation", INBOX_HOLDS.cancellation), event: "cancellation" },
    });
  }
  const customers = strongCustomerIds(candidates);
  const attach = decideStayAutoAttach(extract, candidates, { receivedAt: input.receivedAt });
  if (!attach && customers.length > 1) {
    return pack({
      wave1: true,
      extract,
      candidates,
      built: hold("homonyme", "Plusieurs fiches correspondent. Aucune n’est choisie."),
    });
  }
  let built: Built;
  if (attach) {
    built = {
      action: "attach",
      rule: "sejour-compatible",
      bookingId: attach.bookingId,
      customerId: attach.customerId,
      motif: attach.reason || "Séjour compatible",
      firstName: null,
      lastName: null,
      email: null,
      provisional: null,
      conflicts: new Set(),
      retained: new Set(),
    };
  } else {
    const create = decideStayAutoCreate(extract, candidates, {
      receivedAt: input.receivedAt,
      mailId: input.mailId,
      siblings: input.siblings || [],
      customer: input.customer,
    });
    if (create && "customerId" in create) {
      built = {
        action: "create",
        rule: "creation-client-connu",
        bookingId: null,
        customerId: create.customerId,
        motif: "Aucun séjour compatible : un dossier caché est ouvert, sans invitation.",
        firstName: null,
        lastName: null,
        email: null,
        provisional: null,
        conflicts: new Set(),
        retained: new Set(),
      };
    } else if (create) {
      built = {
        action: "create_provisional",
        rule: "creation-client-a-verifier",
        bookingId: null,
        customerId: null,
        motif: "Client non prouvé : fiche « Client à vérifier », séjour caché, la fiche approchante n’est pas choisie.",
        firstName: create.provisional.firstName,
        lastName: create.provisional.lastName,
        email: null,
        provisional: create.provisional,
        conflicts: new Set(),
        retained: new Set(),
      };
    } else if (input.dossiers) {
      const plan = planInboxOrganization({
        extract,
        fromEmail: input.fromEmail,
        dossiers: input.dossiers,
        suppressions: input.suppressions || [],
        customerId: input.customerId || null,
        customer: input.customer,
        unreadTicket: input.unreadTicket,
      });
      built = fromInbox(plan) || hold("en-attente", INBOX_HOLDS.thin);
    } else {
      built = hold("en-attente", "Aucun dossier unique. La file attend.");
    }
  }
  if (built.action !== "hold") {
    built = applyPnrGuard(built, extract, input.activeSegments || []);
    built = applyServiceGuard(built, extract, input.activeServices || []);
  }
  built = applyModificationSignal(built, extract);
  return pack({ wave1: true, extract, candidates, built });
}

/** Étapes réellement écrites. Un conflit de PNR ou une mise en attente ne part pas. */
export function extractForDecision(extract: BookingExtract, decision: MailDecision): BookingExtract {
  if (decision.action === "hold" || decision.action === "skip") {
    return { ...extract, items: [] };
  }
  const dropped = new Set(
    decision.journal.etapes.filter((row) => row.issue === "conflit" || row.issue === "ignoree").map((row) => row.cle)
  );
  return {
    ...extract,
    items: (extract.items || []).filter((item) => !dropped.has(etapeKey(item))),
  };
}

export function withDecisionWarnings(warnings: unknown, journal: MailDecisionJournal) {
  const next = (Array.isArray(warnings) ? warnings : []).filter((row) => {
    if (!row || typeof row !== "object") return false;
    const file = (row as { file?: string }).file;
    return file !== DECISION_FILE && file !== DECISION_JOURNAL_FILE;
  });
  next.push({ file: DECISION_FILE, message: journal.resume });
  next.push({ file: DECISION_JOURNAL_FILE, message: JSON.stringify(journal) });
  return next;
}

export function readDecisionJournal(warnings: unknown): MailDecisionJournal | null {
  if (!Array.isArray(warnings)) return null;
  const row = warnings.find(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      (entry as { file?: string }).file === DECISION_JOURNAL_FILE &&
      typeof (entry as { message?: string }).message === "string"
  ) as { message: string } | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.message) as MailDecisionJournal;
    if (!parsed || parsed.version !== DECISION_VERSION || !parsed.regle) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function decisionRuleLabel(rule: string) {
  return ruleLabel(rule);
}
