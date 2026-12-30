import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isGmailRateLimit } from "@/lib/crm/gmail-rate";
import { createServiceClient } from "@/lib/supabase/admin";
import { resolveStoredMime } from "@/lib/crm/file-mime";
import {
  currentHistoryId,
  gmailConfigured,
  gmailLabelNames,
  getAttachmentBytes,
  getMessage,
  getThread,
  GmailHistoryTooOldError,
  listHistoryMessageIds,
  listMessageIdsByQuery,
  listMessagesByLabel,
  resolveLabelIds,
} from "@/lib/crm/gmail";
import {
  BILLET_AVION_LABEL,
  BILLET_BACKFILL_DONE,
  BOOKING_CANCELLATION_LABEL,
  CRM_ALIAS_LABEL,
  CDSGROUPE_LABEL,
  RESERVATIONS_TBA_LABEL,
  gmailLabelMatchKey,
  isBookingCancellationLabel,
  nextBilletBackfillCursor,
  unseenMessageIds,
} from "@/lib/crm/gmail-parse";
import {
  extractBookingFromPrepared,
  preparedFileText,
  type PreparedIngestFile,
} from "@/lib/crm/ingest-file";
import { clipEmailBody } from "@/lib/crm/email-source";
import { classifyInboundMail, dropInboundImage } from "@/lib/crm/email-prefilter";
import {
  CANCELLATION_REPLY_LABEL,
  REMOVED_CARD_REASON,
  hasWave1Mark,
  horsReservationReason,
  mailUsesWave1,
  obviousNonReservation,
  parseStoredGmailId,
  wave1RematchSince,
  hasReservationCard,
  nonReservationReason,
  looksLikeCancellation,
  mailboxMessageId,
} from "@/lib/crm/email-wave1";
import { ensureWave1Cutoff } from "@/lib/crm/email-wave1-run";
import { withoutTariffPassengers } from "@/lib/crm/ticket-party";
import { preparedLooksLikeImage, preparedLooksLikePdf, screenInboundExtract } from "@/lib/crm/ingest-samples";
import { isNestedMailFile, unfoldMail } from "@/lib/crm/nested-mail";
import { isAgencySender, shouldNotifyInboundMail } from "@/lib/crm/email-reply-gate";
import { loadSentMailIndex, rememberSentMail } from "@/lib/crm/sent-mail";
import { distinctPassengerTickets, openThreadParent, sharesInboxGroup, type ThreadRow } from "@/lib/crm/email-thread";
import { toAuditRow } from "@/lib/crm/audit-events";
import { scoreExtractFields } from "@/lib/crm/extract-confidence";
import { buildImportProposal } from "@/lib/crm/import-proposal";
import {
  applyFreshFlightParse,
  autoAttachNotBefore,
  FLIGHT_PARSER_REVISION,
  flightExtractIsStale,
  hasUsableFlight,
  receivedTooOldForAutoAttach,
} from "@/lib/crm/email-flight-deposit";
import { enterFlightRematch, leaveFlightRematch } from "@/lib/crm/email-flight-rematch";
import { missingRematchColumn, rematchRetryBefore } from "@/lib/crm/email-rematch-queue";
import {
  AUTO_ATTACH_ATTEMPT_CAP,
  autoAttachGaveUp,
  autoAttachNeedsCardChoice,
  hasCardChoiceMark,
  markCardChoice,
} from "@/lib/crm/email-auto-stop";
import { EMAIL_BODY_MISSING_MARK, bodyBackfillSince, hasBodyMissingMark, markBodyMissing } from "@/lib/crm/email-body-backfill";
import { parsedItemsFromText, reopenFalseSupplierCancellation } from "@/lib/crm/ingest-parse";
import {
  aiGatewayConfigured,
  isAllowedIngestType,
  MAX_INGEST_BYTES,
  MAX_INGEST_FILES,
  detectCancellationDocument,
  isCancellationExtract,
  parseExtractPayloadSafe,
  type BookingExtract,
  type IngestWarning,
} from "@/lib/crm/ingest-types";
import { uploadCrmFile, downloadCrmFile, safeFileName } from "@/lib/crm/files";
import {
  mergeBookingSuggestions,
  deterministicBookingId,
  extractReferences,
  suggestBookingByClientEmail,
  suggestBookingByDestination,
  suggestBookingByHotelStay,
  suggestBookingByReference,
  suggestBookingByTraveler,
  suggestBookingByTripSignals,
  suggestCustomerFromExtract,
  soleCompatibleDestinationId,
  type HotelStayCard,
} from "@/lib/crm/email-match";
import {
  EMAIL_INBOX_QUEUE_STATUSES,
  type CrmBooking,
  type CrmCustomer,
  type CrmEmailIngest,
  type EmailIngestAttachment,
  type EmailIngestCandidate,
} from "@/lib/crm/types";

export const EMAIL_SYNC_PROVIDER = "gmail";

/** Le webhook peut capturer même sans IA ; le parsing exige l'IA. */
export function emailParsingReady() {
  return gmailConfigured() && aiGatewayConfigured();
}

type Admin = SupabaseClient;

async function getSync(admin: Admin) {
  const { data } = await admin
    .from("crm_email_sync")
    .select("*")
    .eq("provider", EMAIL_SYNC_PROVIDER)
    .maybeSingle();
  return data as
    | { provider: string; history_id: string | null; watch_expiration: string | null }
    | null;
}

export async function setEmailHistoryId(admin: Admin, historyId: string) {
  if (!historyId) return;
  await admin
    .from("crm_email_sync")
    .upsert(
      { provider: EMAIL_SYNC_PROVIDER, history_id: historyId },
      { onConflict: "provider" }
    );
}

export async function setEmailWatch(
  admin: Admin,
  historyId: string,
  expirationMs: string
) {
  const expiration = expirationMs
    ? new Date(Number(expirationMs)).toISOString()
    : null;
  await admin.from("crm_email_sync").upsert(
    {
      provider: EMAIL_SYNC_PROVIDER,
      history_id: historyId || null,
      watch_expiration: expiration,
    },
    { onConflict: "provider" }
  );
}

/**
 * Depuis une notification push (historyId), liste les messages nouveaux ou
 * relabellisés sous les labels ciblés et insère des lignes `received`
 * (idempotent sur gmail_message_id). Traitement lourd délégué au cron.
 */
export async function captureGmailHistory(
  notifiedHistoryId: string
): Promise<{ captured: number; historyId: string }> {
  const admin = createServiceClient();
  const sync = await getSync(admin);
  const startHistoryId = sync?.history_id || notifiedHistoryId;
  if (!startHistoryId) {
    // Aucune base : on s'aligne sur la notification pour la prochaine fois.
    await setEmailHistoryId(admin, notifiedHistoryId);
    return { captured: 0, historyId: notifiedHistoryId };
  }

  const labelIds = await resolveLabelIds(gmailLabelNames());
  if (!labelIds.size) {
    await setEmailHistoryId(admin, notifiedHistoryId);
    return { captured: 0, historyId: notifiedHistoryId };
  }

  const perMessageLabel = new Map<string, string>();
  const threadMessages: { id: string; threadId: string }[] = [];
  let latest = startHistoryId;
  try {
    for (const [labelName, labelId] of labelIds) {
      const listed = await listHistoryMessageIds(startHistoryId, labelId);
      if (Number(listed.historyId) > Number(latest)) latest = listed.historyId;
      for (const id of listed.messageIds) {
        if (!perMessageLabel.has(id)) perMessageLabel.set(id, labelName);
      }
      for (const row of listed.threadMessages) {
        if (!threadMessages.some((known) => known.id === row.id)) threadMessages.push(row);
      }
    }
  } catch (err) {
    if (err instanceof GmailHistoryTooOldError) {
      // Curseur trop ancien : re-baseline sur l'historique courant.
      const fresh = await currentHistoryId();
      await setEmailHistoryId(admin, fresh || notifiedHistoryId);
      return { captured: 0, historyId: fresh || notifiedHistoryId };
    }
    throw err;
  }

  let captured = 0;
  for (const [messageId, label] of perMessageLabel) {
    const { error } = await admin
      .from("crm_email_ingest")
      .upsert(
        { gmail_message_id: messageId, label, status: "received" },
        { onConflict: "gmail_message_id", ignoreDuplicates: true }
      );
    if (!error) captured += 1;
  }

  const missingThreads = threadMessages.filter((row) => !perMessageLabel.has(row.id));
  if (missingThreads.length) {
    const threadIds = [...new Set(missingThreads.map((row) => row.threadId))];
    const { data: knownThreads } = await admin
      .from("crm_email_ingest")
      .select("gmail_thread_id, label")
      .in("gmail_thread_id", threadIds)
      .limit(200);
    const labelOf = new Map<string, string>();
    for (const row of knownThreads || []) {
      const threadId = String(row.gmail_thread_id || "");
      if (threadId && !labelOf.has(threadId)) labelOf.set(threadId, String(row.label || ""));
    }
    for (const row of missingThreads) {
      const label = labelOf.get(row.threadId);
      if (!label || perMessageLabel.has(row.id)) continue;
      const { error } = await admin
        .from("crm_email_ingest")
        .upsert(
          { gmail_message_id: row.id, label, status: "received" },
          { onConflict: "gmail_message_id", ignoreDuplicates: true }
        );
      if (!error) {
        perMessageLabel.set(row.id, label);
        captured += 1;
      }
    }
  }

  const nextHistory =
    Number(notifiedHistoryId) > Number(latest) ? notifiedHistoryId : latest;
  await setEmailHistoryId(admin, nextHistory);
  return { captured, historyId: nextHistory };
}

/**
 * Rattrapage (cron) : avance le curseur jusqu'à l'historique courant même si
 * aucune notification push n'est arrivée. Sûr et idempotent.
 */
export async function catchUpGmailHistory() {
  const current = await currentHistoryId();
  if (!current) return { captured: 0, historyId: "" };
  return captureGmailHistory(current);
}

const BILLET_BACKFILL_PROVIDER = "gmail-billet-avion";
const CANCELLATION_BACKFILL_PROVIDER = "gmail-booking-cancellation";
const BILLET_BACKFILL_PAGE = 40;
const BILLET_BACKFILL_NEW = 15;

/**
 * Importe les messages déjà sous un label suivi.
 * L'historique Gmail ne voit que les changements après le curseur : sans ce
 * passage, les mails déjà labellisés ne rentrent jamais.
 * Le curseur (page Gmail, puis `done`) vit dans `crm_email_sync`.
 */
async function backfillLabeledMessages(
  provider: string,
  labelKey: string,
  opts?: { allowHeadScan?: boolean }
): Promise<{ captured: number; scanned: number }> {
  const target = gmailLabelNames().find((name) => gmailLabelMatchKey(name) === labelKey);
  if (!target) return { captured: 0, scanned: 0 };

  const admin = createServiceClient();
  const { data: sync } = await admin
    .from("crm_email_sync")
    .select("history_id")
    .eq("provider", provider)
    .maybeSingle();
  const stored = String(sync?.history_id || "").trim();
  const headOnly = stored === BILLET_BACKFILL_DONE;
  if (headOnly && !opts?.allowHeadScan) return { captured: 0, scanned: 0 };

  const labelIds = await resolveLabelIds([target]);
  const labelId = labelIds.get(target);
  if (!labelId) return { captured: 0, scanned: 0 };
  let resumeToken = !stored || headOnly ? "" : stored;

  let page: { ids: string[]; nextPageToken?: string };
  try {
    page = await listMessagesByLabel(
      labelId,
      BILLET_BACKFILL_PAGE,
      resumeToken || undefined
    );
  } catch (err) {
    if (!resumeToken) throw err;
    resumeToken = "";
    page = await listMessagesByLabel(labelId, BILLET_BACKFILL_PAGE);
  }

  const known = new Set<string>();
  if (page.ids.length) {
    const { data: existing } = await admin
      .from("crm_email_ingest")
      .select("gmail_message_id")
      .in("gmail_message_id", page.ids);
    for (const row of existing || []) {
      if (row.gmail_message_id) known.add(String(row.gmail_message_id));
    }
  }

  const unseen = page.ids.filter((id) => !known.has(id));
  const { cursor, insertIds } = nextBilletBackfillCursor({
    unseenIds: unseen,
    insertLimit: BILLET_BACKFILL_NEW,
    nextPageToken: page.nextPageToken,
    resumeToken,
    headOnly,
  });

  let captured = 0;
  let failed = false;
  for (const messageId of insertIds) {
    const { error } = await admin.from("crm_email_ingest").upsert(
      { gmail_message_id: messageId, label: target, status: "received" },
      { onConflict: "gmail_message_id", ignoreDuplicates: true }
    );
    if (error) {
      failed = true;
      break;
    }
    captured += 1;
  }

  await admin.from("crm_email_sync").upsert(
    {
      provider,
      history_id: (failed ? resumeToken : cursor) || null,
    },
    { onConflict: "provider" }
  );

  return { captured, scanned: page.ids.length };
}

export function backfillBilletAvionMessages(opts?: { allowHeadScan?: boolean }) {
  return backfillLabeledMessages(BILLET_BACKFILL_PROVIDER, BILLET_AVION_LABEL, opts);
}

export function backfillBookingCancellationMessages(opts?: { allowHeadScan?: boolean }) {
  return backfillLabeledMessages(CANCELLATION_BACKFILL_PROVIDER, BOOKING_CANCELLATION_LABEL, opts);
}

const CRM_BACKFILL_PROVIDER = "gmail-crm";

/** Importe les messages déjà sous `label:crm`. */
export function backfillCrmMessages(opts?: { allowHeadScan?: boolean }) {
  return backfillLabeledMessages(CRM_BACKFILL_PROVIDER, CRM_ALIAS_LABEL, opts);
}

const RESERVATIONS_TBA_BACKFILL_PROVIDER = "gmail-reservations-tba";

/** Importe les messages déjà sous `label:reservations-tba`. */
export function backfillReservationsTbaMessages(opts?: { allowHeadScan?: boolean }) {
  return backfillLabeledMessages(RESERVATIONS_TBA_BACKFILL_PROVIDER, RESERVATIONS_TBA_LABEL, opts);
}

const CDSGROUPE_BACKFILL_PROVIDER = "gmail-cdsgroupe.com";

/** Importe les messages déjà sous `label:cdsgroupe.com`. */
export function backfillCdsgroupeMessages(opts?: { allowHeadScan?: boolean }) {
  return backfillLabeledMessages(CDSGROUPE_BACKFILL_PROVIDER, CDSGROUPE_LABEL, opts);
}

async function computeSuggestions(admin: Admin, extract: BookingExtract) {
  const [{ data: customers }, { data: companionData }] = await Promise.all([
    admin.from("crm_customers").select("id, first_name, last_name, usage_name, company_name, email"),
    admin.from("crm_travel_companions").select("id, customer_id, first_name, last_name, usage_name"),
  ]);
  const people = (customers || []) as (Pick<
    CrmCustomer,
    "id" | "first_name" | "last_name" | "company_name" | "email"
  > & { usage_name?: string | null })[];
  const companionList = (
    (companionData || []) as {
      id: string;
      customer_id: string | null;
      first_name: string | null;
      last_name: string | null;
      usage_name?: string | null;
    }[]
  ).flatMap((row) => (row.customer_id ? [{ ...row, customer_id: row.customer_id }] : []));
  const { autoCustomerId, candidates } = suggestCustomerFromExtract(people, extract, companionList);

  const { data: bookings } = await admin
    .from("crm_bookings")
    .select("id, customer_id, reference, title, destination, start_date, end_date, status")
    .is("archived_at", null);
  const bookingList = (bookings || []) as (Pick<
    CrmBooking,
    "id" | "reference" | "title" | "destination" | "start_date" | "end_date" | "status"
  > & { customer_id: string })[];
  const ids = bookingList.map((b) => b.id);
  const itemsByBooking = new Map<string, { confirmation_ref: string | null; details?: Record<string, unknown> | null }[]>();
  const hotelCards: HotelStayCard[] = [];
  const travelerRows: { booking_id: string; first_name: string | null; last_name: string | null }[] = [];
  const attachedRefs = new Map<string, string[]>();
  const [{ data: travelers }, { data: attachedMails }] = await Promise.all([
    admin.from("crm_booking_travelers").select("booking_id, first_name, last_name"),
    admin
      .from("crm_email_ingest")
      .select("created_booking_id, suggested_booking_id, confirmation_refs")
      .eq("status", "attached")
      .limit(2000),
  ]);
  for (const row of travelers || []) {
    if (row.booking_id) travelerRows.push(row);
  }
  for (const mail of attachedMails || []) {
    const bookingId = mail.created_booking_id || mail.suggested_booking_id;
    const refs = Array.isArray(mail.confirmation_refs) ? mail.confirmation_refs.filter((ref) => typeof ref === "string") : [];
    if (!bookingId || !refs.length) continue;
    const list = attachedRefs.get(bookingId) || [];
    attachedRefs.set(bookingId, [...list, ...refs]);
  }
  if (ids.length) {
    const [{ data: items }, { data: hotels }] = await Promise.all([
      admin.from("crm_booking_items").select("booking_id, confirmation_ref, details").in("booking_id", ids),
      admin
        .from("crm_booking_items")
        .select("booking_id, kind, title, confirmation_ref, start_at, end_at, details, lifecycle")
        .eq("kind", "hotel")
        .in("booking_id", ids),
    ]);
    for (const item of (items || []) as {
      booking_id: string;
      confirmation_ref: string | null;
      details?: Record<string, unknown> | null;
    }[]) {
      const arr = itemsByBooking.get(item.booking_id) || [];
      arr.push({ confirmation_ref: item.confirmation_ref, details: item.details || null });
      itemsByBooking.set(item.booking_id, arr);
    }
    for (const hotel of (hotels || []) as HotelStayCard[]) {
      if (hotel.booking_id) hotelCards.push(hotel);
    }
  }

  const destination = isCancellationExtract(extract)
    ? { autoBookingId: null, candidates: [] }
    : suggestBookingByDestination(extract, bookingList, people);
  const hotelStay = suggestBookingByHotelStay(extract, bookingList, hotelCards, people);
  const byEmail = suggestBookingByClientEmail(extract, bookingList, people);
  const byTraveler = suggestBookingByTraveler(extract, bookingList, travelerRows, companionList, people);
  const booking = mergeBookingSuggestions(
    suggestBookingByReference(extract, bookingList, itemsByBooking, attachedRefs),
    byTraveler,
    byEmail,
    hotelStay,
    suggestBookingByTripSignals(extract, bookingList, people),
    destination
  );
  const tier = deterministicBookingId(booking.candidates);
  let suggestedBookingId = booking.autoBookingId;
  if (tier.tier === "reference") suggestedBookingId = tier.bookingId;
  if (tier.tier === "email_dates") suggestedBookingId = null;
  if (!suggestedBookingId) {
    suggestedBookingId = soleCompatibleDestinationId(
      tier.tier,
      hotelStay.candidates.length,
      destination.candidates,
      extract
    );
  }

  const merged: EmailIngestCandidate[] = [...candidates];
  for (const cand of booking.candidates) {
    const customerId = cand.customer_id || autoCustomerId;
    if (!customerId) continue;
    merged.push({
      customer_id: customerId,
      booking_id: cand.booking_id,
      label: cand.label,
      reason: cand.reason,
      score: cand.score,
      start_date: cand.start_date,
      end_date: cand.end_date,
      covers_passengers: cand.covers_passengers,
      destination: cand.destination,
    });
  }

  const bookingCustomerId = suggestedBookingId
    ? booking.candidates.find((row) => row.booking_id === suggestedBookingId)?.customer_id
    : null;

  return {
    suggested_customer_id: bookingCustomerId || autoCustomerId,
    suggested_booking_id: suggestedBookingId,
    candidates: merged.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, "fr")),
    match_tier: tier.tier,
    confirmation_refs: [...extractReferences(extract)],
  };
}

async function recordIngestAudit(
  admin: Admin,
  draft: Parameters<typeof toAuditRow>[0]
) {
  const { error } = await admin.from("crm_audit_events").insert(toAuditRow(draft));
  if (error) console.error("[audit] écriture impossible");
}

/** Décision humaine (rattacher, refuser, créer). Le détail ne contient pas l’extract. */
export async function noteIngestDecision(
  admin: Admin,
  draft: Parameters<typeof toAuditRow>[0]
) {
  await recordIngestAudit(admin, draft);
}

/** Ferme les autres messages du même fil ou de la même confirmation. N’efface rien. */
export async function closeIngestSiblings(
  admin: Admin,
  row: ThreadRow,
  status: "attached" | "refused" | "ignored",
  actorId: string | null
) {
  const { data } = await admin
    .from("crm_email_ingest")
    .select("id, gmail_thread_id, confirmation_refs, grouped_into, extract")
    .in("status", [...EMAIL_INBOX_QUEUE_STATUSES])
    .neq("id", row.id)
    .limit(400);
  const ids = ((data || []) as ThreadRow[]).filter((other) => sharesInboxGroup(row, other)).map((other) => other.id);
  if (!ids.length) return 0;
  await admin.from("crm_email_ingest").update({ status, grouped_into: row.id }).in("id", ids);
  await recordIngestAudit(admin, {
    actorKind: actorId ? "human" : "auto",
    actorId,
    action: "group",
    emailIngestId: row.id,
    summary: `${ids.length} message(s) du même fil`,
    detail: { status },
  });
  return ids.length;
}

/**
 * Enregistre l’extract et les suggestions. Ne rattache pas, ne crée pas,
 * n’annule pas. Le parse ne crée pas de dossier et ne modifie pas les cartes.
 */
export async function matchAndStoreExtract(
  admin: Admin,
  rowId: string,
  extract: BookingExtract,
  warnings: IngestWarning[],
  attachments: EmailIngestAttachment[]
) {
  const suggestions = await computeSuggestions(admin, extract);
  const stamped = { ...extract, parser_revision: FLIGHT_PARSER_REVISION };
  await admin
    .from("crm_email_ingest")
    .update({
      extract: stamped,
      warnings,
      attachments,
      candidates: suggestions.candidates,
      suggested_customer_id: suggestions.suggested_customer_id,
      suggested_booking_id: suggestions.suggested_booking_id,
      status: suggestions.suggested_customer_id ? "matched" : "parsed",
      confirmation_refs: suggestions.confirmation_refs,
      match_tier: suggestions.match_tier,
      error: null,
    })
    .eq("id", rowId);
  await recordIngestAudit(admin, {
    actorKind: "auto",
    action: "suggest",
    emailIngestId: rowId,
    bookingId: suggestions.suggested_booking_id,
    customerId: suggestions.suggested_customer_id,
    summary: suggestions.match_tier,
    detail: { tier: suggestions.match_tier },
  });
  return suggestions;
}

async function textOfStoredFlight(row: CrmEmailIngest) {
  const parts: string[] = [];
  const body = (row.body_text || "").trim();
  if (body) parts.push(body);
  const files = await loadEmailIngestFiles(row);
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const prepared: PreparedIngestFile = { name: file.name, type: file.type, bytes };
    const text = await preparedFileText(prepared);
    if (text.trim()) parts.push(text);
  }
  return parts.join("\n");
}

/** Relit un extract ancien avec le parseur courant. Sans texte, on garde les vols déjà lus. */
export async function refreshStaleFlightExtract(row: CrmEmailIngest) {
  const current = parseExtractPayloadSafe(row.extract);
  if (!flightExtractIsStale(row.extract)) return { extract: current, reparsed: false };
  const source = await textOfStoredFlight(row);
  const fresh = source.trim() ? parsedItemsFromText(source) : { items: [], travelers: [] };
  return { extract: applyFreshFlightParse(current, fresh), reparsed: true };
}

/** Relance les suggestions, relit le parseur si besoin, et ouvre ou rattache le séjour. */
export async function rematchEmailIngestRow(
  row: CrmEmailIngest,
  siblings?: import("@/lib/crm/reservation-open").ReservationMail[],
  cutoff?: string
) {
  if (!row.extract) throw new Error("Extract introuvable");
  if (autoAttachGaveUp(row.rematch_attempts)) {
    return {
      suggestions: {
        suggested_customer_id: null,
        suggested_booking_id: null,
        candidates: [],
        match_tier: "none",
        confirmation_refs: [] as string[],
      },
      attached: false,
      reparsed: false,
    };
  }
  const refreshed = await refreshStaleFlightExtract(row);
  let extract = reopenFalseSupplierCancellation(refreshed.extract, row.subject || "");
  if (
    extract.document_status !== "identity" &&
    (isBookingCancellationLabel(row.label) ||
      detectCancellationDocument(
        `${row.subject || ""}\n${extract.title || ""}\n${extract.notes_client || ""}\n${extract.notes_internal || ""}`
      ))
  ) {
    extract.document_status = "cancelled";
  }
  const admin = createServiceClient();
  const { loadOpenReservationMails, openProvisionalStayFromMail, closeUnopenableReread } = await import(
    "@/lib/crm/reservation-open-run"
  );
  const { repairExtractNames } = await import("@/lib/crm/reservation-open");
  const context = siblings || (await loadOpenReservationMails(admin));
  extract = repairExtractNames(
    extract,
    context.filter((mail) => mail.id !== row.id).map((mail) => mail.extract)
  );
  const suggestions = await matchAndStoreExtract(admin, row.id, extract, row.warnings || [], row.attachments || []);
  let attached = false;
  const wave1 = Boolean(cutoff && mailUsesWave1(row.received_at, cutoff));
  if (
    wave1 &&
    !receivedTooOldForAutoAttach(row.received_at) &&
    !hasCardChoiceMark(row.warnings) &&
    !autoAttachGaveUp(row.rematch_attempts)
  ) {
    try {
      const { applyMailDecision } = await import("@/lib/crm/email-decision-run");
      const result = await applyMailDecision(
        admin,
        {
          ...row,
          extract,
          candidates: suggestions.candidates,
          suggested_customer_id: suggestions.suggested_customer_id,
          suggested_booking_id: suggestions.suggested_booking_id,
        },
        {
          wave1: true,
          siblings: context,
          receivedAt: row.received_at,
        }
      );
      attached = result.applied;
    } catch (err) {
      await stopAutoAttach(admin, row, err);
    }
  } else if (!receivedTooOldForAutoAttach(row.received_at) && !hasCardChoiceMark(row.warnings) && !autoAttachGaveUp(row.rematch_attempts)) {
    try {
      const { decideStayAutoAttach, decideStayAutoCreate } = await import("@/lib/crm/email-stay-open");
      const { autoCreateStayFromMail, autoSettleStay } = await import("@/lib/crm/email-stay-open-run");
      const decision = decideStayAutoAttach(extract, suggestions.candidates, { receivedAt: row.received_at });
      if (decision) {
        const result = await autoSettleStay(admin, { ...row, extract }, decision);
        attached = result.wrote;
        if (!attached && result.removed) {
          const cut = cutoff || (await ensureWave1Cutoff(admin));
          if (mailUsesWave1(row.received_at, cut)) await closeRemovedCardMail(admin, row);
        }
      } else {
        const create = decideStayAutoCreate(extract, suggestions.candidates, {
          receivedAt: row.received_at,
          mailId: row.id,
          siblings: context,
        });
        if (create && "customerId" in create) {
          const result = await autoCreateStayFromMail(admin, { ...row, extract }, create.customerId);
          attached = result.wrote;
        } else if (create) {
          const result = await openProvisionalStayFromMail(admin, { ...row, extract }, create.provisional);
          attached = result.wrote;
        } else {
          const { planReservationOpens, rereadShouldClose, decideReferenceMail } = await import(
            "@/lib/crm/reservation-open"
          );
          const { loadBookingsForRefs, attachReferencedMail, reservationRefsOf } = await import(
            "@/lib/crm/reservation-open-run"
          );
          const refs = reservationRefsOf({ ...row, extract });
          const referenced = decideReferenceMail(refs, await loadBookingsForRefs(admin, refs));
          if (referenced.action === "attach") {
            const result = await attachReferencedMail(admin, { ...row, extract }, referenced);
            attached = result.wrote;
          } else {
            const plan = planReservationOpens([
              { id: row.id, receivedAt: row.received_at, extract, candidates: suggestions.candidates },
              ...context.filter((mail) => mail.id !== row.id),
            ]);
            if (rereadShouldClose(plan, row.id, extract, row.received_at, refs)) await closeUnopenableReread(admin, row);
          }
        }
      }
    } catch (err) {
      await stopAutoAttach(admin, row, err);
    }
  }
  return { suggestions, attached, reparsed: refreshed.reparsed };
}

async function stopAutoAttach(
  admin: Admin,
  row: { id: string; warnings?: unknown; rematch_attempts?: number | null },
  err: unknown
) {
  const message = err instanceof Error ? err.message : "";
  if (autoAttachNeedsCardChoice(message)) {
    await admin
      .from("crm_email_ingest")
      .update({
        warnings: markCardChoice(row.warnings),
        error: message.slice(0, 500),
        rematch_attempts: AUTO_ATTACH_ATTEMPT_CAP,
      })
      .eq("id", row.id);
    return;
  }
  console.error("[import] rattachement automatique non fait", message);
}

function rematchQueueQuery(admin: Admin, since: string) {
  return admin
    .from("crm_email_ingest")
    .select("*")
    .in("status", ["parsed", "matched"])
    .not("extract", "is", null)
    .is("created_booking_id", null)
    .lt("rematch_attempts", AUTO_ATTACH_ATTEMPT_CAP)
    .not("warnings", "cs", JSON.stringify([{ file: "email", message: "choix-carte" }]))
    .gte("received_at", since)
    .gte("received_at", autoAttachNotBefore());
}

/**
 * Huit mails au plus : jamais tentés d’abord (les plus anciens), sinon la
 * tentative la plus ancienne, pas avant le délai. Sans les colonnes de reprise,
 * `updated_at` fait avancer la file quand même.
 */
async function loadRematchBatch(admin: Admin, bounded: number, since: string) {
  const retryBefore = rematchRetryBefore();
  const primary = await rematchQueueQuery(admin, since)
    .or(`rematch_attempted_at.is.null,rematch_attempted_at.lt.${retryBefore}`)
    .order("rematch_attempted_at", { ascending: true, nullsFirst: true })
    .order("received_at", { ascending: true })
    .limit(bounded);
  if (!primary.error) return { rows: (primary.data || []) as CrmEmailIngest[], stamp: true };
  if (!missingRematchColumn(primary.error)) throw new Error(primary.error.message);
  const fallback = await rematchQueueQuery(admin, since)
    .lt("updated_at", retryBefore)
    .order("updated_at", { ascending: true })
    .order("received_at", { ascending: true })
    .limit(bounded);
  if (fallback.error) throw new Error(fallback.error.message);
  return { rows: (fallback.data || []) as CrmEmailIngest[], stamp: false };
}

async function stampRematchAttempt(admin: Admin, row: CrmEmailIngest) {
  const attempts = typeof row.rematch_attempts === "number" ? row.rematch_attempts : 0;
  const { error } = await admin
    .from("crm_email_ingest")
    .update({
      rematch_attempted_at: new Date().toISOString(),
      rematch_attempts: attempts + 1,
    })
    .eq("id", row.id);
  if (error && !missingRematchColumn(error)) console.error("[import] tentative de reprise non notée");
}

/**
 * Rattrapage borné des mails déjà en file. Idempotent : un mail déposé n’est pas repris,
 * un extract déjà relu ne l’est plus. Aucun message au client.
 */
async function markHorsReservation(
  admin: Admin,
  rowId: string,
  patch: Record<string, unknown>,
  detail: string
) {
  const reason = horsReservationReason(detail);
  await admin
    .from("crm_email_ingest")
    .update({ ...patch, status: "ignored", ignore_reason: reason, error: null })
    .eq("id", rowId);
  await recordIngestAudit(admin, {
    actorKind: "auto",
    action: "ignore",
    emailIngestId: rowId,
    summary: reason,
  });
}

async function closeRemovedCardMail(admin: Admin, row: { id: string }) {
  await admin
    .from("crm_email_ingest")
    .update({
      status: "ignored",
      ignore_reason: REMOVED_CARD_REASON,
      rematch_attempts: AUTO_ATTACH_ATTEMPT_CAP,
    })
    .eq("id", row.id);
  await recordIngestAudit(admin, {
    actorKind: "auto",
    action: "ignore",
    emailIngestId: row.id,
    summary: REMOVED_CARD_REASON,
  });
}

export async function rematchStoredEmailIngest(limit = 8) {
  const bounded = Math.min(20, Math.max(1, limit));
  enterFlightRematch();
  const admin = createServiceClient();
  try {
    const cutoff = await ensureWave1Cutoff(admin);
    const since = wave1RematchSince(cutoff);
    const { rows, stamp } = await loadRematchBatch(admin, bounded, since);
    let rematched = 0;
    let attached = 0;
    let reparsed = 0;
    let failed = 0;
    const { loadOpenReservationMails } = await import("@/lib/crm/reservation-open-run");
    const siblings = await loadOpenReservationMails(admin);
    for (const row of rows) {
      if (autoAttachGaveUp(row.rematch_attempts)) continue;
      if (stamp) await stampRematchAttempt(admin, row);
      try {
        const result = await rematchEmailIngestRow(row, siblings, cutoff);
        rematched += 1;
        if (result.attached) attached += 1;
        if (result.reparsed) reparsed += 1;
      } catch (err) {
        failed += 1;
        const message = err instanceof Error ? err.message : "Rapprochement impossible";
        await admin.from("crm_email_ingest").update({ error: message }).eq("id", row.id);
      }
    }
    return { scanned: rows.length, rematched, attached, reparsed, failed };
  } finally {
    leaveFlightRematch();
  }
}

async function storeAttachment(
  rowId: string,
  name: string,
  mime: string,
  bytes: Uint8Array
): Promise<EmailIngestAttachment> {
  const path = `email-ingest/${rowId}/${Date.now()}-${safeFileName(name)}`;
  const stored = resolveStoredMime(mime, name);
  await uploadCrmFile(path, Buffer.from(bytes), stored, { upsert: true });
  return { name, path, mime_type: stored };
}

/** Texte du mail et des PDF. Les images n’y entrent pas. */
async function inboundCorpus(files: PreparedIngestFile[]) {
  const parts: string[] = [];
  let images = 0;
  let pdfs = 0;
  for (const file of files) {
    if (preparedLooksLikeImage(file)) {
      images += 1;
      continue;
    }
    if (preparedLooksLikePdf(file)) pdfs += 1;
    const text = await preparedFileText(file);
    if (text.trim()) parts.push(text);
  }
  const text = parts.join("\n");
  return { sourceText: text, corroborationText: text, imageOnly: images > 0 && pdfs === 0 };
}

/** Traite une ligne `received` : télécharge le mail, extrait, rapproche. Ne crée pas de dossier et ne touche pas aux cartes. */
export async function processEmailIngestRow(
  row: CrmEmailIngest,
  opts?: { mailbox?: string; autoSettle?: boolean; keep?: boolean; wave1Cutoff?: string }
) {
  const admin = createServiceClient();
  const storedGmail = parseStoredGmailId(row.gmail_message_id);
  const mailbox = opts?.mailbox || storedGmail.mailbox;
  const message = await getMessage(storedGmail.gmailId, mailbox);
  const bodyPreview = (message.text || "").trim();
  const sent = await loadSentMailIndex(admin);
  if (isAgencySender(message.from) || isAgencySender(message.fromEmail)) {
    await rememberSentMail(
      {
        subject: message.subject,
        rfcMessageId: message.messageId,
        gmailThreadId: message.threadId,
        source: "gmail-copy",
      },
      admin
    );
  }
  const crmReply = shouldNotifyInboundMail(
    {
      label: row.label,
      from: message.from || message.fromEmail,
      subject: message.subject,
      messageId: message.messageId,
      inReplyTo: message.inReplyTo,
      references: message.references,
      threadId: message.threadId,
      autoSubmitted: message.autoSubmitted,
    },
    sent
  );
  const skip = classifyInboundMail({ subject: message.subject, text: bodyPreview, label: row.label });
  const headerPatch = {
    gmail_thread_id: message.threadId || row.gmail_thread_id,
    from_email: message.fromEmail || row.from_email,
    subject: message.subject || row.subject,
    received_at: message.receivedAt || row.received_at,
    body_text: clipEmailBody(bodyPreview),
    body_html: clipEmailBody(message.html),
  };
  await admin.from("crm_email_ingest").update({ crm_reply: crmReply }).eq("id", row.id);
  const cutoff = opts?.wave1Cutoff || (await ensureWave1Cutoff(admin));
  const wave1 = mailUsesWave1(message.receivedAt || row.received_at, cutoff);
  const documents =
    message.attachments.filter((att) => !dropInboundImage(att)).length + (message.inlineMails?.length || 0);
  if (wave1 && !opts?.keep && !isBookingCancellationLabel(row.label) && row.label !== CANCELLATION_REPLY_LABEL) {
    const early = obviousNonReservation(message.subject, bodyPreview, documents);
    if (early) {
      await markHorsReservation(admin, row.id, headerPatch, early);
      return;
    }
  }
  if (skip && !opts?.keep) {
    const reason = wave1 ? horsReservationReason(skip.reason) : skip.reason;
    await admin
      .from("crm_email_ingest")
      .update({ ...headerPatch, status: "ignored", ignore_reason: reason, error: null })
      .eq("id", row.id);
    await recordIngestAudit(admin, {
      actorKind: "auto",
      action: "ignore",
      emailIngestId: row.id,
      summary: reason,
    });
    return;
  }

  const { data: openRows } = await admin
    .from("crm_email_ingest")
    .select("id, gmail_thread_id, confirmation_refs, grouped_into, received_at, extract")
    .in("status", [...EMAIL_INBOX_QUEUE_STATUSES])
    .neq("id", row.id)
    .limit(400);
  const queueParent = openThreadParent(
    {
      id: row.id,
      gmail_thread_id: message.threadId || row.gmail_thread_id,
      received_at: message.receivedAt || row.received_at,
      confirmation_refs: row.confirmation_refs,
      extract: row.extract,
    },
    (openRows || []) as ThreadRow[]
  );

  const prepared: PreparedIngestFile[] = [];
  const stored: EmailIngestAttachment[] = [];
  const mailNotes: IngestWarning[] = [];
  let count = 0;
  let skippedImages = 0;
  const keepForModel = (name: string, mime: string, size: number) => {
    if (!dropInboundImage({ filename: name, mimeType: mime, size })) return true;
    skippedImages += 1;
    return false;
  };
  const pushUnfolded = (name: string, raw: string | Uint8Array) => {
    const unfolded = unfoldMail(raw);
    if (!unfolded.texts.length && !unfolded.files.length) {
      mailNotes.push({ file: name || "message.eml", message: "Le billet électronique n’a pas pu être lu." });
      return;
    }
    if (unfolded.texts.length) {
      prepared.push({ name: name || "billet.eml", type: "text/plain", text: unfolded.texts.join("\n\n") });
    }
    for (const file of unfolded.files) {
      if (!keepForModel(file.name, file.mime, file.bytes.byteLength)) continue;
      if (!isAllowedIngestType(file.mime, file.name)) continue;
      prepared.push({ name: file.name, type: file.mime, bytes: file.bytes });
    }
  };
  for (const raw of message.inlineMails || []) pushUnfolded("message.eml", raw);
  for (const att of message.attachments) {
    if (dropInboundImage(att)) {
      skippedImages += 1;
      continue;
    }
    if (count >= MAX_INGEST_FILES) break;
    const nested = isNestedMailFile(att.mimeType, att.filename);
    if (!nested && !isAllowedIngestType(att.mimeType, att.filename)) continue;
    if (att.size && att.size > MAX_INGEST_BYTES) continue;
    const bytes = await getAttachmentBytes(storedGmail.gmailId, att.attachmentId, mailbox);
    if (!bytes.byteLength) continue;
    if (!keepForModel(att.filename, att.mimeType, bytes.byteLength)) continue;
    const saved = await storeAttachment(row.id, att.filename, att.mimeType, bytes);
    stored.push(saved);
    if (nested) pushUnfolded(att.filename, bytes);
    else prepared.push({ name: att.filename, type: saved.mime_type, bytes });
    count += 1;
  }
  if (skippedImages) {
    mailNotes.push({
      file: "images",
      message: "Images de signature, de logo ou sans réservation laissées de côté.",
    });
  }

  const body = (message.text || "").trim();
  const headed = [message.subject ? `Objet : ${message.subject}` : "", body]
    .filter(Boolean)
    .join("\n");
  if (headed) {
    prepared.push({ name: "corps-email.txt", type: "text/plain", text: headed });
  }

  const basePatch = {
    gmail_thread_id: message.threadId || row.gmail_thread_id,
    from_email: message.fromEmail || row.from_email,
    subject: message.subject || row.subject,
    received_at: message.receivedAt || row.received_at,
    body_text: clipEmailBody(body),
    body_html: clipEmailBody(message.html),
    attachments: stored,
  };

  if (!prepared.length) {
    await admin
      .from("crm_email_ingest")
      .update({
        ...basePatch,
        status: "parsed",
        warnings: mailNotes.length ? mailNotes : [{ file: "email", message: "Aucun contenu exploitable." }],
      })
      .eq("id", row.id);
    const { organizeInboundMail } = await import("@/lib/crm/inbox-organize-run");
    await organizeInboundMail(row.id);
    return;
  }

  const { extract: read, warnings } = await extractBookingFromPrepared(prepared);
  warnings.push(...mailNotes);
  const corpus = await inboundCorpus(prepared);
  const screened = screenInboundExtract(read, {
    receivedAt: message.receivedAt || row.received_at,
    sourceText: corpus.sourceText,
    corroborationText: corpus.corroborationText,
    imageOnly: corpus.imageOnly,
  });
  warnings.push(...screened.warnings);
  let extract = screened.extract;
  if (wave1) extract = withoutTariffPassengers(extract);
  const cancellationBlob = `${message.subject || ""}\n${body}`;
  if (
    extract.document_status !== "identity" &&
    (isBookingCancellationLabel(row.label) ||
      row.label === CANCELLATION_REPLY_LABEL ||
      detectCancellationDocument(cancellationBlob) ||
      looksLikeCancellation(cancellationBlob))
  ) {
    extract.document_status = "cancelled";
  }
  if (
    wave1 &&
    !opts?.keep &&
    extract.document_status !== "cancelled" &&
    !isCancellationExtract(extract) &&
    !hasReservationCard(extract)
  ) {
    const parked = nonReservationReason(message.subject, `${body}\n${corpus.sourceText}`);
    if (parked) {
      await markHorsReservation(admin, row.id, basePatch, parked);
      return;
    }
  }
  if (wave1 && !hasWave1Mark(warnings)) warnings.push({ file: "vague1", message: "prochain" });
  const { loadOpenReservationMails, openProvisionalStayFromMail, closeUnopenableReread } = await import(
    "@/lib/crm/reservation-open-run"
  );
  const { repairExtractNames } = await import("@/lib/crm/reservation-open");
  const siblings = await loadOpenReservationMails(admin);
  extract = repairExtractNames(
    extract,
    siblings.filter((mail) => mail.id !== row.id).map((mail) => mail.extract)
  );
  await admin.from("crm_email_ingest").update(basePatch).eq("id", row.id);
  const suggestions = await matchAndStoreExtract(admin, row.id, extract, warnings, stored);
  await copySuggestionOntoGrouped(admin, row.id, suggestions);
  const scored = scoreExtractFields(extract, headed);
  const { error: scoreError } = await admin
    .from("crm_email_ingest")
    .update({ field_confidence: scored.confidence, field_quotes: scored.fields })
    .eq("id", row.id);
  if (scoreError) console.error("[import] confiance non enregistrée");
  if (suggestions.suggested_booking_id) {
    const { data: stayItems } = await admin
      .from("crm_booking_items")
      .select("id, kind, title, confirmation_ref, start_at, end_at, details, lifecycle, amount, include_in_ledger")
      .eq("booking_id", suggestions.suggested_booking_id);
    const proposal = buildImportProposal(extract, stayItems || []);
    const { error: proposalError } = await admin.from("crm_import_proposals").insert({
      email_ingest_id: row.id,
      booking_id: suggestions.suggested_booking_id,
      confidence: scored.confidence,
      conflict: proposal.conflict,
      ops: proposal.ops,
    });
    if (proposalError) console.error("[import] proposition non enregistrée");
  }
  const skipSettle =
    opts?.autoSettle === false || hasCardChoiceMark(row.warnings) || autoAttachGaveUp(row.rematch_attempts);
  const receivedAt = message.receivedAt || row.received_at;
  if (wave1) {
    const { applyMailDecision } = await import("@/lib/crm/email-decision-run");
    await applyMailDecision(
      admin,
      {
        ...row,
        extract,
        attachments: stored,
        warnings,
        candidates: suggestions.candidates,
        suggested_customer_id: suggestions.suggested_customer_id,
        suggested_booking_id: suggestions.suggested_booking_id,
      },
      {
        wave1: true,
        siblings,
        receivedAt,
        apply: !skipSettle,
      }
    );
    const { data: organized } = await admin.from("crm_email_ingest").select("status").eq("id", row.id).maybeSingle();
    if (organized?.status !== "attached") await foldParsedConfirmation(admin, row.id, queueParent?.id || null);
    return;
  }
  if (skipSettle) return;
  const { decideStayAutoAttach, decideStayAutoCreate, hasUsableHotel } = await import("@/lib/crm/email-stay-open");
  const { autoCreateStayFromMail, autoSettleStay } = await import("@/lib/crm/email-stay-open-run");
  const decision = decideStayAutoAttach(extract, suggestions.candidates, { receivedAt });
  let settled = false;
  if (decision) {
    try {
      const result = await autoSettleStay(admin, { ...row, extract, attachments: stored }, decision);
      settled = result.wrote;
      if (!settled && result.removed && wave1) {
        await closeRemovedCardMail(admin, row);
        return;
      }
    } catch (err) {
      await stopAutoAttach(admin, row, err);
    }
  } else {
    const create = decideStayAutoCreate(extract, suggestions.candidates, {
      receivedAt,
      mailId: row.id,
      siblings,
    });
    try {
      if (create && "customerId" in create) {
        const result = await autoCreateStayFromMail(admin, { ...row, extract, attachments: stored }, create.customerId);
        settled = result.wrote;
      } else if (create) {
        const result = await openProvisionalStayFromMail(admin, { ...row, extract, attachments: stored }, create.provisional);
        settled = result.wrote;
      } else {
        const { planReservationOpens, rereadShouldClose, decideReferenceMail } = await import("@/lib/crm/reservation-open");
        const { loadBookingsForRefs, attachReferencedMail, reservationRefsOf } = await import(
          "@/lib/crm/reservation-open-run"
        );
        const refs = reservationRefsOf({ ...row, extract });
        const referenced = decideReferenceMail(refs, await loadBookingsForRefs(admin, refs));
        if (referenced.action === "attach") {
          const result = await attachReferencedMail(admin, { ...row, extract, attachments: stored }, referenced);
          settled = result.wrote;
        } else {
          const plan = planReservationOpens([
            { id: row.id, receivedAt, extract, candidates: suggestions.candidates },
            ...siblings.filter((mail) => mail.id !== row.id),
          ]);
          if (rereadShouldClose(plan, row.id, extract, receivedAt, refs)) await closeUnopenableReread(admin, row);
        }
      }
    } catch (err) {
      console.error("[import] création automatique non faite", err instanceof Error ? err.message : "");
    }
  }
  if (!settled && !hasUsableFlight(extract) && !hasUsableHotel(extract)) {
    const { organizeInboundMail } = await import("@/lib/crm/inbox-organize-run");
    await organizeInboundMail(row.id);
  }
  const { data: organized } = await admin.from("crm_email_ingest").select("status").eq("id", row.id).maybeSingle();
  if (organized?.status !== "attached") await foldParsedConfirmation(admin, row.id, queueParent?.id || null);
}

async function copySuggestionOntoGrouped(
  admin: Admin,
  parentId: string,
  suggestion: {
    suggested_booking_id: string | null;
    suggested_customer_id: string | null;
    candidates: EmailIngestCandidate[];
  }
) {
  if (!suggestion.suggested_booking_id) return;
  await admin
    .from("crm_email_ingest")
    .update({
      suggested_booking_id: suggestion.suggested_booking_id,
      suggested_customer_id: suggestion.suggested_customer_id,
      candidates: suggestion.candidates,
    })
    .eq("grouped_into", parentId);
}

async function foldParsedConfirmation(admin: Admin, rowId: string, knownParentId?: string | null) {
  const { data: current } = await admin
    .from("crm_email_ingest")
    .select(
      "id, gmail_thread_id, confirmation_refs, grouped_into, received_at, extract, status, suggested_booking_id, suggested_customer_id, candidates"
    )
    .eq("id", rowId)
    .maybeSingle();
  if (!current || current.status === "attached") return false;
  const { data: openRows } = await admin
    .from("crm_email_ingest")
    .select("id, gmail_thread_id, confirmation_refs, grouped_into, received_at, extract")
    .in("status", [...EMAIL_INBOX_QUEUE_STATUSES])
    .neq("id", rowId)
    .limit(400);
  const parent =
    (knownParentId
      ? ((openRows || []) as ThreadRow[]).find((row) => row.id === knownParentId) ||
        ({ id: knownParentId } as ThreadRow)
      : null) || openThreadParent(current as ThreadRow, (openRows || []) as ThreadRow[]);
  if (!parent) return false;
  const { data: main } = await admin
    .from("crm_email_ingest")
    .select("suggested_booking_id, suggested_customer_id, candidates")
    .eq("id", parent.id)
    .maybeSingle();
  await admin
    .from("crm_email_ingest")
    .update({
      status: "grouped",
      grouped_into: parent.id,
      ...(main?.suggested_booking_id
        ? {
            suggested_booking_id: main.suggested_booking_id,
            suggested_customer_id: main.suggested_customer_id,
            candidates: main.candidates,
          }
        : {}),
    })
    .eq("id", rowId);
  if (!main?.suggested_booking_id && current && "suggested_booking_id" in current) {
    const childBooking = (current as { suggested_booking_id?: string | null }).suggested_booking_id;
    if (childBooking) {
      await admin
        .from("crm_email_ingest")
        .update({
          suggested_booking_id: childBooking,
          suggested_customer_id: (current as { suggested_customer_id?: string | null }).suggested_customer_id || null,
          candidates: (current as { candidates?: unknown }).candidates || [],
        })
        .eq("id", parent.id);
    }
  }
  await recordIngestAudit(admin, {
    actorKind: "auto",
    action: "group",
    emailIngestId: rowId,
    summary: "Même confirmation, regroupée",
    detail: { parent_id: parent.id },
  });
  return true;
}

/**
 * Un billet par passager qui a été plié sur le même PNR redevient un mail de la file.
 * Idempotent. Le rattachement suivant le dépose sur le dossier de ce PNR.
 */
export async function reopenDistinctPassengerTickets(limit = 20) {
  const admin = createServiceClient();
  const bounded = Math.min(40, Math.max(1, limit));
  const { data } = await admin
    .from("crm_email_ingest")
    .select("id, subject, gmail_thread_id, confirmation_refs, extract, grouped_into")
    .eq("status", "grouped")
    .not("grouped_into", "is", null)
    .order("received_at", { ascending: false })
    .limit(bounded);
  const rows = (data || []) as ThreadRow[];
  const parentIds = [...new Set(rows.map((row) => row.grouped_into).filter((id): id is string => Boolean(id)))];
  if (!parentIds.length) return { scanned: rows.length, reopened: 0 };
  const { data: parents } = await admin
    .from("crm_email_ingest")
    .select("id, subject, gmail_thread_id, confirmation_refs, extract")
    .in("id", parentIds);
  const byId = new Map(((parents || []) as ThreadRow[]).map((row) => [row.id, row]));
  let reopened = 0;
  for (const row of rows) {
    const parent = row.grouped_into ? byId.get(row.grouped_into) : null;
    if (!parent || !distinctPassengerTickets(row, parent)) continue;
    const { error } = await admin
      .from("crm_email_ingest")
      .update({ status: "parsed", grouped_into: null })
      .eq("id", row.id)
      .eq("status", "grouped");
    if (!error) reopened += 1;
  }
  return { scanned: rows.length, reopened };
}

/**
 * Insère les messages Gmail des 30 derniers jours qui n’ont pas encore de ligne.
 * Idempotent sur gmail_message_id. N’écrit rien d’autre.
 */
export async function backfillRecentGmailMessages(days = 30) {
  const admin = createServiceClient();
  const window = Math.min(30, Math.max(1, days));
  let captured = 0;
  let scanned = 0;
  for (const label of gmailLabelNames()) {
    const ids = await listMessageIdsByQuery(`label:"${label.replace(/"/g, "")}" newer_than:${window}d`, 25);
    scanned += ids.length;
    if (!ids.length) continue;
    const { data: existing } = await admin.from("crm_email_ingest").select("gmail_message_id").in("gmail_message_id", ids);
    const known = new Set((existing || []).map((row) => String(row.gmail_message_id || "")));
    for (const messageId of ids) {
      if (known.has(messageId)) continue;
      const { error } = await admin.from("crm_email_ingest").upsert(
        { gmail_message_id: messageId, label, status: "received" },
        { onConflict: "gmail_message_id", ignoreDuplicates: true }
      );
      if (error) break;
      captured += 1;
      if (captured >= 15) return { captured, scanned };
    }
  }
  return { captured, scanned };
}

/**
 * Reprend les messages manquants des fils déjà connus.
 * Dédoublonne par identifiant de message, pas par fil ni par objet.
 */
export async function backfillSeenGmailThreads(limit = 8) {
  const admin = createServiceClient();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const bounded = Math.min(12, Math.max(1, limit));
  const { data } = await admin
    .from("crm_email_ingest")
    .select("gmail_thread_id, gmail_message_id, label, received_at")
    .not("gmail_thread_id", "is", null)
    .gte("received_at", since)
    .order("received_at", { ascending: false })
    .limit(80);
  const threads = new Map<string, { label: string; mailbox?: string }>();
  const { gmailThreadMissing, rememberMissingGmailThread } = await import("@/lib/crm/gmail-quota-store");
  const { isGmailNotFound } = await import("@/lib/crm/gmail-cadence");
  for (const row of data || []) {
    const threadId = String(row.gmail_thread_id || "").trim();
    if (!threadId || threads.has(threadId)) continue;
    const stored = parseStoredGmailId(String(row.gmail_message_id || ""));
    // Les fils benjamin@ n’étaient jamais relus ici. Les rouvrir importerait tout le passé du fil.
    if (stored.mailbox) continue;
    if (await gmailThreadMissing(threadId, stored.mailbox)) continue;
    threads.set(threadId, { label: String(row.label || "crm"), mailbox: stored.mailbox });
    if (threads.size >= bounded) break;
  }
  let captured = 0;
  let scanned = 0;
  for (const [threadId, meta] of threads) {
    let messages: { id: string }[] = [];
    try {
      messages = await getThread(threadId, meta.mailbox);
    } catch (err) {
      if (isGmailRateLimit(err)) throw err;
      if (isGmailNotFound(err)) await rememberMissingGmailThread(threadId, meta.mailbox);
      console.error("[import] fil non relu", err instanceof Error ? err.message : "");
      continue;
    }
    scanned += messages.length;
    const ids = messages.map((message) => mailboxMessageId(meta.mailbox || "contact@travelba.fr", message.id)).filter(Boolean);
    if (!ids.length) continue;
    const { data: existing } = await admin.from("crm_email_ingest").select("gmail_message_id").in("gmail_message_id", ids);
    const known = (existing || []).map((row) => String(row.gmail_message_id || ""));
    const rawMessages = messages.map((message) => ({
      id: mailboxMessageId(meta.mailbox || "contact@travelba.fr", message.id),
    }));
    for (const messageId of unseenMessageIds(known, rawMessages)) {
      const { error } = await admin.from("crm_email_ingest").upsert(
        { gmail_message_id: messageId, label: meta.label, status: "received" },
        { onConflict: "gmail_message_id", ignoreDuplicates: true }
      );
      if (error) return { captured, scanned };
      captured += 1;
      if (captured >= 15) return { captured, scanned };
    }
  }
  return { captured, scanned };
}

/** Traite en lot les lignes `received` (appelé par le cron / après capture). */
export async function processReceivedEmailIngest(limit = 10) {
  const admin = createServiceClient();
  const { data } = await admin
    .from("crm_email_ingest")
    .select("*")
    .eq("status", "received")
    .order("received_at", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: true })
    .limit(limit);
  const rows = (data || []) as CrmEmailIngest[];
  let processed = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await processEmailIngestRow(row);
      processed += 1;
    } catch (err) {
      if (isGmailRateLimit(err)) {
        const mailbox = parseStoredGmailId(row.gmail_message_id).mailbox;
        if (mailbox) continue;
        throw err;
      }
      failed += 1;
      const message = err instanceof Error ? err.message : "Traitement impossible";
      await admin
        .from("crm_email_ingest")
        .update({ status: "error", error: message })
        .eq("id", row.id);
    }
  }
  return { scanned: rows.length, processed, failed };
}

/** Reconstruit des File[] à partir des pièces jointes stockées (pour rattachement). */
export async function loadEmailIngestFiles(
  row: Pick<CrmEmailIngest, "attachments">
): Promise<File[]> {
  const files: File[] = [];
  for (const att of row.attachments || []) {
    try {
      const { bytes, contentType } = await downloadCrmFile(att.path);
      files.push(
        new File([Buffer.from(bytes)], att.name, {
          type: resolveStoredMime(att.mime_type || contentType, att.name, att.path),
        })
      );
    } catch {
      /* pièce jointe absente : ignorer */
    }
  }
  return files;
}

/**
 * Cron : complète le corps des mails de la file qui n’en ont pas encore (idempotent, borné).
 * Un mail déjà complété n’est pas relu ; un mail dont Gmail ne rend aucun corps est marqué
 * (`EMAIL_BODY_MISSING_MARK` dans `warnings`) et n’est plus relu ; au-delà de 14 jours, on n’insiste plus.
 */
export async function backfillQueuedEmailBodies(limit = 20, now = Date.now()) {
  if (!gmailConfigured()) return { scanned: 0, filled: 0, marked: 0 };
  const admin = createServiceClient();
  const { data } = await admin
    .from("crm_email_ingest")
    .select("*")
    .in("status", [...EMAIL_INBOX_QUEUE_STATUSES])
    .or("body_text.is.null,body_text.eq.")
    .or("body_html.is.null,body_html.eq.")
    .not("gmail_message_id", "like", "sim-%")
    .not("warnings", "cs", JSON.stringify([EMAIL_BODY_MISSING_MARK]))
    .gte("received_at", bodyBackfillSince(now))
    .order("received_at", { ascending: false, nullsFirst: false })
    .limit(limit);
  const rows = (data || []) as CrmEmailIngest[];
  let marked = 0;
  const filled = await backfillEmailBodies(rows, async (row) => {
    await admin
      .from("crm_email_ingest")
      .update({ warnings: markBodyMissing(row.warnings) })
      .eq("id", row.id);
    marked += 1;
  });
  return {
    scanned: rows.length,
    filled: filled.filter((row, index) => row !== rows[index]).length,
    marked,
  };
}

/** Relit Gmail pour les lignes de revue dont le corps n’a pas encore été conservé. */
export async function backfillEmailBodies(
  rows: CrmEmailIngest[],
  onEmpty?: (row: CrmEmailIngest) => Promise<void>
): Promise<CrmEmailIngest[]> {
  if (!gmailConfigured()) return rows;
  const admin = createServiceClient();
  const out: CrmEmailIngest[] = [];
  for (const row of rows) {
    if ((row.body_text || "").trim() || (row.body_html || "").trim()) {
      out.push(row);
      continue;
    }
    if (!row.gmail_message_id || row.gmail_message_id.startsWith("sim-")) {
      out.push(row);
      continue;
    }
    try {
      const stored = parseStoredGmailId(row.gmail_message_id);
      // Un corps vide d’une autre boîte n’était pas relu. On ne le complète pas ici : ce n’est pas une nouvelle arrivée.
      if (stored.mailbox) {
        out.push(row);
        continue;
      }
      const message = await getMessage(stored.gmailId, stored.mailbox);
      const body_text = clipEmailBody(message.text);
      const body_html = clipEmailBody(message.html);
      if (!body_text && !body_html) {
        // Gmail a répondu sans corps : on le note pour ne pas relire ce mail à chaque cron.
        if (onEmpty && !hasBodyMissingMark(row)) await onEmpty(row).catch(() => undefined);
        out.push(row);
        continue;
      }
      await admin.from("crm_email_ingest").update({ body_text, body_html }).eq("id", row.id);
      out.push({ ...row, body_text, body_html });
    } catch (err) {
      if (isGmailRateLimit(err)) throw err;
      out.push(row);
    }
  }
  return out;
}
