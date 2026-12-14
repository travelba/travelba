import type { SupabaseClient } from "@supabase/supabase-js";
import { BookingIssuesError } from "@/lib/crm/booking-issues";
import { confirmationRefsAlign } from "@/lib/crm/email-match";
import { assignLeIncluded, leRoomLabels } from "@/lib/crm/le-included";
import { leBookingExtract, leItemsForHotelStamp } from "@/lib/crm/little-emperors-match";
import { cityPlaceKey } from "@/lib/crm/city-names";
import { expandDistinctHotelCards, joinConfirmationRefs } from "@/lib/crm/item-match";
import type { BookingExtract } from "@/lib/crm/ingest-types";
import {
  benefitsFromLeRaw,
  isLeCancelled,
  isLeFailed,
  leCreatedDossierStatus,
  leDateOnly,
  LittleEmperorsError,
  parseLeBooking,
  splitGuestName,
  type LeBooking,
} from "@/lib/crm/little-emperors";
import { leRateDay, quoteForeignToEur, type LeFxQuote } from "@/lib/crm/eur-fx";
import { leBookedAtFromPayload } from "@/lib/crm/le-made-at";
import { LE_LEDGER_NOTE, planLeApiHotelPrice, type LePricePlan } from "@/lib/crm/le-hotel-price";
import { parseMoney } from "@/lib/crm/money";
import { journalCanonical } from "@/lib/crm/agency-journal";
import { ledgerWarning, refreshBookingLedger } from "@/lib/crm/bookings";
import { foldName, namesReferToSamePerson } from "@/lib/crm/person-match";
import { loadSuppressions, suppressionMatches, SUPPRESSED_DOSSIER } from "@/lib/crm/booking-suppression";
import { incomingTrip, reunionPlan, tripDossierFromRows, type TripDossier, type TripPerson } from "@/lib/crm/trip-match";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Admin = SupabaseClient;

export type LeImportInput = {
  ids?: string[];
  references?: string[];
  customerId: string;
  dossierId?: string | null;
  dossierReference?: string | null;
  voyageurs?: string[];
  force?: boolean;
  forcePrice?: boolean;
};

type StoredRow = {
  id: string;
  le_booking_id?: number | string | null;
  confirmation_number?: string | null;
  state?: string | null;
  crm_booking_id?: string | null;
  hotel_id?: number | null;
  hotel_name?: string | null;
  city?: string | null;
  address?: string | null;
  website?: string | null;
  check_in?: string | null;
  check_out?: string | null;
  currency?: string | null;
  total_cost?: string | null;
  is_cancellable?: boolean | null;
  cancellation_deadline?: string | null;
  guest_names?: string[] | null;
  cancellation_policies?: string[] | null;
  room_types?: string[] | null;
  raw?: unknown;
};

type Picked = StoredRow & { booking: LeBooking };

type DossierRow = {
  id: string;
  reference: string | null;
  customer_id: string | null;
  status: string | null;
  visible_to_client?: boolean | null;
};

type Person = { first_name: string; last_name: string };

type Persist = (opts: {
  customerId: string;
  extract: BookingExtract;
  status: "draft" | "confirmed";
  visibleToClient: boolean;
}) => Promise<{ id: string; reference: string }>;

type Apply = (opts: {
  bookingId: string;
  customerId: string;
  extract: BookingExtract;
  visibleToClient: boolean;
  keepSellingPrice: boolean;
  leSelling?: "fill" | "force";
}) => Promise<unknown>;

export type LeImportDeps = {
  admin?: Admin;
  persist?: Persist;
  apply?: Apply;
  refresh?: (bookingId: string) => Promise<void>;
  rememberHotel?: (hotelId: number, bookingId: string) => Promise<void>;
  deleteBooking?: (bookingId: string) => Promise<void>;
  merge?: (keepId: string, dropId: string) => Promise<{ ok: boolean; message: string | null }>;
  /** Cours déjà lu. Absent : BCE, ou parité officielle sur le dollar. */
  quote?: (input: { amount: number; currency: string; day: string }) => Promise<LeFxQuote>;
};

function fail(message: string, status: number, code: string): never {
  throw new LittleEmperorsError(message, status, code);
}

function textList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((entry) => (typeof entry === "string" ? entry.trim() : "")).filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(/[,;\n]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  return [];
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => (typeof entry === "string" ? entry.trim() : "")).filter(Boolean);
}

/** Annulée ou en échec : l’import attend `forcer`. */
export function leImportBlocked(state: string | null | undefined): "annulee" | "echec" | null {
  if (isLeCancelled(state)) return "annulee";
  if (isLeFailed(state)) return "echec";
  return null;
}

export function leImportInput(raw: Record<string, unknown>): LeImportInput {
  const customerId = String(raw.client_id || raw.customerId || "").trim();
  if (!UUID.test(customerId)) fail("Client invalide.", 422, "client");
  const dossierRaw = String(raw.dossier_id || raw.dossierId || "").trim();
  if (dossierRaw && !UUID.test(dossierRaw)) fail("Dossier invalide.", 422, "dossier");
  const references = [
    ...textList(raw.reference),
    ...textList(raw.references),
    ...textList(raw.regroupement),
  ];
  const ids = textList(raw.ids || raw.id);
  if (!references.length && !ids.length) fail("Indiquez la référence Little Emperors.", 422, "reference");
  const voyageurs = textList(raw.voyageurs);
  return {
    ids,
    references,
    customerId,
    dossierId: dossierRaw || null,
    dossierReference: String(raw.dossier_reference || raw.dossierReference || "").trim() || null,
    voyageurs,
    force: raw.forcer === true || raw.force === true,
    forcePrice: raw.forcer_prix === true,
  };
}

function bookingFromRow(row: StoredRow): LeBooking {
  const raw = row.raw && typeof row.raw === "object" ? (row.raw as Record<string, unknown>) : {};
  const parsed = parseLeBooking({ ...raw, id: raw.id ?? row.le_booking_id });
  const guests = stringList(row.guest_names);
  const roomTypes = stringList(row.room_types);
  const policies = stringList(row.cancellation_policies);
  const benefits = stringList(raw.benefits);
  return {
    id: Number(row.le_booking_id ?? parsed?.id ?? 0),
    hotel_id: row.hotel_id ?? parsed?.hotel_id ?? null,
    hotel_name: row.hotel_name || parsed?.hotel_name || null,
    city: row.city || parsed?.city || null,
    address: row.address || parsed?.address || null,
    website: (typeof row.website === "string" && row.website) || parsed?.website || null,
    check_in: leDateOnly(row.check_in) || parsed?.check_in || null,
    check_out: leDateOnly(row.check_out) || parsed?.check_out || null,
    state: row.state || parsed?.state || null,
    confirmation_number: row.confirmation_number || parsed?.confirmation_number || null,
    total_cost: row.total_cost || parsed?.total_cost || null,
    currency: row.currency || parsed?.currency || null,
    public_price: parsed?.public_price ?? null,
    public_currency: parsed?.public_currency ?? null,
    board: parsed?.board ?? (typeof raw.board === "string" ? raw.board : null),
    hotel_confirmations: parsed?.hotel_confirmations?.length
      ? parsed.hotel_confirmations
      : stringList(raw.hotel_confirmations),
    is_cancellable: typeof row.is_cancellable === "boolean" ? row.is_cancellable : parsed?.is_cancellable ?? null,
    cancellation_deadline: row.cancellation_deadline || parsed?.cancellation_deadline || null,
    guest_names: guests.length ? guests : parsed?.guest_names || [],
    cancellation_policies: policies.length ? policies : parsed?.cancellation_policies || [],
    room_types: roomTypes.length ? roomTypes : parsed?.room_types || [],
    benefits: benefits.length ? benefits : benefitsFromLeRaw(raw).length ? benefitsFromLeRaw(raw) : parsed?.benefits || [],
    rooms: parsed?.rooms?.length ? parsed.rooms : undefined,
    booked_at: parsed?.booked_at || leBookedAtFromPayload(raw),
  };
}

function bookingRefs(booking: LeBooking) {
  return [
    booking.confirmation_number,
    ...(booking.hotel_confirmations || []),
    ...(booking.rooms || []).map((room) => room.hotel_confirmation),
  ];
}

export function leRowMatchesReference(booking: LeBooking, reference: string) {
  const needle = reference.trim();
  if (!needle) return false;
  return bookingRefs(booking).some((ref) => confirmationRefsAlign(ref, needle));
}

function refLabel(booking: LeBooking) {
  return booking.confirmation_number || booking.hotel_confirmations?.[0] || "cette réservation";
}

/** Carte hôtel remplie depuis Little Emperors. Coût net et prix de vente au montant de l’API. */
export function leImportExtract(
  booking: LeBooking,
  extra: Person[] = [],
  force = false,
  quote?: LeFxQuote | null
): BookingExtract {
  const extract = leBookingExtract(booking);
  if (force) extract.document_status = null;
  const item = extract.items[0];
  if (item) {
    const details = { ...(item.details || {}) } as Record<string, unknown>;
    const board = booking.board || booking.rooms?.find((room) => room.board)?.board || null;
    if (board && !details.board) details.board = board;
    const net = parseMoney(booking.total_cost);
    const plan = planLeApiHotelPrice({
      net,
      currency: booking.currency,
      quote: quote ?? null,
      currentAmount: null,
      currentDetails: details,
      forcePrice: false,
    });
    if (plan.writeAmount) item.amount = plan.amount;
    Object.assign(details, plan.details);
    let confirmation = item.confirmation_ref || null;
    for (const ref of bookingRefs(booking)) confirmation = joinConfirmationRefs(confirmation, ref);
    item.confirmation_ref = confirmation;
    if (booking.rooms?.length) {
      details.rooms = booking.rooms.map((room) => ({
        room: null,
        type: room.room_type,
        guests: room.guest_name,
        confirmation_ref: room.hotel_confirmation || booking.confirmation_number,
        ...(room.board ? { board: room.board } : {}),
      }));
    }
    assignLeIncluded(
      details,
      booking.benefits || [],
      leRoomLabels({ room_types: booking.room_types, rooms: booking.rooms })
    );
    item.details = details;
    extract.items = expandDistinctHotelCards(extract.items || []);
  }
  const seen = new Set(
    (extract.travelers || []).map((person) => `${foldName(person.first_name)}|${foldName(person.last_name)}`)
  );
  for (const person of extra) {
    const key = `${foldName(person.first_name)}|${foldName(person.last_name)}`;
    if (!key || key === "|" || seen.has(key)) continue;
    seen.add(key);
    extract.travelers.push(person);
  }
  return extract;
}

function mergeExtracts(parts: BookingExtract[]): BookingExtract {
  const base = parts[0];
  const items = parts.flatMap((part) => part.items || []);
  const travelers: BookingExtract["travelers"] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    for (const person of part.travelers || []) {
      const key = `${foldName(person.first_name)}|${foldName(person.last_name)}`;
      if (!key || key === "|" || seen.has(key)) continue;
      seen.add(key);
      travelers.push(person);
    }
  }
  const cities: string[] = [];
  for (const item of items) {
    const city = typeof item.details?.city === "string" ? item.details.city.trim() : "";
    if (city && !cities.some((row) => foldName(row) === foldName(city))) cities.push(city);
  }
  const keys = cities.map((city) => cityPlaceKey(city)).filter(Boolean);
  const sameCity = keys.length > 0 && keys.every((key) => key === keys[0]);
  const place = sameCity || cities.length <= 1 ? cities[0] || "" : "";
  return {
    ...base,
    destination: place || base.destination,
    title: place || base.title,
    travelers,
    items,
    document_status: parts.find((part) => part.document_status)?.document_status || null,
  };
}

function parsePeople(names: string[]): Person[] {
  return names.map((name) => {
    const person = splitGuestName(name);
    if (!person) fail(`Indiquez le prénom et le nom (${name}).`, 422, "voyageur");
    return person;
  });
}

async function rowsOf(admin: Admin): Promise<StoredRow[]> {
  const rows: StoredRow[] = [];
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await admin.from("crm_le_bookings").select("*").range(from, from + 999);
    if (error) fail("Lecture Little Emperors impossible.", 500, "stored");
    rows.push(...((data || []) as StoredRow[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

function pickRows(stored: StoredRow[], input: LeImportInput): Picked[] {
  const byId = new Map(stored.map((row) => [row.id, row]));
  const picked: Picked[] = [];
  const seen = new Set<string>();
  const push = (row: StoredRow | undefined, missing: string) => {
    if (!row) fail(missing, 404, "not_found");
    if (seen.has(row.id)) return;
    seen.add(row.id);
    picked.push({ ...row, booking: bookingFromRow(row) });
  };
  for (const id of input.ids || []) push(byId.get(id), "Réservation Little Emperors introuvable.");
  for (const reference of input.references || []) {
    const hits = stored.filter((row) => leRowMatchesReference(bookingFromRow(row), reference));
    if (!hits.length) fail(`Réservation Little Emperors introuvable (${reference}).`, 404, "not_found");
    if (hits.length > 1) fail(`Plusieurs réservations Little Emperors portent ${reference}.`, 409, "ambiguous");
    push(hits[0], `Réservation Little Emperors introuvable (${reference}).`);
  }
  return picked;
}

async function dossierBy(admin: Admin, column: "id" | "reference", value: string): Promise<DossierRow | null> {
  const { data, error } = await admin
    .from("crm_bookings")
    .select("id, reference, customer_id, status, visible_to_client")
    .eq(column, value);
  if (error) fail("Dossier introuvable.", 500, "dossier");
  const rows = (data || []) as DossierRow[];
  if (rows.length > 1) fail("Plusieurs dossiers portent cette référence. Indiquez l’identifiant.", 409, "ambiguous");
  return rows[0] || null;
}

async function labelsOf(admin: Admin, ids: string[]) {
  const map = new Map<string, string>();
  if (!ids.length) return map;
  const { data, error } = await admin.from("crm_bookings").select("id, reference").in("id", ids);
  if (error) return map;
  for (const row of (data || []) as { id: string; reference: string | null }[]) {
    map.set(row.id, row.reference || row.id);
  }
  return map;
}

function assertImportable(rows: Picked[], input: LeImportInput, targetId: string | null, labels: Map<string, string>) {
  for (const row of rows) {
    const blocked = leImportBlocked(row.booking.state);
    if (blocked && !input.force) {
      const label = refLabel(row.booking);
      fail(
        blocked === "annulee"
          ? `La réservation ${label} est annulée chez Little Emperors. Elle ne crée pas de dossier.`
          : `La réservation ${label} est en échec chez Little Emperors. Elle ne crée pas de dossier.`,
        409,
        blocked === "annulee" ? "cancelled" : "failed"
      );
    }
    if (!row.booking.hotel_name) fail("Little Emperors n’a pas indiqué le nom de l’hôtel.", 422, "hotel_name");
    if (row.crm_booking_id && row.crm_booking_id !== targetId) {
      const where = labels.get(row.crm_booking_id) || row.crm_booking_id;
      fail(`La réservation ${refLabel(row.booking)} est déjà rattachée au dossier ${where}.`, 409, "linked");
    }
  }
}

async function ensureCompanions(admin: Admin, customer: Person & { id: string }, people: Person[]) {
  const { data, error } = await admin
    .from("crm_travel_companions")
    .select("id, first_name, last_name")
    .eq("customer_id", customer.id);
  if (error) fail("Voyageur non ajouté.", 500, "companion");
  const companions = (data || []) as { id: string; first_name: string | null; last_name: string | null }[];
  for (const person of people) {
    if (namesReferToSamePerson(person, customer)) continue;
    if (companions.some((row) => namesReferToSamePerson(person, row))) continue;
    const { data: created, error: insertError } = await admin
      .from("crm_travel_companions")
      .insert({ customer_id: customer.id, first_name: person.first_name, last_name: person.last_name })
      .select("id, first_name, last_name")
      .single();
    if (insertError || !created) fail("Voyageur non ajouté.", 500, "companion");
    companions.push(created as { id: string; first_name: string | null; last_name: string | null });
  }
}

async function defaultAdmin() {
  const { createServiceClient } = await import("@/lib/supabase/admin");
  return createServiceClient({ allowPreview: true });
}

async function defaultPersist(opts: Parameters<Persist>[0]) {
  const { persistNewBookingFromExtract } = await import("@/lib/crm/ingest-booking");
  const saved = await persistNewBookingFromExtract(opts);
  return { id: saved.id, reference: saved.reference };
}

async function defaultApply(opts: Parameters<Apply>[0]) {
  const { applyExtractToBooking } = await import("@/lib/crm/ingest-booking");
  return applyExtractToBooking(opts);
}

async function defaultRefresh(bookingId: string) {
  const { refreshBookingDerived } = await import("@/lib/crm/dossier-refresh");
  await refreshBookingDerived(bookingId);
}

async function defaultRemember(admin: Admin, hotelId: number, bookingId: string) {
  const { persistLittleEmperorsHotelContacts } = await import("@/lib/crm/le-hotel-contacts");
  await persistLittleEmperorsHotelContacts({ hotelId, crmBookingId: bookingId, admin });
}

async function defaultDelete(bookingId: string) {
  const { deleteBookingById } = await import("@/lib/crm/delete-booking");
  await deleteBookingById(bookingId);
}

async function defaultMerge(admin: Admin, keepId: string, dropId: string) {
  const { mergeDossierInto } = await import("@/lib/crm/dossier-merge");
  return mergeDossierInto(admin, keepId, dropId);
}

async function openTripsForCustomer(admin: Admin, holder: Person & { id: string }): Promise<TripDossier[]> {
  const { data, error } = await admin
    .from("crm_bookings")
    .select("id, reference, title, destination, customer_id, status, start_date, end_date, visible_to_client, archived_at")
    .eq("customer_id", holder.id);
  if (error) fail("Dossier introuvable.", 500, "dossier");
  const bookings = ((data || []) as {
    id: string;
    reference: string | null;
    title: string | null;
    destination: string | null;
    customer_id: string | null;
    status: string | null;
    start_date: string | null;
    end_date: string | null;
    visible_to_client?: boolean | null;
    archived_at?: string | null;
  }[]).filter((row) => row.status !== "cancelled" && !row.archived_at);
  const ids = bookings.map((row) => row.id);
  const itemsById = new Map<string, { booking_id: string; kind?: string | null; title?: string | null; start_at?: string | null; end_at?: string | null; details?: Record<string, unknown> | null; lifecycle?: string | null }[]>();
  const peopleById = new Map<string, TripPerson[]>();
  for (const id of ids) {
    peopleById.set(id, [{ first_name: holder.first_name, last_name: holder.last_name }]);
  }
  if (ids.length) {
    const [{ data: items }, { data: travelers }] = await Promise.all([
      admin
        .from("crm_booking_items")
        .select("booking_id, kind, title, start_at, end_at, details, lifecycle")
        .in("booking_id", ids),
      admin.from("crm_booking_travelers").select("booking_id, first_name, last_name").in("booking_id", ids),
    ]);
    for (const item of items || []) {
      const list = itemsById.get(item.booking_id) || [];
      list.push(item);
      itemsById.set(item.booking_id, list);
    }
    for (const traveler of travelers || []) {
      const list = peopleById.get(traveler.booking_id) || [];
      list.push({ first_name: traveler.first_name || "", last_name: traveler.last_name || "" });
      peopleById.set(traveler.booking_id, list);
    }
  }
  return bookings.map((booking) =>
    tripDossierFromRows({
      booking: {
        ...booking,
        reference: booking.reference || "",
        title: booking.title || "",
        destination: booking.destination || "",
      },
      items: itemsById.get(booking.id) || [],
      people: peopleById.get(booking.id) || [],
    })
  );
}

/**
 * Crée un dossier Non visible, ou rattache les réservations à un dossier déjà ouvert.
 * Aucune invitation, aucun message. Un dossier déjà Visible n’est pas recaché.
 * Les cartes neuves restent cachées jusqu’à Montrer au client.
 */
async function quoteLeBooking(booking: LeBooking, deps: LeImportDeps): Promise<LeFxQuote | null> {
  const net = parseMoney(booking.total_cost);
  if (net == null) return null;
  const currency = (booking.currency || "EUR").trim().toUpperCase() || "EUR";
  const day = leRateDay(booking.booked_at);
  if (deps.quote) return deps.quote({ amount: net, currency, day });
  return quoteForeignToEur(net, currency, day);
}

export async function journalLeRateWarning(admin: Admin, dossierId: string, summary: string) {
  const text = summary.slice(0, 500);
  const diff = { avertissement: text };
  try {
    const { error } = await admin.from("crm_agency_journal").insert({
      staff_id: null,
      action: "update",
      entity_type: "dossier",
      entity_id: dossierId,
      summary: text,
      diff,
      ip: null,
      user_agent: null,
      path: "/api/mcp",
      canonical: journalCanonical({
        action: "update",
        entityType: "dossier",
        entityId: dossierId,
        summary: text,
        diff,
      }),
      row_hash: "pending",
    });
    if (error) console.warn("[le-fx]", error.message);
  } catch (err) {
    console.warn("[le-fx]", err instanceof Error ? err.message : "journal");
  }
}

type StoredHotel = {
  id: string;
  amount?: number | string | null;
  confirmation_ref?: string | null;
  title?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  details?: Record<string, unknown> | null;
  lifecycle?: string | null;
};

/** Écrit le coût net, le prix de vente et l’euro sur la carte hôtel déjà créée. */
export async function applyStoredLePrices(
  admin: Admin,
  dossierId: string,
  booking: LeBooking,
  options?: { forcePrice?: boolean; quote?: LeFxQuote | null }
): Promise<LePricePlan & { ecrit: boolean; grand_livre: string | null }> {
  const net = parseMoney(booking.total_cost);
  const quote = options?.quote === undefined ? await quoteLeBooking(booking, {}) : options.quote;
  const { data, error } = await admin
    .from("crm_booking_items")
    .select("id, amount, confirmation_ref, title, start_at, end_at, details, lifecycle")
    .eq("booking_id", dossierId)
    .eq("kind", "hotel");
  if (error) fail("Carte hôtel illisible.", 500, "carte");
  const active = ((data || []) as StoredHotel[]).filter(
    (row) => row.lifecycle !== "cancelled" && row.lifecycle !== "superseded"
  );
  const ids = leItemsForHotelStamp(active, booking);
  const card = active.find((row) => row.id === ids[0]) || null;
  const currentDetails =
    card?.details && typeof card.details === "object" && !Array.isArray(card.details) ? card.details : {};
  const plan = planLeApiHotelPrice({
    net,
    currency: booking.currency,
    quote,
    currentAmount: parseMoney(card?.amount ?? null),
    currentDetails,
    forcePrice: options?.forcePrice === true,
  });
  if (!card || net == null) return { ...plan, ecrit: false, grand_livre: null };
  const { error: writeError } = await admin
    .from("crm_booking_items")
    .update({
      details: plan.details,
      ...(plan.writeAmount ? { amount: plan.amount } : {}),
    })
    .eq("id", card.id);
  if (writeError) fail("Prix de l’hôtel non enregistré.", 500, "prix");
  let floorNote = "";
  try {
    const { applySaleFloor } = await import("@/lib/crm/sale-floor-apply");
    const raised = await applySaleFloor(admin, dossierId, { refresh: false });
    floorNote = raised.messages.join(" ");
  } catch (error) {
    console.error("[prix]", error instanceof Error ? error.message : error);
  }
  const ledger = await ledgerWarning("Prix Little Emperors enregistré", () => refreshBookingLedger(admin, dossierId));
  if (plan.warning) {
    console.warn("[le-fx]", plan.warning);
    await journalLeRateWarning(admin, dossierId, plan.warning);
  }
  const book = [ledger || LE_LEDGER_NOTE, floorNote].filter(Boolean).join(" ");
  return { ...plan, ecrit: true, grand_livre: book };
}

function cardPriceView(item: BookingExtract["items"][number], plan?: LePricePlan | null) {
  const details = (item.details || {}) as Record<string, unknown>;
  return {
    hotel: item.title,
    ville: typeof details.city === "string" ? details.city : null,
    arrivee: item.start_at,
    depart: item.end_at,
    confirmation: item.confirmation_ref,
    regime: typeof details.board === "string" ? details.board : null,
    net: plan?.prixNet ?? (typeof details.supplier_net === "number" ? details.supplier_net : null),
    devise_net: plan?.deviseNet ?? (typeof details.supplier_currency === "string" ? details.supplier_currency : null),
    net_eur: plan?.prixNetEur ?? (typeof details.supplier_net_eur === "number" ? details.supplier_net_eur : null),
    prix_vendu: plan?.prixVendu ?? (typeof item.amount === "number" ? item.amount : null),
    taux: plan?.taux ?? (typeof details.fx_rate === "number" ? details.fx_rate : null),
    taux_date: plan?.tauxDate ?? (typeof details.fx_date === "string" ? details.fx_date : null),
    taux_source: plan?.tauxSource ?? (typeof details.fx_source === "string" ? details.fx_source : null),
    taux_methode: plan?.tauxMethode ?? (typeof details.fx_method === "string" ? details.fx_method : null),
    avertissement: plan?.warning || null,
  };
}

export async function importLittleEmperorsReservations(input: LeImportInput, deps: LeImportDeps = {}) {
  const admin = deps.admin ?? (await defaultAdmin());
  const stored = await rowsOf(admin);
  const picked = pickRows(stored, input);
  if (!picked.length) fail("Indiquez la référence Little Emperors.", 422, "reference");
  let target = input.dossierId
    ? await dossierBy(admin, "id", input.dossierId)
    : input.dossierReference
      ? await dossierBy(admin, "reference", input.dossierReference)
      : null;
  if ((input.dossierId || input.dossierReference) && !target) fail("Dossier introuvable.", 404, "dossier");
  const labels = await labelsOf(
    admin,
    picked.map((row) => row.crm_booking_id).filter((id): id is string => Boolean(id))
  );
  assertImportable(picked, input, target?.id || null, labels);
  const { data: customer, error: customerError } = await admin
    .from("crm_customers")
    .select("id, first_name, last_name")
    .eq("id", input.customerId)
    .maybeSingle();
  if (customerError || !customer) fail("Client introuvable.", 404, "client");
  const holder = customer as { id: string; first_name: string | null; last_name: string | null };
  if (target && target.customer_id !== holder.id) {
    fail("Ce dossier n’appartient pas à ce client.", 409, "customer");
  }
  const pending = picked.filter((row) => row.crm_booking_id !== target?.id);
  if (!pending.length && target) {
    const priced: Awaited<ReturnType<typeof applyStoredLePrices>>[] = [];
    for (const row of picked) {
      const quote = await quoteLeBooking(row.booking, deps);
      priced.push(
        await applyStoredLePrices(admin, target.id, row.booking, { forcePrice: input.forcePrice, quote })
      );
    }
    const warnings = priced.map((row) => row.warning).filter((row): row is string => Boolean(row));
    return {
      dossier_id: target.id,
      reference: target.reference,
      bookingId: target.id,
      cree: false,
      deja: true,
      statut: target.status,
      visible_client: Boolean(target.visible_to_client),
      cartes: priced.map((plan) => ({
        net: plan.prixNet,
        devise_net: plan.deviseNet,
        net_eur: plan.prixNetEur,
        prix_vendu: plan.prixVendu,
        taux: plan.taux,
        taux_date: plan.tauxDate,
        taux_source: plan.tauxSource,
        taux_methode: plan.tauxMethode,
        avertissement: plan.warning,
        ecrit: plan.ecrit,
      })),
      reservations: picked.map((row) => ({ id: row.id, reference: refLabel(row.booking) })),
      avertissements: warnings,
      grand_livre: LE_LEDGER_NOTE,
      message: false as const,
      invite: false as const,
    };
  }
  const extras = parsePeople(input.voyageurs || []);
  const guests = pending.flatMap((row) =>
    row.booking.guest_names.map(splitGuestName).filter((person): person is Person => Boolean(person))
  );
  await ensureCompanions(admin, { id: holder.id, first_name: holder.first_name || "", last_name: holder.last_name || "" }, [
    ...guests,
    ...extras,
  ]);
  const quotes = new Map<string, LeFxQuote | null>();
  for (const row of pending) quotes.set(row.id, await quoteLeBooking(row.booking, deps));
  const extracts = pending.map((row, index) =>
    leImportExtract(row.booking, index === 0 ? extras : [], input.force, quotes.get(row.id))
  );
  const merged = mergeExtracts(extracts);
  let mergeIds: string[] = [];
  if (!target) {
    const refs = pending.flatMap((row) => bookingRefs(row.booking).filter((ref): ref is string => Boolean(ref)));
    const leIds = pending
      .map((row) => Number(row.le_booking_id))
      .filter((id) => Number.isInteger(id));
    const suppressions = await loadSuppressions(admin);
    if (suppressions.some((row) => suppressionMatches(row, refs, leIds))) {
      fail(SUPPRESSED_DOSSIER, 409, "suppressed");
    }
    const open = await openTripsForCustomer(admin, {
      id: holder.id,
      first_name: holder.first_name || "",
      last_name: holder.last_name || "",
    });
    const reunion = reunionPlan(incomingTrip(merged, holder.id), open);
    if (reunion.hold) fail(reunion.hold, 409, "ambiguous");
    if (reunion.keeper) {
      const found = await dossierBy(admin, "id", reunion.keeper.id);
      if (found && found.customer_id === holder.id) {
        target = found;
        mergeIds = reunion.mergeIds.filter((id) => id !== found.id);
      }
    }
  }
  const persist = deps.persist ?? defaultPersist;
  const apply = deps.apply ?? defaultApply;
  const createdStatus = leCreatedDossierStatus(pending[0]?.booking.state);
  let cree = false;
  let dossierId = target?.id || "";
  let reference = target?.reference || null;
  let visible = Boolean(target?.visible_to_client);
  if (!target) {
    const saved = await persist({
      customerId: holder.id,
      extract: merged,
      status: createdStatus,
      visibleToClient: false,
    });
    cree = true;
    dossierId = saved.id;
    reference = saved.reference;
    visible = false;
    const { error } = await admin
      .from("crm_bookings")
      .update({
        notes_internal: "Réservation importée depuis Little Emperors.",
        status: createdStatus,
        visible_to_client: false,
      })
      .eq("id", dossierId);
    if (error) fail("Dossier non enregistré.", 500, "dossier");
  } else {
    await apply({
      bookingId: target.id,
      customerId: holder.id,
      extract: merged,
      visibleToClient: false,
      keepSellingPrice: true,
      leSelling: input.forcePrice ? "force" : "fill",
    });
  }
  if (mergeIds.length) {
    const merge = deps.merge ?? ((keepId: string, dropId: string) => defaultMerge(admin, keepId, dropId));
    for (const dropId of mergeIds) {
      const mergedDossier = await merge(dossierId, dropId);
      if (!mergedDossier.ok && mergedDossier.message) fail(mergedDossier.message, 409, "merge");
    }
  }
  try {
    for (const row of pending) {
      const { error } = await admin
        .from("crm_le_bookings")
        .update({ crm_booking_id: dossierId, status: "linked", last_error: null })
        .eq("id", row.id);
      if (error) fail("Réservation non rattachée.", 500, "link");
    }
  } catch (err) {
    if (cree) {
      try {
        await (deps.deleteBooking ?? defaultDelete)(dossierId);
      } catch {
        // Le dossier reste si le retrait échoue. Le rattachement n’est pas à moitié caché.
      }
    }
    throw err;
  }
  const remember = deps.rememberHotel ?? ((hotelId: number, bookingId: string) => defaultRemember(admin, hotelId, bookingId));
  for (const row of pending) {
    if (row.booking.hotel_id != null) await remember(row.booking.hotel_id, dossierId);
  }
  const priced: Awaited<ReturnType<typeof applyStoredLePrices>>[] = [];
  for (const row of pending) {
    priced.push(
      await applyStoredLePrices(admin, dossierId, row.booking, {
        forcePrice: input.forcePrice,
        quote: quotes.get(row.id) ?? null,
      })
    );
  }
  await (deps.refresh ?? defaultRefresh)(dossierId);
  const hotel = (merged.items || []).filter((item) => item.kind === "hotel");
  const warnings = priced.map((row) => row.warning).filter((row): row is string => Boolean(row));
  return {
    dossier_id: dossierId,
    reference,
    bookingId: dossierId,
    cree,
    deja: false,
    statut: !visible && target?.status === "cancelled" ? "annule" : visible ? "visible" : "non_visible",
    visible_client: visible,
    cartes: hotel.map((item, index) => cardPriceView(item, priced[index])),
    reservations: picked.map((row) => ({ id: row.id, reference: refLabel(row.booking) })),
    avertissements: warnings,
    grand_livre: LE_LEDGER_NOTE,
    message: false as const,
    invite: false as const,
  };
}

export async function importLittleEmperorsFromMcp(raw: Record<string, unknown>, deps?: LeImportDeps) {
  const { McpWriteError } = await import("@/lib/crm/mcp-write");
  try {
    return await importLittleEmperorsReservations(leImportInput(raw), deps);
  } catch (err) {
    if (err instanceof LittleEmperorsError || err instanceof BookingIssuesError) throw new McpWriteError(err.message);
    if (err instanceof McpWriteError) throw err;
    throw new McpWriteError("Import Little Emperors impossible.");
  }
}
