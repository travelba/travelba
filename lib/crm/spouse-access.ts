import type { SupabaseClient } from "@supabase/supabase-js";
import { twinIdsOf } from "./customer-twins";
import { missingDbColumn } from "./optional-column";
import { spouseBookingIsPrivate, spouseSharesBooking, type ShareCompanion, type ShareSpouse, type ShareTraveler } from "./spouse-share";
import { twinTravelsOnBooking, type TravelAudienceCompanion, type TravelAudienceTraveler, type TravelAudienceTwin } from "./travel-whatsapp-audience";

type TravelerRow = {
  booking_id: string;
  companion_id: string | null;
  is_account_holder: boolean | null;
  first_name: string | null;
  last_name: string | null;
  usage_name?: string | null;
  birth_date?: string | null;
};

type CompanionRow = {
  id: string;
  customer_id: string;
  relationship: string | null;
  first_name: string | null;
  last_name: string | null;
  usage_name: string | null;
  birth_date: string | null;
};

type ViewerRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  usage_name: string | null;
  birth_date: string | null;
};

function asCompanion(row: CompanionRow): ShareCompanion {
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

function asTraveler(row: TravelerRow): ShareTraveler {
  return {
    isAccountHolder: row.is_account_holder === true,
    companionId: row.companion_id,
    firstName: row.first_name,
    lastName: row.last_name,
    usageName: row.usage_name,
    birthDate: row.birth_date,
  };
}

function audienceTraveler(row: TravelerRow): TravelAudienceTraveler {
  return {
    id: row.booking_id,
    companionId: row.companion_id,
    isAccountHolder: row.is_account_holder === true,
    firstName: row.first_name,
    lastName: row.last_name,
  };
}

function audienceCompanion(row: CompanionRow): TravelAudienceCompanion {
  return {
    id: row.id,
    customerId: row.customer_id,
    relationship: row.relationship,
    phone: null,
    firstName: row.first_name,
    lastName: row.last_name,
    usageName: row.usage_name,
    birthDate: row.birth_date,
    optOutAt: null,
    introSentAt: null,
  };
}

/**
 * Dossiers montrés du conjoint que cette fiche peut lire.
 * Le sien n’y est pas : il passe par son propre identifiant.
 */
export async function sharedTwinBookingIds(admin: SupabaseClient, viewerId: string): Promise<string[]> {
  const twinIds = await twinIdsOf(admin, viewerId);
  if (!twinIds.length) return [];
  const viewer = await admin
    .from("crm_customers")
    .select("id, first_name, last_name, usage_name, birth_date")
    .eq("id", viewerId)
    .maybeSingle();
  if (viewer.error || !viewer.data) return [];
  const person = viewer.data as ViewerRow;
  const staySelect = "id, customer_id, status, reference, trip_purpose";
  let stays = await admin
    .from("crm_bookings")
    .select(staySelect)
    .in("customer_id", twinIds)
    .eq("visible_to_client", true)
    .is("archived_at", null);
  let purposeReady = true;
  if (stays.error && missingDbColumn(stays.error, "trip_purpose")) {
    purposeReady = false;
    stays = (await admin
      .from("crm_bookings")
      .select("id, customer_id, status, reference")
      .in("customer_id", twinIds)
      .eq("visible_to_client", true)
      .is("archived_at", null)) as typeof stays;
  }
  if (stays.error) return [];
  const bookings = ((stays.data || []) as { id: string; customer_id: string; status: string | null; reference: string | null; trip_purpose?: string | null }[]).filter(
    (row) => row.status !== "cancelled" && row.id && !spouseBookingIsPrivate(row.reference)
  );
  if (!bookings.length) return [];
  const bookingIds = bookings.map((row) => row.id);
  const familyIds = [viewerId, ...twinIds];
  const [travelerQuery, companionQuery] = await Promise.all([
    admin
      .from("crm_booking_travelers")
      .select("booking_id, companion_id, is_account_holder, first_name, last_name, usage_name, birth_date")
      .in("booking_id", bookingIds),
    admin
      .from("crm_travel_companions")
      .select("id, customer_id, relationship, first_name, last_name, usage_name, birth_date")
      .in("customer_id", familyIds),
  ]);
  if (travelerQuery.error || companionQuery.error) return [];
  const travelers = (travelerQuery.data || []) as TravelerRow[];
  const companions = (companionQuery.data || []) as CompanionRow[];
  const shareCompanions = companions.map(asCompanion);
  const audienceCompanions = companions.map(audienceCompanion);
  const spouse: ShareSpouse = {
    id: person.id,
    first_name: person.first_name,
    last_name: person.last_name,
    usage_name: person.usage_name,
    birth_date: person.birth_date,
  };
  const twinAudience: TravelAudienceTwin = {
    id: person.id,
    phone: null,
    firstName: person.first_name,
    lastName: person.last_name,
    usageName: person.usage_name,
    birthDate: person.birth_date,
    optInAt: null,
    optOutAt: null,
  };
  const shared: string[] = [];
  for (const booking of bookings) {
    const rows = travelers.filter((row) => row.booking_id === booking.id);
    const family = spouseSharesBooking({
      ownerId: booking.customer_id,
      spouse,
      travelers: rows.map(asTraveler),
      companions: shareCompanions,
      reference: booking.reference,
      tripPurpose: booking.trip_purpose,
      purposeReady,
    });
    if (purposeReady) {
      if (family.shared) shared.push(booking.id);
      continue;
    }
    const travels = twinTravelsOnBooking({
      twin: twinAudience,
      holderId: booking.customer_id,
      travelers: rows.map(audienceTraveler),
      companions: audienceCompanions,
    });
    if (travels || family.shared) shared.push(booking.id);
  }
  return shared;
}
