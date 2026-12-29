import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { customerFullName } from "@/lib/crm/types";
import { twinsForCustomers } from "@/lib/crm/customer-twins";
import { listCompanyEncours } from "@/lib/crm/shared-company-store";
import { groupBookingsByTripPurpose } from "@/lib/crm/trip-purpose";
import { missingDbColumn } from "@/lib/crm/optional-column";
import { sharedRoleLabel, type SharedRole } from "@/lib/crm/shared-company";

type Admin = SupabaseClient;

export type CompanyAccountMember = {
  customerId: string;
  name: string;
  role: string;
  left: boolean;
};

export type CompanyAccountFamily = {
  customerId: string;
  name: string;
  linkedTo: string;
};

export type CompanyAccountBooking = {
  id: string;
  reference: string;
  title: string | null;
  customerId: string;
  holder: string;
  trip_purpose: string | null;
  archived: boolean;
  startDate: string | null;
};

export type CompanyAccountView = {
  id: string;
  legalName: string;
  siret: string | null;
  balance: number;
  currency: string;
  members: CompanyAccountMember[];
  family: CompanyAccountFamily[];
  groups: { key: string; label: string; bookings: CompanyAccountBooking[] }[];
};

export async function listCompanyAccounts(admin: Admin) {
  return listCompanyEncours(admin);
}

export async function loadCompanyAccount(admin: Admin, companyId: string): Promise<CompanyAccountView | null> {
  const companies = await listCompanyEncours(admin);
  const company = companies.find((row) => row.id === companyId);
  if (!company) return null;
  const { data: memberRows } = await admin
    .from("crm_company_members")
    .select("customer_id, role, left_at")
    .eq("company_id", companyId);
  const membersRaw = (memberRows || []) as { customer_id: string; role: string; left_at?: string | null }[];
  const memberIds = [...new Set(membersRaw.map((row) => row.customer_id).filter(Boolean))];
  const names = new Map<string, string>();
  if (memberIds.length) {
    const { data: people } = await admin.from("crm_customers").select("id, first_name, last_name").in("id", memberIds);
    for (const row of (people || []) as { id: string; first_name: string | null; last_name: string | null }[]) {
      names.set(row.id, customerFullName({ first_name: row.first_name || "", last_name: row.last_name || "" }));
    }
  }
  const members: CompanyAccountMember[] = membersRaw.map((row) => ({
    customerId: row.customer_id,
    name: names.get(row.customer_id) || "Fiche",
    role: sharedRoleLabel(row.role as SharedRole) || row.role,
    left: Boolean(row.left_at),
  }));

  const family: CompanyAccountFamily[] = [];
  if (memberIds.length) {
    try {
      const twins = await twinsForCustomers(admin, memberIds);
      const twinIds = [...new Set([...twins.values()].flat().map((row) => row.id))].filter((id) => !memberIds.includes(id));
      if (twinIds.length) {
        const { data: people } = await admin.from("crm_customers").select("id, first_name, last_name").in("id", twinIds);
        for (const row of (people || []) as { id: string; first_name: string | null; last_name: string | null }[]) {
          names.set(row.id, customerFullName({ first_name: row.first_name || "", last_name: row.last_name || "" }));
        }
      }
      for (const memberId of memberIds) {
        for (const twin of twins.get(memberId.trim().toLowerCase()) || twins.get(memberId) || []) {
          if (memberIds.includes(twin.id)) continue;
          family.push({
            customerId: twin.id,
            name: names.get(twin.id) || twin.nom || "Fiche",
            linkedTo: names.get(memberId) || "Membre",
          });
        }
      }
    } catch {
      // Table des jumeaux absente : la famille reste vide.
    }
  }

  const ownerIds = [...new Set([...memberIds, ...family.map((row) => row.customerId)])];
  let bookings: CompanyAccountBooking[] = [];
  if (ownerIds.length) {
    const columns =
      "id, reference, title, customer_id, trip_purpose, archived_at, start_date, company_id, billing_customer_id";
    let read = await admin.from("crm_bookings").select(columns).in("customer_id", ownerIds);
    if (read.error && missingDbColumn(read.error, "trip_purpose")) {
      read = (await admin
        .from("crm_bookings")
        .select("id, reference, title, customer_id, archived_at, start_date, company_id, billing_customer_id")
        .in("customer_id", ownerIds)) as typeof read;
    }
    let billed = await admin.from("crm_bookings").select(columns).eq("company_id", companyId);
    if (billed.error && missingDbColumn(billed.error, "trip_purpose")) {
      billed = (await admin
        .from("crm_bookings")
        .select("id, reference, title, customer_id, archived_at, start_date, company_id, billing_customer_id")
        .eq("company_id", companyId)) as typeof billed;
    }
    const rows = [
      ...((read.data || []) as Record<string, unknown>[]),
      ...(((billed.error ? [] : billed.data) || []) as Record<string, unknown>[]),
    ];
    const seen = new Set<string>();
    bookings = rows.flatMap((row) => {
      const id = String(row.id || "");
      if (!id || seen.has(id)) return [];
      seen.add(id);
      const customerId = String(row.customer_id || "");
      return [
        {
          id,
          reference: String(row.reference || ""),
          title: (row.title as string | null) || null,
          customerId,
          holder: names.get(customerId) || "Titulaire",
          trip_purpose: (row.trip_purpose as string | null) || null,
          archived: Boolean(row.archived_at),
          startDate: (row.start_date as string | null) || null,
        },
      ];
    });
  }

  const companyMeta = await admin.from("crm_companies").select("siret").eq("id", companyId).maybeSingle();
  return {
    id: company.id,
    legalName: company.legalName,
    siret: ((companyMeta.data as { siret?: string | null } | null)?.siret || null) as string | null,
    balance: company.balance,
    currency: company.currency,
    members,
    family,
    groups: groupBookingsByTripPurpose(bookings).map((group) => ({
      key: group.key,
      label: group.label,
      bookings: group.bookings,
    })),
  };
}
