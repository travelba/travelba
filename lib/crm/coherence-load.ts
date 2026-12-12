import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isAgencyRole } from "@/lib/crm/agency-access";
import { staffAllows } from "@/lib/crm/agency-guard";
import {
  addIsoDays,
  auditBooking,
  compareCoherenceReports,
  parisToday,
  recount,
  type CoherenceCard,
  type CoherenceCost,
  type CoherenceItem,
  type CoherencePassport,
  type CoherencePerson,
  type CoherenceReport,
  type CoherenceSnapshot,
  type CoherenceTraveler,
} from "@/lib/crm/coherence";
import { mcpActingStaff } from "@/lib/crm/mcp-auth";
import { McpReadError } from "@/lib/crm/mcp-passport";
import { createServiceClient } from "@/lib/supabase/admin";

/** Fenêtre de la vue Dossiers. Une seule lecture groupée, pas un appel comptable par dossier. */
export const COHERENCE_LIST_DAYS = 14;
const WINDOW_CAP = 60;

type Db = SupabaseClient;
type Row = Record<string, unknown>;

function text(value: unknown) {
  return typeof value === "string" ? value : value == null ? null : String(value);
}

function num(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function detailsOf(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

async function unmatchedOnCards(db: Db, ids: string[]) {
  if (!ids.length) return [] as Row[];
  const { data, error } = await db
    .from("crm_pliant_transactions")
    .select("id, card_id, merchant, status, match_status")
    .in("card_id", ids)
    .eq("match_status", "unmatched");
  if (error) throw new Error(error.message);
  return (data || []) as unknown as Row[];
}

async function selectRows(db: Db, table: string, columns: string, column: string, ids: string[]) {
  if (!ids.length) return [] as Row[];
  const first = await db.from(table).select(columns).in(column, ids);
  if (!first.error) return (first.data || []) as unknown as Row[];
  throw new Error(first.error.message);
}

async function selectFallback(db: Db, table: string, rich: string, plain: string, column: string, ids: string[]) {
  if (!ids.length) return [] as Row[];
  const first = await db.from(table).select(rich).in(column, ids);
  if (!first.error) return (first.data || []) as unknown as Row[];
  if (!/column|schema cache|does not exist/i.test(first.error.message || "")) throw new Error(first.error.message);
  const second = await db.from(table).select(plain).in(column, ids);
  if (second.error) throw new Error(second.error.message);
  return (second.data || []) as unknown as Row[];
}

function declined(status: string | null) {
  return /declin|refus|reject|fail|cancel/i.test(status || "");
}

function assemble(
  bookings: Row[],
  items: Row[],
  travelers: Row[],
  customers: Row[],
  companions: Row[],
  passports: Row[],
  cards: Row[],
  costs: Row[],
  arrivals: Row[],
  cardOwners: Row[],
  spends: Row[],
  balances: Row[],
  now: Date
) {
  const byBooking = (rows: Row[]) => {
    const map = new Map<string, Row[]>();
    for (const row of rows) {
      const id = text(row.booking_id) || "";
      const list = map.get(id) || [];
      list.push(row);
      map.set(id, list);
    }
    return map;
  };
  const itemMap = byBooking(items);
  const travelerMap = byBooking(travelers);
  const cardMap = byBooking(cards);
  const costMap = byBooking(costs);
  const arrivalMap = byBooking(arrivals);
  const customerById = new Map(customers.map((row) => [text(row.id) || "", row]));
  const companionsByCustomer = new Map<string, Row[]>();
  for (const row of companions) {
    const id = text(row.customer_id) || "";
    const list = companionsByCustomer.get(id) || [];
    list.push(row);
    companionsByCustomer.set(id, list);
  }
  const passportsByCustomer = new Map<string, Row[]>();
  for (const row of passports) {
    const id = text(row.customer_id) || "";
    const list = passportsByCustomer.get(id) || [];
    list.push(row);
    passportsByCustomer.set(id, list);
  }
  const ownerByPliant = new Map<string, Row>();
  for (const row of cardOwners) {
    const id = text(row.pliant_card_id);
    if (id) ownerByPliant.set(id, row);
  }
  const cardsByBookingPliant = new Map<string, Set<string>>();
  for (const row of cards) {
    const bookingId = text(row.booking_id) || "";
    const pliant = text(row.pliant_card_id) || "";
    const set = cardsByBookingPliant.get(bookingId) || new Set<string>();
    if (pliant) set.add(pliant);
    cardsByBookingPliant.set(bookingId, set);
  }
  const spendsByCard = new Map<string, Row[]>();
  for (const row of spends) {
    const id = text(row.card_id) || "";
    const list = spendsByCard.get(id) || [];
    list.push(row);
    spendsByCard.set(id, list);
  }

  const reports: CoherenceReport[] = [];
  for (const booking of bookings) {
    const id = text(booking.id) || "";
    const customerId = text(booking.customer_id) || "";
    const payerId = text(booking.billing_customer_id) || customerId;
    const customer = customerById.get(customerId);
    const currency = (text(booking.currency) || "EUR").toUpperCase();
    const balanceRow = balances.find(
      (row) => text(row.customer_id) === payerId && (text(row.currency) || "EUR").toUpperCase() === currency
    );
    const ownCards = cardsByBookingPliant.get(id) || new Set<string>();
    const foreign = [];
    for (const arrival of arrivalMap.get(id) || []) {
      const pliant = text(arrival.pliant_card_id);
      if (!pliant || ownCards.has(pliant)) continue;
      const owner = ownerByPliant.get(pliant);
      const ownerBooking = text(owner?.booking_id);
      if (!owner || !ownerBooking || ownerBooking === id) continue;
      foreign.push({
        label: text(owner.label) || "Carte hôtel",
        reference: text(owner.reference),
      });
    }
    const unmatched = [];
    for (const pliant of ownCards) {
      for (const spend of spendsByCard.get(pliant) || []) {
        if (declined(text(spend.status))) continue;
        unmatched.push({ label: text(spend.merchant) || "Dépense" });
      }
    }
    const snapshot: CoherenceSnapshot = {
      now,
      booking: {
        id,
        reference: text(booking.reference) || "",
        title: text(booking.title) || "",
        destination: text(booking.destination),
        status: text(booking.status),
        start_date: text(booking.start_date),
        end_date: text(booking.end_date),
        currency,
        total_amount: num(booking.total_amount),
        visible_to_client: booking.visible_to_client === true,
        include_in_ledger: booking.include_in_ledger !== false,
        client_settles_stay: booking.client_settles_stay === true,
        price_mode: text(booking.price_mode),
        forfait_amount: num(booking.forfait_amount),
        archived_at: text(booking.archived_at),
      },
      items: (itemMap.get(id) || []).map(mapItem),
      travelers: (travelerMap.get(id) || []).map(mapTraveler),
      holder: customer ? mapPerson(customer) : null,
      companions: (companionsByCustomer.get(customerId) || []).map(mapPerson),
      passports: (passportsByCustomer.get(customerId) || []).map(mapPassport),
      cards: (cardMap.get(id) || []).map(mapCard),
      foreignCards: foreign,
      costs: (costMap.get(id) || []).map(mapCost),
      unmatchedSpends: unmatched,
      customerBalance: balanceRow ? num(balanceRow.balance) : null,
    };
    reports.push(auditBooking(snapshot));
  }
  return reports;
}

function mapItem(row: Row): CoherenceItem {
  return {
    id: text(row.id) || "",
    kind: text(row.kind),
    title: text(row.title),
    supplier: text(row.supplier),
    confirmation_ref: text(row.confirmation_ref),
    start_at: text(row.start_at),
    end_at: text(row.end_at),
    amount: num(row.amount),
    lifecycle: text(row.lifecycle),
    price_mode: text(row.price_mode),
    details: detailsOf(row.details),
  };
}

function mapPerson(row: Row): CoherencePerson & { id?: string } {
  return {
    id: text(row.id) || undefined,
    first_name: text(row.first_name),
    last_name: text(row.last_name),
    usage_name: text(row.usage_name),
    birth_date: text(row.birth_date),
  };
}

function mapTraveler(row: Row): CoherenceTraveler {
  return {
    ...mapPerson(row),
    id: text(row.id) || "",
    companion_id: text(row.companion_id),
    is_account_holder: row.is_account_holder === true,
  };
}

function mapPassport(row: Row): CoherencePassport {
  return {
    id: text(row.id) || "",
    customer_id: text(row.customer_id) || "",
    companion_id: text(row.companion_id),
    traveler_id: text(row.traveler_id),
    doc_type: text(row.doc_type) || "passport",
    first_name: text(row.first_name),
    last_name: text(row.last_name),
    usage_name: text(row.usage_name),
    birth_date: text(row.birth_date),
    expires_on: text(row.expires_on),
  };
}

function mapCard(row: Row): CoherenceCard {
  return {
    id: text(row.id) || "",
    booking_id: text(row.booking_id) || "",
    label: text(row.label) || "",
    valid_to: text(row.valid_to),
    status: text(row.status),
    last4: text(row.last4),
  };
}

function mapCost(row: Row): CoherenceCost {
  return {
    id: text(row.id) || "",
    booking_item_id: text(row.booking_item_id),
    amount_eur: num(row.amount_eur) || 0,
  };
}

const BOOKING_RICH =
  "id, reference, title, destination, status, start_date, end_date, currency, total_amount, customer_id, billing_customer_id, visible_to_client, include_in_ledger, client_settles_stay, price_mode, forfait_amount, archived_at";
const BOOKING_PLAIN =
  "id, reference, title, destination, status, start_date, end_date, currency, total_amount, customer_id, billing_customer_id, visible_to_client, include_in_ledger, client_settles_stay, archived_at";

async function loadBundle(db: Db, bookings: Row[], now: Date) {
  const ids = bookings.map((row) => text(row.id) || "").filter(Boolean);
  const customerIds = [
    ...new Set(bookings.flatMap((row) => [text(row.customer_id), text(row.billing_customer_id)]).filter((id): id is string => Boolean(id))),
  ];
  const [items, travelers, cards, costs, arrivals, customers] = await Promise.all([
    selectFallback(
      db,
      "crm_booking_items",
      "id, booking_id, kind, title, supplier, confirmation_ref, start_at, end_at, amount, lifecycle, price_mode, details",
      "id, booking_id, kind, title, supplier, confirmation_ref, start_at, end_at, amount, lifecycle, details",
      "booking_id",
      ids
    ),
    selectFallback(
      db,
      "crm_booking_travelers",
      "id, booking_id, companion_id, is_account_holder, first_name, last_name, usage_name, birth_date",
      "id, booking_id, companion_id, is_account_holder, first_name, last_name",
      "booking_id",
      ids
    ),
    selectRows(db, "crm_booking_cards", "id, booking_id, pliant_card_id, label, valid_to, status, last4", "booking_id", ids),
    selectRows(db, "crm_trip_costs", "id, booking_id, booking_item_id, amount_eur", "booking_id", ids),
    selectRows(db, "crm_hotel_arrivals", "booking_id, pliant_card_id", "booking_id", ids),
    selectFallback(
      db,
      "crm_customers",
      "id, first_name, last_name, usage_name, birth_date",
      "id, first_name, last_name, usage_name",
      "id",
      customerIds
    ),
  ]);
  const pliantIds = [
    ...new Set(
      [...cards, ...arrivals].map((row) => text(row.pliant_card_id)).filter((id): id is string => Boolean(id))
    ),
  ];
  const [companions, passports, balances, cardOwners, spends] = await Promise.all([
    selectFallback(
      db,
      "crm_travel_companions",
      "id, customer_id, first_name, last_name, usage_name, birth_date",
      "id, customer_id, first_name, last_name",
      "customer_id",
      customerIds
    ),
    selectRows(
      db,
      "crm_travel_documents",
      "id, customer_id, companion_id, traveler_id, doc_type, first_name, last_name, usage_name, birth_date, expires_on",
      "customer_id",
      customerIds
    ).then((rows) => rows.filter((row) => text(row.doc_type) === "passport")),
    selectRows(db, "crm_customer_balances", "customer_id, currency, balance", "customer_id", customerIds),
    selectRows(db, "crm_booking_cards", "booking_id, pliant_card_id, label", "pliant_card_id", pliantIds),
    unmatchedOnCards(db, pliantIds),
  ]);
  const references = new Map<string, string>();
  const ownerBookingIds = [
    ...new Set(
      cardOwners
        .map((row) => text(row.booking_id))
        .filter((id): id is string => Boolean(id) && !ids.includes(id || ""))
    ),
  ];
  if (ownerBookingIds.length) {
    const others = await selectRows(db, "crm_bookings", "id, reference", "id", ownerBookingIds);
    for (const row of others) references.set(text(row.id) || "", text(row.reference) || "");
  }
  for (const row of bookings) references.set(text(row.id) || "", text(row.reference) || "");
  const owners = cardOwners.map((row) => ({
    ...row,
    reference: references.get(text(row.booking_id) || "") || null,
  }));
  return assemble(bookings, items, travelers, customers, companions, passports, cards, costs, arrivals, owners, spends, balances, now);
}

async function bookingsByIds(db: Db, ids: string[]) {
  return selectFallback(db, "crm_bookings", BOOKING_RICH, BOOKING_PLAIN, "id", ids);
}

export async function loadBookingCoherence(bookingId: string, db: Db = createServiceClient(), now = new Date()) {
  const bookings = await bookingsByIds(db, [bookingId]);
  const reports = await loadBundle(db, bookings, now);
  return reports[0] || null;
}

export async function loadDepartureCoherence(jours: number, db: Db = createServiceClient(), now = new Date()) {
  const today = parisToday(now);
  const until = addIsoDays(today, Math.max(0, jours));
  const first = await db
    .from("crm_bookings")
    .select(BOOKING_RICH)
    .is("archived_at", null)
    .neq("status", "cancelled")
    .gte("start_date", today)
    .lte("start_date", until)
    .order("start_date", { ascending: true })
    .limit(WINDOW_CAP + 1);
  let rows = (first.data || []) as Row[];
  if (first.error && /price_mode|forfait_amount/i.test(first.error.message || "")) {
    const second = await db
      .from("crm_bookings")
      .select(BOOKING_PLAIN)
      .is("archived_at", null)
      .neq("status", "cancelled")
      .gte("start_date", today)
      .lte("start_date", until)
      .order("start_date", { ascending: true })
      .limit(WINDOW_CAP + 1);
    if (second.error) throw new Error(second.error.message);
    rows = (second.data || []) as Row[];
  } else if (first.error) {
    throw new Error(first.error.message);
  }
  const tronque = rows.length > WINDOW_CAP;
  const bookings = rows.slice(0, WINDOW_CAP);
  const reports = (await loadBundle(db, bookings, now))
    .filter((report) => report.findings.length > 0)
    .sort(compareCoherenceReports);
  return { jours, tronque, reports };
}

function clampJours(value: number | undefined) {
  if (value == null || !Number.isFinite(value)) return 2;
  return Math.min(30, Math.max(0, Math.round(value)));
}

function toMcp(report: CoherenceReport) {
  return {
    id: report.bookingId,
    reference: report.reference,
    titre: report.title,
    visible: report.visible,
    depart: report.startDate,
    retour: report.endDate,
    sous_48h: report.sous48h,
    critiques: report.critique,
    a_verifier: report.aVerifier,
    alertes: report.findings.map((row) => ({
      niveau: row.severity,
      code: row.code,
      titre: row.titre,
      detail: row.detail,
    })),
  };
}

/** Lecture seule. Un dossier, ou les départs d’aujourd’hui jusqu’à J+N. Jamais la comptabilité un dossier à la fois. */
export async function readControleCoherence(input: { id?: string; reference?: string; jours?: number }) {
  const db = createServiceClient();
  const staff = mcpActingStaff();
  const montants = staff && isAgencyRole(staff.role) ? await staffAllows({ role: staff.role }, "view_margins") : !staff;
  const id = (input.id || "").trim();
  const reference = (input.reference || "").trim();
  if (id || reference) {
    let bookingId = id;
    if (!bookingId) {
      const { data, error } = await db.from("crm_bookings").select("id").eq("reference", reference).maybeSingle();
      if (error) throw new McpReadError("Le contrôle n’a pas pu être lu.");
      bookingId = text(data?.id) || "";
    }
    if (!bookingId) throw new McpReadError("Dossier introuvable.");
    const report = await loadBookingCoherence(bookingId, db);
    if (!report) throw new McpReadError("Dossier introuvable.");
    return toMcp(recount(report, montants));
  }
  const jours = clampJours(input.jours);
  const window = await loadDepartureCoherence(jours, db);
  return {
    jours,
    tronque: window.tronque,
    dossiers: window.reports.map((report) => toMcp(recount(report, montants))),
  };
}
