import { fold } from "./text";

/**
 * Un e-ticket (PNR ou numéro de billet, et un passager) ou une confirmation d’hôtel
 * (numéro, établissement, dates) n’est pas une lecture douteuse.
 * Un devis, une option, un doublon ou une raison précise restent à vérifier.
 * Ne change pas la visibilité.
 */

export type ConfirmableCard = {
  kind?: string | null;
  title?: string | null;
  confirmation_ref?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  details?: Record<string, unknown> | null;
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function folded(value: string) {
  return fold(value).replace(/[^a-z0-9]+/g, " ").trim();
}

function code(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function day(value: unknown) {
  return /^\d{4}-\d{2}-\d{2}/.test(text(value));
}

function ticketDigits(value: unknown) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length === 13 ? digits : "";
}

function hasTicketNumber(details: Record<string, unknown>) {
  const stored = details.ticket_numbers;
  if (Array.isArray(stored) && stored.some((value) => ticketDigits(value))) return true;
  const people = details.passengers;
  if (!Array.isArray(people)) return false;
  return people.some((person) => person && typeof person === "object" && ticketDigits((person as { ticket_number?: unknown }).ticket_number));
}

function hasPnr(item: ConfirmableCard) {
  const details = item.details || {};
  return code(text(item.confirmation_ref)).length >= 5 || code(text(details.pnr)).length >= 5;
}

function hasPassenger(details: Record<string, unknown>) {
  const people = details.passengers;
  if (!Array.isArray(people)) return false;
  return people.some((person) => {
    if (!person || typeof person !== "object") return false;
    const row = person as { first_name?: unknown; last_name?: unknown };
    return text(row.first_name).length >= 2 && text(row.last_name).length >= 2;
  });
}

function hotelName(item: ConfirmableCard) {
  const details = item.details || {};
  return text(details.hotel_name) || text(item.title);
}

function samePlace(a: string, b: string) {
  const left = folded(a);
  const right = folded(b);
  return Boolean(left && right && left === right);
}

function fileName(details: Record<string, unknown>) {
  return text(details.source_file_name);
}

/** Devis, option, doublon, provisoire, ou une raison qui n’est pas le bandeau générique. */
export function blocksConfirmedClear(details: Record<string, unknown> | null | undefined) {
  const reason = folded(text(details?.review_reason));
  const file = folded(fileName(details || {}));
  if (/\b(?:option|devis)\b/.test(file)) return true;
  if (!reason) return false;
  return /doublon|devis|provisoire|tentative|iata|annee du depart|pas ajoute|ne sont pas ajoute|retir|plusieurs confirmations|illisible|n a pas ete lu|ne sont pas lus/.test(
    reason
  );
}

export function isGenericReviewReason(reason: string) {
  const foldedReason = folded(reason);
  if (!foldedReason) return false;
  if (blocksConfirmedClear({ review_reason: reason })) return false;
  return (
    foldedReason.includes("verifier avant de montrer") ||
    foldedReason.includes("carte creee depuis un e mail") ||
    foldedReason.includes("recherche web") ||
    foldedReason.includes("champs etaient vides")
  );
}

/** Billet électronique : PNR ou numéro de billet, et un passager lu. */
export function confirmedTicket(item: ConfirmableCard) {
  const details = item.details || {};
  if (item.kind !== "flight" && item.kind !== "rail") return false;
  if (blocksConfirmedClear(details)) return false;
  if (!hasPassenger(details)) return false;
  return hasPnr(item) || hasTicketNumber(details);
}

/** Confirmation d’hôtel : numéro, nom d’établissement et dates. */
export function confirmedHotel(item: ConfirmableCard) {
  const details = item.details || {};
  if (item.kind !== "hotel") return false;
  if (blocksConfirmedClear(details)) return false;
  const ref = text(item.confirmation_ref) || text(details.confirmation_ref);
  const name = hotelName(item);
  const city = text(details.city);
  if (ref.length < 4 || name.length < 2 || !day(item.start_at)) return false;
  if (city && samePlace(name, city)) return false;
  return true;
}

export function confirmedDocument(item: ConfirmableCard) {
  return confirmedTicket(item) || confirmedHotel(item);
}

/** Ce qui manque vraiment, quand le document n’est pas une confirmation. */
export function missingDocumentReason(item: ConfirmableCard) {
  const details = item.details || {};
  if (item.kind === "flight" || item.kind === "rail") {
    const gaps: string[] = [];
    if (!hasPnr(item) && !hasTicketNumber(details)) gaps.push("le PNR et le numéro de billet");
    if (!hasPassenger(details)) gaps.push("le passager");
    if (!gaps.length) return "";
    return gapSentence(gaps, "sur le billet");
  }
  if (item.kind === "hotel") {
    const gaps: string[] = [];
    const ref = text(item.confirmation_ref) || text(details.confirmation_ref);
    const name = hotelName(item);
    const city = text(details.city);
    if (ref.length < 4) gaps.push("le numéro de confirmation");
    if (!name || (city && samePlace(name, city))) gaps.push("le nom de l’établissement");
    if (!day(item.start_at)) gaps.push("les dates");
    if (!gaps.length) return "";
    return gapSentence(gaps, "sur la confirmation");
  }
  return "";
}

function gapSentence(gaps: string[], where: string) {
  const body = gaps.length === 1 ? gaps[0] : `${gaps.slice(0, -1).join(", ")} et ${gaps[gaps.length - 1]}`;
  const head = body.charAt(0).toUpperCase() + body.slice(1);
  const plural = gaps.length > 1 || body.includes(" et ");
  return `${head} n’${plural ? "ont" : "a"} pas été lu${plural ? "s" : ""} ${where}.`;
}

function genericFindings(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const code = text((entry as { code?: unknown }).code);
    const reason = text((entry as { reason?: unknown }).reason);
    return code === "mail" || code === "hotel_web" || isGenericReviewReason(reason);
  });
}

/**
 * Retire l’alerte générique d’un e-ticket ou d’une confirmation d’hôtel.
 * Une raison précise reste. La visibilité n’est pas un champ de cette fonction.
 */
/** Détails d’une carte née d’un mail. Une confirmation lue n’est pas marquée. La carte reste cachée. */
export function detailsAfterMailReview(item: ConfirmableCard) {
  const details = { ...(item.details || {}) };
  const reason = text(details.review_reason);
  details.client_hidden = true;
  if (reason && !isGenericReviewReason(reason)) {
    details.needs_review = true;
    details.review_reason = reason;
    return details;
  }
  const file = text(details.source_file_name);
  if (/\b(?:option|devis)\b/i.test(file)) {
    details.needs_review = true;
    details.review_reason = `Le fichier « ${file} » est une option, pas une confirmation.`;
    return details;
  }
  const cleared = clearConfirmedReview({ ...item, details });
  if (cleared.cleared) return cleared.item.details || details;
  const gap = missingDocumentReason({ ...item, details });
  if (gap) {
    details.needs_review = true;
    details.review_reason = gap;
    return details;
  }
  delete details.needs_review;
  if (isGenericReviewReason(reason)) delete details.review_reason;
  return details;
}

export function clearConfirmedReview<T extends ConfirmableCard>(item: T): { item: T; cleared: boolean } {
  const details = { ...(item.details || {}) };
  if (details.needs_review !== true && !text(details.review_reason)) return { item, cleared: false };
  if (!confirmedDocument({ ...item, details })) return { item, cleared: false };
  if (blocksConfirmedClear(details)) return { item, cleared: false };
  const reason = text(details.review_reason);
  if (reason && !isGenericReviewReason(reason)) return { item, cleared: false };
  const findings = details.review_findings;
  const generic = genericFindings(findings);
  const all = Array.isArray(findings) ? findings : [];
  if (all.length && generic.length !== all.length) return { item, cleared: false };
  delete details.needs_review;
  delete details.review_reason;
  delete details.review_findings;
  return { item: { ...item, details }, cleared: true };
}
