import { NextResponse } from "next/server";
import { jsonError, requireStaff } from "@/lib/crm/auth";
import { isUuid } from "@/lib/crm/ids";
import { bookingsForExpenseMatch, revolutBookingPickLabel } from "@/lib/crm/revolut-debit";
import { bookingsOfSharedCompany } from "@/lib/crm/shared-company-credit";
import { staffStayLabel } from "@/lib/crm/staff-stay";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const COLUMNS =
  "id, reference, title, destination, customer_id, billing_customer_id, payer_kind, billing_company_id, status, start_date, visible_to_client, archived_at";

type StayRow = {
  id: string;
  reference: string;
  title: string | null;
  destination: string | null;
  customer_id: string;
  billing_customer_id: string | null;
  payer_kind: string | null;
  billing_company_id: string | null;
  status: string | null;
  start_date: string | null;
  visible_to_client: boolean | null;
  archived_at: string | null;
};

export async function GET(request: Request) {
  const auth = await requireStaff();
  if (auth instanceof NextResponse) return auth;
  const url = new URL(request.url);
  const companyId = url.searchParams.get("company_id") || "";
  if (isUuid(companyId)) {
    const admin = createServiceClient();
    const { data: memberRows } = await admin
      .from("crm_company_members")
      .select("customer_id, left_at")
      .eq("company_id", companyId);
    const memberIds = ((memberRows || []) as { customer_id: string; left_at?: string | null }[])
      .filter((row) => !row.left_at)
      .map((row) => row.customer_id);
    if (!memberIds.length) return NextResponse.json({ bookings: [], companies: [], societe: true });
    const withCompany = await admin.from("crm_bookings").select(`${COLUMNS}, company_id`).in("customer_id", memberIds);
    const plain = withCompany.error
      ? await admin.from("crm_bookings").select(COLUMNS).in("customer_id", memberIds)
      : withCompany;
    if (plain.error) return jsonError("Réservations indisponibles. Réessayez.", 500);
    const stays = bookingsOfSharedCompany((plain.data || []) as (StayRow & { company_id?: string | null })[], companyId, memberIds);
    return NextResponse.json({
      bookings: stays.map((stay) => ({
        id: stay.id,
        reference: stay.reference,
        label: revolutBookingPickLabel(stay),
        status: staffStayLabel(stay),
        payer_kind: "company",
        billing_company_id: null,
      })),
      companies: [],
      societe: true,
    });
  }
  const customerId = url.searchParams.get("customer_id") || "";
  const query = (url.searchParams.get("q") || "").trim();
  if (!isUuid(customerId)) {
    const safe = query.replace(/[%_,.()]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
    if (safe.length < 2) return NextResponse.json({ bookings: [] });
    const like = `%${safe}%`;
    const found = await auth.supabase
      .from("crm_bookings")
      .select(COLUMNS)
      .or(`reference.ilike.${like},title.ilike.${like},destination.ilike.${like}`)
      .order("start_date", { ascending: false, nullsFirst: false })
      .limit(30);
    if (found.error) return jsonError("Réservations indisponibles. Réessayez.", 500);
    return NextResponse.json({
      bookings: ((found.data || []) as StayRow[]).map((stay) => ({
        id: stay.id,
        reference: stay.reference,
        label: revolutBookingPickLabel(stay),
        status: staffStayLabel(stay),
      })),
    });
  }

  const [asTraveler, asPayer] = await Promise.all([
    auth.supabase.from("crm_bookings").select(COLUMNS).eq("customer_id", customerId),
    auth.supabase.from("crm_bookings").select(COLUMNS).eq("billing_customer_id", customerId),
  ]);
  if (asTraveler.error || asPayer.error) {
    console.error("[revolut/bookings]", asTraveler.error?.code || asPayer.error?.code || "?");
    return jsonError("Réservations indisponibles. Réessayez.", 500);
  }

  const stays = bookingsForExpenseMatch(
    [...((asTraveler.data || []) as StayRow[]), ...((asPayer.data || []) as StayRow[])],
    customerId
  );
  const bookings = stays.map((stay) => ({
    id: stay.id,
    reference: stay.reference,
    label: revolutBookingPickLabel(stay),
    status: staffStayLabel(stay),
    payer_kind: stay.payer_kind,
    billing_company_id: stay.billing_company_id,
  }));
  const { data: companyRows } = await auth.supabase
    .from("crm_billing_companies")
    .select("id, company_name")
    .eq("customer_id", customerId)
    .order("sort_order");

  return NextResponse.json({
    bookings,
    companies: (companyRows || []) as { id: string; company_name: string | null }[],
  });
}
