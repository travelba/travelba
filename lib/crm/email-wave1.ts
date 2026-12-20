/**
 * Vague 1 de l’import mail : uniquement les messages arrivés après la coupure.
 * Les lignes déjà en base ne sont ni relues, ni reclassées, ni réécrites.
 */

export const WAVE1_SYNC_PROVIDER = "gmail-wave1";
export const BENJAMIN_SYNC_PROVIDER = "gmail-benjamin";
export const BENJAMIN_MAILBOX = "benjamin@travelba.fr";
export const CANCELLATION_REPLY_LABEL = "annulation-reponse";
export const BENJAMIN_LABEL = "benjamin";

/** Marge d’horloge entre le curseur et l’horodatage Gmail. Pas une fenêtre de rattrapage. */
export const WAVE1_SKEW_MS = 2 * 60 * 1000;

export const HORS_RESERVATION_PREFIX = "Hors réservation";
export const REMOVED_CARD_REASON = "Carte retirée par l’agence";

export const WAVE1_MARK = { file: "vague1", message: "prochain" } as const;

const MAILBOX_PREFIX = "mbox:";

type Warning = { file?: string | null; message?: string | null };

export function hasWave1Mark(warnings: unknown) {
  if (!Array.isArray(warnings)) return false;
  return warnings.some(
    (row) =>
      row &&
      typeof row === "object" &&
      (row as Warning).file === WAVE1_MARK.file &&
      (row as Warning).message === WAVE1_MARK.message
  );
}

export function withWave1Mark(warnings: unknown) {
  const next = (Array.isArray(warnings) ? warnings : []).filter((row) => row && typeof row === "object");
  if (!hasWave1Mark(next)) next.push({ ...WAVE1_MARK });
  return next;
}

/** Vrai seulement si le message Gmail est arrivé à partir de la coupure. */
export function mailUsesWave1(receivedAt: string | null | undefined, cutoff: string, skewMs = WAVE1_SKEW_MS) {
  const at = Date.parse(receivedAt || "");
  const cut = Date.parse(cutoff);
  if (!Number.isFinite(at) || !Number.isFinite(cut)) return false;
  return at >= cut - skewMs;
}

/** Borne basse du rematch. Un horodatage illisible ne reprend aucun mail passé. */
export function wave1RematchSince(cutoff: string, skewMs = WAVE1_SKEW_MS) {
  const cut = Date.parse(cutoff);
  if (!Number.isFinite(cut)) return new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  return new Date(cut - skewMs).toISOString();
}

export function horsReservationReason(detail: string) {
  const text = detail.trim() || "Message opérationnel";
  return text.startsWith(HORS_RESERVATION_PREFIX) ? text : `${HORS_RESERVATION_PREFIX} : ${text}`;
}

export function isHorsReservationReason(reason: string | null | undefined) {
  return (reason || "").startsWith(HORS_RESERVATION_PREFIX);
}

/**
 * Identité (boîte, message). contact@ garde l’identifiant Gmail nu :
 * les lignes déjà en base restent trouvables. Une autre boîte est préfixée.
 */
export function mailboxMessageId(mailbox: string, gmailId: string) {
  const box = mailbox.trim().toLowerCase();
  const id = gmailId.trim();
  if (!id) return "";
  if (!box || box === "contact@travelba.fr") return id;
  return `${MAILBOX_PREFIX}${box}:${id}`;
}

export function parseStoredGmailId(stored: string | null | undefined): { mailbox?: string; gmailId: string } {
  const value = (stored || "").trim();
  if (!value.startsWith(MAILBOX_PREFIX)) return { gmailId: value };
  const rest = value.slice(MAILBOX_PREFIX.length);
  const split = rest.indexOf(":");
  if (split <= 0) return { gmailId: value };
  const mailbox = rest.slice(0, split).trim().toLowerCase();
  const gmailId = rest.slice(split + 1).trim();
  if (!mailbox || !gmailId) return { gmailId: value };
  return { mailbox, gmailId };
}

const RESERVATION_KINDS = new Set(["flight", "hotel", "train", "rail", "car", "transfer", "activity", "cruise"]);

export function hasReservationCard(extract: {
  items?: { kind?: string | null; title?: string | null; start_at?: string | null; confirmation_ref?: string | null }[] | null;
} | null | undefined) {
  return (extract?.items || []).some((item) => {
    if (!RESERVATION_KINDS.has(item.kind || "")) return false;
    return Boolean((item.title || "").trim() || (item.start_at || "").trim() || (item.confirmation_ref || "").trim());
  });
}

const OPERATIONAL_RULES: { reason: string; pattern: RegExp }[] = [
  {
    reason: "Newsletter",
    pattern: /newsletter|se d[eé]sabonner|unsubscribe|view (?:this )?in (?:your )?browser|voir ce message dans le navigateur/i,
  },
  {
    reason: "Enregistrement",
    pattern:
      /enregistrement en ligne|online check-?in|web check-?in|check-?in (?:is )?now open|rappel d['’ ]enregistrement|time to check-?in|votre enregistrement/i,
  },
  {
    reason: "Retard",
    pattern: /vol (?:est )?retard|retard de (?:votre )?vol|flight delay|delayed flight|votre vol est en retard/i,
  },
  {
    reason: "Wifi",
    pattern:
      /mot de passe (?:du )?(?:wifi|wi-fi)|(?:wifi|wi-fi) (?:de l['’ ]h[oô]tel|password|mot de passe)|(?:hotel|hôtel).{0,40}(?:wifi|wi-fi)|(?:wifi|wi-fi).{0,40}(?:hotel|hôtel|chambre)/i,
  },
  {
    reason: "Message opérationnel",
    pattern:
      /mytravelchat|re[cç]u de bagage|baggage receipt|bagage (?:en soute )?livr|mot de passe [aà] usage unique|one[- ]time (?:password|code)|code de v[eé]rification/i,
  },
];

const STRONG_BOOKING =
  /e-?ticket|billet [eé]lectronique|booking reference|confirmation (?:de |d['’])?(?:votre )?(?:r[eé]servation|booking|s[eé]jour|voyage)|r[eé]servation confirm[eé]e|\bpnr\b|vos billets|sncf voyageurs|monbillet\.sncf/i;

/** Billet, confirmation de transport, wifi à bord : ce n’est pas un mail wifi d’hôtel. */
export function looksLikeTransportTicket(blob: string) {
  return /vos billets|confirmation de voyage|monbillet\.sncf|sncf voyageurs|tgv inoui|e-?ticket|billet [eé]lectronique|carte d['’]embarquement|sncf_wifi|wifi\.sncf/i.test(
    blob
  );
}

/** Annulation réelle. Une politique « free cancellation » ne compte pas. */
export function looksLikeCancellation(blob: string) {
  if (/free cancellation|annulation gratuite|free of charge cancellation/i.test(blob)) {
    if (!/annulation confirm|has been cancelled|a [eé]t[eé] annul|cancellation confirmation|booking cancellation/i.test(blob)) {
      return false;
    }
  }
  return /annulation confirm|has been cancelled|a [eé]t[eé] annul|cancellation confirmation|booking cancellation|votre (?:r[eé]servation|vol|s[eé]jour) (?:a [eé]t[eé] |est )annul/i.test(
    blob
  );
}

/** Newsletter, enregistrement, retard, wifi, message opérationnel. Une réservation ou une annulation reste. */
export function nonReservationReason(subject: string | null | undefined, text: string | null | undefined) {
  const blob = `${subject || ""}\n${text || ""}`.slice(0, 8000);
  if (looksLikeCancellation(blob)) return null;
  if (looksLikeTransportTicket(blob) || STRONG_BOOKING.test(blob)) return null;
  for (const rule of OPERATIONAL_RULES) {
    if (rule.pattern.test(blob)) return rule.reason;
  }
  return null;
}

/**
 * Avant le modèle : pas de pièce, pas de confirmation écrite.
 * Un PDF ou un e-ticket reste lu.
 */
export function obviousNonReservation(
  subject: string | null | undefined,
  text: string | null | undefined,
  documentCount: number
) {
  if (documentCount > 0) return null;
  const blob = `${subject || ""}\n${text || ""}`;
  if (STRONG_BOOKING.test(blob)) return null;
  return nonReservationReason(subject, text);
}

export type CancellationClick =
  | { kind: "one"; itemId: string; title: string }
  | { kind: "choose"; cards: { itemId: string; title: string }[] }
  | { kind: "none" };

type CancelOp = { op?: string; itemId?: string; title?: string };

/**
 * Proposition affichée, jamais appliquée seule.
 * Une carte : un clic. Plusieurs cartes : l’agence choisit. Zéro carte : rien.
 */
export function cancellationClick(input: {
  wave1: boolean;
  cancelled: boolean;
  ops?: CancelOp[] | null;
  conflict?: boolean;
}): CancellationClick {
  if (!input.wave1 || !input.cancelled) return { kind: "none" };
  const cards = (input.ops || [])
    .filter((op) => op.op === "cancel" && (op.itemId || "").trim())
    .map((op) => ({ itemId: (op.itemId || "").trim(), title: (op.title || "").trim() || "Carte" }));
  if (cards.length === 1 && !input.conflict) return { kind: "one", ...cards[0] };
  if (cards.length >= 1) return { kind: "choose", cards };
  return { kind: "none" };
}

/** L’import n’annule jamais tout seul. */
export function cancellationAppliesAutomatically() {
  return false;
}
