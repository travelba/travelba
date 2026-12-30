import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/admin";
import { dbErrorMessage, type DbErrorLike } from "@/lib/crm/db-error";
import {
  nextBookingReference,
  syncBookingLedger,
  syncBookingTitleFromSteps,
  syncBookingTotalFromItems,
} from "@/lib/crm/bookings";
import { resolveBillingCustomerId } from "@/lib/crm/company-role";
import { defaultPayer } from "@/lib/crm/payer";
import { documentKindFromType, isGenericMime, resolveStoredMime } from "@/lib/crm/file-mime";
import { documentVisibleOnDeposit } from "@/lib/crm/ticket-document-visibility";
import {
  copyCrmFile,
  downloadCrmFile,
  listCrmFiles,
  removeCrmFiles,
  safeFileName,
  uploadCrmFile,
} from "@/lib/crm/files";
import { emptyToNull } from "@/lib/crm/identity";
import { dossierTitleFromImport } from "@/lib/crm/ingest-title";
import { routeMailExtract, type ImportTask } from "@/lib/crm/import-routing";
import { importTitleGuard, TITLE_REVIEW_MARK } from "@/lib/crm/import-title";
import { bookingCurrencyFromReview } from "@/lib/crm/stay-currency";
import { supersedeUpdate } from "@/lib/crm/item-succession";
import { persistLeAnomalies } from "@/lib/crm/le-anomalies";
import { reconcileLeMailToApi } from "@/lib/crm/le-mail-reconcile";
import { leSellingIsSet } from "@/lib/crm/le-hotel-price";
import { parseMoney } from "@/lib/crm/money";
import { extractBookingFromFiles } from "@/lib/crm/ingest-file";
import {
  bookingExtractSchema,
  aiGatewayConfigured,
  bookingNotesFromImport,
  bookingStatusFromExtract,
  isCancellationExtract,
  keepAgentPrices,
  normalizeHotelExtractItem,
  sellingTotalFromExtract,
  MAX_INGEST_BYTES,
  MAX_INGEST_FILES,
  type BookingExtract,
  type IngestStagedFile,
} from "@/lib/crm/ingest-types";
import { assertStaffIngestPath, ingestBatchPrefix } from "@/lib/crm/ingest-storage";
import { sortItemsByOrder } from "@/lib/crm/carnet";
import { normalizeCardForWrite } from "@/lib/crm/card-fields-write";
import {
  IMPORT_AGENCY_NOTE,
  IMPORT_DOCUMENTS_NOTE,
  IMPORT_QUOTE_NOTE,
} from "@/lib/crm/email-detach";
import {
  activeCardDateRange,
  cancellationApplyPlan,
  cardStaysShown,
  hollowHotelCard,
  replacementPlan,
  stayDatesFromExtract,
} from "@/lib/crm/item-lifecycle";
import {
  findBlankStep,
  findHotelBookingCard,
  findHotelExactStay,
  findMatchingItem,
  findFlightPnrConflict,
  flightPnrsConflict,
  hotelMatchKeepsStay,
  isServiceKind,
  keptHotelStayFields,
  markImportedSellingTotal,
  mergeFilledDetails,
  mergeFlightPassengers,
  preserveManualTicketCount,
} from "@/lib/crm/item-match";
import { planTicketOnExistingCard } from "@/lib/crm/flight-ticket";
import { resyncAccueilVip } from "@/lib/crm/accueil-vip-sync";
import { persistBookingCardOrder } from "@/lib/crm/item-order";
import { inferAirlineIata } from "@/lib/crm/brand-marks";
import {
  BookingIssuesError,
  collectExtractIssues,
  issuesSummary,
  zodIssuesToBookingIssues,
} from "@/lib/crm/booking-issues";
import { planTravelerInsert, printedStayTravelers, type StayTravelerRow } from "@/lib/crm/document-passengers";
import {
  alignTicketParty,
  applyRoomGuestLabels,
  attachTravelerToHousehold,
  householdMembers,
} from "@/lib/crm/household";
import { detailsAfterMailReview } from "@/lib/crm/confirmed-reading";
import { snapshotReview } from "@/lib/crm/review-doubt";
import { isPlaceholderTraveler } from "@/lib/crm/person-match";
import { reconcileCustomerParty } from "@/lib/crm/reconcile-party";
import { foldLetters } from "@/lib/crm/text";
import {
  countsAsCarnetCard,
  isActiveItem,
  INGEST_ITEM_KINDS,
  type BookingItemKind,
  type BookingStatus,
  type CrmBooking,
  type CrmBookingItem,
  type CrmCompanion,
  type CrmCustomer,
} from "@/lib/crm/types";

export { bookingExtractSchema, aiGatewayConfigured, type BookingExtract };
export { extractBookingFromFiles };
export { MAX_INGEST_BYTES, MAX_INGEST_FILES };

/** Tâches À faire et garde du titre, seulement après un import mail. Les notes client ne bougent pas. */
async function finishMailImport(
  admin: SupabaseClient,
  bookingId: string,
  tasks: ImportTask[],
  emailIngestId: string
) {
  if (tasks.length) {
    const { error } = await admin.from("crm_booking_tasks").insert(
      tasks.map((task) => ({
        booking_id: bookingId,
        kind: task.kind,
        title: task.title.slice(0, 180),
        email_ingest_id: emailIngestId,
      }))
    );
    if (error) console.error("[import] tâche non enregistrée");
  }
  const { data: booking } = await admin
    .from("crm_bookings")
    .select("title, destination, notes_internal")
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) return;
  const { data: items } = await admin
    .from("crm_booking_items")
    .select("kind, title, start_at, end_at, details, lifecycle")
    .eq("booking_id", bookingId);
  const guarded = importTitleGuard({
    title: typeof booking.title === "string" ? booking.title : "",
    destination: typeof booking.destination === "string" ? booking.destination : "",
    items: items || [],
  });
  const patch: Record<string, unknown> = {};
  const currentTitle = (typeof booking.title === "string" ? booking.title : "").trim();
  if (guarded.title && guarded.title !== currentTitle) patch.title = guarded.title;
  const notes = typeof booking.notes_internal === "string" ? booking.notes_internal : "";
  if (guarded.review && !notes.includes(TITLE_REVIEW_MARK)) {
    patch.notes_internal = notes ? `${notes}\n${TITLE_REVIEW_MARK}.` : `${TITLE_REVIEW_MARK}.`;
  }
  if (Object.keys(patch).length) {
    await admin.from("crm_bookings").update(patch).eq("id", bookingId);
  }
}

export function collectIngestFiles(form: FormData) {
  const files: File[] = [];
  for (const key of ["files", "file"]) {
    for (const value of form.getAll(key)) {
      if (value instanceof File && value.size > 0) files.push(value);
    }
  }
  return files;
}

export function collectStagedFiles(form: FormData): IngestStagedFile[] {
  const raw = form.get("staged");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((row) => ({
        path: String(row?.path || ""),
        name: String(row?.name || ""),
        type: row?.type ? String(row.type) : null,
      }))
      .filter((row) => row.path && row.name);
  } catch {
    throw new Error("Fichiers joints invalides");
  }
}

export async function cleanupIngestBatch(staffUserId: string, batchId: string) {
  try {
    const prefix = ingestBatchPrefix(staffUserId, batchId);
    const paths = await listCrmFiles(prefix);
    await removeCrmFiles(paths);
  } catch (err) {
    console.error("[ingest-tmp] cleanup", err instanceof Error ? err.message : err);
  }
}

export function matchCustomerId(
  customers: Pick<CrmCustomer, "id" | "email" | "first_name" | "last_name">[],
  extract: BookingExtract
) {
  const email = extract.customer_email?.trim().toLowerCase();
  if (email) {
    const hit = customers.find((c) => (c.email || "").toLowerCase() === email);
    if (hit) return hit.id;
  }
  const last = foldLetters(extract.customer_last_name);
  const first = foldLetters(extract.customer_first_name);
  if (!last) return null;
  const hits = customers.filter((c) => {
    if (foldLetters(c.last_name) !== last) return false;
    if (!first) return true;
    const cf = foldLetters(c.first_name);
    return cf === first || cf.startsWith(first) || first.startsWith(cf);
  });
  return hits.length === 1 ? hits[0].id : null;
}

const FORBIDDEN_DETAIL_KEY =
  /cancel|annul|franchise|cgv|net_rate|net_price|penalit/i;

function cleanDetails(details: BookingExtract["items"][number]["details"] | undefined) {
  const raw = details || {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (FORBIDDEN_DETAIL_KEY.test(key)) continue;
    if (value == null || value === "") continue;
    if (typeof value === "boolean") {
      out[key] = value;
      continue;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
      continue;
    }
    if (Array.isArray(value)) {
      const cleaned = value
        .map((entry) => {
          if (entry && typeof entry === "object") {
            const rec: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(entry as Record<string, unknown>)) {
              if (k === "party_keys" && Array.isArray(v)) {
                const keys = v.map((key) => String(key || "")).filter(Boolean);
                if (keys.length) rec.party_keys = keys;
                continue;
              }
              const text = emptyToNull(v);
              if (text) rec[k] = text;
            }
            return Object.keys(rec).length ? rec : null;
          }
          return emptyToNull(entry);
        })
        .filter(Boolean);
      if (cleaned.length) out[key] = cleaned;
      continue;
    }
    const text = emptyToNull(value);
    if (text) out[key] = text;
  }
  return out;
}

function itemKind(value: string | null | undefined): BookingItemKind {
  return (INGEST_ITEM_KINDS as readonly string[]).includes(value || "")
    ? (value as BookingItemKind)
    : "fee";
}

type UploadedDoc = { id: string; file_name: string | null };

async function insertBookingDoc(
  supabase: SupabaseClient,
  bookingId: string,
  opts: {
    name: string;
    mime: string;
    storagePath: string;
    visibleToClient: boolean;
  }
): Promise<UploadedDoc> {
  const mime = resolveStoredMime(opts.mime, opts.name, opts.storagePath);
  const kind = documentKindFromType(opts.name, mime) === "pdf" ? "pdf" : "image";
  const { data, error } = await supabase
    .from("crm_booking_documents")
    .insert({
      booking_id: bookingId,
      kind,
      file_name: opts.name,
      mime_type: mime,
      storage_path: opts.storagePath,
      visible_to_client: documentVisibleOnDeposit({
        kind,
        fileName: opts.name,
        requested: opts.visibleToClient ? true : undefined,
      }),
    })
    .select("id, file_name")
    .single();
  if (error) throw dbFailure(error, "Pièce jointe non enregistrée.");
  return { id: data.id, file_name: data.file_name };
}

async function attachBookingFiles(
  bookingId: string,
  staged: IngestStagedFile[],
  files: File[],
  visibleToClient: boolean,
  supabase: SupabaseClient,
  staffUserId?: string
): Promise<UploadedDoc[]> {
  const uploaded: UploadedDoc[] = [];
  for (const file of staged) {
    if (staffUserId) assertStaffIngestPath(file.path, staffUserId);
    const mime = resolveStoredMime(file.type, file.name);
    const dest = `bookings/${bookingId}/${Date.now()}-${safeFileName(file.name)}`;
    if (isGenericMime(file.type)) {
      const downloaded = await downloadCrmFile(file.path);
      await uploadCrmFile(dest, Buffer.from(downloaded.bytes), mime);
    } else {
      await copyCrmFile(file.path, dest);
    }
    uploaded.push(
      await insertBookingDoc(supabase, bookingId, {
        name: file.name,
        mime,
        storagePath: dest,
        visibleToClient,
      })
    );
  }
  for (const file of files) {
    const bytes = Buffer.from(await file.arrayBuffer());
    const mime = resolveStoredMime(file.type, file.name);
    const path = `bookings/${bookingId}/${Date.now()}-${safeFileName(file.name)}`;
    await uploadCrmFile(path, bytes, mime);
    uploaded.push(
      await insertBookingDoc(supabase, bookingId, {
        name: file.name,
        mime,
        storagePath: path,
        visibleToClient,
      })
    );
  }
  return uploaded;
}

function sourceDocId(
  details: Record<string, unknown>,
  docs: UploadedDoc[]
): string | null {
  const name = emptyToNull(details.source_file_name);
  if (!name) return docs[0]?.id || null;
  const hit = docs.find(
    (doc) => (doc.file_name || "").toLowerCase() === name.toLowerCase()
  );
  return hit?.id || docs[0]?.id || null;
}

async function upsertItemsAndTravelers(
  supabase: SupabaseClient,
  bookingId: string,
  extract: BookingExtract,
  customer: CrmCustomer,
  companions: CrmCompanion[],
  existingTravelers: StayTravelerRow[],
  existingItems: CrmBookingItem[],
  docs: UploadedDoc[],
  emailIngestId?: string,
  opts?: {
    keepSellingPrice?: boolean;
    replacements?: { itemId: string; kind: string; amount: number | null; includeInLedger: boolean }[];
    /** Rattachement automatique : seuls ces voyageurs sont créés. Tableau vide : personne. */
    recordTravelers?: { first_name?: string | null; last_name?: string | null }[];
    /** Ne pas écrire `visible_to_client`. Une carte nouvelle reste masquée. */
    freezeClientVisibility?: boolean;
    /** Little Emperors : remplir un prix de vente vide, ou l’écraser si `force`. */
    leSelling?: "fill" | "force";
  }
) {
  const remaining = [...existingItems];
  const createdIds: string[] = [];
  let sort = existingItems.reduce((max, row) => Math.max(max, row.sort_order || 0), -1) + 1;
  const ordered = sortItemsByOrder(extract.items || []);
  let saved = 0;
  let lastError = "";
  const consumedReplacements = new Set<string>();

  for (const raw of ordered) {
    const prepared = raw.kind === "hotel" ? normalizeHotelExtractItem(raw) : raw;
    const item = {
      ...prepared,
      details: normalizeCardForWrite(prepared.kind, (prepared.details || {}) as Record<string, unknown>, {
        confirmation_ref: prepared.confirmation_ref,
        supplier: prepared.supplier,
      }),
    };
    const title = String(item.title || "").trim();
    if (!title) continue;
    // Même hôtel repris sans numéro ni dates : on ne crée pas une seconde carte,
    // et on ne retire pas un autre hôtel du séjour.
    if (opts?.keepSellingPrice && hollowHotelCard(item)) continue;
    const kind = itemKind(item.kind);
    if (kind === "hotel" && emailIngestId) {
      const leMail = reconcileLeMailToApi(remaining, {
        kind,
        title,
        supplier: emptyToNull(item.supplier),
        confirmation_ref: emptyToNull(item.confirmation_ref),
        start_at: emptyToNull(item.start_at),
        end_at: emptyToNull(item.end_at),
        amount: item.amount,
        details: cleanDetails(item.details),
        document_status: extract.document_status,
      });
      if (leMail.kind === "rattacher") {
        consumedReplacements.add(leMail.carte_id);
        const card = remaining.find((row) => row.id === leMail.carte_id);
        if (leMail.anomalies.length && card) {
          const nextDetails = await persistLeAnomalies(
            supabase,
            leMail.carte_id,
            card.details as Record<string, unknown> | null,
            leMail.anomalies,
            emailIngestId
          );
          card.details = nextDetails;
        }
        const docId = sourceDocId(cleanDetails(item.details), docs);
        if (docId) {
          await supabase.from("crm_booking_documents").update({ booking_item_id: leMail.carte_id }).eq("id", docId).eq("booking_id", bookingId);
        }
        saved += 1;
        continue;
      }
    }
    const details = cleanDetails(item.details);
    if (item.confirmation_ref && !details.pnr) details.pnr = item.confirmation_ref;
    if (kind === "flight") {
      const iata = inferAirlineIata({
        airline: typeof details.airline === "string" ? details.airline : null,
        airline_iata: typeof details.airline_iata === "string" ? details.airline_iata : null,
        flight_number: typeof details.flight_number === "string" ? details.flight_number : null,
      });
      if (iata) details.airline_iata = iata;
      const named = (extract.travelers || []).filter(
        (row) =>
          (row.first_name || row.last_name) &&
          !isPlaceholderTraveler(row.first_name, row.last_name)
      );
      if (named.length && !Array.isArray(details.passengers)) {
        details.passengers = named.map((row) => ({
          first_name: row.first_name,
          last_name: row.last_name,
        }));
      }
      if (Array.isArray(details.passengers)) {
        const aligned = alignTicketParty(
          details.passengers as { first_name?: string | null; last_name?: string | null }[],
          customer,
          companions
        );
        details.passengers = aligned.passengers;
        if (aligned.party_keys.length) details.party_keys = aligned.party_keys;
      }
    }
    if (kind === "hotel" && Array.isArray(details.rooms)) {
      details.rooms = applyRoomGuestLabels(
        details.rooms as { guests?: string; party_keys?: string[] }[],
        householdMembers(customer, companions)
      );
    }
    const pool = opts?.keepSellingPrice ? remaining.filter((row) => isActiveItem(row)) : remaining;
    const probe = {
      kind,
      confirmation_ref: emptyToNull(item.confirmation_ref),
      start_at: emptyToNull(item.start_at),
      end_at: emptyToNull(item.end_at),
      title,
      details,
    };
    let match = findMatchingItem(pool, probe);
    if (!match && kind === "flight") {
      match = findFlightPnrConflict(pool, probe);
    }
    const pnrConflict = Boolean(match && kind === "flight" && flightPnrsConflict(match, probe));
    const revisedParty = kind === "flight" && details.passengers_revised === true;
    if (kind === "flight" && match && !revisedParty && !pnrConflict) {
      const passengers = mergeFlightPassengers(match.details, details);
      if (passengers.length) {
        details.passengers = passengers;
      }
    } else if (pnrConflict && match) {
      const kept = mergeFlightPassengers(match.details, { passengers: [] }, false);
      if (kept.length) {
        details.passengers = kept;
      }
    }
    if (kind === "flight" || kind === "rail") {
      const existingDetails =
        match?.details && typeof match.details === "object" && !Array.isArray(match.details)
          ? (match.details as Record<string, unknown>)
          : null;
      if (emailIngestId || opts?.keepSellingPrice) {
        preserveManualTicketCount(details, existingDetails);
      } else if (match) {
        preserveManualTicketCount(details, {
          ticket_count: details.ticket_count ?? existingDetails?.ticket_count,
        });
      }
    }
    let sameBooking = Boolean(match && hotelMatchKeepsStay(match, probe));
    if (!match) {
      match = findHotelExactStay(pool, probe);
      if (match) sameBooking = true;
    }
    if (!match && opts?.keepSellingPrice) {
      match = findHotelBookingCard(pool, probe);
      sameBooking = Boolean(match);
    }
    if (!match && opts?.keepSellingPrice) {
      match = findBlankStep(pool, probe);
      sameBooking = Boolean(match);
    }
    let confirmationRef = emptyToNull(item.confirmation_ref);
    let flightDetails: Record<string, unknown> | null = null;
    if (kind === "flight" && match) {
      const planned = planTicketOnExistingCard(match, { ...probe, details });
      confirmationRef = planned.confirmationRef;
      flightDetails = planned.details;
    }
    if (match && isServiceKind(kind) && !confirmationRef) {
      confirmationRef = emptyToNull(match.confirmation_ref);
    }
    const incomingAmount = parseMoney(item.amount);
    const currentAmount = match ? parseMoney(match.amount) : null;
    const currentDetails =
      match?.details && typeof match.details === "object" && !Array.isArray(match.details)
        ? (match.details as Record<string, unknown>)
        : null;
    const sellingLocked =
      opts?.leSelling !== "force" &&
      leSellingIsSet({ amount: currentAmount, details: currentDetails });
    if (opts?.leSelling && sellingLocked) {
      delete details.document_amount;
      delete details.document_currency;
    }
    const serviceDetails =
      match && isServiceKind(kind)
        ? mergeFilledDetails(
            match.details && typeof match.details === "object" && !Array.isArray(match.details)
              ? (match.details as Record<string, unknown>)
              : null,
            details
          )
        : details;
    const replacing =
      !match && opts?.replacements
        ? opts.replacements.find((row) => row.kind === kind && !consumedReplacements.has(row.itemId))
        : undefined;
    if (replacing) consumedReplacements.add(replacing.itemId);
    const amount =
      opts?.leSelling === "force"
        ? incomingAmount
        : opts?.leSelling === "fill"
          ? sellingLocked
            ? currentAmount
            : incomingAmount
          : opts?.keepSellingPrice
            ? match
              ? currentAmount
              : replacing
                ? parseMoney(replacing.amount)
                : incomingAmount === 0
                  ? 0
                  : null
            : incomingAmount != null
              ? incomingAmount
              : currentAmount;
    const kept = sameBooking && match ? keptHotelStayFields(match, {
      title,
      confirmation_ref: emptyToNull(item.confirmation_ref),
      supplier: emptyToNull(item.supplier),
      start_at: emptyToNull(item.start_at),
      end_at: emptyToNull(item.end_at),
      details,
    }) : null;
    const fromMail = Boolean(emailIngestId) && !match;
    const mailCard = {
      kind,
      title,
      confirmation_ref: emptyToNull(item.confirmation_ref),
      start_at: emptyToNull(item.start_at),
      end_at: emptyToNull(item.end_at),
      details: serviceDetails,
    };
    const mailDetails = fromMail ? detailsAfterMailReview(mailCard) : serviceDetails;
    const freeze = Boolean(opts?.freezeClientVisibility);
    const visible = freeze ? (match ? null : false) : fromMail ? false : cardStaysShown(match, Boolean(opts?.keepSellingPrice));
    const reviewedDetails = {
      ...(snapshotReview({
        kind,
        title: kept?.title || title,
        start_at: kept?.start_at || emptyToNull(item.start_at),
        end_at: kept?.end_at || emptyToNull(item.end_at),
        confirmation_ref: kept ? kept.confirmation_ref : confirmationRef,
        details: kept?.details || flightDetails || mailDetails,
      }).details || {}),
    };
    if (reviewedDetails && (kind === "flight" || kind === "rail")) {
      const existingDetails =
        match?.details && typeof match.details === "object" && !Array.isArray(match.details)
          ? (match.details as Record<string, unknown>)
          : null;
      if (emailIngestId || opts?.keepSellingPrice) {
        preserveManualTicketCount(reviewedDetails, existingDetails);
      } else if (match) {
        preserveManualTicketCount(reviewedDetails, {
          ticket_count: reviewedDetails.ticket_count ?? existingDetails?.ticket_count,
        });
      }
      markImportedSellingTotal(kind, reviewedDetails, amount);
    }
    const payload = {
      kind,
      title: kept?.title || title,
      supplier: kept
        ? kept.supplier
        : emptyToNull(item.supplier) || (match && isServiceKind(kind) ? emptyToNull(match.supplier) : null),
      confirmation_ref: kept ? kept.confirmation_ref : confirmationRef,
      start_at: kept
        ? kept.start_at
        : emptyToNull(item.start_at) || (match && isServiceKind(kind) ? emptyToNull(match.start_at) : null),
      end_at: kept
        ? kept.end_at
        : emptyToNull(item.end_at) || (match && isServiceKind(kind) ? emptyToNull(match.end_at) : null),
      amount,
      details: reviewedDetails,
      ...(visible === null ? {} : { visible_to_client: visible }),
      source_document_id: sourceDocId(details, docs),
      ...(replacing
        ? { include_in_ledger: replacing.includeInLedger }
        : typeof item.include_in_ledger === "boolean"
          ? { include_in_ledger: item.include_in_ledger }
          : {}),
    };
    try {
      if (match) {
        const { error } = await supabase
          .from("crm_booking_items")
          .update(payload)
          .eq("id", match.id);
        if (error) throw dbFailure(error, "Carte non mise à jour.");
        Object.assign(match, payload);
        if (payload.source_document_id) {
          await supabase
            .from("crm_booking_documents")
            .update({ booking_item_id: match.id })
            .eq("id", payload.source_document_id)
            .eq("booking_id", bookingId);
        }
      } else {
        const insertedDetails = {
          ...(emailIngestId ? { ...mailDetails, email_ingest_id: emailIngestId } : mailDetails),
        };
        if (kind === "flight" || kind === "rail") {
          if (emailIngestId || opts?.keepSellingPrice) preserveManualTicketCount(insertedDetails, null);
          markImportedSellingTotal(kind, insertedDetails, amount);
        }
        const { insertItemRow } = await import("@/lib/crm/booking-item-write");
        const { data: inserted, error } = await insertItemRow(supabase, {
          booking_id: bookingId,
          sort_order: sort++,
          ...payload,
          details: insertedDetails,
          ...(replacing ? { remplacement: true } : {}),
        });
        if (error) throw dbFailure(error, "Carte non enregistrée.");
        if (inserted?.id) {
          createdIds.push(inserted.id);
          if (kind === "hotel") {
            try {
              const { scheduleHotelWebEnrichment } = await import("@/lib/crm/hotel-web-schedule");
              scheduleHotelWebEnrichment(String(inserted.id));
            } catch (scheduleError) {
              console.warn("[hotel-web]", scheduleError instanceof Error ? scheduleError.message : "planification");
            }
          }
          const succession = supersedeUpdate(String(inserted.id), replacing?.itemId);
          if (replacing && succession) {
            const { error: retireError } = await supabase
              .from("crm_booking_items")
              .update({
                ...succession,
                ...(freeze ? {} : { visible_to_client: false }),
                include_in_ledger: false,
              })
              .eq("id", replacing.itemId)
              .eq("booking_id", bookingId);
            if (retireError) throw dbFailure(retireError, "Ancienne carte non archivée.");
            const retired = remaining.find((row) => row.id === replacing.itemId);
            if (retired) {
              retired.lifecycle = "superseded";
              retired.include_in_ledger = false;
              if (!freeze) retired.visible_to_client = false;
            }
          }
          remaining.push({
            id: inserted.id,
            booking_id: bookingId,
            sort_order: sort - 1,
            created_at: "",
            updated_at: "",
            ...payload,
            details: insertedDetails,
          } as CrmBookingItem);
          if (payload.source_document_id) {
            await supabase
              .from("crm_booking_documents")
              .update({ booking_item_id: inserted.id })
              .eq("id", payload.source_document_id)
              .eq("booking_id", bookingId);
          }
        }
      }
      saved += 1;
    } catch (err) {
      lastError = err instanceof Error ? err.message : "Carte ignorée";
    }
  }

  if (!saved && lastError) throw new Error(lastError);

  const printed = printedStayTravelers(extract);
  const incoming = opts?.recordTravelers ?? (printed.length ? printed : extract.travelers || []);
  const skipPlaceholders =
    incoming.some((traveler) => {
      const first = emptyToNull(traveler.first_name);
      const last = emptyToNull(traveler.last_name);
      return Boolean(first || last) && !isPlaceholderTraveler(first, last);
    }) ||
    existingTravelers.some(
      (traveler) =>
        Boolean(traveler.first_name || traveler.last_name) &&
        !isPlaceholderTraveler(traveler.first_name, traveler.last_name)
    );

  for (const traveler of incoming) {
    const linked = attachTravelerToHousehold(traveler, customer, companions);
    const first = emptyToNull(linked.first_name);
    const last = emptyToNull(linked.last_name);
    if (!first && !last) continue;
    if (skipPlaceholders && isPlaceholderTraveler(first, last)) continue;
    const companion =
      linked.companion_id ? companions.find((row) => row.id === linked.companion_id) : null;
    const slot: StayTravelerRow = {
      first_name: first || companion?.first_name || null,
      last_name: last || companion?.last_name || null,
      companion_id: companion?.id || null,
      is_account_holder: Boolean(linked.is_account_holder),
    };
    const plan = planTravelerInsert(existingTravelers, slot);
    if (plan.action === "skip") continue;
    if (plan.action === "reuse") {
      const { error } = await supabase
        .from("crm_booking_travelers")
        .update({ first_name: plan.first_name, last_name: plan.last_name })
        .eq("id", plan.id)
        .eq("booking_id", bookingId);
      if (error) throw dbFailure(error, "Voyageur non enregistré.");
      const row = existingTravelers.find((item) => item.id === plan.id);
      if (row) {
        row.first_name = plan.first_name;
        row.last_name = plan.last_name;
      }
      continue;
    }
    const { data: inserted, error } = await supabase
      .from("crm_booking_travelers")
      .insert({
        booking_id: bookingId,
        companion_id: slot.companion_id,
        is_account_holder: slot.is_account_holder,
        first_name: slot.first_name,
        last_name: slot.last_name,
      })
      .select("id")
      .single();
    if (error) throw dbFailure(error, "Voyageur non enregistré.");
    existingTravelers.push({ ...slot, id: inserted?.id });
  }

  await reconcileCustomerParty(customer.id, supabase);
  if (saved) {
    try {
      await persistBookingCardOrder(supabase, bookingId, { createdIds });
      await resyncAccueilVip(supabase, bookingId);
    } catch (error) {
      throw dbFailure(error as { message?: string; code?: string }, "Ordre des cartes non enregistré.");
    }
  }
}

export async function persistNewBookingFromExtract(opts: {
  customerId: string;
  extract: BookingExtract;
  files?: File[];
  staged?: IngestStagedFile[];
  staffUserId?: string;
  batchId?: string;
  status: BookingStatus;
  visibleToClient: boolean;
  /** Client authentifié de l’agent : la RPC de référence tourne sous son rôle (crm_private). */
  referenceClient?: SupabaseClient;
  /** Mail source : tamponné sur les cartes créées, pour pouvoir les remettre dans la file. */
  emailIngestId?: string;
}) {
  const visibleToClient = opts.emailIngestId ? false : opts.visibleToClient;
  const admin = createServiceClient();
  const [{ data: customer }, { data: companions }] = await Promise.all([
    admin.from("crm_customers").select("*").eq("id", opts.customerId).maybeSingle(),
    admin.from("crm_travel_companions").select("*").eq("customer_id", opts.customerId),
  ]);
  if (!customer) {
    throw new BookingIssuesError("Client introuvable", [
      { field: "customer_id", message: "Client introuvable." },
    ]);
  }
  if (isCancellationExtract(opts.extract)) {
    throw new BookingIssuesError("Annulation : rattachez à un voyage existant.", [
      {
        field: "document_status",
        message: "Annulation : ne créez pas un nouveau dossier.",
      },
    ]);
  }
  const persistIssues = collectExtractIssues(opts.extract, {
    customerId: opts.customerId,
    requireCustomer: true,
  });
  if (persistIssues.length) throw new BookingIssuesError(issuesSummary(persistIssues), persistIssues);
  const reference = await nextBookingReference(opts.referenceClient ?? admin);
  const walletId = resolveBillingCustomerId(customer as CrmCustomer);
  const { data: companyRows } = await admin
    .from("crm_billing_companies")
    .select("id, sort_order")
    .eq("customer_id", walletId)
    .order("sort_order");
  const payer = defaultPayer((companyRows || []) as { id: string; sort_order: number }[]);
  const routed = opts.emailIngestId ? routeMailExtract(opts.extract) : { extract: opts.extract, tasks: [] as ImportTask[] };
  const extract = routed.extract;
  const stayDates = stayDatesFromExtract(extract);
  const title = dossierTitleFromImport(extract);
  const totalAmount = sellingTotalFromExtract(extract);
  const extracted = bookingStatusFromExtract(extract, opts.status);
  // Une confirmation PDF, un devis ou Little Emperors ne publient pas le dossier.
  // Visible reste le geste Montrer au client, ou publier_carnet.
  // Un mail ne rend jamais le séjour Visible.
  const status = visibleToClient
    ? extracted === "cancelled"
      ? "cancelled"
      : "confirmed"
    : extracted === "cancelled"
      ? "cancelled"
      : "draft";
  const notes = bookingNotesFromImport(
    extract,
    extract.document_status === "quote"
      ? IMPORT_QUOTE_NOTE
      : opts.staged?.length || opts.files?.length
        ? IMPORT_DOCUMENTS_NOTE
        : IMPORT_AGENCY_NOTE
  );
  const { data, error } = await admin
    .from("crm_bookings")
    .insert({
      customer_id: opts.customerId,
      billing_customer_id: walletId,
      billing_company_id: payer.billing_company_id,
      payer_kind: payer.payer_kind,
      reference,
      title,
      destination: emptyToNull(extract.destination),
      status,
      start_date: stayDates.start,
      end_date: stayDates.end,
      currency: bookingCurrencyFromReview(extract.currency, extract.items),
      total_amount: totalAmount,
      notes_client: null,
      notes_internal: notes.notes_internal,
      visible_to_client: status === "confirmed",
    })
    .select("*")
    .single();
  if (error || !data) throw dbFailure(error, "Création du dossier impossible.");
  const booking = data as CrmBooking;
  const docs = await attachBookingFiles(
    booking.id,
    opts.staged || [],
    opts.files || [],
    false,
    admin,
    opts.staffUserId
  );
  if (opts.staffUserId && opts.batchId) {
    await cleanupIngestBatch(opts.staffUserId, opts.batchId);
  }
  await upsertItemsAndTravelers(
    admin,
    booking.id,
    extract,
    customer as CrmCustomer,
    (companions || []) as CrmCompanion[],
    [],
    [],
    docs,
    opts.emailIngestId
  );
  await syncBookingTitleFromSteps(admin, booking.id);
  if (opts.emailIngestId) await finishMailImport(admin, booking.id, routed.tasks, opts.emailIngestId);
  await syncBookingTotalFromItems(admin, booking.id);
  const { data: withTotal } = await admin
    .from("crm_bookings")
    .select("*")
    .eq("id", booking.id)
    .maybeSingle();
  const booked = (withTotal || booking) as CrmBooking;
  await syncBookingLedger(admin, booked);
  return booked;
}

export async function applyExtractToBooking(opts: {
  bookingId: string;
  customerId: string;
  extract: BookingExtract;
  files?: File[];
  staged?: IngestStagedFile[];
  staffUserId?: string;
  batchId?: string;
  visibleToClient: boolean;
  /** Relecture du formulaire : titre et devise choisis, pas ceux du PDF. */
  applyStayFields?: boolean;
  /** Mail source : tamponné sur les cartes créées, pour pouvoir les remettre dans la file. */
  emailIngestId?: string;
  /** Import automatique : refuse d’écrire sur un séjour déjà Visible. */
  automatic?: boolean;
  /** Déjà calculées par le remplacement : enregistrement, visa, pré-enregistrement. */
  importTasks?: ImportTask[];
  /** Le montant du mail ne remplace pas le prix vendu. */
  keepSellingPrice?: boolean;
  /** Little Emperors : remplir un prix de vente vide, ou l’écraser si `force`. */
  leSelling?: "fill" | "force";
  /** Dépôt d’un billet : ne pas créer les frais de billeterie automatiques. */
  skipTicketingFee?: boolean;
  /** Rattachement automatique : voyageurs autorisés. Absent : la liste lue. Vide : personne. */
  recordTravelers?: { first_name?: string | null; last_name?: string | null }[];
  replacements?: { itemId: string; kind: string; amount: number | null; includeInLedger: boolean }[];
  /** Un dossier annulé revient Non visible : le client ne le voit pas tant qu’on ne le montre pas. */
  reopenIfCancelled?: boolean;
  /** Rattachement automatique : ne pas modifier la visibilité des cartes déjà là. */
  freezeClientVisibility?: boolean;
}) {
  const admin = createServiceClient();
  const { data: booking } = await admin
    .from("crm_bookings")
    .select("*")
    .eq("id", opts.bookingId)
    .maybeSingle();
  if (!booking || booking.customer_id !== opts.customerId) {
    throw new Error("Réservation introuvable");
  }
  if (opts.automatic && booking.visible_to_client) {
    throw new Error("Le séjour est Visible. Les cartes du mail attendent une validation.");
  }
  const [{ data: customer }, { data: companions }, { data: travelers }, { data: items }] =
    await Promise.all([
      admin.from("crm_customers").select("*").eq("id", opts.customerId).maybeSingle(),
      admin.from("crm_travel_companions").select("*").eq("customer_id", opts.customerId),
      admin
        .from("crm_booking_travelers")
        .select("id, first_name, last_name, companion_id, is_account_holder")
        .eq("booking_id", opts.bookingId),
      admin.from("crm_booking_items").select("*").eq("booking_id", opts.bookingId),
    ]);
  if (!customer) throw new BookingIssuesError("Client introuvable", [
    { field: "customer_id", message: "Client introuvable." },
  ]);
  if (opts.reopenIfCancelled && booking.status === "cancelled") {
    const { error } = await admin
      .from("crm_bookings")
      .update({ status: "draft", visible_to_client: false })
      .eq("id", opts.bookingId);
    if (error) throw dbFailure(error, "Séjour non rouvert.");
    booking.status = "draft";
    booking.visible_to_client = false;
  }
  const routed = opts.importTasks
    ? { extract: opts.extract, tasks: opts.importTasks }
    : opts.emailIngestId
      ? routeMailExtract(opts.extract)
      : { extract: opts.extract, tasks: [] as ImportTask[] };
  const extract = routed.extract;
  const persistIssues = collectExtractIssues(extract);
  if (persistIssues.length) throw new BookingIssuesError(issuesSummary(persistIssues), persistIssues);
  const docs = await attachBookingFiles(
    opts.bookingId,
    opts.staged || [],
    opts.files || [],
    false,
    admin,
    opts.staffUserId
  );
  if (opts.staffUserId && opts.batchId) {
    await cleanupIngestBatch(opts.staffUserId, opts.batchId);
  }
  await upsertItemsAndTravelers(
    admin,
    opts.bookingId,
    extract,
    customer as CrmCustomer,
    (companions || []) as CrmCompanion[],
    (travelers || []) as StayTravelerRow[],
    (items || []) as CrmBookingItem[],
    docs,
    opts.emailIngestId,
    {
      keepSellingPrice: opts.keepSellingPrice,
      leSelling: opts.leSelling,
      replacements: opts.replacements,
      recordTravelers: opts.recordTravelers,
      freezeClientVisibility: opts.freezeClientVisibility,
    }
  );
  const patch: Record<string, unknown> = {};
  const chosenTitle = emptyToNull(extract.title);
  if (opts.applyStayFields && chosenTitle) patch.title = chosenTitle;
  else if (!booking.title && chosenTitle) patch.title = chosenTitle;
  if (opts.applyStayFields) {
    patch.currency = bookingCurrencyFromReview(extract.currency, extract.items);
  }
  if (!booking.destination && extract.destination) patch.destination = extract.destination;
  if (opts.keepSellingPrice) {
    const { data: dated } = await admin
      .from("crm_booking_items")
      .select("kind, title, supplier, details, start_at, end_at, lifecycle")
      .eq("booking_id", opts.bookingId);
    const range = activeCardDateRange(dated || []);
    if (range.start) patch.start_date = range.start;
    if (range.end) patch.end_date = range.end;
  } else {
    const fromExtract = stayDatesFromExtract(extract);
    if (!booking.start_date && fromExtract.start) patch.start_date = fromExtract.start;
    if (!booking.end_date && fromExtract.end) patch.end_date = fromExtract.end;
  }
  if (Object.keys(patch).length) {
    await admin.from("crm_bookings").update(patch).eq("id", opts.bookingId);
  }
  await syncBookingTitleFromSteps(admin, opts.bookingId);
  if (opts.emailIngestId) await finishMailImport(admin, opts.bookingId, routed.tasks, opts.emailIngestId);
  await syncBookingTotalFromItems(admin, opts.bookingId);
  const { data: refreshed } = await admin
    .from("crm_bookings")
    .select("*")
    .eq("id", opts.bookingId)
    .maybeSingle();
  const next = (refreshed || booking) as CrmBooking;
  await syncBookingLedger(admin, next, booking.status as BookingStatus, {
    skipTicketingFee: opts.skipTicketingFee,
  });
  return next;
}

/** Confirmation sur un dossier déjà là : met à jour ou remplace, sans deuxième dossier. */
export async function applyReplacementToBooking(opts: {
  bookingId: string;
  customerId: string;
  extract: BookingExtract;
  files?: File[];
  staged?: IngestStagedFile[];
  staffUserId?: string;
  batchId?: string;
  visibleToClient: boolean;
  applyStayFields?: boolean;
  emailIngestId?: string;
  automatic?: boolean;
  replaceItemId?: string | null;
  skipTicketingFee?: boolean;
  recordTravelers?: { first_name?: string | null; last_name?: string | null }[];
  reopenIfCancelled?: boolean;
  freezeClientVisibility?: boolean;
}) {
  const admin = createServiceClient();
  const { data: items } = await admin
    .from("crm_booking_items")
    .select("*")
    .eq("booking_id", opts.bookingId);
  const routed = opts.emailIngestId ? routeMailExtract(opts.extract) : { extract: opts.extract, tasks: [] as ImportTask[] };
  const plan = replacementPlan(
    routed.extract.items || [],
    (items || []) as CrmBookingItem[],
    opts.replaceItemId
  );
  if (plan.choices.length) {
    const names = plan.choices
      .map((row) => row.title.trim())
      .filter(Boolean)
      .slice(0, 4);
    const listed = names.length ? ` (${names.join(", ")})` : "";
    const message = `Plusieurs cartes correspondent${listed}. Choisissez celle que ce mail remplace.`;
    throw new BookingIssuesError(message, [{ field: "item_id", message }]);
  }
  return applyExtractToBooking({
    ...opts,
    extract: routed.extract,
    importTasks: routed.tasks,
    keepSellingPrice: true,
    replacements: plan.replacements,
    reopenIfCancelled: opts.reopenIfCancelled !== false,
    freezeClientVisibility: opts.freezeClientVisibility,
  });
}

/** Annulation fournisseur : retire les cartes reconnues. Le dossier n’est annulé que s’il ne reste plus de carte. */
export async function applyCancellationToBooking(opts: {
  bookingId: string;
  customerId: string;
  extract: BookingExtract;
  files?: File[];
  staged?: IngestStagedFile[];
  staffUserId?: string;
  batchId?: string;
  visibleToClient: boolean;
  itemId?: string | null;
}) {
  const admin = createServiceClient();
  const { data: booking } = await admin
    .from("crm_bookings")
    .select("*")
    .eq("id", opts.bookingId)
    .maybeSingle();
  if (!booking || booking.customer_id !== opts.customerId) {
    throw new Error("Réservation introuvable");
  }
  const { data: items } = await admin
    .from("crm_booking_items")
    .select("*")
    .eq("booking_id", opts.bookingId);
  const rows = (items || []) as CrmBookingItem[];
  await attachBookingFiles(
    opts.bookingId,
    opts.staged || [],
    opts.files || [],
    false,
    admin,
    opts.staffUserId
  );
  if (opts.staffUserId && opts.batchId) {
    await cleanupIngestBatch(opts.staffUserId, opts.batchId);
  }
  const plan = cancellationApplyPlan(opts.extract, rows);
  let itemIds = plan.itemIds;
  let cancelBooking = plan.cancelBooking;
  if (opts.itemId) {
    const target = rows.find((row) => row.id === opts.itemId && isActiveItem(row));
    if (!target) {
      throw new BookingIssuesError("Choisissez la carte à annuler.", [
        { field: "item_id", message: "Choisissez une carte encore active." },
      ]);
    }
    itemIds = [target.id];
    const leftover = rows.filter(
      (row) => row.id !== target.id && isActiveItem(row) && countsAsCarnetCard(row.kind)
    );
    cancelBooking = leftover.length === 0;
  } else if (plan.needsCardChoice) {
    throw new BookingIssuesError("Choisissez la carte à annuler.", [
      { field: "item_id", message: "Choisissez la carte à annuler." },
    ]);
  }
  for (const itemId of itemIds) {
    const { error } = await admin
      .from("crm_booking_items")
      .update({ lifecycle: "cancelled", visible_to_client: false, include_in_ledger: false })
      .eq("id", itemId)
      .eq("booking_id", opts.bookingId);
    if (error) throw dbFailure(error, "Carte non mise à jour.");
  }
  const note = "Annulation fournisseur appliquée.";
  const patch: Record<string, unknown> = {};
  if (cancelBooking && booking.status !== "cancelled") {
    patch.status = "cancelled";
  }
  const previousNotes = String(booking.notes_internal || "").trim();
  if (itemIds.length && !previousNotes.includes(note)) {
    patch.notes_internal = previousNotes ? `${previousNotes}\n${note}` : note;
  }
  if (itemIds.length && !cancelBooking) {
    const { data: dated } = await admin
      .from("crm_booking_items")
      .select("kind, title, supplier, details, start_at, end_at, lifecycle")
      .eq("booking_id", opts.bookingId);
    const range = activeCardDateRange(dated || []);
    if (range.start) patch.start_date = range.start;
    if (range.end) patch.end_date = range.end;
  }
  if (Object.keys(patch).length) {
    const { error } = await admin.from("crm_bookings").update(patch).eq("id", opts.bookingId);
    if (error) throw dbFailure(error, "Annulation non enregistrée.");
  }
  await syncBookingTotalFromItems(admin, opts.bookingId);
  const { data: refreshed } = await admin
    .from("crm_bookings")
    .select("*")
    .eq("id", opts.bookingId)
    .maybeSingle();
  const next = (refreshed || booking) as CrmBooking;
  await syncBookingLedger(admin, next, booking.status as BookingStatus);
  if (itemIds.length) {
    const { scanHotelRefunds } = await import("./hotel-refund-run");
    await scanHotelRefunds(admin, { bookingId: opts.bookingId }).catch(() => undefined);
  }
  return next;
}

export function parseExtractPayload(raw: unknown): BookingExtract {
  const parsed = bookingExtractSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = zodIssuesToBookingIssues(parsed.error);
    console.error(
      "[ingest] extract_invalid",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        code: issue.code,
        message: issue.message,
      }))
    );
    throw new BookingIssuesError(issuesSummary(issues) || "Données extraites invalides", issues);
  }
  return keepAgentPrices(parsed.data);
}

function dbFailure(error: DbErrorLike, fallback: string) {
  console.error("[ingest] db:", error?.code ?? "?", error?.message ?? "");
  return new Error(dbErrorMessage(error, fallback));
}
