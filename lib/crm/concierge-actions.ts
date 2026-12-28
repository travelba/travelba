import { createHash, randomUUID } from "node:crypto";
import { sessionWindowClosesAt } from "@/lib/crm/whatsapp-inbox";
import { isConciergeStop } from "@/lib/crm/whatsapp-concierge";
import { VOICE_NOTE_UNAVAILABLE } from "@/lib/crm/whatsapp-voice";
import { stripConciergeSignature } from "@/lib/crm/whatsapp";

export const ACTION_STATUSES = ["proposed", "confirmed", "cancelled", "expired", "executed"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

const OPEN_STATUSES = new Set<ActionStatus>(["proposed", "confirmed", "executed"]);
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

export type ConciergeAction = {
  id: string;
  customerId: string;
  phone: string;
  bookingId: string | null;
  kind: string;
  status: ActionStatus;
  idempotencyKey: string;
  expiresAt: string;
  proposalMessageId: string | null;
  confirmMessageId: string | null;
  engine: "shadow" | "live";
  summary: string;
  payload: Record<string, unknown>;
};

export type ClientDecision = "yes" | "no" | "ambiguous" | "which" | "stop" | "none";

export type ActionProposal = {
  customerId: string;
  phone: string;
  bookingId: string | null;
  kind: string;
  summary: string;
  payload?: Record<string, unknown>;
  lastInboundAt?: Date | null;
};

const FORBIDDEN_KEY = /passeport|passport|mrz|naissance|birth|commission|fournisseur|supplier|prix[_ ]?net|cout[_ ]?net|net_price|numero/i;
const FORBIDDEN_TEXT = /\b(commission|prix net|co[uû]t net|net price|fournisseur)\b/i;
const MRZ = /[A-Z0-9<]{20,}/;

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase()
    .trim();
}

/** Retire passeport, naissance, MRZ, net, commission et fournisseur. */
export function sanitizeActionText(value: string) {
  return value
    .replace(MRZ, "")
    .replace(FORBIDDEN_TEXT, "")
    .replace(/\b(n[ée]e? le|date de naissance|birth date)\b[^.]*/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

export function sanitizeActionPayload(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (FORBIDDEN_KEY.test(key)) continue;
    if (typeof value === "string") {
      const clean = sanitizeActionText(value);
      if (!clean || FORBIDDEN_TEXT.test(value) || MRZ.test(value.replace(/\s/g, ""))) continue;
      out[key] = clean;
    } else if (typeof value === "boolean") {
      out[key] = value;
    } else if (typeof value === "number" && Number.isFinite(value) && !/net|commission/i.test(key)) {
      out[key] = value;
    }
  }
  return out;
}

/** min(maintenant + 2 h, fin de la fenêtre WhatsApp de 24 h). */
export function actionExpiresAt(now: Date, lastInboundAt: Date | null) {
  const twoHours = new Date(now.getTime() + TWO_HOURS_MS);
  const windowEnd = lastInboundAt ? sessionWindowClosesAt(lastInboundAt.toISOString()) : null;
  if (!windowEnd || windowEnd.getTime() >= twoHours.getTime()) return twoHours;
  return windowEnd;
}

export function actionIdempotencyKey(input: { customerId: string; bookingId: string | null; kind: string; summary: string }) {
  const slot = fold(input.summary).replace(/[^a-z0-9]+/g, " ").trim().slice(0, 120);
  return createHash("sha256")
    .update([input.customerId, input.bookingId || "", input.kind, slot].join("|"))
    .digest("hex")
    .slice(0, 32);
}

const YES_LEAD = /^(oui|yes|ok|okay|ouais|d'accord|vas-y|allez-y|c'est bon|je confirme|oui,? transmettre)\b/;

/** Oui nu, non, ambigu, deux actes, ou stop. Une note sans transcription n’est pas un oui. */
export function detectClientDecision(message: string, openCount: number): ClientDecision {
  const raw = message.trim();
  if (!raw || fold(raw) === fold(VOICE_NOTE_UNAVAILABLE)) return "none";
  if (isConciergeStop(raw)) return "stop";
  const text = fold(raw).replace(/[.!?]+$/g, "").trim();
  if (/^(non|no|nan|nope|laissez|laissez tomber|annulez|annule|annuler)$/.test(text)) return "no";
  const yes = YES_LEAD.exec(text);
  if (!yes) return "none";
  const rest = text.slice(yes[0].length).replace(/^[, ]+/, "");
  const polite = !rest || /^(merci|thanks|thank you|svp|please|je confirme|transmettre)$/.test(rest);
  if (!polite) return "ambiguous";
  if (openCount >= 2) return "which";
  return "yes";
}

function proposedCount(actions: ConciergeAction[]) {
  return actions.filter((row) => row.status === "proposed").length;
}

function expire(actions: ConciergeAction[], now: Date) {
  const at = now.getTime();
  return actions.map((row) => {
    if (row.status !== "proposed") return row;
    if (new Date(row.expiresAt).getTime() > at) return row;
    return { ...row, status: "expired" as const };
  });
}

function cancelProposed(actions: ConciergeAction[]) {
  return actions.map((row) => (row.status === "proposed" ? { ...row, status: "cancelled" as const } : row));
}

const INFO_ASK =
  /\b(distance|combien de (?:km|kilom[eè]tres?)|temps de trajet|combien de temps|m[eé]t[eé]o|climat|quartier|g[eé]ograph|o[uù] se trouve|c['’]est quoi|entre les deux a[eé]roports?|plan de cabine|seat\s*map|si[eè]ges?|bagages?|franchise|salon|lounge|mod[eè]le d['’]avion|boeing|airbus|cabine|porte|terminal|horaire)\b/i;
const ENGAGING_ASK =
  /\b(annul|modif|chang(?:er|ement)|r[eé]serv|command|tarif|prix|devis|payer|paiement|chambre|surclass|transfert|chauffeur|restaurant|spa)\b/i;

/** Question d’information : distance, météo, cabine, siège, conseil. Pas une action à confirmer. */
export function isInformationalAsk(message: string) {
  const text = message.replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (ENGAGING_ASK.test(text) && !/\bdistance\b|\bentre les deux a[eé]roports?\b|\bplan de cabine\b|\bsi[eè]ges?\b/i.test(text)) {
    return false;
  }
  return INFO_ASK.test(text);
}

function tidyConfirmSpacing(text: string) {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t]+/g, " ")
        .replace(/\s+\./g, ".")
        .replace(/\.{2,}/g, ".")
        .replace(/\s+\?/g, " ?")
        .trimEnd()
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripMechanicalConfirm(text: string) {
  return tidyConfirmSpacing(
    text
      .replace(/\s*Je confirme(?:\s+(?:votre|la)\s+demande)?\s*[.?!]*/gi, " ")
      .replace(/Je confirme\s*\?/gi, " ")
  );
}

function collapseConfirmStutter(text: string) {
  return stripMechanicalConfirm(text);
}

export function stripConfirmQuestion(text: string, options?: { keepIfPresent?: boolean }) {
  const body = collapseConfirmStutter(text);
  if (options?.keepIfPresent) return body;
  return stripMechanicalConfirm(body);
}

export function hotelBookingAlreadySettled(text: string) {
  return /votre r[ée]servation est confirm[ée]e|confirmation\s+\S+|pour r[ée]gler par carte bancaire|lien s[ée]curis[ée]/i.test(
    text
  );
}

export function agencyRequestAlreadyOpen(text: string) {
  return /(?:est bien demand[ée]|l['’]agence reprend|demande (?:est )?(?:ouverte|transmise|transmis)|(?:c['’]est|est|a été) transmis(?:e)?|transmis(?:e)? à l['’]équipe|l['’]équipe Travel BA (?:finalise|reprend|a bien|vous confirmera|contactera|est prévenue)|l['’]équipe contactera l['’]hôtel)/i.test(
    text
  );
}

export function replyClaimsHotelContacted(text: string) {
  return /(?:demande|late check[- ]?out|d[ée]part tardif|early check[- ]?in).{0,80}(?:est|a [ée]t[ée]) envoy[ée]e|(?:j['’]ai|nous avons) (?:[ée]crit|contact[ée]|demand[ée]) (?:à |a )?(?:l['’]h[ôo]tel|la r[ée]ception)|(?:h[ôo]tel|r[ée]ception) (?:a [ée]t[ée]|est) (?:contact[ée]|pr[ée]venu|inform[ée])/i.test(
    text
  );
}

const TRANSMIT_ASK = /\s*Souhaitez-vous que je transmette cette demande à l['’]agence\s*\?/gi;
const NOTHING_RESERVED = /\s*Rien n['’]est r[ée]serv[ée]\.?/gi;

/** Retire la question de transmission et « Rien n’est réservé » quand ils contredisent le corps. */
export function stripConfirmContradiction(text: string, options?: { dropReserved?: boolean; dropAsk?: boolean }) {
  let body = tidyConfirmSpacing(text);
  if (options?.dropAsk !== false) body = body.replace(TRANSMIT_ASK, "");
  if (options?.dropReserved) body = body.replace(NOTHING_RESERVED, "");
  return tidyConfirmSpacing(body.replace(/\s+\./g, ".").replace(/\.{2,}/g, "."));
}

export function ensureConfirmQuestion(
  text: string,
  options?: { booked?: boolean; requestOpen?: boolean; hotelSpecial?: boolean }
) {
  let body = stripConciergeSignature(tidyConfirmSpacing(text));
  if (options?.booked || hotelBookingAlreadySettled(body)) return body;
  const alreadyOpen = Boolean(options?.requestOpen) || agencyRequestAlreadyOpen(body);
  if (alreadyOpen || options?.hotelSpecial) {
    body = stripConfirmContradiction(body, {
      dropReserved: Boolean(options?.hotelSpecial) || alreadyOpen,
      dropAsk: alreadyOpen,
    });
    if (alreadyOpen) return body;
  }
  if (options?.hotelSpecial) {
    if (/souhaitez-vous que je transmette/i.test(body)) return clipConfirm(body);
    const next = `${body.replace(/[.?!]+$/, "")}. Souhaitez-vous que je transmette cette demande à l’agence ?`;
    return clipConfirm(tidyConfirmSpacing(next));
  }
  body = body.replace(/je transmets\s+(?:cela\s+|ça\s+|ca\s+)?à l['’]agence[^.?!]*/gi, "Rien n’est envoyé");
  body = collapseConfirmStutter(body);
  if (!body) body = "Rien n’est envoyé.";
  if (/souhaitez-vous que je transmette/i.test(body)) return clipConfirm(body);
  if (!/rien n['’]est (?:r[ée]serv[ée]|envoy[ée]|command[ée])/i.test(body)) {
    body = `${body.replace(/[.?!]+$/, "")}. Rien n’est réservé.`;
  }
  const next = `${body.replace(/[.?!]+$/, "")}. Souhaitez-vous que je transmette cette demande à l’agence ?`;
  return clipConfirm(tidyConfirmSpacing(next));
}

function clipConfirm(value: string) {
  if (value.length <= 1600) return value;
  const cut = value.slice(0, 1580).replace(/\s+\S*$/, "");
  return `${cut}. Souhaitez-vous que je transmette cette demande à l’agence ?`;
}

function makeAction(input: ActionProposal, messageId: string | null, now: Date, engine: "shadow" | "live"): ConciergeAction {
  const summary = sanitizeActionText(input.summary).slice(0, 500) || input.kind;
  return {
    id: randomUUID(),
    customerId: input.customerId,
    phone: input.phone,
    bookingId: input.bookingId,
    kind: input.kind.slice(0, 40),
    status: "proposed",
    idempotencyKey: actionIdempotencyKey({
      customerId: input.customerId,
      bookingId: input.bookingId,
      kind: input.kind,
      summary,
    }),
    expiresAt: actionExpiresAt(now, input.lastInboundAt ?? now).toISOString(),
    proposalMessageId: messageId,
    confirmMessageId: null,
    engine,
    summary,
    payload: sanitizeActionPayload({ ...(input.payload || {}), kind: input.kind }),
  };
}

/**
 * Un tour : expiration, puis oui / non / stop / nouvelle proposition.
 * L’ombre ne passe jamais à executed.
 */
export function applyConciergeTurn(input: {
  actions: ConciergeAction[];
  now: Date;
  message: string;
  messageId: string | null;
  engine: "shadow" | "live";
  proposal?: ActionProposal | null;
}): { actions: ConciergeAction[]; decision: ClientDecision; executed: boolean; reply: string } {
  let actions = expire(input.actions, input.now);
  const decision = detectClientDecision(input.message, proposedCount(actions));
  if (decision === "stop" || decision === "no") {
    return {
      actions: cancelProposed(actions),
      decision,
      executed: false,
      reply: decision === "stop" ? "Les messages de l’agence sont coupés." : "D’accord, je n’envoie rien.",
    };
  }
  if (decision === "ambiguous") {
    return {
      actions,
      decision,
      executed: false,
      reply: "Je n’ai pas compris si vous confirmez. Souhaitez-vous que je transmette cette demande à l’agence ?",
    };
  }
  if (decision === "which") {
    return {
      actions,
      decision,
      executed: false,
      reply: "Deux demandes sont ouvertes. Laquelle dois-je confirmer ?",
    };
  }
  if (decision === "yes") {
    const open = actions.filter((row) => row.status === "proposed");
    if (open.length === 1) {
      const id = open[0].id;
      actions = actions.map((row) =>
        row.id === id ? { ...row, status: "confirmed" as const, confirmMessageId: input.messageId } : row
      );
      return { actions, decision, executed: false, reply: "Votre accord est noté. Rien n’est envoyé." };
    }
    const confirmed = actions.filter((row) => row.status === "confirmed");
    if (open.length === 0 && confirmed.length >= 1) {
      return { actions, decision, executed: false, reply: "Votre accord est déjà noté. Rien n’est envoyé." };
    }
    return { actions, decision, executed: false, reply: "Je n’ai pas de demande à confirmer." };
  }
  if (!input.proposal) return { actions, decision, executed: false, reply: "" };
  const fresh = makeAction(input.proposal, input.messageId, input.now, input.engine);
  const existing = actions.find((row) => row.idempotencyKey === fresh.idempotencyKey && OPEN_STATUSES.has(row.status));
  const hotelSpecial = /d[ée]part tardif|late check|early check|arriv[ée]e anticip|lit b[ée]b[ée]|surclass|demande particuli/i.test(
    `${input.message} ${fresh.summary}`
  );
  if (existing) {
    return {
      actions,
      decision,
      executed: false,
      reply: ensureConfirmQuestion(existing.summary, { hotelSpecial, requestOpen: hotelSpecial }),
    };
  }
  actions = actions.map((row) => (row.status === "proposed" ? { ...row, status: "cancelled" as const } : row));
  actions = [...actions, fresh];
  return { actions, decision, executed: false, reply: ensureConfirmQuestion(fresh.summary, { hotelSpecial, requestOpen: hotelSpecial }) };
}

export function actionFromRow(row: Record<string, unknown>): ConciergeAction | null {
  const id = typeof row.id === "string" ? row.id : "";
  const customerId = typeof row.customer_id === "string" ? row.customer_id : "";
  const status = typeof row.status === "string" ? row.status : "";
  if (!id || !customerId || !ACTION_STATUSES.includes(status as ActionStatus)) return null;
  const payload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload) ? sanitizeActionPayload(row.payload) : {};
  return {
    id,
    customerId,
    phone: typeof row.phone === "string" ? row.phone : "",
    bookingId: typeof row.booking_id === "string" ? row.booking_id : null,
    kind: typeof row.kind === "string" ? row.kind : "question",
    status: status as ActionStatus,
    idempotencyKey: typeof row.idempotency_key === "string" ? row.idempotency_key : "",
    expiresAt: typeof row.expires_at === "string" ? row.expires_at : new Date(0).toISOString(),
    proposalMessageId: typeof row.proposal_message_id === "string" ? row.proposal_message_id : null,
    confirmMessageId: typeof row.confirm_message_id === "string" ? row.confirm_message_id : null,
    engine: row.engine === "live" ? "live" : "shadow",
    summary: typeof row.summary === "string" ? row.summary : "",
    payload,
  };
}

export function actionToRow(action: ConciergeAction) {
  const uuid = /^[0-9a-f-]{36}$/i;
  return {
    id: action.id,
    customer_id: action.customerId,
    phone: action.phone || null,
    booking_id: action.bookingId,
    kind: action.kind,
    status: action.status,
    idempotency_key: action.idempotencyKey,
    expires_at: action.expiresAt,
    proposal_message_id: action.proposalMessageId && uuid.test(action.proposalMessageId) ? action.proposalMessageId : null,
    confirm_message_id: action.confirmMessageId && uuid.test(action.confirmMessageId) ? action.confirmMessageId : null,
    engine: action.engine === "live" ? "live" : "shadow",
    summary: action.summary.slice(0, 500),
    payload: action.payload,
  };
}
