import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { shapeClientLedger, type ClientLedgerBooking } from "@/lib/crm/client-ledger";
import { missingDbColumn } from "@/lib/crm/optional-column";
import { listCompanyEncours } from "@/lib/crm/shared-company-store";
import {
  groupCompanyStatement,
  groupLedgerByDossier,
  type StatementBookingMeta,
  type StatementGroups,
} from "@/lib/crm/statement-groups";
import { isSharedCompanyEntry } from "@/lib/crm/shared-company-ledger";
import { customerFullName, type CrmTransaction } from "@/lib/crm/types";

type Admin = SupabaseClient;

export type CompanyStatementView = {
  companyId: string;
  legalName: string;
  currency: string;
  balance: number;
  billed: number;
  paid: number;
  bookings: StatementBookingMeta[];
  company: StatementGroups;
  personal: StatementGroups;
  sections: { key: string; label: string; dossiers: StatementGroups["dossiers"] }[];
};

const BOOKING_SELECT =
  "id, title, destination, reference, start_date, end_date, visible_to_client, payer_kind, trip_purpose, customer_id, billing_company_id, company_id, status, total_amount, agency_commission, fee_mode, client_settles_stay, archived_at";
const BOOKING_SELECT_LEGACY =
  "id, title, destination, reference, start_date, end_date, visible_to_client, payer_kind, customer_id, billing_company_id, company_id, status, total_amount, agency_commission, fee_mode, client_settles_stay";

async function loadBookings(admin: Admin, memberIds: string[], companyId: string) {
  const read = async (columns: string) => {
    const owned = memberIds.length
      ? await admin.from("crm_bookings").select(columns).in("customer_id", memberIds)
      : { data: [], error: null };
    const billed = await admin.from("crm_bookings").select(columns).eq("company_id", companyId);
    return { owned, billed };
  };
  let { owned, billed } = await read(BOOKING_SELECT);
  if (
    (owned.error && (missingDbColumn(owned.error, "trip_purpose") || missingDbColumn(owned.error, "archived_at"))) ||
    (billed.error && (missingDbColumn(billed.error, "trip_purpose") || missingDbColumn(billed.error, "archived_at")))
  ) {
    ({ owned, billed } = await read(BOOKING_SELECT_LEGACY));
  }
  const rows = [
    ...(((owned.data || []) as unknown) as Record<string, unknown>[]),
    ...(((billed.data || []) as unknown) as Record<string, unknown>[]),
  ];
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    const id = String(row.id || "");
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [row as unknown as ClientLedgerBooking & { company_id?: string | null }];
  });
}

/** Relevé société : mêmes écritures que l’encours, regroupées par dossier. Lecture seule. */
export async function loadCompanyStatement(admin: Admin, companyId: string): Promise<CompanyStatementView | null> {
  const companies = await listCompanyEncours(admin);
  const company = companies.find((row) => row.id === companyId);
  if (!company) return null;

  const { data: memberRows } = await admin
    .from("crm_company_members")
    .select("customer_id, role, left_at")
    .eq("company_id", companyId);
  const members = (memberRows || []) as { customer_id: string; role: string; left_at?: string | null }[];
  const memberIds = [...new Set(members.map((row) => row.customer_id).filter(Boolean))];
  const names = new Map<string, string>();
  if (memberIds.length) {
    const { data: people } = await admin.from("crm_customers").select("id, first_name, last_name").in("id", memberIds);
    for (const row of (people || []) as { id: string; first_name: string | null; last_name: string | null }[]) {
      names.set(row.id, customerFullName({ first_name: row.first_name || "", last_name: row.last_name || "" }));
    }
  }

  const bookings = await loadBookings(admin, memberIds, companyId);
  const bookingIds = bookings.map((booking) => booking.id);
  const [{ data: txs }, travelersRead] = await Promise.all([
    memberIds.length
      ? admin.from("crm_transactions").select("*").in("customer_id", memberIds).eq("status", "posted").order("occurred_on", { ascending: false })
      : Promise.resolve({ data: [] }),
    bookingIds.length
      ? admin.from("crm_booking_travelers").select("booking_id, first_name, last_name").in("booking_id", bookingIds)
      : Promise.resolve({ data: [] }),
  ]);
  const lines = (txs || []) as CrmTransaction[];
  const bookingsWithHolder = bookings.map((booking) => ({
    ...booking,
    owner_name: booking.customer_id ? names.get(booking.customer_id) || booking.owner_name || null : booking.owner_name || null,
  }));

  const companyRows = lines.filter((row) =>
    isSharedCompanyEntry(row, companyId, new Map(bookingsWithHolder.map((booking) => [booking.id, booking])))
  );
  const bookingMap = new Map(bookingsWithHolder.map((booking) => [booking.id, booking]));
  const personalAll = lines.filter(
    (row) =>
      !isSharedCompanyEntry(row, companyId, bookingMap) && (row.payer_kind === "personal" || !row.company_id)
  );

  const travelers = ((travelersRead.data || []) as { booking_id: string; first_name: string | null; last_name: string | null }[]);
  const companyView = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: bookingIds,
    rows: companyRows,
    walletBalance: company.balance,
    currency: company.currency || "EUR",
    bookings: bookingsWithHolder,
    audience: "staff",
    parties: { travelers },
  });
  const personalView = shapeClientLedger({
    companyRole: null,
    travelerBookingIds: bookingIds,
    rows: personalAll,
    walletBalance: 0,
    currency: company.currency || "EUR",
    bookings: bookingsWithHolder,
    audience: "staff",
    parties: { travelers },
  });

  const bookingsMeta = companyView.statementBookings || [];
  const companyGroups = groupLedgerByDossier(companyView.movements, bookingsMeta);
  const personalGroups = groupLedgerByDossier(personalView.movements, personalView.statementBookings || []);
  let billed = 0;
  let paid = 0;
  for (const row of companyRows) {
    const amount = Number(row.amount);
    if (!Number.isFinite(amount)) continue;
    if (row.direction === "credit") paid += amount;
    else billed += amount;
  }
  billed = Math.round(billed * 100) / 100;
  paid = Math.round(paid * 100) / 100;

  return {
    companyId,
    legalName: company.legalName,
    currency: company.currency || "EUR",
    balance: company.balance,
    billed,
    paid,
    bookings: bookingsMeta,
    company: companyGroups,
    personal: personalGroups,
    sections: groupCompanyStatement(companyGroups),
  };
}
