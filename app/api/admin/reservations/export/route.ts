import { NextResponse } from "next/server";
import {
  carnetVisibilityFromParams,
  compareBookingsByProximity,
  legacyCarnetVisibilityOnly,
  parseBookingSort,
  parseBookingState,
  tripStatusFromState,
  type FilterableQuery,
} from "@/lib/crm/admin-list";
import { applyBookingListFilters, bookingExportOrder, bookingsCsv } from "@/lib/crm/booking-export";
import { requireStaff } from "@/lib/crm/auth";
import { smartSearchMatch } from "@/lib/crm/smart-search";
import { directoryRank } from "@/lib/crm/directory-search";
import { ownerLabelsFor } from "@/lib/crm/dossier-responsables";
import { todayIsoDate } from "@/lib/crm/money";
import { parseOwnerFilter } from "@/lib/crm/owner-filter";
import { staffStayLabel } from "@/lib/crm/staff-stay";
import { customerFullName, type CrmBooking } from "@/lib/crm/types";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const CAP = 2000;

type Chain = FilterableQuery & {
  order: (column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) => Chain;
  limit: (count: number) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
};

export async function GET(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim();
  const state = parseBookingState(url.searchParams.get("etat") || undefined);
  const trip = tripStatusFromState(state);
  const visibility = carnetVisibilityFromParams(url.searchParams.get("visibilite") || undefined, state);
  const legacy = legacyCarnetVisibilityOnly(url.searchParams.get("visibilite") || undefined, state);
  const sort = parseBookingSort(url.searchParams.get("tri") || undefined);
  const charge = parseOwnerFilter(url.searchParams.get("qui"));
  const today = todayIsoDate();
  const order = bookingExportOrder(sort);
  const filtered = applyBookingListFilters(auth.supabase.from("crm_bookings").select("*") as unknown as FilterableQuery, {
    archivedOnly: trip === "archive",
    trip,
    visibility,
    legacyVisibility: legacy,
    charge,
    staffId: auth.staff.id,
    today,
  }) as unknown as Chain;
  const listed = order.proximity
    ? await filtered.order("id", { ascending: true }).limit(CAP)
    : await filtered
        .order(order.column, { ascending: order.ascending, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(CAP);
  if (listed.error) return NextResponse.json({ error: "Export impossible." }, { status: 500 });
  let rows = (listed.data || []) as CrmBooking[];
  if (order.proximity) rows = rows.slice().sort((a, b) => compareBookingsByProximity(a, b, today));
  const customerIds = [...new Set(rows.map((row) => row.customer_id).filter(Boolean))];
  const { data: customers } = customerIds.length
    ? await auth.supabase.from("crm_customers").select("id, first_name, last_name").in("id", customerIds)
    : { data: [] as { id: string; first_name: string | null; last_name: string | null }[] };
  const names = new Map(
    ((customers || []) as { id: string; first_name: string | null; last_name: string | null }[]).map((row) => [
      row.id,
      customerFullName({ first_name: row.first_name || "", last_name: row.last_name || "" }),
    ])
  );
  if (q) {
    rows = rows.filter((row) => {
      const blob = [row.reference, row.title, row.destination, names.get(row.customer_id), row.start_date, row.end_date]
        .filter(Boolean)
        .join(" ");
      return directoryRank(q, blob) != null || smartSearchMatch(q, blob);
    });
  }
  let owners: Record<string, string> = {};
  try {
    owners = await ownerLabelsFor(createServiceClient(), rows);
  } catch {
    owners = {};
  }
  const csv = bookingsCsv(
    rows.map((row) => ({
      reference: row.reference,
      client: names.get(row.customer_id) || "",
      title: row.title || "",
      destination: row.destination || "",
      start: row.start_date || "",
      end: row.end_date || "",
      status: staffStayLabel(row),
      visibility: row.visible_to_client ? "Visible" : "Non visible",
      amount: row.total_amount ?? "",
      currency: row.currency || "EUR",
      owner: owners[row.id] || "À prendre",
    }))
  );
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": "attachment; filename=\"dossiers.csv\"",
      "cache-control": "no-store",
    },
  });
}
