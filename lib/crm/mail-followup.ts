/** Relance d’un e-mail parti sans réponse. Rien n’est envoyé ici : le texte se prépare, l’agence confirme. */

import { textContainsCardNumber } from "./pan";

export const UNANSWERED_AFTER_MS = 48 * 60 * 60 * 1000;

const SIGN_OFF = /^(?:bien à vous|avec nos remerciements|cordialement|best regards|with our thanks),?$/i;
const AGENCY_LINE = /^travel business agency$/i;

export type FollowUpMark = {
  followUps: number;
  unanswered: boolean;
};

export type FollowUpTurn = {
  id: string;
  at: string;
  direction: "out" | "in";
  subjectKey: string;
  countsAsReply: boolean;
};

export type FollowUpLang = "fr" | "en";

/** Indices propres à une langue. Un mot partagé (confirmation, VIP) ne compte pas. */
const EN_CUES = [
  /\bdear\b/i,
  /\bhello\b/i,
  /\bwill be staying\b/i,
  /\bone of our\b/i,
  /\bour guest\b/i,
  /\bcould you\b/i,
  /\bplease\b/i,
  /\bwith our thanks\b/i,
  /\bbest regards\b/i,
  /\bguest\s*:/i,
  /\bwe are writing\b/i,
  /\bkindly\b/i,
  /\bpayment link\b/i,
  /\bfollow(?:ing)? up\b/i,
  /\bunanswered\b/i,
];

const FR_CUES = [
  /\bbonjour\b/i,
  /\bchère\b/i,
  /\béquipe\b/i,
  /\bséjournera\b/i,
  /\bnos clients\b/i,
  /\bpourriez\b/i,
  /\bremerciements\b/i,
  /\bbien à vous\b/i,
  /\bvoyageur\b/i,
  /\bnous nous permettons\b/i,
  /\bnotre invité\b/i,
  /\bmerci\b/i,
  /\blien de paiement\b/i,
  /\bnous restons\b/i,
  /\bcordialement\b/i,
];

function cueHits(text: string, cues: RegExp[]) {
  let hits = 0;
  for (const cue of cues) if (cue.test(text)) hits += 1;
  return hits;
}

/**
 * Langue du message. Null quand le texte ne tranche pas
 * (vide, ou autant d’indices des deux côtés).
 */
export function detectMailLanguage(text: string): FollowUpLang | null {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return null;
  const english = cueHits(flat, EN_CUES);
  const french = cueHits(flat, FR_CUES);
  if (english === french) return null;
  return english > french ? "en" : "fr";
}

/** Dernier message sortant, sinon la langue du courrier type. */
export function followUpLanguage(input: { body: string; fallback?: FollowUpLang | null }): FollowUpLang {
  return detectMailLanguage(input.body) || input.fallback || "fr";
}

function parisDay(value: string | null | undefined, lang: FollowUpLang) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  if (lang === "en") {
    return date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Europe/Paris",
    });
  }
  return date.toLocaleDateString("fr-FR", { dateStyle: "medium", timeZone: "Europe/Paris" });
}

/** Extrait court, sans formule de politesse ni numéro de carte. */
export function followUpExcerpt(body: string, max = 280) {
  const kept: string[] = [];
  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (SIGN_OFF.test(trimmed) || AGENCY_LINE.test(trimmed)) break;
    if (textContainsCardNumber(trimmed)) continue;
    const clean = trimmed.replace(/\s+/g, " ").trim();
    if (clean) kept.push(clean);
  }
  const flat = kept.join(" ").replace(/\s+/g, " ").trim();
  if (!flat) return "";
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max).trimEnd()}…`;
}

/**
 * Brouillon dans la langue du message cité.
 * `lang` est le repli : la langue du courrier type, quand le texte ne tranche pas.
 * La formule reste éditable. L’envoi ne la réécrit pas.
 */
export function followUpBody(input: { body: string; sentAt?: string | null; lang?: FollowUpLang | null }) {
  const lang = followUpLanguage({ body: input.body, fallback: input.lang });
  const excerpt = followUpExcerpt(input.body);
  const when = parisDay(input.sentAt, lang);
  const lines =
    lang === "en"
      ? [
          "Hello,",
          "",
          `We are writing to follow up on our message${when ? ` of ${when}` : ""}, which has remained unanswered.`,
          "",
        ]
      : [
          "Bonjour,",
          "",
          `Nous nous permettons de revenir vers vous au sujet de notre message${when ? ` du ${when}` : ""}, resté sans réponse.`,
          "",
        ];
  if (excerpt) lines.push(`« ${excerpt} »`, "");
  if (lang === "en") {
    lines.push("We remain at your disposal for any further detail.", "", "Best regards,", "", "Travel Business Agency");
  } else {
    lines.push("Nous restons à votre disposition pour toute précision.", "", "Bien à vous,", "", "Travel Business Agency");
  }
  return lines.join("\n");
}

/** Dernier envoi : la relance, sinon le message d’origine. */
export function outboundAnchor(sentAt: string | null | undefined, lastFollowUpAt?: string | null) {
  return lastFollowUpAt || sentAt || null;
}

/** Vrai après 48 h sans réponse. Un statut autre que parti ou à relancer ne compte pas. */
export function isUnanswered(input: {
  status: string;
  sentAt: string | null;
  lastFollowUpAt?: string | null;
  hasReply: boolean;
  nowMs: number;
}) {
  if (input.hasReply) return false;
  if (input.status !== "sent" && input.status !== "follow_up") return false;
  const anchor = outboundAnchor(input.sentAt, input.lastFollowUpAt);
  if (!anchor) return false;
  const at = Date.parse(anchor);
  if (!Number.isFinite(at)) return false;
  return input.nowMs - at >= UNANSWERED_AFTER_MS;
}

export function followUpCountLabel(count: number) {
  if (!Number.isFinite(count) || count < 1) return null;
  const n = Math.floor(count);
  return n === 1 ? "1 relance" : `${n} relances`;
}

/** Lien vers le bureau de l’hôtel, le brouillon de relance déjà ouvert. */
export function followUpHref(bookingId: string, itemId: string, mailId: string) {
  const params = new URLSearchParams({ hotel: itemId, relance: mailId });
  return `/admin/reservations/${bookingId}?${params.toString()}`;
}

/**
 * Dernier envoi de chaque fil, s’il n’a pas de réponse ensuite.
 * `followUps` compte les envois après le premier.
 */
export function followUpMarks(turns: FollowUpTurn[], nowMs: number) {
  const groups = new Map<string, FollowUpTurn[]>();
  for (const turn of turns) {
    if (!turn.subjectKey) continue;
    const list = groups.get(turn.subjectKey) || [];
    list.push(turn);
    groups.set(turn.subjectKey, list);
  }
  const marks = new Map<string, FollowUpMark>();
  for (const group of groups.values()) {
    const ordered = [...group].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    const outs = ordered.filter((turn) => turn.direction === "out");
    const last = outs[outs.length - 1];
    if (!last) continue;
    if (supplierRepliedAfterLatestSend(ordered)) continue;
    const at = Date.parse(last.at);
    marks.set(last.id, {
      followUps: Math.max(0, outs.length - 1),
      unanswered: Number.isFinite(at) && nowMs - at >= UNANSWERED_AFTER_MS,
    });
  }
  return marks;
}

function latestOutbound(turns: FollowUpTurn[]) {
  const outs = turns.filter((turn) => turn.direction === "out");
  if (!outs.length) return null;
  return [...outs].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).at(-1) || null;
}

/** Vrai seulement si une réponse d’hôtel arrive après le dernier envoi du fil. */
export function supplierRepliedAfterLatestSend(turns: FollowUpTurn[]) {
  const last = latestOutbound(turns);
  if (!last) return false;
  return turns.some((turn) => turn.direction === "in" && turn.countsAsReply && turn.at >= last.at);
}

/**
 * Le courrier est répondu si l’hôtel a écrit après notre dernier message.
 * Sans message sortant dans le fil, l’heure de réponse stockée est comparée à l’envoi.
 */
export function supplierAnsweredLatest(input: {
  sentAt: string | null;
  repliedAt?: string | null;
  turns: FollowUpTurn[];
}) {
  const last = latestOutbound(input.turns);
  const lastOut = last?.at || input.sentAt;
  if (!lastOut) return false;
  if (input.turns.some((turn) => turn.direction === "in" && turn.countsAsReply && turn.at >= lastOut)) return true;
  if (!last && input.repliedAt && input.repliedAt >= lastOut) return true;
  return false;
}

/** Null : le dernier message est le nôtre, la relance peut être préparée. */
export function followUpRefused(input: {
  sentAt: string | null;
  status?: string | null;
  repliedAt?: string | null;
  turns: FollowUpTurn[];
}) {
  if (!input.sentAt) return "Ce courrier n’a pas encore été envoyé.";
  if (supplierAnsweredLatest(input)) return "L’hôtel a déjà répondu.";
  if (input.status && input.status !== "sent" && input.status !== "follow_up" && input.status !== "replied") {
    return "Ce courrier ne se relance pas.";
  }
  return null;
}
