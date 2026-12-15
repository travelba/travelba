import { NextResponse } from "next/server";
import { requireCustomer } from "@/lib/crm/auth";
import { clientHidesPrices } from "@/lib/crm/client-price-privacy";
import { companyLedgerOwnerId } from "@/lib/crm/spouse-admin";
import { presentClientNotices, type ClientBalance, type ClientNotice } from "@/lib/crm/client-notices";
import { pushTargetPath } from "@/lib/crm/native-portal";
import { createServiceClient } from "@/lib/supabase/admin";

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

/** Messages déjà posés (vol, départ, règlement). Un seul reste à régler, au solde du moment. */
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
  const notices = presentClientNotices(stored, { balances, hidePrices }).map((row) => ({
    id: row.id,
    title: row.title,
    message: row.message,
    url: row.url,
    createdAt: row.createdAt,
  }));
  return NextResponse.json({ notices });
}
