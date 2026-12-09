/**
 * Recompte les lignes « billet manquant » sur les dossiers actifs.
 * Lecture seule : aucun update. N’imprime pas les noms des voyageurs.
 *
 *   npx tsx scripts/sim-billets-manquants.ts
 */
import { createServiceClient } from "../lib/supabase/admin";
import {
  flightPartyShortfall,
  flightPartySourcesFromExtracts,
  flightPassengerDetails,
  missingFlightTicketNames,
  UNREAD_PASSENGER_NAMES,
  type FlightTicketTraveler,
} from "../lib/crm/flight-party";
import { shownPersonName } from "../lib/crm/identity";
import type { MatchableItem } from "../lib/crm/item-match";
import { isPlaceholderTraveler, namesReferToSamePerson, type TravelerNameContext } from "../lib/crm/person-match";

type BookingRow = {
  id: string;
  reference: string | null;
  customer_id: string | null;
  status: string | null;
};

type ItemRow = MatchableItem & {
  id: string;
  booking_id: string;
  lifecycle?: string | null;
  details?: Record<string, unknown> | null;
};

type TravelerRow = FlightTicketTraveler & { id: string; booking_id: string };

type PersonRow = {
  id: string;
  customer_id?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  usage_name?: string | null;
  birth_date?: string | null;
};

type DocRow = PersonRow & {
  doc_type?: string | null;
  companion_id?: string | null;
  traveler_id?: string | null;
};

const PAGE = 1000;

function legacyMissing(
  travelers: { first_name?: string | null; last_name?: string | null }[],
  passengers: { first_name?: string | null; last_name?: string | null }[]
) {
  const names: string[] = [];
  for (const traveler of travelers) {
    const person = { first_name: (traveler.first_name || "").trim() || null, last_name: (traveler.last_name || "").trim() || null };
    if (!person.first_name && !person.last_name) continue;
    if (isPlaceholderTraveler(person.first_name, person.last_name)) continue;
    const present = passengers.some((row) =>
      namesReferToSamePerson(person, {
        first_name: (row.first_name || "").trim() || null,
        last_name: (row.last_name || "").trim() || null,
      })
    );
    if (present) continue;
    const name = shownPersonName(person);
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

async function everyRow<T>(load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const page = await load(from, from + PAGE - 1);
    if (page.error) throw new Error(page.error.message);
    const chunk = page.data || [];
    rows.push(...chunk);
    if (chunk.length < PAGE) return rows;
  }
}

function chunks<T>(rows: T[], size: number) {
  const out: T[][] = [];
  for (let index = 0; index < rows.length; index += size) out.push(rows.slice(index, index + size));
  return out;
}

async function main() {
  const db = createServiceClient();
  const bookings = await everyRow<BookingRow>((from, to) =>
    db
      .from("crm_bookings")
      .select("id, reference, customer_id, status")
      .is("archived_at", null)
      .neq("status", "cancelled")
      .order("id")
      .range(from, to)
  );
  const ids = bookings.map((row) => row.id);
  const customerIds = [...new Set(bookings.map((row) => row.customer_id).filter((id): id is string => Boolean(id)))];
  const items: ItemRow[] = [];
  const travelers: TravelerRow[] = [];
  const extracts: { created_booking_id: string; extract: unknown }[] = [];
  for (const group of chunks(ids, 80)) {
    items.push(
      ...(await everyRow<ItemRow>((from, to) =>
        db
          .from("crm_booking_items")
          .select("id, booking_id, kind, confirmation_ref, start_at, details, lifecycle")
          .in("booking_id", group)
          .eq("kind", "flight")
          .order("id")
          .range(from, to)
      ))
    );
    travelers.push(
      ...(await everyRow<TravelerRow>((from, to) =>
        db
          .from("crm_booking_travelers")
          .select("id, booking_id, companion_id, is_account_holder, first_name, last_name")
          .in("booking_id", group)
          .order("id")
          .range(from, to)
      ))
    );
    extracts.push(
      ...(await everyRow<{ created_booking_id: string; extract: unknown }>((from, to) =>
        db
          .from("crm_email_ingest")
          .select("created_booking_id, extract")
          .in("created_booking_id", group)
          .eq("status", "attached")
          .order("id")
          .range(from, to)
      ))
    );
  }
  const holders: PersonRow[] = [];
  const companions: PersonRow[] = [];
  const docs: DocRow[] = [];
  for (const group of chunks(customerIds, 80)) {
    holders.push(
      ...(await everyRow<PersonRow>((from, to) =>
        db
          .from("crm_customers")
          .select("id, first_name, last_name, usage_name, birth_date")
          .in("id", group)
          .order("id")
          .range(from, to)
      ))
    );
    companions.push(
      ...(await everyRow<PersonRow>((from, to) =>
        db
          .from("crm_travel_companions")
          .select("id, customer_id, first_name, last_name, usage_name, birth_date")
          .in("customer_id", group)
          .order("id")
          .range(from, to)
      ))
    );
    docs.push(
      ...(await everyRow<DocRow>((from, to) =>
        db
          .from("crm_travel_documents")
          .select("id, customer_id, companion_id, traveler_id, doc_type, first_name, last_name, usage_name, birth_date")
          .in("customer_id", group)
          .in("doc_type", ["passport", "id_card"])
          .order("id")
          .range(from, to)
      ))
    );
  }

  const bookingById = new Map(bookings.map((row) => [row.id, row]));
  const travelersByBooking = new Map<string, TravelerRow[]>();
  for (const traveler of travelers) {
    const list = travelersByBooking.get(traveler.booking_id) || [];
    list.push(traveler);
    travelersByBooking.set(traveler.booking_id, list);
  }
  const sourcesByBooking = new Map<string, ReturnType<typeof flightPartySourcesFromExtracts>>();
  const extractsByBooking = new Map<string, unknown[]>();
  for (const row of extracts) {
    const list = extractsByBooking.get(row.created_booking_id) || [];
    list.push(row.extract);
    extractsByBooking.set(row.created_booking_id, list);
  }
  for (const [bookingId, list] of extractsByBooking) {
    sourcesByBooking.set(bookingId, flightPartySourcesFromExtracts(list));
  }
  const holderById = new Map(holders.map((row) => [row.id, row]));
  const companionsByCustomer = new Map<string, PersonRow[]>();
  for (const companion of companions) {
    const id = companion.customer_id || "";
    const list = companionsByCustomer.get(id) || [];
    list.push(companion);
    companionsByCustomer.set(id, list);
  }
  const docsByCustomer = new Map<string, DocRow[]>();
  for (const doc of docs) {
    const id = doc.customer_id || "";
    const list = docsByCustomer.get(id) || [];
    list.push(doc);
    docsByCustomer.set(id, list);
  }

  let beforeLines = 0;
  let beforeWithNames = 0;
  let beforeEmpty = 0;
  const beforeDossiers = new Set<string>();
  const beforeNamedDossiers = new Set<string>();
  let afterLines = 0;
  let unreadLines = 0;
  const afterDossiers = new Set<string>();
  const unreadDossiers = new Set<string>();
  const unreadRefs: string[] = [];
  let shortfallLines = 0;
  const shortfallDossiers = new Set<string>();
  const remaining: { reference: string; vol: string; reference_vol: string; lignes: number; motif: string }[] = [];

  for (const item of items) {
    if (item.lifecycle === "cancelled" || item.lifecycle === "superseded") continue;
    const booking = bookingById.get(item.booking_id);
    if (!booking) continue;
    const party = travelersByBooking.get(item.booking_id) || [];
    const sources = sourcesByBooking.get(item.booking_id) || [];
    const details = flightPassengerDetails(item, sources);
    const passengers = (details.passengers as { first_name?: string; last_name?: string }[]) || [];
    const before = legacyMissing(party, passengers);
    if (before.length) {
      beforeLines += before.length;
      beforeDossiers.add(item.booking_id);
      if (passengers.length) {
        beforeWithNames += before.length;
        beforeNamedDossiers.add(item.booking_id);
      } else beforeEmpty += before.length;
    }
    const customerId = booking.customer_id || "";
    const holder = holderById.get(customerId);
    const aliases: TravelerNameContext = {
      holder: holder
        ? {
            first_name: holder.first_name || null,
            last_name: holder.last_name || null,
            usage_name: holder.usage_name || null,
            birth_date: holder.birth_date || null,
          }
        : null,
      companions: (companionsByCustomer.get(customerId) || []).map((row) => ({
        id: row.id,
        first_name: row.first_name || null,
        last_name: row.last_name || null,
        usage_name: row.usage_name || null,
        birth_date: row.birth_date || null,
      })),
      identityDocs: docsByCustomer.get(customerId) || [],
    };
    const partyKeys = Array.isArray(item.details?.party_keys)
      ? (item.details.party_keys as unknown[]).map((key) => String(key || "")).filter(Boolean)
      : [];
    const after = missingFlightTicketNames({
      travelers: party,
      passengers,
      partyKeys,
      aliases,
      flight: item,
      sources,
    });
    const unread = after.length === 1 && after[0] === UNREAD_PASSENGER_NAMES;
    const ticketLines = unread ? [] : after.filter((name) => name !== UNREAD_PASSENGER_NAMES);
    if (unread) {
      unreadLines += 1;
      unreadDossiers.add(item.booking_id);
      const reference = booking.reference || item.booking_id;
      if (!unreadRefs.includes(reference)) unreadRefs.push(reference);
    }
    const shortfall = flightPartyShortfall(item, sources, party, { partyKeys, aliases });
    if (shortfall) {
      shortfallLines += shortfall.missing.length || 1;
      shortfallDossiers.add(item.booking_id);
    }
    if (ticketLines.length) {
      afterLines += ticketLines.length;
      afterDossiers.add(item.booking_id);
      const flightNumber = typeof item.details?.flight_number === "string" ? item.details.flight_number : "";
      remaining.push({
        reference: booking.reference || item.booking_id,
        vol: flightNumber,
        reference_vol: item.confirmation_ref || "",
        lignes: ticketLines.length,
        motif: partyKeys.length ? "coche_absent_du_billet" : "mail_couvrant_absent_de_la_carte",
      });
    }
  }

  console.log(
    JSON.stringify(
      {
        dossiers_actifs: bookings.length,
        vols_actifs: items.filter((item) => item.lifecycle !== "cancelled" && item.lifecycle !== "superseded").length,
        avant: {
          lignes: beforeLines,
          dossiers: beforeDossiers.size,
          lignes_carte_avec_noms: beforeWithNames,
          dossiers_carte_avec_noms: beforeNamedDossiers.size,
          lignes_carte_vide: beforeEmpty,
        },
        apres: { lignes_billet_manquant: afterLines, dossiers: afterDossiers.size },
        noms_non_lus: { lignes: unreadLines, dossiers: unreadDossiers.size, references: unreadRefs.sort() },
        alerte_carte_courte: { lignes: shortfallLines, dossiers: shortfallDossiers.size },
        restant: remaining.sort((a, b) => a.reference.localeCompare(b.reference)),
      },
      null,
      2
    )
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Simulation impossible.");
  process.exit(1);
});
