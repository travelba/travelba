import { redactCardLinks } from "./card-link-text";
import { detailList, hotelCityLine, hotelDisplayName, hotelRooms, itemClock, nightsBetween } from "./carnet";
import { hotelContact, leHotelIdFromItem, type HotelContact } from "./hotel-contact";
import { PAYMENT_LINK_MISSING, paymentReplyLabel } from "./hotel-payment-link";
import { isPaymentUrl } from "./payment-url";
import {
  bookedViaLittleEmperors,
  businessDaysBefore,
  emailAddress,
  formatArrivalAmount,
  formatStayDate,
  hotelChannel,
  hotelLanguage,
  hotelLetterSubject,
  hotelMailFrame,
  hotelSalutation,
  isoDate,
  linkRequestMail,
  nextBusinessDay,
  parisIsoDate,
  paymentUrlFromText,
  principalGuest,
  welcomeRequest,
} from "./hotel-arrival";
import { greetingGivenName } from "./identity";
import { cardTravelerNames, type LedgerPartyTraveler } from "./ledger-travelers";
import { isOccupancyGuestLabel, isPlaceholderTraveler, parseGuestLabel } from "./person-match";
import { followUpMarks } from "./mail-followup";
import { redactPans, textContainsCardNumber } from "./pan";
import { refundRequestLetter, withRefundMylerPs } from "./hotel-refund";
import type { CrmBookingItem, CrmHotelMessage, CrmHotelRequest, CrmHotelThreadMessage, HotelDeskKind, HotelDeskStatus } from "./types";
import { HOTEL_DESK_KINDS } from "./types";

/** Expéditeur et adresse de réponse du bureau hôtel. */
export const HOTEL_DESK_FROM = "contact@travelba.fr";

export const HOTEL_DESK_LABELS: Record<HotelDeskKind, string> = {
  payment_link: "Lien de paiement",
  upgrade: "Upgrade et accueil",
  precheckin: "Pré-check-in",
  full_credit: "Note de la maison",
  transfer: "Transfert",
  concierge: "Concierge",
  other: "Autre demande",
  refund: "Demande de remboursement",
};

const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const FULL_CREDIT_NIGHT_CENTS = 50_000;

export { bookedViaLittleEmperors };

export function hotelDeskChannel(item: CrmBookingItem) {
  const explicit = item.details?.arrival_channel;
  if (explicit === "direct" || explicit === "little_emperors" || explicit === "expedia") return explicit;
  const family = item.details?.source_family;
  return hotelChannel({
    sourceFamily: typeof family === "string" ? family : "",
    supplier: item.supplier,
    leHotelId: leHotelIdFromItem(item),
  });
}

/** Expedia est déjà réglé : pas de lien ni de full credit à proposer. */
export function hotelDeskSuggested(kind: HotelDeskKind, channel: ReturnType<typeof hotelDeskChannel>) {
  if (kind === "other" || kind === "refund") return false;
  if (channel === "expedia" && (kind === "payment_link" || kind === "full_credit")) return false;
  return true;
}

function recipientEmails(values: string[]) {
  return [...new Set(values.map((email) => email.trim().toLowerCase()).filter(Boolean))];
}

/** Tous les contacts de l’hôtel, directeurs et concierge compris. L’agence retire ou ajoute avant l’envoi. */
export function hotelDeskRecipients(contact: HotelContact, _kind: HotelDeskKind) {
  const emails = contact.people.map((person) => person.email);
  if (contact.email) emails.unshift(contact.email);
  return recipientEmails(emails);
}

export type DeskRosterPerson = {
  email: string;
  firstName: string;
  lastName: string;
  role: string;
};

function rosterScore(person: DeskRosterPerson) {
  return Number(Boolean(person.lastName)) + Number(Boolean(person.firstName)) + Number(Boolean(person.role));
}

/** Une carte par adresse : le nom, le prénom et le rôle les plus complets. */
export function deskRoster(contact: HotelContact): DeskRosterPerson[] {
  const byEmail = new Map<string, DeskRosterPerson>();
  const people = [...contact.people];
  if (contact.email && !people.some((person) => person.email.trim().toLowerCase() === contact.email.trim().toLowerCase())) {
    people.unshift({ type: "", first_name: "", last_name: "", email: contact.email, phone: "" });
  }
  for (const person of people) {
    const email = person.email.trim().toLowerCase();
    if (!email) continue;
    const next = {
      email,
      firstName: person.first_name.trim(),
      lastName: person.last_name.trim(),
      role: person.type.trim(),
    };
    const current = byEmail.get(email);
    if (!current || rosterScore(next) > rosterScore(current)) byEmail.set(email, next);
  }
  return [...byEmail.values()];
}

/** Ajoute un contact saisi par l’agence sans retirer ceux déjà sur la fiche. */
export function mergeDeskContacts(existing: unknown, incoming: DeskRosterPerson[]) {
  const current = Array.isArray(existing) ? [...existing] : [];
  const emails = new Set(
    current
      .filter((row) => row && typeof row === "object")
      .map((row) => String((row as { email?: string }).email || "").trim().toLowerCase())
      .filter(Boolean)
  );
  for (const person of incoming) {
    const email = person.email.trim().toLowerCase();
    if (!email || emails.has(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    emails.add(email);
    current.push({
      type: person.role.trim().slice(0, 80),
      last_name: person.lastName.trim().slice(0, 80),
      first_name: person.firstName.trim().slice(0, 80),
      email,
      phone: "",
    });
  }
  return current;
}

/** Même règle que `textContainsCardNumber` : Luhn, préfixe, pas une référence ni un téléphone. */
export function containsCardNumber(text: string) {
  return textContainsCardNumber(text);
}

function lineLooksLikeCard(line: string) {
  if (containsCardNumber(line)) return true;
  return /(?:cryptogramme|\bcvc\b|\bcvv\b|security code|num[eé]ro de carte|card number|expiration|expiry)/i.test(line) && /\d/.test(line);
}

const QUOTE_CUT =
  /^(?:>+\s*)?(?:on\s+.+wrote:|le\s+.+a\s+[eé]crit\s*:|-{2,}\s*original message\s*-{2,}|-{2,}\s*message d['’]origine\s*-{2,}|-{5,}\s*forwarded message\s*-{5,}|begin forwarded message:?)\s*$/i;

/** Images inline (`[cid:…]`) : pas un texte à montrer. */
export function stripInlineCid(text: string) {
  return text
    .replace(/\[cid:[^\]]+\]/gi, " ")
    .replace(/<cid:[^>]+>/gi, " ")
    .replace(/\bcid:[A-Za-z0-9._@-]{8,}\b/gi, " ")
    .replace(/\[image:[^\]]*\]/gi, " ");
}

/** Retire la citation du courrier d’origine. Le texte de l’hôtel reste. */
export function withoutQuotedOriginal(text: string) {
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] || "";
    const next = lines[index + 1] || "";
    if (QUOTE_CUT.test(line.trim())) break;
    if (/^_{8,}$/.test(line.trim()) && /^(from|de)\s*:/i.test(next.trim())) break;
    if (/^>+\s?/.test(line)) continue;
    kept.push(line);
  }
  return kept.join("\n");
}

/** Texte de réponse à montrer dans le dossier. Les lignes de carte et les liens carte sont retirés. */
export function hotelReplyForDesk(text: string) {
  const cleaned = redactPans(redactCardLinks(withoutQuotedOriginal(stripInlineCid(text))), "")
    .split(/\r?\n/)
    .filter((line) => !lineLooksLikeCard(line))
    .join("\n")
    .trim()
    .slice(0, 4000);
  if (containsCardNumber(cleaned)) return "";
  return cleaned;
}

/** Lien de paiement ou d’autorisation présent dans la réponse. Pas le site de l’hôtel. */
export function hotelReplyLink(text: string) {
  const url = paymentUrlFromText(text);
  if (!url || !isPaymentUrl(url)) return null;
  return url;
}

const SUBJECT_PREFIX = /^(?:(?:re|fw|fwd|tr|aw|wg|antw|r)\s*:\s*)+/i;
const RELANCE_PREFIX = /^(?:relance|follow-up)\s*[—–:-]\s*/i;

/** Objet sans Re:, R:, AW:, Relance ni Follow-up. Les tirets d’origine restent pour Gmail. */
export function hotelMailSubjectCore(subject: string) {
  let value = subject.replace(/\s+/g, " ").trim();
  let previous = "";
  while (value && value !== previous) {
    previous = value;
    value = value.replace(SUBJECT_PREFIX, "").replace(RELANCE_PREFIX, "").trim();
  }
  return value;
}

/**
 * Objet d’une relance. `Re:` reste le même fil (Gmail et la clé du bureau).
 * `Relance :` est accepté à l’édition : la clé l’ignore aussi.
 */
export function followUpSubject(subject: string) {
  const core = hotelMailSubjectCore(subject);
  if (!core) return "Relance";
  return `Re: ${core}`.slice(0, 300);
}

/** Objet comparable : casse et tirets longs alignés. */
export function hotelMailSubjectKey(subject: string) {
  return hotelMailSubjectCore(subject)
    .toLocaleLowerCase("fr")
    .replace(/[—–]/g, "-")
    .replace(/\s+-\s+/g, " - ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isAgencyMailbox(from: string) {
  const email = emailAddress(from);
  if (!email || !email.includes("@")) return true;
  if (email === HOTEL_DESK_FROM) return true;
  const domain = email.split("@")[1] || "";
  return domain === "travelba.fr" || domain.endsWith(".travelba.fr");
}

/** Début de la fenêtre Gmail. Une relance écrase sent_at : on repart de la création. */
export function replyWindowStartMs(input: { sentAtMs: number; createdAtMs: number | null; followUpCount: number }) {
  if (input.followUpCount > 0 && input.createdAtMs != null && Number.isFinite(input.createdAtMs)) {
    return Math.min(input.createdAtMs, input.sentAtMs);
  }
  return input.sentAtMs;
}

export function replyMatchesRequest(input: {
  from: string;
  subject: string;
  receivedAtMs: number;
  sentAtMs: number;
  createdAtMs?: number | null;
  followUpCount?: number;
  requestSubject: string;
}) {
  const since = replyWindowStartMs({
    sentAtMs: input.sentAtMs,
    createdAtMs: input.createdAtMs ?? null,
    followUpCount: input.followUpCount || 0,
  });
  if (!(input.receivedAtMs >= since)) return false;
  if (isAgencyMailbox(input.from)) return false;
  const incoming = hotelMailSubjectKey(input.subject);
  const expected = hotelMailSubjectKey(input.requestSubject);
  if (!incoming || !expected) return false;
  return incoming === expected;
}

/** Clause Gmail. `after:` est exclusif : la veille, le filtre d’heure se fait ensuite. */
export function gmailAfterDate(sinceMs: number) {
  const day = new Date(sinceMs);
  if (!Number.isFinite(day.getTime())) return "";
  day.setUTCDate(day.getUTCDate() - 1);
  const month = String(day.getUTCMonth() + 1).padStart(2, "0");
  const date = String(day.getUTCDate()).padStart(2, "0");
  return `${day.getUTCFullYear()}/${month}/${date}`;
}

const FOLLOW_STATUS = new Set(["sent", "follow_up", "replied"]);

/** Titres à suivre. Un brouillon, un courrier à faire ou « Pas besoin » ne lance pas de recherche. */
export function subjectsToFollow(row: {
  status: string;
  sent_at: string | null;
  subject: string;
  sent_subjects?: string[] | null;
}) {
  if (!row.sent_at || !FOLLOW_STATUS.has(row.status)) return [];
  const listed = (row.sent_subjects || []).map((subject) => subject.trim()).filter(Boolean);
  const subjects = listed.length ? listed : [row.subject.trim()].filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const subject of subjects) {
    const key = hotelMailSubjectKey(subject);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(subject);
  }
  return out;
}

/** Ajoute un titre parti seulement si son cœur est nouveau. */
export function appendSentSubject(existing: string[] | null | undefined, subject: string) {
  const next = (existing || []).map((value) => value.trim()).filter(Boolean);
  const key = hotelMailSubjectKey(subject);
  if (!key || next.some((value) => hotelMailSubjectKey(value) === key)) return next;
  return [...next, subject.trim()];
}

/** Une vraie réponse d'hôtel fait passer le courrier à Répondu. Une absence ne le fait pas. */
export function nextLetterStatus(status: HotelDeskStatus, hasRealReply: boolean): HotelDeskStatus {
  if (!hasRealReply) return status;
  if (status === "sent" || status === "follow_up") return "replied";
  return status;
}

const LOYALTY_MAIL_DOMAINS = [
  "loyalty.hyatt.com",
  "worldofhyatt.com",
  "email.marriott.com",
  "bonvoy.marriott.com",
  "marriottbonvoy.com",
  "members.marriott.com",
  "hiltonhonors.com",
  "honors.hilton.com",
  "email.hiltonhonors.com",
  "all.accor.com",
  "mail.accor.com",
  "ihgrewardsclub.com",
  "email.ihg.com",
  "onerewards.ihg.com",
  "ihgonerewards.com",
];

/** Newsletter de fidélité (World of Hyatt, Bonvoy, Honors, ALL, IHG). Pas un courrier d’hôtel. */
export function isLoyaltyHotelSender(from: string) {
  const email = emailAddress(from).toLowerCase();
  const at = email.lastIndexOf("@");
  const local = (at >= 0 ? email.slice(0, at) : email).replace(/[._+-]/g, "");
  const domain = at >= 0 ? email.slice(at + 1) : "";
  if (local.includes("worldofhyatt")) return true;
  if (/^(noreply|donotreply)$/.test(local) && (domain.startsWith("loyalty.") || domain.includes(".loyalty."))) return true;
  return LOYALTY_MAIL_DOMAINS.some((item) => domain === item || domain.endsWith(`.${item}`));
}

/** Les URL longues sont retirées avant la coupe : le désabonnement peut être après 1 500 caractères. */
function automaticMailSample(body: string) {
  return body.replace(/https?:\/\/\S+/gi, " ").replace(/\bwww\.\S+/gi, " ").slice(0, 1500);
}

/** Absence, bounce, newsletter, code ou en-tête Auto-Submitted. Pas une réponse de l'hôtel. */
export function isAutomaticHotelMail(from: string, body: string, autoSubmitted = false) {
  if (autoSubmitted) return true;
  const email = emailAddress(from);
  const local = (email.split("@")[0] || "").replace(/[._-]/g, "");
  if (/^(mailerdaemon|postmaster|maildaemon|noreply|donotreply|news|newsletter|marketing)$/i.test(local)) return true;
  if (isLoyaltyHotelSender(from)) return true;
  const domain = (email.split("@")[1] || "").toLowerCase();
  if (domain.startsWith("click.e.") || domain.startsWith("links.") || domain.includes(".click.e.") || domain.includes(".links.")) {
    return true;
  }
  const head = automaticMailSample(body);
  return /out of (the )?office|absence du bureau|r[eé]ponse automatique|automatic reply|je suis absent|i am (currently )?out of the office|message d'absence|undeliverable|delivery status notification|mail delivery failed|unsubscribe|se d[eé]sinscrire|view in browser|you(?:'|’)re receiving this|one-time code|temporary code|code de v[eé]rification/i.test(
    head
  );
}

export type HotelMailClass = {
  keep: boolean;
  subjectKey: string;
  direction: "out" | "in";
  countsAsReply: boolean;
  body: string;
  link: string | null;
  notice: "send" | "reply" | "auto";
  /** subject : objet identique. thread : même fil. confirmation / place / domain : nouveau fil. */
  via: "subject" | "thread" | "confirmation" | "place" | "domain" | "none";
};

export type HotelReplyCue = {
  subjectKey: string;
  /** Une demande, même si plusieurs objets ont été envoyés. */
  requestId: string;
  confirmations: string[];
  guest: string;
  reference: string;
  recipients: string[];
  /** Nom de l’hôtel, pour distinguer deux établissements de la même chaîne. */
  hotel?: string;
};

/**
 * Garde un message dont le titre est celui d'un envoi CRM.
 * Dans le fil Gmail de cet envoi, un objet réécrit compte aussi.
 */
export function classifyHotelMail(input: {
  from: string;
  subject: string;
  body: string;
  keys: string[];
  autoSubmitted?: boolean;
  /** Message lu dans le fil Gmail du courrier parti, même si l’hôtel a changé l’objet. */
  acceptThreadReply?: boolean;
  /** Demandes ouvertes. Deux correspondances : on ne rattache pas. */
  cues?: HotelReplyCue[];
  /** Clé du fil déjà lié, quand le message vient de ce fil. */
  threadKey?: string | null;
  /** Texte des .eml et des mails inline. Le corps reste prioritaire s’il a déjà un lien. */
  nestedText?: string;
}): HotelMailClass {
  const subjectKey = hotelMailSubjectKey(input.subject);
  const expected = input.keys.map((key) => hotelMailSubjectKey(key)).filter(Boolean);
  const cues = input.cues?.length
    ? input.cues
    : expected.map((key) => ({
        subjectKey: key,
        requestId: key,
        confirmations: [] as string[],
        guest: "",
        reference: "",
        recipients: [] as string[],
      }));
  const picked = hotelReplySubjectKey({
    from: input.from,
    subject: input.subject,
    body: input.body,
    cues,
    threadKey: input.acceptThreadReply ? input.threadKey || expected[0] || "" : "",
  });
  const boundKey = picked?.subjectKey || "";
  const empty = {
    keep: false,
    subjectKey,
    direction: "in" as const,
    countsAsReply: false,
    body: "",
    link: null,
    notice: "reply" as const,
    via: "none" as const,
  };
  if (!boundKey) return empty;
  const agency = isAgencyMailbox(input.from);
  const automatic = !agency && isAutomaticHotelMail(input.from, input.body, Boolean(input.autoSubmitted));
  const direction = agency ? "out" : "in";
  const cleaned = hotelReplyForDesk(input.body);
  const body = cleaned || (direction === "in" && !automatic ? "L'hôtel a répondu." : "");
  if (!body) {
    // Une réponse partie de Gmail (contact@, benjamin@) compte même si le texte utile est vide.
    if (!agency || !input.body.trim()) return empty;
    return {
      keep: true,
      subjectKey: boundKey,
      direction: "out",
      countsAsReply: false,
      body: "Message de l'agence.",
      link: null,
      notice: "send",
      via: picked?.via || "subject",
    };
  }
  return {
    keep: true,
    subjectKey: boundKey,
    direction,
    countsAsReply: direction === "in" && !automatic,
    body,
    link: direction === "in" ? hotelReplyLink(cleaned || input.body) || hotelReplyLink(input.nestedText || "") : null,
    notice: agency ? "send" : automatic ? "auto" : "reply",
    via: picked?.via || "subject",
  };
}

export function gmailSubjectClause(subject: string) {
  const core = hotelMailSubjectCore(subject).replace(/"/g, " ").replace(/\s+/g, " ").trim();
  if (core.length < 4) return "";
  return `subject:"${core.slice(0, 180)}"`;
}

export function hotelReplySearchQueries(input: { subject: string; emails: string[]; after: string }) {
  if (!input.after) return [];
  const queries: string[] = [];
  const clause = gmailSubjectClause(input.subject);
  if (clause) queries.push(`after:${input.after} ${clause}`);
  const safe = [
    ...new Set(
      input.emails
        .map((email) => emailAddress(email))
        .filter((email) => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email))
    ),
  ];
  if (safe.length) queries.push(`after:${input.after} (${safe.map((email) => `from:${email}`).join(" OR ")})`);
  return queries;
}

/** Recherche Gmail du titre parti. Le filtre exact se fait ensuite. */
export function hotelThreadSearchQuery(subject: string, after: string) {
  if (!after) return "";
  const clause = gmailSubjectClause(subject);
  if (!clause) return "";
  return `after:${after} ${clause}`;
}

const GENERIC_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.fr",
  "hotmail.com",
  "hotmail.fr",
  "outlook.com",
  "outlook.fr",
  "live.com",
  "live.fr",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "orange.fr",
  "wanadoo.fr",
  "free.fr",
  "laposte.net",
  "sfr.fr",
]);

export function mailDomain(from: string) {
  return (emailAddress(from).split("@")[1] || "").toLowerCase();
}

export function isGenericMailDomain(domain: string) {
  return GENERIC_MAIL_DOMAINS.has(domain.toLowerCase());
}

/** Numéro de confirmation : lettres et chiffres, assez long. Pas une référence de dossier. */
export function hotelConfirmationTokens(...sources: (string | null | undefined)[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    for (const piece of (source || "").split(/[^A-Za-z0-9]+/)) {
      if (!isHotelConfirmationToken(piece)) continue;
      const key = piece.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(piece);
    }
  }
  return out;
}

function isHotelConfirmationToken(token: string) {
  if (token.length < 6 || token.length > 40) return false;
  if (/^TB\d{4}\d+$/i.test(token)) return false;
  return /[A-Za-z]/.test(token) && /\d/.test(token);
}

const HOTEL_SEND_GAP_MS = 60_000;

/** Un second clic sur la même demande, dans la minute, ne repart pas. Une relance plus tard reste possible. */
export function hotelSendTooSoon(input: {
  sentAt?: string | null;
  lastFollowUpAt?: string | null;
  status: string;
  nowMs: number;
}) {
  const stamp = input.status === "follow_up" ? input.lastFollowUpAt || null : input.sentAt;
  if (!stamp) return false;
  const at = Date.parse(stamp);
  if (!Number.isFinite(at)) return false;
  return input.nowMs >= at && input.nowMs - at < HOTEL_SEND_GAP_MS;
}

export type HotelLooseQuery = {
  query: string;
  /** Le fil trouvé par l’objet ou le numéro de confirmation. Un `from:domaine` ne lie pas le fil. */
  bindsThread: boolean;
};

/**
 * Recherches Gmail d’une réponse qui n’a pas repris l’objet.
 * Numéro de confirmation sans filtre d’objet, puis domaine de l’hôtel, puis l’adresse et le titre.
 * Seuls l’objet et le numéro lient le fil. `from:hyatt.com` ne le fait pas.
 */
export function hotelLooseSearchQueries(input: {
  subject: string;
  emails: string[];
  confirmations: string[];
  after: string;
}): HotelLooseQuery[] {
  if (!input.after) return [];
  const queries: HotelLooseQuery[] = [];
  for (const token of input.confirmations.slice(0, 2)) {
    const safe = token.replace(/[^A-Za-z0-9]/g, "");
    if (safe.length < 6) continue;
    queries.push({ query: `after:${input.after} "${safe}"`, bindsThread: true });
  }
  const domains = [
    ...new Set(
      input.emails
        .map((email) => mailDomain(email))
        .filter((domain) => domain.includes(".") && !isGenericMailDomain(domain) && domain !== "travelba.fr")
    ),
  ];
  if (domains.length) {
    queries.push({
      query: `after:${input.after} (${domains.map((domain) => `from:${domain}`).join(" OR ")})`,
      bindsThread: false,
    });
  }
  for (const query of hotelReplySearchQueries({ subject: input.subject, emails: input.emails, after: input.after })) {
    queries.push({ query, bindsThread: /\bsubject:/.test(query) });
  }
  const seen = new Set<string>();
  const out: HotelLooseQuery[] = [];
  for (const item of queries) {
    if (seen.has(item.query)) continue;
    seen.add(item.query);
    out.push(item);
    if (out.length === 4) break;
  }
  return out;
}

function foldMail(value: string) {
  return value.toLocaleLowerCase("fr").replace(/\s+/g, " ").trim();
}

function mentionsGuest(hay: string, guest: string) {
  const name = foldMail(guest);
  if (name.length < 3) return false;
  if (hay.includes(name)) return true;
  const parts = name.split(" ").filter((part) => part.length >= 3);
  return parts.length >= 2 && parts.every((part) => hay.includes(part));
}

function oneRequest(cues: HotelReplyCue[]) {
  const ids = new Set(cues.map((cue) => cue.requestId || cue.subjectKey));
  if (ids.size !== 1) return null;
  return cues[0] || null;
}

const CHAIN_BRANDS = new Set([
  "edition", "senses", "six", "marriott", "hilton", "hyatt", "park", "sofitel", "fairmont", "ritz", "carlton",
  "seasons", "aman", "rosewood", "peninsula", "mandarin", "oriental", "intercontinental", "westin",
  "sheraton", "waldorf", "kempinski", "belmond", "andaz", "accor", "ihg", "wyndham", "radisson",
]);

const PLACE_SKIP = new Set([
  "hotel", "hotels", "resort", "resorts", "spa", "suite", "suites", "the", "and", "les", "des", "de", "la", "le",
]);

function placeTokens(name: string) {
  return foldMail(name)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !/^\d+$/.test(token) && !CHAIN_BRANDS.has(token) && !PLACE_SKIP.has(token));
}

/** Le mail nomme ce lieu. « phu » ouvre Phu Quoc, « sai » ouvre Saigon, pas l’autre. */
function mentionsHotelPlace(hay: string, hotel: string) {
  const place = placeTokens(hotel);
  if (!place.length) return false;
  const words = foldMail(hay)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !CHAIN_BRANDS.has(token) && !PLACE_SKIP.has(token));
  const joined = place.join("");
  return words.some((word) => {
    if (place.some((token) => token === word)) return true;
    if (place.some((token) => token.length >= 5 && word.length >= 3 && token.startsWith(word))) return true;
    return word.length >= 3 && joined.startsWith(word);
  });
}

/**
 * Confirmation ou lieu qui désigne une seule demande.
 * Un numéro étranger bloque le rattachement par domaine. Deux lieux : rien.
 */
function mailTarget(input: {
  subject: string;
  body: string;
  cues: HotelReplyCue[];
}): { subjectKey: string; via: "confirmation" | "place" } | "foreign" | null {
  const tokens = hotelConfirmationTokens(input.subject, input.body);
  if (tokens.length) {
    const owners = input.cues.filter((cue) =>
      tokens.some((token) => cue.confirmations.some((item) => item.toUpperCase() === token.toUpperCase()))
    );
    if (!owners.length) return "foreign";
    const one = oneRequest(owners);
    if (!one) return "foreign";
    return { subjectKey: one.subjectKey, via: "confirmation" };
  }
  const hits = input.cues.filter((cue) => cue.hotel && mentionsHotelPlace(`${input.subject}\n${input.body}`, cue.hotel));
  if (!hits.length) return null;
  const one = oneRequest(hits);
  if (!one) return "foreign";
  return { subjectKey: one.subjectKey, via: "place" };
}

/**
 * Demande à laquelle rattacher le mail.
 * Le numéro de confirmation et le nom du lieu distinguent deux hôtels de la même chaîne.
 * Deux demandes possibles : rien. Un mail Phu Quoc ne va pas sur Saigon.
 */
export function hotelReplySubjectKey(input: {
  from: string;
  subject: string;
  body: string;
  cues: HotelReplyCue[];
  threadKey?: string | null;
}): { subjectKey: string; via: HotelMailClass["via"] } | null {
  const cues = input.cues.filter((cue) => cue.subjectKey);
  if (!cues.length) return null;
  const target = mailTarget({ subject: input.subject, body: input.body, cues });
  const prefer = target && target !== "foreign" ? target : null;
  const incomingKey = hotelMailSubjectKey(input.subject);
  if (incomingKey) {
    const exact = cues.filter((cue) => cue.subjectKey === incomingKey);
    if (exact.length) {
      const one = oneRequest(exact);
      if (one && prefer && prefer.subjectKey !== one.subjectKey) return prefer;
      return one ? { subjectKey: one.subjectKey, via: "subject" } : null;
    }
  }
  const threadKey = (input.threadKey || "").trim();
  if (threadKey && target !== "foreign") {
    const threaded = cues.filter((cue) => cue.subjectKey === threadKey);
    if (threaded.length) {
      const one = oneRequest(threaded);
      if (one && prefer && prefer.subjectKey !== one.subjectKey) return prefer;
      if (one) return { subjectKey: one.subjectKey, via: "thread" };
    }
  }
  if (target === "foreign") return null;
  if (prefer) return prefer;
  const hay = foldMail(`${input.subject}\n${input.body}`);
  const domain = mailDomain(input.from);
  if (!domain || isGenericMailDomain(domain) || domain === "travelba.fr" || domain.endsWith(".travelba.fr")) return null;
  const named = cues.filter((cue) => {
    const domains = cue.recipients.map((email) => mailDomain(email));
    if (!domains.includes(domain)) return false;
    if (!mentionsGuest(hay, cue.guest)) return false;
    if (cue.hotel && cues.some((other) => other.hotel && other.hotel !== cue.hotel)) {
      return mentionsHotelPlace(hay, cue.hotel);
    }
    return true;
  });
  if (!named.length) return null;
  const one = oneRequest(named);
  return one ? { subjectKey: one.subjectKey, via: "domain" } : null;
}

function detail(item: CrmBookingItem, key: string) {
  const value = item.details?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function flightLine(item: CrmBookingItem, lang: "fr" | "en") {
  const number = detail(item, "flight_number");
  const from = detail(item, "from");
  const to = detail(item, "to");
  const route = from && to ? `${from} → ${to}` : from || to;
  const when = isoDate(item.start_at);
  const clock = itemClock(item.start_at);
  const date = when ? formatStayDate(when, lang) : "";
  return [number, route, [date, clock].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
}

function stayFlights(items: CrmBookingItem[], hotel: CrmBookingItem) {
  const checkIn = isoDate(hotel.start_at);
  const checkOut = isoDate(hotel.end_at) || checkIn;
  const flights = items.filter((item) => item.kind === "flight" && item.start_at);
  const arrival = flights
    .filter((item) => checkIn && isoDate(item.start_at) <= checkIn)
    .sort((a, b) => (b.start_at || "").localeCompare(a.start_at || ""))[0];
  const departure = flights
    .filter((item) => checkOut && isoDate(item.start_at) >= checkOut)
    .sort((a, b) => (a.start_at || "").localeCompare(b.start_at || ""))[0];
  return { arrival, departure };
}

export function transferCues(items: CrmBookingItem[], hotel: CrmBookingItem, lang: "fr" | "en") {
  const { arrival, departure } = stayFlights(items, hotel);
  return {
    arrival: arrival ? flightLine(arrival, lang) : "",
    departure: departure ? flightLine(departure, lang) : "",
  };
}

export type HotelDeskDraftInput = {
  kind: HotelDeskKind;
  item: CrmBookingItem;
  items: CrmBookingItem[];
  reference: string;
  guest: string;
  companions?: string[];
  /** Nom complet de l'agent : seul le prénom est signé. */
  signatory?: string;
  currency: string;
  holidays: string[];
  relance?: boolean;
  /** Montant brut de la confirmation. Absent : le courrier ne cite aucun montant. Jamais le prix de vente. */
  printedAmount?: { cents: number; currency: string } | null;
  /** Chiffres d’un remboursement déjà constaté. Absents : le modèle ne cite aucun montant. */
  refund?: {
    cancelledAt: string;
    cancellationRef: string | null;
    paidCents: number;
    paidAt: string | null;
    currency: string;
    cardLast4: string | null;
    transactionRef: string | null;
    expectedCents: number;
    feeCents: number;
    littleEmperors: boolean;
  } | null;
};

export type HotelLetterTraveler = {
  id?: string;
  booking_id?: string;
  first_name: string | null;
  last_name: string | null;
  companion_id?: string | null;
  is_account_holder?: boolean | null;
};

/**
 * Voyageurs imprimés sur cette carte hôtel.
 * Les cases cochées priment, puis le nom de la confirmation. « 2 adultes » n’est pas une personne.
 */
export function confirmationGuestNames(
  details: Record<string, unknown> | null | undefined,
  travelers: HotelLetterTraveler[]
) {
  const party: LedgerPartyTraveler[] = travelers.map((row) => ({
    id: row.id,
    booking_id: row.booking_id || "",
    first_name: row.first_name,
    last_name: row.last_name,
    companion_id: row.companion_id,
    is_account_holder: row.is_account_holder,
  }));
  const names: string[] = [];
  for (const name of cardTravelerNames(details, party)) {
    if (isOccupancyGuestLabel(name) || !parseGuestLabel(name)) continue;
    if (names.some((existing) => existing.localeCompare(name, "fr", { sensitivity: "accent" }) === 0)) continue;
    names.push(name);
  }
  return names;
}

/**
 * Nom du courrier : les voyageurs de la carte visée.
 * Sans nom sur la chambre, le client du dossier, comme avant.
 */
export function hotelLetterParty(input: {
  item: { details?: Record<string, unknown> | null };
  travelers?: HotelLetterTraveler[];
  holder?: { first_name: string; last_name: string } | null;
  fallbackGuest?: string;
  fallbackCompanions?: string[];
}) {
  const travelers = input.travelers || [];
  const lead = principalGuest({
    travelers: travelers.map((row) => ({
      first_name: row.first_name,
      last_name: row.last_name,
      is_account_holder: row.is_account_holder === true,
    })),
    holder: input.holder,
  });
  const dossierClient = `${lead.firstName} ${lead.lastName}`.trim() || (input.fallbackGuest || "").trim();
  const names = confirmationGuestNames(input.item.details, travelers);
  if (names.length) {
    return { guest: names.join(", "), companions: [] as string[], dossierClient, fromCard: true };
  }
  const guest = dossierClient || (input.fallbackGuest || "").trim();
  const companions = travelers.length
    ? companionNames(travelers, guest)
    : input.fallbackCompanions || [];
  return { guest, companions, dossierClient, fromCard: false };
}

/** Les courriers de cette carte, pas ceux de la première chambre du dossier. */
export function requestsForHotelCard<T extends { booking_item_id: string; kind: string }>(itemId: string, requests: T[]) {
  return HOTEL_DESK_KINDS.map((kind) => requests.find((row) => row.booking_item_id === itemId && row.kind === kind)).filter(
    (row): row is T => Boolean(row)
  );
}

/** Les autres voyageurs nommés. Le titulaire et les « Adulte 1 » n'y sont pas. */
export function companionNames(
  travelers: { first_name: string | null; last_name: string | null }[],
  guest: string
) {
  const lead = guest.trim().toLocaleLowerCase("fr");
  const names: string[] = [];
  for (const row of travelers) {
    if (isPlaceholderTraveler(row.first_name, row.last_name)) continue;
    const name = [row.first_name, row.last_name]
      .map((part) => (part || "").trim())
      .filter(Boolean)
      .join(" ");
    if (!name) continue;
    const key = name.toLocaleLowerCase("fr");
    if (lead && key === lead) continue;
    if (names.some((existing) => existing.toLocaleLowerCase("fr") === key)) continue;
    names.push(name);
  }
  return names;
}

const LETTER_PURPOSE: Record<HotelDeskKind, { fr: string; en: string }> = {
  payment_link: { fr: "Lien de paiement", en: "Payment link" },
  upgrade: { fr: "Accueil", en: "Arrival" },
  precheckin: { fr: "Pré-enregistrement", en: "Pre-check-in" },
  full_credit: { fr: "Note de la maison", en: "House account" },
  transfer: { fr: "Transfert", en: "Transfer" },
  concierge: { fr: "Concierge", en: "Concierge" },
  other: { fr: "Autre demande", en: "Other request" },
  refund: { fr: "Demande de remboursement", en: "Refund request" },
};

/** Le nom, seulement quand une seule adresse est retenue et qu'on le connaît. */
export function hotelLetterAddressee(people: DeskRosterPerson[], selected: string[]) {
  const emails = recipientEmails(selected);
  if (emails.length !== 1) return "";
  const person = people.find((row) => row.email === emails[0]);
  if (!person) return "";
  return [person.firstName, person.lastName].filter(Boolean).join(" ").trim();
}

function rosterName(person: DeskRosterPerson) {
  return [person.firstName, person.lastName].filter(Boolean).join(" ").trim();
}

function isTemplateSalutation(line: string, people: DeskRosterPerson[]) {
  if (line === "Chère équipe," || line === "Dear team,") return true;
  return people.some((person) => {
    const name = rosterName(person);
    return Boolean(name) && (line === `Bonjour ${name},` || line === `Dear ${name},`);
  });
}

/** Prénom signé : le premier mot du nom de l'agent. Jean-Pierre reste entier. */
export function hotelSignatoryName(fullName: string | null | undefined) {
  return greetingGivenName(fullName) || "";
}

function isSignatoryLine(line: string) {
  return /^[\p{L}][\p{L}'’-]*$/u.test(line.trim());
}

/**
 * Texte parti : celui saisi.
 * Resend envoie ce corps tel quel. La signature Gmail du compte n’est pas ajoutée ici,
 * et le prénom au-dessus de Travel Business Agency n’est pas réécrit.
 */
export function hotelOutboundText(text: string, max = 8000) {
  return text.replace(/\r\n/g, "\n").trim().slice(0, max);
}

/** Pose le prénom sur le brouillon, au-dessus de Travel Business Agency. L’envoi ne rappelle pas cette fonction. */
export function signHotelLetter(text: string, fullName: string | null | undefined) {
  const name = hotelSignatoryName(fullName);
  if (!name) return text;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const at = lines.lastIndexOf("Travel Business Agency");
  if (at < 0) return text;
  const previous = (lines[at - 1] || "").trim();
  if (previous === name) return lines.join("\n");
  if (isSignatoryLine(previous)) {
    lines[at - 1] = name;
    return lines.join("\n");
  }
  if (!previous) {
    lines.splice(at, 0, name);
    return lines.join("\n");
  }
  return text;
}

/** La première ligne suit les cases cochées, tant qu'elle est encore celle du modèle. */
export function applyHotelSalutation(body: string, lang: "fr" | "en", people: DeskRosterPerson[], selected: string[]) {
  const lines = body.split("\n");
  const first = lines[0]?.trim() || "";
  if (!isTemplateSalutation(first, people)) return body;
  const next = hotelSalutation(lang, hotelLetterAddressee(people, selected));
  if (first === next) return body;
  lines[0] = next;
  return lines.join("\n");
}

export function hotelDeskDraft(input: HotelDeskDraftInput) {
  const contact = hotelContact(input.item);
  const lang = hotelLanguage(contact.country);
  const hotel = hotelDisplayName(input.item) || input.item.title;
  const checkIn = isoDate(input.item.start_at);
  const checkOut = isoDate(input.item.end_at) || checkIn;
  const stay = `${formatStayDate(checkIn, lang)} – ${formatStayDate(checkOut, lang)}`;
  const ref = input.item.confirmation_ref || input.reference || "—";
  const guest = input.guest.trim() || (lang === "fr" ? "notre client" : "our guest");
  const channel = hotelDeskChannel(input.item);
  const printed = input.printedAmount;
  const amount =
    printed && printed.cents > 0
      ? formatArrivalAmount(printed.cents, printed.currency || input.currency || "EUR")
      : null;
  const nights = nightsBetween(checkIn, checkOut);
  const letter = letterFor({
    ...input,
    lang,
    hotel,
    stay,
    ref,
    guest,
    amount,
    nights,
    addressee: hotelLetterAddressee(deskRoster(contact), hotelDeskRecipients(contact, input.kind)),
    companions: input.companions || [],
    signatory: greetingGivenName(input.signatory) || "",
    refund: input.refund || null,
  });
  const due = input.kind === "refund" || !checkIn ? null : businessDaysBefore(checkIn, 2, new Set(input.holidays));
  return {
    kind: input.kind,
    subject: letter.subject,
    body: ensureHotelMailIdentity(letter.text, { lang, guest: input.guest, ref }),
    recipients: hotelDeskRecipients(contact, input.kind),
    dueOn: due,
    status: (hotelDeskSuggested(input.kind, channel) ? "waiting" : "skipped") as HotelDeskStatus,
    cardChoice: null,
    attachPassports: input.kind === "precheckin",
    lang,
  };
}

function letterFor(input: {
  kind: HotelDeskKind;
  lang: "fr" | "en";
  hotel: string;
  stay: string;
  ref: string;
  guest: string;
  amount: string | null;
  nights: number | null;
  addressee: string;
  companions: string[];
  signatory: string;
  checkIn?: string;
  relance?: boolean;
  refund?: HotelDeskDraftInput["refund"];
  item: CrmBookingItem;
  items: CrmBookingItem[];
}) {
  if (input.kind === "refund") {
    const facts = input.refund;
    if (facts && facts.paidCents > 0) {
      return refundRequestLetter({
        lang: input.lang,
        guest: input.guest,
        hotel: input.hotel,
        confirmation: input.ref,
        checkIn: isoDate(input.item.start_at),
        checkOut: isoDate(input.item.end_at) || isoDate(input.item.start_at),
        cancelledAt: facts.cancelledAt,
        cancellationRef: facts.cancellationRef,
        paidCents: facts.paidCents,
        paidAt: facts.paidAt,
        currency: facts.currency,
        cardLast4: facts.cardLast4,
        transactionRef: facts.transactionRef,
        expectedCents: facts.expectedCents,
        feeCents: facts.feeCents,
        littleEmperors: facts.littleEmperors,
        addressee: input.addressee,
        signatory: input.signatory,
        relance: input.relance,
      });
    }
    return refundPlaceholder(input);
  }
  if (input.kind === "payment_link") {
    return linkRequestMail({
      lang: input.lang,
      hotel: input.hotel,
      reference: input.ref,
      guest: input.guest,
      checkIn: isoDate(input.item.start_at),
      checkOut: isoDate(input.item.end_at) || isoDate(input.item.start_at),
      amount: input.amount,
      relance: input.relance,
      addressee: input.addressee,
      signatory: input.signatory,
      littleEmperors: bookedViaLittleEmperors(input.item),
    });
  }
  return houseLetter(input);
}

function refundPlaceholder(input: {
  lang: "fr" | "en";
  hotel: string;
  ref: string;
  guest: string;
  addressee: string;
  signatory: string;
  relance?: boolean;
  item: CrmBookingItem;
}) {
  const lang = input.lang;
  const frame = hotelMailFrame(lang, input.relance, input.addressee, input.signatory);
  const checkIn = isoDate(input.item.start_at);
  const checkOut = isoDate(input.item.end_at) || checkIn;
  const from = checkIn ? formatStayDate(checkIn, lang) : "";
  const to = checkOut ? formatStayDate(checkOut, lang) : from;
  const guest = input.guest.trim();
  const who =
    lang === "fr"
      ? guest
        ? `${guest}, qui compte parmi nos clients VIP,`
        : "Notre invité, qui compte parmi nos clients VIP,"
      : guest
        ? `${guest}, one of our VIP clients,`
        : "Our guest, one of our VIP clients,";
  const stay =
    lang === "fr"
      ? `${who} avait une réservation à ${input.hotel}${from && to ? `, du ${from} au ${to}` : ""} (confirmation ${input.ref}).`
      : `${who} had a reservation at ${input.hotel}${from && to ? `, from ${from} to ${to}` : ""} (confirmation ${input.ref}).`;
  const ask =
    lang === "fr"
      ? "Pourriez-vous rembourser le montant payé sur la même carte et nous adresser la confirmation du remboursement ou la facture d’avoir ? Nous vous en serions très reconnaissants."
      : "Could you please refund the amount paid to the same card and send us the refund confirmation or the credit note? We would be most grateful.";
  const lines = [...frame.open, "", stay, "", ask, "", ...frame.close];
  const littleEmperors = bookedViaLittleEmperors(input.item);
  return {
    subject: hotelLetterSubject({
      lang,
      label: lang === "fr" ? "Demande de remboursement" : "Refund request",
      guest: input.guest,
      hotel: input.hotel,
      when: from,
      ref: input.ref,
      relance: input.relance,
    }),
    text: littleEmperors ? withRefundMylerPs(lines.join("\n")) : lines.join("\n"),
  };
}

function englishJoin(labels: string[]) {
  if (labels.length <= 1) return labels[0] || "";
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
}

function roomClause(item: CrmBookingItem, lang: "fr" | "en") {
  const rooms = [...new Set(hotelRooms(item).map((row) => row.room).filter(Boolean))];
  if (!rooms.length) return "";
  if (lang === "fr") {
    const bits = rooms.map((room) => (/^chambres?\b/i.test(room) ? room : `chambre ${room}`));
    return `, en ${frenchJoin(bits)}`;
  }
  const bits = rooms.map((room) => (/^rooms?\b/i.test(room) ? room : `${room} room`));
  return bits.length === 1 ? `, in a ${bits[0]}` : `, in the ${englishJoin(bits)}`;
}

function guestArrivalLine(input: {
  lang: "fr" | "en";
  guest: string;
  hotel: string;
  from: string;
  to: string;
  ref: string;
  room: string;
  companions: string[];
}) {
  const guest = showGuestName(input.guest);
  const ref = bookingToken(input.ref);
  const withWhom = input.lang === "fr" ? frenchJoin(input.companions) : englishJoin(input.companions);
  const party = withWhom ? (input.lang === "fr" ? `, avec ${withWhom}` : `, with ${withWhom}`) : "";
  const refBit = ref ? ` (confirmation ${ref})` : "";
  const who =
    input.lang === "fr"
      ? guest
        ? `${guest}, qui compte parmi nos clients VIP,`
        : "Notre invité, qui compte parmi nos clients VIP,"
      : guest
        ? `${guest}, one of our VIP clients,`
        : "Our guest, one of our VIP clients,";
  if (input.lang === "fr") {
    const dates =
      input.from && input.to && input.from !== input.to
        ? `le ${input.from}, jusqu'au ${input.to}`
        : input.from
          ? `le ${input.from}`
          : "";
    return `${who} séjournera à ${input.hotel}${dates ? ` ${dates}` : ""}${refBit}${input.room}${party}.`;
  }
  const dates =
    input.from && input.to && input.from !== input.to
      ? `on ${input.from}, until ${input.to}`
      : input.from
        ? `on ${input.from}`
        : "";
  return `${who} will be staying at ${input.hotel}${dates ? ` ${dates}` : ""}${refBit}${input.room}${party}.`;
}

function flightMoment(item: CrmBookingItem, which: "start" | "end", lang: "fr" | "en") {
  const iso = which === "end" ? item.end_at : item.start_at;
  const day = isoDate(iso);
  const clock = itemClock(iso);
  const date = day ? formatStayDate(day, lang) : "";
  if (!date && !clock) return "";
  if (!clock) return date;
  return lang === "fr" ? `${date} à ${clock}` : `${date} at ${clock}`;
}

/** Heure d'arrivée seulement si le vol la porte. Jamais l'heure de décollage à la place. */
function describeFlight(item: CrmBookingItem | undefined, lang: "fr" | "en", role: "arrival" | "departure") {
  if (!item) return "";
  const number = detail(item, "flight_number");
  const place = role === "arrival" ? detail(item, "to") : detail(item, "from");
  const when = flightMoment(item, role === "arrival" ? "end" : "start", lang);
  const bits = [number, place, when].filter(Boolean);
  if (!bits.length) return "";
  if (lang === "fr") return `${role === "arrival" ? "Vol d'arrivée" : "Vol de départ"} : ${bits.join(", ")}.`;
  return `${role === "arrival" ? "Arrival flight" : "Departure flight"}: ${bits.join(", ")}.`;
}

function confirmedAttentions(item: CrmBookingItem, lang: "fr" | "en") {
  const lines = detailList(item, "included").slice(0, 8);
  if (!lines.length) return "";
  return lang === "fr" ? `Les attentions déjà confirmées : ${lines.join(" · ")}.` : `Already confirmed: ${lines.join(" · ")}.`;
}

function houseLetter(input: {
  kind: HotelDeskKind;
  lang: "fr" | "en";
  hotel: string;
  ref: string;
  guest: string;
  nights: number | null;
  addressee: string;
  companions: string[];
  signatory: string;
  relance?: boolean;
  item: CrmBookingItem;
  items: CrmBookingItem[];
}) {
  const lang = input.lang;
  const frame = hotelMailFrame(lang, input.relance, input.addressee, input.signatory);
  const checkIn = isoDate(input.item.start_at);
  const checkOut = isoDate(input.item.end_at) || checkIn;
  const from = checkIn ? formatStayDate(checkIn, lang) : "";
  const to = checkOut ? formatStayDate(checkOut, lang) : from;
  const flights = stayFlights(input.items, input.item);
  const arrival = guestArrivalLine({
    lang,
    guest: input.guest,
    hotel: input.hotel,
    from,
    to,
    ref: input.ref,
    room: roomClause(input.item, lang),
    companions: input.companions,
  });
  const lines = [...frame.open, "", arrival];
  const inbound = describeFlight(flights.arrival, lang, "arrival");
  if (input.kind !== "transfer" && inbound) lines.push(inbound);
  lines.push("");
  if (input.kind === "upgrade") {
    lines.push(welcomeRequest(lang));
    const known = confirmedAttentions(input.item, lang);
    if (known) lines.push("", known);
  } else if (input.kind === "precheckin") {
    lines.push(
      lang === "fr"
        ? "Si l'enregistrement pouvait être préparé à l'avance, afin que la chambre soit prête dès l'arrivée, ce serait une grande attention."
        : "If the registration could be prepared ahead of time, so the room may be ready upon arrival, it would be a great kindness."
    );
    lines.push("", lang === "fr" ? "Vous trouverez les documents d'identité en pièce jointe." : "You will find the identity documents attached.");
  } else if (input.kind === "full_credit") {
    const total =
      input.nights != null
        ? lang === "fr"
          ? `, soit ${formatArrivalAmount(input.nights * FULL_CREDIT_NIGHT_CENTS, "EUR")} pour ${input.nights} nuit${input.nights > 1 ? "s" : ""}`
          : `, ${formatArrivalAmount(input.nights * FULL_CREDIT_NIGHT_CENTS, "EUR")} for ${input.nights} night${input.nights > 1 ? "s" : ""}`
        : "";
    lines.push(lang === "fr" ? "Le séjour est déjà réglé par l'agence." : "The stay has already been settled by the agency.");
    lines.push(
      "",
      lang === "fr"
        ? `Si la maison pouvait prendre en charge les notes (restaurant, spa), à hauteur de 500 € par nuit${total}, nous vous en serions très reconnaissants. Un lien de paiement brut ou une pré-autorisation à ce plafond nous irait parfaitement. Il ne serait pas nécessaire d'encaisser la chambre une seconde fois.`
        : `If the house could look after the charges for dining and the spa, at 500 EUR per night${total}, we would be most grateful. A gross payment link or a pre-authorisation for this amount would suit us very well. There would be no need to charge the room a second time.`
    );
  } else if (input.kind === "transfer") {
    lines.push(
      lang === "fr"
        ? "Si la maison pouvait organiser le transfert, nous vous en serions très reconnaissants."
        : "If the house could arrange the transfer, we would be most grateful."
    );
    const outbound = describeFlight(flights.departure, lang, "departure");
    if (inbound || outbound) lines.push("");
    if (inbound) lines.push(inbound);
    if (outbound) lines.push(outbound);
  } else if (input.kind === "other") {
    lines.push(
      lang === "fr"
        ? "Si la maison pouvait donner suite à la demande suivante, nous vous en serions très reconnaissants."
        : "If the house could see to the following request, we would be most grateful."
    );
    lines.push("", "…");
  } else {
    lines.push(
      lang === "fr" ? "Nous nous permettons de vous demander :" : "We would be grateful for your help with the following:",
      "…"
    );
  }
  lines.push("", ...frame.close);
  return {
    subject: hotelLetterSubject({
      lang,
      label: LETTER_PURPOSE[input.kind][lang],
      guest: input.guest,
      hotel: input.hotel,
      when: from,
      ref: input.ref,
      relance: input.relance,
    }),
    text: lines.join("\n"),
  };
}

/** Un fil déjà relu dans ce délai n’est pas réécrit : le même identifiant ne part plus en PATCH à chaque passage. */
export const THREAD_STAMP_WINDOW_MS = 15 * 60 * 1000;

export function threadStampDue(
  syncedAt: string | null | undefined,
  nowMs: number,
  windowMs = THREAD_STAMP_WINDOW_MS
) {
  if (!syncedAt) return true;
  const at = Date.parse(syncedAt);
  if (!Number.isFinite(at)) return true;
  return nowMs - at >= windowMs;
}

function replyTime(value: string | null | undefined) {
  if (!value) return "";
  const at = Date.parse(value);
  return Number.isFinite(at) ? String(at) : value;
}

/** Vrai quand le courrier porte déjà la réponse qu’on s’apprêtait à réécrire. */
export function sameStoredReply(
  current: {
    status?: string | null;
    replied_at?: string | null;
    reply_from?: string | null;
    reply_subject?: string | null;
    reply_body?: string | null;
    reply_message_id?: string | null;
  },
  next: {
    status?: string | null;
    replied_at?: string | null;
    reply_from?: string | null;
    reply_subject?: string | null;
    reply_body?: string | null;
    reply_message_id?: string | null;
  }
) {
  const text = (value: string | null | undefined) => value || "";
  const statusSame = next.status === undefined || (current.status || "") === (next.status || "");
  return (
    statusSame &&
    replyTime(current.replied_at) === replyTime(next.replied_at) &&
    text(current.reply_from) === text(next.reply_from) &&
    text(current.reply_subject) === text(next.reply_subject) &&
    text(current.reply_body) === text(next.reply_body) &&
    text(current.reply_message_id) === text(next.reply_message_id)
  );
}

const LOCKED: HotelDeskStatus[] = ["draft", "sent", "follow_up", "replied", "skipped"];

export function keepAgencyDraft<T extends { edited: boolean; status: HotelDeskStatus; subject: string; body: string; recipients: string[] }>(
  existing: T,
  fresh: { subject: string; body: string; recipients: string[] }
) {
  if (existing.edited || LOCKED.includes(existing.status)) {
    return {
      subject: existing.subject,
      body: existing.body,
      recipients: existing.recipients.length ? existing.recipients : fresh.recipients,
    };
  }
  return fresh;
}

export function deskNeedsAttention(row: Pick<CrmHotelRequest, "status" | "due_on">, parisToday: string) {
  if (row.status === "due" || row.status === "follow_up") return true;
  if (row.status === "waiting" || row.status === "draft") return Boolean(row.due_on && parisToday >= row.due_on);
  return false;
}

/** Envoyé, explicitement inutile, ou encore ouvert. Rien d'autre. */
export type HotelLetterMark = "open" | "sent" | "unneeded";

export function hotelLetterMark(status: HotelDeskStatus): HotelLetterMark {
  if (status === "skipped") return "unneeded";
  if (status === "sent" || status === "follow_up" || status === "replied") return "sent";
  return "open";
}

export function hotelLetterCaption(status: HotelDeskStatus, missingPaymentLink = false) {
  if (status === "skipped") return "Pas besoin";
  if (status === "replied" && missingPaymentLink) return PAYMENT_LINK_MISSING;
  if (status === "replied") return "Répondu";
  if (status === "follow_up") return "Envoyé · à relancer";
  if (status === "sent") return "Envoyé";
  return "À faire";
}

export type HotelChecklistLine = {
  kind: HotelDeskKind;
  title: string;
  mark: HotelLetterMark;
  caption: string;
};

function frenchJoin(labels: string[]) {
  if (labels.length <= 1) return labels[0] || "";
  if (labels.length === 2) return `${labels[0]} et ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")} et ${labels[labels.length - 1]}`;
}

type PaymentLinkHint = {
  requestId?: string | null;
  direction: string;
  link: string | null;
  body: string;
  countsAsReply?: boolean;
};

function paymentLinkMissingFor(
  request: { id?: string; kind: string; status: string; reply_body?: string | null },
  hints?: PaymentLinkHint[]
) {
  if (!hints || request.kind !== "payment_link" || request.status !== "replied") return false;
  const tied = hints.filter((hint) => hint.requestId && hint.requestId === request.id && hint.direction === "in" && hint.countsAsReply !== false);
  if (tied.some((hint) => (hint.link || "").trim() || hotelReplyLink(hint.body || ""))) return false;
  if (tied.length) return true;
  return !hotelReplyLink(request.reply_body || "");
}

/** Les courriers attendus d'un hôtel, dans l'ordre du bureau. */
export function hotelStayChecklist(
  itemId: string,
  requests: (Pick<CrmHotelRequest, "booking_item_id" | "kind" | "status"> & { id?: string; reply_body?: string | null })[],
  hints?: PaymentLinkHint[]
) {
  const mine = requests.filter((row) => row.booking_item_id === itemId);
  const lines: HotelChecklistLine[] = HOTEL_DESK_KINDS.flatMap((kind) => {
    const row = mine.find((item) => item.kind === kind);
    if (!row) return [];
    const missing = paymentLinkMissingFor(row, hints);
    return [
      {
        kind,
        title: HOTEL_DESK_LABELS[kind],
        mark: hotelLetterMark(row.status),
        caption: hotelLetterCaption(row.status, missing),
      },
    ];
  });
  const openTitles = lines.filter((line) => line.mark === "open").map((line) => line.title);
  const relanceTitles = lines.filter((line) => line.caption.includes("relancer")).map((line) => line.title);
  const missingLink = lines.some((line) => line.caption === PAYMENT_LINK_MISSING);
  const summary = !lines.length
    ? ""
    : openTitles.length
      ? `Il reste ${frenchJoin(openTitles)}`
      : relanceTitles.length
        ? `À relancer : ${frenchJoin(relanceTitles)}`
        : missingLink
          ? PAYMENT_LINK_MISSING
          : "Courriers réglés";
  return {
    lines,
    openTitles,
    relanceTitles,
    complete: lines.length > 0 && openTitles.length === 0,
    attention: missingLink,
    summary,
  };
}

/** Ce qui reste ouvert sur le séjour, hôtel par hôtel. */
export function hotelTripChecklist(requests: Pick<CrmHotelRequest, "booking_item_id" | "kind" | "status">[]) {
  const ids = [...new Set(requests.map((row) => row.booking_item_id))];
  const stays = ids
    .map((itemId) => ({ itemId, ...hotelStayChecklist(itemId, requests) }))
    .filter((stay) => stay.lines.length > 0);
  const openStays = stays.filter((stay) => !stay.complete);
  const openCount = openStays.reduce((count, stay) => count + stay.openTitles.length, 0);
  return { stays, openStays, openCount };
}

export function nextDeskMark(input: {
  status: HotelDeskStatus;
  dueOn: string | null;
  parisToday: string;
  sentAtMs: number | null;
  followUpCount: number;
  lastFollowUpAtMs: number | null;
  nowMs: number;
  holidays: string[];
}): HotelDeskStatus | null {
  if (input.status === "skipped" || input.status === "replied") return null;
  if ((input.status === "waiting" || input.status === "draft") && input.dueOn && input.parisToday >= input.dueOn) {
    return input.status === "draft" ? null : "due";
  }
  if (input.status !== "sent" && input.status !== "follow_up") return null;
  if (input.sentAtMs == null) return null;
  if (input.followUpCount <= 0) {
    if (input.nowMs >= input.sentAtMs + FOUR_HOURS_MS && input.status === "sent") return "follow_up";
    return null;
  }
  if (input.followUpCount === 1 && input.status === "sent") {
    const from = parisIsoDate(new Date(input.lastFollowUpAtMs ?? input.sentAtMs));
    if (input.parisToday >= nextBusinessDay(from, new Set(input.holidays))) return "follow_up";
  }
  if (input.followUpCount >= 2 && input.status === "sent" && input.nowMs >= input.sentAtMs + FOUR_HOURS_MS) {
    return "follow_up";
  }
  return null;
}

export function replyMatchesHotel(input: {
  from: string;
  receivedAtMs: number;
  sentAtMs: number;
  hotelEmails: string[];
}) {
  if (!(input.receivedAtMs >= input.sentAtMs)) return false;
  const from = emailAddress(input.from);
  return input.hotelEmails.map((email) => emailAddress(email)).includes(from);
}

/**
 * Pré-check-in : la carte en garantie ne part que si on le demande.
 * `carte_garantie` false l’emporte. Sans le booléen, `carte` pliant ou client l’active encore.
 * Rien des deux : pas de lien.
 */
export function precheckCardChoice(input: {
  carteGarantie?: boolean | null;
  carte?: "pliant" | "client" | null;
}): "pliant" | null {
  if (input.carteGarantie === false) return null;
  if (input.carteGarantie === true) return "pliant";
  if (input.carte === "pliant" || input.carte === "client") return "pliant";
  return null;
}

/** Détail de la carte hôtel. Absent : la case reste décochée, même si un ancien courrier forçait la carte. */
export const PRECHECK_GUARANTEE_KEY = "precheck_carte_garantie";

export function precheckGuaranteeStored(details: unknown) {
  if (!details || typeof details !== "object" || Array.isArray(details)) return false;
  return (details as Record<string, unknown>)[PRECHECK_GUARANTEE_KEY] === true;
}

const CARD_LINK_PARAGRAPH =
  /lien s[eé]curis[eé]|secure link|carte d[’']enregistrement|check-in card|the guest[’']s card|num[eé]ro de carte n[’']est jamais|card numbers are never/i;

/** Retire le paragraphe du lien carte. Les passeports et le reste du courrier restent. */
export function withoutCardLinkParagraph(body: string) {
  return body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .filter((block) => block.trim() && !CARD_LINK_PARAGRAPH.test(block))
    .join("\n\n")
    .trim();
}

export function outboundHotelLetter(body: string, note: string) {
  const extra = note.trim();
  if (!extra) return body.trim();
  return `${body.trim()}\n\n${extra}`;
}

export function cleanRecipients(values: string[]) {
  return [...new Set(values.map((value) => emailAddress(value)).filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))];
}

/** Adresses qui partiraient sans choix. La fiche n’en fait pas une liste : seul le formulaire d’envoi les montre. */
export function knownHotelRecipients(
  item: CrmBookingItem,
  requests: Pick<CrmHotelRequest, "booking_item_id" | "recipients">[]
) {
  const listed = cleanRecipients(
    requests.filter((row) => row.booking_item_id === item.id).flatMap((row) => row.recipients || [])
  );
  if (listed.length) return listed;
  return hotelDeskRecipients(hotelContact(item), "concierge");
}

/** Contacts proposés à l’envoi : le bureau, plus toute adresse déjà utilisée pour ce séjour. */
export function hotelSendPeople(
  item: CrmBookingItem,
  requests: Pick<CrmHotelRequest, "booking_item_id" | "recipients">[],
  messages: Pick<CrmHotelMessage, "booking_item_id" | "recipients">[] = []
) {
  const byEmail = new Map<string, DeskRosterPerson>();
  for (const person of deskRoster(hotelContact(item))) byEmail.set(person.email, person);
  const extras = cleanRecipients([
    ...requests.filter((row) => row.booking_item_id === item.id).flatMap((row) => row.recipients || []),
    ...messages.filter((row) => row.booking_item_id === item.id).flatMap((row) => row.recipients || []),
  ]);
  for (const email of extras) {
    if (!byEmail.has(email)) byEmail.set(email, { email, firstName: "", lastName: "", role: "" });
  }
  return [...byEmail.values()];
}

/** Cases cochées au départ : les adresses qui partiraient aujourd’hui. Les autres contacts restent visibles. */
export function hotelSendDefaults(
  item: CrmBookingItem,
  requests: Pick<CrmHotelRequest, "booking_item_id" | "recipients">[],
  messages: Pick<CrmHotelMessage, "booking_item_id" | "recipients">[] = []
) {
  const people = hotelSendPeople(item, requests, messages);
  const known = new Set(knownHotelRecipients(item, requests));
  const checked = people.filter((person) => known.has(person.email)).map((person) => person.email);
  return checked.length ? checked : people.map((person) => person.email);
}

/** Prénom et nom, jamais le repli « notre client ». */
export function showGuestName(guest: string | null | undefined) {
  const value = (guest || "").trim();
  if (!value || /^(notre client|our guest)$/i.test(value)) return "";
  return value;
}

/** Numéro de confirmation hôtel, sinon la référence du dossier. Un tiret vide ne compte pas. */
export function bookingToken(ref: string | null | undefined) {
  const value = (ref || "").trim();
  if (!value || value === "—") return "";
  return value;
}

/** Lignes à poser sur un message libre : voyageur, puis réservation. */
export function hotelIdentitySeed(input: { lang: "fr" | "en"; guest: string; ref: string }) {
  const lines = missingIdentityLines("", input);
  if (!lines.length) return "";
  return `${lines.join("\n")}\n\n`;
}

/**
 * Chaque envoi porte le prénom, le nom et le numéro de réservation.
 * Une relance qui les a déjà ne les répète pas. La ligne se glisse avant la signature.
 */
export function ensureHotelMailIdentity(text: string, input: { lang: "fr" | "en"; guest: string; ref: string }) {
  const lines = missingIdentityLines(text, input);
  if (!lines.length) return text.trim();
  const block = lines.join("\n");
  const markers = input.lang === "fr" ? ["Avec nos remerciements,", "Bien à vous,"] : ["With our thanks,", "Best regards,"];
  const idx = markers.reduce((at, marker) => Math.max(at, text.lastIndexOf(marker)), -1);
  if (idx >= 0) return `${text.slice(0, idx).trimEnd()}\n\n${block}\n\n${text.slice(idx).trimEnd()}`;
  return `${text.trimEnd()}\n\n${block}`;
}

function sameGuestLabel(left: string, right: string) {
  return left.localeCompare(right, "fr", { sensitivity: "accent" }) === 0;
}

function leadingGuestLength(subject: string, name: string) {
  const prefix = `${name} — `;
  if (subject.slice(0, prefix.length).localeCompare(prefix, "fr", { sensitivity: "accent" }) !== 0) return 0;
  return prefix.length;
}

/** Objet d’un message libre. Un « Re: » reste tel quel, pour garder le fil. */
export function ensureHotelMailSubject(subject: string, input: { guest: string; ref: string }) {
  let next = subject.trim();
  if (/^(re|fw|fwd|tr)\s*:/i.test(next)) return next.slice(0, 300);
  const guest = showGuestName(input.guest);
  const ref = bookingToken(input.ref);
  if (ref && !next.includes(ref)) next = next ? `${next} — ${ref}` : ref;
  if (guest && !next.toLocaleLowerCase("fr").includes(guest.toLocaleLowerCase("fr"))) next = next ? `${guest} — ${next}` : guest;
  return next.slice(0, 300);
}

/**
 * L’objet cite les voyageurs de la carte.
 * Un client du dossier qui n’est pas sur la chambre est retiré du début.
 * Un « Re: » reste tel quel, pour garder le fil.
 */
export function alignHotelMailSubject(subject: string, input: { guest: string; ref: string; foreign?: string }) {
  let next = subject.replace(/\s+/g, " ").trim();
  if (/^(re|fw|fwd|tr)\s*:/i.test(next)) return next.slice(0, 300);
  const guest = showGuestName(input.guest);
  const foreign = showGuestName(input.foreign);
  if (foreign && guest && !sameGuestLabel(foreign, guest)) {
    let cut = leadingGuestLength(next, foreign);
    while (cut > 0) {
      next = next.slice(cut).trim();
      cut = leadingGuestLength(next, foreign);
    }
  }
  if (guest) {
    const parts = guest.split(",").map((part) => part.trim()).filter(Boolean);
    const lead = parts[0] || "";
    const covered = next.toLocaleLowerCase("fr").includes(guest.toLocaleLowerCase("fr"));
    if (parts.length > 1 && lead && !covered && leadingGuestLength(next, lead) > 0) {
      const rest = next.slice(lead.length).replace(/^\s*—\s*/, "");
      next = rest ? `${guest} — ${rest}` : guest;
    }
  }
  return ensureHotelMailSubject(next, { guest, ref: input.ref });
}

/**
 * Brouillon non modifié : le texte de la carte.
 * Brouillon déjà écrit : le corps reste, l’objet reprend les voyageurs de la carte.
 */
export function hotelMailShownLetter(input: {
  edited: boolean;
  storedSubject: string;
  storedBody: string;
  composedSubject: string;
  composedBody: string;
  guest: string;
  ref: string;
  foreign?: string;
}) {
  if (!input.edited) return { objet: input.composedSubject, corps: input.composedBody };
  return {
    objet: alignHotelMailSubject(input.storedSubject || input.composedSubject, {
      guest: input.guest,
      ref: input.ref,
      foreign: input.foreign,
    }),
    corps: input.storedBody || input.composedBody,
  };
}

function missingIdentityLines(text: string, input: { lang: "fr" | "en"; guest: string; ref: string }) {
  const guest = showGuestName(input.guest);
  const ref = bookingToken(input.ref);
  const hay = text.toLocaleLowerCase("fr");
  const lines: string[] = [];
  if (guest && !hay.includes(guest.toLocaleLowerCase("fr"))) {
    lines.push(input.lang === "fr" ? `Voyageur : ${guest}.` : `Guest: ${guest}.`);
  }
  if (ref && !text.includes(ref)) {
    lines.push(input.lang === "fr" ? `Réservation : ${ref}.` : `Reservation: ${ref}.`);
  }
  return lines;
}

/** Hôtel, ville, dates, voyageur et confirmation : le contexte du message. */
export function hotelStayContext(item: CrmBookingItem, extra?: { guest?: string; reference?: string }) {
  const hotel = hotelDisplayName(item) || "Hôtel";
  const city = hotelCityLine(item);
  const checkIn = isoDate(item.start_at);
  const checkOut = isoDate(item.end_at);
  const stay =
    checkIn && checkOut && checkOut !== checkIn
      ? `${formatStayDate(checkIn, "fr")} – ${formatStayDate(checkOut, "fr")}`
      : checkIn
        ? formatStayDate(checkIn, "fr")
        : "";
  const ref = bookingToken(item.confirmation_ref) || bookingToken(extra?.reference);
  const guest = showGuestName(extra?.guest);
  return {
    hotel,
    subtitle: [city, stay, ref ? `confirmation ${ref}` : ""].filter(Boolean).join(" · "),
    subject: [guest, hotel, ref, stay].filter(Boolean).join(" — "),
  };
}

export type HotelThreadRelance = {
  requestId: string | null;
  messageId: string | null;
  /** Envois après le premier, déjà partis. */
  followUps: number;
  /** Dernier envoi sans réponse depuis 48 h. */
  unanswered: boolean;
};

/** Cible d’une réponse. Les adresses restent hors du fil affiché. */
export type HotelThreadReply = {
  threadId: string | null;
  requestId: string | null;
  messageId: string | null;
  pieceId: string | null;
};

export type HotelThreadTurn = {
  id: string;
  at: string;
  direction: "out" | "in";
  speaker: string;
  label: string;
  subject: string;
  body: string;
  link: string | null;
  /** Dernier envoi du fil encore sans réponse. Absent sur les autres tours. */
  relance: HotelThreadRelance | null;
  /** Message reçu : on peut répondre à celui-ci. */
  reply: HotelThreadReply | null;
};

export type HotelMailPiece = {
  id: string;
  subject?: string | null;
  from_email?: string | null;
  received_at?: string | null;
  body_text?: string | null;
  extract?: unknown;
  warnings?: { file?: string | null; message?: string | null }[] | null;
};

type PieceHotel = {
  kind?: string;
  title?: string | null;
  confirmation_ref?: string | null;
  details?: { hotel_name?: string | null } | null;
};

function foldHotel(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/milano/g, "milan")
    .replace(/\bhotel\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function hotelNamesMatch(left: string, right: string) {
  if (!left || !right) return false;
  if (left === right) return true;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  return short.length >= 8 && long.includes(short);
}

function pieceHotels(mail: HotelMailPiece): PieceHotel[] {
  const extract =
    mail.extract && typeof mail.extract === "object" ? (mail.extract as { items?: PieceHotel[] }) : null;
  return (extract?.items || []).filter((item) => item?.kind === "hotel");
}

function pieceDismissed(mail: HotelMailPiece) {
  return (mail.warnings || []).some((warning) => warning?.file === "staff" && warning?.message === "écarté");
}

/** Un mail déjà dans les pièces de cet hôtel. Un billet d'avion n'entre pas dans le fil. */
export function hotelMailPieceMatches(item: CrmBookingItem, mail: HotelMailPiece) {
  if (!mail.id || pieceDismissed(mail) || isAgencyMailbox(mail.from_email || "")) return false;
  const hotels = pieceHotels(mail);
  if (!hotels.length) return false;
  const name = foldHotel(hotelDisplayName(item));
  const ref = foldHotel(item.confirmation_ref || "");
  return hotels.some((hotel) => {
    const pieceRef = foldHotel(hotel.confirmation_ref || "");
    if (ref && pieceRef && ref === pieceRef) return true;
    return hotelNamesMatch(name, foldHotel(hotel.details?.hotel_name || hotel.title || ""));
  });
}

function replyText(body: string) {
  const cleaned = hotelReplyForDesk(body);
  return cleaned || "L'hôtel a répondu.";
}

function sameExchange(
  mail: HotelMailPiece,
  replies: { reply_message_id: string | null; reply_subject: string; reply_body: string }[]
) {
  const body = hotelReplyForDesk(mail.body_text || "");
  const key = hotelMailSubjectKey(mail.subject || "");
  return replies.some((reply) => {
    if (reply.reply_message_id && reply.reply_message_id === mail.id) return true;
    if (!reply.reply_body.trim()) return false;
    if (key && hotelMailSubjectKey(reply.reply_subject) === key) return true;
    return Boolean(body) && hotelReplyForDesk(reply.reply_body) === body;
  });
}

function turnAt(value: string | null) {
  if (!value) return "";
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

type DraftTurn = HotelThreadTurn & {
  subjectKey: string;
  source: "crm" | "gmail" | "letter" | "note";
  countsAsReply: boolean;
  requestId: string | null;
  messageId: string | null;
  recipients: string[];
  threadRowId: string | null;
};

function draftTurn(
  turn: Omit<DraftTurn, "relance" | "reply" | "countsAsReply" | "requestId" | "messageId" | "recipients" | "threadRowId"> &
    Partial<Pick<DraftTurn, "countsAsReply" | "requestId" | "messageId" | "recipients" | "threadRowId">>
): DraftTurn {
  return {
    relance: null,
    reply: null,
    countsAsReply: false,
    requestId: null,
    messageId: null,
    recipients: [],
    threadRowId: null,
    ...turn,
  };
}

function publicReply(turn: DraftTurn): HotelThreadReply | null {
  if (turn.direction !== "in") return null;
  return {
    threadId: turn.threadRowId,
    requestId: turn.requestId,
    messageId: turn.messageId,
    pieceId: null,
  };
}

const FOLD_WINDOW_MS = 24 * 60 * 60 * 1000;

function bodyPrefix(body: string) {
  return body.replace(/\s+/g, " ").trim().slice(0, 80).toLocaleLowerCase("fr");
}

/** La copie Gmail d'un envoi CRM remplace le tour local. */
function foldGmailCopies(turns: DraftTurn[]) {
  const gmailOut = turns.filter((turn) => turn.source === "gmail" && turn.direction === "out");
  const used = new Set<string>();
  const hidden = new Set<string>();
  for (const turn of turns) {
    if (turn.direction !== "out" || turn.source === "gmail") continue;
    const at = Date.parse(turn.at);
    const prefix = bodyPrefix(turn.body);
    let best: DraftTurn | null = null;
    let bestGap = Number.POSITIVE_INFINITY;
    for (const copy of gmailOut) {
      if (used.has(copy.id) || copy.subjectKey !== turn.subjectKey) continue;
      const gap = Math.abs(Date.parse(copy.at) - at);
      const sameBody = prefix.length >= 20 && bodyPrefix(copy.body) === prefix;
      if (!sameBody && !(Number.isFinite(at) && gap <= FOLD_WINDOW_MS)) continue;
      if (gap < bestGap) {
        best = copy;
        bestGap = Number.isFinite(gap) ? gap : 0;
      }
    }
    if (!best) continue;
    if (!best.recipients.length && turn.recipients.length) best.recipients = turn.recipients;
    if (!best.requestId && turn.requestId) best.requestId = turn.requestId;
    if (!best.messageId && turn.messageId) best.messageId = turn.messageId;
    used.add(best.id);
    hidden.add(turn.id);
  }
  return turns.filter((turn) => !hidden.has(turn.id));
}

function subjectKeysOf(row: { subject: string; sent_subjects?: string[] | null }) {
  const listed = (row.sent_subjects || []).map((subject) => hotelMailSubjectKey(subject)).filter(Boolean);
  if (listed.length) return new Set(listed);
  const current = hotelMailSubjectKey(row.subject);
  return new Set(current ? [current] : []);
}

function sortTurns(turns: HotelThreadTurn[]) {
  return turns.sort((a, b) => {
    const time = a.at.localeCompare(b.at);
    if (time) return time;
    if (a.direction !== b.direction) return a.direction === "out" ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Fil d'un hôtel : courriers partis, réponses, messages libres, confirmations déjà dans les pièces.
 * L'interlocuteur affiché est l'agence ou le nom de l'hôtel.
 */
export function hotelThread(input: {
  item: CrmBookingItem;
  requests: CrmHotelRequest[];
  messages: CrmHotelMessage[];
  attached: HotelMailPiece[];
  thread?: CrmHotelThreadMessage[];
  nowMs?: number;
}): HotelThreadTurn[] {
  const context = hotelStayContext(input.item);
  const drafts: DraftTurn[] = [];
  const replies: { reply_message_id: string | null; reply_subject: string; reply_body: string }[] = [];
  const letters = input.requests.filter((row) => row.booking_item_id === input.item.id);
  const notes = input.messages.filter((row) => row.booking_item_id === input.item.id);
  const thread = (input.thread || []).filter((row) => row.booking_item_id === input.item.id);
  const threadKeys = new Set(thread.map((row) => row.subject_key));
  const crmOutRequests = new Set(
    thread.filter((row) => row.source === "crm" && row.direction === "out" && row.request_id).map((row) => row.request_id)
  );
  const crmOutMessages = new Set(
    thread.filter((row) => row.source === "crm" && row.direction === "out" && row.message_id).map((row) => row.message_id)
  );

  function covered(row: { subject: string; sent_subjects?: string[] | null }) {
    for (const key of subjectKeysOf(row)) if (threadKeys.has(key)) return true;
    return false;
  }

  for (const row of letters) {
    if (row.sent_at && !crmOutRequests.has(row.id)) {
      const label =
        row.follow_up_count > 0 ? `Relance · ${HOTEL_DESK_LABELS[row.kind]}` : HOTEL_DESK_LABELS[row.kind];
      drafts.push(
        draftTurn({
          id: `out:${row.id}`,
          at: turnAt(row.sent_at),
          direction: "out",
          speaker: "L'agence",
          label,
          subject: row.subject,
          body: row.body.trim(),
          link: null,
          subjectKey: hotelMailSubjectKey(row.subject),
          source: "letter",
          requestId: row.id,
          recipients: row.recipients || [],
        })
      );
    }
    if ((row.reply_body.trim() || row.replied_at) && !covered(row)) {
      const body = replyText(row.reply_body);
      replies.push(row);
      drafts.push(
        draftTurn({
          id: `in:${row.id}`,
          at: turnAt(row.replied_at || row.sent_at),
          direction: "in",
          speaker: context.hotel,
          label: paymentReplyLabel({ kind: row.kind, replied: true, link: hotelReplyLink(body) }) || "Réponse",
          subject: row.reply_subject,
          body,
          link: hotelReplyLink(body),
          subjectKey: hotelMailSubjectKey(row.reply_subject || row.subject),
          source: "letter",
          countsAsReply: true,
          requestId: row.id,
        })
      );
    }
  }

  for (const row of notes) {
    if (row.sent_at && !crmOutMessages.has(row.id)) {
      drafts.push(
        draftTurn({
          id: `out:${row.id}`,
          at: turnAt(row.sent_at),
          direction: "out",
          speaker: "L'agence",
          label: "Message",
          subject: row.subject,
          body: row.body.trim(),
          link: null,
          subjectKey: hotelMailSubjectKey(row.subject),
          source: "note",
          messageId: row.id,
          recipients: row.recipients || [],
        })
      );
    }
    if ((row.reply_body.trim() || row.replied_at) && !covered(row)) {
      const body = replyText(row.reply_body);
      replies.push(row);
      drafts.push(
        draftTurn({
          id: `in:${row.id}`,
          at: turnAt(row.replied_at || row.sent_at),
          direction: "in",
          speaker: context.hotel,
          label: "Réponse",
          subject: row.reply_subject,
          body,
          link: hotelReplyLink(body),
          subjectKey: hotelMailSubjectKey(row.reply_subject || row.subject),
          source: "note",
          countsAsReply: true,
          messageId: row.id,
        })
      );
    }
  }

  const letterById = new Map(letters.map((row) => [row.id, row]));
  const noteById = new Map(notes.map((row) => [row.id, row]));
  for (const row of thread) {
    const letter = row.request_id ? letterById.get(row.request_id) : undefined;
    const note = row.message_id ? noteById.get(row.message_id) : undefined;
    const outs = thread
      .filter((turn) => turn.direction === "out" && turn.request_id && turn.request_id === row.request_id)
      .sort((a, b) => a.received_at.localeCompare(b.received_at));
    const letterLabel = letter ? HOTEL_DESK_LABELS[letter.kind] : "Message";
    const firstAt = Date.parse(outs[0]?.received_at || row.received_at);
    const laterSend = row.direction === "out" && Date.parse(row.received_at) - firstAt > 4 * 60 * 60 * 1000;
    const replyLink = (row.link || "").trim() || hotelReplyLink(row.body);
    const label =
      row.direction === "in"
        ? row.counts_as_reply
          ? paymentReplyLabel({ kind: letter?.kind || "", replied: true, link: replyLink }) || "Réponse"
          : "Absence"
        : letter && laterSend
          ? `Relance · ${letterLabel}`
          : letterLabel;
    if (row.direction === "in") {
      replies.push({
        reply_message_id: row.gmail_message_id,
        reply_subject: row.subject,
        reply_body: row.body,
      });
    }
    drafts.push(
      draftTurn({
        id: `thread:${row.id}`,
        at: turnAt(row.received_at),
        direction: row.direction,
        speaker: row.direction === "out" ? "L'agence" : context.hotel,
        label,
        subject: row.subject,
        body: row.body.trim() || (row.direction === "in" ? "L'hôtel a répondu." : ""),
        link: row.link,
        subjectKey: row.subject_key,
        source: row.source,
        countsAsReply: row.direction === "in" && row.counts_as_reply,
        requestId: row.request_id,
        messageId: row.message_id,
        recipients: letter?.recipients || note?.recipients || [],
        threadRowId: row.id,
      })
    );
  }

  const visible = foldGmailCopies(drafts);
  const marks = followUpMarks(visible, input.nowMs ?? Date.now());
  const folded: HotelThreadTurn[] = visible.map((turn) => {
    const mark = marks.get(turn.id);
    return {
      id: turn.id,
      at: turn.at,
      direction: turn.direction,
      speaker: turn.speaker,
      label: turn.label,
      subject: turn.subject,
      body: turn.body,
      link: turn.link,
      relance: mark
        ? {
            requestId: turn.requestId,
            messageId: turn.messageId,
            followUps: Math.max(mark.followUps, letterById.get(turn.requestId || "")?.follow_up_count || 0),
            unanswered: mark.unanswered,
          }
        : null,
      reply: publicReply(turn),
    };
  });

  for (const mail of input.attached) {
    if (!hotelMailPieceMatches(input.item, mail) || sameExchange(mail, replies)) continue;
    const body = hotelReplyForDesk(mail.body_text || "") || "Ce mail est déjà dans les pièces du dossier.";
    folded.push({
      id: `mail:${mail.id}`,
      at: turnAt(mail.received_at || null),
      direction: "in",
      speaker: context.hotel,
      label: "Confirmation",
      subject: (mail.subject || "").trim(),
      body,
      link: hotelReplyLink(body),
      relance: null,
      reply: { threadId: null, requestId: null, messageId: null, pieceId: mail.id },
    });
  }

  return sortTurns(folded);
}

export { HOTEL_DESK_KINDS };
