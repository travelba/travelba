import "server-only";

import { Resend } from "resend";
import { pliantCardCaption, pliantCardNomination } from "./eta-il-fee";
import { downloadCrmFile, removeCrmFiles, uploadCrmFile } from "./files";
import { agencyCardObjectPath, agencyCardSiblingPaths, clientCardMime, isAgencyCardPath, isSafeCrmPath } from "./files-access";
import {
  getAttachmentBytes,
  getThread,
  gmailConfigured,
  gmailMailboxSubjects,
  readMessageThreading,
  readThreadThreading,
  searchInbox,
  searchThreading,
} from "./gmail";
import { headerDisplayName, type ParsedGmailMessage } from "./gmail-parse";
import { isOutlookMsgFile, mergePaymentFacts, readHotelPayment, textOfAttachedMail } from "./hotel-payment-link";
import { htmlLinkLines, isNestedMailFile } from "./nested-mail";
import { redactPaymentUrlsInText } from "./payment-url";
import {
  firstOutboundAt,
  keepHotelThreadLink,
  shouldReadNestedMail,
  withReplyWindow,
} from "./hotel-thread-link";
import { attachLittleEmperorsCatalog } from "./hotel-catalog-load";
import { holidaysFor } from "./holidays";
import { hotelContact, leHotelIdFromItem } from "./hotel-contact";
import { hotelDisplayName } from "./carnet";
import {
  CHECKIN_CARD_CENTS,
  CHECKIN_CARD_CURRENCY,
  cardCloseDate,
  cardLast4,
  documentMoney,
  hotelLanguage,
  isoDate,
  leStayAmount,
  parisIsoDate,
  printedStayAmount,
  bookedViaLittleEmperors,
  principalGuest,
  stripGrossPaymentLinkPs,
  withGrossPaymentLinkPs,
} from "./hotel-arrival";
import {
  HOTEL_DESK_KINDS,
  companionNames,
  cleanRecipients,
  containsCardNumber,
  alignHotelMailSubject,
  hotelDeskChannel,
  hotelDeskDraft,
  hotelLetterParty,
  mergeDeskContacts,
  type DeskRosterPerson,
  HOTEL_DESK_FROM,
  appendSentSubject,
  classifyHotelMail,
  gmailAfterDate,
  hotelConfirmationTokens,
  hotelLooseSearchQueries,
  hotelMailSubjectKey,
  hotelSendTooSoon,
  type HotelReplyCue,
  keepAgencyDraft,
  knownHotelRecipients,
  sameStoredReply,
  threadStampDue,
  nextDeskMark,
  nextLetterStatus,
  outboundHotelLetter,
  PRECHECK_GUARANTEE_KEY,
  withoutCardLinkParagraph,
  hotelOutboundText,
  replyWindowStartMs,
  subjectsToFollow,
} from "./hotel-desk";
import { classificationSuperseded, HOTEL_COURRIER_CLASS_CLEAR } from "./hotel-courrier-board";
import {
  GMAIL_GAP_SLACK_MS,
  hotelSearchStampKey,
  hotelThreadResyncWindowMs,
  hotelThreadSearchDue,
  hotelThreadSearchUrgent,
  isGmailNotFound,
} from "./gmail-cadence";
import { isGmailRateLimit } from "./gmail-rate";
import { gmailCoolingDown } from "./gmail-rate-store";
import {
  gmailThreadMissing,
  hotelSearchLastMs,
  rememberHotelSearch,
  rememberMissingGmailThread,
} from "./gmail-quota-store";
import { HOTEL_REPLY_STAY_STATUSES, shouldSyncHotelReplies, stayNeedsHotelReplyWatch } from "./hotel-reply-notice";
import { precheckParty, selectedPrecheckPieces } from "./hotel-precheck";
import { bookingCardValidity } from "./manual-stay-card";
import { issuePliantCard, pliantConfigured, readPliantCardSecrets } from "./pliant";
import { PLIANT_SINGLE_USE } from "./pliant-controls";
import { followUpRefused, supplierAnsweredLatest, type FollowUpTurn } from "./mail-followup";
import {
  chooseThreadingHeaders,
  deliverableAddress,
  hotelContactsToAdd,
  includeAppearedContacts,
  isMylerCopyAddress,
  partiesFromThreadRows,
  threadContactCandidates,
  threadingSearchQueries,
  type ThreadParty,
} from "./mail-reply";
import { rememberSentMail } from "./sent-mail";
import { hotelDeskSendPayload, type HotelDeskMailPayload } from "./hotel-desk-mail";
import { cardLinkExpiresAt, cardLinkNote, redactCardLinks } from "./card-link";
import { createCardLink, settleCardLinks } from "./card-link-run";
import type {
  CrmBookingItem,
  CrmBookingTraveler,
  CrmHotelMessage,
  CrmHotelRequest,
  CrmHotelThreadMessage,
  CrmTravelDocument,
  HotelDeskKind,
} from "./types";
import type { Db } from "../supabase/db";

type Admin = Db;

const LIVE = ["waiting", "due", "draft", "sent", "follow_up"];

export async function ensureHotelRequests(
  admin: Admin,
  input: {
    bookingId: string;
    reference: string;
    currency: string;
    guest: string;
    companions?: string[];
    travelers?: {
      id?: string;
      booking_id?: string;
      first_name: string | null;
      last_name: string | null;
      companion_id?: string | null;
      is_account_holder?: boolean | null;
    }[];
    holder?: { first_name: string; last_name: string } | null;
    signatory?: string;
    items: CrmBookingItem[];
    fetchImpl?: typeof fetch;
  }
) {
  const items = await attachLittleEmperorsCatalog(input.items, admin);
  const hotels = items.filter((item) => item.kind === "hotel");
  if (!hotels.length) return [] as CrmHotelRequest[];
  const { data, error } = await admin.from("crm_hotel_requests").select("*").eq("booking_id", input.bookingId);
  if (error) return [] as CrmHotelRequest[];
  const existing = (data || []) as CrmHotelRequest[];
  const byKey = new Map(existing.map((row) => [`${row.booking_item_id}:${row.kind}`, row]));
  const [{ data: leData }, { data: arrivalData }] = await Promise.all([
    admin.from("crm_le_bookings").select("hotel_name, check_in, total_cost, currency, confirmation_number").eq("crm_booking_id", input.bookingId),
    admin.from("crm_hotel_arrivals").select("booking_item_id, net_cents").eq("booking_id", input.bookingId),
  ]);
  const leRows = ((leData || []) as {
    hotel_name?: string | null;
    check_in?: string | null;
    total_cost?: string | null;
    currency?: string | null;
    confirmation_number?: string | null;
  }[]).map((row) => ({
    checkIn: row.check_in || null,
    hotelName: row.hotel_name || null,
    total: row.total_cost || null,
    currency: row.currency || null,
    confirmation: row.confirmation_number || null,
  }));
  const netByItem = new Map(
    ((arrivalData || []) as { booking_item_id?: string | null; net_cents?: number | null }[]).map((row) => [
      row.booking_item_id || "",
      row.net_cents ?? null,
    ])
  );
  const fetchImpl = input.fetchImpl || fetch;
  const cache = new Map<string, string[]>();
  for (const item of hotels) {
    const contact = hotelContact(item);
    const checkIn = (item.start_at || "").slice(0, 10);
    const holidays = await holidaysFor(contact.country, checkIn, fetchImpl, cache);
    const printedAmount = printedStayAmount({
      le: leStayAmount(
        { checkIn: isoDate(item.start_at), hotelName: hotelDisplayName(item), confirmationRef: item.confirmation_ref },
        leRows
      ),
      document: documentMoney(item.details),
      netCents: netByItem.get(item.id) ?? null,
      currency: input.currency || "EUR",
    });
    const party = hotelLetterParty({
      item,
      travelers: input.travelers,
      holder: input.holder,
      fallbackGuest: input.guest,
      fallbackCompanions: input.companions,
    });
    for (const kind of HOTEL_DESK_KINDS) {
      const fresh = hotelDeskDraft({
        kind,
        item,
        items,
        reference: input.reference,
        guest: party.guest,
        companions: party.companions,
        signatory: input.signatory,
        currency: input.currency || "EUR",
        holidays,
        printedAmount,
      });
      const current = byKey.get(`${item.id}:${kind}`);
      if (!current) {
        const { data: inserted } = await admin
          .from("crm_hotel_requests")
          .insert({
            booking_id: input.bookingId,
            booking_item_id: item.id,
            kind,
            status: fresh.status,
            recipients: fresh.recipients,
            subject: fresh.subject,
            body: fresh.body,
            due_on: fresh.dueOn,
            card_choice: fresh.cardChoice,
            attach_passports: fresh.attachPassports,
          })
          .select("*")
          .maybeSingle();
        if (inserted) byKey.set(`${item.id}:${kind}`, inserted as CrmHotelRequest);
        continue;
      }
      const kept = keepAgencyDraft(current, fresh);
      if (
        kept.subject !== current.subject ||
        kept.body !== current.body ||
        kept.recipients.join(",") !== (current.recipients || []).join(",") ||
        (current.due_on || null) !== fresh.dueOn
      ) {
        await admin
          .from("crm_hotel_requests")
          .update({
            subject: kept.subject,
            body: kept.body,
            recipients: kept.recipients,
            due_on: current.edited || current.status !== "waiting" ? current.due_on : fresh.dueOn,
          })
          .eq("id", current.id);
      }
    }
  }
  const { data: freshRows } = await admin.from("crm_hotel_requests").select("*").eq("booking_id", input.bookingId);
  return (freshRows || []) as CrmHotelRequest[];
}

export async function refreshHotelDesk(admin: Admin, deps: { now?: Date; fetchImpl?: typeof fetch } = {}) {
  const now = deps.now || new Date();
  const parisToday = parisIsoDate(now);
  const { data: bookings } = await admin
    .from("crm_bookings")
    .select("id, reference, currency, customer_id, status")
    .in("status", [...HOTEL_REPLY_STAY_STATUSES])
    .or(`end_date.is.null,end_date.gte.${parisToday}`);
  const stays = ((bookings || []) as { id: string; reference: string | null; currency: string | null; customer_id: string; status: string }[]).filter(
    (row) => stayNeedsHotelReplyWatch(row.status)
  );
  if (!stays.length) return { marked: 0, replied: 0 };
  const ids = stays.map((row) => row.id);
  const [{ data: items }, { data: travelers }] = await Promise.all([
    admin.from("crm_booking_items").select("*").in("booking_id", ids).in("kind", ["hotel", "flight"]),
    admin.from("crm_booking_travelers").select("*").in("booking_id", ids),
  ]);
  const itemRows = (items || []) as CrmBookingItem[];
  const travelerRows = (travelers || []) as CrmBookingTraveler[];
  let marked = 0;
  for (const stay of stays) {
    const stayItems = itemRows.filter((item) => item.booking_id === stay.id);
    if (!stayItems.some((item) => item.kind === "hotel")) continue;
    const stayTravelers = travelerRows.filter((row) => row.booking_id === stay.id);
    const guest = principalGuest({ travelers: stayTravelers });
    const guestName = `${guest.firstName} ${guest.lastName}`.trim();
    await ensureHotelRequests(admin, {
      bookingId: stay.id,
      reference: stay.reference || "",
      currency: stay.currency || "EUR",
      guest: guestName,
      companions: companionNames(stayTravelers, guestName),
      travelers: stayTravelers,
      items: stayItems,
      fetchImpl: deps.fetchImpl,
    });
  }
  const { data: requests } = await admin.from("crm_hotel_requests").select("*").in("booking_id", ids).in("status", LIVE);
  const rows = (requests || []) as CrmHotelRequest[];
  const cache = new Map<string, string[]>();
  const fetchImpl = deps.fetchImpl || fetch;
  for (const row of rows) {
    const item = itemRows.find((entry) => entry.id === row.booking_item_id);
    const holidays = item
      ? await holidaysFor(hotelContact(item).country, (item.start_at || "").slice(0, 10), fetchImpl, cache)
      : [];
    const next = nextDeskMark({
      status: row.status,
      dueOn: row.due_on,
      parisToday,
      sentAtMs: row.sent_at ? Date.parse(row.sent_at) : null,
      followUpCount: row.follow_up_count || 0,
      lastFollowUpAtMs: row.last_follow_up_at ? Date.parse(row.last_follow_up_at) : null,
      nowMs: now.getTime(),
      holidays,
    });
    if (!next || next === row.status) continue;
    await admin.from("crm_hotel_requests").update({ status: next }).eq("id", row.id);
    marked += 1;
  }
  const replied = (await gmailCoolingDown()) ? 0 : await syncOpenHotelThreads(admin, ids);
  return { marked, replied };
}

/** Messages libres déjà enregistrés. Le fil Gmail est relu par syncHotelDeskThreads. */
export async function syncHotelMessages(admin: Admin, bookingId: string) {
  const { data, error } = await admin.from("crm_hotel_messages").select("*").eq("booking_id", bookingId);
  if (error) return [] as CrmHotelMessage[];
  return (data || []) as CrmHotelMessage[];
}

type ThreadAnchor = {
  table: "crm_hotel_requests" | "crm_hotel_messages";
  id: string;
  bookingItemId: string;
  subject: string;
  sinceMs: number;
  requestId: string | null;
  messageId: string | null;
  syncedAt: string | null;
  recipients: string[];
  confirmations: string[];
  status: string;
  kind: string;
};

type GmailHit = {
  id: string;
  threadId: string;
  from: string;
  fromName: string;
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  /** Texte des .eml et des mails inline, vide si le corps a déjà le lien. */
  nestedText: string;
  receivedAt: string | null;
  autoSubmitted: boolean;
  /** Vrai si le message vient du fil Gmail déjà lié au courrier. */
  inThread: boolean;
};

const NESTED_MAIL_BYTES = 8 * 1024 * 1024;

const HOTEL_REPLY_SYNC_PROVIDER = "gmail-hotel-replies";

/**
 * Une synchro Gmail légère des séjours encore ouverts, préparation comprise,
 * au plus une fois toutes les deux minutes, quel que soit le nombre d’onglets.
 * Douze fils les plus anciens : le tableau de bord reste court sur le téléphone.
 */
export async function syncRecentHotelReplies(admin: Admin, nowMs = Date.now()) {
  if (!gmailConfigured() || (await gmailCoolingDown(nowMs))) return { ran: false, replied: 0 };
  const { data } = await admin
    .from("crm_email_sync")
    .select("updated_at")
    .eq("provider", HOTEL_REPLY_SYNC_PROVIDER)
    .maybeSingle();
  const stamp = (data as { updated_at?: string } | null)?.updated_at;
  const lastSyncMs = stamp ? Date.parse(stamp) : null;
  if (!shouldSyncHotelReplies(lastSyncMs, nowMs)) return { ran: false, replied: 0 };
  const { error } = await admin.from("crm_email_sync").upsert(
    { provider: HOTEL_REPLY_SYNC_PROVIDER },
    { onConflict: "provider" }
  );
  if (error) return { ran: false, replied: 0 };
  const parisToday = parisIsoDate(new Date(nowMs));
  const { data: bookings } = await admin
    .from("crm_bookings")
    .select("id, status")
    .in("status", [...HOTEL_REPLY_STAY_STATUSES])
    .or(`end_date.is.null,end_date.gte.${parisToday}`);
  const ids = ((bookings || []) as { id: string; status: string }[])
    .filter((row) => stayNeedsHotelReplyWatch(row.status))
    .map((row) => row.id);
  const replied = await syncOpenHotelThreads(admin, ids, 12);
  return { ran: true, replied };
}

export type HotelDeskSnapshot = {
  requests: CrmHotelRequest[];
  messages: CrmHotelMessage[];
  threads: CrmHotelThreadMessage[];
};

/** Trois lectures pour tout le lot, pas trois `select *` par dossier. */
export async function loadHotelDeskSnapshot(admin: Admin, bookingIds: string[]): Promise<HotelDeskSnapshot> {
  const ids = [...new Set(bookingIds.filter(Boolean))];
  if (!ids.length) return { requests: [], messages: [], threads: [] };
  const [{ data: requests }, { data: messages }, { data: threads }] = await Promise.all([
    admin.from("crm_hotel_requests").select("*").in("booking_id", ids),
    admin.from("crm_hotel_messages").select("*").in("booking_id", ids),
    admin.from("crm_hotel_thread_messages").select("*").in("booking_id", ids),
  ]);
  return {
    requests: (requests || []) as CrmHotelRequest[],
    messages: (messages || []) as CrmHotelMessage[],
    threads: (threads || []) as CrmHotelThreadMessage[],
  };
}

function deskRowsFor(snapshot: HotelDeskSnapshot, bookingId: string) {
  return {
    requests: snapshot.requests.filter((row) => row.booking_id === bookingId),
    messages: snapshot.messages.filter((row) => row.booking_id === bookingId),
    threads: snapshot.threads.filter((row) => row.booking_id === bookingId),
  };
}

/** Relit les titres partis des dossiers ouverts. Les plus anciens d'abord, par paquets. */
export async function syncOpenHotelThreads(admin: Admin, bookingIds: string[], limit = 30) {
  if (!bookingIds.length) return 0;
  const { data } = await admin
    .from("crm_hotel_requests")
    .select("booking_id")
    .in("booking_id", bookingIds)
    .in("status", ["sent", "follow_up", "replied"])
    .order("thread_synced_at", { ascending: true, nullsFirst: true })
    .limit(limit);
  const ids = [...new Set(((data || []) as { booking_id: string }[]).map((row) => row.booking_id))];
  const snapshot = await loadHotelDeskSnapshot(admin, ids);
  let replied = 0;
  for (const bookingId of ids) replied += await syncHotelDeskThreads(admin, bookingId, snapshot);
  return replied;
}

const HOTEL_THREAD_STALE_MS = 15 * 60 * 1000;

/**
 * Relit les fils Gmail les plus anciens (contact@ et les réponses @travelba.fr du même fil).
 * Le budget borne l’attente : au-delà, la lecture du tableau continue sur ce qui est déjà en base.
 * Un fil déjà répondu attend une heure, sauf arrivée proche ou lien de paiement encore attendu.
 */
export async function refreshStaleHotelThreads(
  admin: Admin,
  options?: { limit?: number; budgetMs?: number; nowMs?: number }
) {
  if (!gmailConfigured() || (await gmailCoolingDown(options?.nowMs ?? Date.now()))) return 0;
  const limit = Math.max(1, options?.limit ?? 6);
  const budgetMs = Math.max(200, options?.budgetMs ?? 4000);
  const nowMs = options?.nowMs ?? Date.now();
  const cutoff = new Date(nowMs - HOTEL_THREAD_STALE_MS).toISOString();
  const { data, error } = await admin
    .from("crm_hotel_requests")
    .select("booking_id, booking_item_id, status, kind, thread_synced_at")
    .in("status", ["sent", "follow_up", "replied"])
    .or(`thread_synced_at.is.null,thread_synced_at.lt.${cutoff}`)
    .order("thread_synced_at", { ascending: true, nullsFirst: true })
    .limit(limit * 20);
  if (error || !data?.length) return 0;
  const rows = data as {
    booking_id: string;
    booking_item_id: string;
    status: string;
    kind: string;
    thread_synced_at: string | null;
  }[];
  const itemIds = [...new Set(rows.map((row) => row.booking_item_id).filter(Boolean))];
  const { data: items } = itemIds.length
    ? await admin.from("crm_booking_items").select("id, start_at, end_at").in("id", itemIds)
    : { data: [] };
  const stayOf = new Map(
    ((items || []) as { id: string; start_at: string | null; end_at: string | null }[]).map((item) => [
      item.id,
      { checkIn: item.start_at, checkOut: item.end_at },
    ])
  );
  const ids: string[] = [];
  for (const row of rows) {
    if (!row.booking_id || ids.includes(row.booking_id)) continue;
    const stay = stayOf.get(row.booking_item_id);
    const windowMs = hotelThreadResyncWindowMs({
      status: row.status,
      kind: row.kind,
      checkIn: stay?.checkIn || null,
      checkOut: stay?.checkOut || null,
      nowMs,
    });
    if (!threadStampDue(row.thread_synced_at, nowMs, Math.max(0, windowMs - GMAIL_GAP_SLACK_MS))) continue;
    ids.push(row.booking_id);
    if (ids.length >= limit) break;
  }
  if (!ids.length) return 0;
  const snapshot = await loadHotelDeskSnapshot(admin, ids);
  const pending = ids.map((bookingId) =>
    syncHotelDeskThreads(admin, bookingId, snapshot).catch((err) => {
      if (isGmailRateLimit(err)) throw err;
      return 0;
    })
  );
  await Promise.race([Promise.all(pending), new Promise((resolve) => setTimeout(resolve, budgetMs))]);
  return ids.length;
}

/** Tous les messages Gmail qui ont le titre d'un envoi de ce dossier. */
export async function syncHotelDeskThreads(admin: Admin, bookingId: string, preloaded?: HotelDeskSnapshot) {
  const named: { itemId: string; email: string; name?: string }[] = [];
  let replied = 0;
  try {
    const loaded = preloaded ? deskRowsFor(preloaded, bookingId) : await loadHotelDeskSnapshot(admin, [bookingId]);
    const letters = loaded.requests;
    const notes = loaded.messages;
    const existing = loaded.threads;
    const anchors = threadAnchors(letters, notes);
    const nowMs = Date.now();
    const context = await replyContext(admin, bookingId);
    const dueAnchors = anchors.filter((anchor) => {
      const windowMs = hotelThreadResyncWindowMs({
        status: anchor.status,
        kind: anchor.kind,
        checkIn: context.checkIns.get(anchor.bookingItemId) || null,
        checkOut: context.checkOuts.get(anchor.bookingItemId) || null,
        nowMs,
      });
      return anchor.stamps.some((stamp) => threadStampDue(stamp.syncedAt, nowMs, Math.max(0, windowMs - GMAIL_GAP_SLACK_MS)));
    });
    if (anchors.length > 0 && dueAnchors.length === 0) return replied;
    for (const anchor of anchors) {
      const ref = context.confirmations.get(anchor.bookingItemId) || "";
      for (const token of hotelConfirmationTokens(ref)) {
        if (!anchor.confirmations.some((item) => item.toUpperCase() === token.toUpperCase())) anchor.confirmations.push(token);
      }
    }
    const cues = replyCues(anchors, context.guest, context.reference, context.hotels);
    const sharedConfirmation = new Map<string, boolean>();
    for (const anchor of dueAnchors) {
      const knownThreads = existing
        .filter((row) => row.booking_item_id === anchor.bookingItemId && row.subject_key === anchor.subjectKey && row.gmail_thread_id)
        .map((row) => row.gmail_thread_id || "");
      const memory = threadMemory(existing, anchor);
      const stampKey = hotelSearchStampKey(anchor.bookingItemId, anchor.subjectKey);
      const urgent = hotelThreadSearchUrgent({
        status: anchor.status,
        kind: anchor.kind,
        checkIn: context.checkIns.get(anchor.bookingItemId) || null,
        checkOut: context.checkOuts.get(anchor.bookingItemId) || null,
        nowMs,
      });
      const search = hotelThreadSearchDue({
        knownThreadCount: new Set(knownThreads.filter(Boolean)).size,
        lastSearchMs: await hotelSearchLastMs(stampKey),
        nowMs,
        urgent,
      });
      const found = await collectThreadHits(anchor, knownThreads, memory.links, search);
      if (search && !found.searchFailed) await rememberHotelSearch(stampKey, nowMs);
      if (found.hits.length) {
        const people = await storeThreadHits(admin, bookingId, anchor, found.hits, cues, sharedConfirmation, memory);
        named.push(...people);
      }
      await clearPrematureReplies(admin, bookingId, anchor.bookingItemId, anchor.subjectKey);
      if (!found.searchFailed) {
        const stamped = new Date().toISOString();
        for (const stamp of anchor.stamps) {
          await admin.from(stamp.table).update({ thread_synced_at: stamped }).eq("id", stamp.id);
        }
      }
    }
    replied = await mirrorThreadReplies(admin, bookingId, letters, notes);
    const inbound = ((await loadHotelThread(admin, bookingId)) as CrmHotelThreadMessage[]).filter((row) => row.direction === "in");
    const latest = inbound.sort((a, b) => a.received_at.localeCompare(b.received_at)).at(-1);
    if (latest) {
      const { followHotelReply } = await import("./concierge-agent-live");
      await followHotelReply(admin as never, {
        bookingId,
        itemId: latest.booking_item_id,
        body: latest.body || "",
        messageId: latest.gmail_message_id,
      }).catch(() => undefined);
    }
  } catch (err) {
    if (isGmailRateLimit(err)) throw err;
    replied = 0;
  }
  await rememberThreadHotelContacts(admin, bookingId, named);
  return replied;
}

function threadAnchors(letters: CrmHotelRequest[], notes: CrmHotelMessage[]) {
  const jobs = new Map<
    string,
    ThreadAnchor & { subjectKey: string; stamps: { table: ThreadAnchor["table"]; id: string; syncedAt: string | null }[] }
  >();
  const add = (anchor: ThreadAnchor) => {
    const subjectKey = hotelMailSubjectKey(anchor.subject);
    if (!subjectKey) return;
    const mapKey = `${anchor.bookingItemId}:${subjectKey}`;
    const stamp = { table: anchor.table, id: anchor.id, syncedAt: anchor.syncedAt };
    const current = jobs.get(mapKey);
    if (!current) {
      jobs.set(mapKey, { ...anchor, subjectKey, stamps: [stamp] });
      return;
    }
    current.stamps.push(stamp);
    if (anchor.sinceMs < current.sinceMs) current.sinceMs = anchor.sinceMs;
    for (const email of anchor.recipients) {
      if (!current.recipients.includes(email)) current.recipients.push(email);
    }
    for (const token of anchor.confirmations) {
      if (!current.confirmations.some((item) => item.toUpperCase() === token.toUpperCase())) current.confirmations.push(token);
    }
    if (anchor.requestId) {
      current.requestId = anchor.requestId;
      current.table = "crm_hotel_requests";
      current.id = anchor.id;
    } else if (!current.messageId && anchor.messageId) {
      current.messageId = anchor.messageId;
    }
  };
  for (const row of letters) {
    const sinceMs = anchorSince(row);
    for (const subject of subjectsToFollow(row)) {
      add({
        table: "crm_hotel_requests",
        id: row.id,
        bookingItemId: row.booking_item_id,
        subject,
        sinceMs,
        requestId: row.id,
        messageId: null,
        syncedAt: row.thread_synced_at ?? null,
        recipients: cleanRecipients(row.recipients || []),
        confirmations: hotelConfirmationTokens(row.subject, ...(row.sent_subjects || [])),
        status: row.status,
        kind: row.kind,
      });
    }
  }
  for (const row of notes) {
    const sinceMs = anchorSince({ ...row, follow_up_count: 0 });
    for (const subject of subjectsToFollow({ ...row, status: row.sent_at ? "sent" : "draft" })) {
      add({
        table: "crm_hotel_messages",
        id: row.id,
        bookingItemId: row.booking_item_id,
        subject,
        sinceMs,
        requestId: null,
        messageId: row.id,
        syncedAt: row.thread_synced_at ?? null,
        recipients: cleanRecipients(row.recipients || []),
        confirmations: hotelConfirmationTokens(row.subject, ...(row.sent_subjects || [])),
        status: row.sent_at ? "sent" : "draft",
        kind: "other",
      });
    }
  }
  return [...jobs.values()];
}

function anchorSince(row: { sent_at: string | null; created_at: string; follow_up_count?: number }) {
  const sentAtMs = row.sent_at ? Date.parse(row.sent_at) : Date.now();
  const createdAtMs = Date.parse(row.created_at);
  return replyWindowStartMs({
    sentAtMs: Number.isFinite(sentAtMs) ? sentAtMs : Date.now(),
    createdAtMs: Number.isFinite(createdAtMs) ? createdAtMs : null,
    followUpCount: row.follow_up_count || 0,
  });
}

async function replyContext(admin: Admin, bookingId: string) {
  const confirmations = new Map<string, string>();
  const checkIns = new Map<string, string>();
  const checkOuts = new Map<string, string>();
  let guest = "";
  let reference = "";
  const hotels = new Map<string, string>();
  const { data: itemRows } = await admin
    .from("crm_booking_items")
    .select("id, confirmation_ref, title, details, start_at, end_at")
    .eq("booking_id", bookingId)
    .eq("kind", "hotel");
  for (const row of (itemRows || []) as {
    id?: string;
    confirmation_ref?: string | null;
    title?: string | null;
    details?: { hotel_name?: unknown } | null;
    start_at?: string | null;
    end_at?: string | null;
  }[]) {
    if (row.id && row.confirmation_ref) confirmations.set(row.id, row.confirmation_ref);
    if (row.id && row.start_at) checkIns.set(row.id, row.start_at);
    if (row.id && row.end_at) checkOuts.set(row.id, row.end_at);
    const named = typeof row.details?.hotel_name === "string" ? row.details.hotel_name.trim() : "";
    const hotel = named || (row.title || "").trim();
    if (row.id && hotel) hotels.set(row.id, hotel);
  }
  const { data: booking } = await admin.from("crm_bookings").select("reference, customer_id").eq("id", bookingId).maybeSingle();
  const stay = booking as { reference?: string | null; customer_id?: string | null } | null;
  reference = (stay?.reference || "").trim();
  const { data: travelers } = await admin
    .from("crm_booking_travelers")
    .select("first_name, last_name, is_account_holder")
    .eq("booking_id", bookingId);
  let holder: { first_name: string; last_name: string } | null = null;
  if (stay?.customer_id) {
    const { data: customer } = await admin.from("crm_customers").select("first_name, last_name").eq("id", stay.customer_id).maybeSingle();
    const person = customer as { first_name?: string | null; last_name?: string | null } | null;
    if (person) holder = { first_name: person.first_name || "", last_name: person.last_name || "" };
  }
  const lead = principalGuest({
    travelers: (travelers || []) as { first_name: string | null; last_name: string | null; is_account_holder: boolean }[],
    holder,
  });
  guest = `${lead.firstName} ${lead.lastName}`.trim();
  return { confirmations, hotels, guest, reference, checkIns, checkOuts };
}

function replyCues(
  anchors: (ThreadAnchor & { subjectKey: string })[],
  guest: string,
  reference: string,
  hotels: Map<string, string>
): HotelReplyCue[] {
  return anchors.map((anchor) => ({
    subjectKey: anchor.subjectKey,
    requestId: anchor.requestId || anchor.messageId || anchor.subjectKey,
    confirmations: anchor.confirmations,
    guest,
    reference,
    recipients: anchor.recipients,
    hotel: hotels.get(anchor.bookingItemId) || "",
  }));
}

/** Le même numéro sur deux dossiers : on ne rattache pas. Une erreur de lecture ne bloque pas le fil déjà là. */
async function confirmationShared(admin: Admin, tokens: string[], cache: Map<string, boolean>) {
  for (const token of tokens) {
    const key = token.toUpperCase();
    let shared = cache.get(key);
    if (shared == null) {
      const { data, error } = await admin
        .from("crm_booking_items")
        .select("booking_id")
        .eq("kind", "hotel")
        .ilike("confirmation_ref", `%${token}%`)
        .limit(5);
      if (error || !data) shared = false;
      else {
        const bookings = new Set((data as { booking_id?: string | null }[]).map((row) => row.booking_id).filter(Boolean));
        shared = bookings.size > 1;
      }
      cache.set(key, shared);
    }
    if (shared) return true;
  }
  return false;
}

const HOTEL_SEND_LOCK_MS = 60_000;

/** Verrou d’une minute. Un second clic pendant l’envoi, ou juste après, ne repart pas. */
async function claimHotelSend(admin: Admin, row: { id: string; updated_at: string }, nowMs = Date.now()) {
  const provider = `hotel-send:${row.id}`;
  const { data, error } = await admin.from("crm_email_sync").select("updated_at").eq("provider", provider).maybeSingle();
  if (!error) {
    const stamp = (data as { updated_at?: string } | null)?.updated_at;
    const at = stamp ? Date.parse(stamp) : NaN;
    if (Number.isFinite(at) && nowMs >= at && nowMs - at < HOTEL_SEND_LOCK_MS) return false;
  }
  const claimed = await admin
    .from("crm_hotel_requests")
    .update({ updated_at: new Date(nowMs).toISOString() })
    .eq("id", row.id)
    .eq("updated_at", row.updated_at)
    .select("id");
  if (!claimed.error && !(claimed.data || []).length) return false;
  await admin.from("crm_email_sync").upsert({ provider, updated_at: new Date(nowMs).toISOString() }, { onConflict: "provider" });
  return true;
}

async function releaseHotelSend(admin: Admin, requestId: string) {
  await admin.from("crm_email_sync").delete().eq("provider", `hotel-send:${requestId}`);
}

type ThreadMemory = { links: Map<string, string | null>; priorOutboundAt: string | null };

function threadMemory(existing: CrmHotelThreadMessage[], anchor: { bookingItemId: string; subjectKey: string }): ThreadMemory {
  const rows = existing.filter((row) => row.booking_item_id === anchor.bookingItemId && row.subject_key === anchor.subjectKey);
  return {
    links: new Map(rows.map((row) => [row.gmail_message_id, (row.link || "").trim() || null])),
    priorOutboundAt: firstOutboundAt(rows.filter((row) => row.direction === "out").map((row) => row.received_at)),
  };
}

async function collectThreadHits(
  anchor: ThreadAnchor & { subjectKey: string },
  knownThreads: string[],
  storedLinks: Map<string, string | null>,
  search = true
) {
  if (!gmailConfigured()) return { hits: [] as GmailHit[], searchFailed: false };
  const after = gmailAfterDate(anchor.sinceMs);
  const queries = search
    ? hotelLooseSearchQueries({
        subject: anchor.subject,
        emails: anchor.recipients,
        confirmations: anchor.confirmations,
        after,
      })
    : [];
  const hits: GmailHit[] = [];
  const byId = new Map<string, GmailHit>();
  const push = (message: Omit<GmailHit, "inThread">, inThread: boolean) => {
    if (!message.id) return;
    const prev = byId.get(message.id);
    if (!prev) {
      const hit = { ...message, inThread };
      byId.set(message.id, hit);
      hits.push(hit);
      return;
    }
    if (inThread) prev.inThread = true;
  };
  const boundThreads = new Set(knownThreads.filter(Boolean));
  const looseThreads = new Set<string>();
  let searchFailed = false;
  const take = async (message: ParsedGmailMessage, inThread: boolean) => {
    if (!message.id) return;
    const prev = byId.get(message.id);
    if (prev) {
      if (inThread) prev.inThread = true;
      return;
    }
    push(await toGmailHit(message, storedLinks.get(message.id) || null), inThread);
  };
  for (const spec of queries) {
    try {
      for (const message of await searchInbox(spec.query, 4)) {
        await take(message, false);
        if (!message.threadId) continue;
        if (spec.bindsThread || boundThreads.has(message.threadId)) boundThreads.add(message.threadId);
        else looseThreads.add(message.threadId);
      }
    } catch (err) {
      if (isGmailRateLimit(err)) throw err;
      searchFailed = true;
    }
  }
  for (const threadId of [...boundThreads].slice(0, 5)) {
    if (await gmailThreadMissing(threadId, undefined)) continue;
    try {
      for (const message of await getThread(threadId)) await take(message, true);
    } catch (err) {
      if (isGmailRateLimit(err)) throw err;
      if (isGmailNotFound(err)) await rememberMissingGmailThread(threadId, undefined);
    }
  }
  for (const threadId of [...looseThreads].filter((id) => !boundThreads.has(id)).slice(0, 5)) {
    if (await gmailThreadMissing(threadId, undefined)) continue;
    try {
      for (const message of await getThread(threadId)) await take(message, false);
    } catch (err) {
      if (isGmailRateLimit(err)) throw err;
      if (isGmailNotFound(err)) await rememberMissingGmailThread(threadId, undefined);
    }
  }
  return { hits, searchFailed };
}

function attachedMail(mime?: string | null, name?: string | null) {
  return isNestedMailFile(mime, name) || isOutlookMsgFile(mime, name);
}

async function nestedMailText(message: ParsedGmailMessage) {
  const parts: string[] = [];
  const links = htmlLinkLines(message.html || "");
  if (links) parts.push(links);
  for (const raw of message.inlineMails || []) {
    const text = textOfAttachedMail(raw, "message/rfc822", "message.eml");
    if (text) parts.push(text);
  }
  let fetched = 0;
  for (const att of message.attachments || []) {
    if (fetched >= 4) break;
    if (!attachedMail(att.mimeType, att.filename)) continue;
    if (att.size > NESTED_MAIL_BYTES) continue;
    fetched += 1;
    try {
      const bytes = await getAttachmentBytes(message.id, att.attachmentId);
      if (!bytes.byteLength || bytes.byteLength > NESTED_MAIL_BYTES) continue;
      const text = textOfAttachedMail(bytes, att.mimeType, att.filename);
      if (text) parts.push(text);
    } catch (error) {
      console.error("[hotel-mail]", redactPaymentUrlsInText(error instanceof Error ? error.message : "pièce illisible"));
      continue;
    }
  }
  return parts.join("\n");
}

async function toGmailHit(message: ParsedGmailMessage, storedLink: string | null): Promise<GmailHit> {
  const from = message.fromEmail || message.from;
  const body = message.text || "";
  const htmlLinks = htmlLinkLines(message.html || "");
  const hasNested =
    (message.inlineMails || []).length > 0 ||
    (message.attachments || []).some((att) => attachedMail(att.mimeType, att.filename));
  const nestedText = shouldReadNestedMail({ from, body: `${body}\n${htmlLinks}`, storedLink, hasNested })
    ? await nestedMailText(message)
    : htmlLinks;
  return {
    id: message.id,
    threadId: message.threadId,
    from,
    fromName: headerDisplayName(message.from),
    to: message.toEmails || [],
    cc: message.ccEmails || [],
    subject: message.subject || "",
    body,
    nestedText,
    receivedAt: message.receivedAt,
    autoSubmitted: message.autoSubmitted,
    inThread: false,
  };
}

function partyList(values: string[]) {
  return cleanRecipients(values).slice(0, 20).map((email) => email.slice(0, 200));
}

async function storeThreadHits(
  admin: Admin,
  bookingId: string,
  anchor: ThreadAnchor & { subjectKey: string },
  hits: GmailHit[],
  cues: HotelReplyCue[],
  sharedConfirmation: Map<string, boolean>,
  memory: ThreadMemory
) {
  const parties: ThreadParty[] = [];
  const rows: {
    booking_id: string;
    booking_item_id: string;
    gmail_message_id: string;
    gmail_thread_id: string | null;
    subject_key: string;
    direction: "out" | "in";
    from_email: string;
    to_emails: string[];
    cc_emails: string[];
    subject: string;
    body: string;
    link: string | null;
    received_at: string;
    counts_as_reply: boolean;
    source: "gmail";
    request_id: string | null;
    message_id: string | null;
  }[] = [];
  const drafts: { hit: GmailHit; classified: ReturnType<typeof classifyHotelMail>; receivedAt: string }[] = [];
  for (const hit of hits) {
    const classified = classifyHotelMail({
      from: hit.from,
      subject: hit.subject,
      body: hit.body,
      keys: [anchor.subject],
      autoSubmitted: hit.autoSubmitted,
      acceptThreadReply: hit.inThread,
      cues,
      threadKey: hit.inThread ? anchor.subjectKey : null,
      nestedText: hit.nestedText,
    });
    if (!classified.keep || classified.subjectKey !== anchor.subjectKey || !hit.id) continue;
    if (classified.via === "confirmation" || classified.via === "place" || classified.via === "domain") {
      const tokens = hotelConfirmationTokens(hit.subject, hit.body).filter((token) =>
        anchor.confirmations.some((item) => item.toUpperCase() === token.toUpperCase())
      );
      if (tokens.length && (await confirmationShared(admin, tokens, sharedConfirmation))) continue;
    }
    const receivedAt = hit.receivedAt && Number.isFinite(Date.parse(hit.receivedAt)) ? hit.receivedAt : new Date().toISOString();
    drafts.push({ hit, classified, receivedAt });
  }
  const timed = withReplyWindow(
    drafts.map((draft) => ({
      direction: draft.classified.direction,
      receivedAt: draft.receivedAt,
      countsAsReply: draft.classified.countsAsReply,
    })),
    memory.priorOutboundAt
  );
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index];
    if (!draft) continue;
    const { hit, classified, receivedAt } = draft;
    const countsAsReply = timed[index]?.countsAsReply ?? classified.countsAsReply;
    const payment = classified.direction === "in" ? readHotelPayment(`${hit.subject}\n${hit.body}\n${hit.nestedText}`) : null;
    const foundLink = payment?.url || classified.link;
    const storedLink = memory.links.get(hit.id) || null;
    const link = classified.direction === "in" ? keepHotelThreadLink(foundLink, storedLink) : null;
    const body = payment && link ? mergePaymentFacts(classified.body, { ...payment, url: link }).body : classified.body;
    parties.push({
      inbound: classified.direction === "in" && countsAsReply,
      from: hit.from,
      fromName: hit.fromName,
      to: hit.to,
      cc: hit.cc,
    });
    rows.push({
      booking_id: bookingId,
      booking_item_id: anchor.bookingItemId,
      gmail_message_id: hit.id,
      gmail_thread_id: hit.threadId || null,
      subject_key: classified.subjectKey,
      direction: classified.direction,
      from_email: hit.from.slice(0, 200),
      to_emails: partyList(hit.to),
      cc_emails: partyList(hit.cc),
      subject: hit.subject.slice(0, 300),
      body,
      link,
      received_at: receivedAt,
      counts_as_reply: countsAsReply,
      source: "gmail",
      request_id: anchor.requestId,
      message_id: anchor.requestId ? null : anchor.messageId,
    });
  }
  const named = threadContactCandidates(parties).map((person) => ({ ...person, itemId: anchor.bookingItemId }));
  if (!rows.length) return named;
  const ids = rows.map((row) => row.gmail_message_id);
  const { data } = await admin.from("crm_hotel_thread_messages").select("gmail_message_id, booking_id, booking_item_id").in("gmail_message_id", ids);
  const taken = new Set(
    ((data || []) as { gmail_message_id: string; booking_id: string; booking_item_id: string }[])
      .filter((row) => row.booking_id !== bookingId || row.booking_item_id !== anchor.bookingItemId)
      .map((row) => row.gmail_message_id)
  );
  const owned = rows.filter((row) => !taken.has(row.gmail_message_id));
  if (!owned.length) return named;
  const saved = await admin.from("crm_hotel_thread_messages").upsert(owned, { onConflict: "gmail_message_id" });
  if (saved.error) {
    const bare = owned.map(({ to_emails: _to, cc_emails: _cc, ...row }) => row);
    await admin.from("crm_hotel_thread_messages").upsert(bare, { onConflict: "gmail_message_id" });
  }
  return named;
}

/** Un message déjà en base, antérieur au premier envoi, ne reste pas une réponse. */
async function clearPrematureReplies(admin: Admin, bookingId: string, itemId: string, subjectKey: string) {
  const { data, error } = await admin
    .from("crm_hotel_thread_messages")
    .select("direction, received_at")
    .eq("booking_id", bookingId)
    .eq("booking_item_id", itemId)
    .eq("subject_key", subjectKey);
  if (error || !data) return;
  const first = firstOutboundAt(
    (data as { direction?: string | null; received_at?: string | null }[])
      .filter((row) => row.direction === "out")
      .map((row) => row.received_at)
  );
  if (!first) return;
  await admin
    .from("crm_hotel_thread_messages")
    .update({ counts_as_reply: false })
    .eq("booking_id", bookingId)
    .eq("booking_item_id", itemId)
    .eq("subject_key", subjectKey)
    .eq("direction", "in")
    .eq("counts_as_reply", true)
    .lt("received_at", first);
}

function deskTurns(turns: CrmHotelThreadMessage[], itemId: string, keys: Set<string>): FollowUpTurn[] {
  return turns
    .filter((turn) => turn.booking_item_id === itemId && keys.has(turn.subject_key))
    .map((turn) => ({
      id: turn.gmail_message_id,
      at: turn.received_at,
      direction: turn.direction,
      subjectKey: turn.subject_key,
      countsAsReply: turn.counts_as_reply,
    }));
}

async function mirrorThreadReplies(admin: Admin, bookingId: string, letters: CrmHotelRequest[], notes: CrmHotelMessage[]) {
  const { data } = await admin.from("crm_hotel_thread_messages").select("*").eq("booking_id", bookingId);
  const turns = (data || []) as CrmHotelThreadMessage[];
  let replied = 0;
  for (const row of letters) {
    const keys = new Set(subjectsToFollow(row).map((subject) => hotelMailSubjectKey(subject)));
    const inbound = turns
      .filter(
        (turn) =>
          turn.direction === "in" &&
          (turn.request_id === row.id || (turn.booking_item_id === row.booking_item_id && keys.has(turn.subject_key)))
      )
      .map((turn) => ({ at: turn.received_at, direction: "in" as const }));
    if (classificationSuperseded(row.classified_at, inbound)) {
      const cleared = await admin.from("crm_hotel_requests").update(HOTEL_COURRIER_CLASS_CLEAR).eq("id", row.id);
      if (!cleared.error) row.classified_at = null;
    }
    const group = deskTurns(turns, row.booking_item_id, keys);
    const incoming = turns
      .filter((turn) => turn.booking_item_id === row.booking_item_id && keys.has(turn.subject_key) && turn.counts_as_reply)
      .sort((a, b) => a.received_at.localeCompare(b.received_at));
    const answered = supplierAnsweredLatest({ sentAt: row.sent_at, repliedAt: row.replied_at, turns: group });
    if (!answered) {
      if (row.status === "replied") {
        await admin.from("crm_hotel_requests").update({ status: "sent" }).eq("id", row.id);
      }
      continue;
    }
    const latest = incoming[incoming.length - 1];
    if (!latest) continue;
    const status = nextLetterStatus(row.status, true);
    const nextReply = {
      status,
      replied_at: latest.received_at,
      reply_from: latest.from_email.slice(0, 200),
      reply_subject: latest.subject.slice(0, 300),
      reply_body: latest.body,
      reply_message_id: latest.gmail_message_id,
    };
    if (sameStoredReply(row, nextReply)) continue;
    if (status === "replied" && row.status !== "replied") replied += 1;
    await admin.from("crm_hotel_requests").update(nextReply).eq("id", row.id);
  }
  for (const row of notes) {
    const keys = new Set(subjectsToFollow({ ...row, status: row.sent_at ? "sent" : "draft" }).map((subject) => hotelMailSubjectKey(subject)));
    const group = deskTurns(turns, row.booking_item_id, keys);
    const incoming = turns
      .filter((turn) => turn.booking_item_id === row.booking_item_id && keys.has(turn.subject_key) && turn.counts_as_reply)
      .sort((a, b) => a.received_at.localeCompare(b.received_at));
    const answered = supplierAnsweredLatest({ sentAt: row.sent_at, repliedAt: row.replied_at, turns: group });
    const latest = incoming[incoming.length - 1];
    if (!answered || !latest) continue;
    const nextReply = {
      replied_at: latest.received_at,
      reply_from: latest.from_email.slice(0, 200),
      reply_subject: latest.subject.slice(0, 300),
      reply_body: latest.body,
      reply_message_id: latest.gmail_message_id,
    };
    if (sameStoredReply(row, nextReply)) continue;
    await admin.from("crm_hotel_messages").update(nextReply).eq("id", row.id);
  }
  return replied;
}

export async function loadHotelThread(admin: Admin, bookingId: string) {
  const { data } = await admin.from("crm_hotel_thread_messages").select("*").eq("booking_id", bookingId).order("received_at", { ascending: true });
  return (data || []) as CrmHotelThreadMessage[];
}

export async function saveHotelRequest(
  admin: Admin,
  input: {
    bookingId: string;
    itemId: string;
    kind: HotelDeskKind;
    subject: string;
    body: string;
    recipients: string[];
    cc?: string[];
    cardChoice: "pliant" | "client" | null;
    contacts?: DeskRosterPerson[];
    identityDocumentIds?: string[];
  }
) {
  if (containsCardNumber(input.body) || containsCardNumber(input.subject)) {
    throw new Error("Le brouillon ne peut pas contenir un numéro de carte.");
  }
  const row = await loadRequest(admin, input.bookingId, input.itemId, input.kind);
  const recipients = cleanRecipients([...(input.recipients || []), ...(input.cc || [])]);
  if (input.contacts?.length) {
    const { data: item } = await admin.from("crm_booking_items").select("id, details").eq("id", input.itemId).maybeSingle();
    if (item?.id) {
      const details = { ...((item.details || {}) as Record<string, unknown>) };
      details.hotel_contacts = mergeDeskContacts(details.hotel_contacts, input.contacts);
      await admin.from("crm_booking_items").update({ details }).eq("id", item.id);
    }
  }
  const status = row.status === "waiting" || row.status === "due" ? "draft" : row.status;
  const choice = storedCardChoice(input.kind, input.cardChoice);
  const letterBody = input.kind === "precheckin" && choice == null ? withoutCardLinkParagraph(input.body) : input.body;
  if (input.kind === "precheckin") await rememberPrecheckGuarantee(admin, input.itemId, choice === "pliant");
  await admin
    .from("crm_hotel_requests")
    .update({
      subject: input.subject.trim(),
      body: letterBody,
      recipients,
      card_choice: choice,
      ...(input.kind === "precheckin" && input.identityDocumentIds
        ? { identity_document_ids: input.identityDocumentIds, identity_picked: true, attach_passports: input.identityDocumentIds.length > 0 }
        : {}),
      edited: true,
      status,
    })
    .eq("id", row.id);
}

export async function skipHotelRequest(admin: Admin, bookingId: string, itemId: string, kind: HotelDeskKind) {
  const row = await loadRequest(admin, bookingId, itemId, kind);
  await admin.from("crm_hotel_requests").update({ status: "skipped" }).eq("id", row.id);
}

export async function restoreHotelRequest(admin: Admin, bookingId: string, itemId: string, kind: HotelDeskKind) {
  const row = await loadRequest(admin, bookingId, itemId, kind);
  const due = row.due_on && parisIsoDate(new Date()) >= row.due_on;
  await admin.from("crm_hotel_requests").update({ status: due ? "due" : "waiting" }).eq("id", row.id);
}

export async function sendHotelRequest(
  admin: Admin,
  input: {
    bookingId: string;
    itemId: string;
    kind: HotelDeskKind;
    subject: string;
    body: string;
    recipients: string[];
    cc?: string[];
    cardChoice: "pliant" | "client" | null;
    identityDocumentIds?: string[];
    clientCard?: { filename: string; content: Buffer; mime?: string } | null;
    /** Origine du site, pour le lien carte (`/k/CODE`). */
    origin: string;
    /** Agent qui envoie : auteur du lien carte. */
    staffId?: string | null;
    /** Demande de lien seule : pas de lien carte, le choix déjà enregistré reste. */
    linkOnly?: boolean;
    /** Même enveloppe que Resend. Absent : l’envoi part. Présent : aucun appel réseau. */
    mailer?: (payload: HotelDeskMailPayload) => Promise<void>;
  }
) {
  if (containsCardNumber(input.body) || containsCardNumber(input.subject)) {
    throw new Error("Le brouillon ne peut pas contenir un numéro de carte.");
  }
  const posted = cleanRecipients([...(input.recipients || []), ...(input.cc || [])]);
  const cc = posted.filter((email) => isMylerCopyAddress(email));
  const recipients = posted.filter((email) => !isMylerCopyAddress(email));
  const to = recipients.length ? recipients : cc;
  const copy = recipients.length ? cc.filter((email) => !to.includes(email)) : [];
  if (!to.length) throw new Error("Choisissez au moins un destinataire.");
  const row = await loadRequest(admin, input.bookingId, input.itemId, input.kind);
  if (hotelSendTooSoon({ sentAt: row.sent_at, lastFollowUpAt: row.last_follow_up_at, status: row.status, nowMs: Date.now() })) {
    throw new Error("Cette demande vient d’être envoyée.");
  }
  const item = await loadItem(admin, input.bookingId, input.itemId);
  const lang = hotelLanguage(hotelContact(item).country);
  let note = "";
  // La carte ne part jamais en pièce jointe (B-04). Le lien /k/CODE seulement si la garantie est cochée.
  let cardLinkId: string | null = null;
  const attachments: { filename: string; content: Buffer }[] = [];
  const chargePayment =
    !input.linkOnly && input.kind === "payment_link" && (input.cardChoice || row.card_choice) === "pliant";
  const guarantee = input.kind === "precheckin" && storedCardChoice("precheckin", input.cardChoice) === "pliant";
  if (input.kind === "precheckin") {
    const pieceIds = input.identityDocumentIds ?? (row.identity_picked ? row.identity_document_ids || [] : null);
    attachments.push(...(await identityFiles(admin, input.bookingId, pieceIds)));
  }
  if (guarantee || chargePayment) {
    const today = parisIsoDate(new Date());
    const expiresAt = cardLinkExpiresAt(cardCloseDate((item.end_at || item.start_at || today).slice(0, 10)));
    const cardId = guarantee
      ? (await ensurePliantCheckinCard(admin, input.bookingId, item)).cardId
      : await stayPliantCardId(admin, input.bookingId, input.itemId);
    if (!cardId) throw new Error("Cette réservation n’a pas encore de carte.");
    const link = await createCardLink(admin, {
      origin: input.origin,
      bookingId: input.bookingId,
      itemId: input.itemId,
      requestId: row.id,
      source: "pliant",
      pliantCardId: cardId,
      staffId: input.staffId,
      expiresAt,
    });
    note = cardLinkNote({ choice: "pliant", lang, url: link.url, expiresAt: link.expiresAt });
    cardLinkId = link.id;
  }
  const identity = await loadMailIdentity(admin, input.bookingId, item);
  const followUp = row.status === "follow_up";
  const subject = (followUp ? input.subject.trim() : alignHotelMailSubject(input.subject, identity)).slice(0, 300);
  const letterBody = hotelOutboundText(input.body);
  const stampedBody = input.kind === "precheckin" && !guarantee ? withoutCardLinkParagraph(letterBody) : letterBody;
  const letter = outboundHotelLetter(stampedBody, note);
  const text =
    input.kind === "payment_link"
      ? bookedViaLittleEmperors(item)
        ? withGrossPaymentLinkPs(letter)
        : stripGrossPaymentLinkPs(letter)
      : letter;
  if (!(await claimHotelSend(admin, row))) throw new Error("Cette demande vient d’être envoyée.");
  try {
    await deliverHotelMail(
      {
        to,
        cc: copy,
        subject,
        text,
        attachments,
        carriesCardLink: Boolean(cardLinkId),
      },
      input.mailer
    );
  } catch (error) {
    await releaseHotelSend(admin, row.id);
    if (cardLinkId) await settleCardLinks(admin, { linkId: cardLinkId, requestId: row.id, sent: false });
    throw error;
  }
  if (cardLinkId) await settleCardLinks(admin, { linkId: cardLinkId, requestId: row.id, sent: true });
  const now = new Date().toISOString();
  await admin
    .from("crm_hotel_requests")
    .update({
      subject,
      body: stampedBody,
      recipients: [...to, ...copy],
      sent_subjects: appendSentSubject(row.sent_subjects, subject),
      card_choice:
        input.kind === "precheckin"
          ? storedCardChoice("precheckin", input.cardChoice)
          : input.linkOnly
            ? row.card_choice
            : storedCardChoice(input.kind, input.cardChoice || row.card_choice),
      ...(input.kind === "precheckin" && input.identityDocumentIds
        ? { identity_document_ids: input.identityDocumentIds, identity_picked: true, attach_passports: input.identityDocumentIds.length > 0 }
        : {}),
      edited: true,
      status: "sent",
      sent_at: now,
      follow_up_count: followUp ? (row.follow_up_count || 0) + 1 : row.follow_up_count || 0,
      last_follow_up_at: followUp ? now : row.last_follow_up_at,
    })
    .eq("id", row.id);
  if (input.kind === "precheckin") await rememberPrecheckGuarantee(admin, input.itemId, guarantee);
  await recordCrmTurn(admin, {
    bookingId: input.bookingId,
    itemId: input.itemId,
    scope: "request",
    ownerId: row.id,
    subject,
    // Copie du dossier : le lien carte n’y reste pas (un agent ouvre la carte depuis le suivi, journalisé).
    body: redactCardLinks(text),
    sentAt: now,
    toEmails: to,
    ccEmails: copy,
  });
}

export async function sendHotelMessage(
  admin: Admin,
  input: { bookingId: string; itemId: string; subject: string; body: string; recipients?: string[]; staffId?: string | null }
) {
  const item = await loadItem(admin, input.bookingId, input.itemId);
  const identity = await loadMailIdentity(admin, input.bookingId, item);
  const subject = alignHotelMailSubject(input.subject, identity);
  const text = hotelOutboundText(input.body);
  if (!subject || !text.trim()) throw new Error("Écrivez l'objet et le message.");
  if (containsCardNumber(subject) || containsCardNumber(text)) {
    throw new Error("Le message ne peut pas contenir un numéro de carte.");
  }
  const chosen = Array.isArray(input.recipients) ? cleanRecipients(input.recipients) : null;
  let recipients = chosen;
  if (!recipients) {
    const { data: letters } = await admin
      .from("crm_hotel_requests")
      .select("booking_item_id, recipients")
      .eq("booking_id", input.bookingId)
      .eq("booking_item_id", input.itemId);
    recipients = knownHotelRecipients(item, (letters || []) as Pick<CrmHotelRequest, "booking_item_id" | "recipients">[]);
  }
  if (!recipients.length) {
    throw new Error(chosen ? "Choisissez au moins un destinataire." : "Cet hôtel n'a pas d'adresse connue.");
  }
  await deliverHotelMail({ to: recipients, subject, text, attachments: [] });
  const sentAt = new Date().toISOString();
  const { data, error } = await admin
    .from("crm_hotel_messages")
    .insert({
      booking_id: input.bookingId,
      booking_item_id: item.id,
      subject,
      body: text,
      recipients,
      sent_subjects: appendSentSubject([], subject),
      sent_at: sentAt,
    })
    .select("id")
    .maybeSingle();
  if (error || !data?.id) throw new Error("Le message est parti, mais le fil ne l'a pas enregistré.");
  await recordCrmTurn(admin, {
    bookingId: input.bookingId,
    itemId: item.id,
    scope: "message",
    ownerId: data.id,
    subject,
    body: text,
    sentAt,
  });
}

async function loadFollowUpTurns(admin: Admin, bookingId: string, itemId: string, subjects: string[]) {
  const keys = subjects.map((subject) => hotelMailSubjectKey(subject)).filter(Boolean);
  if (!keys.length) return [] as FollowUpTurn[];
  const { data } = await admin
    .from("crm_hotel_thread_messages")
    .select("gmail_message_id, received_at, direction, subject_key, counts_as_reply")
    .eq("booking_id", bookingId)
    .eq("booking_item_id", itemId)
    .in("subject_key", keys);
  return ((data || []) as Pick<CrmHotelThreadMessage, "gmail_message_id" | "received_at" | "direction" | "subject_key" | "counts_as_reply">[]).map(
    (turn) => ({
      id: turn.gmail_message_id,
      at: turn.received_at,
      direction: turn.direction,
      subjectKey: turn.subject_key,
      countsAsReply: turn.counts_as_reply,
    })
  );
}

/**
 * Relance confirmée par l’agence. Même fil, sans pièce jointe et sans nouveau lien carte.
 * Le dernier message du fil doit être le nôtre. Une réponse plus ancienne ne ferme pas la relance.
 * Les personnes apparues dans le fil partent avec le message.
 */
export async function sendHotelFollowUp(
  admin: Admin,
  input: {
    bookingId: string;
    itemId: string;
    requestId?: string | null;
    messageId?: string | null;
    subject: string;
    body: string;
    recipients: string[];
    cc?: string[];
    staffId?: string | null;
    /** Une réponse qui ne clôt pas le remboursement ne bloque pas la relance. */
    poursuivreApresReponse?: boolean;
  }
) {
  if (containsCardNumber(input.body) || containsCardNumber(input.subject)) {
    throw new Error("La relance ne peut pas contenir un numéro de carte.");
  }
  const postedTo = cleanRecipients(input.recipients);
  const postedCc = cleanRecipients(input.cc || []);
  const requestId = (input.requestId || "").trim();
  const messageId = (input.messageId || "").trim();
  const item = await loadItem(admin, input.bookingId, input.itemId);
  const identity = await loadMailIdentity(admin, input.bookingId, item);
  const subject = alignHotelMailSubject(input.subject, identity).slice(0, 300);
  const text = hotelOutboundText(input.body);
  if (!subject || !text.trim()) throw new Error("Écrivez l'objet et le message.");

  if (requestId) {
    const { data } = await admin
      .from("crm_hotel_requests")
      .select("*")
      .eq("id", requestId)
      .eq("booking_id", input.bookingId)
      .eq("booking_item_id", input.itemId)
      .maybeSingle();
    const row = data as CrmHotelRequest | null;
    if (!row?.sent_at) throw new Error("Ce courrier n’a pas encore été envoyé.");
    if (
      hotelSendTooSoon({
        sentAt: row.sent_at,
        lastFollowUpAt: row.last_follow_up_at,
        status: row.status,
        nowMs: Date.now(),
      })
    ) {
      throw new Error("Cette demande vient d’être envoyée.");
    }
    const refusal = input.poursuivreApresReponse
      ? null
      : followUpRefused({
          sentAt: row.sent_at,
          status: row.status,
          repliedAt: row.replied_at,
          turns: await loadFollowUpTurns(admin, input.bookingId, input.itemId, subjectsToFollow(row)),
        });
    if (refusal) throw new Error(refusal);
    await rememberOriginalTurn(admin, {
      bookingId: input.bookingId,
      itemId: input.itemId,
      scope: "request",
      ownerId: row.id,
      subject: row.subject,
      body: row.body,
      sentAt: row.sent_at,
    });
    const addressed = await addressWithAppearedContacts(admin, {
      bookingId: input.bookingId,
      itemId: input.itemId,
      subjects: subjectsToFollow(row),
      mode: "followup",
      originals: row.recipients || [],
      postedTo,
      postedCc,
    });
    if (!addressed.to.length) throw new Error("Choisissez au moins un destinataire.");
    if (!(await claimHotelSend(admin, row))) throw new Error("Cette demande vient d’être envoyée.");
    try {
      await deliverHotelMail({ to: addressed.to, cc: addressed.cc, subject, text, attachments: [] });
    } catch (error) {
      await releaseHotelSend(admin, row.id);
      throw error;
    }
    const now = new Date().toISOString();
    await admin
      .from("crm_hotel_requests")
      .update({
        recipients: addressed.to,
        sent_subjects: appendSentSubject(row.sent_subjects, subject),
        status: "sent",
        sent_at: now,
        follow_up_count: (row.follow_up_count || 0) + 1,
        last_follow_up_at: now,
      })
      .eq("id", row.id);
    await recordCrmTurn(admin, {
      bookingId: input.bookingId,
      itemId: input.itemId,
      scope: "request",
      ownerId: row.id,
      subject,
      body: redactCardLinks(text),
      sentAt: now,
      toEmails: addressed.to,
      ccEmails: addressed.cc,
    });
    return;
  }

  if (!messageId) throw new Error("Choisissez le message à relancer.");
  const { data: messageRow } = await admin
    .from("crm_hotel_messages")
    .select("*")
    .eq("id", messageId)
    .eq("booking_id", input.bookingId)
    .eq("booking_item_id", input.itemId)
    .maybeSingle();
  const message = messageRow as CrmHotelMessage | null;
  if (!message?.sent_at) throw new Error("Ce message n’a pas encore été envoyé.");
  const messageRefusal = followUpRefused({
    sentAt: message.sent_at,
    repliedAt: message.replied_at,
    turns: await loadFollowUpTurns(
      admin,
      input.bookingId,
      input.itemId,
      subjectsToFollow({ ...message, status: "sent" })
    ),
  });
  if (messageRefusal) throw new Error(messageRefusal);
  await rememberOriginalTurn(admin, {
    bookingId: input.bookingId,
    itemId: input.itemId,
    scope: "message",
    ownerId: message.id,
    subject: message.subject,
    body: message.body,
    sentAt: message.sent_at,
  });
  const addressed = await addressWithAppearedContacts(admin, {
    bookingId: input.bookingId,
    itemId: input.itemId,
    subjects: subjectsToFollow({ ...message, status: "sent" }),
    mode: "followup",
    originals: message.recipients || [],
    postedTo,
    postedCc,
  });
  if (!addressed.to.length) throw new Error("Choisissez au moins un destinataire.");
  await deliverHotelMail({ to: addressed.to, cc: addressed.cc, subject, text, attachments: [] });
  const now = new Date().toISOString();
  await admin
    .from("crm_hotel_messages")
    .update({
      recipients: addressed.to,
      sent_subjects: appendSentSubject(message.sent_subjects, subject),
      sent_at: now,
    })
    .eq("id", message.id);
  await recordCrmTurn(admin, {
    bookingId: input.bookingId,
    itemId: input.itemId,
    scope: "message",
    ownerId: message.id,
    subject,
    body: redactCardLinks(text),
    sentAt: now,
    toEmails: addressed.to,
    ccEmails: addressed.cc,
  });
}

/**
 * Réponse confirmée à un message reçu. Même envoi que la relance, relié à ce message.
 * Rien ne part sans les destinataires choisis. Le statut du courrier d’origine ne change pas.
 */
export async function sendHotelReply(
  admin: Admin,
  input: {
    bookingId: string;
    itemId: string;
    threadId?: string | null;
    requestId?: string | null;
    messageId?: string | null;
    pieceId?: string | null;
    subject: string;
    body: string;
    recipients: string[];
    cc?: string[];
    staffId?: string | null;
  }
) {
  if (containsCardNumber(input.body) || containsCardNumber(input.subject)) {
    throw new Error("La réponse ne peut pas contenir un numéro de carte.");
  }
  const postedTo = cleanRecipients(input.recipients).filter((email) => email !== HOTEL_DESK_FROM);
  const postedCc = cleanRecipients(input.cc || []).filter((email) => email !== HOTEL_DESK_FROM && !postedTo.includes(email));
  const item = await loadItem(admin, input.bookingId, input.itemId);
  const identity = await loadMailIdentity(admin, input.bookingId, item);
  const subject = alignHotelMailSubject(input.subject, identity).slice(0, 300);
  const text = hotelOutboundText(input.body);
  if (!subject || !text.trim()) throw new Error("Écrivez l'objet et le message.");

  const target = await loadReplyTarget(admin, input);
  const addressed = await addressWithAppearedContacts(admin, {
    bookingId: input.bookingId,
    itemId: input.itemId,
    subjects: [...target.sentSubjects, input.subject],
    mode: "reply",
    from: target.from,
    originals: target.originals,
    postedTo,
    postedCc,
  });
  if (!addressed.to.length) throw new Error("Choisissez au moins un destinataire.");
  const headers = await replyThreadingHeaders(admin, target);
  await deliverHotelMail({
    to: addressed.to,
    cc: addressed.cc,
    subject,
    text,
    attachments: [],
    headers: headers || undefined,
  });

  const sentAt = new Date().toISOString();
  const body = redactCardLinks(text);
  if (target.scope === "request" || target.scope === "message") {
    const table = target.scope === "request" ? "crm_hotel_requests" : "crm_hotel_messages";
    await admin
      .from(table)
      .update({ sent_subjects: appendSentSubject(target.sentSubjects, subject) })
      .eq("id", target.ownerId);
    await recordCrmTurn(admin, {
      bookingId: input.bookingId,
      itemId: input.itemId,
      scope: target.scope,
      ownerId: target.ownerId,
      subject,
      body,
      sentAt,
      toEmails: addressed.to,
      ccEmails: addressed.cc,
    });
    return;
  }

  const { data, error } = await admin
    .from("crm_hotel_messages")
    .insert({
      booking_id: input.bookingId,
      booking_item_id: item.id,
      subject,
      body,
      recipients: [...addressed.to, ...addressed.cc],
      sent_subjects: appendSentSubject([], subject),
      sent_at: sentAt,
    })
    .select("id")
    .maybeSingle();
  if (error || !data?.id) throw new Error("La réponse est partie, mais le fil ne l'a pas enregistrée.");
  await recordCrmTurn(admin, {
    bookingId: input.bookingId,
    itemId: input.itemId,
    scope: "message",
    ownerId: data.id,
    subject,
    body,
    sentAt,
    toEmails: addressed.to,
    ccEmails: addressed.cc,
  });
}

type ReplyTarget = {
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  subject: string;
  scope: "request" | "message" | null;
  ownerId: string;
  sentSubjects: string[];
  from: string;
  originals: string[];
};

async function loadReplyTarget(
  admin: Admin,
  input: { bookingId: string; itemId: string; threadId?: string | null; requestId?: string | null; messageId?: string | null; pieceId?: string | null }
): Promise<ReplyTarget> {
  const threadId = (input.threadId || "").trim();
  if (threadId) {
    const { data } = await admin
      .from("crm_hotel_thread_messages")
      .select("id, direction, gmail_message_id, gmail_thread_id, subject, request_id, message_id, from_email")
      .eq("id", threadId)
      .eq("booking_id", input.bookingId)
      .eq("booking_item_id", input.itemId)
      .maybeSingle();
    const row = data as {
      direction: string;
      gmail_message_id: string | null;
      gmail_thread_id: string | null;
      subject: string | null;
      request_id: string | null;
      message_id: string | null;
      from_email: string | null;
    } | null;
    if (!row || row.direction !== "in") throw new Error("Ce message ne se répond pas.");
    const linked = await linkedSubjects(admin, input.bookingId, input.itemId, row.request_id, row.message_id);
    return {
      gmailMessageId: row.gmail_message_id,
      gmailThreadId: row.gmail_thread_id,
      subject: row.subject || "",
      from: row.from_email || "",
      scope: linked.scope,
      ownerId: linked.ownerId,
      sentSubjects: linked.sentSubjects,
      originals: linked.originals,
    };
  }

  const requestId = (input.requestId || "").trim();
  if (requestId) {
    const { data } = await admin
      .from("crm_hotel_requests")
      .select("id, sent_subjects, recipients, reply_from, reply_message_id, replied_at, reply_body")
      .eq("id", requestId)
      .eq("booking_id", input.bookingId)
      .eq("booking_item_id", input.itemId)
      .maybeSingle();
    const row = data as {
      id: string;
      sent_subjects?: string[] | null;
      recipients?: string[] | null;
      reply_from?: string | null;
      reply_message_id: string | null;
      replied_at: string | null;
      reply_body: string | null;
    } | null;
    if (!row || (!row.replied_at && !(row.reply_body || "").trim())) throw new Error("Ce courrier n’a pas de réponse à reprendre.");
    return enrichReplyTarget(admin, {
      gmailMessageId: row.reply_message_id,
      gmailThreadId: null,
      subject: "",
      from: row.reply_from || "",
      scope: "request",
      ownerId: row.id,
      sentSubjects: row.sent_subjects || [],
      originals: row.recipients || [],
    });
  }

  const messageId = (input.messageId || "").trim();
  if (messageId) {
    const { data } = await admin
      .from("crm_hotel_messages")
      .select("id, sent_subjects, recipients, reply_from, reply_message_id, replied_at, reply_body")
      .eq("id", messageId)
      .eq("booking_id", input.bookingId)
      .eq("booking_item_id", input.itemId)
      .maybeSingle();
    const row = data as {
      id: string;
      sent_subjects?: string[] | null;
      recipients?: string[] | null;
      reply_from?: string | null;
      reply_message_id: string | null;
      replied_at: string | null;
      reply_body: string | null;
    } | null;
    if (!row || (!row.replied_at && !(row.reply_body || "").trim())) throw new Error("Ce message n’a pas de réponse à reprendre.");
    return enrichReplyTarget(admin, {
      gmailMessageId: row.reply_message_id,
      gmailThreadId: null,
      subject: "",
      from: row.reply_from || "",
      scope: "message",
      ownerId: row.id,
      sentSubjects: row.sent_subjects || [],
      originals: row.recipients || [],
    });
  }

  const pieceId = (input.pieceId || "").trim();
  if (pieceId) {
    const { data } = await admin
      .from("crm_email_ingest")
      .select("id, gmail_message_id, gmail_thread_id, subject, from_email, created_booking_id, status")
      .eq("id", pieceId)
      .maybeSingle();
    const row = data as {
      gmail_message_id: string | null;
      gmail_thread_id: string | null;
      subject: string | null;
      from_email: string | null;
      created_booking_id: string | null;
      status: string | null;
    } | null;
    if (!row || row.status !== "attached" || row.created_booking_id !== input.bookingId) {
      throw new Error("Ce message ne se répond pas.");
    }
    return {
      gmailMessageId: row.gmail_message_id,
      gmailThreadId: row.gmail_thread_id,
      subject: row.subject || "",
      from: row.from_email || "",
      scope: null,
      ownerId: "",
      sentSubjects: [],
      originals: [],
    };
  }

  throw new Error("Choisissez le message auquel répondre.");
}

async function linkedSubjects(
  admin: Admin,
  bookingId: string,
  itemId: string,
  requestId: string | null,
  messageId: string | null
): Promise<Pick<ReplyTarget, "scope" | "ownerId" | "sentSubjects" | "originals">> {
  if (requestId) {
    const { data } = await admin
      .from("crm_hotel_requests")
      .select("id, sent_subjects, recipients")
      .eq("id", requestId)
      .eq("booking_id", bookingId)
      .eq("booking_item_id", itemId)
      .maybeSingle();
    const row = data as { id: string; sent_subjects?: string[] | null; recipients?: string[] | null } | null;
    if (row) return { scope: "request", ownerId: row.id, sentSubjects: row.sent_subjects || [], originals: row.recipients || [] };
  }
  if (messageId) {
    const { data } = await admin
      .from("crm_hotel_messages")
      .select("id, sent_subjects, recipients")
      .eq("id", messageId)
      .eq("booking_id", bookingId)
      .eq("booking_item_id", itemId)
      .maybeSingle();
    const row = data as { id: string; sent_subjects?: string[] | null; recipients?: string[] | null } | null;
    if (row) return { scope: "message", ownerId: row.id, sentSubjects: row.sent_subjects || [], originals: row.recipients || [] };
  }
  return { scope: null, ownerId: "", sentSubjects: [], originals: [] };
}

async function enrichReplyTarget(admin: Admin, target: ReplyTarget): Promise<ReplyTarget> {
  const id = (target.gmailMessageId || "").trim();
  if (!id || id.startsWith("crm:") || id.startsWith("sim-") || (target.gmailThreadId && target.subject)) return target;
  const { data } = await admin
    .from("crm_hotel_thread_messages")
    .select("gmail_thread_id, subject")
    .eq("gmail_message_id", id)
    .maybeSingle();
  const row = data as { gmail_thread_id?: string | null; subject?: string | null } | null;
  if (!row) return target;
  return {
    ...target,
    gmailThreadId: target.gmailThreadId || row.gmail_thread_id || null,
    subject: target.subject || row.subject || "",
  };
}

/**
 * Relie la réponse au message d’origine. L’identifiant Gmail est propre à une boîte :
 * on le lit, puis le fil, puis les autres boîtes de l’agence, puis Message-ID / objet.
 * Si rien n’est retrouvé, on envoie avec les en-têtes déjà enregistrés, sans bloquer.
 */
async function replyThreadingHeaders(admin: Admin, target: ReplyTarget) {
  const id = (target.gmailMessageId || "").trim();
  const threadId = (target.gmailThreadId || "").trim();
  const skipId = !id || id.startsWith("crm:") || id.startsWith("sim-");
  const stored = () => storedThreadingHeaders(admin, target.subject);
  if (!gmailConfigured()) return stored();
  const boxes = gmailMailboxSubjects();
  for (const box of boxes) {
    if (!skipId) {
      const found = await readMessageThreading(id, box);
      const headers = chooseThreadingHeaders({ fetched: found });
      if (headers) return headers;
    }
    if (threadId) {
      const found = await readThreadThreading(threadId, skipId ? null : id, box);
      const headers = chooseThreadingHeaders({ fetched: found });
      if (headers) return headers;
    }
  }
  for (const query of threadingSearchQueries({ messageId: skipId ? "" : id, subject: target.subject, from: target.from })) {
    for (const box of boxes) {
      const found = await searchThreading(query, box);
      const headers = chooseThreadingHeaders({ fetched: found });
      if (headers) return headers;
    }
  }
  return stored();
}

async function storedThreadingHeaders(admin: Admin, subject: string) {
  const key = hotelMailSubjectKey(subject);
  if (!key) return null;
  const { data, error } = await admin
    .from("crm_sent_mail")
    .select("rfc_message_id")
    .eq("subject_key", key)
    .not("rfc_message_id", "is", null)
    .limit(8);
  if (error || !data?.length) return null;
  const ids = (data as { rfc_message_id?: string | null }[]).map((row) => (row.rfc_message_id || "").trim()).filter(Boolean);
  const messageId = ids.at(-1) || "";
  if (!messageId) return null;
  return chooseThreadingHeaders({
    stored: { messageId, references: ids.slice(0, -1).join(" ") },
  });
}

/** Garde le premier envoi dans le fil avant qu’une relance n’en ajoute un second. */
async function rememberOriginalTurn(
  admin: Admin,
  input: {
    bookingId: string;
    itemId: string;
    scope: "request" | "message";
    ownerId: string;
    subject: string;
    body: string;
    sentAt: string;
  }
) {
  const column = input.scope === "request" ? "request_id" : "message_id";
  const { data } = await admin
    .from("crm_hotel_thread_messages")
    .select("id")
    .eq(column, input.ownerId)
    .eq("direction", "out")
    .limit(1);
  if (data?.length || !input.body.trim()) return;
  await recordCrmTurn(admin, input);
}

async function loadRequest(admin: Admin, bookingId: string, itemId: string, kind: HotelDeskKind) {
  const { data } = await admin
    .from("crm_hotel_requests")
    .select("*")
    .eq("booking_id", bookingId)
    .eq("booking_item_id", itemId)
    .eq("kind", kind)
    .maybeSingle();
  if (data) return data as CrmHotelRequest;
  if (kind !== "refund") throw new Error("Étape introuvable.");
  const { data: inserted, error } = await admin
    .from("crm_hotel_requests")
    .insert({
      booking_id: bookingId,
      booking_item_id: itemId,
      kind: "refund",
      status: "skipped",
      recipients: [],
      subject: "",
      body: "",
      due_on: null,
    })
    .select("*")
    .maybeSingle();
  if (inserted) return inserted as CrmHotelRequest;
  if (error?.code === "23505") {
    const { data: again } = await admin
      .from("crm_hotel_requests")
      .select("*")
      .eq("booking_id", bookingId)
      .eq("booking_item_id", itemId)
      .eq("kind", "refund")
      .maybeSingle();
    if (again) return again as CrmHotelRequest;
  }
  throw new Error("La demande de remboursement n’a pas pu être préparée.");
}

async function loadMailIdentity(admin: Admin, bookingId: string, item: CrmBookingItem) {
  const [{ data: booking }, { data: travelers }] = await Promise.all([
    admin.from("crm_bookings").select("reference, customer_id").eq("id", bookingId).maybeSingle(),
    admin.from("crm_booking_travelers").select("id, first_name, last_name, is_account_holder, companion_id").eq("booking_id", bookingId),
  ]);
  const stay = booking as { reference: string | null; customer_id: string | null } | null;
  let holder: { first_name: string; last_name: string } | null = null;
  if (stay?.customer_id) {
    const { data: customer } = await admin
      .from("crm_customers")
      .select("first_name, last_name")
      .eq("id", stay.customer_id)
      .maybeSingle();
    const row = customer as { first_name: string | null; last_name: string | null } | null;
    if (row) holder = { first_name: row.first_name || "", last_name: row.last_name || "" };
  }
  const people = (travelers || []) as {
    id: string;
    first_name: string | null;
    last_name: string | null;
    is_account_holder: boolean;
    companion_id: string | null;
  }[];
  const party = hotelLetterParty({ item, travelers: people, holder });
  return {
    lang: hotelLanguage(hotelContact(item).country),
    guest: party.guest,
    ref: (item.confirmation_ref || stay?.reference || "").trim(),
    foreign: party.fromCard ? party.dossierClient : "",
  };
}

async function loadItem(admin: Admin, bookingId: string, itemId: string) {
  const { data } = await admin.from("crm_booking_items").select("*").eq("booking_id", bookingId).eq("id", itemId).maybeSingle();
  if (!data) throw new Error("Hôtel introuvable.");
  return data as CrmBookingItem;
}

function crmTurnId(scope: "request" | "message", id: string, sentAt: string) {
  return `crm:${scope}:${id}:${sentAt}`;
}

async function recordCrmTurn(
  admin: Admin,
  input: {
    bookingId: string;
    itemId: string;
    scope: "request" | "message";
    ownerId: string;
    subject: string;
    body: string;
    sentAt: string;
    toEmails?: string[];
    ccEmails?: string[];
  }
) {
  const subjectKey = hotelMailSubjectKey(input.subject);
  if (!subjectKey) return;
  const gmailMessageId = crmTurnId(input.scope, input.ownerId, input.sentAt);
  await admin.from("crm_hotel_thread_messages").upsert(
    {
      booking_id: input.bookingId,
      booking_item_id: input.itemId,
      gmail_message_id: gmailMessageId,
      gmail_thread_id: null,
      subject_key: subjectKey,
      direction: "out",
      from_email: HOTEL_DESK_FROM,
      subject: input.subject.slice(0, 300),
      body: input.body.trim().slice(0, 4000),
      link: null,
      received_at: input.sentAt,
      counts_as_reply: false,
      source: "crm",
      request_id: input.scope === "request" ? input.ownerId : null,
      message_id: input.scope === "message" ? input.ownerId : null,
    },
    { onConflict: "gmail_message_id" }
  );
  if (input.toEmails?.length || input.ccEmails?.length) {
    await admin
      .from("crm_hotel_thread_messages")
      .update({ to_emails: partyList(input.toEmails || []), cc_emails: partyList(input.ccEmails || []) })
      .eq("gmail_message_id", gmailMessageId);
  }
}

type StoredPartyRow = {
  booking_item_id: string;
  subject_key?: string | null;
  direction?: string | null;
  from_email?: string | null;
  counts_as_reply?: boolean | null;
  to_emails?: string[] | null;
  cc_emails?: string[] | null;
};

async function loadStoredThreadRows(admin: Admin, bookingId: string) {
  const full = await admin
    .from("crm_hotel_thread_messages")
    .select("booking_item_id, subject_key, direction, from_email, counts_as_reply, to_emails, cc_emails")
    .eq("booking_id", bookingId);
  if (!full.error) return (full.data || []) as StoredPartyRow[];
  const plain = await admin
    .from("crm_hotel_thread_messages")
    .select("booking_item_id, subject_key, direction, from_email, counts_as_reply")
    .eq("booking_id", bookingId);
  return (plain.data || []) as StoredPartyRow[];
}

async function guestEmails(admin: Admin, bookingId: string) {
  const { data: booking } = await admin.from("crm_bookings").select("customer_id").eq("id", bookingId).maybeSingle();
  const customerId = (booking as { customer_id?: string } | null)?.customer_id || "";
  if (!customerId) return [] as string[];
  const { data } = await admin.from("crm_customers").select("email, billing_email").eq("id", customerId).maybeSingle();
  const row = data as { email?: string | null; billing_email?: string | null } | null;
  return cleanRecipients([row?.email || "", row?.billing_email || ""]);
}

/** Enregistre les adresses d’hôtel du fil. Une adresse déjà connue ne revient pas. */
async function rememberThreadHotelContacts(
  admin: Admin,
  bookingId: string,
  named: { itemId: string; email: string; name?: string }[] = []
) {
  try {
    const [{ data: itemRows }, rows, exclude] = await Promise.all([
      admin.from("crm_booking_items").select("id, title, details").eq("booking_id", bookingId).eq("kind", "hotel"),
      loadStoredThreadRows(admin, bookingId),
      guestEmails(admin, bookingId),
    ]);
    const items = (itemRows || []) as { id: string; title?: string | null; details?: Record<string, unknown> | null }[];
    const hotelIds = [
      ...new Set(items.map((item) => leHotelIdFromItem({ details: item.details || {} })).filter((id): id is number => id != null)),
    ];
    const existingByHotel = new Map<number, { email: string }[]>();
    if (hotelIds.length) {
      const { data: contacts } = await admin.from("crm_hotel_contacts").select("le_hotel_id, email").in("le_hotel_id", hotelIds);
      for (const row of (contacts || []) as { le_hotel_id: number; email: string | null }[]) {
        const list = existingByHotel.get(row.le_hotel_id) || [];
        list.push({ email: row.email || "" });
        existingByHotel.set(row.le_hotel_id, list);
      }
    }
    for (const item of items) {
      const asItem = { kind: "hotel", title: item.title || "", details: item.details || {} } as CrmBookingItem;
      const parties = partiesFromThreadRows(rows.filter((row) => row.booking_item_id === item.id));
      const candidates = [
        ...named.filter((person) => person.itemId === item.id),
        ...threadContactCandidates(parties, exclude),
      ];
      const roster = hotelContactsToAdd({ existing: [], candidates, exclude }).map((person) => ({
        email: person.email,
        firstName: person.firstName,
        lastName: person.lastName,
        role: "",
      }));
      if (roster.length) {
        const details = { ...(item.details || {}) };
        const next = mergeDeskContacts(details.hotel_contacts, roster);
        if (JSON.stringify(next) !== JSON.stringify(Array.isArray(details.hotel_contacts) ? details.hotel_contacts : [])) {
          details.hotel_contacts = next;
          await admin.from("crm_booking_items").update({ details }).eq("id", item.id);
        }
      }
      const hotelId = leHotelIdFromItem(asItem);
      if (hotelId == null) continue;
      const adding = hotelContactsToAdd({
        existing: (existingByHotel.get(hotelId) || []).map((row) => row.email),
        candidates,
        exclude,
      });
      if (!adding.length) continue;
      const contact = hotelContact(asItem);
      const created = adding.map((person) => ({
        le_hotel_id: hotelId,
        hotel_name: hotelDisplayName(asItem) || null,
        city: contact.city || null,
        country: contact.country || null,
        contact_type: null,
        last_name: person.lastName || null,
        first_name: person.firstName || null,
        email: person.email,
        phone: null,
        source: "thread",
      }));
      const inserted = await admin.from("crm_hotel_contacts").insert(created);
      if (inserted.error) {
        for (const row of created) await admin.from("crm_hotel_contacts").insert(row);
      }
    }
  } catch {
    return;
  }
}

/** Destinataires du brouillon, plus toute personne apparue dans le fil. */
async function addressWithAppearedContacts(
  admin: Admin,
  input: {
    bookingId: string;
    itemId: string;
    subjects: string[];
    mode: "reply" | "followup";
    from?: string;
    originals: string[];
    postedTo: string[];
    postedCc?: string[];
  }
) {
  const [rows, exclude] = await Promise.all([
    loadStoredThreadRows(admin, input.bookingId),
    guestEmails(admin, input.bookingId),
  ]);
  const keys = new Set(input.subjects.map((subject) => hotelMailSubjectKey(subject)).filter(Boolean));
  const parties = partiesFromThreadRows(
    rows.filter((row) => row.booking_item_id === input.itemId && keys.has(row.subject_key || ""))
  );
  const addressed = includeAppearedContacts({
    mode: input.mode,
    from: input.from,
    originals: input.originals,
    parties,
    postedTo: input.postedTo,
    postedCc: input.postedCc,
    exclude,
  });
  const posted = new Set([...input.postedTo, ...(input.postedCc || [])]);
  const to = addressed.to.filter((email) => deliverableAddress(email, exclude, posted));
  const seen = new Set(to);
  const cc = addressed.cc.filter((email) => deliverableAddress(email, exclude, posted) && !seen.has(email));
  await rememberThreadHotelContacts(admin, input.bookingId);
  return { to, cc };
}

async function deliverHotelMail(
  mail: {
    to: string[];
    cc?: string[];
    subject: string;
    text: string;
    attachments: { filename: string; content: Buffer }[];
    /** Le courrier porte un lien carte : jamais en copie de la boîte partagée de l’agence. */
    carriesCardLink?: boolean;
    /** In-Reply-To et References, pour répondre à un message précis. */
    headers?: Record<string, string>;
  },
  mailer?: (payload: HotelDeskMailPayload) => Promise<void>
) {
  const payload = hotelDeskSendPayload(mail);
  if (mailer) {
    await mailer(payload);
    return;
  }
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("L'envoi n'est pas configuré.");
  const resend = new Resend(apiKey);
  const { data, error } = await resend.emails.send({
    from: payload.from,
    to: payload.to,
    cc: payload.cc,
    subject: payload.subject,
    text: payload.text,
    replyTo: payload.replyTo,
    headers: payload.headers,
    attachments: payload.attachments.map((file) => ({ filename: file.filename, content: file.content })),
  });
  if (error) throw new Error("L'envoi du mail a échoué.");
  await rememberSentMail({ subject: mail.subject, resendId: data?.id, source: "hotel-desk" });
}

export async function saveUploadedClientCard(
  admin: Admin,
  bookingId: string,
  itemId: string,
  file: { filename: string; content: Buffer; mime?: string }
) {
  const item = await loadItem(admin, bookingId, itemId);
  return storeClientStayCard(admin, bookingId, item, file);
}

export async function clearClientStayCard(admin: Admin, bookingId: string, itemId: string) {
  const { data } = await admin
    .from("crm_hotel_arrivals")
    .select("id, client_card_path")
    .eq("booking_id", bookingId)
    .eq("booking_item_id", itemId)
    .maybeSingle();
  const row = data as { id: string; client_card_path: string | null } | null;
  const path = row?.client_card_path || "";
  if (path && isSafeCrmPath(path) && isAgencyCardPath(path)) await removeCrmFiles([path]);
  if (row?.id) {
    await admin.from("crm_hotel_arrivals").update({ client_card_path: null, client_card_name: null }).eq("id", row.id);
  }
}

async function storeClientStayCard(
  admin: Admin,
  bookingId: string,
  item: CrmBookingItem,
  file: { filename: string; content: Buffer; mime?: string }
) {
  const mime = clientCardMime(file.filename, file.mime);
  const path = agencyCardObjectPath(bookingId, item.id, mime);
  if (!path) throw new Error("Déposez une photo ou un PDF de la carte.");
  await uploadCrmFile(path, file.content, mime, { upsert: true });
  await removeCrmFiles(agencyCardSiblingPaths(path));
  const name = file.filename.replace(/\d{6,}/g, "").trim().slice(0, 80) || "carte-client";
  const { data } = await admin
    .from("crm_hotel_arrivals")
    .select("id")
    .eq("booking_id", bookingId)
    .eq("booking_item_id", item.id)
    .maybeSingle();
  const arrival = data as { id: string } | null;
  if (arrival?.id) {
    await admin.from("crm_hotel_arrivals").update({ client_card_path: path, client_card_name: name }).eq("id", arrival.id);
  } else {
    await admin.from("crm_hotel_arrivals").insert({
      booking_id: bookingId,
      booking_item_id: item.id,
      channel: hotelDeskChannel(item),
      client_card_path: path,
      client_card_name: name,
    });
  }
  return { name, path };
}

export async function issueHotelCheckinCard(admin: Admin, bookingId: string, itemId: string) {
  const item = await loadItem(admin, bookingId, itemId);
  const card = await ensurePliantCheckinCard(admin, bookingId, item);
  // Lecture éphémère pour les 4 derniers chiffres affichés à l’agence ; rien n’est envoyé.
  const secrets = await readPliantCardSecrets(card.cardId);
  const last4 = cardLast4(secrets.pan);
  if (card.arrivalId && last4.length === 4) {
    await admin.from("crm_hotel_arrivals").update({ card_last4: last4, pliant_card_id: card.cardId }).eq("id", card.arrivalId);
  }
  return { last4, holder: await stayHolder(admin, bookingId) };
}

async function identityFiles(admin: Admin, bookingId: string, ids: string[] | null) {
  const { data: booking } = await admin.from("crm_bookings").select("customer_id").eq("id", bookingId).maybeSingle();
  const customerId = (booking as { customer_id?: string } | null)?.customer_id || "";
  if (!customerId) return [];
  const [{ data: travelers }, { data: documents }, { data: customer }] = await Promise.all([
    admin.from("crm_booking_travelers").select("*").eq("booking_id", bookingId),
    admin.from("crm_travel_documents").select("*").eq("customer_id", customerId),
    admin.from("crm_customers").select("first_name, last_name").eq("id", customerId).maybeSingle(),
  ]);
  const holder = customer as { first_name?: string | null; last_name?: string | null } | null;
  const party = precheckParty((travelers || []) as CrmBookingTraveler[], (documents || []) as CrmTravelDocument[], {
    first_name: holder?.first_name || "",
    last_name: holder?.last_name || "",
  });
  const chosen = ids ? selectedPrecheckPieces(party, ids) : party.flatMap((traveler) => traveler.pieces.map((piece) => ({ ...piece, traveler: traveler.name })));
  const attachments: { filename: string; content: Buffer }[] = [];
  for (const file of chosen) {
    try {
      const downloaded = await downloadCrmFile(file.path);
      const ext = (file.fileName.split(".").pop() || "pdf").replace(/[^\w]/g, "").slice(0, 4) || "pdf";
      attachments.push({
        filename: `${file.traveler} ${file.label}.${ext}`.replace(/[^\w.\- ]+/g, "").slice(0, 80),
        content: Buffer.from(downloaded.bytes),
      });
    } catch {
      attachments.push(...[]);
    }
  }
  return attachments;
}

function storedCardChoice(kind: HotelDeskKind, choice: "pliant" | "client" | null) {
  if (kind === "precheckin" || kind === "payment_link") return choice === "pliant" ? ("pliant" as const) : null;
  return null;
}

async function rememberPrecheckGuarantee(admin: Admin, itemId: string, on: boolean) {
  const { data: item } = await admin.from("crm_booking_items").select("id, details").eq("id", itemId).maybeSingle();
  if (!item?.id) return;
  const details = { ...((item.details || {}) as Record<string, unknown>) };
  if (details[PRECHECK_GUARANTEE_KEY] === on) return;
  details[PRECHECK_GUARANTEE_KEY] = on;
  await admin.from("crm_booking_items").update({ details }).eq("id", item.id);
}

async function stayPliantCardId(admin: Admin, bookingId: string, itemId: string) {
  const { data } = await admin
    .from("crm_hotel_arrivals")
    .select("pliant_card_id, card_closed_at")
    .eq("booking_id", bookingId)
    .eq("booking_item_id", itemId)
    .maybeSingle();
  const row = data as { pliant_card_id: string | null; card_closed_at: string | null } | null;
  if (!row?.pliant_card_id || row.card_closed_at) return null;
  return row.pliant_card_id;
}

/** Carte Pliant de cet hôtel. Sans carte, une carte au nom de l’hôtel. Pas de carte partagée. */
async function ensurePliantCheckinCard(admin: Admin, bookingId: string, item: CrmBookingItem) {
  const { data } = await admin
    .from("crm_hotel_arrivals")
    .select("id, pliant_card_id")
    .eq("booking_id", bookingId)
    .eq("booking_item_id", item.id)
    .maybeSingle();
  const arrival = data as { id: string; pliant_card_id: string | null } | null;
  let cardId = arrival?.pliant_card_id || "";
  if (!cardId) {
    if (!pliantConfigured()) throw new Error("Pliant n'est pas branché.");
    const { data: booking } = await admin.from("crm_bookings").select("customer_id, reference").eq("id", bookingId).maybeSingle();
    const customerId = (booking as { customer_id?: string } | null)?.customer_id || "";
    const [{ data: travelers }, { data: customer }] = await Promise.all([
      admin.from("crm_booking_travelers").select("*").eq("booking_id", bookingId),
      customerId
        ? admin.from("crm_customers").select("first_name, last_name").eq("id", customerId).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const account = customer as { first_name: string; last_name: string } | null;
    const guest = principalGuest({
      travelers: (travelers || []) as CrmBookingTraveler[],
      holder: account,
    });
    const name = pliantCardNomination({ firstName: guest.firstName, lastName: guest.lastName });
    const caption = pliantCardCaption({
      client: (account?.last_name || "").trim() || guest.lastName,
      place: hotelDisplayName(item),
      reference: (booking as { reference?: string | null } | null)?.reference || null,
    });
    const today = parisIsoDate(new Date());
    const window = bookingCardValidity(today, (item.end_at || item.start_at || today).slice(0, 10));
    const money = { value: CHECKIN_CARD_CENTS, currency: CHECKIN_CARD_CURRENCY };
    const issued = await issuePliantCard(process.env.PLIANT_CARDHOLDER_ID || "", {
      organizationId: process.env.PLIANT_ORGANIZATION_ID || "",
      cardConfig: PLIANT_SINGLE_USE,
      label: caption?.label || name.label,
      purpose: caption?.purpose || name.label,
      customFirstName: name.customFirstName,
      customLastName: name.customLastName,
      limit: money,
      transactionLimit: money,
      limitRenewFrequency: "TOTAL",
      validFrom: window.validFrom,
      validTo: window.validTo,
      validTimezone: "Europe/Paris",
    });
    if (!issued.cardId) throw new Error("Pliant n'a pas créé la carte.");
    cardId = issued.cardId;
    if (arrival?.id) {
      await admin.from("crm_hotel_arrivals").update({ pliant_card_id: cardId, card_limit_cents: CHECKIN_CARD_CENTS }).eq("id", arrival.id);
    } else {
      await admin.from("crm_hotel_arrivals").insert({
        booking_id: bookingId,
        booking_item_id: item.id,
        channel: hotelDeskChannel(item),
        pliant_card_id: cardId,
        card_limit_cents: CHECKIN_CARD_CENTS,
      });
    }
  }
  if (cardId && arrival?.id && arrival.pliant_card_id !== cardId) {
    await admin.from("crm_hotel_arrivals").update({ pliant_card_id: cardId }).eq("id", arrival.id);
  }
  return { cardId, arrivalId: arrival?.id || null };
}

async function stayHolder(admin: Admin, bookingId: string) {
  const { data: travelers } = await admin.from("crm_booking_travelers").select("*").eq("booking_id", bookingId);
  const guest = principalGuest({ travelers: (travelers || []) as CrmBookingTraveler[] });
  return `${guest.firstName} ${guest.lastName}`.trim();
}
