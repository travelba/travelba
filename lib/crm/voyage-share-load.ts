import "server-only";

import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { agencyFeeForBooking, DEFAULT_AGENCY_FEE_RATE } from "@/lib/crm/agency-fee-rate";
import { loadDiscountLines } from "@/lib/crm/booking-discounts-db";
import { customerHidesPrices } from "@/lib/crm/client-price-privacy-load";
import { piecesActives } from "@/lib/crm/dossier-piece";
import { loadFlightPartySources, withFlightPartyPassengers } from "@/lib/crm/flight-party";
import { loadHotelContacts } from "@/lib/crm/hotel-contact-load";
import type { CrmBooking, CrmBookingDocument, CrmBookingItem } from "@/lib/crm/types";
import {
  projectVoyageLecture,
  readVoyageShareLink,
  voyageShareAllowsPath,
  type VoyageBookingInput,
  type VoyageDocInput,
  type VoyageLecture,
  type VoyageShareState,
} from "@/lib/crm/voyage-share";
import { createServiceClient } from "@/lib/supabase/admin";

export type VoyagePage =
  | { kind: "closed"; state: Exclude<VoyageShareState, "valid"> }
  | { kind: "hidden" }
  | { kind: "open"; lecture: VoyageLecture };

const BOOKING_COLUMNS =
  "id, customer_id, billing_customer_id, reference, title, destination, start_date, end_date, currency, status, price_mode, forfait_amount, cover_image_path, cover_credit, notes_client, prices_visible, visible_to_client, archived_at, updated_at, agency_commission, agency_fee_rate, fee_mode, offer_chauffeur, offer_greeter, offer_checkin, offer_visa";

function adminOrNull() {
  try {
    return createServiceClient();
  } catch {
    return null;
  }
}

/** Séjour montré au client, ou pourquoi la page reste fermée. Aucune écriture. */
export const loadVoyagePage = cache(async (token: string): Promise<VoyagePage> => {
  const admin = adminOrNull();
  if (!admin) return { kind: "closed", state: "unavailable" };
  let link: Awaited<ReturnType<typeof readVoyageShareLink>>;
  try {
    link = await readVoyageShareLink(admin, token);
  } catch {
    return { kind: "closed", state: "unavailable" };
  }
  if (link.state !== "valid" || !link.bookingId) {
    return { kind: "closed", state: link.state === "valid" ? "unknown" : link.state };
  }
  try {
    const lecture = await lectureForBooking(admin, link.bookingId);
    if (!lecture) return { kind: "hidden" };
    return { kind: "open", lecture };
  } catch {
    return { kind: "closed", state: "unavailable" };
  }
});

async function lectureForBooking(admin: SupabaseClient, bookingId: string) {
  const { data, error } = await admin.from("crm_bookings").select(BOOKING_COLUMNS).eq("id", bookingId).maybeSingle();
  if (error || !data) return null;
  const booking = data as VoyageBookingInput & {
    customer_id?: string | null;
    billing_customer_id?: string | null;
    agency_fee_rate?: number | null;
  };
  const [{ data: itemRows }, { data: docRows }, { data: travelerRows }, city, hidePrices, party] = await Promise.all([
    admin.from("crm_booking_items").select("*").eq("booking_id", bookingId).order("sort_order"),
    admin.from("crm_booking_documents").select("*").eq("booking_id", bookingId).eq("visible_to_client", true),
    admin.from("crm_booking_travelers").select("id").eq("booking_id", bookingId),
    customerCity(admin, booking.customer_id || ""),
    customerHidesPrices(booking.customer_id || ""),
    loadFlightPartySources(admin, bookingId).catch(() => null),
  ]);
  let items = withFlightPartyPassengers((itemRows || []) as CrmBookingItem[], party);
  try {
    items = await loadHotelContacts(bookingId, items);
  } catch {
    // Les cartes restent celles du dossier.
  }
  const discounts = await loadDiscountLines([bookingId], admin).catch(() => null);
  let rate = DEFAULT_AGENCY_FEE_RATE;
  try {
    rate = (await agencyFeeForBooking(admin, booking as CrmBooking)).rate;
  } catch {
    rate = DEFAULT_AGENCY_FEE_RATE;
  }
  const projected = projectVoyageLecture({
    booking,
    items,
    docs: piecesActives((docRows || []) as CrmBookingDocument[]) as VoyageDocInput[],
    hidePrices,
    homeCity: city,
    travelerCount: (travelerRows || []).length,
    agencyFeeRate: rate,
    discounts: discounts ? discounts.get(bookingId) || [] : null,
  });
  return projected.open ? projected.lecture : null;
}

async function customerCity(admin: SupabaseClient, customerId: string) {
  if (!customerId) return null;
  const { data } = await admin.from("crm_customers").select("city").eq("id", customerId).maybeSingle();
  const city = (data as { city?: string | null } | null)?.city;
  return city || null;
}

/** Pièce ou couverture de CE séjour, seulement si le jeton est actif et le fichier montré. */
export async function voyageFileAllowed(token: string, path: string) {
  const admin = adminOrNull();
  if (!admin) return false;
  let link: Awaited<ReturnType<typeof readVoyageShareLink>>;
  try {
    link = await readVoyageShareLink(admin, token);
  } catch {
    return false;
  }
  if (link.state !== "valid" || !link.bookingId) return false;
  const { data } = await admin
    .from("crm_bookings")
    .select("id, customer_id, cover_image_path, visible_to_client, archived_at")
    .eq("id", link.bookingId)
    .maybeSingle();
  const booking = data as {
    id: string;
    customer_id?: string | null;
    cover_image_path?: string | null;
    visible_to_client?: boolean | null;
    archived_at?: string | null;
  } | null;
  if (!booking?.visible_to_client || booking.archived_at) return false;
  const hidePrices = await customerHidesPrices(booking.customer_id || "");
  const { data: docs } = await admin
    .from("crm_booking_documents")
    .select("storage_path, visible_to_client, kind, file_name")
    .eq("booking_id", booking.id)
    .eq("visible_to_client", true);
  return voyageShareAllowsPath(
    path,
    booking,
    (docs || []) as { storage_path?: string | null; visible_to_client?: boolean | null; kind?: string | null; file_name?: string | null }[],
    hidePrices
  );
}
