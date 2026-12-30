import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { timezoneForIata } from "./airport-time";
import { resolveHotelBreakfastStatus } from "./hotel-breakfast";
import { greetingGivenName } from "./identity";
import {
  arriveeVeilleVariables,
  carnetPretVariables,
  hotelArrivalParagraph,
  lot2LogicalKey,
  lot2Preview,
  resolveLot2Sid,
} from "./lot2-whatsapp";
import { hotelPrecheckinUrl, shownPracticalInfo } from "./practical-info";
import { toE164 } from "./phone";
import { stayDestinationLine } from "./stay-phrase";
import { timezoneForStay } from "./stay-timezone";
import { ensureTripShareCode } from "./trip-share-code";
import { sendGuardedContentTemplate } from "./whatsapp-dispatch";
import { localMinutes } from "./whatsapp-hours";
import { proactiveWhatsappAllowed } from "./whatsapp-concierge";

const DAY = 24 * 60 * 60 * 1000;

type Booking = {
  id: string;
  reference: string;
  customer_id: string;
  title: string | null;
  destination: string | null;
  start_date: string | null;
  visible_to_client: boolean | null;
  archived_at: string | null;
  status: string | null;
  practical_info?: string | null;
};

function addDays(day: string, days: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function localDay(now: Date, zone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

async function recipients(admin: SupabaseClient, booking: Booking) {
  const { data: customer } = await admin
    .from("crm_customers")
    .select("id, first_name, phone, email, whatsapp_opt_in_at, whatsapp_opt_out_at")
    .eq("id", booking.customer_id)
    .maybeSingle();
  const rows: { phone: string; firstName: string; email: string | null; customerId: string }[] = [];
  const seen = new Set<string>();
  const holderPhone = customer?.phone ? toE164(customer.phone, "FR") : null;
  if (customer && holderPhone && proactiveWhatsappAllowed(customer)) {
    rows.push({
      phone: holderPhone,
      firstName: customer.first_name || "",
      email: customer.email || null,
      customerId: customer.id,
    });
    seen.add(holderPhone);
  }
  const { data: travelers } = await admin
    .from("crm_booking_travelers")
    .select("companion_id, is_account_holder, first_name, whatsapp_travel_updates")
    .eq("booking_id", booking.id);
  const companionIds = (travelers || []).map((row) => row.companion_id).filter(Boolean);
  const { data: companions } = companionIds.length
    ? await admin.from("crm_travel_companions").select("id, phone, first_name, whatsapp_opt_out_at").in("id", companionIds)
    : { data: [] };
  const byId = new Map((companions || []).map((row) => [row.id, row]));
  for (const traveler of travelers || []) {
    if (traveler.is_account_holder || traveler.whatsapp_travel_updates === false || !traveler.companion_id) continue;
    const companion = byId.get(traveler.companion_id);
    const phone = companion?.phone ? toE164(companion.phone, "FR") : null;
    if (!companion || !phone || companion.whatsapp_opt_out_at || seen.has(phone)) continue;
    seen.add(phone);
    rows.push({
      phone,
      firstName: companion.first_name || traveler.first_name || "",
      email: customer?.email || null,
      customerId: booking.customer_id,
    });
  }
  return rows;
}

export async function runLot2StayNotices(admin: SupabaseClient, now = new Date()) {
  const carnetSid = await resolveLot2Sid("carnet_pret");
  const arriveeSid = await resolveLot2Sid("arrivee_veille_consolide");
  const from = new Date(now.getTime() - DAY).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 5 * DAY).toISOString().slice(0, 10);
  const { data: bookings } = await admin
    .from("crm_bookings")
    .select("id, reference, customer_id, title, destination, start_date, visible_to_client, archived_at, status, practical_info")
    .eq("visible_to_client", true)
    .is("archived_at", null)
    .neq("status", "cancelled")
    .gte("start_date", from)
    .lte("start_date", to)
    .limit(200);
  let carnet = 0;
  let arrivee = 0;
  for (const booking of (bookings || []) as Booking[]) {
    if (!booking.start_date) continue;
    const { data: items } = await admin
      .from("crm_booking_items")
      .select("id, kind, title, start_at, end_at, confirmation_ref, details, visible_to_client, lifecycle")
      .eq("booking_id", booking.id);
    const visible = (items || []).filter((item) => item.visible_to_client !== false && item.lifecycle !== "cancelled" && item.lifecycle !== "superseded");
    const hotel = visible.find((item) => item.kind === "hotel");
    const details = (hotel?.details || {}) as Record<string, unknown>;
    const zone =
      timezoneForStay({
        city: typeof details.city === "string" ? details.city : null,
        destination: booking.destination,
      }).zone ||
      timezoneForIata(typeof visible.find((item) => item.kind === "flight")?.details && typeof (visible.find((item) => item.kind === "flight")?.details as Record<string, unknown>).to === "string" ? String((visible.find((item) => item.kind === "flight")?.details as Record<string, unknown>).to) : "") ||
      "Europe/Paris";
    const today = localDay(now, zone);
    const minutes = localMinutes(now, zone);
    const people = await recipients(admin, booking);
    const token = await ensureTripShareCode(admin, booking.id);
    const destination = stayDestinationLine({ destination: booking.destination, title: booking.title }) || booking.destination || booking.title || "votre séjour";

    if (carnetSid && token && booking.start_date === addDays(today, 3) && minutes >= 10 * 60 && minutes < 11 * 60) {
      for (const person of people) {
        const variables = carnetPretVariables({
          firstName: greetingGivenName(person.firstName) || person.firstName,
          destination,
          token,
        });
        const preview = variables ? lot2Preview("carnet_pret", variables) : null;
        if (!variables || !preview) continue;
        const sent = await sendGuardedContentTemplate({
          admin,
          phone: person.phone,
          contentSid: carnetSid,
          variables,
          templateKey: "carnet_pret",
          bookingId: booking.id,
          customerId: person.customerId,
          dedupeKey: lot2LogicalKey({ bookingId: booking.id, recipient: person.phone, template: "carnet_pret", step: booking.start_date }),
          body: preview,
          email: person.email,
          zone,
          now,
        });
        if (sent.ok) carnet += 1;
      }
    }

    const hotelDay = String(hotel?.start_at || booking.start_date).slice(0, 10);
    if (arriveeSid && token && hotel && hotelDay === addDays(today, 1) && minutes >= 18 * 60 && minutes <= 20 * 60 + 30) {
      const breakfast = resolveHotelBreakfastStatus({ kind: "hotel", details });
      const hotelText = hotelArrivalParagraph({
        hotel: (typeof details.hotel_name === "string" && details.hotel_name) || hotel.title || "votre hôtel",
        reservation: hotel.confirmation_ref || "",
        breakfast: breakfast.stated ? (breakfast.included ? "inclus" : "non inclus") : "",
        precheckinUrl: hotelPrecheckinUrl(details),
      });
      const sameDay = visible.filter((item) => String(item.start_at || "").slice(0, 10) === hotelDay && (item.kind === "transfer" || item.kind === "car"));
      const practical = [
        ...sameDay.map((item) => item.title).filter(Boolean),
        shownPracticalInfo(booking.practical_info) || "",
      ]
        .filter(Boolean)
        .join(" · ");
      for (const person of people) {
        const variables = arriveeVeilleVariables({
          firstName: person.firstName,
          destination,
          hotelParagraph: hotelText,
          practicalParagraph: practical,
          token,
        });
        const preview = variables ? lot2Preview("arrivee_veille_consolide", variables) : null;
        if (!variables || !preview) continue;
        const sent = await sendGuardedContentTemplate({
          admin,
          phone: person.phone,
          contentSid: arriveeSid,
          variables,
          templateKey: "arrivee_veille_consolide",
          bookingId: booking.id,
          customerId: person.customerId,
          dedupeKey: lot2LogicalKey({
            bookingId: booking.id,
            recipient: person.phone,
            template: "arrivee_veille_consolide",
            step: hotelDay,
          }),
          body: preview,
          email: person.email,
          zone,
          now,
        });
        if (sent.ok) arrivee += 1;
      }
    }
  }
  return { ok: true, carnet, arrivee };
}
