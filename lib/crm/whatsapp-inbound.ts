import type { SupabaseClient } from "@supabase/supabase-js";
import { toE164 } from "./phone";
import { uploadCrmFile } from "./files";
import { redactIngestText } from "./ingest-redact";
import { looksLikePan } from "./pan";
import { formParams, verifyTwilioSignature } from "./twilio-signature";
import { liveConciergeImage, liveWhatsappImage, stayHasPublishedCover } from "./concierge-notices";
import { ensureTripShareCode } from "./trip-share-code";
import { CONCIERGE_BUBBLE_DELAY_MS } from "../concierge/bubbles";
import { noteWhatsappBotMessage } from "./whatsapp-bot-webhook";
import { whatsappCallbackFailure, withConciergeSignature } from "./whatsapp";
import { formatWhatsappText, lastOutboundAskedConfirm } from "./concierge-whatsapp-format";
import {
  conciergeWhatsappCarouselEnabled,
  parseHotelChoice,
  planHotelCatalog,
  sendHotelCarousel,
  type HotelCarouselCard,
} from "./concierge-hotel-carousel";
import {
  conciergeInteractiveEnabled,
  hotelRoomInteractive,
  interactiveInboundText,
  readWhatsappInteractive,
  resolveConciergeInteractive,
  sendConciergeInteractive,
} from "./concierge-whatsapp-interactive";
import {
  accessLinkReply,
  agencyHandoffSentence,
  buildConciergeDossier,
  dropUnrecordedHandoff,
  HANDOFF_LABELS,
  isConciergeStop,
  isSimpleThanks,
  leadReply,
  messageLanguage,
  panRefusedReply,
  pieceSavedLine,
  voiceNoteUnheardReply,
  rateLimitedReply,
  replyClaimsAgencyHandoff,
  sharedPhoneReply,
  type ConciergePending,
  type HandoffKind,
} from "./whatsapp-concierge";
import { agencyRequestBody, declinesAgencyOffer, type ConciergeGenerator, type ConciergeHistoryTurn } from "./whatsapp-conversation";
import { signalWhatsappTyping } from "./whatsapp-typing";
import { planPhase2 } from "./concierge-phase2";
import { knowledgeSeed, type KnowledgeChunk } from "./concierge-knowledge";
import type { PlannedFollowup, ProposalDraft, TripBrief } from "./concierge-journey";
import type { QualityMark } from "./concierge-quality";
import { sessionAddress } from "./whatsapp-session";
import { conciergeMaySpeakDuringReplyPause } from "./concierge-autonomy";
import { humanPauseUntil, replyPauseUntil, threadHoldKind } from "./whatsapp-takeover";
import {
  inboundAudio,
  normalizeAudioType,
  toPlayableVoice,
  transcribeWhatsappAudio,
  voiceNoteStoragePath,
  voiceNoteText,
  VOICE_NOTE_UNAVAILABLE,
  withoutUnheardVoice,
} from "./whatsapp-voice";
import { schemaMissesColumn } from "./whatsapp-inbox";
import { applyClientBookingScope } from "./company-role";
import { clientBookingScope } from "./company-peers";
import { filledLoyaltyLabels, loyaltyFromCustomer } from "./loyalty";
import {
  commitClientChange,
  matchClientWrite,
  parseClientSpaceWrite,
  type ConciergeTraveler,
  type PlannedClientWrite,
} from "./concierge-client-write";
import { classifyClientSpace } from "./client-space-catalog";
import { customersMatchingShareHint, performClientSpace, shareNameList, sharePersonLabel } from "./concierge-space";
import { replyClaimsEmptyPromise, type AuthorizationCheckIntent } from "./concierge-authorization";
import { pieceStayTarget } from "./whatsapp-piece-link";
import { companionSafeText } from "./travel-whatsapp-audience";
import type { AgentAction, AgentContext } from "./concierge-agent";
import { heldStaysFromRaw } from "./concierge-travel-ask";
import { packFlightWishes, unpackFlightWishes } from "./concierge-flight-pick";
import { runConciergeHotelBook } from "./concierge-hotel-book-run";
import { originalRepliedSid, quotedBodyFromHistory } from "./whatsapp-quote";
import { BRIEF_IDLE_MS } from "./concierge-brief";
import { CONVERSATION_HISTORY_LIMIT } from "./concierge-history";
import { cleanMemoryFact, memoryFactBlocked, memoryKind, type ConciergeMemoryFact } from "./concierge-memory";

export type WhatsappMessageInsert = {
  customer_id: string | null;
  booking_id: string | null;
  direction: "inbound" | "outbound";
  template_key: string | null;
  body: string;
  twilio_sid: string | null;
  status: "received" | "sent" | "failed";
  error: string | null;
  phone?: string | null;
  tools?: string[] | null;
  author_staff_id?: string | null;
  media_path?: string | null;
  media_url?: string | null;
  /** Texte entendu. Null si la transcription a échoué. */
  transcript?: string | null;
};

export type WhatsappRequestInsert = {
  customer_id: string | null;
  phone: string | null;
  booking_id: string | null;
  message_id: string | null;
  kind: HandoffKind;
  body: string;
  status: "open";
};

export type WhatsappCompanion = {
  customerId: string;
  firstName: string | null;
  bookingIds: string[];
  /** Stop de ce numéro. Absent des anciens branchements. */
  id?: string;
};

export type WhatsappCustomer = { id: string; first_name: string | null; email?: string | null };

export type WhatsappPieceResult = "saved" | "pan" | "skipped";

export type WhatsappThreadRow = {
  direction: "inbound" | "outbound";
  body: string;
  twilio_sid: string | null;
  created_at: string;
};

export type WhatsappStore = {
  findBySid(sid: string): Promise<boolean>;
  /** Accusé Twilio : le message sortant déjà journalisé, pour le repli carrousel. */
  findOutboundMessage?(sid: string): Promise<{
    template_key: string | null;
    phone: string | null;
    customer_id: string | null;
    booking_id: string | null;
    status: string | null;
    body: string;
  } | null>;
  /** Message cité (swipe-to-reply), même fil. */
  findQuotedMessage?(sid: string, phone: string): Promise<{ body: string } | null>;
  customersByPhone(e164: string): Promise<WhatsappCustomer[]>;
  loadDossier(customerId: string): Promise<
    Parameters<typeof buildConciergeDossier>[0] & {
      hotelAccess?: {
        hotel_booking_enabled: boolean;
        hotel_demo: boolean;
        hotel_direct_live: boolean;
        hotel_le_api_booking: boolean;
      } | null;
      hotelGuest?: {
        first_name: string | null;
        last_name: string | null;
        email: string | null;
        stripe_customer_id: string | null;
      } | null;
    }
  >;
  insertMessage(
    row: WhatsappMessageInsert
  ): Promise<{ id: string } | { duplicate: true }>;
  insertRequest(row: WhatsappRequestInsert): Promise<void>;
  optOut?(customerId: string): Promise<void>;
  /** Stop du numéro d’un accompagnant. Ne touche pas l’opt-in du titulaire. */
  optOutCompanion?(phone: string): Promise<void>;
  savePiece?(input: {
    customerId: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<WhatsappPieceResult>;
  /** Même fichier, sur le dossier nommé. Invisible tant qu’un humain ne l’a pas montré. */
  attachHiddenPiece?(input: {
    customerId: string;
    path: string;
    bookingId: string;
    travelerId: string | null;
    contentType: string;
  }): Promise<void>;
  /** Même envoi que le bouton Vérifier l’ESTA ou l’ETA. */
  requestAuthorizationCheck?(input: AuthorizationCheckIntent): Promise<{ ok: boolean }>;
  recentThread?(customerId: string, phone?: string | null): Promise<WhatsappThreadRow[]>;
  /** Les 40 derniers messages, sans limite d’âge. Distinct de la rafale. */
  conversationHistory?(customerId: string, phone?: string | null): Promise<WhatsappThreadRow[]>;
  searchWhatsappHistory?(
    customerId: string,
    phone: string | null,
    input: { query?: string; destination?: string; depuis?: string; jusqua?: string }
  ): Promise<{ direction: "inbound" | "outbound"; body: string; at: string | null }[]>;
  loadMemory?(customerId: string): Promise<ConciergeMemoryFact[]>;
  saveMemory?(
    customerId: string,
    row: { kind: string; fact: string; source?: string }
  ): Promise<{ saved: boolean }>;
  tagMessage?(id: string, bookingId: string): Promise<void>;
  /** Accompagnateur dont le téléphone n’est pas celui de la fiche. Séjours liés seulement. */
  companionByPhone?(e164: string): Promise<WhatsappCompanion | null>;
  /** Faux si un humain a repris le fil et que la pause tient encore. */
  threadOpen?(phone: string): Promise<boolean>;
  /** hold : Reprendre la main. reply : réponse ponctuelle. Absent : threadOpen suffit. */
  threadHold?(phone: string): Promise<"open" | "hold" | "reply">;
  pauseThread?(phone: string, customerId: string | null, kind?: "hold" | "reply"): Promise<void>;
  loadBrief?(phone: string): Promise<TripBrief | null>;
  saveBrief?(brief: TripBrief, customerId: string | null): Promise<void>;
  insertProposal?(row: ProposalDraft & { phone: string; customerId: string | null; bookingId: string | null }): Promise<void>;
  loadAgentContext?(customerId: string, bookingIds: string[]): Promise<AgentContext>;
  runAgentActions?(input: { customerId: string; phone: string; actions: AgentAction[] }): Promise<void>;
  openHotelCase?(input: {
    customerId: string;
    phone: string;
    bookingId: string | null;
    clientAsk: string;
    proposal: ProposalDraft;
  }): Promise<void>;
  insertQuality?(marks: QualityMark[]): Promise<void>;
  /** Savoir publié. Tableau vide si la migration n’est pas là : l’appelant reprend le dépôt. */
  loadKnowledge?(): Promise<KnowledgeChunk[]>;
  saveFollowups?(phone: string, customerId: string | null, rows: PlannedFollowup[]): Promise<void>;
  updateStatus?(sid: string, status: string, error?: string | null): Promise<void>;
  /** Chemin de la dernière pièce enregistrée, puis oublié. */
  takePiecePath?(): string | null;
  /** Demandes encore ouvertes, pour ne pas les oublier au tour suivant. */
  openRequests?(customerId: string): Promise<ConciergePending[]>;
  /** Voyageurs des séjours de ce client. `bookingIds` limite à l’accompagnateur. */
  loadParty?(customerId: string, bookingIds?: string[] | null): Promise<ConciergeTraveler[]>;
  /** Séjour nommé, pour un membre de l’équipe qui n’est pas le client. */
  loadPartyByReference?(reference: string): Promise<ConciergeTraveler[]>;
  /** Client nommé par l’équipe. `ask` si personne, ou plusieurs. */
  loadPartyByClientName?(name: string): Promise<{ party: ConciergeTraveler[] } | { ask: string }>;
  /** Membre de l’équipe, téléphone E.164. Absent ou ambigu : null. */
  staffByPhone?(e164: string): Promise<{ id: string } | null>;
  /** Écriture espace client, déjà décidée. */
  commitClientWrite?(input: {
    plan: PlannedClientWrite;
    staffId?: string | null;
    piecePath?: string | null;
  }): Promise<
    { ok: true; summary: string; bookingId: string | null; customerId: string } | { ok: false; message: string }
  >;
  /** Autre geste de l’espace client, mêmes règles que la page. */
  performSpace?(input: {
    actionId: string;
    message: string;
    customerId: string;
    holder: boolean;
    staff: boolean;
    staffId: string | null;
    party: ConciergeTraveler[];
    hasFile: boolean;
    piecePath: string | null;
    name: string | null;
    reference: string | null;
    access: boolean;
    tool: string;
  }): Promise<{
    ok: boolean;
    summary: string;
    bookingId: string | null;
    handoff: HandoffKind | null;
    access: boolean;
    tool: string;
  }>;
  /** Chemin de la dernière pièce, sans l’oublier. */
  peekPiecePath?(): string | null;
  /** Note vocale, même coffre que les pièces, sans l’ajouter au coffre identité. */
  saveVoiceNote?(input: {
    customerId: string | null;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<{ path: string } | null>;
};

const PIECE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

const PIECE_MARK = "Pièce reçue sur WhatsApp.";

/** Vrai si le fichier contient un PAN. Ne journalise pas les chiffres. */
export function bytesContainPan(bytes: Uint8Array) {
  const text = Buffer.from(bytes).toString("latin1");
  const matches = text.match(/\d(?:[ \t.-]?\d){12,18}/g) || [];
  return matches.some((raw) => looksLikePan(raw));
}

export function pieceContentType(value: string | null | undefined) {
  const type = (value || "").split(";")[0].trim().toLowerCase();
  return PIECE_TYPES.has(type) ? type : null;
}

export async function downloadTwilioMedia(input: {
  url: string;
  accountSid: string;
  authToken: string;
  fetchImpl?: typeof fetch;
}) {
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "api.twilio.com") return null;
  const auth = Buffer.from(`${input.accountSid}:${input.authToken}`).toString("base64");
  const response = await (input.fetchImpl || fetch)(parsed.toString(), {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!response.ok) return null;
  const contentType = pieceContentType(response.headers.get("content-type"));
  if (!contentType) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > 8_000_000) return null;
  return { bytes, contentType };
}

const phoneTurns = new Map<string, Promise<void>>();

/** Un fil répond à un message à la fois. Le suivant relit l’historique avant de générer. */
export async function acquirePhoneTurn(phone: string) {
  const previous = phoneTurns.get(phone) || Promise.resolve();
  let release = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  phoneTurns.set(
    phone,
    previous.then(() => current)
  );
  await previous;
  return () => {
    release();
    if (phoneTurns.get(phone) === current) phoneTurns.delete(phone);
  };
}

export function replyRepeatsPrevious(reply: string, previous: string) {
  const clean = (value: string) =>
    value
      .replace(/\n+Le Concierge(?:\s*-\s*Travel BA)?\.?\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const next = clean(reply);
  const last = clean(previous);
  if (!next || !last) return false;
  return next === last;
}

/** Le dernier message du paquet répond, avec le texte des précédents. */
export function burstReply(sid: string, rows: WhatsappThreadRow[]) {
  if (!rows.length) return { send: true as const, text: null as string | null };
  const index = rows.findIndex((row) => row.twilio_sid === sid);
  if (index === -1) return { send: true as const, text: null as string | null };
  if (rows.slice(index + 1).some((row) => row.direction === "inbound")) {
    return { send: false as const, text: null as string | null };
  }
  let start = 0;
  rows.forEach((row, i) => {
    if (row.direction === "outbound" && i < index) start = i + 1;
  });
  const text = rows
    .slice(start, index + 1)
    .filter((row) => row.direction === "inbound")
    .map((row) => row.body.trim())
    .filter(Boolean)
    .join("\n");
  return { send: true as const, text };
}

export function phoneFromWhatsapp(from: string | null | undefined) {
  const raw = (from || "").replace(/^whatsapp:/i, "").trim();
  if (!raw) return null;
  return toE164(raw, "FR");
}

/** Le téléphone d’équipe est reconnu en E.164, même s’il est saisi au format national. Deux fiches : personne. */
export function matchStaffByPhone(rows: { id: string; phone: string | null }[], e164: string) {
  const target = toE164(e164, "FR");
  if (!target) return null;
  const hits = rows.filter((row) => toE164(row.phone || "", "FR") === target);
  if (hits.length !== 1) return null;
  return { id: hits[0].id };
}

function inboundBody(params: Record<string, string>) {
  const text = interactiveInboundText(readWhatsappInteractive(params));
  if (text) return text;
  const media = Number(params.NumMedia || "0");
  if (Number.isFinite(media) && media > 0) return "Document reçu sur WhatsApp.";
  return "";
}

function prefixSigned(signed: string, line: string) {
  const body = signed
    .split("\n")
    .filter((row) => !/^le concierge\.?$/i.test(row.trim()))
    .join("\n")
    .trim();
  return withConciergeSignature(`${line}\n${body}`.trim());
}

function statusCallbackOnly(params: Record<string, string>) {
  return Boolean(params.MessageStatus) && !inboundBody(params);
}

type DossierRaw = Awaited<ReturnType<WhatsappStore["loadDossier"]>>;

/** L’accompagnateur ne voit que ses séjours. Pas l’encours, pas le coffre du titulaire. */
export function scopeCompanionDossier(raw: DossierRaw, bookingIds: string[]): DossierRaw {
  const ids = new Set(bookingIds);
  const bookings = (raw.bookings || []).filter((booking) => ids.has(booking.id));
  return {
    ...raw,
    bookings,
    items: (raw.items || []).filter((item) => ids.has(item.booking_id)),
    bookingDocuments: (raw.bookingDocuments || []).filter((doc) => ids.has(doc.booking_id)),
    visaRequests: (raw.visaRequests || []).filter((row) => ids.has(row.booking_id)),
    authorizations: (raw.authorizations || []).filter((row) => ids.has(row.bookingId)),
    travelers: (raw.travelers || []).filter((row) => ids.has(row.bookingId)),
    transactions: [],
    balances: [],
    travelDocuments: [],
  };
}

/** Seuls `1` et `true` ouvrent la réponse automatique. Tout le reste, y compris l’absence, la coupe. */
export function conciergeAutoreplyEnabled(env: Record<string, string | undefined> = process.env) {
  const raw = (env.CONCIERGE_AUTOREPLY || "").trim().toLowerCase();
  return raw === "1" || raw === "true";
}

export function whatsappPieceInsert(input: { customerId: string; path: string; contentType: string; ext: string }) {
  return {
    customer_id: input.customerId,
    doc_type: "other" as const,
    storage_path: input.path,
    file_name: `piece-whatsapp.${input.ext}`,
    mime_type: input.contentType,
  };
}

async function replayHotelCatalogFallback(input: {
  outbound: {
    phone: string | null;
    customer_id: string | null;
    booking_id: string | null;
  };
  send: (message: { to: string; body: string; mediaUrl?: string | null }) => Promise<{
    ok: boolean;
    sid?: string;
    detail?: string;
  }>;
  store: WhatsappStore;
  fetchImpl?: typeof fetch;
  bubbleDelayMs: number;
}) {
  const e164 = (input.outbound.phone || "").trim();
  if (!e164) return;
  const brief = (await input.store.loadBrief?.(e164)) || null;
  const hotels = brief?.hotelPick || [];
  const plan = planHotelCatalog({
    hotels,
    destination: brief?.destination || hotels[0]?.city || hotels[0]?.hotelName || "",
    checkIn: brief?.start || "",
    checkOut: brief?.end || "",
    adults: brief?.travellers || 2,
  });
  if (!plan) return;
  const to = sessionAddress(e164);
  if (!to) return;
  const introSent = await input.send({ to, body: plan.fallback.intro, mediaUrl: null });
  await input.store.insertMessage({
    customer_id: input.outbound.customer_id,
    booking_id: input.outbound.booking_id,
    direction: "outbound",
    template_key: "chat",
    body: plan.fallback.intro,
    twilio_sid: introSent.ok ? introSent.sid || null : null,
    status: introSent.ok ? "sent" : "failed",
    error: introSent.ok ? null : introSent.detail || "rejected",
    phone: e164,
    tools: null,
    media_url: null,
  });
  for (const bubble of plan.fallback.bubbles) {
    if (input.bubbleDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, input.bubbleDelayMs));
    const live = (await liveWhatsappImage(bubble.mediaUrl, input.fetchImpl)) || bubble.mediaUrl;
    const photoSent = await input.send({ to, body: bubble.body, mediaUrl: live });
    await input.store.insertMessage({
      customer_id: input.outbound.customer_id,
      booking_id: input.outbound.booking_id,
      direction: "outbound",
      template_key: "chat",
      body: bubble.body,
      twilio_sid: photoSent.ok ? photoSent.sid || null : null,
      status: photoSent.ok ? "sent" : "failed",
      error: photoSent.ok ? null : photoSent.detail || "rejected",
      phone: e164,
      tools: null,
      media_url: photoSent.ok ? live : null,
    });
  }
  if (input.bubbleDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, input.bubbleDelayMs));
  const closing = withConciergeSignature(plan.closing);
  const closingSent = await input.send({ to, body: closing, mediaUrl: null });
  await input.store.insertMessage({
    customer_id: input.outbound.customer_id,
    booking_id: input.outbound.booking_id,
    direction: "outbound",
    template_key: "chat",
    body: closing,
    twilio_sid: closingSent.ok ? closingSent.sid || null : null,
    status: closingSent.ok ? "sent" : "failed",
    error: closingSent.ok ? null : closingSent.detail || "rejected",
    phone: e164,
    tools: null,
    media_url: null,
  });
}

export async function receiveWhatsappWebhook(input: {
  url: string;
  signature: string | null;
  params: URLSearchParams | Record<string, string>;
  authToken: string | null | undefined;
  accountSid?: string | null;
  burstWaitMs?: number;
  fetchImpl?: typeof fetch;
  openAccess?(customer: WhatsappCustomer): Promise<string | null>;
  converse?: ConciergeGenerator;
  /** Faux : pas d’appel au modèle. Le routeur répond quand même. */
  allow?: (phone: string) => Promise<boolean>;
  /** Numéro de l’agence. Un message qui en part est une prise de main, sans réponse du bot. */
  agencyFrom?: string | null;
  alert?: (row: WhatsappRequestInsert) => Promise<void>;
  /** Réponse du Concierge. Coupé par défaut (`CONCIERGE_AUTOREPLY`). */
  autoreply?: boolean;
  /** Pause entre deux bulles. Défaut 1,2 s. */
  bubbleDelayMs?: number;
  /** Indicateur de saisie WhatsApp. Absent : on n’appelle pas Twilio. */
  typingFetch?: typeof fetch;
  /** Instant du message. Les tests figent le jeudi. */
  now?: Date;
  env?: Record<string, string | undefined>;
  searchHotels?: import("./concierge-hotel-search").HotelStaySearchFn;
  engineGenerate?: import("./concierge-engine").EngineGenerate;
  /** Transcription. Défaut : OpenAI, langue automatique. */
  transcribeAudio?: (input: { bytes: Uint8Array; contentType: string }) => Promise<string | null>;
  /** Fichier à stocker. Défaut : Ogg Opus converti en WAV pour le mobile. */
  prepareAudio?: (input: { bytes: Uint8Array; contentType: string }) => Promise<{ bytes: Uint8Array; contentType: string }>;
  store: WhatsappStore;
  /**
   * Avant de répondre. `stop` : la remise au Concierge a déjà traité ce message
   * (ou une réponse est déjà partie). `continue` : la pause habituelle s’applique.
   */
  beforeReply?(phone: string): Promise<"stop" | "continue">;
  /**
   * Après le traitement. Le moteur ombre calcule ici, sans envoi.
   * Absent : le parcours actuel ne change pas.
   */
  observe?(event: {
    customerId: string | null;
    firstName: string;
    phone: string;
    messageId: string;
    message: string;
    now: Date;
    bookingIds: string[] | null;
  }): Promise<void>;
  send(message: { to: string; body: string; mediaUrl?: string | null }): Promise<{
    ok: boolean;
    sid?: string;
    detail?: string;
  }>;
}): Promise<{ status: number }> {
  const token = input.authToken?.trim() || "";
  if (!token) return { status: 503 };
  const autoreply = input.autoreply ?? conciergeAutoreplyEnabled(input.env);
  const params = formParams(input.params);
  if (!verifyTwilioSignature({ authToken: token, url: input.url, params, signature: input.signature })) {
    return { status: 403 };
  }
  if (statusCallbackOnly(params)) {
    const sid = (params.MessageSid || "").trim();
    const state = (params.MessageStatus || "").trim();
    const failure = whatsappCallbackFailure(state, params.ErrorCode, params.ErrorMessage, params.ChannelStatusMessage);
    const outbound = sid && input.store.findOutboundMessage ? await input.store.findOutboundMessage(sid) : null;
    if (sid && state) await input.store.updateStatus?.(sid, state, failure);
    if (failure && outbound?.template_key === "hotel_carousel" && outbound.status !== "failed") {
      try {
        await replayHotelCatalogFallback({
          outbound,
          send: input.send,
          store: input.store,
          fetchImpl: input.fetchImpl,
          bubbleDelayMs: input.bubbleDelayMs ?? 0,
        });
      } catch (err) {
        console.error("[whatsapp-concierge] repli carrousel", err instanceof Error ? err.name : "error");
      }
    }
    return { status: 200 };
  }

  const sid = (params.MessageSid || "").trim();
  if (!sid) return { status: 400 };
  if (await input.store.findBySid(sid)) return { status: 200 };

  const typing =
    input.typingFetch && input.accountSid
      ? signalWhatsappTyping({
          messageSid: sid,
          accountSid: input.accountSid,
          authToken: token,
          fetchImpl: input.typingFetch,
        })
      : Promise.resolve();
  const done = async (status: number) => {
    await typing;
    return { status };
  };

  const e164 = phoneFromWhatsapp(params.From);
  const to = e164 ? sessionAddress(e164) : null;
  const caption = interactiveInboundText(readWhatsappInteractive(params));
  if (!to || !e164) return done(200);

  const agency = phoneFromWhatsapp(input.agencyFrom);
  if (agency && e164 === agency) {
    const clientPhone = phoneFromWhatsapp(params.To);
    const holders = clientPhone ? await input.store.customersByPhone(clientPhone) : [];
    const holder = holders.length === 1 ? holders[0] : null;
    const voice = await captureInboundVoice({
      params,
      customerId: holder?.id || null,
      accountSid: input.accountSid || "",
      authToken: token,
      fetchImpl: input.fetchImpl,
      transcribeAudio: input.transcribeAudio,
      prepareAudio: input.prepareAudio,
      saveVoiceNote: input.store.saveVoiceNote?.bind(input.store),
    });
    const body = voice
      ? inboundJournal({ caption, voice, mediaOnly: !caption && Boolean(inboundAudio(params)), piece: null })
      : redactIngestText(caption || inboundBody(params) || "Message vide.");
    await input.store.insertMessage({
      customer_id: holder?.id || null,
      booking_id: null,
      direction: "outbound",
      template_key: "staff",
      body,
      twilio_sid: sid,
      status: "received",
      error: null,
      phone: clientPhone,
      media_path: voice?.path || null,
      transcript: voice?.transcript || null,
    });
    if (clientPhone) await input.store.pauseThread?.(clientPhone, holder?.id || null, "reply");
    return done(200);
  }

  const customers = await input.store.customersByPhone(e164);
  let customer = customers.length === 1 ? customers[0] : null;
  let companion: WhatsappCompanion | null = null;
  if (!customer && customers.length === 0) {
    companion = (await input.store.companionByPhone?.(e164)) || null;
    if (companion) customer = { id: companion.customerId, first_name: companion.firstName };
  }
  const mediaCount = Number(params.NumMedia || "0");
  const mediaOnly = !(params.Body || "").trim() && Number.isFinite(mediaCount) && mediaCount > 0;
  const companionPiece = Boolean(companion && mediaCount > 0);
  let piece: WhatsappPieceResult | null = null;
  if (!companionPiece && customer && mediaCount > 0 && input.store.savePiece && input.accountSid && token) {
    piece = await storeInboundPieces({
      params,
      customerId: customer.id,
      accountSid: input.accountSid,
      authToken: token,
      fetchImpl: input.fetchImpl,
      savePiece: input.store.savePiece.bind(input.store),
    });
  }
  const voice = await captureInboundVoice({
    params,
    customerId: customer?.id || null,
    accountSid: input.accountSid || "",
    authToken: token,
    fetchImpl: input.fetchImpl,
    transcribeAudio: input.transcribeAudio,
    prepareAudio: input.prepareAudio,
    saveVoiceNote: input.store.saveVoiceNote?.bind(input.store),
  });

  const journal = inboundJournal({ caption, voice, mediaOnly, piece });
  const clientText = journal;

  const piecePath =
    piece === "saved" ? input.store.peekPiecePath?.() ?? input.store.takePiecePath?.() ?? null : null;
  if (piece === "saved" && input.store.peekPiecePath) input.store.takePiecePath?.();
  let linkedBooking: string | null = null;
  if (piece === "saved" && piecePath && customer && input.store.attachHiddenPiece) {
    try {
      const history = (await input.store.conversationHistory?.(customer.id, e164)) || [];
      const loaded = await input.store.loadDossier(customer.id);
      const raw = companion ? scopeCompanionDossier(loaded, companion.bookingIds) : loaded;
      const target = pieceStayTarget({
        message: caption,
        history: history.map((row) => ({ direction: row.direction, body: row.body })),
        stays: (raw.bookings || []).map((stay) => ({
          id: stay.id,
          reference: stay.reference,
          destination: stay.destination,
          title: stay.title,
        })),
        travelers: raw.travelers || [],
      });
      if (target) {
        const declared = (params.MediaContentType0 || "application/octet-stream").split(";")[0].trim();
        await input.store.attachHiddenPiece({
          customerId: customer.id,
          path: piecePath,
          bookingId: target.bookingId,
          travelerId: target.travelerId,
          contentType: declared,
        });
        linkedBooking = target.bookingId;
      }
    } catch (err) {
      console.error("[whatsapp-concierge] piece", err instanceof Error ? err.name : "error");
    }
  }

  const inbound = await input.store.insertMessage({
    customer_id: customer?.id || null,
    booking_id: linkedBooking,
    direction: "inbound",
    template_key: null,
    body: journal,
    twilio_sid: sid,
    status: "received",
    error: null,
    phone: e164,
    media_path: voice?.path || (piece === "saved" ? piecePath : null),
    transcript: piece === "pan" ? null : voice?.transcript || null,
  });
  if ("duplicate" in inbound) return done(200);

  const emitShadow = async (message: string) => {
    if (!input.observe || !customer) return;
    try {
      await input.observe({
        customerId: customer.id,
        firstName: customer.first_name || "",
        phone: e164,
        messageId: inbound.id,
        message: message.slice(0, 1500),
        now: input.now ?? new Date(),
        bookingIds: companion?.bookingIds ?? null,
      });
    } catch (err) {
      console.error("[concierge-engine] ombre", err instanceof Error ? err.name : "error");
    }
  };

  if (companionPiece && companion) {
    await input.store.insertRequest({
      customer_id: customer?.id || null,
      phone: e164,
      booking_id: companion.bookingIds.length === 1 ? companion.bookingIds[0] : null,
      message_id: inbound.id,
      kind: "question",
      body: "Pièce reçue d’un accompagnant. Elle n’est pas déposée sur la fiche du titulaire.",
      status: "open",
    });
  }

  if (input.beforeReply) {
    const gate = await input.beforeReply(e164);
    if (gate === "stop") return done(200);
  }

  const hold = input.store.threadHold
    ? await input.store.threadHold(e164)
    : (await input.store.threadOpen?.(e164)) === false
      ? "hold"
      : "open";
  if (customer && hold === "hold") {
    await emitShadow(journal);
    return done(200);
  }
  if (customer && hold === "reply" && !conciergeMaySpeakDuringReplyPause(journal)) {
    await emitShadow(journal);
    return done(200);
  }

  if (!autoreply) {
    await holdInboundForAgency({
      store: input.store,
      alert: input.alert,
      customer,
      shared: customers.length > 1,
      phone: e164,
      messageId: inbound.id,
      body: journal,
    });
    await emitShadow(journal);
    return done(200);
  }

  let said = journal;
  const releaseTurn = customer ? await acquirePhoneTurn(e164) : () => {};
  try {
  if (customer && input.store.recentThread) {
    const wait = input.burstWaitMs || 0;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const decision = burstReply(sid, await input.store.recentThread(customer.id, e164));
    if (!decision.send) return done(200);
    if (decision.text) said = decision.text;
  }
  if (voice?.failed) said = withoutUnheardVoice(said);
  const voiceUnheard = Boolean(voice?.failed) && !said.trim();
  if (customer && isSimpleThanks(said) && input.store.conversationHistory) {
    const history = await input.store.conversationHistory(customer.id, e164);
    const lastOut = [...history].reverse().find((row) => row.direction === "outbound" && row.body.trim());
    const at = lastOut?.created_at ? new Date(lastOut.created_at).getTime() : 0;
    const nowMs = (input.now ?? new Date()).getTime();
    const awaitingConfirm = lastOutboundAskedConfirm(history);
    if (!awaitingConfirm && at && nowMs - at < 3 * 60 * 1000) return done(200);
  }

  let bookingId: string | null = linkedBooking;
  let handoff: HandoffKind | null = null;
  let prior: ConciergeHistoryTurn[] = [];
  let briefDossier: ReturnType<typeof buildConciergeDossier> | null = null;
  let answered = clientText;
  let tools: string[] | null = linkedBooking ? ["ajouter_piece"] : null;
  let authorizationCheck: AuthorizationCheckIntent | null = null;
  let reply = leadReply(messageLanguage(clientText));
  let turnMessages: string[] | null = null;
  let mediaUrl: string | null = null;
  let mediaUrls: string[] = [];
  let photoCaptions: string[] = [];
  let hotelCatalog: import("./concierge-hotel-carousel").HotelCatalogPlan | null = null;
  let interactive: import("./concierge-whatsapp-interactive").ConciergeInteractive | null = null;
  const lang = messageLanguage(clientText);
  const allowed = input.allow ? await input.allow(e164) : true;
  const canWrite = Boolean((input.store.loadParty && input.store.commitClientWrite) || input.store.performSpace);
  const staffId =
    canWrite && customers.length <= 1 && input.store.staffByPhone
      ? (await input.store.staffByPhone(e164))?.id || null
      : null;
  const clientWrite =
    canWrite && piece !== "pan" && !voiceUnheard
      ? await applyClientSpaceWrite({
          store: input.store,
          message: said,
          hasFile: piece === "saved",
          customer,
          companion,
          staffId,
          piecePath,
        })
      : null;

  if (clientWrite) {
    let text = clientWrite.summary;
    if (clientWrite.access && customer && !companion) {
      const url = (await input.openAccess?.(customer)) || null;
      if (url?.startsWith("https://")) text = `${text}\n${url}`;
    }
    reply = withConciergeSignature(text);
    bookingId = clientWrite.bookingId;
    tools = clientWrite.tools;
    handoff = clientWrite.handoff;
  } else if (!customer) {
    if (customers.length > 1) {
      reply = sharedPhoneReply(lang);
      handoff = "question";
    } else {
      handoff = "lead";
    }
  } else if (piece === "pan") {
    reply = panRefusedReply(lang);
  } else if (voiceUnheard) {
    reply = voiceNoteUnheardReply(messageLanguage(caption));
  } else {
    const parts = said
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const stopping = parts.some((line) => isConciergeStop(line));
    const hadPiece = piece === "saved" || parts.some((line) => line === PIECE_MARK);
    const content = parts.filter((line) => !isConciergeStop(line) && line !== PIECE_MARK).join("\n");
    answered = content || said;
    const loaded = await input.store.loadDossier(customer.id);
    const raw = companion ? scopeCompanionDossier(loaded, companion.bookingIds) : loaded;
    const dossier = buildConciergeDossier({ ...raw, firstName: customer.first_name });
    briefDossier = dossier;
    if (!content && hadPiece && !stopping) {
      reply = withConciergeSignature(pieceSavedLine(lang));
    } else {
      const history = input.store.conversationHistory ? await input.store.conversationHistory(customer.id, e164) : [];
      prior = history
        .filter((row) => row.twilio_sid !== sid && !row.body.startsWith("Conversation rendue au Concierge"))
        .slice(-CONVERSATION_HISTORY_LIMIT)
        .map((row) => ({ direction: row.direction, body: row.body, at: row.created_at }));
      const brief = (await input.store.loadBrief?.(e164)) || null;
      const repliedSid = originalRepliedSid(params);
      let quoted: string | null = null;
      if (repliedSid) {
        try {
          const stored = input.store.findQuotedMessage
            ? await input.store.findQuotedMessage(repliedSid, e164)
            : null;
          quoted = (stored?.body || "").trim() || quotedBodyFromHistory(repliedSid, history);
        } catch (err) {
          console.error("[whatsapp-concierge] citation", err instanceof Error ? err.name : "error");
          quoted = quotedBodyFromHistory(repliedSid, history);
        }
      }
      const fields = readWhatsappInteractive(params);
      const resolved = resolveConciergeInteractive({
        fields,
        hotels: brief?.hotelPick,
        flightPick: brief?.flightPick,
      });
      if (resolved?.message) said = resolved.message;
      const choiceSaid = resolved?.message || "";
      const chosen = parseHotelChoice({
        body: said || params.Body,
        buttonText: params.ButtonText,
        buttonPayload: fields.listId || fields.buttonPayload,
        hotels: brief?.hotelPick,
      });
      if (chosen?.message && /^(choisir_|hotel:room:)/.test(fields.listId || fields.buttonPayload || "")) {
        said = chosen.message;
      }
      const storedKnowledge = await input.store.loadKnowledge?.();
      const pending = (await input.store.openRequests?.(customer.id)) || [];
      const agent = input.store.loadAgentContext
        ? await input.store.loadAgentContext(
            customer.id,
            dossier.stays.map((stay) => stay.id)
          )
        : null;
      const memory = input.store.loadMemory ? await input.store.loadMemory(customer.id) : [];
      const phase = await planPhase2({
        phone: e164,
        message: choiceSaid || content || said,
        dossier,
        history: prior,
        brief,
        generate: allowed ? input.converse : undefined,
        knowledge: storedKnowledge?.length ? storedKnowledge : knowledgeSeed(),
        balance: dossier.balances[0]?.balance ?? null,
        currency: dossier.balances[0]?.currency || "EUR",
        now: input.now,
        pending,
        agent,
        engineEnv: input.env,
        searchHotels: input.searchHotels,
        engineGenerate: input.engineGenerate,
        hotelEnv: input.env,
        heldStays: heldStaysFromRaw(raw),
        travelers: (raw.travelers || []).map((row) => ({
          bookingId: row.bookingId,
          firstName: row.firstName,
          lastName: row.lastName,
        })),
        memory,
        searchHistory: input.store.searchWhatsappHistory
          ? (query) => input.store.searchWhatsappHistory!(customer.id, e164, query)
          : undefined,
        saveMemory: input.store.saveMemory ? (row) => input.store.saveMemory!(customer.id, row) : undefined,
        hotelAccess: companion ? null : raw.hotelAccess || null,
        customerId: customer.id,
        quoted,
        bookHotel:
          companion || !raw.hotelAccess
            ? undefined
            : ({ pending, pay }) =>
                runConciergeHotelBook({
                  customer: {
                    id: customer.id,
                    first_name: raw.hotelGuest?.first_name || customer.first_name,
                    last_name: raw.hotelGuest?.last_name || null,
                    email: raw.hotelGuest?.email || customer.email || null,
                    stripe_customer_id: raw.hotelGuest?.stripe_customer_id || null,
                    hotel_booking_enabled: raw.hotelAccess?.hotel_booking_enabled,
                    hotel_demo: raw.hotelAccess?.hotel_demo,
                    hotel_direct_live: raw.hotelAccess?.hotel_direct_live,
                    hotel_le_api_booking: raw.hotelAccess?.hotel_le_api_booking,
                  },
                  pending,
                  pay,
                }),
      });
      const turn = phase.turn;
      tools = turn.tools?.length ? [...new Set([...(linkedBooking ? ["ajouter_piece"] : []), ...turn.tools])] : tools;
      if (phase.webProvider && phase.webProvider !== "none") {
        tools = [...new Set([...(tools || []), `web:${phase.webProvider}`])];
      }
      console.info(
        "[whatsapp-concierge]",
        JSON.stringify({ web: phase.webProvider || "none", tools: tools || [], handoff: turn.handoff })
      );
      bookingId = turn.bookingId || linkedBooking;
      authorizationCheck = turn.authorizationCheck || null;
      handoff = turn.handoff;
      const replyLang = messageLanguage(content || said);
      const limited = !allowed && !turn.handoff && !turn.access && !turn.optOut;
      reply = limited
        ? rateLimitedReply(replyLang)
        : turn.access && !companion
          ? accessLinkReply(replyLang, (await input.openAccess?.(customer)) || null)
          : turn.access && companion
            ? withConciergeSignature("Je transmets votre message à l’agence. Cet échange reste sur les informations de voyage.")
            : turn.text;
      if (!limited && !turn.access && turn.messages?.length) turnMessages = turn.messages;
      if (limited) {
        handoff = null;
        mediaUrl = null;
      } else if (!turn.access) {
        mediaUrl = turn.cover;
        mediaUrls = (turn.mediaUrls || []).filter(Boolean).slice(0, 4);
        photoCaptions = turn.photoCaptions || [];
        hotelCatalog = turn.hotelCatalog || null;
        interactive = turn.interactive || null;
        if (hadPiece) reply = prefixSigned(reply, pieceSavedLine(replyLang));
        if (phase.brief) await input.store.saveBrief?.(phase.brief, customer.id);
        if (phase.proposal) {
          await input.store.insertProposal?.({
            ...phase.proposal,
            phone: e164,
            customerId: customer.id,
            bookingId,
          });
        }
        if (phase.hotelCase && phase.proposal) {
          await input.store.openHotelCase?.({
            customerId: customer.id,
            phone: e164,
            bookingId,
            clientAsk: content || said,
            proposal: phase.proposal,
          });
        }
        if (phase.actions?.length) {
          try {
            await input.store.runAgentActions?.({ customerId: customer.id, phone: e164, actions: phase.actions });
          } catch (err) {
            console.error("[whatsapp-concierge] agent", err instanceof Error ? err.name : "error");
          }
        }
        if (phase.marks.length) await input.store.insertQuality?.(phase.marks.map((mark) => ({ ...mark, phone: e164 })));
        if (phase.followups.length) await input.store.saveFollowups?.(e164, customer.id, phase.followups);
      }
      if (companionPiece && !content) {
        reply = withConciergeSignature("J’ai prévenu l’agence. Cette pièce n’est pas déposée sur la fiche.");
        handoff = "question";
        tools = ["ouvrir_demande"];
      } else if (stopping) {
        if (companion) await input.store.optOutCompanion?.(e164);
        else await input.store.optOut?.(customer.id);
        if (content && !turn.optOut) {
          const stopLine =
            lang === "en"
              ? "The agency’s proactive messages are stopped."
              : lang === "he"
                ? "ההודעות היזומות של הסוכנות הופסקו."
                : "Les messages de l’agence sont coupés.";
          reply = prefixSigned(reply, stopLine);
        }
      }
    }
    if (mediaOnly && piece === "skipped" && !voice) {
      reply = withConciergeSignature(
        lang === "en"
          ? "I couldn’t save that document. You can send it again, or I can ask the agency."
          : lang === "he"
            ? "לא הצלחתי לשמור את המסמך. אפשר לשלוח שוב, או שאעביר לסוכנות."
            : "Je n’ai pas pu enregistrer cette pièce. Vous pouvez la renvoyer, ou j’en parle à l’agence."
      );
      handoff = null;
      mediaUrl = null;
    }
  }

  if (customer && bookingId) await input.store.tagMessage?.(inbound.id, bookingId);

  if (authorizationCheck && customer) {
    let launched = false;
    const launch = input.store.requestAuthorizationCheck;
    try {
      if (launch) launched = (await launch(authorizationCheck)).ok;
    } catch (err) {
      console.error("[whatsapp-concierge] esta", err instanceof Error ? err.name : "error");
    }
    if (launched) {
      tools = [...new Set([...(tools || []), "verifier_esta"])];
    } else {
      handoff = handoff || "question";
      tools = [...new Set([...(tools || []), "ouvrir_demande"])];
      reply = withConciergeSignature(agencyHandoffSentence(messageLanguage(clientText)));
      turnMessages = null;
    }
  }

  if (companion) {
    reply = withConciergeSignature(companionSafeText(reply));
    if (turnMessages) turnMessages = turnMessages.map((line) => companionSafeText(line)).filter((line) => line.trim());
    if (mediaUrl && /mon-compte|\/e\//i.test(mediaUrl)) mediaUrl = null;
  }
  if (mediaUrl) mediaUrl = (await liveWhatsappImage(mediaUrl, input.fetchImpl)) || (await liveConciergeImage(mediaUrl, input.fetchImpl));
  const livePhotos: string[] = [];
  for (const url of mediaUrls) {
    const live = await liveWhatsappImage(url, input.fetchImpl);
    if (live && !livePhotos.includes(live)) livePhotos.push(live);
    if (livePhotos.length >= 4) break;
  }
  if (!mediaUrl && livePhotos[0]) mediaUrl = livePhotos[0];
  const planned = turnMessages;
  let bubbles = (planned && reply === planned.join("\n\n") ? planned : [reply]).filter((line) => line.trim());
  if (bubbles.length > 1) {
    const joined = bubbles
      .join("\n")
      .replace(/(?:^|\n)[ \t]*le concierge(?:\s*-\s*travel ba)?\.?[ \t]*/gi, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    bubbles = [withConciergeSignature(joined)];
  } else if (bubbles.length === 1) {
    bubbles = [withConciergeSignature(formatWhatsappText(bubbles[0]))];
  } else if (reply.trim()) {
    bubbles = [withConciergeSignature(formatWhatsappText(reply))];
  }
  const declined = declinesAgencyOffer(answered, prior);
  if (declined) {
    handoff = null;
    if (bubbles.some((line) => replyClaimsAgencyHandoff(line))) {
      bubbles = [
        withConciergeSignature(
          messageLanguage(answered) === "en"
            ? "Understood. I won’t pass this to the agency."
            : "D’accord, je ne transmets rien à l’agence."
        ),
      ];
    }
  }
  const previousAnswer = [...prior].reverse().find((row) => row.direction === "outbound")?.body || "";
  if (previousAnswer && bubbles.length === 1 && replyRepeatsPrevious(bubbles[0], previousAnswer)) {
    bubbles = [];
  }
  bubbles = bubbles.map((line) => formatWhatsappText(line)).filter((line) => line.trim());
  if (!declined && bubbles.some((line) => replyClaimsAgencyHandoff(line)) && !handoff) handoff = "question";
  if (!declined && bubbles.some((line) => replyClaimsEmptyPromise(line)) && !(tools && tools.length) && !handoff) {
    handoff = "question";
    tools = ["ouvrir_demande"];
  }
  if (handoff) {
    const stay =
      (bookingId ? briefDossier?.stays.find((row) => row.id === bookingId) : null) ||
      (handoff !== "quote" && briefDossier?.stays.length === 1 ? briefDossier.stays[0] : null);
    const stayLine = stay ? [stay.reference, stay.destination || stay.title].filter(Boolean).join(" · ") : null;
    const request: WhatsappRequestInsert = {
      customer_id: customers.length === 1 || companion ? customer?.id || null : null,
      phone: e164,
      booking_id: bookingId,
      message_id: inbound.id,
      kind: handoff,
      body: redactIngestText(
        agencyRequestBody(answered, prior, { stay: stayLine, expected: HANDOFF_LABELS[handoff] })
      ),
      status: "open",
    };
    try {
      const already =
        handoff === "quote" && customer
          ? ((await input.store.openRequests?.(customer.id)) || []).some((row) => row.kind === "quote")
          : false;
      if (!already) {
        await input.store.insertRequest(request);
        try {
          await input.alert?.(request);
        } catch (err) {
          console.error("[whatsapp-concierge] alerte", err instanceof Error ? err.name : "error");
        }
      }
    } catch (err) {
      console.error("[whatsapp-concierge] demande", err instanceof Error ? err.name : "error");
      handoff = null;
      bubbles = bubbles.map((line) =>
        replyClaimsEmptyPromise(line) || replyClaimsAgencyHandoff(line)
          ? dropUnrecordedHandoff(replyClaimsAgencyHandoff(line) ? line : "Je transmets à l’agence.")
          : line
      );
    }
  }
  const delayMs = input.bubbleDelayMs ?? CONCIERGE_BUBBLE_DELAY_MS;
  if (hotelCatalog) {
    const liveCards: HotelCarouselCard[] = [];
    for (const card of hotelCatalog.cards) {
      const live = await liveWhatsappImage(card.media, input.fetchImpl);
      if (live) liveCards.push({ ...card, media: live });
    }
    const liveMedia = new Set(liveCards.map((card) => card.media));
    const livePlan =
      liveCards.length >= 2
        ? {
            ...hotelCatalog,
            cards: liveCards,
            fallback: {
              ...hotelCatalog.fallback,
              bubbles: hotelCatalog.fallback.bubbles.filter((bubble) => liveMedia.has(bubble.mediaUrl)),
            },
          }
        : null;
    if (livePlan && conciergeWhatsappCarouselEnabled(input.env)) {
      const carousel = await sendHotelCarousel({ to, plan: livePlan, fetchImpl: input.fetchImpl });
      if (carousel.ok) {
        await input.store.insertMessage({
          customer_id: customer?.id || null,
          booking_id: bookingId,
          direction: "outbound",
          template_key: "hotel_carousel",
          body: carousel.body,
          twilio_sid: carousel.sid,
          status: "sent",
          error: null,
          phone: e164,
          tools,
          media_url: carousel.mediaUrl || livePlan.cards[0]?.media || null,
        });
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        const closing = withConciergeSignature(hotelCatalog.closing);
        const closingSent = await input.send({ to, body: closing, mediaUrl: null });
        await input.store.insertMessage({
          customer_id: customer?.id || null,
          booking_id: bookingId,
          direction: "outbound",
          template_key: "chat",
          body: closing,
          twilio_sid: closingSent.ok ? closingSent.sid || null : null,
          status: closingSent.ok ? "sent" : "failed",
          error: closingSent.ok ? null : closingSent.detail || "rejected",
          phone: e164,
          tools: null,
          media_url: null,
        });
        await emitShadow(answered || journal);
        return done(200);
      }
    }
    const intro = hotelCatalog.fallback.intro;
    const introSent = await input.send({ to, body: intro, mediaUrl: null });
    await input.store.insertMessage({
      customer_id: customer?.id || null,
      booking_id: bookingId,
      direction: "outbound",
      template_key: "chat",
      body: intro,
      twilio_sid: introSent.ok ? introSent.sid || null : null,
      status: introSent.ok ? "sent" : "failed",
      error: introSent.ok ? null : introSent.detail || "rejected",
      phone: e164,
      tools,
      media_url: null,
    });
    for (const bubble of hotelCatalog.fallback.bubbles) {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      const live = (await liveWhatsappImage(bubble.mediaUrl, input.fetchImpl)) || bubble.mediaUrl;
      const photoSent = await input.send({ to, body: bubble.body, mediaUrl: live });
      await input.store.insertMessage({
        customer_id: customer?.id || null,
        booking_id: bookingId,
        direction: "outbound",
        template_key: "chat",
        body: bubble.body,
        twilio_sid: photoSent.ok ? photoSent.sid || null : null,
        status: photoSent.ok ? "sent" : "failed",
        error: photoSent.ok ? null : photoSent.detail || "rejected",
        phone: e164,
        tools: null,
        media_url: photoSent.ok ? live : null,
      });
    }
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const choice = hotelRoomInteractive({
      body: hotelCatalog.closing,
      hotels: hotelCatalog.hotels,
      lang: hotelCatalog.lang,
    });
    if (choice && conciergeInteractiveEnabled(input.env)) {
      const picked = await sendConciergeInteractive({
        to,
        plan: choice,
        lang: hotelCatalog.lang,
        fetchImpl: input.fetchImpl,
      });
      if (picked.ok) {
        await input.store.insertMessage({
          customer_id: customer?.id || null,
          booking_id: bookingId,
          direction: "outbound",
          template_key: "chat",
          body: picked.body,
          twilio_sid: picked.sid,
          status: "sent",
          error: null,
          phone: e164,
          tools: null,
          media_url: null,
        });
        await emitShadow(answered || journal);
        return done(200);
      }
    }
    const closing = withConciergeSignature(hotelCatalog.closing);
    const closingSent = await input.send({ to, body: closing, mediaUrl: null });
    await input.store.insertMessage({
      customer_id: customer?.id || null,
      booking_id: bookingId,
      direction: "outbound",
      template_key: "chat",
      body: closing,
      twilio_sid: closingSent.ok ? closingSent.sid || null : null,
      status: closingSent.ok ? "sent" : "failed",
      error: closingSent.ok ? null : closingSent.detail || "rejected",
      phone: e164,
      tools: null,
      media_url: null,
    });
    await emitShadow(answered || journal);
    return done(200);
  }
  if (interactive && conciergeInteractiveEnabled(input.env) && bubbles.length) {
    const sentInteractive = await sendConciergeInteractive({
      to,
      plan: interactive,
      fetchImpl: input.fetchImpl,
    });
    if (sentInteractive.ok) {
      await input.store.insertMessage({
        customer_id: customer?.id || null,
        booking_id: bookingId,
        direction: "outbound",
        template_key: "chat",
        body: sentInteractive.body,
        twilio_sid: sentInteractive.sid,
        status: "sent",
        error: null,
        phone: e164,
        tools,
        media_url: null,
      });
      await emitShadow(answered || journal);
      return done(200);
    }
  }
  for (let index = 0; index < bubbles.length; index += 1) {
    if (index > 0 && delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const attached = index === 0 ? mediaUrl : null;
    const sent = await input.send({
      to,
      body: bubbles[index],
      mediaUrl: attached,
    });
    await input.store.insertMessage({
      customer_id: customer?.id || null,
      booking_id: bookingId,
      direction: "outbound",
      template_key: "chat",
      body: bubbles[index],
      twilio_sid: sent.ok ? sent.sid || null : null,
      status: sent.ok ? "sent" : "failed",
      error: sent.ok ? null : sent.detail || "rejected",
      phone: e164,
      tools: index === 0 ? tools : null,
      media_url: sent.ok ? attached : null,
    });
  }
  const extraPhotos = livePhotos.filter((url) => url !== mediaUrl).slice(0, 3);
  for (const url of extraPhotos) {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const captionIndex = mediaUrls.indexOf(url);
    const caption =
      photoCaptions[captionIndex] ||
      photoCaptions[extraPhotos.indexOf(url) + (mediaUrl ? 1 : 0)] ||
      (lang === "en" ? "Hotel photo." : "Photo de l’hôtel.");
    const photoSent = await input.send({ to, body: caption, mediaUrl: url });
    if (!photoSent.ok) continue;
    await input.store.insertMessage({
      customer_id: customer?.id || null,
      booking_id: bookingId,
      direction: "outbound",
      template_key: "chat",
      body: caption,
      twilio_sid: photoSent.sid || null,
      status: "sent",
      error: null,
      phone: e164,
      tools: null,
      media_url: url,
    });
  }
  await emitShadow(answered || journal);
  return done(200);
  } finally {
    releaseTurn();
  }
}

/** Téléphone, e-mail, naissance, préférence, demande ou pièce : le concierge écrit, il ne passe pas la main. */
async function applyClientSpaceWrite(input: {
  store: WhatsappStore;
  message: string;
  hasFile: boolean;
  customer: WhatsappCustomer | null;
  companion: WhatsappCompanion | null;
  staffId: string | null;
  piecePath: string | null;
}): Promise<{
  summary: string;
  bookingId: string | null;
  tools: string[];
  handoff: HandoffKind | null;
  access: boolean;
} | null> {
  const intent = input.store.loadParty && input.store.commitClientWrite
    ? parseClientSpaceWrite(input.message, { hasFile: input.hasFile })
    : null;
  if (intent && input.store.loadParty && input.store.commitClientWrite) {
    let party: ConciergeTraveler[] = [];
    if (input.customer) {
      party = await input.store.loadParty(input.customer.id, input.companion?.bookingIds ?? null);
    } else if (input.staffId && intent.reference && input.store.loadPartyByReference) {
      party = await input.store.loadPartyByReference(intent.reference);
    } else {
      return null;
    }
    const matched = matchClientWrite(intent, party);
    const tools = ["modifier_voyageur"];
    if (!matched.ok) {
      return { summary: matched.message, bookingId: null, tools, handoff: null, access: false };
    }
    const saved = await input.store.commitClientWrite({
      plan: matched.plan,
      staffId: input.staffId,
      piecePath: input.piecePath,
    });
    if (!saved.ok) {
      return { summary: saved.message, bookingId: matched.plan.bookingId, tools, handoff: null, access: false };
    }
    return { summary: saved.summary, bookingId: saved.bookingId, tools, handoff: null, access: false };
  }
  const space = input.store.performSpace ? classifyClientSpace(input.message, { hasFile: input.hasFile }) : null;
  if (!space || !input.store.performSpace || !input.store.loadParty) return null;
  let party: ConciergeTraveler[] = [];
  if (space.id === "partager_carnet" && input.staffId && space.reference && input.store.loadPartyByReference) {
    party = await input.store.loadPartyByReference(space.reference);
    if (!party.length) {
      return {
        summary: "Je ne trouve pas ce séjour.",
        bookingId: null,
        tools: [space.tool],
        handoff: null,
        access: false,
      };
    }
  } else if (input.customer) {
    party = await input.store.loadParty(input.customer.id, input.companion?.bookingIds ?? null);
  } else if (input.staffId && space.id === "partager_carnet" && space.clientName && input.store.loadPartyByClientName) {
    const found = await input.store.loadPartyByClientName(space.clientName);
    if ("ask" in found) {
      return { summary: found.ask, bookingId: null, tools: [space.tool], handoff: null, access: false };
    }
    party = found.party;
  } else if (input.staffId && space.id === "partager_carnet") {
    return {
      summary: "Indiquez la référence du séjour ou le nom du client.",
      bookingId: null,
      tools: [space.tool],
      handoff: null,
      access: false,
    };
  } else if (input.staffId && space.reference && input.store.loadPartyByReference) {
    party = await input.store.loadPartyByReference(space.reference);
  } else {
    return null;
  }
  const saved = await input.store.performSpace({
    actionId: space.id,
    message: input.message,
    customerId: party[0]?.customerId || input.customer?.id || "",
    holder: Boolean(input.customer) && !input.companion,
    staff: Boolean(input.staffId),
    staffId: input.staffId,
    party,
    hasFile: input.hasFile,
    piecePath: input.piecePath,
    name: space.name,
    reference: space.reference,
    access: space.access,
    tool: space.tool,
  });
  if (!saved.summary) return null;
  return {
    summary: saved.summary,
    bookingId: saved.bookingId,
    tools: [saved.tool],
    handoff: saved.handoff,
    access: saved.access,
  };
}

/** Le message est déjà dans le fil. L’agence est prévenue. Rien ne part sur WhatsApp. */
async function holdInboundForAgency(input: {
  store: WhatsappStore;
  alert?: (row: WhatsappRequestInsert) => Promise<void>;
  customer: WhatsappCustomer | null;
  shared: boolean;
  phone: string;
  messageId: string;
  body: string;
}) {
  const request: WhatsappRequestInsert = {
    customer_id: input.shared ? null : input.customer?.id || null,
    phone: input.phone,
    booking_id: null,
    message_id: input.messageId,
    kind: input.customer || input.shared ? "question" : "lead",
    body: redactIngestText(input.body),
    status: "open",
  };
  await input.store.insertRequest(request);
  try {
    await input.alert?.(request);
  } catch (err) {
    console.error("[whatsapp-concierge] alerte", err instanceof Error ? err.name : "error");
  }
}

export async function downloadTwilioAudio(input: {
  url: string;
  accountSid: string;
  authToken: string;
  fetchImpl?: typeof fetch;
}) {
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "api.twilio.com") return null;
  const auth = Buffer.from(`${input.accountSid}:${input.authToken}`).toString("base64");
  const response = await (input.fetchImpl || fetch)(parsed.toString(), {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!response.ok) return null;
  const audio = normalizeAudioType(response.headers.get("content-type"));
  if (!audio) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > 16_000_000) return null;
  return { bytes, contentType: audio.mime };
}

type CapturedVoice = {
  path: string | null;
  transcript: string | null;
  marked: string | null;
  failed: boolean;
};

function inboundJournal(input: {
  caption: string;
  voice: CapturedVoice | null;
  mediaOnly: boolean;
  piece: WhatsappPieceResult | null;
}) {
  if (input.piece === "pan") return "Numéro de carte non conservé.";
  const caption = redactIngestText(input.caption);
  let text = caption;
  if (input.voice?.marked) text = text ? `${text}\n${input.voice.marked}` : input.voice.marked;
  else if (input.voice?.failed) text = text ? `${text}\n${VOICE_NOTE_UNAVAILABLE}` : VOICE_NOTE_UNAVAILABLE;
  else if (!text) text = input.mediaOnly ? "Document reçu sur WhatsApp." : "Message vide.";
  if (input.mediaOnly && input.piece === "saved") {
    if (input.voice?.marked || input.voice?.failed) return `${PIECE_MARK}\n${text}`;
    return PIECE_MARK;
  }
  return text;
}

async function captureInboundVoice(input: {
  params: Record<string, string>;
  customerId: string | null;
  accountSid: string;
  authToken: string;
  fetchImpl?: typeof fetch;
  transcribeAudio?: (file: { bytes: Uint8Array; contentType: string }) => Promise<string | null>;
  prepareAudio?: (file: { bytes: Uint8Array; contentType: string }) => Promise<{ bytes: Uint8Array; contentType: string }>;
  saveVoiceNote?: WhatsappStore["saveVoiceNote"];
}): Promise<CapturedVoice | null> {
  const audio = inboundAudio(input.params);
  if (!audio || !input.accountSid) {
    if (audio) console.error("[whatsapp-voice] telechargement");
    return audio ? { path: null, transcript: null, marked: null, failed: true } : null;
  }
  const file = await downloadTwilioAudio({
    url: audio.url,
    accountSid: input.accountSid,
    authToken: input.authToken,
    fetchImpl: input.fetchImpl,
  });
  if (!file) {
    console.error("[whatsapp-voice] telechargement");
    return { path: null, transcript: null, marked: null, failed: true };
  }
  let raw: string | null = null;
  let threw = false;
  try {
    raw = await (input.transcribeAudio || transcribeWhatsappAudio)({ bytes: file.bytes, contentType: file.contentType });
  } catch (err) {
    threw = true;
    console.error("[whatsapp-voice] transcription", err instanceof Error ? err.name : "error");
  }
  const transcript = raw ? redactIngestText(raw).replace(/\s+/g, " ").trim() : "";
  const marked = transcript ? voiceNoteText(transcript) : null;
  if (!marked && input.transcribeAudio && !threw) console.error("[whatsapp-voice] transcription");
  let stored: { bytes: Uint8Array<ArrayBuffer>; contentType: string } = {
    bytes: file.bytes,
    contentType: file.contentType,
  };
  try {
    const prepared = await (input.prepareAudio || toPlayableVoice)(stored);
    if (prepared?.bytes?.byteLength) {
      stored = { bytes: new Uint8Array(prepared.bytes), contentType: prepared.contentType };
    }
  } catch (err) {
    console.error("[whatsapp-voice] conversion", err instanceof Error ? err.name : "error");
  }
  let path: string | null = null;
  if (input.saveVoiceNote) {
    try {
      const saved = await input.saveVoiceNote({
        customerId: input.customerId,
        bytes: stored.bytes,
        contentType: stored.contentType,
      });
      path = saved?.path || null;
    } catch (err) {
      console.error("[whatsapp-voice] stockage", err instanceof Error ? err.name : "error");
    }
  }
  return { path, transcript: marked ? transcript : null, marked, failed: !marked };
}

async function storeInboundPieces(input: {
  params: Record<string, string>;
  customerId: string;
  accountSid: string;
  authToken: string;
  fetchImpl?: typeof fetch;
  savePiece: NonNullable<WhatsappStore["savePiece"]>;
}): Promise<WhatsappPieceResult> {
  const count = Math.min(Number(input.params.NumMedia || "0") || 0, 5);
  let result: WhatsappPieceResult = "skipped";
  for (let i = 0; i < count; i += 1) {
    const url = input.params[`MediaUrl${i}`] || "";
    if (!url) continue;
    const declared = (input.params[`MediaContentType${i}`] || "").split(";")[0].trim().toLowerCase();
    if (declared.startsWith("audio/")) continue;
    const file = await downloadTwilioMedia({
      url,
      accountSid: input.accountSid,
      authToken: input.authToken,
      fetchImpl: input.fetchImpl,
    });
    if (!file) continue;
    if (bytesContainPan(file.bytes)) return "pan";
    const saved = await input.savePiece({
      customerId: input.customerId,
      bytes: file.bytes,
      contentType: file.contentType,
    });
    if (saved === "pan") return "pan";
    if (saved === "saved") result = "saved";
  }
  return result;
}

type PartyCompanion = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  usage_name?: string | null;
  phone?: string | null;
  email?: string | null;
  birth_date?: string | null;
};

function optionalCheckRows(
  result: { data: unknown; error: { code?: string; message?: string } | null },
  kind: "esta" | "uk_eta"
) {
  if (result.error) {
    const missing =
      result.error.code === "42P01" ||
      result.error.code === "PGRST205" ||
      /relation|schema cache/i.test(result.error.message || "");
    if (missing) return [];
    throw result.error;
  }
  return (
    (result.data || []) as {
      booking_id: string;
      traveler_id: string;
      status: string;
      valid_until: string | null;
      checked_at: string | null;
    }[]
  ).map((row) => ({ ...row, kind }));
}

function missingColumn(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return error.code === "42703" || error.code === "PGRST204" || /schema cache|column/i.test(error.message || "");
}

async function loadPartyCompanions(admin: SupabaseClient, ids: string[]) {
  const map = new Map<string, PartyCompanion>();
  if (!ids.length) return map;
  const withEmail = await admin
    .from("crm_travel_companions")
    .select("id, first_name, last_name, usage_name, phone, email, birth_date")
    .in("id", ids);
  let rows = (withEmail.data || []) as PartyCompanion[];
  if (withEmail.error && missingColumn(withEmail.error)) {
    const plain = await admin
      .from("crm_travel_companions")
      .select("id, first_name, last_name, usage_name, phone, birth_date")
      .in("id", ids);
    if (plain.error) return map;
    rows = (plain.data || []) as PartyCompanion[];
  } else if (withEmail.error) {
    return map;
  }
  for (const row of rows) map.set(row.id, row);
  return map;
}

async function loadConciergeParty(
  admin: SupabaseClient,
  customerId: string,
  bookingIds: string[] | null
): Promise<ConciergeTraveler[]> {
  const { data: bookings, error } = await admin
    .from("crm_bookings")
    .select("id, reference, customer_id, title, destination")
    .eq("customer_id", customerId)
    .is("archived_at", null);
  if (error || !bookings?.length) return [];
  const allowed = bookingIds ? new Set(bookingIds) : null;
  const stays = (bookings as { id: string; reference: string; customer_id: string; title?: string | null; destination?: string | null }[]).filter(
    (row) => !allowed || allowed.has(row.id)
  );
  if (!stays.length) return [];
  const { data: travelers, error: travelerError } = await admin
    .from("crm_booking_travelers")
    .select("id, booking_id, companion_id, is_account_holder, first_name, last_name")
    .in(
      "booking_id",
      stays.map((row) => row.id)
    );
  if (travelerError || !travelers?.length) return [];
  const companionIds = [
    ...new Set(
      (travelers as { companion_id: string | null }[])
        .map((row) => row.companion_id)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const companions = await loadPartyCompanions(admin, companionIds);
  const { data: holder } = await admin
    .from("crm_customers")
    .select("first_name, last_name, usage_name, phone, birth_date")
    .eq("id", customerId)
    .maybeSingle();
  const byStay = new Map(stays.map((row) => [row.id, row]));
  return (travelers as {
    id: string;
    booking_id: string;
    companion_id: string | null;
    is_account_holder: boolean;
    first_name: string | null;
    last_name: string | null;
  }[]).flatMap((row) => {
    const stay = byStay.get(row.booking_id);
    if (!stay) return [];
    const person = row.is_account_holder ? holder : row.companion_id ? companions.get(row.companion_id) : null;
    return [
      {
        voyageurId: row.id,
        bookingId: stay.id,
        reference: stay.reference,
        customerId: stay.customer_id,
        firstName: row.first_name || person?.first_name || null,
        lastName: row.last_name || person?.last_name || null,
        usageName: person?.usage_name || null,
        companionId: row.companion_id,
        isHolder: Boolean(row.is_account_holder),
        phone: person?.phone || null,
        email: row.is_account_holder || !person || !("email" in person) ? null : person.email || null,
        birthDate: person?.birth_date || null,
        stayTitle: stay.title || null,
        stayDestination: stay.destination || null,
      },
    ];
  });
}

export function createWhatsappSupabaseStore(admin: SupabaseClient): WhatsappStore {
  let lastPiecePath: string | null = null;
  return {
    async findBySid(sid) {
      const { data, error } = await admin
        .from("crm_whatsapp_messages")
        .select("id")
        .eq("twilio_sid", sid)
        .maybeSingle();
      if (error) throw error;
      return Boolean(data);
    },
    async findOutboundMessage(sid) {
      const { data, error } = await admin
        .from("crm_whatsapp_messages")
        .select("template_key, phone, customer_id, booking_id, status, body")
        .eq("twilio_sid", sid)
        .eq("direction", "outbound")
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        template_key: typeof data.template_key === "string" ? data.template_key : null,
        phone: typeof data.phone === "string" ? data.phone : null,
        customer_id: typeof data.customer_id === "string" ? data.customer_id : null,
        booking_id: typeof data.booking_id === "string" ? data.booking_id : null,
        status: typeof data.status === "string" ? data.status : null,
        body: typeof data.body === "string" ? data.body : "",
      };
    },
    async findQuotedMessage(sid, phone) {
      const needle = sid.trim();
      if (!needle) return null;
      let query = admin.from("crm_whatsapp_messages").select("body, phone").eq("twilio_sid", needle);
      if (phone) query = query.eq("phone", phone);
      const { data, error } = await query.maybeSingle();
      if (error) throw error;
      const body = typeof data?.body === "string" ? data.body.trim() : "";
      return body ? { body } : null;
    },
    async customersByPhone(e164) {
      const [primary, secondary] = await Promise.all([
        admin.from("crm_customers").select("id, first_name, email").eq("phone", e164),
        admin.from("crm_customers").select("id, first_name, email").eq("phone_secondary", e164),
      ]);
      if (primary.error) throw primary.error;
      if (secondary.error) throw secondary.error;
      const map = new Map<string, WhatsappCustomer>();
      for (const row of [...(primary.data || []), ...(secondary.data || [])]) {
        map.set(row.id, { id: row.id, first_name: row.first_name, email: row.email });
      }
      return [...map.values()];
    },
    async loadDossier(customerId) {
      const { data: holder, error: holderError } = await admin
        .from("crm_customers")
        .select("id, company_role, billing_parent_id, first_name, last_name, usage_name, language, flying_blue, loyalty, company_name, city, email, stripe_customer_id, hotel_booking_enabled, hotel_demo, hotel_direct_live, hotel_le_api_booking")
        .eq("id", customerId)
        .maybeSingle();
      if (holderError) throw holderError;
      const scope = holder
        ? await clientBookingScope(holder)
        : { ownerIds: [customerId], travelerBookingIds: [] as string[] };
      const { data: bookings, error: bookingError } = await applyClientBookingScope(
        admin
          .from("crm_bookings")
          .select(
            "id, reference, title, destination, start_date, end_date, currency, total_amount, notes_client, visible_to_client, prices_visible, cover_image_path, share_code"
          )
          .is("archived_at", null),
        scope
      );
      if (bookingError) throw bookingError;
      // La photo du séjour exige le code de partage : on le crée pour un séjour publié qui en a une.
      for (const booking of bookings || []) {
        if (!booking.visible_to_client || booking.share_code || !stayHasPublishedCover(booking)) continue;
        try {
          booking.share_code = await ensureTripShareCode(admin, booking.id);
        } catch {
          booking.share_code = null;
        }
      }
      const ids = (bookings || []).map((booking) => booking.id);
      const [items, docs, visas, txs, balances, papers, travelers, estaChecks, ukChecks, companions, companies] = await Promise.all([
        ids.length
          ? admin
              .from("crm_booking_items")
              .select("id, booking_id, kind, title, supplier, start_at, end_at, amount, details, visible_to_client, confirmation_ref")
              .in("booking_id", ids)
          : Promise.resolve({ data: [], error: null }),
        ids.length
          ? admin
              .from("crm_booking_documents")
              .select("id, booking_id, kind, file_name, visible_to_client")
              .in("booking_id", ids)
          : Promise.resolve({ data: [], error: null }),
        ids.length
          ? admin
              .from("crm_visa_requests")
              .select("booking_id, country, status, step")
              .in("booking_id", ids)
          : Promise.resolve({ data: [], error: null }),
        admin
          .from("crm_transactions")
          .select("booking_id, direction, kind, amount, currency, occurred_on, label, status")
          .eq("customer_id", customerId)
          .eq("status", "posted")
          .order("occurred_on", { ascending: false })
          .limit(12),
        admin.from("crm_customer_balances").select("currency, balance").eq("customer_id", customerId),
        admin
          .from("crm_travel_documents")
          .select("doc_type, first_name, last_name, expires_on")
          // Le numéro et la MRZ ne sont pas lus.
          .eq("customer_id", customerId),
        ids.length
          ? admin.from("crm_booking_travelers").select("id, booking_id, first_name, last_name").in("booking_id", ids)
          : Promise.resolve({ data: [], error: null }),
        ids.length
          ? admin
              .from("crm_esta_checks")
              .select("booking_id, traveler_id, status, valid_until, checked_at")
              .in("booking_id", ids)
          : Promise.resolve({ data: [], error: null }),
        ids.length
          ? admin
              .from("crm_uk_eta_checks")
              .select("booking_id, traveler_id, status, valid_until, checked_at")
              .in("booking_id", ids)
          : Promise.resolve({ data: [], error: null }),
        admin.from("crm_travel_companions").select("first_name, last_name, relationship").eq("customer_id", customerId),
        admin
          .from("crm_billing_companies")
          .select("company_name, sort_order")
          .eq("customer_id", customerId)
          .order("sort_order", { ascending: true })
          .limit(3),
      ]);
      for (const result of [items, docs, visas, txs, balances, papers, travelers]) {
        if (result.error) throw result.error;
      }
      const party = ((travelers.data || []) as {
        id: string;
        booking_id: string;
        first_name: string | null;
        last_name: string | null;
      }[]).map((row) => ({
        id: row.id,
        bookingId: row.booking_id,
        firstName: row.first_name,
        lastName: row.last_name,
      }));
      const names = new Map(party.map((row) => [row.id, [row.firstName, row.lastName].filter(Boolean).join(" ").trim()]));
      const authorizations = [
        ...optionalCheckRows(estaChecks, "esta"),
        ...optionalCheckRows(ukChecks, "uk_eta"),
      ].flatMap((row) => {
        const travelerName = names.get(row.traveler_id) || "";
        if (!travelerName || /\d{6,}/.test(travelerName)) return [];
        return [
          {
            bookingId: row.booking_id,
            travelerId: row.traveler_id,
            traveler: travelerName,
            kind: row.kind,
            status: row.status,
            validUntil: row.valid_until,
            checkedAt: row.checked_at,
          },
        ];
      });
      return {
        bookings: bookings || [],
        items: items.data || [],
        bookingDocuments: docs.data || [],
        visaRequests: visas.data || [],
        transactions: txs.data || [],
        balances: balances.data || [],
        travelDocuments: papers.data || [],
        travelers: party,
        authorizations,
        preferences: filledLoyaltyLabels(loyaltyFromCustomer(holder || {})),
        language: holder && "language" in holder ? String(holder.language || "") : null,
        homeCity: holder && "city" in holder ? String(holder.city || "") : null,
        hotelAccess: holder
          ? {
              hotel_booking_enabled: holder.hotel_booking_enabled === true,
              hotel_demo: holder.hotel_demo === true,
              hotel_direct_live: holder.hotel_direct_live === true,
              hotel_le_api_booking: holder.hotel_le_api_booking === true,
            }
          : null,
        hotelGuest: holder
          ? {
              first_name: holder.first_name || null,
              last_name: holder.last_name || null,
              email: "email" in holder ? String(holder.email || "") || null : null,
              stripe_customer_id: "stripe_customer_id" in holder ? String(holder.stripe_customer_id || "") || null : null,
            }
          : null,
        company:
          (companies.error ? "" : String((companies.data || [])[0]?.company_name || "")) ||
          (holder && "company_name" in holder ? String(holder.company_name || "") : "") ||
          null,
        companions: companions.error
          ? []
          : ((companions.data || []) as { first_name?: string | null; last_name?: string | null; relationship?: string | null }[]).map(
              (row) => ({
                firstName: row.first_name || "",
                lastName: row.last_name || "",
                relationship: row.relationship || null,
              })
            ),
      };
    },
    async insertMessage(row) {
      const base = {
        customer_id: row.customer_id,
        booking_id: row.booking_id,
        direction: row.direction,
        template_key: row.template_key,
        body: row.body,
        twilio_sid: row.twilio_sid,
        status: row.status,
        error: row.error,
      };
      const extra = {
        phone: row.phone ?? null,
        tools: row.tools ?? null,
        author_staff_id: row.author_staff_id ?? null,
        media_path: row.media_path ?? null,
        media_url: row.media_url ?? null,
      };
      const withTranscript = row.transcript ? { ...base, ...extra, transcript: row.transcript } : { ...base, ...extra };
      let attempt = await admin.from("crm_whatsapp_messages").insert(withTranscript).select("id").single();
      if (attempt.error && row.transcript && schemaMissesColumn(attempt.error, "transcript")) {
        attempt = await admin.from("crm_whatsapp_messages").insert({ ...base, ...extra }).select("id").single();
      }
      if (attempt.error && schemaMissesColumn(attempt.error, "media_url")) {
        const { media_url: _mediaUrl, ...withoutUrl } = extra;
        attempt = await admin.from("crm_whatsapp_messages").insert({ ...base, ...withoutUrl }).select("id").single();
      }
      if (attempt.error && /column|schema cache/i.test(attempt.error.message || "")) {
        attempt = await admin.from("crm_whatsapp_messages").insert(base).select("id").single();
      }
      if (attempt.error?.code === "23505") return { duplicate: true };
      if (attempt.error || !attempt.data) throw attempt.error || new Error("journal WhatsApp");
      const id = attempt.data.id as string;
      if (row.status === "received" || row.status === "sent") noteWhatsappBotMessage(id);
      return { id };
    },
    async updateStatus(sid, status, failure) {
      const mapped = status === "undelivered" ? "failed" : status;
      if (!["queued", "sent", "delivered", "read", "failed", "received"].includes(mapped)) return;
      const prior = await admin
        .from("crm_whatsapp_messages")
        .select("id, status, booking_id")
        .eq("twilio_sid", sid)
        .maybeSingle();
      const row = prior.data as { id: string; status: string | null; booking_id: string | null } | null;
      const previous = row?.status || "";
      if ((mapped === "queued" || mapped === "sent") && (previous === "delivered" || previous === "read" || previous === "failed")) {
        return;
      }
      const patch: { status: string; error?: string | null } = { status: mapped };
      if (mapped === "failed") patch.error = (failure || "WhatsApp n’a pas remis le message.").slice(0, 300);
      if (mapped === "delivered" || mapped === "read") patch.error = null;
      let query = admin.from("crm_whatsapp_messages").update(patch).eq("twilio_sid", sid);
      if (mapped === "queued" || mapped === "sent") query = query.neq("status", "failed");
      const { error } = await query;
      if (error) console.error("[whatsapp-concierge] statut", error.code || "error");
      if (error || mapped !== "failed" || !row || previous === "failed") return;
      const detail = (failure || "").replace(/\+?\d{8,}/g, "").replace(/\s+/g, " ").trim().slice(0, 180);
      const { recordAgencyJournal } = await import("./agency-log");
      await recordAgencyJournal({
        staffId: null,
        action: "send",
        entityType: row.booking_id ? "dossier" : "message",
        entityId: row.booking_id || row.id,
        summary: detail ? `WhatsApp non remis. ${detail}` : "WhatsApp non remis.",
        path: "/api/webhooks/twilio/whatsapp",
      });
      const full = await admin
        .from("crm_whatsapp_messages")
        .select("customer_id, booking_id, template_key, body")
        .eq("id", row.id)
        .maybeSingle();
      const message = full.data as { customer_id?: string | null; booking_id?: string | null; template_key?: string | null; body?: string | null } | null;
      let email: string | null = null;
      if (message?.customer_id) {
        const customer = await admin.from("crm_customers").select("email").eq("id", message.customer_id).maybeSingle();
        email = typeof customer.data?.email === "string" ? customer.data.email : null;
      }
      const { noteWhatsappDeliveryFailure } = await import("./whatsapp-dispatch");
      await noteWhatsappDeliveryFailure(admin, {
        bookingId: message?.booking_id || row.booking_id,
        customerId: message?.customer_id || null,
        templateKey: message?.template_key || null,
        body: message?.body || null,
        email,
        detail,
      });
    },
    takePiecePath() {
      const path = lastPiecePath;
      lastPiecePath = null;
      return path;
    },
    async insertRequest(row) {
      const { error } = await admin.from("crm_whatsapp_requests").insert(row);
      if (error) throw error;
    },
    async optOut(customerId) {
      const { error } = await admin
        .from("crm_customers")
        .update({ whatsapp_opt_out_at: new Date().toISOString() })
        .eq("id", customerId);
      if (error) throw error;
    },
    async optOutCompanion(phone) {
      const { error } = await admin
        .from("crm_travel_companions")
        .update({ whatsapp_opt_out_at: new Date().toISOString() })
        .eq("phone", phone);
      if (error && error.code !== "42703" && error.code !== "PGRST204") throw error;
    },
    async recentThread(customerId, phone) {
      const since = new Date(Date.now() - 90_000).toISOString();
      let query = admin
        .from("crm_whatsapp_messages")
        .select("direction, body, twilio_sid, created_at")
        .gte("created_at", since)
        .order("created_at", { ascending: true })
        .limit(30);
      query = phone ? query.eq("phone", phone) : query.eq("customer_id", customerId);
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as WhatsappThreadRow[];
    },
    async conversationHistory(customerId, phone) {
      let query = admin
        .from("crm_whatsapp_messages")
        .select("direction, body, twilio_sid, created_at")
        .order("created_at", { ascending: false })
        .limit(CONVERSATION_HISTORY_LIMIT);
      query = phone ? query.eq("phone", phone) : query.eq("customer_id", customerId);
      const { data, error } = await query;
      if (error) throw error;
      return ((data || []) as WhatsappThreadRow[]).reverse();
    },
    async searchWhatsappHistory(customerId, phone, input) {
      let query = admin.from("crm_whatsapp_messages").select("direction, body, created_at");
      query = phone ? query.eq("phone", phone) : query.eq("customer_id", customerId);
      const needle = (input.query || input.destination || "").replace(/[%_,]/g, " ").trim();
      if (needle.length >= 2) query = query.ilike("body", `%${needle}%`);
      if (input.depuis) query = query.gte("created_at", input.depuis);
      if (input.jusqua) query = query.lte("created_at", `${input.jusqua}T23:59:59.999Z`);
      query = query.order("created_at", { ascending: false }).limit(80);
      const { data, error } = await query;
      if (error) throw error;
      return ((data || []) as { direction?: string; body?: string; created_at?: string }[]).flatMap((row) => {
        if (row.direction !== "inbound" && row.direction !== "outbound") return [];
        return [{ direction: row.direction, body: String(row.body || ""), at: row.created_at || null }];
      });
    },
    async loadMemory(customerId) {
      const { data, error } = await admin
        .from("crm_concierge_memory")
        .select("kind, fact, source, updated_at")
        .eq("customer_id", customerId)
        .order("updated_at", { ascending: false })
        .limit(40);
      if (error) return [];
      return ((data || []) as { kind?: string; fact?: string; source?: string; updated_at?: string }[]).flatMap((row) => {
        if (!row.fact) return [];
        return [
          {
            kind: memoryKind(row.kind),
            fact: row.fact,
            source: row.source === "fiche" || row.source === "agence" ? row.source : "whatsapp",
            updatedAt: row.updated_at || null,
          },
        ];
      });
    },
    async saveMemory(customerId, row) {
      if (memoryFactBlocked(row.fact)) return { saved: false };
      const fact = cleanMemoryFact(row.fact);
      const { error } = await admin.from("crm_concierge_memory").upsert(
        {
          customer_id: customerId,
          kind: memoryKind(row.kind),
          fact,
          source: row.source === "fiche" || row.source === "agence" ? row.source : "whatsapp",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "customer_id,kind,fact" }
      );
      if (error) return { saved: false };
      return { saved: true };
    },
    async tagMessage(id, bookingId) {
      const { error } = await admin.from("crm_whatsapp_messages").update({ booking_id: bookingId }).eq("id", id);
      if (error) throw error;
    },
    async companionByPhone(e164) {
      const { data, error } = await admin
        .from("crm_travel_companions")
        .select("id, customer_id, first_name")
        .eq("phone", e164);
      if (error || data?.length !== 1) return null;
      const companion = data[0];
      const { data: links, error: linkError } = await admin
        .from("crm_booking_travelers")
        .select("booking_id")
        .eq("companion_id", companion.id);
      if (linkError) return null;
      return {
        id: companion.id as string,
        customerId: companion.customer_id,
        firstName: companion.first_name,
        bookingIds: (links || []).map((row) => row.booking_id as string),
      };
    },
    async threadOpen(phone) {
      const hold = await this.threadHold?.(phone);
      return hold === "open" || hold === "reply";
    },
    async threadHold(phone) {
      const { data, error } = await admin
        .from("crm_whatsapp_threads")
        .select("paused_at, paused_until")
        .eq("phone", phone)
        .maybeSingle();
      if (error || !data?.paused_until) return "open";
      return threadHoldKind(
        typeof data.paused_at === "string" ? data.paused_at : null,
        data.paused_until,
        new Date()
      );
    },
    async pauseThread(phone, customerId, kind = "reply") {
      const now = new Date();
      const { error } = await admin.from("crm_whatsapp_threads").upsert({
        phone,
        customer_id: customerId,
        paused_at: now.toISOString(),
        paused_until: (kind === "hold" ? humanPauseUntil(now) : replyPauseUntil(now)).toISOString(),
        updated_at: now.toISOString(),
      });
      if (error) console.error("[whatsapp-concierge] pause", error.code || "error");
    },
    async loadBrief(phone) {
      const { data, error } = await admin
        .from("crm_concierge_briefs")
        .select("phone, destination, start_on, end_on, travellers, budget, wishes, stage, updated_at")
        .eq("phone", phone)
        .maybeSingle();
      if (error || !data) return null;
      const updatedAt = typeof data.updated_at === "string" ? data.updated_at : null;
      if (updatedAt && Date.now() - Date.parse(updatedAt) > BRIEF_IDLE_MS) return null;
      const packed = unpackFlightWishes(data.wishes);
      return {
        phone,
        destination: data.destination,
        start: data.start_on,
        end: data.end_on,
        travellers: data.travellers,
        budget: data.budget,
        wishes: packed.wishes,
        stage: data.stage,
        origin: packed.origin,
        flightPick: packed.flightPick,
        hotelPick: packed.hotelPick,
        hotelChosen: packed.hotelChosen,
        hotelBook: packed.hotelBook,
        updatedAt,
      };
    },
    async saveBrief(brief, customerId) {
      const { error } = await admin.from("crm_concierge_briefs").upsert({
        phone: brief.phone,
        customer_id: customerId,
        destination: brief.destination,
        start_on: brief.start,
        end_on: brief.end,
        travellers: brief.travellers,
        budget: brief.budget,
        wishes: packFlightWishes(brief),
        stage: brief.stage,
        updated_at: new Date().toISOString(),
      });
      if (error) console.error("[whatsapp-concierge] brief", error.code || "error");
    },
    async insertProposal(row) {
      const payload = {
        phone: row.phone,
        customer_id: row.customerId,
        booking_id: row.bookingId,
        kind: row.kind,
        status: "pending",
        draft_body: row.draftBody,
        amounts: row.amounts,
        simulated: row.simulated,
        payload: row.payload || {},
      };
      let { error } = await admin.from("crm_concierge_proposals").insert(payload);
      if (error && /payload|kind|check/i.test(error.message || "")) {
        const retry = await admin.from("crm_concierge_proposals").insert({
          phone: row.phone,
          customer_id: row.customerId,
          booking_id: row.bookingId,
          kind: row.kind === "hotel_mail" || row.kind === "commercial" || row.kind === "hotel_reply" ? "help" : row.kind,
          status: "pending",
          draft_body: row.draftBody,
          amounts: row.amounts,
          simulated: row.simulated,
        });
        error = retry.error;
      }
      if (error) console.error("[whatsapp-concierge] proposition", error.code || "error");
    },
    async loadAgentContext(customerId, bookingIds) {
      const { loadConciergeAgentContext } = await import("./concierge-agent-live");
      return loadConciergeAgentContext(admin, { customerId, bookingIds });
    },
    async runAgentActions(row) {
      const { executeConciergeAgentActions } = await import("./concierge-agent-live");
      await executeConciergeAgentActions(admin, row);
    },
    async openHotelCase(row) {
      const payload = row.proposal.payload || {};
      const { error } = await admin.from("crm_concierge_cases").insert({
        customer_id: row.customerId,
        booking_id: row.bookingId,
        booking_item_id: typeof payload.itemId === "string" ? payload.itemId : null,
        phone: row.phone,
        kind: "hotel",
        status: "draft",
        client_ask: row.clientAsk.slice(0, 500),
      });
      if (error) console.error("[whatsapp-concierge] dossier hotel", error.code || "error");
    },
    async insertQuality(marks) {
      if (!marks.length) return;
      const { error } = await admin.from("crm_concierge_quality").insert(
        marks.map((mark) => ({ phone: mark.phone, flag: mark.flag, note: mark.note, marked_at: mark.at }))
      );
      if (error) console.error("[whatsapp-concierge] qualite", error.code || "error");
    },
    async loadKnowledge() {
      const { data, error } = await admin
        .from("crm_concierge_knowledge")
        .select("id, kind, title, body, locale, tags, published")
        .eq("published", true)
        .limit(80);
      if (error || !data?.length) return [];
      return data.flatMap((row) => {
        const kind = row.kind;
        if (
          kind !== "service" &&
          kind !== "tone" &&
          kind !== "conditions" &&
          kind !== "faq" &&
          kind !== "partner" &&
          kind !== "formality" &&
          kind !== "example"
        ) {
          return [];
        }
        return [
          {
            id: String(row.id),
            kind,
            title: String(row.title || ""),
            body: String(row.body || ""),
            locale: String(row.locale || "fr"),
            tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
            published: true,
          },
        ];
      });
    },
    async saveFollowups(phone, customerId, rows) {
      if (!rows.length) return;
      const { error } = await admin.from("crm_concierge_followups").upsert(
        rows.map((row) => ({
          phone,
          customer_id: customerId,
          kind: row.kind,
          channel: row.channel,
          template_key: row.templateKey,
          draft_body: row.body,
          due_at: row.dueAt,
          status: "planned",
          slot: row.slot || "",
          booking_id: row.bookingId || null,
        })),
        { onConflict: "phone,kind,slot" }
      );
      if (error) console.error("[whatsapp-concierge] relance", error.code || "error");
    },
    async openRequests(customerId) {
      const { data, error } = await admin
        .from("crm_whatsapp_requests")
        .select("kind, booking_id, body")
        .eq("customer_id", customerId)
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(6);
      if (error) {
        console.error("[whatsapp-concierge] demandes", error.code || "error");
        return [];
      }
      return (data || []).flatMap((row) => {
        const kind = row.kind as HandoffKind;
        if (!row.body) return [];
        return [{ kind, bookingId: row.booking_id, body: String(row.body) }];
      });
    },
    peekPiecePath() {
      return lastPiecePath;
    },
    async loadParty(customerId, bookingIds) {
      return loadConciergeParty(admin, customerId, bookingIds ?? null);
    },
    async loadPartyByReference(reference) {
      const { data, error } = await admin
        .from("crm_bookings")
        .select("id, customer_id")
        .eq("reference", reference)
        .maybeSingle();
      if (error || !data?.id || !data.customer_id) return [];
      return loadConciergeParty(admin, String(data.customer_id), [String(data.id)]);
    },
    async loadPartyByClientName(name) {
      const { data, error } = await admin
        .from("crm_customers")
        .select("id, first_name, last_name, usage_name")
        .limit(1000);
      if (error || !data) {
        console.error("[whatsapp-concierge] clients", error?.code || "error");
        return { ask: "Indiquez la référence du séjour ou le nom du client." };
      }
      const hits = customersMatchingShareHint(
        data as { id: string; first_name: string | null; last_name: string | null; usage_name?: string | null }[],
        name
      );
      if (hits.length > 1) {
        const labels = hits.slice(0, 4).map((row) =>
          sharePersonLabel({
            firstName: row.first_name,
            lastName: row.last_name,
            usageName: row.usage_name ?? null,
          })
        );
        return { ask: `Plusieurs clients correspondent : ${shareNameList(labels)}. Lequel ?` };
      }
      if (!hits.length) return { ask: "Indiquez la référence du séjour ou le nom du client." };
      const party = await loadConciergeParty(admin, hits[0].id, null);
      if (!party.length) return { ask: "Ce client n’a pas de séjour ouvert." };
      return { party };
    },
    async staffByPhone(e164) {
      const { data, error } = await admin.from("crm_staff").select("id, phone").limit(200);
      if (error) {
        if (missingColumn(error)) return null;
        console.error("[whatsapp-concierge] equipe", error.code || "error");
        return null;
      }
      return matchStaffByPhone((data || []) as { id: string; phone: string | null }[], e164);
    },
    async commitClientWrite(row) {
      return commitClientChange(admin, row);
    },
    async performSpace(row) {
      const { liveSpaceDeps } = await import("./concierge-space-live");
      return performClientSpace(
        admin,
        {
          action: {
            id: row.actionId,
            tool: row.tool,
            name: row.name,
            reference: row.reference,
            access: row.access,
          },
          message: row.message,
          customerId: row.customerId,
          holder: row.holder,
          staff: row.staff,
          staffId: row.staffId,
          party: row.party,
          hasFile: row.hasFile,
          piecePath: row.piecePath,
        },
        await liveSpaceDeps()
      );
    },
    async savePiece({ customerId, bytes, contentType }) {
      const type = pieceContentType(contentType);
      if (!type) return "skipped";
      if (bytesContainPan(bytes)) return "pan";
      const ext = type === "application/pdf" ? "pdf" : type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
      const path = `customers/${customerId}/whatsapp/${crypto.randomUUID()}.${ext}`;
      await uploadCrmFile(path, Buffer.from(bytes), type);
      lastPiecePath = path;
      const { error } = await admin.from("crm_travel_documents").insert(
        whatsappPieceInsert({ customerId, path, contentType: type, ext })
      );
      if (error) throw error;
      return "saved";
    },
    async attachHiddenPiece({ customerId, path, bookingId, travelerId, contentType }) {
      const name = path.split("/").pop() || "piece-whatsapp";
      const { error } = await admin.from("crm_booking_documents").insert({
        booking_id: bookingId,
        kind: "other",
        file_name: name,
        mime_type: contentType,
        storage_path: path,
        visible_to_client: false,
      });
      if (error) throw error;
      let person = travelerId;
      if (!person) {
        const { data } = await admin.from("crm_booking_travelers").select("id").eq("booking_id", bookingId);
        if (data?.length === 1) person = (data[0] as { id: string }).id;
      }
      if (!person) return;
      await admin
        .from("crm_travel_documents")
        .update({ traveler_id: person, booking_id: bookingId })
        .eq("customer_id", customerId)
        .eq("storage_path", path);
    },
    async requestAuthorizationCheck(input) {
      const stamp = new Date().toISOString();
      if (input.kind === "uk_eta") {
        const { syncUkEtaForBookingId } = await import("./uk-eta-run");
        const lines = await syncUkEtaForBookingId(admin, input.bookingId, { travelerId: input.travelerId, stamp });
        return { ok: lines.some((row) => row.travelerId === input.travelerId && row.canVerify) };
      }
      const { syncEstaForBookingId } = await import("./esta-run");
      const lines = await syncEstaForBookingId(admin, input.bookingId, { travelerId: input.travelerId, stamp });
      return { ok: lines.some((row) => row.travelerId === input.travelerId && row.canVerify) };
    },
    async saveVoiceNote({ customerId, bytes, contentType }) {
      const audio = normalizeAudioType(contentType);
      if (!audio) return null;
      const path = voiceNoteStoragePath(customerId, audio.ext);
      await uploadCrmFile(path, Buffer.from(bytes), audio.mime);
      return { path };
    },
  };
}
