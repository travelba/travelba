import type { SupabaseClient } from "@supabase/supabase-js";
import { sortBookingsByProximity } from "./admin-list";
import { clientTravelsAs } from "./company-role";
import { twinsForCustomers } from "./customer-twins";
import { greetingGivenName } from "./identity";
import { sameRecordedIdentity, type PersonIdentity } from "./person-match";
import { stayToday } from "./stay-moment";
import {
  spouseBookingIsPrivate,
  spouseSharesBooking,
  spouseTravelsOnBooking,
  type ShareCompanion,
  type ShareTraveler,
} from "./spouse-share";
import { missingDbColumn } from "./optional-column";
import { foldLetters } from "./text";

/** Rôle d’un dossier sur la fiche : le sien, celui du conjoint, ou un séjour où il voyage. */
export type ClientDossierLien = "titulaire" | "conjoint" | "voyageur";

export type ClientDossierViewer = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  usage_name?: string | null;
  birth_date?: string | null;
};

export type ClientDossierBooking = {
  id: string;
  customer_id: string;
  reference?: string | null;
  trip_purpose?: string | null;
};

export type ClientDossierTraveler = {
  booking_id: string;
  companion_id?: string | null;
  is_account_holder?: boolean | null;
  first_name?: string | null;
  last_name?: string | null;
  usage_name?: string | null;
  birth_date?: string | null;
};

export type ClassifiedClientDossier = {
  id: string;
  customerId: string;
  reference: string | null;
  lien: ClientDossierLien;
};

export type ClientDossierLink = ClassifiedClientDossier & {
  customer_id: string;
  title: string | null;
  destination: string | null;
  start_date: string | null;
  end_date: string | null;
  created_at: string | null;
  archived_at: string | null;
  status: string | null;
  /** Prénom du titulaire du dossier. Vide quand le client de la fiche en est le titulaire. */
  titulaire: string | null;
};

type NameNeedle = { folded: string; first: string; last: string };

type StoredBooking = {
  id: string;
  customer_id: string;
  reference: string | null;
  title: string | null;
  destination: string | null;
  start_date: string | null;
  end_date: string | null;
  created_at: string | null;
  archived_at: string | null;
  status: string | null;
  trip_purpose?: string | null;
};

type StoredCompanion = {
  id: string;
  customer_id: string;
  relationship: string | null;
  first_name: string | null;
  last_name: string | null;
  usage_name: string | null;
  birth_date: string | null;
};

const BOOKING_COLUMNS =
  "id, customer_id, reference, title, destination, start_date, end_date, created_at, archived_at, status, trip_purpose";
const BOOKING_COLUMNS_LEGACY =
  "id, customer_id, reference, title, destination, start_date, end_date, created_at, archived_at, status";
const TRAVELER_COLUMNS = "booking_id, companion_id, is_account_holder, first_name, last_name, usage_name, birth_date";
const COMPANION_COLUMNS = "id, customer_id, relationship, first_name, last_name, usage_name, birth_date";

function personOf(viewer: ClientDossierViewer): PersonIdentity {
  return {
    first_name: viewer.first_name ?? null,
    last_name: viewer.last_name ?? null,
    usage_name: viewer.usage_name,
    birth_date: viewer.birth_date,
  };
}

function companionPerson(row: ShareCompanion): PersonIdentity {
  return {
    first_name: row.first_name,
    last_name: row.last_name,
    usage_name: row.usage_name,
    birth_date: row.birth_date,
  };
}

function asCompanion(row: StoredCompanion): ShareCompanion {
  return {
    id: row.id,
    customerId: row.customer_id,
    relationship: row.relationship,
    first_name: row.first_name,
    last_name: row.last_name,
    usage_name: row.usage_name,
    birth_date: row.birth_date,
  };
}

function asShareTraveler(row: ClientDossierTraveler): ShareTraveler {
  return {
    isAccountHolder: row.is_account_holder === true,
    companionId: row.companion_id,
    firstName: row.first_name,
    lastName: row.last_name,
    usageName: row.usage_name,
    birthDate: row.birth_date,
  };
}

function viewerTravelsOnTwinBooking(
  viewer: ClientDossierViewer,
  travelers: ClientDossierTraveler[],
  companions: ShareCompanion[]
) {
  return spouseTravelsOnBooking({
    spouse: { id: viewer.id, ...personOf(viewer) },
    travelers: travelers.map(asShareTraveler),
    companions,
  });
}

/** Prénom + nom de naissance, et prénom + nom d’usage. Lettres seules, pour la recherche. */
export function dossierNameNeedles(person: {
  first_name?: string | null;
  last_name?: string | null;
  usage_name?: string | null;
}): NameNeedle[] {
  const firstRaw = greetingGivenName(person.first_name) || "";
  const firstFold = foldLetters(firstRaw);
  const first = ilikeSafe(firstRaw);
  const seen = new Set<string>();
  const needles: NameNeedle[] = [];
  for (const lastRaw of [person.last_name, person.usage_name]) {
    const lastFold = foldLetters(lastRaw);
    if (firstFold.length < 2 || lastFold.length < 2) continue;
    const folded = `${firstFold}%${lastFold}`;
    if (seen.has(folded)) continue;
    seen.add(folded);
    needles.push({ folded, first, last: ilikeSafe(lastRaw || "") });
  }
  return needles;
}

function ilikeSafe(value: string) {
  return value
    .replace(/[^\p{L}\s-]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Le client est voyageur de ces lignes : compagnon lié, ou le même prénom
 * avec le nom de naissance ou le nom d’usage.
 */
export function clientListedAsTraveler(
  viewer: ClientDossierViewer,
  travelers: ClientDossierTraveler[],
  companions: ShareCompanion[]
) {
  const self = personOf(viewer);
  const byId = new Map(companions.map((row) => [row.id, row]));
  for (const traveler of travelers) {
    const companion = traveler.companion_id ? byId.get(traveler.companion_id) : undefined;
    if (companion && sameRecordedIdentity(self, companionPerson(companion))) return true;
    if (clientTravelsAs(self, { first_name: traveler.first_name, last_name: traveler.last_name })) return true;
    if (
      companion &&
      (clientTravelsAs(self, { first_name: companion.first_name, last_name: companion.last_name }) ||
        clientTravelsAs(self, { first_name: companion.first_name, last_name: companion.usage_name }))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Dossiers à montrer pour une fiche, sans doublon.
 * Le sien d’abord. Sinon voyageur s’il est sur le séjour, sinon conjoint
 * si le compte lié partage ce dossier. TB-2026-0033 ne passe pas au conjoint.
 */
export function classifyClientDossiers(input: {
  viewer: ClientDossierViewer;
  twinIds: string[];
  bookings: ClientDossierBooking[];
  travelers: ClientDossierTraveler[];
  companions: ShareCompanion[];
}): ClassifiedClientDossier[] {
  const twins = new Set(input.twinIds.filter((id) => id && id !== input.viewer.id));
  const byBooking = new Map<string, ClientDossierTraveler[]>();
  for (const traveler of input.travelers) {
    const list = byBooking.get(traveler.booking_id) || [];
    list.push(traveler);
    byBooking.set(traveler.booking_id, list);
  }
  const seen = new Set<string>();
  const rows: ClassifiedClientDossier[] = [];
  for (const booking of input.bookings) {
    if (!booking.id || seen.has(booking.id)) continue;
    const reference = booking.reference ?? null;
    if (booking.customer_id === input.viewer.id) {
      seen.add(booking.id);
      rows.push({ id: booking.id, customerId: booking.customer_id, reference, lien: "titulaire" });
      continue;
    }
    const travelers = byBooking.get(booking.id) || [];
    const twin = twins.has(booking.customer_id);
    if (twin && spouseBookingIsPrivate(reference)) continue;
    const purposeReady = booking.trip_purpose !== undefined;
    const travels =
      clientListedAsTraveler(input.viewer, travelers, input.companions) ||
      (twin && viewerTravelsOnTwinBooking(input.viewer, travelers, input.companions));
    if (travels) {
      if (twin && purposeReady) {
        const share = spouseSharesBooking({
          ownerId: booking.customer_id,
          spouse: { id: input.viewer.id, ...personOf(input.viewer) },
          travelers: travelers.map(asShareTraveler),
          companions: input.companions,
          reference,
          tripPurpose: booking.trip_purpose,
          purposeReady: true,
        });
        if (!share.shared) continue;
      }
      seen.add(booking.id);
      rows.push({ id: booking.id, customerId: booking.customer_id, reference, lien: "voyageur" });
      continue;
    }
    if (!twin) continue;
    const share = spouseSharesBooking({
      ownerId: booking.customer_id,
      spouse: { id: input.viewer.id, ...personOf(input.viewer) },
      travelers: travelers.map(asShareTraveler),
      companions: input.companions,
      reference,
      tripPurpose: booking.trip_purpose,
      purposeReady,
    });
    if (!share.shared) continue;
    seen.add(booking.id);
    rows.push({ id: booking.id, customerId: booking.customer_id, reference, lien: "conjoint" });
  }
  return rows;
}

/** Lignes renvoyées par fiche_client : le rôle, pas les montants. */
export function clientDossierPublicLines(rows: ClientDossierLink[], today = stayToday()) {
  return sortBookingsByProximity(rows, today).map((row) => ({
    id: row.id,
    reference: row.reference,
    titre: row.title,
    lien: row.lien,
    titulaire: row.titulaire,
  }));
}

type DbError = { code?: string; message?: string } | null;

async function readIn<T>(
  admin: SupabaseClient,
  table: string,
  columns: string,
  column: string,
  ids: string[]
): Promise<{ rows: T[]; error: DbError }> {
  if (!ids.length) return { rows: [], error: null };
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += 80) {
    const slice = ids.slice(index, index + 80);
    const { data, error } = await admin.from(table).select(columns).in(column, slice);
    if (error) return { rows: [], error };
    rows.push(...((data || []) as T[]));
  }
  return { rows, error: null };
}

async function searchPeople<T>(
  admin: SupabaseClient,
  table: string,
  columns: string,
  needles: NameNeedle[]
): Promise<T[]> {
  if (!needles.length) return [];
  const folded = needles.map((needle) => `search_text.ilike.%${needle.folded}%`).join(",");
  const first = await admin.from(table).select(columns).or(folded).limit(800);
  if (!first.error) return (first.data || []) as T[];
  const message = `${first.error.code || ""} ${first.error.message || ""}`;
  if (!/search_text|42703|PGRST204/i.test(message)) {
    console.error("[fiche] dossiers liés", first.error.code ?? "?");
    return [];
  }
  const parts = needles
    .filter((needle) => needle.first.length >= 2 && needle.last.length >= 2)
    .map((needle) => `and(first_name.ilike.%${needle.first}%,last_name.ilike.%${needle.last}%)`);
  if (!parts.length) return [];
  const second = await admin.from(table).select(columns).or(parts.join(",")).limit(800);
  if (second.error) {
    console.error("[fiche] dossiers liés", second.error.code ?? "?");
    return [];
  }
  return (second.data || []) as T[];
}

function logRead(error: DbError) {
  if (error) console.error("[fiche] dossiers liés", error.code ?? "?");
}

/**
 * Dossiers de ces fiches : titulaire, conjoint lié (règle de l’espace client),
 * voyageur. Null si la lecture des dossiers échoue : l’appelant garde l’ancien compteur.
 */
export async function loadClientDossierLinks(
  admin: SupabaseClient,
  viewers: ClientDossierViewer[]
): Promise<Map<string, ClientDossierLink[]> | null> {
  const people = viewers.filter((row) => row.id);
  const result = new Map<string, ClientDossierLink[]>();
  if (!people.length) return result;
  const ids = [...new Set(people.map((row) => row.id))];
  let twinMap = new Map<string, string[]>();
  try {
    const twins = await twinsForCustomers(admin, ids);
    twinMap = new Map(
      ids.map((id) => [id, (twins.get(id.trim().toLowerCase()) || []).map((row) => row.id)])
    );
  } catch {
    twinMap = new Map(ids.map((id) => [id, [] as string[]]));
  }
  const ownerIds = [...new Set([...ids, ...[...twinMap.values()].flat()])];
  let owned = await readIn<StoredBooking>(admin, "crm_bookings", BOOKING_COLUMNS, "customer_id", ownerIds);
  let bookingColumns = BOOKING_COLUMNS;
  if (owned.error && missingDbColumn(owned.error, "trip_purpose")) {
    bookingColumns = BOOKING_COLUMNS_LEGACY;
    owned = await readIn<StoredBooking>(admin, "crm_bookings", bookingColumns, "customer_id", ownerIds);
  }
  if (owned.error) {
    logRead(owned.error);
    return null;
  }
  const needles = people.flatMap((row) => dossierNameNeedles(row));
  const uniqueNeedles = [...new Map(needles.map((needle) => [needle.folded, needle])).values()];
  const [namedTravelers, namedCompanions, household] = await Promise.all([
    searchPeople<ClientDossierTraveler>(admin, "crm_booking_travelers", TRAVELER_COLUMNS, uniqueNeedles),
    searchPeople<StoredCompanion>(admin, "crm_travel_companions", COMPANION_COLUMNS, uniqueNeedles),
    readIn<StoredCompanion>(admin, "crm_travel_companions", COMPANION_COLUMNS, "customer_id", ownerIds),
  ]);
  if (household.error) logRead(household.error);
  const companionIds = [...new Set(namedCompanions.map((row) => row.id).filter(Boolean))];
  const byCompanion = await readIn<ClientDossierTraveler>(
    admin,
    "crm_booking_travelers",
    TRAVELER_COLUMNS,
    "companion_id",
    companionIds
  );
  if (byCompanion.error) logRead(byCompanion.error);
  const known = new Set(owned.rows.map((row) => row.id));
  const extraIds = [
    ...new Set(
      [...namedTravelers, ...(byCompanion.rows || [])]
        .map((row) => row.booking_id)
        .filter((id) => id && !known.has(id))
    ),
  ];
  const extra = await readIn<StoredBooking>(admin, "crm_bookings", bookingColumns, "id", extraIds);
  if (extra.error) logRead(extra.error);
  const bookings = [...owned.rows, ...(extra.error ? [] : extra.rows)];
  const bookingIds = bookings.map((row) => row.id);
  const travelerRead = await readIn<ClientDossierTraveler>(
    admin,
    "crm_booking_travelers",
    TRAVELER_COLUMNS,
    "booking_id",
    bookingIds
  );
  if (travelerRead.error) logRead(travelerRead.error);
  const travelers = travelerRead.error
    ? [...namedTravelers, ...(byCompanion.rows || [])]
    : travelerRead.rows;
  const companionById = new Map<string, StoredCompanion>();
  for (const row of [...(household.rows || []), ...namedCompanions]) {
    if (row.id) companionById.set(row.id, row);
  }
  const companions = [...companionById.values()].map(asCompanion);
  const given = new Map<string, string>();
  for (const viewer of people) {
    const name = greetingGivenName(viewer.first_name);
    if (name) given.set(viewer.id, name);
  }
  const missingHolders = [...new Set(bookings.map((row) => row.customer_id))].filter((id) => id && !given.has(id));
  const holders = await readIn<{ id: string; first_name: string | null }>(
    admin,
    "crm_customers",
    "id, first_name",
    "id",
    missingHolders
  );
  if (holders.error) logRead(holders.error);
  for (const row of holders.rows || []) {
    const name = greetingGivenName(row.first_name);
    if (name) given.set(row.id, name);
  }
  const bookingById = new Map(bookings.map((row) => [row.id, row]));
  for (const viewer of people) {
    const classified = classifyClientDossiers({
      viewer,
      twinIds: twinMap.get(viewer.id) || [],
      bookings,
      travelers,
      companions,
    });
    result.set(
      viewer.id,
      classified.map((row) => {
        const booking = bookingById.get(row.id);
        return {
          ...row,
          customer_id: row.customerId,
          title: booking?.title ?? null,
          destination: booking?.destination ?? null,
          start_date: booking?.start_date ?? null,
          end_date: booking?.end_date ?? null,
          created_at: booking?.created_at ?? null,
          archived_at: booking?.archived_at ?? null,
          status: booking?.status ?? null,
          titulaire: row.lien === "titulaire" ? null : given.get(row.customerId) || null,
        };
      })
    );
  }
  return result;
}
