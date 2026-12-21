import "server-only";
import { noteWhatsappBotMessage } from "./whatsapp-bot-webhook";

import type { SupabaseClient } from "@supabase/supabase-js";
import { toAuditRow } from "./audit-events";
import { pieceEstRetiree } from "./dossier-piece";
import { downloadCrmFile } from "./files";
import { freeMessageSignedPath } from "./free-message-link";
import { pdfPlainText } from "./pdf-raster";
import {
  planRailTicketSends,
  railTicketFields,
  type RailCardFace,
  type RailDocumentFace,
  type RailTicketSend,
} from "./rail-ticket";
import {
  boardingPassAlreadySent,
  flightTicketFields,
  planFlightTicketSends,
  type FlightCardFace,
} from "./flight-ticket-send";
import { resolveTrainBilletSid } from "./train-billet-whatsapp";
import { flightTicketLabel, railTicketLabel, ticketFallbackPlace, ticketPassengerPhrase, type TicketPerson } from "./ticket-passenger";
import { toE164 } from "./phone";
import { timezoneForCity } from "./stay-timezone";
import { timezoneForIata } from "./airport-time";
import { sendContentTemplate } from "./whatsapp";
import { sendGuardedContentTemplate } from "./whatsapp-dispatch";
import { proactiveWhatsappAllowed } from "./whatsapp-concierge";
import {
  lot2LogicalKey,
  lot2Preview,
  resolveLot2Sid,
  trainDepartH24Variables,
  volDepartH24Variables,
} from "./lot2-whatsapp";
import { flightClockLabel } from "./flight-watch";

const SENT = new Set(["sent", "delivered", "read", "queued"]);
const HOUR = 60 * 60 * 1000;

type ItemRow = {
  id: string;
  booking_id: string;
  title?: string | null;
  supplier?: string | null;
  start_at?: string | null;
  visible_to_client?: boolean | null;
  lifecycle?: string | null;
  details?: Record<string, unknown> | null;
};

type BookingRow = {
  id: string;
  reference?: string | null;
  customer_id?: string | null;
  status?: string | null;
  visible_to_client?: boolean | null;
  archived_at?: string | null;
};

type CustomerRow = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  whatsapp_opt_in_at?: string | null;
  whatsapp_opt_out_at?: string | null;
};

type Recipient = {
  customerId: string;
  phone: string;
  firstName: string;
};

type TravelerRow = {
  id: string;
  booking_id: string;
  companion_id?: string | null;
  is_account_holder?: boolean | null;
  first_name?: string | null;
  last_name?: string | null;
  whatsapp_travel_updates?: boolean | null;
};

type CompanionRow = {
  id: string;
  phone?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  whatsapp_opt_out_at?: string | null;
};

type DocumentRow = {
  id: string;
  booking_id: string;
  booking_item_id?: string | null;
  kind?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
  storage_path?: string | null;
  extracted?: unknown;
};

type MessageRow = {
  id?: string;
  dedupe_key?: string | null;
  status?: string | null;
  created_at?: string | null;
  customer_id?: string | null;
  direction?: string | null;
};

export type RailTicketRunResult = {
  ok: true;
  essai: boolean;
  prevus: number;
  envoyes: number;
  deja: number;
  ignores: number;
  sans_modele: number;
  echecs: number;
  trains: string[];
};

type SendDeps = {
  now: Date;
  dryRun: boolean;
  readText: (storagePath: string) => Promise<string>;
  sendTemplate: (input: { phone: string; contentSid: string; variables: Record<string, string> | null }) => Promise<{ ok: true; sid: string } | { ok: false; detail?: string; reason?: string }>;
  signFree: (documentId: string, filename: string) => string | null;
  resolveTrainSid: () => Promise<string | null>;
  resolveVoyageSid: () => Promise<string | null>;
  resolveFlightH24Sid: () => Promise<string | null>;
  resolveTrainH24Sid: () => Promise<string | null>;
  guarded: boolean;
};

function quiet(error: { message?: string } | null, label: string) {
  const message = error?.message || label;
  console.error("[billet-train]", message.replace(/https?:\/\/\S+/g, "").replace(/\+?\d{8,}/g, "").slice(0, 160));
}

function asCard(row: ItemRow): RailCardFace {
  const details = row.details || {};
  const lifecycle = row.lifecycle || "";
  return {
    id: row.id,
    title: row.title || "",
    supplier: row.supplier || null,
    startAt: row.start_at || null,
    visible: row.visible_to_client !== false,
    hidden: details.client_hidden === true,
    cancelled: lifecycle === "cancelled" || lifecycle === "superseded",
    details,
  };
}

function storedText(extracted: unknown) {
  if (!extracted || typeof extracted !== "object" || Array.isArray(extracted)) return "";
  const text = (extracted as { text?: unknown }).text;
  return typeof text === "string" ? text : "";
}

async function rowsOf<T>(query: PromiseLike<{ data: T[] | null; error: { message?: string } | null }>) {
  const result = await query;
  if (result.error) {
    quiet(result.error, "lecture");
    return [] as T[];
  }
  return result.data || [];
}

function defaultDeps(now: Date, dryRun: boolean): SendDeps {
  return {
    now,
    dryRun,
    readText: async (storagePath) => {
      const file = await downloadCrmFile(storagePath);
      const text = await pdfPlainText(file.bytes);
      return text.text || "";
    },
    sendTemplate: (input) => sendContentTemplate(input),
    signFree: (documentId, filename) => freeMessageSignedPath(documentId, filename),
    resolveTrainSid: () => resolveTrainBilletSid(),
    resolveVoyageSid: async () => null,
    resolveFlightH24Sid: () => resolveLot2Sid("vol_depart_h24"),
    resolveTrainH24Sid: () => resolveLot2Sid("train_depart_h24"),
    guarded: true,
  };
}

function routeEnds(route: string, details: Record<string, unknown>) {
  const from = typeof details.from === "string" ? details.from : typeof details.city_from === "string" ? details.city_from : "";
  const to = typeof details.to === "string" ? details.to : typeof details.city_to === "string" ? details.city_to : "";
  if (from && to) return { from, to };
  const parts = route.split(/\s*(?:→|->)\s*/);
  return { from: (parts[0] || route).trim(), to: (parts[1] || "").trim() };
}

function clockOf(iso: string | null | undefined) {
  return flightClockLabel(iso) || "";
}

async function remember(
  admin: SupabaseClient,
  input: {
    customerId: string;
    bookingId: string;
    phone: string | null;
    key: string;
    status: string;
    templateKey: string;
    body: string;
    sid: string | null;
    documentId: string;
    itemId: string;
    mediaPath?: string | null;
    passenger?: string | null;
    error?: string | null;
  }
) {
  const existing = await admin
    .from("crm_whatsapp_messages")
    .select("id, status")
    .eq("dedupe_key", input.key)
    .maybeSingle();
  const row = {
    customer_id: input.customerId,
    booking_id: input.bookingId,
    direction: "outbound",
    template_key: input.templateKey,
    body: input.body,
    twilio_sid: input.sid,
    status: input.status,
    phone: input.phone,
    error: input.error || null,
    dedupe_key: input.key,
    media_path: input.mediaPath || null,
    payload: { document_id: input.documentId, booking_item_id: input.itemId, passenger: input.passenger || null },
  };
  const prior = existing.data as { id?: string; status?: string } | null;
  if (prior?.id && SENT.has(String(prior.status || "")) && prior.status !== "queued") return "deja" as const;
  const write = prior?.id
    ? await admin.from("crm_whatsapp_messages").update(row).eq("id", prior.id)
    : await admin.from("crm_whatsapp_messages").insert(row);
  if (write.error) {
    if (write.error.code === "23505") return "deja" as const;
    quiet(write.error, "journal");
    return "echec" as const;
  }
  if (input.status === "sent") {
    const stored = prior?.id
      ? prior.id
      : ((await admin.from("crm_whatsapp_messages").select("id").eq("dedupe_key", input.key).maybeSingle()).data as { id?: string } | null)?.id;
    noteWhatsappBotMessage(stored);
  }
  return "ecrit" as const;
}

/** Cron. Visible seulement, opt-in, sans changer la visibilité des pièces. */
export async function runRailTickets(
  admin: SupabaseClient,
  options?: Partial<SendDeps> & { now?: Date; dryRun?: boolean }
): Promise<RailTicketRunResult> {
  const now = options?.now || new Date();
  const deps = {
    ...defaultDeps(now, options?.dryRun === true),
    ...options,
    now,
    dryRun: options?.dryRun === true,
    guarded: options?.sendTemplate ? false : options?.guarded !== false,
  };
  const empty: RailTicketRunResult = {
    ok: true,
    essai: deps.dryRun,
    prevus: 0,
    envoyes: 0,
    deja: 0,
    ignores: 0,
    sans_modele: 0,
    echecs: 0,
    trains: [],
  };
  const from = new Date(now.getTime() - 12 * HOUR).toISOString();
  const to = new Date(now.getTime() + 36 * HOUR).toISOString();
  const items = await rowsOf<ItemRow & { kind?: string | null }>(
    admin
      .from("crm_booking_items")
      .select("id, booking_id, title, supplier, start_at, visible_to_client, lifecycle, details, kind")
      .in("kind", ["rail", "flight"])
      .gte("start_at", from)
      .lte("start_at", to)
      .limit(400)
  );
  if (!items.length) return empty;
  const bookingIds = [...new Set(items.map((row) => row.booking_id))];
  const bookings = await rowsOf<BookingRow>(
    admin
      .from("crm_bookings")
      .select("id, reference, customer_id, status, visible_to_client, archived_at")
      .in("id", bookingIds)
      .eq("visible_to_client", true)
      .neq("status", "cancelled")
      .is("archived_at", null)
  );
  const openBookings = bookings.filter((row) => row.visible_to_client && !row.archived_at && row.status !== "cancelled");
  if (!openBookings.length) return empty;
  const openIds = new Set(openBookings.map((row) => row.id));
  const cardsByBooking = new Map<string, RailCardFace[]>();
  const flightsByBooking = new Map<string, FlightCardFace[]>();
  for (const item of items) {
    if (!openIds.has(item.booking_id)) continue;
    if (item.kind === "flight") {
      const list = flightsByBooking.get(item.booking_id) || [];
      const details = item.details || {};
      const lifecycle = item.lifecycle || "";
      list.push({
        id: item.id,
        title: item.title || "",
        supplier: item.supplier || null,
        startAt: item.start_at || null,
        visible: item.visible_to_client !== false,
        hidden: details.client_hidden === true,
        cancelled: lifecycle === "cancelled" || lifecycle === "superseded",
        details,
      });
      flightsByBooking.set(item.booking_id, list);
      continue;
    }
    const list = cardsByBooking.get(item.booking_id) || [];
    list.push(asCard(item));
    cardsByBooking.set(item.booking_id, list);
  }
  const customerIds = [...new Set(openBookings.map((row) => row.customer_id).filter((id): id is string => Boolean(id)))];
  const customers = await rowsOf<CustomerRow>(
    admin
      .from("crm_customers")
      .select("id, first_name, last_name, phone, whatsapp_opt_in_at, whatsapp_opt_out_at")
      .in("id", customerIds)
  );
  const customerById = new Map(customers.map((row) => [row.id, row]));
  const travelers = await rowsOf<TravelerRow>(
    admin
      .from("crm_booking_travelers")
      .select("id, booking_id, companion_id, is_account_holder, first_name, last_name, whatsapp_travel_updates")
      .in(
        "booking_id",
        openBookings.map((row) => row.id)
      )
  );
  const companionIds = [...new Set(travelers.map((row) => row.companion_id).filter((id): id is string => Boolean(id)))];
  const companions = companionIds.length
    ? await rowsOf<CompanionRow>(
        admin.from("crm_travel_companions").select("id, phone, first_name, last_name, whatsapp_opt_out_at").in("id", companionIds)
      )
    : [];
  const companionById = new Map(companions.map((row) => [row.id, row]));
  const recipientsByBooking = new Map<string, Recipient[]>();
  for (const booking of openBookings) {
    const customer = customerById.get(booking.customer_id || "");
    const recipients: Recipient[] = [];
    const seen = new Set<string>();
    const holderPhone = customer?.phone ? toE164(customer.phone, "FR") : null;
    if (customer && holderPhone && proactiveWhatsappAllowed(customer)) {
      recipients.push({
        customerId: customer.id,
        phone: holderPhone,
        firstName: customer.first_name || "",
      });
      seen.add(holderPhone);
    } else if (customer) {
      quiet(null, `pas de destinataire titulaire ${booking.reference || booking.id}`);
    }
    for (const traveler of travelers.filter((row) => row.booking_id === booking.id)) {
      if (traveler.is_account_holder || traveler.whatsapp_travel_updates === false || !traveler.companion_id) continue;
      const companion = companionById.get(traveler.companion_id);
      const phone = companion?.phone ? toE164(companion.phone, "FR") : null;
      if (!companion || !phone || companion.whatsapp_opt_out_at) {
        quiet(null, `voyageur sans WhatsApp ${booking.reference || booking.id}`);
        continue;
      }
      if (seen.has(phone)) continue;
      seen.add(phone);
      recipients.push({
        customerId: customer?.id || booking.customer_id || "",
        phone,
        firstName: companion.first_name || traveler.first_name || "",
      });
    }
    recipientsByBooking.set(booking.id, recipients);
  }
  const readyBookings = openBookings.filter((booking) => (recipientsByBooking.get(booking.id) || []).length > 0);
  if (!readyBookings.length) {
    if (!deps.dryRun) {
      for (const booking of openBookings) {
        await admin.from("crm_audit_events").insert(
          toAuditRow({
            actorKind: "auto",
            action: "whatsapp_billet_abandon",
            bookingId: booking.id,
            customerId: booking.customer_id || null,
            summary: "Billet non envoyé : aucun voyageur joignable par WhatsApp",
            detail: { motif: "pas_de_numero_ou_optin" },
            source: "billet_train",
          })
        );
      }
    }
    return { ...empty, ignores: openBookings.length };
  }

  const documents = await rowsOf<DocumentRow>(
    admin
      .from("crm_booking_documents")
      .select("id, booking_id, booking_item_id, kind, file_name, mime_type, storage_path, extracted")
      .in("booking_id", readyBookings.map((row) => row.id))
      .limit(400)
  );
  const texts = new Map<string, string>();
  let reads = 0;
  for (const doc of documents) {
    if (reads >= 40) break;
    if (pieceEstRetiree(doc.extracted)) continue;
    const cached = storedText(doc.extracted);
    if (cached.trim()) {
      texts.set(doc.id, cached);
      continue;
    }
    if (!doc.storage_path) continue;
    const mime = (doc.mime_type || "").toLowerCase();
    const name = (doc.file_name || "").toLowerCase();
    if (!mime.includes("pdf") && !name.endsWith(".pdf")) continue;
    reads += 1;
    try {
      texts.set(doc.id, await deps.readText(doc.storage_path));
    } catch {
      texts.set(doc.id, "");
    }
  }

  const trainSid = await deps.resolveTrainSid();
  const flightH24 = await deps.resolveFlightH24Sid();
  const trainH24 = await deps.resolveTrainH24Sid();
  const travelersByBooking = new Map<string, TicketPerson[]>();
  for (const booking of readyBookings) {
    const customer = customerById.get(booking.customer_id || "");
    const people: TicketPerson[] = [];
    if (customer) people.push({ firstName: customer.first_name || "", lastName: customer.last_name || "" });
    for (const traveler of travelers.filter((row) => row.booking_id === booking.id)) {
      const companion = traveler.companion_id ? companionById.get(traveler.companion_id) : undefined;
      people.push({
        firstName: companion?.first_name || traveler.first_name || "",
        lastName: companion?.last_name || traveler.last_name || "",
      });
    }
    travelersByBooking.set(booking.id, people);
  }
  const docsById = new Map(documents.map((doc) => [doc.id, doc]));
  const priorMessages = await rowsOf<{
    booking_id?: string | null;
    status?: string | null;
    template_key?: string | null;
    body?: string | null;
    payload?: { document_id?: string; booking_item_id?: string } | null;
  }>(
    admin
      .from("crm_whatsapp_messages")
      .select("booking_id, status, template_key, body, payload")
      .in("booking_id", readyBookings.map((row) => row.id))
      .in("template_key", ["carte_embarquement", "cartes_embarquement"])
      .limit(800)
  );

  const planned: {
    booking: BookingRow;
    recipient: Recipient;
    send: RailTicketSend;
    flight: boolean;
  }[] = [];
  for (const booking of readyBookings) {
    const recipients = recipientsByBooking.get(booking.id) || [];
    const docs: RailDocumentFace[] = documents
      .filter((doc) => doc.booking_id === booking.id)
      .map((doc) => ({
        id: doc.id,
        itemId: doc.booking_item_id || null,
        linkedKind: null,
        kind: doc.kind || null,
        fileName: doc.file_name || null,
        mime: doc.mime_type || null,
        text: texts.get(doc.id) ?? storedText(doc.extracted),
        retired: pieceEstRetiree(doc.extracted),
      }));
    const sends = planRailTicketSends({
      now: now.getTime(),
      bookingVisible: true,
      customerReady: true,
      cards: cardsByBooking.get(booking.id) || [],
      documents: docs,
      resolveCity: (city) => timezoneForCity(city),
    });
    const flightSends = planFlightTicketSends({
      now: now.getTime(),
      bookingVisible: true,
      customerReady: true,
      cards: flightsByBooking.get(booking.id) || [],
      documents: docs.map((doc) => ({
        id: doc.id,
        itemId: doc.itemId,
        kind: doc.kind,
        fileName: doc.fileName,
        mime: doc.mime,
        retired: doc.retired,
      })),
    });
    for (const recipient of recipients) {
      for (const send of sends) {
        planned.push({
          booking,
          recipient,
          send: {
            ...send,
            dedupeKey: `${send.dedupeKey}:${recipient.phone.replace(/\D/g, "").slice(-12)}`.slice(0, 180),
          },
          flight: false,
        });
      }
      for (const send of flightSends) {
        planned.push({
          booking,
          recipient,
          send: {
            itemId: send.itemId,
            documentId: send.documentId,
            dedupeKey: `${send.dedupeKey}:${recipient.phone.replace(/\D/g, "").slice(-12)}`.slice(0, 180),
            train: send.flight,
            route: send.route,
            when: send.when,
            place: "",
            filename: send.filename,
            boardingPassKind: false,
            instant: send.instant,
          },
          flight: true,
        });
      }
    }
  }
  planned.sort((a, b) => a.send.instant - b.send.instant || a.send.documentId.localeCompare(b.send.documentId));

  const result: RailTicketRunResult = { ...empty, prevus: planned.length };
  const covered = new Set<string>();
  const trains = new Set<string>();
  let delivered = 0;
  for (const row of planned) {
    if (delivered >= 24 && !deps.dryRun) break;
    const reference = row.booking.reference || "";
    trains.add([reference, row.send.train].filter(Boolean).join(" · "));
    const cardDetails = row.flight
      ? (flightsByBooking.get(row.booking.id) || []).find((item) => item.id === row.send.itemId)?.details || {}
      : (cardsByBooking.get(row.booking.id) || []).find((item) => item.id === row.send.itemId)?.details || {};
    const ends = routeEnds(row.send.route, cardDetails);
    const mediaReady = deps.signFree(row.send.documentId, row.send.filename);
    const flightVars =
      row.flight && flightH24 && mediaReady
        ? volDepartH24Variables({
            firstName: row.recipient.firstName,
            flight: row.send.train,
            departClock: clockOf(row.send.when) || row.send.when,
            departPlace: [ends.from, typeof cardDetails.terminal === "string" ? cardDetails.terminal : ""].filter(Boolean).join(" · "),
            arrivePlace: ends.to,
            arriveClock: clockOf(typeof cardDetails.arrival_at === "string" ? cardDetails.arrival_at : null),
            reference: typeof cardDetails.pnr === "string" ? cardDetails.pnr : "",
            mediaPath: mediaReady,
          })
        : null;
    const trainVars =
      !row.flight && trainH24 && mediaReady
        ? trainDepartH24Variables({
            firstName: row.recipient.firstName,
            train: row.send.train,
            departClock: clockOf(row.send.when) || row.send.when,
            departStation: ends.from,
            arriveStation: ends.to,
            arriveClock: "",
            reference: typeof cardDetails.pnr === "string" ? cardDetails.pnr : "",
            mediaPath: mediaReady,
          })
        : null;
    const useH24 = row.flight ? Boolean(flightH24 && flightVars) : Boolean(trainH24 && trainVars);
    const fallbackTrain = !row.flight && !trainH24 && Boolean(trainSid);
    if (
      row.flight &&
      boardingPassAlreadySent({
        itemId: row.send.itemId,
        flight: row.send.train,
        documents: documents
          .filter((item) => item.booking_id === row.booking.id)
          .map((item) => ({ id: item.id, itemId: item.booking_item_id, kind: item.kind, fileName: item.file_name })),
        messages: priorMessages.filter((item) => item.booking_id === row.booking.id),
      })
    ) {
      result.deja += 1;
      const coverKey = `${row.booking.id}:${row.send.itemId}`;
      if (!deps.dryRun && !covered.has(coverKey)) {
        covered.add(coverKey);
        await admin.from("crm_audit_events").insert(
          toAuditRow({
            actorKind: "auto",
            action: "whatsapp_billet_couvert",
            bookingId: row.booking.id,
            customerId: row.recipient.customerId,
            summary: "Billet d’avion non renvoyé : carte d’embarquement déjà envoyée",
            detail: { document_id: row.send.documentId, booking_item_id: row.send.itemId, motif: "carte_embarquement_deja_envoyee" },
            source: "billet_avion",
          })
        );
      }
      continue;
    }
    if (row.flight && !useH24) {
      result.sans_modele += 1;
      if (!deps.dryRun) {
        await remember(admin, {
          customerId: row.recipient.customerId,
          bookingId: row.booking.id,
          phone: row.recipient.phone,
          key: row.send.dedupeKey,
          status: "failed",
          templateKey: "vol_depart_h24",
          body: "Modèle WhatsApp vol_depart_h24 indisponible",
          sid: null,
          documentId: row.send.documentId,
          itemId: row.send.itemId,
          error: "modele introuvable",
        });
      }
      continue;
    }
    if (!useH24 && !fallbackTrain) {
      result.sans_modele += 1;
      if (!deps.dryRun) {
        await remember(admin, {
          customerId: row.recipient.customerId,
          bookingId: row.booking.id,
          phone: row.recipient.phone,
          key: row.send.dedupeKey,
          status: "failed",
          templateKey: "sans_modele",
          body: "Modèle WhatsApp introuvable",
          sid: null,
          documentId: row.send.documentId,
          itemId: row.send.itemId,
          error: "modele introuvable",
        });
        await admin.from("crm_audit_events").insert(
          toAuditRow({
            actorKind: "auto",
            action: "whatsapp_billet_abandon",
            bookingId: row.booking.id,
            customerId: row.recipient.customerId,
            summary: "Billet non envoyé : modèle WhatsApp introuvable",
            detail: { motif: "sans_modele", document_id: row.send.documentId },
            source: row.flight ? "billet_avion" : "billet_train",
          })
        );
      }
      continue;
    }
    const flightFields = row.flight
      ? flightTicketFields({
          firstName: row.recipient.firstName,
          flight: row.send.train,
          route: row.send.route,
          when: row.send.when,
        })
      : null;
    const fields = row.flight
      ? flightFields
        ? {
            firstName: flightFields.firstName,
            train: flightFields.flight,
            route: flightFields.route,
            when: flightFields.when,
            place: row.send.place || "indiqué sur le billet",
          }
        : null
      : railTicketFields({
          firstName: row.recipient.firstName,
          train: row.send.train,
          route: row.send.route,
          when: row.send.when,
          place: row.send.place,
        });
    if (!fields) {
      result.ignores += 1;
      quiet(null, `champs incomplets ${row.booking.reference || row.booking.id}`);
      continue;
    }
    const doc = docsById.get(row.send.documentId);
    const card = row.flight
      ? (flightsByBooking.get(row.booking.id) || []).find((item) => item.id === row.send.itemId)
      : (cardsByBooking.get(row.booking.id) || []).find((item) => item.id === row.send.itemId);
    const passenger = ticketPassengerPhrase({
      fileName: doc?.file_name,
      text: texts.get(row.send.documentId) ?? storedText(doc?.extracted),
      extracted: doc?.extracted,
      cardPassengers: card?.details?.passengers,
      travelers: travelersByBooking.get(row.booking.id) || [],
    });
    const details = card?.details || {};
    const fallbackPlace = ticketFallbackPlace({
      passenger,
      seat: typeof details.seat === "string" ? details.seat : "",
      pnr: typeof details.pnr === "string" ? details.pnr : "",
      place: row.flight ? "" : fields.place,
    });
    const label = row.flight
      ? flightTicketLabel({
          flight: fields.train,
          airline: typeof details.airline === "string" ? details.airline : card && "supplier" in card ? card.supplier : "",
          title: card?.title,
        })
      : railTicketLabel(fields.train);
    const prior = await admin
      .from("crm_whatsapp_messages")
      .select("id, status, created_at")
      .eq("dedupe_key", row.send.dedupeKey)
      .maybeSingle();
    const priorRow = prior.data as MessageRow | null;
    if (priorRow && SENT.has(String(priorRow.status || "")) && priorRow.status !== "queued") {
      result.deja += 1;
      continue;
    }
    if (priorRow?.status === "queued") {
      const at = new Date(priorRow.created_at || 0).getTime();
      if (Number.isFinite(at) && now.getTime() - at < 15 * 60 * 1000) {
        result.deja += 1;
        continue;
      }
    }
    if (deps.dryRun) continue;

    const signedPath = mediaReady;
    const h24Vars = row.flight ? flightVars : trainVars;
    const h24Name = row.flight ? "vol_depart_h24" : "train_depart_h24";
    const h24Sid = row.flight ? flightH24 : trainH24;
    const plannedSend =
      useH24 && h24Vars && h24Sid
        ? {
            templateKey: h24Name,
            contentSid: h24Sid,
            variables: h24Vars,
            preview: lot2Preview(h24Name, h24Vars) || "",
          }
        : signedPath && fallbackTrain && trainSid
          ? {
              templateKey: "train_billet",
              contentSid: trainSid,
              variables: {
                "1": fields.firstName,
                "2": label,
                "3": fields.route,
                "4": fields.when,
                "5": fallbackPlace,
                "6": signedPath,
              },
              preview: `Bonjour ${fields.firstName},\n\nVotre billet ${label} est là.\nTrajet : ${fields.route}, départ ${fields.when}.`,
            }
          : null;
    const storedPath = (doc?.storage_path || "").trim() || null;
    if (!signedPath || !plannedSend) {
      result.echecs += 1;
      quiet(null, "lien du billet impossible");
      continue;
    }
    const claimed = await remember(admin, {
      customerId: row.recipient.customerId,
      bookingId: row.booking.id,
      phone: row.recipient.phone,
      key: row.send.dedupeKey,
      status: "queued",
      templateKey: plannedSend.templateKey,
      body: plannedSend.preview,
      sid: null,
      documentId: row.send.documentId,
      itemId: row.send.itemId,
      mediaPath: storedPath,
      passenger,
    });
    if (claimed === "deja") {
      result.deja += 1;
      continue;
    }
    if (claimed === "echec") {
      result.echecs += 1;
      continue;
    }

    const zone =
      (row.flight ? timezoneForIata(ends.from) : timezoneForCity(ends.from)) ||
      (typeof cardDetails.departure_timezone === "string" ? cardDetails.departure_timezone : null);
    const sent = deps.guarded
      ? await sendGuardedContentTemplate({
          admin,
          phone: row.recipient.phone,
          contentSid: plannedSend.contentSid,
          variables: plannedSend.variables,
          templateKey: plannedSend.templateKey,
          bookingId: row.booking.id,
          customerId: row.recipient.customerId,
          dedupeKey: lot2LogicalKey({
            bookingId: row.booking.id,
            recipient: row.recipient.phone,
            template: plannedSend.templateKey,
            step: `${row.send.itemId}:${row.send.documentId}`,
          }),
          body: plannedSend.preview,
          zone,
          departureAt: new Date(row.send.instant).toISOString(),
          now,
        })
      : await deps.sendTemplate({
          phone: row.recipient.phone,
          contentSid: plannedSend.contentSid,
          variables: plannedSend.variables,
        });
    if (!sent.ok && "reason" in sent && sent.reason === "deferred") {
      result.ignores += 1;
      continue;
    }
    if (!sent.ok && "reason" in sent && sent.reason === "duplicate") {
      result.deja += 1;
      continue;
    }
    if (!sent.ok) {
      await remember(admin, {
        customerId: row.recipient.customerId,
        bookingId: row.booking.id,
        phone: row.recipient.phone,
        key: row.send.dedupeKey,
        status: "failed",
        templateKey: plannedSend.templateKey,
        body: plannedSend.preview,
        sid: null,
        documentId: row.send.documentId,
        itemId: row.send.itemId,
        mediaPath: storedPath,
        passenger,
        error: (sent.detail || "echec").slice(0, 160),
      });
      result.echecs += 1;
      continue;
    }
    await remember(admin, {
      customerId: row.recipient.customerId,
      bookingId: row.booking.id,
      phone: row.recipient.phone,
      key: row.send.dedupeKey,
      status: "sent",
      templateKey: plannedSend.templateKey,
      body: plannedSend.preview,
      sid: sent.sid,
      documentId: row.send.documentId,
      itemId: row.send.itemId,
      mediaPath: storedPath,
      passenger,
    });
    const activity = await admin.from("crm_customer_activity").insert({
      customer_id: row.recipient.customerId,
      auth_user_id: null,
      action: row.flight ? "whatsapp_billet_avion" : "whatsapp_billet_train",
      summary: `WhatsApp · ${row.flight ? "billet d’avion" : "billet de train"} · ${label}${passenger ? ` · ${passenger}` : ""}`.slice(0, 180),
      detail: fields.route,
      booking_id: row.booking.id,
    });
    if (activity.error) quiet(activity.error, "activite");
    const audit = await admin.from("crm_audit_events").insert(
      toAuditRow({
        actorKind: "auto",
        action: row.flight ? "whatsapp_billet_avion" : "whatsapp_billet_train",
        bookingId: row.booking.id,
        customerId: row.recipient.customerId,
        summary: `${row.flight ? "Billet d’avion" : "Billet de train"} envoyé · ${label}${passenger ? ` · ${passenger}` : ""}`,
        detail: { trajet: fields.route, depart: fields.when, document_id: row.send.documentId, passenger: passenger || null },
        source: row.flight ? "billet_avion" : "billet_train",
      })
    );
    if (audit.error) quiet(audit.error, "audit");
    result.envoyes += 1;
    delivered += 1;
  }
  result.trains = [...trains];
  return result;
}
