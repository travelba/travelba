import { CLIENT_A_VERIFIER } from "@/lib/crm/client-review";
import { alignCompoundSurnames, type SurnamePerson } from "@/lib/crm/compound-surname";
import {
  extractHasPlaceholderRef,
  flightsDatedBeforeMail,
  hasUsableFlight,
  hotelDatedBeforeMail,
} from "@/lib/crm/email-flight-deposit";
import {
  dateRangesOverlap,
  destinationsOverlap,
  extractDay,
  extractPeople,
  extractReferences,
  isSupplierReference,
} from "@/lib/crm/email-match";
import { isCancellationExtract, type BookingExtract } from "@/lib/crm/ingest-types";
import { foldName, isPlaceholderTraveler } from "@/lib/crm/person-match";

export { CLIENT_A_VERIFIER };

/** Le cron ne reprend plus un mail qui ne peut pas ouvrir de séjour. */
export const REMATCH_CLOSED_MESSAGE = "Relecture automatique close.";
export const REMATCH_CLOSED_FOR_MS = 400 * 24 * 60 * 60 * 1000;

export type NearbySuggestion = {
  customerId: string;
  label: string;
  score: number;
};

export type ReservationCandidate = {
  booking_id?: string | null;
  customer_id?: string | null;
  score?: number | null;
  reason?: string | null;
  label?: string | null;
  start_date?: string | null;
  end_date?: string | null;
};

export type ReservationMail = {
  id: string;
  receivedAt?: string | null;
  extract: BookingExtract;
  candidates?: ReservationCandidate[] | null;
};

export type ReservationOpening = {
  action: "open_provisional" | "open_known" | "attach";
  mailIds: string[];
  holder: SurnamePerson;
  travelers: SurnamePerson[];
  refs: string[];
  verify: boolean;
  customerId: string | null;
  bookingId: string | null;
  suggestion: NearbySuggestion | null;
};

export type ReservationPlan = {
  openings: ReservationOpening[];
  skipped: { id: string; reason: string }[];
  dossiers: number;
  fiches: number;
};

const SURE_NAME = /nom et prénom|prénom et nom invers|accompagnant de/i;
const NEARBY_NAME = /prénom/i;
const REFERENCE_REASON = /référence/i;

/** Un seul client prouvé : e-mail, ou nom et prénom à 92. Deux fiches : personne. */
export function sureClientId(candidates: ReservationCandidate[] | null | undefined) {
  const rows = (candidates || []).filter((row) => {
    if (!row.customer_id || row.booking_id) return false;
    const reason = row.reason || "";
    const score = row.score || 0;
    if (score >= 100 && /e-mail du client/i.test(reason)) return true;
    return score >= 92 && SURE_NAME.test(reason);
  });
  const ids = [...new Set(rows.map((row) => row.customer_id as string))];
  return ids.length === 1 ? ids[0] : null;
}

/** Fiche approchante 80–91, une seule. Elle est suggérée, jamais choisie. */
export function nearbyClientSuggestion(
  candidates: ReservationCandidate[] | null | undefined
): NearbySuggestion | null {
  const rows = (candidates || []).filter((row) => {
    if (!row.customer_id || row.booking_id) return false;
    const score = row.score || 0;
    if (score < 80 || score > 91) return false;
    return NEARBY_NAME.test(row.reason || "");
  });
  if (!rows.length) return null;
  const top = Math.max(...rows.map((row) => row.score || 0));
  const best = rows.filter((row) => (row.score || 0) === top);
  const ids = [...new Set(best.map((row) => row.customer_id as string))];
  if (ids.length !== 1) return null;
  const row = best[0];
  return {
    customerId: ids[0],
    label: (row.label || "").trim() || "Fiche approchante",
    score: top,
  };
}

export function provisionalStayNote(suggestion: NearbySuggestion | null) {
  const lines = [CLIENT_A_VERIFIER];
  if (suggestion) {
    lines.push(
      `Fiche approchante : ${suggestion.label} (${suggestion.score}). À fusionner si c’est la même personne.`
    );
  }
  return lines.join("\n");
}

export function closedRereadAt(now = Date.now()) {
  return new Date(now + REMATCH_CLOSED_FOR_MS).toISOString();
}

export function stayIsOpenable(
  extract: BookingExtract | null | undefined,
  receivedAt?: string | null
) {
  if (!extract) return false;
  if (extract.document_status === "quote" || extract.document_status === "identity") return false;
  if (isCancellationExtract(extract) || cancelledLittleEmperors(extract)) return false;
  if (extractHasPlaceholderRef(extract)) return false;
  if (flightsDatedBeforeMail(extract, receivedAt) || hotelDatedBeforeMail(extract, receivedAt)) return false;
  return hasUsableFlight(extract) || hasHotel(extract);
}

function skipReason(extract: BookingExtract, receivedAt?: string | null) {
  if (extract.document_status === "quote") return "devis";
  if (extract.document_status === "identity") return "identité";
  if (isCancellationExtract(extract) || cancelledLittleEmperors(extract)) return "annulation";
  if (extractHasPlaceholderRef(extract)) return "référence d'exemple";
  if (flightsDatedBeforeMail(extract, receivedAt) || hotelDatedBeforeMail(extract, receivedAt)) {
    return "dates déjà passées";
  }
  return "sans réservation exploitable";
}

function personKey(person: SurnamePerson) {
  return `${foldName(person.first_name)}|${foldName(person.last_name)}`;
}

function namedPeople(extract: BookingExtract): SurnamePerson[] {
  return extractPeople(extract).filter(
    (person) => person.first_name && person.last_name && !isPlaceholderTraveler(person.first_name, person.last_name)
  );
}

function stayWindow(extract: BookingExtract) {
  let start = extractDay(extract.start_date);
  let end = extractDay(extract.end_date);
  for (const item of extract.items || []) {
    const itemStart = extractDay(item.start_at);
    const itemEnd = extractDay(item.end_at) || itemStart;
    if (itemStart && (!start || itemStart < start)) start = itemStart;
    if (itemEnd && (!end || itemEnd > end)) end = itemEnd;
  }
  return { start, end };
}

function stayPlaces(extract: BookingExtract) {
  const places: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string" && value.trim()) places.push(value.trim());
  };
  push(extract.destination);
  push(extract.title);
  for (const item of extract.items || []) {
    push(item.title);
    push(item.details?.city);
    push(item.details?.city_to);
    push(item.details?.hotel_name);
  }
  return places;
}

function placesOverlap(left: BookingExtract, right: BookingExtract) {
  const a = stayPlaces(left);
  const b = stayPlaces(right);
  if (!a.length || !b.length) return true;
  return a.some((place) => b.some((other) => destinationsOverlap(place, other)));
}

function datesOverlap(left: BookingExtract, right: BookingExtract) {
  const a = stayWindow(left);
  const b = stayWindow(right);
  return dateRangesOverlap(a.start, a.end, b.start, b.end);
}

function compoundKey(person: SurnamePerson) {
  const last = foldName(person.last_name);
  return last.split(" ").filter(Boolean).length >= 2 ? last : null;
}

function familiesOverlap(left: SurnamePerson[], right: SurnamePerson[]) {
  const keys = new Set(left.map(compoundKey).filter((key): key is string => Boolean(key)));
  if (right.some((person) => {
    const key = compoundKey(person);
    return Boolean(key && keys.has(key));
  })) {
    return true;
  }
  const full = new Set(left.map(personKey));
  return right.some((person) => full.has(personKey(person)));
}

function mailRefs(extract: BookingExtract) {
  return [...extractReferences(extract)];
}

function hasHotel(extract: BookingExtract) {
  return (extract.items || []).some((item) => {
    if ((item.kind || "") !== "hotel") return false;
    if (!(item.title || "").trim()) return false;
    return Boolean((item.start_at || "").trim() || (item.end_at || "").trim());
  });
}

function cancelledLittleEmperors(extract: BookingExtract | null | undefined) {
  return (extract?.items || []).some((item) => {
    const details = (item.details || {}) as Record<string, unknown>;
    if (String(details.source_family || "") !== "little_emperors") return false;
    const state = `${details.state || ""} ${details.status || ""}`;
    return /annul|cancel|fail|échec|echec/i.test(state);
  });
}

function referenceBookingId(candidates: ReservationCandidate[] | null | undefined) {
  const rows = (candidates || []).filter(
    (row) => row.booking_id && (row.score || 0) >= 90 && REFERENCE_REASON.test(row.reason || "")
  );
  const ids = [...new Set(rows.map((row) => row.booking_id as string))];
  return ids.length === 1 ? ids[0] : ids.length > 1 ? "several" : null;
}

function alignGroup(mails: ReservationMail[]) {
  const pool = mails.flatMap((mail) => namedPeople(mail.extract));
  const aligned = alignCompoundSurnames(pool);
  let cursor = 0;
  return mails.map((mail) => {
    const count = namedPeople(mail.extract).length;
    const people = aligned.slice(cursor, cursor + count);
    cursor += count;
    const travelers = dedupePeople(people);
    const holder = travelers[0];
    const extract: BookingExtract = {
      ...mail.extract,
      travelers,
      customer_first_name: holder?.first_name || mail.extract.customer_first_name,
      customer_last_name: holder?.last_name || mail.extract.customer_last_name,
    };
    return { ...mail, extract };
  });
}

function dedupePeople(people: SurnamePerson[]) {
  const out: SurnamePerson[] = [];
  const seen = new Set<string>();
  for (const person of people) {
    const key = personKey(person);
    if (!person.first_name || !person.last_name || seen.has(key)) continue;
    seen.add(key);
    out.push({ first_name: person.first_name, last_name: person.last_name });
  }
  return out;
}

function chooseHolder(mails: ReservationMail[], travelers: SurnamePerson[]): SurnamePerson | null {
  const hotels = [...mails]
    .filter((mail) => hasHotel(mail.extract))
    .sort((a, b) => String(a.receivedAt || "").localeCompare(String(b.receivedAt || "")) || a.id.localeCompare(b.id));
  for (const mail of hotels) {
    const guest = namedPeople(mail.extract)[0];
    if (!guest) continue;
    const known = travelers.find((person) => personKey(person) === personKey(guest));
    return known || guest;
  }
  const first = [...mails].sort(
    (a, b) => String(a.receivedAt || "").localeCompare(String(b.receivedAt || "")) || a.id.localeCompare(b.id)
  )[0];
  return (first && namedPeople(first.extract)[0]) || travelers[0] || null;
}

function groupSureClient(mails: ReservationMail[], travelers: SurnamePerson[]) {
  const ids = [
    ...new Set(mails.map((mail) => sureClientId(mail.candidates)).filter((id): id is string => Boolean(id))),
  ];
  if (ids.length !== 1) return null;
  const customerId = ids[0];
  const row = mails
    .flatMap((mail) => mail.candidates || [])
    .find((candidate) => candidate.customer_id === customerId && !candidate.booking_id);
  const label = row?.label || "";
  const parts = label.split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && travelers.length) {
    const person = { first_name: parts.slice(0, -1).join(" "), last_name: parts[parts.length - 1] };
    const present = travelers.some(
      (traveler) =>
        personKey(traveler) === personKey(person) ||
        (foldName(traveler.last_name) === foldName(person.last_name) &&
          foldName(traveler.first_name).startsWith(foldName(person.first_name)))
    );
    if (!present) return null;
  }
  return customerId;
}

/**
 * Un mail de réservation exploitable ouvre un dossier.
 * Même PNR, même confirmation, ou le même séjour (dates qui se croisent, même nom composé, même lieu) :
 * un seul dossier. Client sûr : sa fiche. Sinon une fiche « client à vérifier », jamais la fiche approchante.
 */
export function planReservationOpens(mails: ReservationMail[]): ReservationPlan {
  const skipped: ReservationPlan["skipped"] = [];
  const open: ReservationMail[] = [];
  for (const mail of mails) {
    if (!mail.extract || !stayIsOpenable(mail.extract, mail.receivedAt)) {
      skipped.push({ id: mail.id, reason: mail.extract ? skipReason(mail.extract, mail.receivedAt) : "sans réservation exploitable" });
      continue;
    }
    open.push(mail);
  }
  const parent = open.map((_, index) => index);
  const find = (index: number): number => {
    if (parent[index] !== index) parent[index] = find(parent[index]);
    return parent[index];
  };
  const unite = (left: number, right: number) => {
    const a = find(left);
    const b = find(right);
    if (a !== b) parent[b] = a;
  };
  for (let i = 0; i < open.length; i += 1) {
    for (let j = i + 1; j < open.length; j += 1) {
      const left = new Set(mailRefs(open[i].extract));
      if (mailRefs(open[j].extract).some((ref) => left.has(ref))) unite(i, j);
    }
  }
  const clusters = new Map<number, ReservationMail[]>();
  open.forEach((mail, index) => {
    const root = find(index);
    const list = clusters.get(root) || [];
    list.push(mail);
    clusters.set(root, list);
  });
  const alignedClusters = [...clusters.values()].map((group) => alignGroup(group));
  const roots = alignedClusters.map((_, index) => index);
  const findCluster = (index: number): number => {
    if (roots[index] !== index) roots[index] = findCluster(roots[index]);
    return roots[index];
  };
  const uniteCluster = (left: number, right: number) => {
    const a = findCluster(left);
    const b = findCluster(right);
    if (a !== b) roots[b] = a;
  };
  for (let i = 0; i < alignedClusters.length; i += 1) {
    for (let j = i + 1; j < alignedClusters.length; j += 1) {
      const left = alignedClusters[i][0]?.extract;
      const right = alignedClusters[j][0]?.extract;
      if (!left || !right) continue;
      if (!datesOverlap(left, right) || !placesOverlap(left, right)) continue;
      const leftPeople = alignedClusters[i].flatMap((mail) => namedPeople(mail.extract));
      const rightPeople = alignedClusters[j].flatMap((mail) => namedPeople(mail.extract));
      if (familiesOverlap(leftPeople, rightPeople)) uniteCluster(i, j);
    }
  }
  const groups = new Map<number, ReservationMail[]>();
  alignedClusters.forEach((group, index) => {
    const root = findCluster(index);
    const list = groups.get(root) || [];
    list.push(...group);
    groups.set(root, list);
  });
  const openings: ReservationOpening[] = [];
  for (const group of groups.values()) {
    const travelers = dedupePeople(group.flatMap((mail) => namedPeople(mail.extract)));
    const holder = chooseHolder(group, travelers);
    if (!holder || !travelers.length) {
      for (const mail of group) skipped.push({ id: mail.id, reason: "sans voyageur" });
      continue;
    }
    const bookingIds = [
      ...new Set(
        group
          .map((mail) => referenceBookingId(mail.candidates))
          .filter((id): id is string => Boolean(id))
      ),
    ];
    if (bookingIds.includes("several") || bookingIds.filter((id) => id !== "several").length > 1) {
      for (const mail of group) skipped.push({ id: mail.id, reason: "plusieurs dossiers" });
      continue;
    }
    const bookingId = bookingIds.find((id) => id !== "several") || null;
    const sureIds = [
      ...new Set(group.map((mail) => sureClientId(mail.candidates)).filter((id): id is string => Boolean(id))),
    ];
    if (sureIds.length > 1) {
      for (const mail of group) skipped.push({ id: mail.id, reason: "plusieurs clients sûrs" });
      continue;
    }
    const refs = [...new Set(group.flatMap((mail) => mailRefs(mail.extract)))];
    const mailIds = group.map((mail) => mail.id);
    if (bookingId) {
      const customerId = groupSureClient(group, travelers) || group.find((mail) =>
        (mail.candidates || []).some((row) => row.booking_id === bookingId)
      )?.candidates?.find((row) => row.booking_id === bookingId)?.customer_id || null;
      openings.push({
        action: "attach",
        mailIds,
        holder,
        travelers,
        refs,
        verify: false,
        customerId: customerId || null,
        bookingId,
        suggestion: null,
      });
      continue;
    }
    const known = groupSureClient(group, travelers);
    if (known) {
      openings.push({
        action: "open_known",
        mailIds,
        holder,
        travelers,
        refs,
        verify: false,
        customerId: known,
        bookingId: null,
        suggestion: null,
      });
      continue;
    }
    const suggestion = nearbyClientSuggestion(group.flatMap((mail) => mail.candidates || []));
    openings.push({
      action: "open_provisional",
      mailIds,
      holder,
      travelers,
      refs,
      verify: true,
      customerId: null,
      bookingId: null,
      suggestion,
    });
  }
  const dossiers = openings.filter((row) => row.action !== "attach").length;
  const fiches = new Set(
    openings
      .filter((row) => row.action === "open_provisional")
      .map((row) => `${foldName(row.holder.first_name)}|${foldName(row.holder.last_name)}`)
  ).size;
  return { openings, skipped, dossiers, fiches };
}

/** Répare les voyageurs d’un mail avec les autres mails du même voyage. */
export function repairExtractNames(extract: BookingExtract, siblings: BookingExtract[]): BookingExtract {
  const people = namedPeople(extract);
  if (!people.length) return extract;
  const pool = [extract, ...siblings].flatMap((row) => namedPeople(row));
  const aligned = alignCompoundSurnames(pool).slice(0, people.length);
  const travelers = dedupePeople(aligned);
  const current = people[0];
  const fixed = travelers[0];
  const sameCustomer =
    current &&
    fixed &&
    foldName(extract.customer_first_name) === foldName(current.first_name) &&
    foldName(extract.customer_last_name) === foldName(current.last_name);
  return {
    ...extract,
    travelers: travelers.length ? travelers : extract.travelers,
    customer_first_name: sameCustomer ? fixed.first_name : extract.customer_first_name,
    customer_last_name: sameCustomer ? fixed.last_name : extract.customer_last_name,
  };
}

export function openingForMail(plan: ReservationPlan, mailId: string) {
  return plan.openings.find((row) => row.mailIds.includes(mailId)) || null;
}

/** Le cron s’arrête seulement si le mail n’a aucune référence et ne peut pas ouvrir un séjour. */
export function rereadShouldClose(
  plan: ReservationPlan,
  mailId: string,
  extract: BookingExtract | null | undefined,
  receivedAt?: string | null,
  refs?: string[] | null
) {
  if (refs && refs.length) return false;
  if (!stayIsOpenable(extract, receivedAt)) return true;
  const reason = plan.skipped.find((row) => row.id === mailId)?.reason;
  return reason === "plusieurs dossiers" || reason === "plusieurs clients sûrs" || reason === "sans voyageur";
}

const NOT_A_REFERENCE = new Set([
  "commande",
  "commandes",
  "information",
  "informations",
  "impacted",
  "voyageurs",
  "passagers",
  "passager",
  "passenger",
  "passengers",
  "billets",
  "billet",
  "tickets",
  "ticket",
  "flights",
  "flight",
  "bonjour",
  "merci",
]);
// Le drapeau i reconnaît « pnr » et « Référence ». Le code capturé est relu en majuscules.
const NAMED_REFERENCE =
  /\b(?:pnr(?:\s+information)?|record\s+locator|booking\s+reference|r[eé]f[eé]rence(?:\s+du\s+dossier)?(?:\s+compagnie)?)\s*[:#]?\s*([A-Z0-9]{5,8})\b/gi;
const IMPACTED_REFERENCE = /\b([A-Z0-9]{5,8})\s+is impacted\b/gi;

/** Tel qu’Amadeus l’imprime : majuscules et chiffres, pas un mot en minuscules ou en casse mélangée. */
function writtenAsCode(token: string | undefined) {
  return Boolean(token && /^[A-Z0-9]{5,8}$/.test(token));
}

/**
 * PNR ou confirmation cités par le mail : colonne, cartes, objet, ou la phrase du fournisseur.
 * Un mot du corps (« sécurisé », « information », un code IATA) n’en est pas un.
 * Dans l’objet et le corps, le code est en majuscules, comme sur le billet.
 */
export function collectReservationRefs(input: {
  subject?: string | null;
  body?: string | null;
  confirmationRefs?: string[] | null;
  extract?: BookingExtract | null;
}) {
  const found = new Set<string>();
  const push = (value: string | null | undefined) => {
    if (!isSupplierReference(value)) return;
    const code = String(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (!code || NOT_A_REFERENCE.has(code)) return;
    found.add(code);
  };
  for (const ref of input.confirmationRefs || []) push(ref);
  if (input.extract) {
    for (const ref of extractReferences(input.extract)) push(ref);
  }
  const text = `${input.subject || ""}\n${input.body || ""}`;
  for (const pattern of [NAMED_REFERENCE, IMPACTED_REFERENCE]) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (!writtenAsCode(match[1])) continue;
      push(match[1]);
    }
  }
  return [...found];
}

export type ReferenceBooking = {
  bookingId: string;
  customerId: string | null;
  reference: string;
  title: string | null;
  refs: string[];
};

export type ReferenceDecision =
  | { action: "attach"; bookingId: string; customerId: string | null; reference: string; title: string | null }
  | { action: "wait"; refs: string[] }
  | { action: "none" };

/** Un seul dossier pour la référence : on y dépose le mail. Zéro ou plusieurs : on attend, sans exclure. */
export function decideReferenceMail(refs: string[] | null | undefined, bookings: ReferenceBooking[]): ReferenceDecision {
  const wanted = new Set((refs || []).map((ref) => ref.toLowerCase()).filter(Boolean));
  if (!wanted.size) return { action: "none" };
  const hits = bookings.filter((booking) => booking.refs.some((ref) => wanted.has(ref.toLowerCase().replace(/[^a-z0-9]/g, ""))));
  const ids = [...new Set(hits.map((booking) => booking.bookingId))];
  if (ids.length !== 1) return { action: "wait", refs: [...wanted] };
  const hit = hits.find((booking) => booking.bookingId === ids[0]);
  if (!hit) return { action: "wait", refs: [...wanted] };
  return {
    action: "attach",
    bookingId: hit.bookingId,
    customerId: hit.customerId,
    reference: hit.reference,
    title: hit.title,
  };
}
