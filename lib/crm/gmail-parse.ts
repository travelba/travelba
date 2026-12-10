/**
 * Parsing pur des messages Gmail (API users.messages.get format=full).
 * Aucune dépendance réseau / server-only : testable en isolation.
 */

export type GmailHeader = { name?: string; value?: string };

export type GmailPart = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
};

export type GmailMessagePayload = {
  headers?: GmailHeader[];
  mimeType?: string;
  filename?: string;
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
};

export type RawGmailMessage = {
  id?: string;
  threadId?: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: GmailMessagePayload;
};

export type GmailAttachmentRef = {
  filename: string;
  mimeType: string;
  attachmentId: string;
  size: number;
};

export type ParsedGmailMessage = {
  id: string;
  threadId: string;
  labelIds: string[];
  from: string;
  fromEmail: string;
  subject: string;
  receivedAt: string | null;
  text: string;
  html: string;
  attachments: GmailAttachmentRef[];
  /** Corps des messages imbriqués déjà présents dans le payload (pas un attachmentId). */
  inlineMails: string[];
  /** En-tête Auto-Submitted présent et différent de « no ». */
  autoSubmitted: boolean;
  /** Identifiant RFC du message, avec chevrons quand il est présent. */
  messageId: string;
  inReplyTo: string;
  references: string;
  /** En-têtes bruts. Les adresses sont dans toEmails et ccEmails. */
  to: string;
  cc: string;
  toEmails: string[];
  ccEmails: string[];
};

export function decodeBase64Url(data: string | null | undefined): string {
  if (!data) return "";
  return Buffer.from(data, "base64url").toString("utf8");
}

/** Secondes à attendre après un 429. Nombre, ou date HTTP. Plafond une heure. */
export function gmailRetryAfterSeconds(value: string | null | undefined, now = Date.now()): number | null {
  const raw = (value || "").trim();
  if (!raw) return null;
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.min(3600, Math.max(0, Math.ceil(Number(raw))));
  const at = Date.parse(raw);
  if (!Number.isFinite(at)) return null;
  return Math.min(3600, Math.max(0, Math.ceil((at - now) / 1000)));
}

export function headerValue(
  headers: GmailHeader[] | undefined,
  name: string
): string {
  const lower = name.toLowerCase();
  for (const h of headers || []) {
    if ((h.name || "").toLowerCase() === lower) return (h.value || "").trim();
  }
  return "";
}

/** Extrait l'adresse d'un en-tête From type « Nom <a@b.com> ». */
export function extractEmailAddress(value: string): string {
  const angle = value.match(/<([^>]+)>/);
  const candidate = (angle ? angle[1] : value).trim();
  const at = candidate.match(/[^\s<>]+@[^\s<>]+/);
  return (at ? at[0] : candidate).toLowerCase();
}

/** Toutes les adresses d’un en-tête To ou Cc. */
export function headerAddresses(value: string): string[] {
  const parts = value.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const email = extractEmailAddress(part);
    if (!email.includes("@") || seen.has(email)) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/** Nom affiché d’un en-tête, sans l’adresse. */
export function headerDisplayName(value: string): string {
  const name = value.replace(/<[^>]*>/g, "").replace(/"/g, "").trim();
  if (!name || name.includes("@")) return "";
  return name;
}

/** Convertit du HTML e-mail en texte lisible (suffisant pour l'extraction). */
export function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function walkParts(
  part: GmailPart | GmailMessagePayload | undefined,
  visit: (p: GmailPart) => void
) {
  if (!part) return;
  const parts = part.parts || [];
  for (const child of parts) {
    visit(child);
    walkParts(child, visit);
  }
}

function collectBodies(payload: GmailMessagePayload | undefined): { plain: string; html: string } {
  if (!payload) return { plain: "", html: "" };
  let plain = "";
  let html = "";
  const consider = (mime: string | undefined, data: string | undefined, filename?: string) => {
    if (filename) return; // pièce jointe, pas le corps
    if (!data) return;
    if (mime === "text/plain" && !plain) plain = decodeBase64Url(data);
    else if (mime === "text/html" && !html) html = decodeBase64Url(data);
  };
  consider(payload.mimeType, payload.body?.data, payload.filename);
  walkParts(payload, (p) => consider(p.mimeType, p.body?.data, p.filename));
  return { plain: plain.trim(), html: html.trim() };
}

/** Corps texte : préfère text/plain, sinon dérive du text/html. */
export function collectBodyText(payload: GmailMessagePayload | undefined): string {
  const { plain, html } = collectBodies(payload);
  if (plain) return plain;
  if (html) return htmlToText(html);
  return "";
}

/** HTML d’origine du message, vide s’il n’y en a pas. */
export function collectBodyHtml(payload: GmailMessagePayload | undefined): string {
  return collectBodies(payload).html;
}

export function collectAttachments(
  payload: GmailMessagePayload | undefined
): GmailAttachmentRef[] {
  const out: GmailAttachmentRef[] = [];
  const seen = new Set<string>();
  const consider = (p: GmailPart) => {
    const attachmentId = p.body?.attachmentId;
    const filename = (p.filename || "").trim();
    const nested = (p.mimeType || "").toLowerCase().includes("message/rfc822") || filename.toLowerCase().endsWith(".eml");
    if (!attachmentId || (!filename && !nested)) return;
    if (seen.has(attachmentId)) return;
    seen.add(attachmentId);
    out.push({
      filename: filename || "message.eml",
      mimeType: p.mimeType || (nested ? "message/rfc822" : "application/octet-stream"),
      attachmentId,
      size: p.body?.size || 0,
    });
  };
  walkParts(payload, consider);
  return out;
}

/** message/rfc822 déjà décodable dans le payload, sans second appel Gmail. */
export function collectInlineRfc822(payload: GmailMessagePayload | undefined): string[] {
  const out: string[] = [];
  const consider = (mime?: string, filename?: string, data?: string, attachmentId?: string) => {
    if (attachmentId || !data) return;
    const nested = (mime || "").toLowerCase().includes("message/rfc822") || (filename || "").toLowerCase().endsWith(".eml");
    if (!nested) return;
    const text = decodeBase64Url(data).trim();
    if (text) out.push(text);
  };
  consider(payload?.mimeType, payload?.filename, payload?.body?.data, payload?.body?.attachmentId);
  walkParts(payload, (part) => consider(part.mimeType, part.filename, part.body?.data, part.body?.attachmentId));
  return out;
}

export function parseGmailMessage(raw: RawGmailMessage): ParsedGmailMessage {
  const payload = raw.payload;
  const from = headerValue(payload?.headers, "From");
  const to = headerValue(payload?.headers, "To");
  const cc = headerValue(payload?.headers, "Cc");
  const subject = headerValue(payload?.headers, "Subject");
  const internal = raw.internalDate ? Number(raw.internalDate) : NaN;
  const receivedAt = Number.isFinite(internal)
    ? new Date(internal).toISOString()
    : null;
  return {
    id: String(raw.id || ""),
    threadId: String(raw.threadId || ""),
    labelIds: Array.isArray(raw.labelIds) ? raw.labelIds : [],
    from,
    fromEmail: extractEmailAddress(from),
    subject,
    receivedAt,
    text: collectBodyText(payload),
    html: collectBodyHtml(payload),
    attachments: collectAttachments(payload),
    inlineMails: collectInlineRfc822(payload),
    autoSubmitted: autoSubmittedHeader(payload?.headers),
    messageId: headerValue(payload?.headers, "Message-ID"),
    inReplyTo: headerValue(payload?.headers, "In-Reply-To"),
    references: headerValue(payload?.headers, "References"),
    to,
    cc,
    toEmails: headerAddresses(to),
    ccEmails: headerAddresses(cc),
  };
}

function autoSubmittedHeader(headers: GmailHeader[] | undefined) {
  const value = headerValue(headers, "Auto-Submitted").toLowerCase();
  return Boolean(value) && value !== "no";
}

/** Types d'historique à synchroniser : arrivée ET application de label. */
export const GMAIL_HISTORY_TYPES = ["messageAdded", "labelAdded"] as const;

export type GmailHistoryMessageRef = {
  id?: string;
  threadId?: string;
  labelIds?: string[];
};

export type GmailHistoryRecord = {
  messagesAdded?: { message?: GmailHistoryMessageRef }[];
  labelsAdded?: { message?: GmailHistoryMessageRef; labelIds?: string[] }[];
};

/**
 * Query users.history.list : `historyTypes` est répété (messageAdded + labelAdded).
 * Un seul `historyTypes=messageAdded` ignore l'application d'un label sur un mail existant.
 */
export function buildGmailHistorySearchParams(
  startHistoryId: string,
  options?: { labelId?: string; pageToken?: string }
): URLSearchParams {
  const params = new URLSearchParams({ startHistoryId });
  for (const type of GMAIL_HISTORY_TYPES) {
    params.append("historyTypes", type);
  }
  if (options?.labelId) params.set("labelId", options.labelId);
  if (options?.pageToken) params.set("pageToken", options.pageToken);
  return params;
}

function matchesWatchedLabel(
  labelIds: string[] | undefined,
  labelId?: string
): boolean {
  if (!labelId) return true;
  if (!labelIds || !labelIds.length) return true;
  return labelIds.includes(labelId);
}

/**
 * IDs à capturer depuis users.history.list.
 * - messagesAdded : mail nouveau (éventuellement déjà labellisé par un filtre).
 * - labelsAdded : label appliqué à un message déjà dans la boîte.
 */
/** Messages d’un fil déjà connu qui n’ont pas encore de ligne. Le fil et l’objet ne dédoublonnent pas. */
export function unseenMessageIds(
  known: Iterable<string>,
  messages: { id?: string | null }[]
): string[] {
  const have = new Set(known);
  const out: string[] = [];
  for (const message of messages) {
    const id = String(message.id || "").trim();
    if (!id || have.has(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

/**
 * Messages ajoutés dans l’historique, même sans le label suivi.
 * Sert à reprendre un message nouveau d’un fil déjà ingéré.
 */
export function collectHistoryThreadMessages(
  history: GmailHistoryRecord[] | undefined
): { id: string; threadId: string }[] {
  const rows: { id: string; threadId: string }[] = [];
  const seen = new Set<string>();
  for (const record of history || []) {
    for (const added of record.messagesAdded || []) {
      const id = String(added.message?.id || "").trim();
      const threadId = String(added.message?.threadId || "").trim();
      if (!id || !threadId || seen.has(id)) continue;
      seen.add(id);
      rows.push({ id, threadId });
    }
  }
  return rows;
}

export function collectHistoryMessageIds(
  history: GmailHistoryRecord[] | undefined,
  labelId?: string
): string[] {
  const ids = new Set<string>();
  for (const record of history || []) {
    for (const added of record.messagesAdded || []) {
      const id = added.message?.id;
      if (!id) continue;
      if (!matchesWatchedLabel(added.message?.labelIds, labelId)) continue;
      ids.add(id);
    }
    for (const labeled of record.labelsAdded || []) {
      const id = labeled.message?.id;
      if (!id) continue;
      const addedLabels = labeled.labelIds;
      const messageLabels = labeled.message?.labelIds;
      if (labelId) {
        if (addedLabels?.length) {
          if (!addedLabels.includes(labelId)) continue;
        } else if (!matchesWatchedLabel(messageLabels, labelId)) {
          continue;
        }
      }
      ids.add(id);
    }
  }
  return [...ids];
}

/** Label Gmail des confirmations de billet d'avion (`label:billet-avion`). */
export const BILLET_AVION_LABEL = "billet-avion";

/** Adresse d’agence : jamais l’e-mail d’une fiche. */
export const CRM_ALIAS_ADDRESS = "crm@travelba.fr";

/** Label Gmail `label:crm`. « CRM » compte aussi. */
export const CRM_ALIAS_LABEL = "crm";

/** Label Gmail des annulations fournisseur (`label:booking-cancellation`). */
export const BOOKING_CANCELLATION_LABEL = "booking-cancellation";

/** Label Gmail des réservations agence (`label:reservations-tba`). « Reservations TBA » compte aussi. */
export const RESERVATIONS_TBA_LABEL = "reservations-tba";

/** Label Gmail `label:cdsgroupe.com`. La casse ne compte pas. */
export const CDSGROUPE_LABEL = "cdsgroupe.com";

/** Labels suivis si `GMAIL_LABELS` est vide. */
export const DEFAULT_GMAIL_LABELS = [
  "little-emperors",
  "expedia-taap",
  BILLET_AVION_LABEL,
  BOOKING_CANCELLATION_LABEL,
  CRM_ALIAS_LABEL,
  RESERVATIONS_TBA_LABEL,
  CDSGROUPE_LABEL,
];

/**
 * Clé de comparaison Gmail : casse ignorée, espaces et underscores → tirets.
 * `label:billet-avion` retrouve « Billet avion » comme « billet-avion ».
 */
export function gmailLabelMatchKey(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

export function isBookingCancellationLabel(name: string | null | undefined) {
  return gmailLabelMatchKey(name || "") === BOOKING_CANCELLATION_LABEL;
}

function splitGmailLabelList(raw: string | undefined | null): string[] {
  return (raw || "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

/**
 * Labels à suivre. L'env est prioritaire (noms affichés Gmail), puis les
 * défauts manquants — dont `billet-avion`, `booking-cancellation`, `crm`,
 * `reservations-tba` et `cdsgroupe.com` — sont ajoutés.
 */
export function mergeGmailLabelNames(raw: string | undefined | null): string[] {
  const used = new Set<string>();
  const out: string[] = [];
  for (const name of [...splitGmailLabelList(raw), ...DEFAULT_GMAIL_LABELS]) {
    const key = gmailLabelMatchKey(name);
    if (!key || used.has(key)) continue;
    used.add(key);
    out.push(name);
  }
  return out;
}

/** Associe chaque nom demandé à l'id Gmail (clé normalisée). */
export function matchGmailLabelIds(
  requested: string[],
  labels: { id?: string; name?: string }[]
): Map<string, string> {
  const wanted = new Map<string, string>();
  for (const name of requested) {
    const key = gmailLabelMatchKey(name);
    if (key && !wanted.has(key)) wanted.set(key, name);
  }
  const out = new Map<string, string>();
  for (const label of labels) {
    const key = gmailLabelMatchKey(String(label.name || ""));
    const original = wanted.get(key);
    if (original && label.id && !out.has(original)) out.set(original, label.id);
  }
  return out;
}

export const BILLET_BACKFILL_DONE = "done";

/**
 * Curseur de rattrapage `billet-avion`.
 * On reste sur la page tant qu'il reste des ids à insérer.
 * Sinon on avance, puis `done` (seule la première page est revérifiée).
 */
export function nextBilletBackfillCursor(input: {
  unseenIds: string[];
  insertLimit: number;
  nextPageToken?: string;
  resumeToken: string;
  headOnly: boolean;
}): { cursor: string; insertIds: string[] } {
  const insertIds = input.unseenIds.slice(0, Math.max(0, input.insertLimit));
  const moreOnPage = input.unseenIds.length > insertIds.length;
  if (moreOnPage) {
    return {
      cursor: input.headOnly ? BILLET_BACKFILL_DONE : input.resumeToken,
      insertIds,
    };
  }
  if (!input.headOnly && input.nextPageToken) {
    return { cursor: input.nextPageToken, insertIds };
  }
  return { cursor: BILLET_BACKFILL_DONE, insertIds };
}

/** Décode le payload push Pub/Sub Gmail → { emailAddress, historyId }. */
export function decodeGmailPushBody(
  body: unknown
): { emailAddress: string; historyId: string } | null {
  const message = (body as { message?: { data?: string } })?.message;
  const data = message?.data;
  if (!data) return null;
  try {
    const json = JSON.parse(Buffer.from(data, "base64").toString("utf8")) as {
      emailAddress?: string;
      historyId?: string | number;
    };
    if (!json.historyId) return null;
    return {
      emailAddress: String(json.emailAddress || ""),
      historyId: String(json.historyId),
    };
  } catch {
    return null;
  }
}

/** Boîtes où un fil hôtel peut vivre. Les identifiants Gmail ne se partagent pas d’une boîte à l’autre. */
export const AGENCY_GMAIL_MAILBOXES = [
  "contact@travelba.fr",
  "reservations@travelba.fr",
  "support@travelba.fr",
  "benjamin@travelba.fr",
] as const;

/** La boîte impersonnée d’abord, puis les autres, sans doublon. */
export function mailboxSubjects(primary: string, extras: readonly string[] = AGENCY_GMAIL_MAILBOXES) {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (value: string) => {
    const email = value.trim().toLowerCase();
    if (!email.includes("@") || seen.has(email)) return;
    seen.add(email);
    out.push(email);
  };
  add(primary);
  for (const extra of extras) add(extra);
  return out;
}
