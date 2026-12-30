import "server-only";
import { createPrivateKey, createSign } from "crypto";
import { productionOnlySecret } from "@/lib/crm/preview-secrets";
import {
  buildGmailHistorySearchParams,
  collectHistoryMessageIds,
  collectHistoryThreadMessages,
  gmailRetryAfterSeconds,
  headerValue,
  mailboxSubjects,
  matchGmailLabelIds,
  mergeGmailLabelNames,
  parseGmailMessage,
  type GmailHistoryRecord,
  type GmailHeader,
  type ParsedGmailMessage,
} from "@/lib/crm/gmail-parse";
import { gmailCooldownError, gmailRetryAfter } from "@/lib/crm/gmail-rate";
import {
  gmailCoolingDown,
  gmailPriorityActive,
  noteGmailSuccess,
  rememberGmailCooldown,
} from "@/lib/crm/gmail-rate-store";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_TIMEOUT_MS = 20_000;
const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

type ServiceAccount = { client_email: string; private_key: string };

function impersonateEmail() {
  return productionOnlySecret(process.env.GMAIL_IMPERSONATE);
}

function serviceAccountRaw() {
  return productionOnlySecret(process.env.GOOGLE_SA_JSON);
}

export function gmailConfigured() {
  return Boolean(serviceAccountRaw() && impersonateEmail());
}

export function gmailPubsubTopic() {
  return productionOnlySecret(process.env.GMAIL_PUBSUB_TOPIC);
}

/** Labels Gmail suivis. L'env complète les défauts (dont billet-avion, booking-cancellation, crm, reservations-tba et cdsgroupe.com). */
export function gmailLabelNames(): string[] {
  return mergeGmailLabelNames(process.env.GMAIL_LABELS);
}

function loadServiceAccount(): ServiceAccount {
  const raw = serviceAccountRaw();
  if (!raw) throw new Error("GOOGLE_SA_JSON manquant");
  let json = raw;
  if (!raw.startsWith("{")) {
    json = Buffer.from(raw, "base64").toString("utf8");
  }
  const parsed = JSON.parse(json) as {
    client_email?: string;
    private_key?: string;
  };
  const clientEmail = (parsed.client_email || "").trim();
  const privateKey = (parsed.private_key || "").replace(/\\n/g, "\n");
  if (!clientEmail || !privateKey) {
    throw new Error("GOOGLE_SA_JSON incomplet (client_email / private_key)");
  }
  return { client_email: clientEmail, private_key: privateKey };
}

const tokenCache = new Map<string, { token: string; exp: number }>();

async function accessToken(mailbox?: string): Promise<string> {
  const sub = (mailbox || impersonateEmail() || "").trim();
  if (!sub) throw new Error("Gmail impersonation manquante");
  const now = Math.floor(Date.now() / 1000);
  const cachedToken = tokenCache.get(sub.toLowerCase());
  if (cachedToken && cachedToken.exp - 60 > now) return cachedToken.token;
  const sa = loadServiceAccount();
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", typ: "JWT" })
  ).toString("base64url");
  const claim = Buffer.from(
    JSON.stringify({
      iss: sa.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
      sub,
    })
  ).toString("base64url");
  const data = `${header}.${claim}`;
  const signer = createSign("RSA-SHA256");
  signer.update(data);
  const signature = signer.sign(createPrivateKey(sa.private_key), "base64url");
  const assertion = `${data}.${signature}`;

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    signal: AbortSignal.timeout(GMAIL_TIMEOUT_MS),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Gmail auth ${res.status} ${detail.slice(0, 200)}`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) throw new Error("Gmail auth : access_token manquant");
  const token = json.access_token;
  tokenCache.set(sub.toLowerCase(), { token, exp: now + (json.expires_in || 3600) });
  return token;
}

/** Boîte lue en premier, puis les alias et la boîte personnelle de l’agence. */
export function gmailMailboxSubjects() {
  return mailboxSubjects(impersonateEmail() || "");
}

async function gmailApi(path: string, init?: RequestInit, mailbox?: string): Promise<Response> {
  const box = mailbox || impersonateEmail() || undefined;
  if (!gmailPriorityActive() && (await gmailCoolingDown({ mailbox: box }))) throw gmailCooldownError();
  const token = await accessToken(mailbox);
  const res = await fetch(`${GMAIL_API}${path}`, {
    ...init,
    headers: {
      ...(init?.headers || {}),
      authorization: `Bearer ${token}`,
    },
    signal: init?.signal ?? AbortSignal.timeout(GMAIL_TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    const err = new Error(
      `Gmail ${res.status} ${path.split("?")[0]} ${detail.slice(0, 200)}`
    ) as Error & { status?: number; retryAfter?: number | null };
    err.status = res.status;
    if (res.status === 429) {
      err.retryAfter = gmailRetryAfterSeconds(res.headers.get("retry-after"));
      await rememberGmailCooldown(gmailRetryAfter(err), box);
    }
    throw err;
  }
  await noteGmailSuccess(box);
  return res;
}

/** Résout les labels ciblés (nom → id Gmail). Casse et espaces/tirets ignorés. */
export async function resolveLabelIds(
  names: string[]
): Promise<Map<string, string>> {
  const res = await gmailApi(`/labels`);
  const json = (await res.json()) as {
    labels?: { id?: string; name?: string }[];
  };
  return matchGmailLabelIds(names, json.labels || []);
}

export type GmailWatchResult = { historyId: string; expiration: string };

/** Pose / renouvelle le watch Gmail (push Pub/Sub) sur les labels ciblés. */
export async function watchMailbox(
  topicName: string,
  labelIds: string[]
): Promise<GmailWatchResult> {
  const res = await gmailApi(`/watch`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      topicName,
      labelIds,
      labelFilterBehavior: "include",
    }),
  });
  const json = (await res.json()) as { historyId?: string; expiration?: string };
  return {
    historyId: String(json.historyId || ""),
    expiration: String(json.expiration || ""),
  };
}

/** Identifiant d'historique courant de la boîte (re-baseline si le curseur est trop ancien). */
export async function currentHistoryId(mailbox?: string): Promise<string> {
  const res = await gmailApi(`/profile`, undefined, mailbox);
  const json = (await res.json()) as { historyId?: string };
  return String(json.historyId || "");
}

/** Date d’arrivée Gmail, sans le corps. Sert à ne pas ingérer un message antérieur à la coupure. */
export async function messageArrivedAt(id: string, mailbox?: string): Promise<string | null> {
  const res = await gmailApi(`/messages/${encodeURIComponent(id)}?format=minimal`, undefined, mailbox);
  const json = (await res.json()) as { internalDate?: string };
  const ms = Number(json.internalDate);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms).toISOString();
}

export class GmailHistoryTooOldError extends Error {}

/**
 * IDs de messages nouveaux ou relabellisés depuis startHistoryId pour un label.
 * Inclut messageAdded (arrivée) et labelAdded (label appliqué à un mail existant).
 * Lève GmailHistoryTooOldError si le curseur est expiré (404).
 */
export async function listHistoryMessageIds(
  startHistoryId: string,
  labelId?: string,
  mailbox?: string
): Promise<{ messageIds: string[]; historyId: string; threadMessages: { id: string; threadId: string }[] }> {
  const ids = new Set<string>();
  const threadMessages: { id: string; threadId: string }[] = [];
  const seenThreads = new Set<string>();
  let pageToken: string | undefined;
  let latest = startHistoryId;
  do {
    const params = buildGmailHistorySearchParams(startHistoryId, {
      labelId,
      pageToken,
    });
    let res: Response;
    try {
      res = await gmailApi(`/history?${params.toString()}`, undefined, mailbox);
    } catch (err) {
      if ((err as { status?: number }).status === 404) {
        throw new GmailHistoryTooOldError("history_too_old");
      }
      throw err;
    }
    const json = (await res.json()) as {
      history?: GmailHistoryRecord[];
      historyId?: string;
      nextPageToken?: string;
    };
    if (json.historyId) latest = String(json.historyId);
    for (const id of collectHistoryMessageIds(json.history, labelId)) {
      ids.add(id);
    }
    for (const row of collectHistoryThreadMessages(json.history)) {
      if (seenThreads.has(row.id)) continue;
      seenThreads.add(row.id);
      threadMessages.push(row);
    }
    pageToken = json.nextPageToken;
  } while (pageToken);
  return { messageIds: [...ids], historyId: latest, threadMessages };
}

/**
 * Messages arrivés dans une boîte depuis le curseur.
 * Pas les labels posés sur un message déjà là : ça ne rejoue pas le passé.
 */
export async function listMailboxArrivals(
  startHistoryId: string,
  mailbox: string
): Promise<{ messageIds: string[]; historyId: string }> {
  let pageToken: string | undefined;
  let latest = startHistoryId;
  const ids = new Set<string>();
  do {
    const params = buildGmailHistorySearchParams(startHistoryId, { pageToken });
    let res: Response;
    try {
      res = await gmailApi(`/history?${params.toString()}`, undefined, mailbox);
    } catch (err) {
      if ((err as { status?: number }).status === 404) throw new GmailHistoryTooOldError("history_too_old");
      throw err;
    }
    const json = (await res.json()) as {
      history?: GmailHistoryRecord[];
      historyId?: string;
      nextPageToken?: string;
    };
    if (json.historyId) latest = String(json.historyId);
    for (const row of collectHistoryThreadMessages(json.history)) ids.add(row.id);
    pageToken = json.nextPageToken;
  } while (pageToken);
  return { messageIds: [...ids], historyId: latest };
}

/** Messages d'un label, du plus récent au plus ancien (pagination Gmail). */
export async function listMessagesByLabel(
  labelId: string,
  max = 40,
  pageToken?: string
): Promise<{ ids: string[]; nextPageToken?: string }> {
  const params = new URLSearchParams({
    labelIds: labelId,
    maxResults: String(Math.min(Math.max(max, 1), 100)),
  });
  if (pageToken) params.set("pageToken", pageToken);
  const res = await gmailApi(`/messages?${params.toString()}`);
  const json = (await res.json()) as {
    messages?: { id?: string }[];
    nextPageToken?: string;
  };
  return {
    ids: (json.messages || [])
      .map((row) => row.id)
      .filter((id): id is string => Boolean(id)),
    nextPageToken: json.nextPageToken,
  };
}

/** Identifiants d’une recherche Gmail, du plus récent. */
export async function listMessageIdsByQuery(query: string, max = 30, mailbox?: string): Promise<string[]> {
  const params = new URLSearchParams({
    q: query,
    maxResults: String(Math.min(Math.max(max, 1), 50)),
  });
  const res = await gmailApi(`/messages?${params.toString()}`, undefined, mailbox);
  const json = (await res.json()) as { messages?: { id?: string }[] };
  return (json.messages || []).map((row) => row.id).filter((id): id is string => Boolean(id));
}

/** Recherche dans toute la boîte, pas seulement les labels fournisseurs. */
export async function searchInbox(query: string, max = 8): Promise<ParsedGmailMessage[]> {
  const params = new URLSearchParams({ q: query, maxResults: String(max) });
  const res = await gmailApi(`/messages?${params.toString()}`);
  const json = (await res.json()) as { messages?: { id?: string }[] };
  const ids = (json.messages || [])
    .map((row) => row.id)
    .filter((id): id is string => Boolean(id))
    .slice(0, max);
  const messages: ParsedGmailMessage[] = [];
  for (const id of ids) messages.push(await getMessage(id));
  return messages;
}

export async function getMessage(id: string, mailbox?: string): Promise<ParsedGmailMessage> {
  const res = await gmailApi(`/messages/${encodeURIComponent(id)}?format=full`, undefined, mailbox);
  return parseGmailMessage(await res.json());
}

/** En-têtes de fil seulement. Sert à répondre à ce message précis. */
export async function gmailHeaderValues(id: string, mailbox?: string): Promise<GmailHeader[]> {
  const params = new URLSearchParams({ format: "metadata" });
  for (const name of ["Message-ID", "References", "In-Reply-To"]) params.append("metadataHeaders", name);
  const res = await gmailApi(`/messages/${encodeURIComponent(id)}?${params.toString()}`, undefined, mailbox);
  const json = (await res.json()) as { payload?: { headers?: GmailHeader[] } };
  return json.payload?.headers || [];
}

export type GmailThreading = {
  messageId: string;
  references: string;
  inReplyTo: string;
  threadId: string;
};

function threadingOf(message: ParsedGmailMessage): GmailThreading | null {
  const messageId = (message.messageId || "").trim();
  if (!messageId) return null;
  return {
    messageId,
    references: message.references || "",
    inReplyTo: message.inReplyTo || "",
    threadId: message.threadId || "",
  };
}

/**
 * En-têtes de réponse. D’abord les métadonnées, puis le message complet
 * si ce format est refusé ou si Message-ID n’y est pas.
 */
export async function readMessageThreading(messageId: string, mailbox?: string): Promise<GmailThreading | null> {
  const id = messageId.trim();
  if (!id) return null;
  try {
    const headers = await gmailHeaderValues(id, mailbox);
    const messageIdHeader = headerValue(headers, "Message-ID");
    if (messageIdHeader) {
      return {
        messageId: messageIdHeader,
        references: headerValue(headers, "References"),
        inReplyTo: headerValue(headers, "In-Reply-To"),
        threadId: "",
      };
    }
  } catch {
    // 404 d’une autre boîte, ou format metadata refusé.
  }
  try {
    return threadingOf(await getMessage(id, mailbox));
  } catch {
    return null;
  }
}

/** Le message visé dans le fil, sinon le dernier qui a un Message-ID. */
export async function readThreadThreading(
  threadId: string,
  messageId: string | null,
  mailbox?: string
): Promise<GmailThreading | null> {
  const id = threadId.trim();
  if (!id) return null;
  try {
    const messages = await getThread(id, mailbox);
    const wanted = (messageId || "").trim();
    const match =
      (wanted && messages.find((row) => row.id === wanted)) ||
      [...messages].reverse().find((row) => (row.messageId || "").trim());
    return match ? threadingOf(match) : null;
  } catch {
    return null;
  }
}

/** Premier résultat d’une recherche qui porte un Message-ID. */
export async function searchThreading(query: string, mailbox?: string): Promise<GmailThreading | null> {
  const q = query.trim();
  if (!q) return null;
  try {
    const ids = await listMessageIdsByQuery(q, 3, mailbox);
    for (const id of ids) {
      const found = await readMessageThreading(id, mailbox);
      if (found) return found;
    }
  } catch {
    return null;
  }
  return null;
}

/** Tous les messages d'un fil Gmail, pas seulement le premier résultat de recherche. */
export async function getThread(threadId: string, mailbox?: string): Promise<ParsedGmailMessage[]> {
  const res = await gmailApi(`/threads/${encodeURIComponent(threadId)}?format=full`, undefined, mailbox);
  const json = (await res.json()) as { messages?: Parameters<typeof parseGmailMessage>[0][] };
  return (json.messages || []).map((message) => parseGmailMessage(message));
}

export async function getAttachmentBytes(
  messageId: string,
  attachmentId: string,
  mailbox?: string
): Promise<Uint8Array> {
  const res = await gmailApi(
    `/messages/${messageId}/attachments/${attachmentId}`,
    undefined,
    mailbox
  );
  const json = (await res.json()) as { data?: string };
  return new Uint8Array(Buffer.from(String(json.data || ""), "base64url"));
}
