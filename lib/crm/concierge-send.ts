import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/admin";
import { siteConfig } from "@/lib/site";
import { clientStayFace, shownStayDestination } from "@/lib/crm/client-stay-face";
import { cityCoverCached, ensureCityCover } from "@/lib/crm/cover-generate";
import { cityCoverAuthFailed } from "@/lib/crm/cover-retouch";
import { createEntryLink, entryButtonSuffix, entryCodeFromLink } from "./entry-link";
import { travelersNeedingPassportPhoto } from "./passport-intake";
import { passportClientReminderCount, travelersPassportUncertain } from "./trip-documents";
import { entryForFrenchPassport } from "./visa-fr";
import { frenchPassportRequired, frenchPassportTrip } from "./visa-trip";
import { toE164 } from "./phone";
import { proactiveWhatsappAllowed } from "./whatsapp-concierge";
import { copyTravelNoticeToSpouses } from "./travel-whatsapp-fanout";
import { sendContentTemplate, type WhatsappSendResult } from "./whatsapp";
import { sendWhatsappSession, sessionAddress } from "./whatsapp-session";
import { sessionWindowOpen } from "./whatsapp-inbox";
import { resolveVisaGrantContentSid, sendVisaGrantWhatsapp } from "./visa-grant-send";
import {
  VISA_GRANT_MISSING,
  VISA_GRANT_UNSUPPORTED,
  isVisaGrantTemplate,
  pickVisaGrantFile,
  visaGrantAuthorizationName,
  visaGrantDedupeKey,
  visaGrantHeader,
  visaGrantPendingMessage,
  visaGrantPreview,
  visaGrantTemplateForHeader,
  type VisaGrantCandidate,
} from "./visa-grant-whatsapp";
import { pieceEstRetiree } from "./dossier-piece";
import { isTravelAuthorization, type CrmBooking, type CrmBookingItem, type CrmBookingTraveler, type CrmTravelDocument } from "./types";
import { whatsappAcceptedStatus } from "./whatsapp";
import type { TripStep } from "./layover";
import {
  conciergeContentVariables,
  conciergePhotoTemplate,
  conciergeTemplateImage,
  normalizePieceKind,
  PIECES_WINDOW_MS,
  planMissingPieceNotices,
  safeFormalityName,
  planPiecesNotices,
  generatedStayPhotoId,
  liveConciergeImage,
  liveStayCover,
  noticeCardTemplate,
  pieceCardTemplate,
  planStayNotice,
  resolveConciergeContentSid,
  stayCoverUrl,
  stayHasPublishedCover,
  stayNoticeDispatch,
  STAY_COVER_WAIT_LIMIT,
  stayPlaceName,
  type ConciergeTemplate,
  type PieceStamp,
} from "./concierge-notices";

type Admin = SupabaseClient;

type CustomerRow = {
  id: string;
  email: string | null;
  phone: string | null;
  phone_secondary?: string | null;
  first_name: string | null;
  whatsapp_opt_in_at: string | null;
  whatsapp_opt_out_at?: string | null;
  city?: string | null;
};

type QueuePayload = {
  pieces?: PieceStamp[];
  iso?: string;
  travelerId?: string;
  documentId?: string;
  /** Essais du cron pendant que la photo ou le modèle illustré manque. */
  coverWaits?: number;
};

type QueueRow = {
  id: string;
  customer_id: string | null;
  booking_id: string | null;
  dedupe_key: string | null;
  template_key: string | null;
  body: string;
  status: string;
  error?: string | null;
  payload: QueuePayload | null;
};

function quiet(err: unknown) {
  const message = err instanceof Error ? err.message : "échec";
  console.error("[concierge]", message.replace(/https?:\/\/\S+/g, "").slice(0, 180));
}

/** Lien court du message. Le code sert aussi de preuve d’accès à la couverture (`?e=CODE`). */
async function entryButton(admin: Admin, email: string, path: string, showCover = false) {
  const cleanEmail = email.trim().toLowerCase();
  const generated = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: cleanEmail,
  });
  const tokenHash = generated.data?.properties?.hashed_token;
  if (generated.error || !tokenHash) return null;
  const link = await createEntryLink(admin, siteConfig.url, {
    tokenHash,
    otpType: "magiclink",
    nextPath: path,
    email: cleanEmail,
    showCover,
    channel: "whatsapp",
  });
  const code = entryCodeFromLink(link);
  if (!code) return null;
  return { suffix: entryButtonSuffix(code), code };
}

async function loadBooking(admin: Admin, bookingId: string) {
  const { data } = await admin.from("crm_bookings").select("*").eq("id", bookingId).maybeSingle();
  return (data as CrmBooking | null) || null;
}

async function loadCustomer(admin: Admin, customerId: string) {
  const { data } = await admin
    .from("crm_customers")
    .select("id, email, phone, phone_secondary, first_name, city, whatsapp_opt_in_at, whatsapp_opt_out_at")
    .eq("id", customerId)
    .maybeSingle();
  return (data as CustomerRow | null) || null;
}

async function findByDedupe(admin: Admin, dedupeKey: string) {
  const { data } = await admin
    .from("crm_whatsapp_messages")
    .select("id, customer_id, booking_id, dedupe_key, template_key, body, status, error, payload")
    .eq("dedupe_key", dedupeKey)
    .maybeSingle();
  return (data as QueueRow | null) || null;
}

async function saveQueue(admin: Admin, input: {
  dedupeKey: string;
  customerId: string;
  bookingId: string;
  templateKey: string;
  body: string;
  payload: QueuePayload;
}) {
  const existing = await findByDedupe(admin, input.dedupeKey);
  if (existing?.status === "sent") return existing;
  if (existing) {
    await admin
      .from("crm_whatsapp_messages")
      .update({ body: input.body, payload: input.payload, template_key: input.templateKey, status: "queued" })
      .eq("id", existing.id);
    return { ...existing, body: input.body, payload: input.payload, status: "queued" };
  }
  const { data, error } = await admin
    .from("crm_whatsapp_messages")
    .insert({
      customer_id: input.customerId,
      booking_id: input.bookingId,
      dedupe_key: input.dedupeKey,
      direction: "outbound",
      template_key: input.templateKey,
      body: input.body,
      payload: input.payload,
      status: "queued",
    })
    .select("id, customer_id, booking_id, dedupe_key, template_key, body, status, payload")
    .single();
  if (error) throw new Error(error.message);
  return data as QueueRow;
}

async function dropQueue(admin: Admin, id: string) {
  await admin.from("crm_whatsapp_messages").delete().eq("id", id).eq("status", "queued");
}

/** La pièce n’est plus montrable : le cron ne l’envoie pas. */
export const PIECE_QUEUE_ABANDON = "Pièce cachée ou retirée.";

async function abandonPieceQueue(admin: Admin, id: string) {
  await admin
    .from("crm_whatsapp_messages")
    .update({ status: "failed", error: PIECE_QUEUE_ABANDON })
    .eq("id", id)
    .eq("status", "queued");
}

type PieceRow = {
  id: string;
  kind?: string | null;
  booking_item_id?: string | null;
  visible_to_client?: boolean | null;
  extracted?: unknown;
};

/** Pièces encore là, non retirées, visibles, et dont la carte liée est visible s’il y en a une. */
async function liveVisiblePieces(admin: Admin, bookingId: string, onlyIds?: string[]) {
  if (onlyIds && !onlyIds.length) return [] as { id: string; kind: string | null }[];
  let query = admin
    .from("crm_booking_documents")
    .select("id, kind, booking_item_id, visible_to_client, extracted")
    .eq("booking_id", bookingId)
    .eq("visible_to_client", true);
  if (onlyIds?.length) query = query.in("id", onlyIds);
  const { data } = await query;
  const docs = ((data || []) as PieceRow[]).filter((doc) => doc.id && doc.visible_to_client === true && !pieceEstRetiree(doc.extracted));
  const itemIds = [...new Set(docs.map((doc) => doc.booking_item_id).filter((value): value is string => Boolean(value)))];
  const cards = new Map<string, { kind: string | null; visible: boolean }>();
  if (itemIds.length) {
    const { data: items } = await admin.from("crm_booking_items").select("id, kind, visible_to_client").in("id", itemIds);
    for (const item of (items || []) as { id: string; kind?: string | null; visible_to_client?: boolean | null }[]) {
      cards.set(item.id, { kind: item.kind || null, visible: item.visible_to_client === true });
    }
  }
  const kept: { id: string; kind: string | null }[] = [];
  for (const doc of docs) {
    if (doc.booking_item_id) {
      const card = cards.get(doc.booking_item_id);
      if (!card?.visible) continue;
      kept.push({ id: doc.id, kind: card.kind || doc.kind || null });
      continue;
    }
    kept.push({ id: doc.id, kind: doc.kind || null });
  }
  return kept;
}

async function livePieceStamps(admin: Admin, bookingId: string, stamps: PieceStamp[]) {
  if (!stamps.length) return [];
  const live = await liveVisiblePieces(
    admin,
    bookingId,
    stamps.map((stamp) => stamp.id)
  );
  const byId = new Map(live.map((row) => [row.id, row]));
  const kept: PieceStamp[] = [];
  for (const stamp of stamps) {
    const row = byId.get(stamp.id);
    if (!row) continue;
    const kind = normalizePieceKind(row.kind) || normalizePieceKind(stamp.kind);
    if (!kind) continue;
    kept.push({ ...stamp, kind });
  }
  return kept;
}

function storedHandset(value: string | null | undefined) {
  return handset(value);
}

async function markResult(
  admin: Admin,
  id: string,
  result: WhatsappSendResult,
  sent?: { dedupeKey?: string; templateKey?: string; phone?: string | null }
) {
  const phone = storedHandset(sent?.phone);
  if (result.ok) {
    await admin
      .from("crm_whatsapp_messages")
      .update({
        status: "sent",
        twilio_sid: result.sid,
        error: null,
        ...(phone ? { phone } : {}),
        ...(sent?.dedupeKey ? { dedupe_key: sent.dedupeKey } : {}),
        ...(sent?.templateKey ? { template_key: sent.templateKey } : {}),
      })
      .eq("id", id);
    return;
  }
  if (result.reason === "not_configured" || result.reason === "no_phone") {
    if (phone) await admin.from("crm_whatsapp_messages").update({ phone }).eq("id", id);
    return;
  }
  if (result.reason === "rejected" && !result.detail) {
    if (phone) await admin.from("crm_whatsapp_messages").update({ phone }).eq("id", id);
    return;
  }
  await admin
    .from("crm_whatsapp_messages")
    .update({ status: "failed", error: result.detail || result.reason, ...(phone ? { phone } : {}) })
    .eq("id", id);
}

async function deliverTemplate(admin: Admin, input: {
  row: QueueRow;
  customer: CustomerRow;
  template: ConciergeTemplate;
  path: string;
  body: string;
  place?: string | null;
  reference?: string | null;
  mediaUrl?: string | null;
  variable?: string | null;
  givenName?: string | null;
  date?: string | null;
  sentDedupe?: string;
  card?: ConciergeTemplate | null;
  /** Message du séjour avec couverture : la photo est servie par le code du lien de ce message. */
  stayCover?: boolean;
  /** La photo est attendue : un 404 laisse la file, sans basculer sur le texte. */
  holdWithoutCover?: boolean;
}): Promise<"done" | "held"> {
  if (!input.customer.email || !input.customer.phone || !proactiveWhatsappAllowed(input.customer)) {
    return "done";
  }
  const button = await entryButton(
    admin,
    input.customer.email,
    input.path,
    input.template === "sejour" && input.stayCover === true
  );
  if (!button) {
    await markResult(admin, input.row.id, { ok: false, reason: "rejected", detail: "lien absent" });
    return "done";
  }
  const suffix = button.suffix;
  let template = input.template;
  let mediaUrl = input.mediaUrl ?? null;
  if (template === "sejour") {
    const cover = input.stayCover && input.reference
      ? await liveStayCover(stayCoverUrl(input.reference, true, { entryCode: button.code }))
      : null;
    mediaUrl = cover;
    if (!cover) {
      if (input.holdWithoutCover) return "held";
      template = "sejour_texte";
    }
  }
  const photoTemplate = conciergePhotoTemplate(input.card || template);
  const photoSid = photoTemplate ? await resolveConciergeContentSid(photoTemplate) : "";
  const photoMedia = photoTemplate ? await liveConciergeImage(conciergeTemplateImage(photoTemplate)) : null;
  const photoVariables =
    photoTemplate && photoSid && photoMedia
      ? conciergeContentVariables({
          template: photoTemplate,
          buttonSuffix: suffix,
          place: input.place,
          reference: input.reference,
          mediaUrl: photoMedia,
          variable: input.variable,
          givenName: input.givenName,
          date: input.date,
        })
      : null;
  if (photoTemplate && photoVariables && photoSid) {
    if (input.body !== input.row.body) {
      await admin.from("crm_whatsapp_messages").update({ body: input.body, template_key: photoTemplate }).eq("id", input.row.id);
    }
    const photoResult = await sendContentTemplate({
      phone: input.customer.phone,
      contentSid: photoSid,
      variables: photoVariables,
    });
    if (photoResult.ok) {
      await markResult(admin, input.row.id, photoResult, {
        dedupeKey: input.sentDedupe,
        templateKey: photoTemplate,
        phone: input.customer.phone,
      });
      return "done";
    }
  }
  const cardSid = input.card ? await resolveConciergeContentSid(input.card) : "";
  const cardVariables =
    input.card && cardSid
      ? conciergeContentVariables({
          template: input.card,
          buttonSuffix: suffix,
          place: input.place,
          reference: input.reference,
          mediaUrl,
          variable: input.variable,
          givenName: input.givenName,
          date: input.date,
        })
      : null;
  if (input.card && cardVariables && cardSid) {
    if (input.body !== input.row.body) {
      await admin.from("crm_whatsapp_messages").update({ body: input.body, template_key: input.card }).eq("id", input.row.id);
    }
    const cardResult = await sendContentTemplate({
      phone: input.customer.phone,
      contentSid: cardSid,
      variables: cardVariables,
    });
    if (cardResult.ok) {
      await markResult(admin, input.row.id, cardResult, {
        dedupeKey: input.sentDedupe,
        templateKey: input.card,
        phone: input.customer.phone,
      });
      return "done";
    }
  }
  const contentSid = await resolveConciergeContentSid(template);
  if (!contentSid) return input.holdWithoutCover ? "held" : "done";
  const variables = conciergeContentVariables({
    template,
    buttonSuffix: suffix,
    place: input.place,
    reference: input.reference,
    mediaUrl,
    variable: input.variable,
    givenName: input.givenName,
    date: input.date,
  });
  if (!variables) {
    await markResult(admin, input.row.id, { ok: false, reason: "rejected", detail: "lien absent" });
    return "done";
  }
  if (input.body !== input.row.body || template !== input.row.template_key) {
    await admin.from("crm_whatsapp_messages").update({ body: input.body, template_key: template }).eq("id", input.row.id);
  }
  const result = await sendContentTemplate({
    phone: input.customer.phone,
    contentSid,
    variables,
  });
  await markResult(admin, input.row.id, result, {
    ...(result.ok ? { dedupeKey: input.sentDedupe, templateKey: template } : {}),
    phone: input.customer.phone,
  });
  return "done";
}

/**
 * Photo du lieu déjà là, ou à générer.
 * `generate` reste faux au moment où l’on montre le dossier : la requête admin ne lance pas l’image.
 */
function clientCoverBooking(
  booking: { destination: string | null; title: string | null; cover_image_path: string | null },
  items?: Parameters<typeof clientStayFace>[0]["items"],
  homeCity?: string | null
) {
  const face = clientStayFace({
    title: booking.title,
    destination: booking.destination,
    items,
    homeCity,
  });
  return {
    destination: shownStayDestination(face, booking.destination),
    title: face.title || booking.title,
    cover_image_path: booking.cover_image_path,
  };
}

async function openStayNotice(
  booking: { destination: string | null; title: string | null; cover_image_path: string | null },
  waits: number,
  generate: boolean,
  items?: Parameters<typeof clientStayFace>[0]["items"],
  homeCity?: string | null
) {
  const shown = clientCoverBooking(booking, items, homeCity);
  if (!stayHasPublishedCover(shown)) return "text" as const;
  const photo = generatedStayPhotoId(shown);
  let coverReady = !photo || (await cityCoverCached(photo));
  if (photo && !coverReady && generate) {
    const made = await ensureCityCover(photo);
    coverReady = Boolean(made?.byteLength);
    if (!coverReady && cityCoverAuthFailed()) return "text" as const;
  }
  if (shown.cover_image_path) coverReady = true;
  return stayNoticeDispatch({
    hasCover: true,
    coverReady,
    templateReady: Boolean(await resolveConciergeContentSid("sejour")),
    waits,
  });
}

async function noteCoverWait(admin: Admin, row: QueueRow) {
  const waits = (row.payload?.coverWaits || 0) + 1;
  const payload = { ...(row.payload || {}), coverWaits: waits };
  await admin.from("crm_whatsapp_messages").update({ payload }).eq("id", row.id).eq("status", "queued");
}

async function loadStaySteps(admin: Admin, bookingId: string) {
  const { data } = await admin
    .from("crm_booking_items")
    .select("kind, title, start_at, end_at, sort_order, details, lifecycle, visible_to_client")
    .eq("booking_id", bookingId);
  return (data || []) as TripStep[];
}

/** Villes du séjour. Seul le modèle « Votre séjour » porte la couverture : les autres cartes ont leur image de type. */
function stayPlace(
  booking: { destination: string | null; title: string | null },
  steps?: TripStep[] | null,
  homeCity?: string | null
) {
  return stayPlaceName(booking.destination, booking.title, steps, homeCity);
}

const GRANT_COLUMNS =
  "id, doc_type, issuing_country, traveler_id, booking_id, storage_path, mime_type, file_name, first_name, last_name";

async function loadGrantDocument(admin: Admin, booking: CrmBooking, payload: QueuePayload | null) {
  if (payload?.documentId) {
    const { data } = await admin
      .from("crm_travel_documents")
      .select(GRANT_COLUMNS)
      .eq("id", payload.documentId)
      .maybeSingle();
    const row = data as VisaGrantCandidate | null;
    if (row?.storage_path && isTravelAuthorization(row.doc_type)) return row;
  }
  const { data } = await admin
    .from("crm_travel_documents")
    .select(GRANT_COLUMNS)
    .eq("customer_id", booking.customer_id)
    .in("doc_type", ["visa", "eta"]);
  return pickVisaGrantFile((data || []) as VisaGrantCandidate[], {
    country: payload?.iso || "",
    travelerId: payload?.travelerId,
    bookingId: booking.id,
  });
}

/** Envoie le fichier. Sans modèle approuvé, la ligne échoue et l’ancien texte ne part pas. */
async function deliverGrant(admin: Admin, row: QueueRow, booking: CrmBooking, phone: string | null, greetingName: string) {
  const file = await loadGrantDocument(admin, booking, row.payload);
  if (!file) {
    await admin.from("crm_whatsapp_messages").update({ status: "failed", error: VISA_GRANT_MISSING }).eq("id", row.id);
    return VISA_GRANT_MISSING;
  }
  const header = visaGrantHeader(file.mime_type, file.file_name);
  if (!header) {
    await admin.from("crm_whatsapp_messages").update({ status: "failed", error: VISA_GRANT_UNSUPPORTED }).eq("id", row.id);
    return VISA_GRANT_UNSUPPORTED;
  }
  if (!(await resolveVisaGrantContentSid(header))) {
    const pending = visaGrantPendingMessage(header);
    await admin.from("crm_whatsapp_messages").update({ status: "failed", error: pending }).eq("id", row.id);
    return pending;
  }
  const sent = await sendVisaGrantWhatsapp({
    phone,
    documentId: file.id,
    mime: file.mime_type || null,
    storedName: file.file_name || null,
    firstName: file.first_name || greetingName,
    lastName: file.last_name || "Voyageur",
    greetingName,
    country: file.issuing_country || null,
    docType: file.doc_type || null,
  });
  const recipient = handset(phone);
  if (sent.ok) {
    await admin
      .from("crm_whatsapp_messages")
      .update({
        status: "sent",
        twilio_sid: sent.sid,
        error: null,
        template_key: sent.template,
        body: sent.body,
        ...(recipient ? { phone: recipient } : {}),
      })
      .eq("id", row.id);
    return null;
  }
  await admin
    .from("crm_whatsapp_messages")
    .update({ status: "failed", error: sent.error, ...(recipient ? { phone: recipient } : {}) })
    .eq("id", row.id);
  return sent.error;
}

/** Le voyageur sans fiche reçoit le même fichier, sur son numéro. */
async function deliverTravellerPlain(admin: Admin, row: QueueRow, booking: CrmBooking) {
  if (!row.payload?.travelerId) return;
  const handset = await loadTravellerHandset(admin, booking.id, row.payload.travelerId);
  if (!handset?.phone) {
    await markResult(admin, row.id, { ok: false, reason: "no_phone" });
    return;
  }
  await deliverGrant(admin, row, booking, handset.phone, handset.firstName);
  await copySpouses(admin, booking, "formalite", row.body, handset.phone ? [handset.phone] : []);
}

async function copySpouses(
  admin: Admin,
  booking: { id: string; title?: string | null; reference?: string | null; visible_to_client?: boolean | null },
  kind: string,
  body: string,
  exceptPhones: string[] = []
) {
  if (!booking.visible_to_client || !body.trim()) return;
  try {
    await copyTravelNoticeToSpouses(admin, {
      bookingId: booking.id,
      kind,
      body,
      visible: true,
      dossierTitle: booking.title,
      dossierReference: booking.reference,
      exceptPhones,
    });
  } catch {
    return;
  }
}

async function deliverRow(admin: Admin, row: QueueRow, now: Date) {
  if (!row.booking_id || !row.customer_id || !row.dedupe_key) return;
  const booking = await loadBooking(admin, row.booking_id);
  if (!booking?.visible_to_client) {
    await dropQueue(admin, row.id);
    return;
  }
  const customer = await loadCustomer(admin, row.customer_id);
  if (!customer) return;
  const steps = await loadStaySteps(admin, booking.id);
  const homeCity = customer.city || null;
  const key = row.dedupe_key;

  if (key.startsWith("sejour:")) {
    const preview = planStayNotice({
      published: true,
      reference: booking.reference,
      destination: booking.destination,
      title: booking.title,
      items: steps,
      homeCity,
      hasCover: stayHasPublishedCover(clientCoverBooking(booking, steps, homeCity)),
    });
    if (!preview) {
      await dropQueue(admin, row.id);
      return;
    }
    const waits = row.payload?.coverWaits || 0;
    const dispatch = await openStayNotice(booking, waits, true, steps, homeCity);
    if (dispatch === "wait") {
      await noteCoverWait(admin, row);
      return;
    }
    const plan =
      dispatch === "photo"
        ? preview
        : planStayNotice({
            published: true,
            reference: booking.reference,
            destination: booking.destination,
            title: booking.title,
            items: steps,
            homeCity,
            hasCover: false,
          }) || preview;
    const outcome = await deliverTemplate(admin, {
      row,
      customer,
      template: plan.template,
      path: plan.path,
      body: plan.body,
      place: plan.place,
      reference: booking.reference,
      stayCover: dispatch === "photo",
      holdWithoutCover: dispatch === "photo",
    });
    if (outcome === "done") await copySpouses(admin, booking, "sejour", plan.body);
    if (outcome === "held") {
      const next = waits + 1;
      if (next >= STAY_COVER_WAIT_LIMIT) {
        const text = planStayNotice({
          published: true,
          reference: booking.reference,
          destination: booking.destination,
          title: booking.title,
          items: steps,
          homeCity,
          hasCover: false,
        });
        if (text) {
          await deliverTemplate(admin, {
            row,
            customer,
            template: text.template,
            path: text.path,
            body: text.body,
            place: text.place,
            reference: booking.reference,
          });
          await copySpouses(admin, booking, "sejour", text.body);
        }
        return;
      }
      await noteCoverWait(admin, row);
    }
    return;
  }

  if (key.startsWith("pieces-queue:")) {
    const pieces = row.payload?.pieces || [];
    const first = Date.parse(pieces[0]?.at || "");
    if (!pieces.length || !Number.isFinite(first) || now.getTime() - first < PIECES_WINDOW_MS) return;
    const kept = await livePieceStamps(admin, booking.id, pieces);
    if (!kept.length) {
      await abandonPieceQueue(admin, row.id);
      return;
    }
    const plans = planPiecesNotices({
      published: true,
      reference: booking.reference,
      destination: booking.destination,
      title: booking.title,
      items: steps,
      homeCity,
      pieces: kept,
    });
    const plan = plans[0];
    if (!plan) {
      await dropQueue(admin, row.id);
      return;
    }
    await deliverTemplate(admin, {
      row,
      customer,
      template: plan.template,
      path: plan.path,
      body: plan.body,
      place: plan.place,
      reference: booking.reference,
      variable: plan.variable,
      card: pieceCardTemplate(plan),
      sentDedupe: `pieces-sent:${booking.id}:${kept[0].at}`,
    });
    await copySpouses(admin, booking, "pieces", plan.body);
    return;
  }

  if (
    key.startsWith("passeport:") ||
    key.startsWith("passeport-expire:") ||
    key.startsWith("passeport-validite:") ||
    key.startsWith("formalite-manquante:")
  ) {
    const reviewed = await missingPlans(admin, booking, now);
    if (reviewed.passportDoubt) await notePassportDoubt(admin, booking);
    const plan = reviewed.plans.find((item) => item.dedupe === key);
    if (!plan) {
      await dropQueue(admin, row.id);
      return;
    }
    const passportAsk = !key.startsWith("formalite-manquante:");
    if (passportAsk && customer.phone && (await clientWindowOpen(admin, customer.id, now))) {
      const to = sessionAddress(customer.phone);
      if (to) {
        const session = await sendWhatsappSession({ to, body: plan.body });
        if (session.ok) {
          await markResult(admin, row.id, session, {
            templateKey: plan.template,
            phone: customer.phone,
          });
          await copySpouses(admin, booking, "passeport", plan.body);
          return;
        }
      }
    }
    let template = plan.template;
    if (template === "passeport_photo" && !(await resolveConciergeContentSid("passeport_photo"))) {
      template = "passeport";
    }
    await deliverTemplate(admin, {
      row,
      customer,
      template,
      path: plan.path,
      body: plan.body,
      variable: plan.variable,
      givenName: plan.givenName,
      date: plan.date,
      place: stayPlace(booking, steps, homeCity),
      reference: booking.reference,
      card: noticeCardTemplate(template),
    });
    const noticeKind = key.startsWith("formalite-manquante:") ? "formalite" : "passeport";
    await copySpouses(admin, booking, noticeKind, plan.body);
    return;
  }

  if (
    row.template_key === "formalite_prete_voyageur" ||
    row.template_key?.startsWith("autorisation_validee") ||
    key.startsWith("formalite-prete:") ||
    key.startsWith("autorisation-validee:")
  ) {
    if (row.payload?.travelerId) {
      await deliverTravellerPlain(admin, row, booking);
      return;
    }
    if (customer.phone) {
      const recipient = handset(customer.phone);
      if (recipient) await admin.from("crm_whatsapp_messages").update({ phone: recipient }).eq("id", row.id);
    }
    if (!customer.email || !customer.phone || !proactiveWhatsappAllowed(customer)) return;
    await deliverGrant(admin, row, booking, customer.phone, customer.first_name || "");
    await copySpouses(admin, booking, "formalite", row.body);
  }
}

async function missingPlans(admin: Admin, booking: CrmBooking, now: Date) {
  const [{ data: items }, { data: travelers }, { data: docs }, { data: visas }, { data: sent }, { data: customer }, { data: companions }] =
    await Promise.all([
      admin.from("crm_booking_items").select("kind, details, lifecycle").eq("booking_id", booking.id),
      admin.from("crm_booking_travelers").select("*").eq("booking_id", booking.id),
      admin.from("crm_travel_documents").select("*").eq("customer_id", booking.customer_id),
      admin.from("crm_visa_requests").select("country, status").eq("booking_id", booking.id),
      admin
        .from("crm_whatsapp_messages")
        .select("dedupe_key, status")
        .eq("booking_id", booking.id)
        .in("status", ["sent", "delivered", "read", "failed"]),
      admin
        .from("crm_customers")
        .select("first_name, last_name, usage_name, birth_date")
        .eq("id", booking.customer_id)
        .maybeSingle(),
      admin
        .from("crm_travel_companions")
        .select("id, first_name, last_name, usage_name, birth_date")
        .eq("customer_id", booking.customer_id),
    ]);
  const party = (travelers || []) as CrmBookingTraveler[];
  const papers = (docs || []) as CrmTravelDocument[];
  const profile = customer as {
    first_name?: string | null;
    last_name?: string | null;
    usage_name?: string | null;
    birth_date?: string | null;
  } | null;
  const holder = profile
    ? {
        first_name: profile.first_name ?? null,
        last_name: profile.last_name ?? null,
        usage_name: profile.usage_name ?? null,
        birth_date: profile.birth_date ?? null,
      }
    : null;
  const steps = (items || []) as CrmBookingItem[];
  const trip = frenchPassportTrip(steps, party.length);
  const filedRequests = new Set(
    ((visas || []) as { country?: string; status?: string }[])
      .filter((row) => row.status === "piece" && row.country)
      .map((row) => row.country as string)
  );
  const filedDocs = new Set(
    papers
      .filter((doc) => isTravelAuthorization(doc.doc_type) && doc.booking_id === booking.id && doc.issuing_country)
      .map((doc) => doc.issuing_country as string)
  );
  const sentKeys = new Set(
    ((sent || []) as { dedupe_key?: string | null }[]).map((row) => row.dedupe_key).filter(Boolean) as string[]
  );
  const formalityNames = [...sentKeys]
    .filter((key) => key.startsWith(`formalite-manquante:${booking.id}:`))
    .map((key) => key.slice(`formalite-manquante:${booking.id}:`.length));
  const passportOptions = {
    holder,
    companions: (companions || []) as {
      id: string;
      first_name: string | null;
      last_name: string | null;
      usage_name?: string | null;
      birth_date?: string | null;
    }[],
    returnOn: booking.end_date || booking.start_date,
  };
  const expiryPrefix = `passeport-expire:${booking.id}:`;
  const validityPrefix = `passeport-validite:${booking.id}:`;
  const namedPrefix = `passeport:${booking.id}:`;
  const passportRequired = frenchPassportRequired(steps, {
    destination: booking.destination,
    title: booking.title,
  });
  const today = now.toISOString().slice(0, 10);
  const asks = passportRequired
    ? travelersNeedingPassportPhoto(party, papers, { ...passportOptions, today })
    : [];
  const uncertain = travelersPassportUncertain(party, papers, passportOptions);
  const noticeInput = {
    published: booking.visible_to_client,
    reference: booking.reference,
    bookingId: booking.id,
    startDate: booking.start_date,
    today,
    passportRequired,
    passportAsks: asks,
    expiringPassports: [],
    formalities: trip.entries.map((entry) => ({
      name: entry.formality,
      filed: filedRequests.has(entry.iso) || filedDocs.has(entry.iso),
    })),
    visaOffered: booking.offer_visa === true,
    alreadySent: {
      passport: sentKeys.has(`passeport:${booking.id}`),
      passportTravelerIds: [...sentKeys].filter((key) => key.startsWith(namedPrefix)).map((key) => key.slice(namedPrefix.length)),
      expiringTravelerIds: [...sentKeys].filter((key) => key.startsWith(expiryPrefix)).map((key) => key.slice(expiryPrefix.length)),
      validityTravelerIds: [...sentKeys].filter((key) => key.startsWith(validityPrefix)).map((key) => key.slice(validityPrefix.length)),
      formalityNames,
    },
  };
  const clientMissing = passportClientReminderCount(party, papers, passportOptions);
  const plans = planMissingPieceNotices({
    ...noticeInput,
    missingPassports: asks.length ? 0 : clientMissing,
  });
  return {
    plans,
    passportDoubt:
      uncertain.length > 0 &&
      passportRequired &&
      booking.visible_to_client &&
      Boolean(booking.start_date && booking.start_date >= today),
  };
}

async function clientWindowOpen(admin: Admin, customerId: string, now: Date) {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { data } = await admin
    .from("crm_whatsapp_messages")
    .select("created_at")
    .eq("customer_id", customerId)
    .eq("direction", "inbound")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  const at = (data?.[0] as { created_at?: string } | undefined)?.created_at || null;
  return sessionWindowOpen(at, now);
}

export const PASSPORT_DOUBT_NOTE =
  "Passeport à vérifier : un livret du coffre pourrait correspondre à un voyageur. Aucun message au client.";

/** Note d’agence, une seule fois. Le client passé en argument est celui du cron ou du service role. Aucun WhatsApp. */
async function notePassportDoubt(admin: Admin, booking: CrmBooking) {
  try {
    const { data } = await admin
      .from("crm_agency_journal")
      .select("seq")
      .eq("entity_type", "dossier")
      .eq("entity_id", booking.id)
      .eq("summary", PASSPORT_DOUBT_NOTE)
      .limit(1);
    if ((data || []).length) return;
    await admin.from("crm_agency_journal").insert({
      staff_id: null,
      action: "update",
      entity_type: "dossier",
      entity_id: booking.id,
      summary: PASSPORT_DOUBT_NOTE,
      path: "/api/admin/bookings",
      canonical: "",
      row_hash: "pending",
    });
  } catch (err) {
    quiet(err);
  }
}

export async function notifyStayPublished(bookingId: string, admin: Admin = createServiceClient()) {
  const booking = await loadBooking(admin, bookingId);
  if (!booking?.visible_to_client) return;
  const [steps, customer] = await Promise.all([
    loadStaySteps(admin, booking.id),
    loadCustomer(admin, booking.customer_id),
  ]);
  const plan = planStayNotice({
    published: true,
    reference: booking.reference,
    destination: booking.destination,
    title: booking.title,
    items: steps,
    homeCity: customer?.city || null,
    hasCover: stayHasPublishedCover(clientCoverBooking(booking, steps, customer?.city || null)),
  });
  if (!plan) return;
  const dedupeKey = `sejour:${booking.id}`;
  const previous = await findByDedupe(admin, dedupeKey);
  const row = await saveQueue(admin, {
    dedupeKey,
    customerId: booking.customer_id,
    bookingId: booking.id,
    templateKey: plan.template,
    body: plan.body,
    payload: previous?.payload?.coverWaits ? { coverWaits: previous.payload.coverWaits } : {},
  });
  if (row.status === "sent") return;
  const dispatch = await openStayNotice(booking, row.payload?.coverWaits || 0, false, steps, customer?.city || null);
  if (dispatch === "wait") return;
  await deliverRow(admin, row, new Date());
}

/** Pièces d’une même heure : un seul message, parti une heure après la première. */
export async function queuePublishedPieces(
  bookingId: string,
  incoming: { id: string; kind: string | null }[],
  now = new Date(),
  admin: Admin = createServiceClient()
) {
  const booking = await loadBooking(admin, bookingId);
  if (!booking?.visible_to_client) return;
  const dedupeKey = `pieces-queue:${booking.id}`;
  const existing = await findByDedupe(admin, dedupeKey);
  const stored = [...(existing?.payload?.pieces || [])];
  let pieces = await livePieceStamps(admin, booking.id, stored);
  const firstStored = Date.parse(stored[0]?.at || "");
  const windowOpen =
    stored.length > 0 && Number.isFinite(firstStored) && now.getTime() - firstStored >= PIECES_WINDOW_MS;
  if (windowOpen && existing?.status === "queued") {
    if (!pieces.length) {
      await abandonPieceQueue(admin, existing.id);
    } else {
      await deliverRow(admin, { ...existing, payload: { ...(existing.payload || {}), pieces } }, now);
      const after = await findByDedupe(admin, dedupeKey);
      if (!after || after.status === "sent" || after.status === "failed") pieces = [];
      else pieces = await livePieceStamps(admin, booking.id, [...(after.payload?.pieces || [])]);
    }
  }
  const at = now.toISOString();
  for (const piece of incoming) {
    if (!piece.id || pieces.some((row) => row.id === piece.id)) continue;
    const kind = normalizePieceKind(piece.kind) || "other";
    pieces.push({ id: piece.id, kind, at });
  }
  pieces = await livePieceStamps(admin, booking.id, pieces);
  if (!pieces.length) return;
  const { data: sent } = await admin
    .from("crm_whatsapp_messages")
    .select("id")
    .eq("booking_id", booking.id)
    .eq("status", "sent")
    .like("dedupe_key", `pieces-sent:${booking.id}:%`)
    .gte("created_at", pieces[0].at)
    .limit(1);
  if (sent?.length) return;
  const [steps, customer] = await Promise.all([
    loadStaySteps(admin, booking.id),
    loadCustomer(admin, booking.customer_id),
  ]);
  const plans = planPiecesNotices({
    published: true,
    reference: booking.reference,
    destination: booking.destination,
    title: booking.title,
    items: steps,
    homeCity: customer?.city || null,
    pieces,
  });
  const plan = plans[0];
  if (!plan) return;
  await saveQueue(admin, {
    dedupeKey,
    customerId: booking.customer_id,
    bookingId: booking.id,
    templateKey: "pieces-queue",
    body: plan.body,
    payload: { pieces },
  });
}

export type FormalityAudience = "tous" | "client" | "voyageur";

export type FormalityRecipient = {
  qui: "client" | "voyageur";
  notifie: boolean;
  raison: string | null;
};

export type FormalityNotice = {
  iso: string;
  notifie: boolean;
  raison: string | null;
  destinataires: FormalityRecipient[];
};

export type FormalityNotifyOptions = {
  /** Voyageurs concernés par la pièce. Vide : le client seulement, sauf audience voyageur. */
  travelerIds?: string[];
  audience?: FormalityAudience;
  /** Pièce précise. Deux enfants : deux identifiants, deux fichiers. */
  documentId?: string;
  /** Renvoie même si ce fichier est déjà parti avec le nouveau modèle. */
  forcer?: boolean;
};

function grantAlreadySent(row: { status?: string | null; template_key?: string | null } | null) {
  if (!row) return false;
  return whatsappAcceptedStatus(row.status) && isVisaGrantTemplate(row.template_key);
}

function forcedGrantKey(base: string, previous: { status?: string | null; template_key?: string | null } | null, forcer: boolean) {
  if (grantAlreadySent(previous) && forcer) return `${base}:${Date.now()}`;
  return base;
}

function handset(value: string | null | undefined) {
  const text = (value || "").trim();
  if (!text) return null;
  return toE164(text, "FR");
}

function sameHandset(client: { phone: string | null; phone_secondary?: string | null }, phone: string | null) {
  const traveler = handset(phone);
  if (!traveler) return false;
  return [client.phone, client.phone_secondary].some((value) => handset(value) === traveler);
}

function summarizeFormality(iso: string, destinataires: FormalityRecipient[]): FormalityNotice {
  const notifie = destinataires.some((row) => row.notifie);
  const reasons = [...new Set(destinataires.map((row) => row.raison).filter((row): row is string => Boolean(row)))];
  return { iso, notifie, raison: notifie ? null : reasons[0] || "Message non parti.", destinataires };
}

function blockedNotice(iso: string, raison: string, options: FormalityNotifyOptions): FormalityNotice {
  const audience = options.audience ?? "tous";
  const destinataires: FormalityRecipient[] = [];
  if (audience !== "voyageur") destinataires.push({ qui: "client", notifie: false, raison });
  if (audience === "voyageur" || (audience === "tous" && options.travelerIds?.length)) {
    destinataires.push({ qui: "voyageur", notifie: false, raison });
  }
  if (!destinataires.length) destinataires.push({ qui: "client", notifie: false, raison });
  return summarizeFormality(iso, destinataires);
}

async function consentedCustomer(admin: Admin, phone: string) {
  const keys = [...new Set([phone.trim(), handset(phone)].filter((value): value is string => Boolean(value)))];
  const found: CustomerRow[] = [];
  for (const key of keys) {
    const [byPhone, bySecond] = await Promise.all([
      admin
        .from("crm_customers")
        .select("id, email, phone, phone_secondary, first_name, whatsapp_opt_in_at, whatsapp_opt_out_at")
        .eq("phone", key)
        .limit(5),
      admin
        .from("crm_customers")
        .select("id, email, phone, phone_secondary, first_name, whatsapp_opt_in_at, whatsapp_opt_out_at")
        .eq("phone_secondary", key)
        .limit(5),
    ]);
    found.push(...((byPhone.data || []) as CustomerRow[]), ...((bySecond.data || []) as CustomerRow[]));
  }
  const unique = [...new Map(found.map((row) => [row.id, row])).values()];
  return (
    unique.find(
      (row) => row.email && row.phone && proactiveWhatsappAllowed(row) && sameHandset(row, phone)
    ) || null
  );
}

async function loadTravellerHandset(admin: Admin, bookingId: string, travelerId: string) {
  const { data } = await admin
    .from("crm_booking_travelers")
    .select("id, booking_id, companion_id, is_account_holder, first_name")
    .eq("id", travelerId)
    .maybeSingle();
  const traveler = data as {
    id: string;
    booking_id: string;
    companion_id: string | null;
    is_account_holder: boolean;
    first_name: string | null;
  } | null;
  if (!traveler || traveler.booking_id !== bookingId) return null;
  let phone: string | null = null;
  if (traveler.companion_id) {
    const { data: companion } = await admin
      .from("crm_travel_companions")
      .select("phone")
      .eq("id", traveler.companion_id)
      .maybeSingle();
    phone = handset((companion as { phone?: string | null } | null)?.phone);
  }
  return { traveler, phone, firstName: (traveler.first_name || "").trim() };
}

/** Compagnon différent du client. Une fiche opt-in garde le bouton ; sinon le modèle sans lien. */
async function travelerTarget(admin: Admin, booking: CrmBooking, client: CustomerRow | null, travelerId: string) {
  const loaded = await loadTravellerHandset(admin, booking.id, travelerId);
  if (!loaded) return { kind: "skip" as const, raison: "La pièce n’est pas liée à un voyageur." };
  if (loaded.traveler.is_account_holder) return { kind: "same" as const };
  if (!loaded.phone) return { kind: "skip" as const, raison: "Le voyageur n’a pas de numéro WhatsApp." };
  if (client && sameHandset(client, loaded.phone)) return { kind: "same" as const };
  const consented = await consentedCustomer(admin, loaded.phone);
  if (consented && consented.id !== booking.customer_id) {
    return { kind: "send" as const, customerId: consented.id };
  }
  if (consented?.id === booking.customer_id) return { kind: "same" as const };
  return { kind: "plain" as const, firstName: loaded.firstName };
}

async function sendFormalityRecipient(
  admin: Admin,
  booking: CrmBooking,
  plan: { template: string; body: string; documentId?: string },
  input: {
    qui: "client" | "voyageur";
    dedupeKey: string;
    customerId: string;
    iso: string;
    travelerId?: string;
    forcer?: boolean;
  }
): Promise<FormalityRecipient> {
  const previous = await findByDedupe(admin, input.dedupeKey);
  if (grantAlreadySent(previous) && !input.forcer) return { qui: input.qui, notifie: false, raison: "Déjà envoyé." };
  const dedupeKey = forcedGrantKey(input.dedupeKey, previous, Boolean(input.forcer));
  const row = await saveQueue(admin, {
    dedupeKey,
    customerId: input.customerId,
    bookingId: booking.id,
    templateKey: plan.template,
    body: plan.body,
    payload: {
      iso: input.iso,
      ...(input.travelerId ? { travelerId: input.travelerId } : {}),
      ...(plan.documentId ? { documentId: plan.documentId } : {}),
    },
  });
  if (grantAlreadySent(row) && !input.forcer) return { qui: input.qui, notifie: false, raison: "Déjà envoyé." };
  await deliverRow(admin, row, new Date());
  const after = await findByDedupe(admin, dedupeKey);
  if (after?.status === "sent") return { qui: input.qui, notifie: true, raison: null };
  const fresh = await loadBooking(admin, booking.id);
  if (!fresh?.visible_to_client) return { qui: input.qui, notifie: false, raison: "Le séjour n’est pas visible." };
  const customer = await loadCustomer(admin, input.customerId);
  const quiet = input.qui === "voyageur" ? "Le voyageur n’a pas activé WhatsApp." : "Le client n’a pas activé WhatsApp.";
  if (!customer?.email || !customer.phone || !proactiveWhatsappAllowed(customer)) {
    return { qui: input.qui, notifie: false, raison: quiet };
  }
  if (after?.error) return { qui: input.qui, notifie: false, raison: after.error };
  return { qui: input.qui, notifie: false, raison: "Message non parti." };
}

/** Numéro du voyageur, sans fiche : le même fichier. Rien n’est mis en file si le modèle manque. */
async function sendPlainTraveller(
  admin: Admin,
  booking: CrmBooking,
  input: { dedupeKey: string; iso: string; travelerId: string; firstName: string; documentId?: string; forcer?: boolean }
): Promise<FormalityRecipient> {
  const previous = await findByDedupe(admin, input.dedupeKey);
  if (grantAlreadySent(previous) && !input.forcer) return { qui: "voyageur", notifie: false, raison: "Déjà envoyé." };
  const dedupeKey = forcedGrantKey(input.dedupeKey, previous, Boolean(input.forcer));
  const file = await loadGrantDocument(admin, booking, { iso: input.iso, travelerId: input.travelerId, documentId: input.documentId });
  const header = file ? visaGrantHeader(file.mime_type, file.file_name) : null;
  if (!file) return { qui: "voyageur", notifie: false, raison: VISA_GRANT_MISSING };
  if (!header) return { qui: "voyageur", notifie: false, raison: VISA_GRANT_UNSUPPORTED };
  if (!(await resolveVisaGrantContentSid(header))) {
    return { qui: "voyageur", notifie: false, raison: visaGrantPendingMessage(header) };
  }
  const body = visaGrantPreview(
    input.firstName,
    visaGrantAuthorizationName({ country: file.issuing_country, docType: file.doc_type })
  );
  if (!body) return { qui: "voyageur", notifie: false, raison: "Message non parti." };
  const row = await saveQueue(admin, {
    dedupeKey,
    customerId: booking.customer_id,
    bookingId: booking.id,
    templateKey: visaGrantTemplateForHeader(header),
    body,
    payload: { iso: input.iso, travelerId: input.travelerId, documentId: file.id },
  });
  if (grantAlreadySent(row) && !input.forcer) return { qui: "voyageur", notifie: false, raison: "Déjà envoyé." };
  const failure = await deliverGrant(admin, row, booking, (await loadTravellerHandset(admin, booking.id, input.travelerId))?.phone || null, input.firstName);
  if (!failure) return { qui: "voyageur", notifie: true, raison: null };
  return { qui: "voyageur", notifie: false, raison: failure };
}

/** WhatsApp « formalité prête ». Client et voyageur ont chacun leur envoi et leur dédoublonnage. */
export async function notifyFormalitiesReady(
  bookingId: string,
  countries: string[],
  admin: Admin = createServiceClient(),
  options: FormalityNotifyOptions = {}
): Promise<FormalityNotice[]> {
  const booking = await loadBooking(admin, bookingId);
  if (!booking) {
    return countries.map((iso) => blockedNotice(iso.trim().toUpperCase(), "Dossier introuvable.", options));
  }
  if (!booking.visible_to_client) {
    return countries.map((iso) => blockedNotice(iso.trim().toUpperCase(), "Le séjour n’est pas visible.", options));
  }
  const { data: paperRows } = await admin
    .from("crm_travel_documents")
    .select(GRANT_COLUMNS)
    .eq("customer_id", booking.customer_id)
    .in("doc_type", ["visa", "eta"]);
  const papers = (paperRows || []) as VisaGrantCandidate[];
  const filed = new Set(
    papers
      .filter((row) => row.issuing_country && (!row.booking_id || row.booking_id === booking.id))
      .map((row) => String(row.issuing_country).toUpperCase())
  );
  const audience = options.audience ?? "tous";
  const travelerIds = [...new Set((options.travelerIds || []).map((id) => id.trim()).filter(Boolean))];
  const results: FormalityNotice[] = [];
  for (const iso of countries) {
    const code = iso.trim().toUpperCase();
    try {
      if (!/^[A-Z]{2}$/.test(code)) {
        results.push(blockedNotice(code, "Pays émetteur manquant.", options));
        continue;
      }
      if (!filed.has(code)) {
        results.push(blockedNotice(code, "La pièce n’est pas dans l’espace.", options));
        continue;
      }
      if (!safeFormalityName(entryForFrenchPassport(code).formality)) {
        results.push(blockedNotice(code, "Formalité inconnue pour ce pays.", options));
        continue;
      }
      const client = await loadCustomer(admin, booking.customer_id);
      const planForFile = (
        file: VisaGrantCandidate | null | undefined,
        greeting?: string | null
      ): { error: string } | { template: string; body: string; documentId: string } => {
        const header = file ? visaGrantHeader(file.mime_type, file.file_name) : null;
        const body = header
          ? visaGrantPreview(greeting, visaGrantAuthorizationName({ country: file?.issuing_country, docType: file?.doc_type }))
          : null;
        if (!file?.id || !header || !body) {
          return { error: !file ? VISA_GRANT_MISSING : !header ? VISA_GRANT_UNSUPPORTED : "Message non parti." };
        }
        return { template: visaGrantTemplateForHeader(header), body, documentId: file.id };
      };
      const filesFor = (travelerId?: string) => {
        if (options.documentId) {
          const one = papers.find((row) => row.id === options.documentId);
          return one ? [one] : [];
        }
        if (travelerId) {
          const file = pickVisaGrantFile(papers, { country: code, travelerId, bookingId: booking.id });
          return file ? [file] : [];
        }
        if (travelerIds.length) {
          const chosen = travelerIds
            .map((id) => pickVisaGrantFile(papers, { country: code, travelerId: id, bookingId: booking.id }))
            .filter((row): row is VisaGrantCandidate => Boolean(row));
          return [...new Map(chosen.map((row) => [row.id, row])).values()];
        }
        const file = pickVisaGrantFile(papers, { country: code, bookingId: booking.id });
        return file ? [file] : [];
      };
      const destinataires: FormalityRecipient[] = [];
      if (audience !== "voyageur") {
        const clientFiles = filesFor();
        if (!clientFiles.length) {
          destinataires.push({ qui: "client", notifie: false, raison: VISA_GRANT_MISSING });
        }
        for (const file of clientFiles) {
          const plan = planForFile(file, client?.first_name);
          if ("error" in plan) {
            destinataires.push({ qui: "client", notifie: false, raison: plan.error });
            continue;
          }
          try {
            destinataires.push(
              await sendFormalityRecipient(admin, booking, plan, {
                qui: "client",
                dedupeKey: visaGrantDedupeKey(booking.id, file.id),
                customerId: booking.customer_id,
                iso: code,
                forcer: options.forcer,
              })
            );
          } catch (err) {
            console.error("[concierge] formalité", err instanceof Error ? err.message : "error");
            destinataires.push({ qui: "client", notifie: false, raison: "Message non parti." });
          }
        }
      }
      if (audience !== "client") {
        if (!travelerIds.length && audience === "voyageur") {
          destinataires.push({ qui: "voyageur", notifie: false, raison: "La pièce n’est pas liée à un voyageur." });
        }
        for (const travelerId of travelerIds) {
          try {
            const target = await travelerTarget(admin, booking, client, travelerId);
            const travelerFile = filesFor(travelerId)[0];
            const travelerPlan = planForFile(travelerFile, target.kind === "plain" ? target.firstName : client?.first_name);
            if (target.kind === "same") {
              if (audience === "voyageur") {
                if ("error" in travelerPlan || !travelerFile) {
                  destinataires.push({ qui: "voyageur", notifie: false, raison: "error" in travelerPlan ? travelerPlan.error : VISA_GRANT_MISSING });
                } else {
                  destinataires.push(
                    await sendFormalityRecipient(admin, booking, travelerPlan, {
                      qui: "voyageur",
                      dedupeKey: visaGrantDedupeKey(booking.id, travelerFile.id),
                      customerId: booking.customer_id,
                      iso: code,
                      travelerId,
                      forcer: options.forcer,
                    })
                  );
                }
              } else {
                destinataires.push({ qui: "voyageur", notifie: false, raison: "Même numéro que le client." });
              }
              continue;
            }
            if (target.kind === "skip") {
              destinataires.push({ qui: "voyageur", notifie: false, raison: target.raison });
              continue;
            }
            if (target.kind === "plain") {
              if ("error" in travelerPlan || !travelerFile) {
                destinataires.push({ qui: "voyageur", notifie: false, raison: "error" in travelerPlan ? travelerPlan.error : VISA_GRANT_MISSING });
              } else {
                destinataires.push(
                  await sendPlainTraveller(admin, booking, {
                    dedupeKey: visaGrantDedupeKey(booking.id, travelerPlan.documentId, travelerId),
                    iso: code,
                    travelerId,
                    firstName: target.firstName,
                    documentId: travelerPlan.documentId,
                    forcer: options.forcer,
                  })
                );
              }
              continue;
            }
            if ("error" in travelerPlan) {
              destinataires.push({ qui: "voyageur", notifie: false, raison: travelerPlan.error });
              continue;
            }
            destinataires.push(
              await sendFormalityRecipient(admin, booking, travelerPlan, {
                qui: "voyageur",
                dedupeKey: visaGrantDedupeKey(booking.id, travelerPlan.documentId, travelerId),
                customerId: target.customerId,
                iso: code,
                travelerId,
                forcer: options.forcer,
              })
            );
          } catch (err) {
            console.error("[concierge] formalité", err instanceof Error ? err.message : "error");
            destinataires.push({ qui: "voyageur", notifie: false, raison: "Message non parti." });
          }
        }
      }
      results.push(summarizeFormality(code, destinataires));
    } catch (err) {
      console.error("[concierge] formalité", err instanceof Error ? err.message : "error");
      results.push(blockedNotice(code, "Message non parti.", options));
    }
  }
  return results;
}

export async function remindMissingPieces(bookingId: string, now = new Date(), admin: Admin = createServiceClient()) {
  const booking = await loadBooking(admin, bookingId);
  if (!booking?.visible_to_client) return;
  const reviewed = await missingPlans(admin, booking, now);
  if (reviewed.passportDoubt) await notePassportDoubt(admin, booking);
  for (const plan of reviewed.plans) {
    const row = await saveQueue(admin, {
      dedupeKey: plan.dedupe,
      customerId: booking.customer_id,
      bookingId: booking.id,
      templateKey: plan.template,
      body: plan.body,
      payload: {},
    });
    if (row.status === "sent") continue;
    await deliverRow(admin, row, now);
  }
}

export async function deliverQueuedConcierge(now: Date, admin: Admin) {
  const { data } = await admin
    .from("crm_whatsapp_messages")
    .select("id, customer_id, booking_id, dedupe_key, template_key, body, status, payload")
    .eq("status", "queued")
    .order("created_at")
    .limit(40);
  for (const row of (data || []) as QueueRow[]) {
    try {
      await deliverRow(admin, row, now);
    } catch (err) {
      quiet(err);
    }
  }
  return (data || []).length;
}

export async function flushConcierge(now = new Date()) {
  const admin = createServiceClient();
  const queued = await deliverQueuedConcierge(now, admin);
  const today = now.toISOString().slice(0, 10);
  const { data: bookings } = await admin
    .from("crm_bookings")
    .select("id")
    .eq("visible_to_client", true)
    .gte("start_date", today)
    .order("start_date")
    .limit(30);
  let reminded = 0;
  for (const booking of (bookings || []) as { id: string }[]) {
    try {
      await remindMissingPieces(booking.id, now);
      reminded += 1;
    } catch (err) {
      quiet(err);
    }
  }
  return { queued, reminded };
}

export async function safeConcierge(task: () => Promise<unknown>) {
  try {
    await task();
  } catch (err) {
    quiet(err);
  }
}
