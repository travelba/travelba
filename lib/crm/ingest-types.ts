import { z } from "zod";
import { productionOnlySecret } from "./preview-secrets";
import { bookingTotalFromItems } from "./bookings";
import { sortItemsByOrder } from "./carnet";
import { redactIngestValue } from "./ingest-redact";
import { collapseSharedTicketPrice, mergeExtractItems, stripExtractedTicketCount } from "./item-match";
import { parseMoney } from "./money";
import { shownClientNote } from "./public-booking";
import { stayCurrency } from "./stay-currency";
import { normalizeHotelBreakfastDetails } from "./hotel-breakfast";
import { normalizeCardDetails } from "./card-fields";
import { INGEST_ITEM_KINDS, type BookingStatus } from "./types";
import type { PickableCustomer } from "./customer-search";

const looseString = z.string().nullable().optional();
const looseNumber = z.number().nullable().optional();

const roomSchemaLoose = z
  .object({
    room: looseString,
    type: looseString,
    guests: looseString,
    confirmation_ref: looseString,
    party_keys: z.array(z.string()).optional(),
  })
  .optional();

const detailsObjectLoose = z
  .object({
    airline: looseString,
    airline_iata: looseString,
    flight_number: looseString,
    pnr: looseString,
    from: looseString,
    to: looseString,
    city_from: looseString,
    city_to: looseString,
    cabin: looseString,
    baggage: looseString,
    terminal: looseString,
    arrival_terminal: looseString,
    aircraft: looseString,
    nonstop: z.boolean().nullable().optional(),
    seat: looseString,
    train_number: looseString,
    voiture: looseString,
    coach: looseString,
    places: looseString,
    hotel_name: looseString,
    room: looseString,
    city: looseString,
    country: looseString,
    address: looseString,
    website: looseString,
    phone: looseString,
    email: looseString,
    source_family: looseString,
    le_hotel_id: looseNumber,
    hotel_contacts: z
      .array(
        z.object({
          type: looseString,
          last_name: looseString,
          first_name: looseString,
          email: looseString,
          phone: looseString,
        })
      )
      .optional(),
    board: looseString,
    occupancy: looseString,
    guests: looseString,
    special_requests: looseString,
    included: z.array(z.string()).optional(),
    conditions: z.array(z.string()).optional(),
    check_in_time: looseString,
    check_out_time: looseString,
    photos: z
      .array(
        z.object({
          url: z.string(),
          thumb: looseString,
          caption: looseString,
          kind: z.enum(["room", "hotel"]).optional(),
        })
      )
      .optional(),
    rooms: z.array(roomSchemaLoose.unwrap()).optional(),
    pickup: looseString,
    dropoff: looseString,
    pickup_note: looseString,
    vehicle: looseString,
    driver: looseString,
    policy_number: looseString,
    meeting_point: looseString,
    duration: looseString,
    notes: looseString,
    source_file_name: looseString,
    source_files: z.array(z.string()).optional(),
    ticket_numbers: z.array(z.string()).optional(),
    needs_review: z.boolean().nullable().optional(),
    review_reason: looseString,
    review_findings: z.array(z.record(z.string(), z.unknown())).nullable().optional(),
    document_amount: looseNumber,
    document_currency: looseString,
    tax_currency: looseString,
    supplier_net: looseNumber,
    supplier_currency: looseString,
    supplier_net_eur: looseNumber,
    fx_rate: looseNumber,
    fx_date: looseString,
    fx_source: looseString,
    fx_method: looseString,
    fx_peg: looseNumber,
    fx_usd: looseNumber,
    ticket_count: looseNumber,
    party_keys: z.array(z.string()).optional(),
    passengers: z
      .array(
        z.object({
          first_name: looseString,
          last_name: looseString,
          ticket_number: looseString,
          ticket_last4: looseString,
          seat: looseString,
          voiture: looseString,
          cabin: looseString,
          baggage: looseString,
        })
      )
      .optional(),
    vip_service: looseString,
    passenger_count: looseNumber,
    bag_count: looseNumber,
    client_info: looseString,
    legs: z
      .array(
        z.object({
          role: looseString,
          flight_id: looseString,
          airport_iata: looseString,
          airport_city: looseString,
          at: looseString,
          flight_number: looseString,
          timezone: looseString,
        })
      )
      .optional(),
    price_mode: z.enum(["avec", "sans"]).nullable().optional(),
  });

export const detailsSchemaLoose = detailsObjectLoose.optional().default({});

/** Clés inconnues tolérées en surface (ex. `client_hidden`) ; les champs connus doivent avoir le bon type. */
const detailsPassthrough = detailsObjectLoose.loose();

/**
 * `details` d’une carte saisie par l’agence : objet dont les champs connus sont bien typés.
 * L’objet d’origine est conservé (aucune clé perdue) ; `null` / absent → `{}`.
 */
export function parseItemDetails(value: unknown): { details: Record<string, unknown> } | { error: string } {
  if (value == null || value === "") return { details: {} };
  if (typeof value !== "object" || Array.isArray(value)) return { error: "Détails de carte invalides." };
  const result = detailsPassthrough.safeParse(value);
  if (!result.success) {
    const field = result.error.issues[0]?.path.map(String).filter(Boolean).join(".");
    return { error: field ? `Détails de carte invalides (${field}).` : "Détails de carte invalides." };
  }
  return { details: value as Record<string, unknown> };
}

/** Validation souple (saisie agent / save). */
export const bookingExtractSchema = z.object({
  document_status: z.enum(["confirmed", "quote", "identity", "cancelled"]).nullable().optional(),
  title: looseString,
  destination: looseString,
  start_date: looseString,
  end_date: looseString,
  currency: z.string().nullable().optional().default("EUR"),
  total_amount: looseNumber,
  notes_client: looseString,
  notes_internal: looseString,
  customer_email: looseString,
  customer_first_name: looseString,
  customer_last_name: looseString,
  /** Révision du parseur déterministe. Absent = extract antérieur au correctif billet. */
  parser_revision: z.number().int().optional(),
  items: z
    .array(
      z.object({
        kind: z.enum(INGEST_ITEM_KINDS).default("fee"),
        title: z.string(),
        supplier: looseString,
        confirmation_ref: looseString,
        start_at: looseString,
        end_at: looseString,
        amount: looseNumber,
        include_in_ledger: z.boolean().optional(),
        details: detailsSchemaLoose,
      })
    )
    .default([]),
  travelers: z
    .array(
      z.object({
        first_name: looseString,
        last_name: looseString,
        companion_id: looseString,
        is_account_holder: z.boolean().nullable().optional(),
      })
    )
    .default([]),
});

export type BookingExtract = z.infer<typeof bookingExtractSchema>;

// OpenAI structured outputs: every property must be in `required`.
const strictString = z.string().nullable();
const strictNumber = z.number().nullable();
const strictBoolean = z.boolean().nullable();

const roomSchemaStrict = z.object({
  room: strictString,
  type: strictString,
  guests: strictString,
  confirmation_ref: strictString,
});

const detailsSchemaStrict = z.object({
  airline: strictString,
  airline_iata: strictString,
  flight_number: strictString,
  pnr: strictString,
  from: strictString,
  to: strictString,
  city_from: strictString,
  city_to: strictString,
  cabin: strictString,
  baggage: strictString,
  terminal: strictString,
  seat: strictString,
  hotel_name: strictString,
  room: strictString,
  city: strictString,
  address: strictString,
  website: strictString,
  phone: strictString,
  email: strictString,
  board: strictString,
  occupancy: strictString,
  guests: strictString,
  special_requests: strictString,
  included: z.array(z.string()),
  rooms: z.array(roomSchemaStrict),
  pickup: strictString,
  dropoff: strictString,
  pickup_note: strictString,
  vehicle: strictString,
  driver: strictString,
  policy_number: strictString,
  meeting_point: strictString,
  duration: strictString,
  notes: strictString,
  source_file_name: strictString,
  needs_review: strictBoolean,
  review_reason: strictString,
  review_fields: z.array(
    z.object({
      champ: z.string(),
      valeur: strictString,
      alternative: strictString,
    })
  ),
  review_page: strictNumber,
  review_excerpt: strictString,
  document_amount: strictNumber,
  document_currency: strictString,
});

/** Schéma strict pour Output.object (OpenAI). */
export const bookingExtractLlmSchema = z.object({
  document_status: z.enum(["confirmed", "quote", "identity", "cancelled"]).nullable(),
  title: strictString,
  destination: strictString,
  start_date: strictString,
  end_date: strictString,
  currency: strictString,
  total_amount: strictNumber,
  notes_client: strictString,
  notes_internal: strictString,
  customer_email: strictString,
  customer_first_name: strictString,
  customer_last_name: strictString,
  items: z.array(
    z.object({
      kind: z.enum(INGEST_ITEM_KINDS),
      title: z.string(),
      supplier: strictString,
      confirmation_ref: strictString,
      start_at: strictString,
      end_at: strictString,
      amount: strictNumber,
      details: detailsSchemaStrict,
    })
  ),
  travelers: z.array(
    z.object({
      first_name: strictString,
      last_name: strictString,
    })
  ),
});

export const MAX_INGEST_BYTES = 25 * 1024 * 1024;
export const MAX_INGEST_FILES = 30;

export type IngestStagedFile = {
  path: string;
  name: string;
  type?: string | null;
};

export type IngestWarning = {
  file: string;
  message: string;
};

export function guessIngestMime(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".heic") || lower.endsWith(".heif")) return "image/heic";
  return "image/jpeg";
}

export function isPdfFile(type: string | null | undefined, name: string) {
  const mime = type || guessIngestMime(name);
  return mime === "application/pdf" || name.toLowerCase().endsWith(".pdf");
}

export function isAllowedIngestType(type: string | null | undefined, name: string) {
  if (isPdfFile(type, name)) return true;
  const mime = type || guessIngestMime(name);
  return mime.startsWith("image/");
}

export type IngestStreamEvent =
  | {
      event: "file";
      index: number;
      total: number;
      name: string;
      status: "reading" | "ok" | "error" | "identity";
      family?: string;
      itemCount?: number;
      message?: string;
    }
  | { event: "progress"; done: number; total: number; current?: string }
  | {
      event: "done";
      extract: BookingExtract;
      suggested_customer_id: string | null;
      /** Le client proposé, prêt pour le sélecteur (pas toute la fiche). */
      suggested_customer?: PickableCustomer | null;
      warnings: IngestWarning[];
    }
  | { event: "fatal"; error: string };

export function emptyBookingExtract(): BookingExtract {
  return {
    document_status: null,
    title: "",
    destination: "",
    start_date: "",
    end_date: "",
    currency: "EUR",
    total_amount: null,
    notes_client: "",
    notes_internal: "",
    customer_email: "",
    customer_first_name: "",
    customer_last_name: "",
    items: [],
    travelers: [],
  };
}

function asPositiveMoney(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

function textDetail(details: Record<string, unknown> | undefined, key: string) {
  const value = details?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

/** Montant du séjour = somme des prix vendus des cartes. Le montant PDF n’entre pas dans ce total. */
export function sellingTotalFromExtract(extract: BookingExtract): number {
  return bookingTotalFromItems(extract.items || []);
}

export function bookingStatusFromExtract(
  extract: BookingExtract,
  fallback: BookingStatus
): BookingStatus {
  if (extract.document_status === "quote") return "quoted";
  if (extract.document_status === "confirmed") return "confirmed";
  if (extract.document_status === "cancelled") return "cancelled";
  return fallback;
}

const CANCEL_POLICY =
  /cancellation policy|free cancellation|politique d['’]annulation|conditions d['’]annulation|annulation gratuite|frais d['’]annulation|must be cancelled|annuler ma r[eé]servation|modifier ma r[eé]servation|you can cancel|vous pouvez annuler/i;

const CANCEL_EVENT =
  /\b(booking|reservation|r[eé]servation)\s+(has been\s+|was\s+|is\s+)?cancell?ed\b|\bcancellation confirmation\b|\bannulation confirm[eé]e\b|a [eé]t[eé] annul[eée]e?\b|\bcancell?ed (booking|reservation)\b|\byour booking (has been|was) cancell?ed\b|\bbooking cancelled\b|\breservation cancelled\b/i;

const CONFIRMATION_MAIL =
  /confirmation de voyage|booking confirmation|reservation confirmation|r[eé]servation confirm[eé]e|your (?:booking|reservation) is confirmed/i;

const CANCEL_PHRASE =
  /\b(?:r[eé]servation|booking|voyage)\s+annul[eé]e?\b|\bannulation\s+(?:de\s+)?(?:la\s+|votre\s+|cette\s+)?(?:r[eé]servation|booking)\b/i;

const PARTIAL_PASSENGER =
  /cancell?ed for passenger\s+([A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+)*)|passager\s+([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’-]+(?:\s+[A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’-]+)*)\s+(?:a [eé]t[eé] |est )?retir[eé]|([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’-]+(?:\s+[A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’-]+)*)\s+(?:has been|a [eé]t[eé])\s+(?:removed|retir[eé])/gi;

/** Retire les pieds de page qui parlent d’annuler, sans toucher au reste du mail. */
export function stripCancellationBoilerplate(text: string) {
  return text
    .replace(/politique d['’]annulation[\s\S]{0,500}/gi, " ")
    .replace(/conditions d['’]annulation[\s\S]{0,500}/gi, " ")
    .replace(/cancellation policy[\s\S]{0,500}/gi, " ")
    .replace(/vous pouvez annuler[\s\S]{0,240}/gi, " ")
    .replace(/you can cancel[\s\S]{0,240}/gi, " ");
}

function personFromPhrase(raw: string) {
  const parts = raw.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1];
  const first = parts.slice(0, -1).join(" ");
  if (!first || !last) return null;
  return { first_name: first, last_name: last };
}

/** Passager nommé comme retiré. Ne marque pas tout le dossier annulé. */
export function detectRemovedPassengers(text: string | null | undefined) {
  const raw = String(text || "");
  const people: { first_name: string; last_name: string }[] = [];
  const seen = new Set<string>();
  for (const match of raw.matchAll(PARTIAL_PASSENGER)) {
    const phrase = match[1] || match[2] || match[3] || "";
    const person = personFromPhrase(phrase);
    if (!person) continue;
    const key = `${person.first_name}|${person.last_name}`.toLocaleLowerCase("fr");
    if (seen.has(key)) continue;
    seen.add(key);
    people.push(person);
  }
  return people;
}

/** Montant de remboursement imprimé. Ce n’est pas le prix du billet. */
export function parseRefundAmount(text: string | null | undefined): number | null {
  const raw = String(text || "");
  const match = raw.match(
    /(?:rembours\w*|refund(?:ed)?)[^0-9]{0,24}(\d{1,6}(?:[\s\u00a0]\d{3})*(?:[.,]\d{2})?)/i
  );
  if (!match) return null;
  const amount = Number(match[1].replace(/[\s\u00a0]/g, "").replace(",", "."));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/**
 * Vrai mail d’annulation — pas une politique « free cancellation »
 * ni une confirmation qui mentionne l’annulation, ni un seul passager retiré.
 */
export function detectCancellationDocument(text: string | null | undefined) {
  const raw = stripCancellationBoilerplate(String(text || ""));
  if (!raw.trim()) return false;
  if (CANCEL_EVENT.test(raw)) return true;
  if (CANCEL_POLICY.test(raw)) return false;
  if (CONFIRMATION_MAIL.test(raw)) return false;
  if (detectRemovedPassengers(raw).length) return false;
  return CANCEL_PHRASE.test(raw);
}

export function isCancellationExtract(
  extract: Pick<BookingExtract, "document_status" | "title" | "notes_client"> & {
    notes_internal?: string | null;
  }
) {
  if (extract.document_status === "cancelled") return true;
  return detectCancellationDocument(
    `${extract.title || ""}\n${extract.notes_client || ""}\n${extract.notes_internal || ""}`
  );
}

/** Lignes d’agence, sans doublon et sans le mot « null ». */
export function joinAgencyNotes(...parts: Array<string | null | undefined>): string | null {
  const lines: string[] = [];
  for (const part of parts) {
    for (const line of String(part || "").split("\n")) {
      const trimmed = shownClientNote(line);
      if (!trimmed || lines.includes(trimmed)) continue;
      lines.push(trimmed);
    }
  }
  return lines.length ? lines.join("\n") : null;
}

/** Une réserve lue à l’import reste interne. notes_client n’est pas rempli. */
export function parkAgencyNotes<T extends { notes_client?: string | null; notes_internal?: string | null }>(
  extract: T
): T {
  return {
    ...extract,
    notes_client: null,
    notes_internal: joinAgencyNotes(extract.notes_internal, extract.notes_client),
  };
}

/** Notes écrites à la création d’un dossier importé. notes_client reste vide. */
export function bookingNotesFromImport(
  extract: { notes_client?: string | null; notes_internal?: string | null },
  stamp: string
) {
  const parked = parkAgencyNotes(extract);
  return {
    notes_client: null as string | null,
    notes_internal: joinAgencyNotes(stamp, parked.notes_internal),
  };
}

/** Carte hôtel : title = nom d’établissement, ville dans details.city. */
export function normalizeHotelExtractItem(
  item: BookingExtract["items"][number]
): BookingExtract["items"][number] {
  if (item.kind !== "hotel") return item;
  const details = { ...(item.details || {}) };
  const hotelName = textDetail(details, "hotel_name");
  const city = textDetail(details, "city");
  const title = String(item.title || "").trim();
  const name =
    hotelName || (title && title.toLowerCase() !== city.toLowerCase() ? title : "");
  if (name) {
    if (!hotelName) details.hotel_name = name;
    return {
      ...item,
      title: name,
      details: normalizeCardDetails("hotel", normalizeHotelBreakfastDetails(details), {
        confirmation_ref: item.confirmation_ref,
        supplier: item.supplier,
      }),
    };
  }
  return {
    ...item,
    title: title || city || "Hôtel",
    details: normalizeCardDetails("hotel", normalizeHotelBreakfastDetails(details), {
      confirmation_ref: item.confirmation_ref,
      supplier: item.supplier,
    }),
  };
}

function keepDocumentPrice(
  item: BookingExtract["items"][number],
  fallbackCurrency: string | null | undefined,
  fallbackAmount: number | null
): BookingExtract["items"][number] {
  const details = { ...(item.details || {}) };
  const existing = asPositiveMoney(details.document_amount);
  const fromItem = asPositiveMoney(item.amount);
  const amount = existing || fromItem || fallbackAmount;
  if (amount) details.document_amount = amount;
  if (!details.document_currency && (amount || details.document_amount)) {
    details.document_currency =
      (typeof details.document_currency === "string" && details.document_currency) ||
      fallbackCurrency ||
      "EUR";
  }
  return { ...item, amount: null, details };
}

/** item.amount reste null à l’extraction. total_amount = somme des prix vendus saisis sur les cartes. */
export function sanitizeExtractedPrices(extract: BookingExtract): BookingExtract {
  const fallbackTotal = asPositiveMoney(extract.total_amount);
  const rawItems = extract.items || [];
  const items = rawItems.map((item, index) => {
    const priced = keepDocumentPrice(
      item,
      extract.currency,
      rawItems.length === 1 && index === 0 ? fallbackTotal : null
    );
    const hotel = normalizeHotelExtractItem(priced);
    return {
      ...hotel,
      details: normalizeCardDetails(hotel.kind, (hotel.details || {}) as Record<string, unknown>, {
        confirmation_ref: hotel.confirmation_ref,
        supplier: hotel.supplier,
      }),
    };
  });
  const merged = collapseSharedTicketPrice(mergeExtractItems(items)).map(stripExtractedTicketCount);
  const priced: BookingExtract = {
    ...extract,
    items: merged,
  };
  const next: BookingExtract = {
    ...extract,
    currency: stayCurrency(extract.currency),
    total_amount: sellingTotalFromExtract(priced),
    items: sortItemsByOrder(merged),
  };
  return parkAgencyNotes(redactIngestValue(next));
}

/** Parse tolérant : renvoie un extract vide si le payload est invalide (jamais d'exception). */
export function parseExtractPayloadSafe(raw: unknown): BookingExtract {
  const parsed = bookingExtractSchema.safeParse(raw);
  if (!parsed.success) return emptyBookingExtract();
  return sanitizeExtractedPrices(parsed.data);
}

/** Prix saisis par l’agent à la relecture. Le net PDF a déjà été retiré en amont. */
export function keepAgentPrices(extract: BookingExtract): BookingExtract {
  const next: BookingExtract = {
    ...extract,
    currency: stayCurrency(extract.currency),
    total_amount: parseMoney(extract.total_amount),
    items: collapseSharedTicketPrice(
      sortItemsByOrder(
        (extract.items || []).map((item) => ({
          ...item,
          amount: parseMoney(item.amount),
        }))
      )
    ),
  };
  return redactIngestValue(next);
}

export function openaiApiKey() {
  const key = productionOnlySecret(process.env.OPENAI_API_KEY);
  return key.startsWith("sk-") ? key : "";
}

export function aiGatewayConfigured() {
  return Boolean(
    openaiApiKey() ||
      process.env.AI_GATEWAY_API_KEY ||
      process.env.VERCEL_OIDC_TOKEN ||
      process.env.VERCEL
  );
}
