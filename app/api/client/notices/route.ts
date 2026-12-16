import { NextResponse } from "next/server";
import { requireCustomer } from "@/lib/crm/auth";
import { clientHidesPrices } from "@/lib/crm/client-price-privacy";
import { CLIENT_NOTICE_LIMIT, presentClientNotices, type ClientBalance, type ClientNotice } from "@/lib/crm/client-notices";
import { homeTripNotice, mergeHomeTripNotice, type HomeFlight, type HomeTransfer } from "@/lib/crm/home-trip-notice";
import { companyLedgerOwnerId } from "@/lib/crm/spouse-admin";
import { pushTargetPath } from "@/lib/crm/native-portal";
import { createServiceClient } from "@/lib/supabase/admin";
import { isActiveItem } from "@/lib/crm/types";
import type { SupabaseClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

type NoticeRow = {
  id: string;
  title: string;
  message: string;
  action_url: string | null;
  created_at: string;
  idempotency_key?: string | null;
  booking_id?: string | null;
};

type BookingRow = {
  id: string;
  reference: string | null;
  end_date: string | null;
};

type ItemRow = {
  booking_id: string;
  kind: string;
  title: string | null;
  start_at: string | null;
  end_at: string | null;
  details: Record<string, unknown> | null;
  visible_to_client: boolean | null;
  lifecycle: string | null;
};

function asDetails(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Vols du client, pour recalculer la carte au moment de l’affichage. Null si la lecture échoue. */
async function readTripLegs(supabase: SupabaseClient): Promise<{ flights: HomeFlight[]; transfers: HomeTransfer[] } | null> {
  const bookings = await supabase
    .from("crm_bookings")
    .select("id, reference, end_date")
    .eq("visible_to_client", true)
    .neq("status", "cancelled")
    .is("archived_at", null)
    .limit(80);
  if (bookings.error) return null;
  const rows = (bookings.data || []) as BookingRow[];
  const byId = new Map(rows.filter((row) => row.reference).map((row) => [row.id, row]));
  const ids = [...byId.keys()];
  if (!ids.length) return { flights: [], transfers: [] };
  const items = await supabase
    .from("crm_booking_items")
    .select("booking_id, kind, title, start_at, end_at, details, visible_to_client, lifecycle")
    .in("booking_id", ids)
    .in("kind", ["flight", "transfer", "chauffeur"])
    .limit(400);
  if (items.error) return null;
  const flights: HomeFlight[] = [];
  const transfers: HomeTransfer[] = [];
  for (const item of (items.data || []) as ItemRow[]) {
    if (item.visible_to_client === false || !isActiveItem(item)) continue;
    const booking = byId.get(item.booking_id);
    if (!booking?.reference) continue;
    if (item.kind === "transfer" || item.kind === "chauffeur") {
      transfers.push({ bookingId: item.booking_id, title: item.title || "", startAt: item.start_at });
      continue;
    }
    if (item.kind !== "flight") continue;
    flights.push({
      bookingId: item.booking_id,
      reference: booking.reference,
      startAt: item.start_at,
      endAt: item.end_at,
      details: asDetails(item.details),
      endsOn: (booking.end_date || "").slice(0, 10) || null,
    });
  }
  return { flights, transfers };
}

/** Messages déjà posés (vol, départ, règlement). Le départ est relu sur l’heure réelle du vol. */
export async function GET() {
  const auth = await requireCustomer();
  if (auth instanceof NextResponse) return auth;
  const hidePrices = clientHidesPrices(auth.customer);
  const { data, error } = await auth.supabase
    .from("crm_notifications")
    .select("id, title, message, action_url, created_at, idempotency_key, booking_id")
    .eq("customer_id", auth.customer.id)
    .order("created_at", { ascending: false })
    .limit(40);
  if (error) return NextResponse.json({ notices: [] });

  let balances: ClientBalance[] | null = null;
  if (!hidePrices) {
    const ownerId = await companyLedgerOwnerId(auth.customer);
    const reader = ownerId === auth.customer.id ? auth.supabase : createServiceClient();
    const read = await reader
      .from("crm_customer_balances")
      .select("currency, balance")
      .eq("customer_id", ownerId);
    if (!read.error) {
      balances = ((read.data || []) as { currency?: string | null; balance?: number | string | null }[]).map((row) => ({
        currency: row.currency || "EUR",
        balance: Number(row.balance),
      }));
    }
  }

  const stored = ((data || []) as NoticeRow[])
    .map((row): ClientNotice | null => {
      const url = pushTargetPath(row.action_url || "");
      if (!url) return null;
      return {
        id: row.id,
        title: row.title,
        message: row.message,
        url,
        createdAt: row.created_at,
        idempotencyKey: row.idempotency_key || null,
        bookingId: row.booking_id || null,
      };
    })
    .filter((row) => row !== null);
  const now = new Date();
  const legs = await readTripLegs(auth.supabase);
  const presented = presentClientNotices(stored, { balances, hidePrices });
  const live = legs ? homeTripNotice({ now, flights: legs.flights, transfers: legs.transfers }) : null;
  const folded = legs ? mergeHomeTripNotice(presented, live, now) : presented;
  const notices = folded.slice(0, CLIENT_NOTICE_LIMIT).map((row) => ({
    id: row.id,
    title: row.title,
    message: row.message,
    url: row.url,
    createdAt: row.createdAt,
  }));
  return NextResponse.json({ notices });
}
