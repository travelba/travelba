import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { billingIdentifierLines } from "@/lib/crm/billing";
import { businessOutsideEu, displayCountry } from "@/lib/crm/countries";
import { pieceEstRetiree, withPieceArchive, withoutPieceArchive } from "@/lib/crm/dossier-piece";
import { uploadCrmFile } from "@/lib/crm/files";
import { isUuid } from "@/lib/crm/ids";
import { roundMoney, type InvoiceWire } from "@/lib/crm/invoice-document";
import { formatDateFr } from "@/lib/crm/money";
import { missingDbColumn, queryWithOptionalColumn } from "@/lib/crm/optional-column";
import { dossierShownName } from "@/lib/crm/client-stay-face";
import { staffStayFacts } from "@/lib/crm/staff-stay";
import { stayDiscountEuros, stayPricedDiscounts } from "@/lib/crm/displayed-stay";
import { isActiveItem } from "@/lib/crm/types";
import { tripPurposeLabel } from "@/lib/crm/trip-purpose";
import type { SaleLedgerRow } from "@/lib/crm/trip-costs";
import { renderGroupedInvoicePdf } from "@/lib/crm/grouped-invoice-pdf";
import {
  detachGroupedMb3mPayments,
  emitGroupedMb3mPiece,
  groupedMb3mDeps,
  groupedMb3mUnstoredMessage,
  GROUPED_MB3M_COLUMNS,
  readGroupedMb3m,
  readGroupedMb3mForCustomer,
  releaseGroupedMb3mPiece,
  writeGroupedMb3m,
  type GroupedMb3mReleaseDeps,
} from "@/lib/crm/grouped-invoice-mb3m";
import { MB3M_CANCEL_KEEPS_LETTERING } from "@/lib/crm/mb3m-unletter";
import {
  assertGroupedSelection,
  composeGroupedSections,
  GROUPED_INVOICE_KIND,
  groupedInvoiceDocument,
  groupedInvoiceDuplicateMessage,
  nextGroupedNumber,
  payerKey,
  payerRefOf,
  payerWalletCredits,
  postedGroupedAmount,
  sharedPayerId,
  type GroupedWalletCredit,
  type GroupedBookingRow,
  type GroupedInvoiceDocument,
  type GroupedSectionInput,
  type SharedPayerScope,
} from "@/lib/crm/grouped-invoice";
import {
  companyInvoiceDesk,
  companyInvoiceOwner,
  groupedSepaSchedulesFromRows,
  type SepaTrancheRow,
  sharedCompanyBillTo,
  sharedCompanyBillingFallback,
  sharedCompanyDesk,
  sharedCompanyEmail,
  sharedInvoiceDeposits,
  sharedPayerScope,
  type GroupedSepaSchedule,
  type SharedBillingLink,
  type SharedCompanyMember,
  type SharedCompanyProfile,
} from "@/lib/crm/grouped-invoice-company";
import { stampGroupedSharedCompany } from "@/lib/crm/grouped-invoice-mb3m";
import {
  applyComplementLabels,
  complementDeltaLines,
  complementReferenceNote,
  complementSections,
  type ComplementBilledLine,
  type ComplementDeltaLine,
  type ComplementLedgerLine,
} from "@/lib/crm/grouped-invoice-complement";
import { readSharedMb3mParty, writeSharedMb3mParty } from "@/lib/crm/mb3m-party";
import { mb3mAddress } from "@/lib/crm/mb3m";
import { loadMb3mInvoiceContext } from "@/lib/crm/mb3m-invoice";
import { mb3mCancelInvoice, mb3mConfigured, mb3mFindPiece, mb3mReadLettrage, Mb3mError } from "@/lib/crm/mb3m";
import { Mb3mSendBlocked } from "@/lib/crm/mb3m-conform";

export const GROUPED_INVOICE_MIGRATION = "supabase/migrations/20261119180000_crm_grouped_invoices.sql";

export const GROUPED_INVOICE_SETUP =
  `La facture groupée n’est pas encore en place. La migration ${GROUPED_INVOICE_MIGRATION} est à jouer à la main.`;

export { GROUPED_INVOICE_MB3M_CALLS } from "@/lib/crm/grouped-invoice-mb3m";

export type GroupedActor = { staffId: string | null; name: string };

type DbError = { code?: string | null; message?: string | null } | null;

type BookingRow = GroupedBookingRow & {
  title: string | null;
  destination: string | null;
  start_date: string | null;
  end_date: string | null;
  agency_fee_rate: number | string | null;
  remise_type: string | null;
  remise_value: number | string | null;
  total_amount: number | string | null;
  fee_mode: string | null;
  status: string | null;
  trip_purpose?: string | null;
};

type ItemRow = {
  id: string;
  booking_id: string;
  kind: string | null;
  title: string | null;
  amount: number | string | null;
  start_at: string | null;
  end_at: string | null;
  details: Record<string, unknown> | null;
  lifecycle: string | null;
  include_in_ledger: boolean | null;
};

type TravelerRow = {
  booking_id: string;
  first_name: string | null;
  last_name: string | null;
};

type CompanyRow = {
  id: string;
  company_name: string | null;
  siret: string | null;
  vat_number: string | null;
  registration_number?: string | null;
  billing_email: string | null;
  billing_address_line: string | null;
  billing_postal_code: string | null;
  billing_city: string | null;
  billing_country: string | null;
};

type PersonRow = {
  first_name: string | null;
  last_name: string | null;
  billing_address_line: string | null;
  billing_postal_code: string | null;
  billing_city: string | null;
  billing_country: string | null;
  address_line: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;
};

export type GroupedResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

function fail(status: number, error: string): GroupedResult<never> {
  return { ok: false, status, error };
}

function missingGroupedTable(error: DbError) {
  if (!error) return false;
  const code = error.code || "";
  if (code === "42P01" || code === "PGRST205") return true;
  const message = (error.message || "").toLowerCase();
  return message.includes("crm_grouped_invoices") && (message.includes("does not exist") || message.includes("schema cache"));
}

export function asError(error: DbError, fallback: string) {
  if (missingGroupedTable(error)) return GROUPED_INVOICE_SETUP;
  const detail = (error?.message || "").replace(/\s+/g, " ").trim();
  if (!detail || detail === fallback) return fallback;
  return `${fallback} ${detail}`;
}

function addressLines(parts: (string | null | undefined)[]) {
  return parts.map((part) => (part || "").trim()).filter(Boolean);
}

function travelerName(row: TravelerRow) {
  return [row.first_name, row.last_name].map((part) => (part || "").trim()).filter(Boolean).join(" ");
}

function datesOf(booking: BookingRow) {
  return [booking.start_date ? formatDateFr(booking.start_date) : "", booking.end_date ? formatDateFr(booking.end_date) : ""]
    .filter((part) => part && part !== "—")
    .join(" — ");
}

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function loadWire(): Promise<InvoiceWire | null> {
  try {
    const { loadAgencyEurWire } = await import("./revolut");
    const wire = await loadAgencyEurWire();
    if (!wire?.iban) return null;
    return { iban: wire.iban, bic: wire.bic, holder: wire.accountHolder, source: "revolut" };
  } catch {
    return null;
  }
}

async function loadDueDays(admin: SupabaseClient) {
  const { data, error } = await admin.from("crm_invoice_settings").select("due_days, iban, bic, account_holder").eq("id", 1).maybeSingle();
  if (error || !data) return { dueDays: null as number | null, wire: null as InvoiceWire | null };
  const row = data as { due_days?: number | null; iban?: string | null; bic?: string | null; account_holder?: string | null };
  const wire = row.iban
    ? { iban: row.iban, bic: row.bic || "", holder: row.account_holder || "", source: "reglage" as const }
    : null;
  return { dueDays: row.due_days == null ? null : Number(row.due_days), wire };
}

const BOOKING_COLUMNS =
  "id, reference, title, destination, start_date, end_date, customer_id, billing_customer_id, payer_kind, billing_company_id, status, archived_at, currency, agency_commission, agency_fee_rate, remise_type, remise_value, total_amount, fee_mode, trip_purpose";

type DeskDossier = {
  id: string;
  reference: string;
  title: string;
  dates: string;
  commission: boolean;
  compte?: string;
  voyageurs?: string[];
  montant?: number;
  dejaFacture?: boolean;
  facture?: string | null;
  pieceMb3m?: string | null;
};

type DeskPayer = {
  key: string;
  kind: "company" | "personal";
  companyId: string | null;
  label: string;
  shared?: boolean;
  total?: number;
  deduction?: number;
  reste?: number;
  echeancier?: { libelle: string; montant: number; statut: string; date: string }[];
  dossiers: DeskDossier[];
};

type OpenedShared = {
  profile: SharedCompanyProfile;
  members: SharedCompanyMember[];
  links: SharedBillingLink[];
  scope: SharedPayerScope;
  anchorBillingCompanyId: string | null;
};

function relationMissing(error: DbError, name: string) {
  if (!error) return false;
  const code = error.code || "";
  if (code === "42P01" || code === "PGRST205") return true;
  const message = (error.message || "").toLowerCase();
  return message.includes(name) && (message.includes("does not exist") || message.includes("schema cache"));
}

async function selectBookingRows(
  admin: SupabaseClient,
  run: (columns: string) => PromiseLike<{ data: unknown; error: DbError }>
) {
  const withCompany = await run(`${BOOKING_COLUMNS}, company_id`);
  if (withCompany.error && missingDbColumn(withCompany.error, "trip_purpose")) {
    const withoutPurpose = BOOKING_COLUMNS.replace(", trip_purpose", "");
    const retry = await run(`${withoutPurpose}, company_id`);
    if (retry.error && missingDbColumn(retry.error, "company_id")) return run(withoutPurpose);
    return retry;
  }
  if (withCompany.error && missingDbColumn(withCompany.error, "company_id")) return run(BOOKING_COLUMNS);
  return withCompany;
}

async function loadSharedCompanyRows(admin: SupabaseClient, companyIds: string[]) {
  const base = "id, legal_name, siret, vat_number, billing_address_line, billing_postal_code, billing_city, billing_country";
  const withEmail = await admin.from("crm_companies").select(`${base}, email`).in("id", companyIds);
  if (withEmail.error && (missingDbColumn(withEmail.error, "email") || permissionDenied(withEmail.error, "email"))) {
    return admin.from("crm_companies").select(base).in("id", companyIds);
  }
  return withEmail;
}

function permissionDenied(error: DbError, column: string) {
  const code = error?.code || "";
  if (code !== "42501") return false;
  const message = (error?.message || "").toLowerCase();
  return !message || message.includes(column.toLowerCase()) || message.includes("permission denied");
}

async function loadSharedCompanies(admin: SupabaseClient, companyIds: string[], anchorCustomerId?: string | null): Promise<OpenedShared[]> {
  if (!companyIds.length) return [];
  const billingColumns =
    "id, customer_id, shared_company_id, billing_email, created_at, billing_address_line, billing_postal_code, billing_city, billing_country";
  const billingPlain = "id, customer_id, shared_company_id, billing_email, created_at";
  const [companies, members, linksFull] = await Promise.all([
    loadSharedCompanyRows(admin, companyIds),
    admin.from("crm_company_members").select("company_id, customer_id, role, left_at").in("company_id", companyIds),
    admin.from("crm_billing_companies").select(billingColumns).in("shared_company_id", companyIds),
  ]);
  const links =
    linksFull.error && missingDbColumn(linksFull.error, "billing_address_line")
      ? await admin.from("crm_billing_companies").select(billingPlain).in("shared_company_id", companyIds)
      : linksFull;
  if (companies.error || members.error) return [];
  const linkRows = (links.error ? [] : links.data || []) as {
    id: string;
    customer_id: string;
    shared_company_id: string | null;
    billing_email: string | null;
    created_at?: string | null;
    billing_address_line?: string | null;
    billing_postal_code?: string | null;
    billing_city?: string | null;
    billing_country?: string | null;
  }[];
  const memberRows = (members.data || []) as {
    company_id: string;
    customer_id: string;
    role: string;
    left_at: string | null;
  }[];
  const customerIds = [...new Set(memberRows.filter((row) => !row.left_at).map((row) => row.customer_id))];
  const people = customerIds.length
    ? await admin.from("crm_customers").select("id, first_name, last_name").in("id", customerIds)
    : { data: [] as { id: string; first_name: string | null; last_name: string | null }[], error: null };
  const nameOf = new Map(
    ((people.data || []) as { id: string; first_name: string | null; last_name: string | null }[]).map((row) => [
      row.id,
      [row.first_name, row.last_name].map((part) => (part || "").trim()).filter(Boolean).join(" "),
    ])
  );
  return ((companies.data || []) as {
    id: string;
    legal_name: string | null;
    siret: string | null;
    vat_number: string | null;
    billing_address_line: string | null;
    billing_postal_code: string | null;
    billing_city: string | null;
    billing_country: string | null;
    email?: string | null;
  }[]).map((company) => {
    const companyMembers: SharedCompanyMember[] = memberRows
      .filter((row) => row.company_id === company.id)
      .map((row) => ({
        customerId: row.customer_id,
        companyId: company.id,
        role: row.role,
        active: !row.left_at,
        name: nameOf.get(row.customer_id) || "Compte",
      }));
    const billing: SharedBillingLink[] = linkRows
      .filter((row) => row.shared_company_id === company.id)
      .map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        sharedCompanyId: row.shared_company_id,
        email: (row.billing_email || "").trim() || null,
        createdAt: row.created_at || null,
        addressLine: row.billing_address_line || null,
        postalCode: row.billing_postal_code || null,
        city: row.billing_city || null,
        country: row.billing_country || null,
      }));
    const anchor =
      billing.find((row) => row.customerId === anchorCustomerId)?.id || billing[0]?.id || null;
    const profile = sharedCompanyBillingFallback(
      {
        id: company.id,
        legalName: (company.legal_name || "").trim() || "Société",
        addressLine: company.billing_address_line,
        postalCode: company.billing_postal_code,
        city: company.billing_city,
        country: company.billing_country,
        email: sharedCompanyEmail(billing, company.id, company.email),
        siret: company.siret,
        vatNumber: company.vat_number,
      },
      billing
    );
    return {
      profile,
      members: companyMembers,
      links: billing,
      scope: sharedPayerScope(company.id, companyMembers, billing),
      anchorBillingCompanyId: anchor,
    };
  });
}

async function loadOpenedShared(admin: SupabaseClient, customerId: string): Promise<OpenedShared[]> {
  const mine = await admin
    .from("crm_company_members")
    .select("company_id, role, left_at")
    .eq("customer_id", customerId)
    .is("left_at", null);
  if (mine.error) {
    if (relationMissing(mine.error, "crm_company_members")) return [];
    return [];
  }
  const adminRows = ((mine.data || []) as { company_id: string; role: string }[]).filter(
    (row) => row.role === "admin_payeur" || row.role === "co_admin"
  );
  const companyIds = [...new Set(adminRows.map((row) => row.company_id).filter(Boolean))];
  return loadSharedCompanies(admin, companyIds, customerId);
}

async function loadSharedCompanyById(admin: SupabaseClient, companyId: string): Promise<OpenedShared | null> {
  const rows = await loadSharedCompanies(admin, [companyId]);
  return rows.find((row) => row.profile.id === companyId) || null;
}

export async function loadSchedules(admin: SupabaseClient, companyId: string, memberIds: string[]): Promise<GroupedSepaSchedule[]> {
  const columns = "id, customer_id, company_id, payer_kind, status";
  const [byCompany, byMember] = await Promise.all([
    admin.from("crm_sepa_schedules").select(columns).eq("company_id", companyId),
    memberIds.length
      ? admin.from("crm_sepa_schedules").select(columns).in("customer_id", memberIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (byCompany.error && relationMissing(byCompany.error, "crm_sepa_schedules")) return [];
  type ScheduleHead = { id: string; customer_id: string; company_id: string | null; payer_kind: string | null; status: string };
  const rows = new Map<string, ScheduleHead>();
  for (const row of [...((byCompany.data || []) as ScheduleHead[]), ...((byMember.data || []) as ScheduleHead[])]) {
    if (row?.id) rows.set(row.id, row);
  }
  const ids = [...rows.keys()];
  if (!ids.length) return [];
  const trancheColumns = "id, schedule_id, position, total_count, amount, planned_on, status, transaction_id";
  const withLink = await admin.from("crm_sepa_tranches").select(trancheColumns).in("schedule_id", ids);
  if (!withLink.error) {
    return groupedSepaSchedulesFromRows([...rows.values()], (withLink.data || []) as SepaTrancheRow[]);
  }
  if (trancheColumnDenied(withLink.error)) {
    const viaService = await readTrancheLinks(ids);
    if (viaService) return groupedSepaSchedulesFromRows([...rows.values()], viaService);
  }
  const plain = await admin
    .from("crm_sepa_tranches")
    .select("id, schedule_id, position, total_count, amount, planned_on, status")
    .in("schedule_id", ids);
  if (plain.error) return [];
  return groupedSepaSchedulesFromRows([...rows.values()], (plain.data || []) as SepaTrancheRow[]);
}

/** Lecture seule du lien tranche → crédit. Le rôle agence ne l’a pas tant que la migration n’est pas jouée. */
async function readTrancheLinks(ids: string[]) {
  try {
    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();
    const read = await service
      .from("crm_sepa_tranches")
      .select("id, schedule_id, position, total_count, amount, planned_on, status, transaction_id")
      .in("schedule_id", ids);
    if (read.error) return null;
    return (read.data || []) as SepaTrancheRow[];
  } catch {
    return null;
  }
}

function trancheColumnDenied(error: DbError) {
  if (!error) return false;
  if (missingDbColumn(error, "transaction_id")) return true;
  const code = error.code || "";
  if (code === "42501") return true;
  return /permission denied/i.test(error.message || "") && /transaction_id/i.test(error.message || "");
}

async function loadSharedWallet(admin: SupabaseClient, companyId: string, memberIds: string[]) {
  const columns =
    "id, booking_id, billing_company_id, customer_id, company_id, payer_kind, direction, status, currency, amount, label, external_id, occurred_on";
  const base =
    "id, booking_id, billing_company_id, customer_id, direction, status, currency, amount, label, external_id, occurred_on";
  async function read(build: (cols: string) => PromiseLike<{ data: unknown; error: DbError }>) {
    const first = await build(columns);
    if (first.error && missingDbColumn(first.error, "company_id")) return build(base);
    return first;
  }
  const [byMember, byCompany] = await Promise.all([
    memberIds.length
      ? read((cols) =>
          admin
            .from("crm_transactions")
            .select(cols)
            .in("customer_id", memberIds)
            .is("booking_id", null)
            .eq("direction", "credit")
            .eq("status", "posted")
        )
      : Promise.resolve({ data: [], error: null }),
    read((cols) =>
      admin
        .from("crm_transactions")
        .select(cols)
        .eq("company_id", companyId)
        .is("booking_id", null)
        .eq("direction", "credit")
        .eq("status", "posted")
    ),
  ]);
  const merged = new Map<string, GroupedWalletCredit>();
  for (const row of [...((byMember.data || []) as GroupedWalletCredit[]), ...((byCompany.error ? [] : byCompany.data || []) as GroupedWalletCredit[])]) {
    const id = row.id || `${row.customer_id}:${row.label}:${row.amount}`;
    merged.set(id, row);
  }
  return [...merged.values()];
}

async function bookingPieceNumbers(bookingIds: string[]) {
  const found = new Map<string, string>();
  if (!bookingIds.length) return found;
  try {
    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();
    const { data, error } = await service
      .from("crm_mb3m_pieces")
      .select("booking_id, piece_number, kind")
      .in("booking_id", bookingIds)
      .eq("kind", "invoice");
    if (error || !data) return found;
    for (const row of data as { booking_id: string; piece_number: string | null }[]) {
      const number = (row.piece_number || "").trim();
      if (number) found.set(row.booking_id, number);
    }
  } catch {
    return found;
  }
  return found;
}

export async function loadGroupedDesk(admin: SupabaseClient, customerId: string): Promise<GroupedResult<{
  payers: DeskPayer[];
  factures: {
    id: string;
    number: string;
    total: number;
    paid: number;
    balance: number;
    removed: boolean;
    createdAt: string;
    fichier: string;
    dossiers: { id: string; reference: string }[];
    numeroMb3m: string | null;
    erreurMb3m: string | null;
  }[];
  avertissement: string | null;
}>> {
  const [{ data: owned, error: ownedError }, { data: billed, error: billedError }, companies, person, sharedCompanies] =
    await Promise.all([
      selectBookingRows(admin, (columns) => admin.from("crm_bookings").select(columns).eq("customer_id", customerId)),
      selectBookingRows(admin, (columns) => admin.from("crm_bookings").select(columns).eq("billing_customer_id", customerId)),
      loadCompanies(admin, customerId),
      admin.from("crm_customers").select("first_name, last_name").eq("id", customerId).maybeSingle(),
      loadOpenedShared(admin, customerId),
    ]);
  if (ownedError) return fail(400, asError(ownedError, "Les dossiers ne sont pas lisibles."));
  if (billedError) return fail(400, asError(billedError, "Les dossiers ne sont pas lisibles."));
  if (!person.data) return fail(404, "Client introuvable.");
  const byId = new Map<string, BookingRow>();
  for (const row of [...((owned || []) as BookingRow[]), ...((billed || []) as BookingRow[])]) byId.set(row.id, row);
  const sharedPayers: DeskPayer[] = [];
  const claimed = new Set<string>();
  for (const shared of sharedCompanies) {
    const memberIds = [...(shared.scope.activeMemberIds || [])];
    const billingIds = [...(shared.scope.billingToShared?.keys() || [])];
    const [byCompany, byBilling, byPayer] = await Promise.all([
      selectBookingRows(admin, (columns) => admin.from("crm_bookings").select(columns).eq("company_id", shared.profile.id)),
      billingIds.length
        ? selectBookingRows(admin, (columns) => admin.from("crm_bookings").select(columns).in("billing_company_id", billingIds))
        : Promise.resolve({ data: [], error: null }),
      memberIds.length
        ? selectBookingRows(admin, (columns) =>
            admin.from("crm_bookings").select(columns).in("customer_id", memberIds).eq("payer_kind", "company")
          )
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (byCompany.error && !missingDbColumn(byCompany.error, "company_id")) {
      return fail(400, asError(byCompany.error, "Les dossiers de la société ne sont pas lisibles."));
    }
    if (byBilling.error) return fail(400, asError(byBilling.error, "Les dossiers de la société ne sont pas lisibles."));
    if (byPayer.error) return fail(400, asError(byPayer.error, "Les dossiers de la société ne sont pas lisibles."));
    for (const row of [
      ...((byCompany.error ? [] : byCompany.data || []) as BookingRow[]),
      ...((byBilling.data || []) as BookingRow[]),
      ...((byPayer.data || []) as BookingRow[]),
    ]) {
      byId.set(row.id, row);
    }
  }
  const openIds = [...byId.values()].filter((row) => !row.archived_at && row.status !== "cancelled").map((row) => row.id);
  const [travelerRows, schedulesByCompany, walletByCompany, pieceNumbers, saleDebits] = await Promise.all([
    sharedCompanies.length && openIds.length
      ? admin.from("crm_booking_travelers").select("booking_id, first_name, last_name").in("booking_id", openIds)
      : Promise.resolve({ data: [] as TravelerRow[], error: null }),
    Promise.all(sharedCompanies.map((shared) => loadSchedules(admin, shared.profile.id, [...(shared.scope.activeMemberIds || [])]))),
    Promise.all(sharedCompanies.map((shared) => loadSharedWallet(admin, shared.profile.id, [...(shared.scope.activeMemberIds || [])]))),
    bookingPieceNumbers(openIds),
    sharedCompanies.length && openIds.length
      ? admin
          .from("crm_transactions")
          .select("id, booking_id, direction, kind, status, currency, amount, label, external_id")
          .in("booking_id", openIds)
          .eq("direction", "debit")
          .eq("status", "posted")
      : Promise.resolve({ data: [] as SaleLedgerRow[], error: null }),
  ]);
  const postedDebits = (saleDebits.error ? [] : saleDebits.data || []) as SaleLedgerRow[];
  const travelersOf = new Map<string, string[]>();
  for (const row of (travelerRows.data || []) as TravelerRow[]) {
    const name = travelerName(row);
    if (!name) continue;
    const list = travelersOf.get(row.booking_id) || [];
    list.push(name);
    travelersOf.set(row.booking_id, list);
  }
  const markLinks = openIds.length
    ? await admin.from("crm_grouped_invoice_bookings").select("grouped_invoice_id, booking_id").in("booking_id", openIds)
    : { data: [] as { grouped_invoice_id: string; booking_id: string }[], error: null };
  const markInvoiceIds = [
    ...new Set(((markLinks.data || []) as { grouped_invoice_id: string }[]).map((row) => row.grouped_invoice_id).filter(Boolean)),
  ];
  const markInvoices = markInvoiceIds.length
    ? await admin.from("crm_grouped_invoices").select("id, number, removed_at").in("id", markInvoiceIds)
    : { data: [] as { id: string; number: string; removed_at: string | null }[], error: null };
  const markById = new Map(
    ((markInvoices.data || []) as { id: string; number: string; removed_at: string | null }[]).map((row) => [row.id, row])
  );
  const groupedMarks = ((markLinks.data || []) as { grouped_invoice_id: string; booking_id: string }[]).flatMap((link) => {
    const invoice = markById.get(link.grouped_invoice_id);
    if (!invoice) return [];
    return [{ bookingId: link.booking_id, number: invoice.number, removed: Boolean(invoice.removed_at) }];
  });
  for (const [index, shared] of sharedCompanies.entries()) {
    const desk = sharedCompanyDeskFrom(
      customerId,
      shared,
      [...byId.values()],
      schedulesByCompany[index] || [],
      walletByCompany[index] || [],
      pieceNumbers,
      groupedMarks,
      travelersOf,
      postedDebits
    );
    if (!desk) continue;
    for (const dossier of desk.dossiers) claimed.add(dossier.id);
    sharedPayers.push({
      key: `company:${shared.profile.id}`,
      kind: "company",
      companyId: shared.profile.id,
      label: desk.label,
      shared: true,
      total: desk.total,
      deduction: desk.deduction,
      reste: desk.reste,
      echeancier: desk.tranches.map((row) => ({
        libelle: row.label,
        montant: row.amount,
        statut: row.status,
        date: row.date,
      })),
      dossiers: desk.dossiers.map((row) => ({
        id: row.id,
        reference: row.reference,
        title: row.title,
        dates: row.dates,
        commission: row.commission,
        compte: row.compte,
        voyageurs: row.voyageurs,
        montant: row.amount,
        dejaFacture: row.dejaFacture,
        facture: row.facture,
        pieceMb3m: row.pieceMb3m,
      })),
    });
  }
  const companyName = new Map(companies.map((row) => [row.id, (row.company_name || "").trim() || "Société"]));
  const groups = new Map<string, { kind: "company" | "personal"; companyId: string | null; label: string; dossiers: BookingRow[] }>();
  for (const booking of byId.values()) {
    if (booking.archived_at || booking.status === "cancelled" || claimed.has(booking.id)) continue;
    const onFiche = booking.customer_id === customerId || booking.billing_customer_id === customerId;
    if (!onFiche) continue;
    const payer = payerRefOf(booking);
    const key = payerKey(payer);
    const label = payer.kind === "company" ? companyName.get(payer.companyId || "") || "Société" : "Particulier";
    const group = groups.get(key) || { kind: payer.kind, companyId: payer.companyId, label, dossiers: [] };
    group.dossiers.push(booking);
    groups.set(key, group);
  }
  const payers = [
    ...sharedPayers,
    ...[...groups.entries()].map(([key, group]) => ({
      key,
      kind: group.kind,
      companyId: group.companyId,
      label: group.label,
      dossiers: group.dossiers
        .sort((left, right) => (right.start_date || "").localeCompare(left.start_date || "") || left.reference.localeCompare(right.reference))
        .map((booking) => ({
          id: booking.id,
          reference: booking.reference,
          title: (booking.title || "").trim() || (booking.destination || "").trim() || booking.reference,
          dates: datesOf(booking),
          commission: booking.agency_commission === true,
        })),
    })),
  ].sort((left, right) => left.label.localeCompare(right.label, "fr"));
  const ownInvoices = await admin
    .from("crm_grouped_invoices")
    .select("id, number, total_amount, paid_amount, balance_amount, storage_path, removed_at, created_at, customer_id")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });
  const companyInvoiceRows = sharedCompanies.length
    ? await admin
        .from("crm_grouped_invoices")
        .select("id, number, total_amount, paid_amount, balance_amount, storage_path, removed_at, created_at, customer_id, company_id")
        .in(
          "company_id",
          sharedCompanies.map((row) => row.profile.id)
        )
    : { data: [], error: null };
  const invoices = ownInvoices.error
    ? ownInvoices
    : {
        data: mergeInvoiceRows(ownInvoices.data || [], companyInvoiceRows.error ? [] : companyInvoiceRows.data || []),
        error: null,
      };
  if (invoices.error) {
    if (missingGroupedTable(invoices.error)) {
      return { ok: true, data: { payers, factures: [], avertissement: GROUPED_INVOICE_SETUP } };
    }
    return fail(400, "Les factures groupées ne sont pas lisibles.");
  }
  const ids = ((invoices.data || []) as { id: string }[]).map((row) => row.id);
  const links = ids.length
    ? await admin.from("crm_grouped_invoice_bookings").select("grouped_invoice_id, booking_id").in("grouped_invoice_id", ids)
    : { data: [], error: null };
  if (links.error) return fail(400, asError(links.error, "Les dossiers de la facture ne sont pas lisibles."));
  const mb3m = await readGroupedMb3mNumbers(admin, customerId, ids);
  const linkRows = (links.data || []) as { grouped_invoice_id: string; booking_id: string }[];
  const factures = ((invoices.data || []) as {
    id: string;
    number: string;
    total_amount: number | string;
    paid_amount: number | string;
    balance_amount: number | string;
    storage_path: string;
    removed_at: string | null;
    created_at: string;
  }[]).map((row) => ({
    id: row.id,
    number: row.number,
    total: Number(row.total_amount) || 0,
    paid: Number(row.paid_amount) || 0,
    balance: Number(row.balance_amount) || 0,
    removed: Boolean(row.removed_at),
    createdAt: row.created_at,
    fichier: `/api/files?path=${encodeURIComponent(row.storage_path)}`,
    dossiers: linkRows
      .filter((link) => link.grouped_invoice_id === row.id)
      .map((link) => ({
        id: link.booking_id,
        reference: byId.get(link.booking_id)?.reference || "Dossier",
      })),
    numeroMb3m: mb3m.rows.get(row.id)?.pieceNumber || null,
    erreurMb3m: mb3m.rows.get(row.id)?.error || null,
  }));
  return { ok: true, data: { payers, factures, avertissement: mb3m.error } };
}

export async function loadCompanyInvoiceDesk(
  admin: SupabaseClient,
  companyId: string
): Promise<
  GroupedResult<{
    ownerId: string;
    payeur: DeskPayer;
    factures: {
      id: string;
      number: string;
      total: number;
      paid: number;
      balance: number;
      removed: boolean;
      createdAt: string;
      fichier: string;
      dossiers: { id: string; reference: string }[];
      numeroMb3m: string | null;
      erreurMb3m: string | null;
    }[];
    avertissement: string | null;
    encours: number;
  }>
> {
  if (!isUuid(companyId)) return fail(404, "Société introuvable.");
  const shared = await loadSharedCompanyById(admin, companyId);
  if (!shared) return fail(404, "Société introuvable.");
  const ownerId = companyInvoiceOwner(shared.members, companyId);
  if (!ownerId) return fail(400, "Aucun membre actif ne porte cette société.");
  const memberIds = [...(shared.scope.activeMemberIds || [])];
  const billingIds = [...(shared.scope.billingToShared?.keys() || [])];
  const [byCompany, byBilling, byPayer] = await Promise.all([
    selectBookingRows(admin, (columns) => admin.from("crm_bookings").select(columns).eq("company_id", companyId)),
    billingIds.length
      ? selectBookingRows(admin, (columns) => admin.from("crm_bookings").select(columns).in("billing_company_id", billingIds))
      : Promise.resolve({ data: [], error: null }),
    memberIds.length
      ? selectBookingRows(admin, (columns) =>
          admin.from("crm_bookings").select(columns).in("customer_id", memberIds).eq("payer_kind", "company")
        )
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (byCompany.error && !missingDbColumn(byCompany.error, "company_id")) {
    return fail(400, asError(byCompany.error, "Les dossiers de la société ne sont pas lisibles."));
  }
  if (byBilling.error) return fail(400, asError(byBilling.error, "Les dossiers de la société ne sont pas lisibles."));
  if (byPayer.error) return fail(400, asError(byPayer.error, "Les dossiers de la société ne sont pas lisibles."));
  const byId = new Map<string, BookingRow>();
  for (const row of [
    ...((byCompany.error ? [] : byCompany.data || []) as BookingRow[]),
    ...((byBilling.data || []) as BookingRow[]),
    ...((byPayer.data || []) as BookingRow[]),
  ]) {
    byId.set(row.id, row);
  }
  const openIds = [...byId.values()].filter((row) => !row.archived_at && row.status !== "cancelled").map((row) => row.id);
  const [travelerRows, schedules, wallet, pieceNumbers, saleDebits, bookingCredits] = await Promise.all([
    openIds.length
      ? admin.from("crm_booking_travelers").select("booking_id, first_name, last_name").in("booking_id", openIds)
      : Promise.resolve({ data: [] as TravelerRow[], error: null }),
    loadSchedules(admin, companyId, memberIds),
    loadSharedWallet(admin, companyId, memberIds),
    bookingPieceNumbers(openIds),
    openIds.length
      ? admin
          .from("crm_transactions")
          .select("id, booking_id, direction, kind, status, currency, amount, label, external_id")
          .in("booking_id", openIds)
          .eq("direction", "debit")
          .eq("status", "posted")
      : Promise.resolve({ data: [] as SaleLedgerRow[], error: null }),
    openIds.length
      ? admin
          .from("crm_transactions")
          .select("booking_id, direction, status, currency, amount")
          .in("booking_id", openIds)
          .eq("direction", "credit")
          .eq("status", "posted")
      : Promise.resolve({ data: [] as { booking_id: string; amount: number | string }[], error: null }),
  ]);
  const postedDebits = (saleDebits.error ? [] : saleDebits.data || []) as SaleLedgerRow[];
  const travelersOf = new Map<string, string[]>();
  for (const row of (travelerRows.data || []) as TravelerRow[]) {
    const name = travelerName(row);
    if (!name) continue;
    const list = travelersOf.get(row.booking_id) || [];
    list.push(name);
    travelersOf.set(row.booking_id, list);
  }
  const markLinks = openIds.length
    ? await admin.from("crm_grouped_invoice_bookings").select("grouped_invoice_id, booking_id").in("booking_id", openIds)
    : { data: [] as { grouped_invoice_id: string; booking_id: string }[], error: null };
  const markInvoiceIds = [
    ...new Set(((markLinks.data || []) as { grouped_invoice_id: string }[]).map((row) => row.grouped_invoice_id).filter(Boolean)),
  ];
  const markInvoices = markInvoiceIds.length
    ? await admin.from("crm_grouped_invoices").select("id, number, removed_at").in("id", markInvoiceIds)
    : { data: [] as { id: string; number: string; removed_at: string | null }[], error: null };
  const markById = new Map(
    ((markInvoices.data || []) as { id: string; number: string; removed_at: string | null }[]).map((row) => [row.id, row])
  );
  const groupedMarks = ((markLinks.data || []) as { grouped_invoice_id: string; booking_id: string }[]).flatMap((link) => {
    const invoice = markById.get(link.grouped_invoice_id);
    if (!invoice) return [];
    return [{ bookingId: link.booking_id, number: invoice.number, removed: Boolean(invoice.removed_at) }];
  });
  const credits = ((bookingCredits.error ? [] : bookingCredits.data || []) as {
    booking_id: string | null;
    amount: number | string;
    currency?: string | null;
  }[])
    .filter((row) => row.booking_id && ((row.currency || "EUR").trim().toUpperCase() || "EUR") === "EUR")
    .map((row) => ({ bookingId: row.booking_id as string, amount: Number(row.amount) || 0 }));
  const desk = sharedCompanyDeskFrom(
    ownerId,
    shared,
    [...byId.values()],
    schedules,
    wallet,
    pieceNumbers,
    groupedMarks,
    travelersOf,
    postedDebits,
    { staffCompany: true, postedOnly: true, bookingCredits: credits }
  );
  if (!desk) return fail(400, "La facture société n’a pas pu être préparée.");
  const payeur: DeskPayer = {
    key: `company:${companyId}`,
    kind: "company",
    companyId,
    label: desk.label,
    shared: true,
    total: desk.total,
    deduction: desk.deduction,
    reste: desk.reste,
    echeancier: desk.tranches.map((row) => ({
      libelle: row.label,
      montant: row.amount,
      statut: row.status,
      date: row.date,
    })),
    dossiers: desk.dossiers.map((row) => ({
      id: row.id,
      reference: row.reference,
      title: row.title,
      dates: row.dates,
      commission: row.commission,
      compte: row.compte,
      voyageurs: row.voyageurs,
      montant: row.amount,
      dejaFacture: row.dejaFacture,
      facture: row.facture,
      pieceMb3m: row.pieceMb3m,
    })),
  };
  const invoices = await admin
    .from("crm_grouped_invoices")
    .select("id, number, total_amount, paid_amount, balance_amount, storage_path, removed_at, created_at, customer_id, company_id")
    .eq("company_id", companyId)
    .order("created_at", { ascending: false });
  if (invoices.error) {
    if (missingGroupedTable(invoices.error) || missingDbColumn(invoices.error, "company_id")) {
      return {
        ok: true,
        data: { ownerId, payeur, factures: [], avertissement: GROUPED_INVOICE_SETUP, encours: desk.encours },
      };
    }
    return fail(400, "Les factures société ne sont pas lisibles.");
  }
  const ids = ((invoices.data || []) as { id: string }[]).map((row) => row.id);
  const links = ids.length
    ? await admin.from("crm_grouped_invoice_bookings").select("grouped_invoice_id, booking_id").in("grouped_invoice_id", ids)
    : { data: [], error: null };
  if (links.error) return fail(400, asError(links.error, "Les dossiers de la facture ne sont pas lisibles."));
  const mb3m = await readGroupedMb3mNumbers(admin, ownerId, ids);
  const linkRows = (links.data || []) as { grouped_invoice_id: string; booking_id: string }[];
  const factures = ((invoices.data || []) as {
    id: string;
    number: string;
    total_amount: number | string;
    paid_amount: number | string;
    balance_amount: number | string;
    storage_path: string;
    removed_at: string | null;
    created_at: string;
  }[]).map((row) => ({
    id: row.id,
    number: row.number,
    total: Number(row.total_amount) || 0,
    paid: Number(row.paid_amount) || 0,
    balance: Number(row.balance_amount) || 0,
    removed: Boolean(row.removed_at),
    createdAt: row.created_at,
    fichier: `/api/files?path=${encodeURIComponent(row.storage_path)}`,
    dossiers: linkRows
      .filter((link) => link.grouped_invoice_id === row.id)
      .map((link) => ({
        id: link.booking_id,
        reference: byId.get(link.booking_id)?.reference || "Dossier",
      })),
    numeroMb3m: mb3m.rows.get(row.id)?.pieceNumber || null,
    erreurMb3m: mb3m.rows.get(row.id)?.error || null,
  }));
  return { ok: true, data: { ownerId, payeur, factures, avertissement: mb3m.error, encours: desk.encours } };
}

async function companyInvoiceOwnerId(admin: SupabaseClient, companyId: string) {
  const shared = await loadSharedCompanyById(admin, companyId);
  if (!shared) return fail(404, "Société introuvable.");
  const ownerId = companyInvoiceOwner(shared.members, companyId);
  if (!ownerId) return fail(400, "Aucun membre actif ne porte cette société.");
  return { ok: true as const, data: { ownerId, shared } };
}

export async function previewCompanyInvoice(admin: SupabaseClient, companyId: string, bookingIds: string[]) {
  const owner = await companyInvoiceOwnerId(admin, companyId);
  if (!owner.ok) return owner;
  return previewGroupedInvoice(admin, owner.data.ownerId, bookingIds, new Date(), companyId);
}

export async function generateCompanyInvoice(
  admin: SupabaseClient,
  companyId: string,
  bookingIds: string[],
  actor: GroupedActor,
  invoiceId?: string | null
) {
  const owner = await companyInvoiceOwnerId(admin, companyId);
  if (!owner.ok) return owner;
  return generateGroupedInvoice(admin, owner.data.ownerId, bookingIds, actor, invoiceId, companyId);
}

export async function removeCompanyInvoice(
  admin: SupabaseClient,
  companyId: string,
  invoiceId: string,
  actor: GroupedActor
) {
  const owner = await companyInvoiceOwnerId(admin, companyId);
  if (!owner.ok) return owner;
  return removeGroupedInvoice(admin, owner.data.ownerId, invoiceId, actor, undefined, companyId);
}

export async function restoreCompanyInvoice(
  admin: SupabaseClient,
  companyId: string,
  invoiceId: string,
  actor: GroupedActor
) {
  const owner = await companyInvoiceOwnerId(admin, companyId);
  if (!owner.ok) return owner;
  return restoreGroupedInvoice(admin, owner.data.ownerId, invoiceId, actor, companyId);
}

export async function pushCompanyInvoiceToMb3m(
  admin: SupabaseClient,
  companyId: string,
  invoiceId: string,
  actor: GroupedActor,
  options?: { acceptDropped?: boolean }
) {
  const owner = await companyInvoiceOwnerId(admin, companyId);
  if (!owner.ok) return owner;
  return pushGroupedInvoiceToMb3m(admin, owner.data.ownerId, invoiceId, actor, {
    acceptDropped: options?.acceptDropped === true,
    companyId,
  });
}

async function readGroupedMb3mNumbers(admin: SupabaseClient, customerId: string, ids: string[]) {
  if (!ids.length) return { rows: new Map<string, { pieceNumber: string | null; error: string | null }>(), error: null as string | null };
  const read = await admin.from("crm_grouped_invoices").select(`id, ${GROUPED_MB3M_COLUMNS}`).in("id", ids);
  if (!read.error) {
    const rows = new Map<string, { pieceNumber: string | null; error: string | null }>();
    for (const row of (read.data || []) as { id: string; mb3m_piece_number?: string | null; mb3m_error?: string | null }[]) {
      rows.set(row.id, {
        pieceNumber: (row.mb3m_piece_number || "").trim() || null,
        error: (row.mb3m_error || "").trim() || null,
      });
    }
    return { rows, error: null as string | null };
  }
  const fallback = await readGroupedMb3mForCustomer(admin, customerId);
  const rows = new Map<string, { pieceNumber: string | null; error: string | null }>();
  for (const [id, row] of fallback.rows) rows.set(id, { pieceNumber: row.pieceNumber, error: row.error });
  return { rows, error: fallback.error };
}

function sharedCompanyDeskFrom(
  customerId: string,
  shared: OpenedShared,
  bookings: BookingRow[],
  schedules: GroupedSepaSchedule[],
  wallet: GroupedWalletCredit[],
  pieces: Map<string, string>,
  grouped: { bookingId: string; number: string; removed: boolean }[],
  travelersOf: Map<string, string[]>,
  debits: SaleLedgerRow[],
  options?: { staffCompany?: boolean; postedOnly?: boolean; bookingCredits?: { bookingId: string; amount: number }[] }
) {
  const deskInput = {
    openedCustomerId: customerId,
    company: shared.profile,
    members: shared.members,
    links: shared.links,
    schedules,
    wallet,
    grouped,
    pieces: [...pieces.entries()].map(([bookingId, pieceNumber]) => ({ bookingId, pieceNumber })),
    bookingCredits: options?.bookingCredits,
    staffCompany: options?.staffCompany,
    postedOnly: options?.postedOnly,
    bookings: bookings.map((booking) => ({
      id: booking.id,
      reference: booking.reference,
      title: (booking.title || "").trim() || (booking.destination || "").trim() || booking.reference,
      dates: datesOf(booking),
      customerId: booking.customer_id,
      billingCustomerId: booking.billing_customer_id,
      payerKind: booking.payer_kind,
      billingCompanyId: booking.billing_company_id,
      companyId: booking.company_id || null,
      amount: postedGroupedAmount(booking.id, debits, options?.postedOnly ? 0 : Number(booking.total_amount) || 0),
      commission: booking.agency_commission === true,
      tripPurposeLabel: tripPurposeLabel(booking.trip_purpose),
      currency: booking.currency,
      status: booking.status,
      archived: Boolean(booking.archived_at),
      travelers: travelersOf.get(booking.id) || [],
    })),
  };
  return options?.staffCompany ? companyInvoiceDesk(deskInput) : sharedCompanyDesk(deskInput);
}

async function readGroupedHead(
  admin: SupabaseClient,
  id: string
): Promise<
  GroupedResult<{
    id: string;
    number: string;
    storage_path: string;
    customer_id: string;
    company_id: string | null;
    removed_at: string | null;
  }>
> {
  const full = await admin
    .from("crm_grouped_invoices")
    .select("id, number, storage_path, customer_id, company_id, removed_at")
    .eq("id", id)
    .maybeSingle();
  const result =
    full.error && missingDbColumn(full.error, "company_id")
      ? await admin
          .from("crm_grouped_invoices")
          .select("id, number, storage_path, customer_id, removed_at")
          .eq("id", id)
          .maybeSingle()
      : full;
  if (result.error) return fail(400, asError(result.error, "La facture groupée n’est pas lisible."));
  const row = result.data as {
    id: string;
    number: string;
    storage_path?: string | null;
    customer_id: string;
    company_id?: string | null;
    removed_at?: string | null;
  } | null;
  if (!row) return fail(404, "Facture introuvable.");
  return {
    ok: true,
    data: {
      id: row.id,
      number: row.number,
      storage_path: row.storage_path || "",
      customer_id: row.customer_id,
      company_id: row.company_id || null,
      removed_at: row.removed_at || null,
    },
  };
}

async function groupedInvoiceVisible(
  admin: SupabaseClient,
  customerId: string,
  row: { customer_id: string; company_id?: string | null },
  companyId?: string | null
) {
  if (companyId && row.company_id === companyId) return true;
  if (row.customer_id === customerId) return true;
  if (!row.company_id) return false;
  const opened = await loadOpenedShared(admin, customerId);
  return opened.some((item) => item.profile.id === row.company_id);
}

async function writeGroupedPayload(
  admin: SupabaseClient,
  mode: "insert" | "update",
  id: string,
  payload: Record<string, unknown>
) {
  const run = (body: Record<string, unknown>) =>
    mode === "insert"
      ? admin.from("crm_grouped_invoices").insert(body)
      : admin.from("crm_grouped_invoices").update(body).eq("id", id);
  const first = await run(payload);
  if (first.error && missingDbColumn(first.error, "company_id")) {
    const next = { ...payload };
    delete next.company_id;
    return run(next);
  }
  return first;
}

function mergeInvoiceRows(left: unknown[], right: unknown[]) {
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of [...left, ...right] as { id?: string }[]) {
    if (row?.id) byId.set(row.id, row as Record<string, unknown>);
  }
  return [...byId.values()].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
}

async function loadCompanies(admin: SupabaseClient, customerId: string) {
  const result = await queryWithOptionalColumn(
    (columns) => admin.from("crm_billing_companies").select(columns).eq("customer_id", customerId),
    "id, company_name, siret, vat_number, billing_email, billing_address_line, billing_postal_code, billing_city, billing_country",
    "registration_number"
  );
  if (result.error) return [] as CompanyRow[];
  return (result.data || []) as unknown as CompanyRow[];
}

async function loadBundle(admin: SupabaseClient, customerId: string, bookingIds: string[], companyId?: string | null) {
  const unique = [...new Set(bookingIds.map((id) => id.trim()).filter(Boolean))];
  if (unique.some((id) => !isUuid(id))) return fail(400, "Dossier invalide.");
  const { data, error } = await selectBookingRows(admin, (columns) => admin.from("crm_bookings").select(columns).in("id", unique));
  if (error) return fail(400, "Les dossiers ne sont pas lisibles.");
  const rows = (data || []) as BookingRow[];
  if (rows.length !== unique.length) return fail(404, "Un dossier est introuvable.");
  const ordered = unique.map((id) => rows.find((row) => row.id === id)!);
  const forced = (companyId || "").trim();
  const opened = forced
    ? ([await loadSharedCompanyById(admin, forced)].filter(Boolean) as OpenedShared[])
    : await loadOpenedShared(admin, customerId);
  if (forced && !opened.length) return fail(404, "Société introuvable.");
  const shared =
    opened.find((row) =>
      ordered.every(
        (booking) =>
          booking.company_id === row.profile.id || sharedPayerId(booking, row.scope) === row.profile.id
      )
    ) || null;
  if (forced && !shared) return fail(400, "Ces dossiers ne sont pas payés par cette société.");
  const refusal = assertGroupedSelection(ordered, customerId, shared?.scope);
  if (refusal) return fail(400, refusal);
  const payerIds = [
    ...new Set(
      [customerId, ...ordered.flatMap((row) => [row.customer_id, row.billing_customer_id])].filter(
        (id): id is string => Boolean(id)
      )
    ),
  ];
  const [itemsRes, travelersRes, debitsRes, creditsRes, walletRes, personRes, companies] = await Promise.all([
    admin
      .from("crm_booking_items")
      .select("id, booking_id, kind, title, amount, start_at, end_at, details, lifecycle, include_in_ledger")
      .in("booking_id", unique),
    admin.from("crm_booking_travelers").select("booking_id, first_name, last_name").in("booking_id", unique),
    admin
      .from("crm_transactions")
      .select("id, booking_id, direction, kind, status, currency, amount, label, external_id")
      .in("booking_id", unique)
      .eq("direction", "debit")
      .eq("status", "posted"),
    admin
      .from("crm_transactions")
      .select("id, booking_id, direction, status, currency, amount, label, external_id")
      .in("booking_id", unique)
      .eq("direction", "credit"),
    shared
      ? loadSharedWallet(admin, shared.profile.id, [...(shared.scope.activeMemberIds || [])]).then((data) => ({
          data,
          error: null,
        }))
      : payerIds.length
        ? admin
            .from("crm_transactions")
            .select("id, booking_id, billing_company_id, customer_id, direction, status, currency, amount, label, external_id, occurred_on")
            .in("customer_id", payerIds)
            .is("booking_id", null)
            .eq("direction", "credit")
            .eq("status", "posted")
        : Promise.resolve({ data: [] as GroupedWalletCredit[], error: null }),
    admin
      .from("crm_customers")
      .select(
        "first_name, last_name, billing_address_line, billing_postal_code, billing_city, billing_country, address_line, postal_code, city, country"
      )
      .eq("id", customerId)
      .maybeSingle(),
    loadCompanies(admin, customerId),
  ]);
  const saleError = itemsRes.error || travelersRes.error || debitsRes.error || creditsRes.error || walletRes.error;
  if (saleError) return fail(400, asError(saleError, "Les lignes de vente ne sont pas lisibles."));
  if (!personRes.data) return fail(404, "Client introuvable.");
  return {
    ok: true as const,
    data: {
      bookings: ordered,
      items: (itemsRes.data || []) as ItemRow[],
      travelers: (travelersRes.data || []) as TravelerRow[],
      debits: (debitsRes.data || []) as SaleLedgerRow[],
      credits: (creditsRes.data || []) as {
        id?: string | null;
        booking_id?: string | null;
        external_id?: string | null;
        direction?: string | null;
        status?: string | null;
        currency?: string | null;
        amount?: number | string | null;
        label?: string | null;
      }[],
      wallet: (walletRes.data || []) as GroupedWalletCredit[],
      person: personRes.data as PersonRow,
      companies,
      shared,
      schedules: shared
        ? await loadSchedules(admin, shared.profile.id, [...(shared.scope.activeMemberIds || [])])
        : [],
    },
  };
}

function billToOf(payerKind: "company" | "personal", company: CompanyRow | null, person: PersonRow) {
  if (payerKind === "company" && company) {
    const place = [company.billing_postal_code, company.billing_city].map((part) => (part || "").trim()).filter(Boolean).join(" ");
    return {
      label: (company.company_name || "").trim() || "Société",
      lines: addressLines([
        company.company_name,
        company.billing_address_line,
        place,
        displayCountry(company.billing_country),
        ...billingIdentifierLines(company),
      ]),
      outsideEu: businessOutsideEu(company.billing_country),
    };
  }
  const name = [person.first_name, person.last_name].map((part) => (part || "").trim()).filter(Boolean).join(" ");
  const place = [person.billing_postal_code || person.postal_code, person.billing_city || person.city]
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(" ");
  return {
    label: name || "Particulier",
    lines: addressLines([
      name,
      person.billing_address_line || person.address_line,
      place,
      displayCountry(person.billing_country || person.country),
    ]),
    outsideEu: false,
  };
}

export async function previewGroupedInvoice(
  admin: SupabaseClient,
  customerId: string,
  bookingIds: string[],
  now = new Date(),
  companyId?: string | null
): Promise<
  GroupedResult<{
    document: GroupedInvoiceDocument;
    payerKind: "company" | "personal";
    companyId: string | null;
    sections: GroupedSectionInput[];
    dueDays: number | null;
    wire: InvoiceWire | null;
    outsideEu: boolean;
    walletCredits: GroupedWalletCredit[];
    schedulePayments: { label: string; amount: number }[];
    sharedCompanyId: string | null;
  }>
> {
  const loaded = await loadBundle(admin, customerId, bookingIds, companyId);
  if (!loaded.ok) return loaded;
  const bundle = loaded.data;
  const payer = payerRefOf(bundle.bookings[0]);
  const company = payer.companyId ? bundle.companies.find((row) => row.id === payer.companyId) || null : null;
  const sharedBill = bundle.shared ? sharedCompanyBillTo(bundle.shared.profile) : null;
  const bill = sharedBill
    ? { ...sharedBill, outsideEu: businessOutsideEu(bundle.shared?.profile.country) }
    : billToOf(payer.kind, company, bundle.person);
  const deposits = bundle.shared
    ? sharedInvoiceDeposits({
        companyId: bundle.shared.profile.id,
        memberIds: bundle.shared.scope.activeMemberIds || new Set(),
        billingToShared: bundle.shared.scope.billingToShared || new Map(),
        schedules: bundle.schedules,
        wallet: bundle.wallet,
      })
    : null;
  const blockedExternal = deposits?.externalIds || new Set<string>();
  const blockedTransactions = deposits?.transactionIds || new Set<string>();
  const credits = bundle.credits.filter((row) => {
    if (row.id && blockedTransactions.has(row.id)) return false;
    if (row.external_id && blockedExternal.has(row.external_id)) return false;
    return true;
  });
  const discountRows = await import("@/lib/crm/booking-discounts-db")
    .then(({ loadDiscountLines }) => loadDiscountLines(bundle.bookings.map((booking) => booking.id)))
    .catch(() => null);
  const kept = bundle.bookings.filter((booking) => {
    const hasDebit = bundle.debits.some((row) => row.booking_id === booking.id);
    if (bundle.shared && companyId) return hasDebit;
    return hasDebit || (Number(booking.total_amount) || 0) > 0;
  });
  const source = kept.length >= 2 ? kept : bundle.bookings;
  const stays = source.map((booking) => {
    const items = bundle.items.filter((item) => item.booking_id === booking.id && isActiveItem(item));
    const travelers = bundle.travelers.filter((row) => row.booking_id === booking.id);
    const facts = staffStayFacts({
      items,
      destination: booking.destination,
      startDate: booking.start_date,
      endDate: booking.end_date,
    });
    const rate = booking.agency_fee_rate == null || booking.agency_fee_rate === "" ? undefined : Number(booking.agency_fee_rate);
    return {
      bookingId: booking.id,
      reference: booking.reference,
      destination: dossierShownName({ title: booking.title, items, fallback: booking.reference }),
      dates: facts.dates || datesOf(booking),
      travelers: travelers.map(travelerName).filter(Boolean),
      commission: booking.agency_commission === true,
      tripPurposeLabel: tripPurposeLabel(booking.trip_purpose),
      debits: bundle.debits,
      credits,
      discountEuros: stayDiscountEuros(
        {
          status: booking.status || "confirmed",
          total_amount: booking.total_amount,
          agency_commission: booking.agency_commission,
          fee_mode: booking.fee_mode,
          remise_type: booking.remise_type,
          remise_value: booking.remise_value,
          ...(discountRows ? { discounts: discountRows.get(booking.id) || [] } : {}),
        },
        items,
        travelers.length,
        rate
      ),
      discountCuts: discountRows
        ? stayPricedDiscounts(
            {
              status: booking.status || "confirmed",
              total_amount: booking.total_amount,
              agency_commission: booking.agency_commission,
              fee_mode: booking.fee_mode,
              remise_type: null,
              remise_value: null,
              discounts: discountRows.get(booking.id) || [],
            },
            items,
            travelers.length,
            rate
          )
            .filter((line) => line.euros > 0)
            .map((line) => ({ id: line.id, label: line.label, euros: line.euros }))
        : undefined,
    };
  });
  const composed = composeGroupedSections(stays);
  if ("error" in composed) return fail(400, composed.error);
  const settings = await loadDueDays(admin);
  const revolut = await loadWire();
  const wire = revolut || settings.wire;
  const walletCredits = deposits ? deposits.wallet : payerWalletCredits(payer.companyId, bundle.wallet);
  const schedulePayments = deposits?.schedulePayments || [];
  const document = groupedInvoiceDocument({
    number: "",
    billTo: bill.lines,
    payerLabel: bill.label,
    sections: composed.sections,
    walletCredits,
    schedulePayments,
    now,
    dueDays: settings.dueDays,
    wire,
    outsideEu: bill.outsideEu,
  });
  return {
    ok: true,
    data: {
      document,
      payerKind: sharedBill ? "company" : payer.kind,
      companyId: payer.companyId,
      sections: composed.sections,
      dueDays: settings.dueDays,
      wire,
      outsideEu: bill.outsideEu,
      walletCredits,
      schedulePayments,
      sharedCompanyId: bundle.shared?.profile.id || null,
    },
  };
}

async function existingNumbers(admin: SupabaseClient, year: number) {
  const { data, error } = await admin
    .from("crm_grouped_invoices")
    .select("number")
    .like("number", `FG-${year}-%`);
  if (error) throw new Error(missingGroupedTable(error) ? GROUPED_INVOICE_SETUP : "Le numéro de facture n’est pas lisible.");
  return ((data || []) as { number: string }[]).map((row) => row.number);
}

function documentRow(bookingId: string, invoiceId: string, fileName: string, storagePath: string) {
  return {
    booking_id: bookingId,
    booking_item_id: null,
    kind: GROUPED_INVOICE_KIND,
    file_name: fileName,
    mime_type: "application/pdf",
    storage_path: storagePath,
    visible_to_client: false,
    extracted: { facture_groupee_id: invoiceId },
  };
}

async function insertDocument(admin: SupabaseClient, row: Record<string, unknown>) {
  const first = await admin.from("crm_booking_documents").insert(row).select("id").single();
  if (first.error && missingDbColumn(first.error, "extracted")) {
    const next = { ...row };
    delete next.extracted;
    return admin.from("crm_booking_documents").insert(next).select("id").single();
  }
  return first;
}

async function attachDocuments(
  admin: SupabaseClient,
  invoiceId: string,
  bookingIds: string[],
  fileName: string,
  storagePath: string
) {
  const ids: { bookingId: string; documentId: string }[] = [];
  for (const bookingId of bookingIds) {
    const inserted = await insertDocument(admin, documentRow(bookingId, invoiceId, fileName, storagePath));
    if (inserted.error || !inserted.data) {
      return { ok: false as const, error: "Le justificatif n’a pas été déposé sur un dossier." };
    }
    ids.push({ bookingId, documentId: (inserted.data as { id: string }).id });
  }
  const linked = await admin.from("crm_grouped_invoice_bookings").insert(
    ids.map((row) => ({
      grouped_invoice_id: invoiceId,
      booking_id: row.bookingId,
      document_id: row.documentId,
    }))
  );
  if (linked.error) return { ok: false as const, error: asError(linked.error, "Le lien entre la facture et les dossiers n’a pas été écrit.") };
  return { ok: true as const };
}

export async function activeGroupedInvoiceNumbers(
  admin: SupabaseClient,
  customerId: string,
  bookingIds: string[],
  exceptInvoiceId: string | null,
  companyId?: string | null
): Promise<GroupedResult<string[]>> {
  const wanted = [...new Set(bookingIds.map((id) => id.trim()).filter(Boolean))];
  if (!wanted.length) return { ok: true, data: [] };
  const links = await admin
    .from("crm_grouped_invoice_bookings")
    .select("grouped_invoice_id, booking_id")
    .in("booking_id", wanted);
  if (links.error) return fail(400, asError(links.error, "Les factures groupées ne sont pas lisibles."));
  const invoiceIds = [
    ...new Set(
      ((links.data || []) as { grouped_invoice_id: string }[])
        .map((row) => row.grouped_invoice_id)
        .filter((id) => id && id !== exceptInvoiceId)
    ),
  ];
  if (!invoiceIds.length) return { ok: true, data: [] };
  const withCompany = await admin
    .from("crm_grouped_invoices")
    .select("id, number, customer_id, company_id, removed_at")
    .in("id", invoiceIds);
  const invoices =
    withCompany.error && missingDbColumn(withCompany.error, "company_id")
      ? await admin.from("crm_grouped_invoices").select("id, number, customer_id, removed_at").in("id", invoiceIds)
      : withCompany;
  if (invoices.error) return fail(400, asError(invoices.error, "Les factures groupées ne sont pas lisibles."));
  const opened = companyId
    ? ([await loadSharedCompanyById(admin, companyId)].filter(Boolean) as OpenedShared[])
    : await loadOpenedShared(admin, customerId);
  const companyIds = new Set(opened.map((row) => row.profile.id));
  const numbers = [
    ...new Set(
      ((invoices.data || []) as { id: string; number: string; customer_id: string; company_id?: string | null; removed_at: string | null }[])
        .filter(
          (row) =>
            !row.removed_at &&
            row.id !== exceptInvoiceId &&
            (row.customer_id === customerId || Boolean(row.company_id && companyIds.has(row.company_id)))
        )
        .map((row) => (row.number || "").trim())
        .filter(Boolean)
    ),
  ];
  return { ok: true, data: numbers };
}

function defaultMb3mReleaseDeps(): GroupedMb3mReleaseDeps {
  return {
    configured: mb3mConfigured,
    findPiece: (number) => mb3mFindPiece(number),
    readLettrage: (input) => mb3mReadLettrage(input),
    cancelInvoice: (folderId, number) => mb3mCancelInvoice(folderId, number),
  };
}

async function groupedMb3mCaution(admin: SupabaseClient, invoiceId: string) {
  try {
    const stored = await readGroupedMb3m(admin, invoiceId);
    return stored.pieceNumber ? ` ${MB3M_CANCEL_KEEPS_LETTERING}` : "";
  } catch {
    return "";
  }
}

export async function generateGroupedInvoice(
  admin: SupabaseClient,
  customerId: string,
  bookingIds: string[],
  actor: GroupedActor,
  invoiceId?: string | null,
  companyId?: string | null
): Promise<
  GroupedResult<{
    id: string;
    number: string;
    fichier: string;
    document: GroupedInvoiceDocument;
    numeroMb3m: string | null;
    erreurMb3m: string | null;
    avertissementMb3m: string | null;
  }>
> {
  const existingId = (invoiceId || "").trim();
  if (existingId && isUuid(existingId)) {
    const snap = await readInvoiceSnapshot(admin, existingId);
    if (snap.complementOf) {
      return regenerateGroupedComplement(admin, customerId, existingId, actor, companyId);
    }
  }
  const preview = await previewGroupedInvoice(admin, customerId, bookingIds, new Date(), companyId);
  if (!preview.ok) return preview;
  const exceptId = (invoiceId || "").trim();
  const clash = await activeGroupedInvoiceNumbers(admin, customerId, bookingIds, exceptId || null, companyId);
  if (!clash.ok) return clash;
  if (clash.data.length) return fail(400, groupedInvoiceDuplicateMessage(clash.data));
  const now = new Date();
  let id = (invoiceId || "").trim();
  let number = "";
  let storagePath = "";
  let customerOwner = customerId;
  let previous = { pieceNumber: null as string | null, folderId: null as string | null, customerUid: null as string | null };
  if (id) {
    if (!isUuid(id)) return fail(400, "Facture introuvable.");
    const existing = await readGroupedHead(admin, id);
    if (!existing.ok) return existing;
    const row = existing.data;
    if (!(await groupedInvoiceVisible(admin, customerId, row, companyId))) return fail(404, "Facture introuvable.");
    number = row.number;
    storagePath = row.storage_path;
    customerOwner = row.customer_id;
    const guarded = await guardGroupedMb3m(admin, id);
    if (!guarded.ok) return guarded;
    previous = guarded.data;
  } else {
    id = randomUUID();
    try {
      number = nextGroupedNumber(await existingNumbers(admin, now.getFullYear()), now.getFullYear());
    } catch (error) {
      return fail(400, error instanceof Error ? error.message : GROUPED_INVOICE_SETUP);
    }
    storagePath = `customers/${customerId}/factures-groupees/${id}.pdf`;
  }
  const document = groupedInvoiceDocument({
    number,
    billTo: preview.data.document.billTo,
    payerLabel: preview.data.document.payerLabel,
    sections: preview.data.sections,
    now,
    dueDays: preview.data.dueDays,
    wire: preview.data.wire,
    outsideEu: preview.data.outsideEu,
    walletCredits: preview.data.walletCredits,
    schedulePayments: preview.data.schedulePayments,
  });
  const pdf = await renderGroupedInvoicePdf(document);
  const bytes = Buffer.from(pdf);
  try {
    await uploadCrmFile(storagePath, bytes, "application/pdf", { upsert: true });
  } catch {
    return fail(400, "Le PDF n’a pas été enregistré.");
  }
  const hash = sha256(bytes);
  const payload = {
    customer_id: customerOwner,
    payer_kind: preview.data.payerKind,
    billing_company_id: preview.data.companyId,
    company_id: preview.data.sharedCompanyId,
    number,
    storage_path: storagePath,
    content_sha256: hash,
    total_amount: document.total,
    paid_amount: document.paid,
    balance_amount: document.balance,
    currency: "EUR",
    removed_at: null,
    updated_at: now.toISOString(),
  };
  if (invoiceId) {
    const updated = await writeGroupedPayload(admin, "update", id, payload);
    if (updated.error) return fail(400, asError(updated.error, "La facture groupée n’a pas été mise à jour."));
    const synced = await syncDocuments(admin, id, bookingIds, document.filename, storagePath);
    if (!synced.ok) return fail(400, synced.error);
  } else {
    const inserted = await writeGroupedPayload(admin, "insert", id, {
      id,
      ...payload,
      created_by: actor.staffId,
      created_at: now.toISOString(),
    });
    if (inserted.error) return fail(400, asError(inserted.error, "La facture groupée n’a pas été enregistrée."));
    const attached = await attachDocuments(admin, id, bookingIds, document.filename, storagePath);
    if (!attached.ok) {
      await admin.from("crm_grouped_invoices").update({ removed_at: now.toISOString() }).eq("id", id);
      return fail(400, attached.error);
    }
  }
  let mb3m: Mb3mSync;
  try {
    mb3m = await syncGroupedMb3m({
      customerId,
      invoiceId: id,
      number,
      bookingIds,
      previous,
    });
  } catch (error) {
    if (!(error instanceof Mb3mSendBlocked)) throw error;
    mb3m = {
      numero: previous.pieceNumber,
      erreur: error.message,
      avertissement: null,
      enregistre: false,
      remplacee: false,
      lignes: [],
    };
  }
  await writeInvoiceSnapshot(admin, id, {
    lines: snapshotFromDocument(document, null),
  });
  await recordAgencyJournal({
    staffId: actor.staffId,
    action: invoiceId ? "update" : "create",
    entityType: companyId ? "finance" : "client",
    entityId: companyId || customerId,
    summary: `${companyId ? "Facture société" : "Facture pro forma groupée"} ${number} ${invoiceId ? "mise à jour" : "préparée"} par ${actor.name}.`.slice(0, 500),
    path: companyId ? `/admin/societes/${companyId}` : `/admin/clients/${customerId}`,
    diff: {
      numero: number,
      numero_mb3m: mb3m.numero,
      dossiers: document.sections.map((section) => section.reference),
      envoye: false,
      imprime: false,
    },
  });
  return {
    ok: true,
    data: {
      id,
      number,
      fichier: `/api/files?path=${encodeURIComponent(storagePath)}`,
      document,
      numeroMb3m: mb3m.numero,
      erreurMb3m: mb3m.erreur,
      avertissementMb3m: mb3m.avertissement,
    },
  };
}

async function syncDocuments(
  admin: SupabaseClient,
  invoiceId: string,
  bookingIds: string[],
  fileName: string,
  storagePath: string
) {
  const links = await admin
    .from("crm_grouped_invoice_bookings")
    .select("booking_id, document_id")
    .eq("grouped_invoice_id", invoiceId);
  if (links.error) return { ok: false as const, error: asError(links.error, "Les dossiers liés ne sont pas lisibles.") };
  const rows = (links.data || []) as { booking_id: string; document_id: string | null }[];
  const wanted = new Set(bookingIds);
  const now = new Date().toISOString();
  for (const row of rows) {
    if (wanted.has(row.booking_id)) continue;
    if (row.document_id) await retireDocument(admin, row.document_id, now);
    await admin.from("crm_grouped_invoice_bookings").delete().eq("grouped_invoice_id", invoiceId).eq("booking_id", row.booking_id);
  }
  for (const bookingId of bookingIds) {
    const link = rows.find((row) => row.booking_id === bookingId);
    if (link?.document_id) {
      const current = await admin.from("crm_booking_documents").select("extracted").eq("id", link.document_id).maybeSingle();
      const extracted = withoutPieceArchive((current.data as { extracted?: unknown } | null)?.extracted) || {};
      extracted.facture_groupee_id = invoiceId;
      const updated = await admin
        .from("crm_booking_documents")
        .update({
          file_name: fileName,
          storage_path: storagePath,
          mime_type: "application/pdf",
          kind: GROUPED_INVOICE_KIND,
          visible_to_client: false,
          extracted,
        })
        .eq("id", link.document_id);
      if (updated.error && missingDbColumn(updated.error, "extracted")) {
        await admin
          .from("crm_booking_documents")
          .update({
            file_name: fileName,
            storage_path: storagePath,
            visible_to_client: false,
            kind: GROUPED_INVOICE_KIND,
          })
          .eq("id", link.document_id);
      }
      continue;
    }
    const inserted = await insertDocument(admin, documentRow(bookingId, invoiceId, fileName, storagePath));
    if (inserted.error || !inserted.data) return { ok: false as const, error: "Le justificatif n’a pas été déposé sur un dossier." };
    const linked = await admin.from("crm_grouped_invoice_bookings").upsert({
      grouped_invoice_id: invoiceId,
      booking_id: bookingId,
      document_id: (inserted.data as { id: string }).id,
    });
    if (linked.error) return { ok: false as const, error: asError(linked.error, "Le lien de la facture n’a pas été écrit.") };
  }
  return { ok: true as const };
}

async function retireDocument(admin: SupabaseClient, documentId: string, now: string) {
  const current = await admin
    .from("crm_booking_documents")
    .select("extracted, visible_to_client")
    .eq("id", documentId)
    .maybeSingle();
  const row = current.data as { extracted?: unknown; visible_to_client?: boolean | null } | null;
  if (!row || pieceEstRetiree(row.extracted)) return;
  const extracted = withPieceArchive(row.extracted, { retiree_at: now, visible_avant: row.visible_to_client === true });
  await admin.from("crm_booking_documents").update({ extracted, visible_to_client: false }).eq("id", documentId);
}

export async function removeGroupedInvoice(
  admin: SupabaseClient,
  customerId: string,
  invoiceId: string,
  actor: GroupedActor,
  releaseDeps: GroupedMb3mReleaseDeps = defaultMb3mReleaseDeps(),
  companyId?: string | null
): Promise<GroupedResult<{ id: string; number: string }>> {
  if (!isUuid(invoiceId)) return fail(400, "Facture introuvable.");
  const existing = await readGroupedHead(admin, invoiceId);
  if (!existing.ok) return existing;
  const row = existing.data;
  if (!(await groupedInvoiceVisible(admin, customerId, row, companyId))) return fail(404, "Facture introuvable.");
  if (row.removed_at) return { ok: true, data: { id: row.id, number: row.number } };
  let stored;
  try {
    stored = await readGroupedMb3m(admin, invoiceId);
  } catch (error) {
    return fail(400, error instanceof Error ? error.message : "La référence MB3M n’est pas lisible.");
  }
  const released = await releaseGroupedMb3mPiece(stored, releaseDeps);
  if (!released.ok) return fail(400, released.error);
  if (released.clear && stored.pieceNumber) {
    try {
      await detachGroupedMb3mPayments(admin, stored.pieceNumber);
      const cleared = await writeGroupedMb3m(admin, invoiceId, {
        pieceNumber: null,
        pieceUid: null,
        folderId: null,
        customerUid: null,
        error: null,
      });
      if (!cleared) return fail(400, "La référence MB3M n’a pas été effacée. La facture groupée n’est pas retirée.");
    } catch (error) {
      return fail(400, error instanceof Error ? error.message : "La référence MB3M n’a pas été effacée.");
    }
  }
  const now = new Date().toISOString();
  const links = await admin.from("crm_grouped_invoice_bookings").select("document_id").eq("grouped_invoice_id", invoiceId);
  if (links.error) return fail(400, asError(links.error, "Les justificatifs ne sont pas lisibles."));
  for (const link of (links.data || []) as { document_id: string | null }[]) {
    if (link.document_id) await retireDocument(admin, link.document_id, now);
  }
  const updated = await admin.from("crm_grouped_invoices").update({ removed_at: now, updated_at: now }).eq("id", invoiceId);
  if (updated.error) return fail(400, asError(updated.error, "La facture groupée n’a pas été retirée."));
  await recordAgencyJournal({
    staffId: actor.staffId,
    action: "delete",
    entityType: companyId ? "finance" : "client",
    entityId: companyId || customerId,
    summary: `Facture pro forma groupée ${row.number} retirée par ${actor.name}. Le fichier reste.`.slice(0, 500),
    path: companyId ? `/admin/societes/${companyId}` : `/admin/clients/${customerId}`,
    diff: { numero: row.number },
  });
  return { ok: true, data: { id: row.id, number: row.number } };
}

export async function restoreGroupedInvoice(
  admin: SupabaseClient,
  customerId: string,
  invoiceId: string,
  actor: GroupedActor,
  companyId?: string | null
): Promise<GroupedResult<{ id: string; number: string }>> {
  if (!isUuid(invoiceId)) return fail(400, "Facture introuvable.");
  const existing = await readGroupedHead(admin, invoiceId);
  if (!existing.ok) return existing;
  const row = existing.data;
  if (!(await groupedInvoiceVisible(admin, customerId, row, companyId))) return fail(404, "Facture introuvable.");
  const links = await admin.from("crm_grouped_invoice_bookings").select("document_id").eq("grouped_invoice_id", invoiceId);
  if (links.error) return fail(400, asError(links.error, "Les justificatifs ne sont pas lisibles."));
  for (const link of (links.data || []) as { document_id: string | null }[]) {
    if (!link.document_id) continue;
    const current = await admin.from("crm_booking_documents").select("extracted").eq("id", link.document_id).maybeSingle();
    const extracted = withoutPieceArchive((current.data as { extracted?: unknown } | null)?.extracted);
    await admin
      .from("crm_booking_documents")
      .update({ extracted, visible_to_client: false })
      .eq("id", link.document_id);
  }
  const now = new Date().toISOString();
  const updated = await admin.from("crm_grouped_invoices").update({ removed_at: null, updated_at: now }).eq("id", invoiceId);
  if (updated.error) return fail(400, asError(updated.error, "La facture groupée n’a pas été restaurée."));
  await recordAgencyJournal({
    staffId: actor.staffId,
    action: "update",
    entityType: companyId ? "finance" : "client",
    entityId: companyId || customerId,
    summary: `Facture pro forma groupée ${row.number} restaurée par ${actor.name}. Elle reste masquée.`.slice(0, 500),
    path: companyId ? `/admin/societes/${companyId}` : `/admin/clients/${customerId}`,
    diff: { numero: row.number },
  });
  return { ok: true, data: { id: row.id, number: row.number } };
}

type Mb3mSync = {
  numero: string | null;
  erreur: string | null;
  avertissement: string | null;
  enregistre: boolean;
  remplacee: boolean;
  lignes: { dossier: string; libelle: string; activite: number | null; net: number; marge: number | null }[];
  statut?: "bloque_lettrage" | "avertissement" | null;
};

async function guardGroupedMb3m(admin: SupabaseClient, invoiceId: string): Promise<GroupedResult<{
  pieceNumber: string | null;
  folderId: string | null;
  customerUid: string | null;
}>> {
  let stored;
  try {
    stored = await readGroupedMb3m(admin, invoiceId);
  } catch (error) {
    return fail(400, error instanceof Error ? error.message : "La référence MB3M n’est pas lisible.");
  }
  const number = (stored.pieceNumber || "").trim();
  if (!number) return { ok: true, data: { pieceNumber: null, folderId: stored.folderId, customerUid: stored.customerUid } };
  if (!mb3mConfigured()) return fail(400, "L’accès MB3M n’est pas configuré. La pièce déjà créée n’a pas été relue.");
  try {
    await mb3mFindPiece(number);
  } catch (error) {
    if (error instanceof Mb3mError) return fail(400, error.message);
    return fail(400, error instanceof Error ? error.message : "La pièce MB3M n’a pas pu être relue.");
  }
  return { ok: true, data: { pieceNumber: number, folderId: stored.folderId, customerUid: stored.customerUid } };
}

async function groupedInvoiceBillingCompanyId(admin: SupabaseClient, invoiceId: string) {
  const row = await admin.from("crm_grouped_invoices").select("billing_company_id").eq("id", invoiceId).maybeSingle();
  if (row.error) return null;
  return ((row.data as { billing_company_id?: string | null } | null)?.billing_company_id || "").trim() || null;
}

async function originMb3mCustomerUid(admin: SupabaseClient, originNumber: string) {
  const number = originNumber.trim();
  if (!number) return null;
  const origin = await admin.from("crm_grouped_invoices").select("id").eq("number", number).maybeSingle();
  const id = ((origin.data as { id?: string } | null)?.id || "").trim();
  if (!id) return null;
  try {
    const stored = await readGroupedMb3m(admin, id);
    return stored.customerUid;
  } catch {
    return null;
  }
}

async function complementMb3mRetry(admin: SupabaseClient, invoiceId: string) {
  const snap = await readInvoiceSnapshot(admin, invoiceId);
  if (!snap.complementOf) return null;
  const lines = snap.lines.flatMap((line) => {
    const transactionId = (line.transactionId || "").trim();
    if (!line.bookingId || !transactionId) return [];
    return [{ bookingId: line.bookingId, transactionId, label: line.label, amount: line.amount }];
  });
  return {
    originCustomerUid: await originMb3mCustomerUid(admin, snap.complementOf),
    lines,
  };
}

async function syncGroupedMb3m(input: {
  customerId: string;
  invoiceId: string;
  number: string;
  bookingIds: string[];
  previous: { pieceNumber: string | null; folderId: string | null; customerUid: string | null };
  acceptDropped?: boolean;
  complement?: boolean;
  complementLines?: { bookingId: string; transactionId: string; label: string; amount: number }[];
}): Promise<Mb3mSync> {
  const { createServiceClient } = await import("@/lib/supabase/admin");
  const service = createServiceClient();
  const empty = {
    numero: input.previous.pieceNumber,
    erreur: null as string | null,
    avertissement: null as string | null,
    enregistre: false,
    remplacee: false,
    lignes: [] as Mb3mSync["lignes"],
  };
  try {
    const bookingRows = await selectBookingRows(service, (columns) =>
      service.from("crm_bookings").select(columns).in("id", input.bookingIds)
    );
    const rows = (bookingRows.data || []) as BookingRow[];
    const opened = await loadOpenedShared(service, input.customerId);
    const shared = opened.find(
      (row) => rows.length > 0 && rows.every((booking) => sharedPayerId(booking, row.scope) === row.profile.id)
    );
    const billingCompanyId =
      (await groupedInvoiceBillingCompanyId(service, input.invoiceId)) || shared?.anchorBillingCompanyId || null;
    const previous = {
      ...input.previous,
      customerUid: (input.previous.customerUid || "").trim() || null,
    };
    if (!previous.customerUid && input.complement) {
      const snap = await readInvoiceSnapshot(service, input.invoiceId);
      if (snap.complementOf) previous.customerUid = await originMb3mCustomerUid(service, snap.complementOf);
    }
    if (shared) {
      const known = previous.customerUid
        ? { uid: previous.customerUid, partnerId: null as string | null }
        : await readSharedMb3mParty(service, shared.profile.id, billingCompanyId);
      if (known?.uid) {
        await writeSharedMb3mParty(service, {
          customerId: input.customerId,
          sharedCompanyId: shared.profile.id,
          billingCompanyId: billingCompanyId || shared.anchorBillingCompanyId,
          uid: known.uid,
          partnerId: known.partnerId,
        });
      }
    }
    const contexts = [];
    for (const bookingId of input.bookingIds) contexts.push(await loadMb3mInvoiceContext(service, bookingId));
    if (input.complement && input.complementLines?.length) {
      for (const ctx of contexts) {
        const wanted = input.complementLines.filter((line) => line.bookingId === ctx.bookingId);
        ctx.lines = wanted.map((line) => {
          const source = ctx.lines.find((row) => row.transactionId === line.transactionId);
          const amount = roundMoney(line.amount);
          const rawMargin = source?.margin;
          const margin =
            rawMargin == null || !Number.isFinite(Number(rawMargin))
              ? amount
              : Math.min(Math.max(0, Number(rawMargin)), amount);
          return {
            transactionId: line.transactionId,
            label: line.label,
            amount,
            activityId: source?.activityId ?? 22,
            margin,
            providerId: source?.providerId ?? null,
            note: source?.note ?? null,
          };
        });
        ctx.amount = roundMoney(ctx.lines.reduce((sum, line) => sum + line.amount, 0));
        ctx.hadExpenses = ctx.lines.length > 0;
      }
    }
    if (shared) {
      const address = mb3mAddress({
        name: shared.profile.legalName,
        line: shared.profile.addressLine,
        postal: shared.profile.postalCode,
        city: shared.profile.city,
        country: shared.profile.country,
        company: true,
      });
      if (address) {
        stampGroupedSharedCompany(contexts, {
          id: shared.profile.id,
          name: shared.profile.legalName,
          email: shared.profile.email || null,
          siret: shared.profile.siret || null,
          address,
          anchorBillingCompanyId: billingCompanyId || shared.anchorBillingCompanyId,
        });
      }
    }
    const pushed = await emitGroupedMb3mPiece(
      {
        customerId: input.customerId,
        invoiceId: input.invoiceId,
        number: input.number,
        contexts,
        previous,
        acceptDropped: input.acceptDropped === true,
        complement: input.complement === true,
      },
      groupedMb3mDeps(service)
    );
    if (pushed.statut === "bloque_lettrage" || pushed.statut === "avertissement") {
      return {
        numero: pushed.number,
        erreur: null,
        avertissement: pushed.avertissement,
        enregistre: false,
        remplacee: false,
        lignes: pushed.lignes,
        statut: pushed.statut,
      };
    }
    let stored = false;
    try {
      stored = await writeGroupedMb3m(service, input.invoiceId, {
        pieceNumber: pushed.number,
        pieceUid: pushed.uid || null,
        folderId: pushed.folderId,
        customerUid: pushed.customerUid,
        error: null,
        unsent: pushed.lignesNonEnvoyees,
      });
    } catch (error) {
      return {
        numero: pushed.number,
        erreur: error instanceof Error ? error.message : "La référence MB3M n’a pas été enregistrée.",
        avertissement: pushed.avertissement,
        enregistre: false,
        remplacee: pushed.replaced,
        lignes: pushed.lignes,
      };
    }
    return {
      numero: pushed.number,
      erreur: null,
      avertissement: stored ? pushed.avertissement : [pushed.avertissement, groupedMb3mUnstoredMessage()].filter(Boolean).join(" "),
      enregistre: stored,
      remplacee: pushed.replaced,
      lignes: pushed.lignes,
    };
  } catch (error) {
    if (error instanceof Mb3mSendBlocked) {
      try {
        await writeGroupedMb3m(service, input.invoiceId, { error: error.message, unsent: error.check.lignes });
      } catch {
        // La colonne peut manquer : la liste reste dans la réponse.
      }
      throw error;
    }
    const message = (error instanceof Error ? error.message : "La pièce MB3M n’a pas abouti.").replace(/\s+/g, " ").trim().slice(0, 1000);
    try {
      await writeGroupedMb3m(service, input.invoiceId, { error: message });
    } catch {
      // La colonne peut manquer : le numéro n’est pas gardé, l’erreur reste dans la réponse.
    }
    return { ...empty, erreur: message };
  }
}

async function orderedBookingIds(admin: SupabaseClient, invoiceId: string, minimum = 2) {
  const links = await admin.from("crm_grouped_invoice_bookings").select("booking_id").eq("grouped_invoice_id", invoiceId);
  if (links.error) return fail(400, asError(links.error, "Les dossiers de la facture ne sont pas lisibles."));
  const ids = ((links.data || []) as { booking_id: string }[]).map((row) => row.booking_id);
  if (ids.length < minimum) return fail(400, "Cette facture ne réunit pas deux dossiers.");
  const bookings = await admin.from("crm_bookings").select("id, reference, start_date").in("id", ids);
  if (bookings.error) return fail(400, "Les dossiers de la facture ne sont pas lisibles.");
  const rows = (bookings.data || []) as { id: string; reference: string | null; start_date: string | null }[];
  rows.sort((left, right) => (left.start_date || "").localeCompare(right.start_date || "") || (left.reference || "").localeCompare(right.reference || ""));
  return { ok: true as const, data: rows.map((row) => row.id) };
}

export async function pushGroupedInvoiceToMb3m(
  admin: SupabaseClient,
  customerId: string,
  invoiceId: string,
  actor: GroupedActor,
  options?: { acceptDropped?: boolean; companyId?: string | null }
): Promise<GroupedResult<{ id: string; number: string } & Mb3mSync>> {
  if (!isUuid(invoiceId)) return fail(400, "Facture introuvable.");
  const existing = await readGroupedHead(admin, invoiceId);
  if (!existing.ok) return existing;
  const row = existing.data;
  if (!(await groupedInvoiceVisible(admin, customerId, row, options?.companyId))) return fail(404, "Facture introuvable.");
  if (row.removed_at) return fail(400, "Cette pro forma est retirée.");
  const retry = await complementMb3mRetry(admin, invoiceId);
  const bookings = await orderedBookingIds(admin, invoiceId, retry ? 1 : 2);
  if (!bookings.ok) return bookings;
  const guarded = await guardGroupedMb3m(admin, invoiceId);
  if (!guarded.ok) return guarded;
  const synced = await syncGroupedMb3m({
    customerId,
    invoiceId,
    number: row.number,
    bookingIds: bookings.data,
    previous: {
      ...guarded.data,
      customerUid: guarded.data.customerUid || retry?.originCustomerUid || null,
    },
    acceptDropped: options?.acceptDropped === true,
    complement: Boolean(retry),
    complementLines: retry?.lines,
  });
  const created = Boolean(synced.numero) && synced.numero !== guarded.data.pieceNumber;
  if (synced.erreur && !created) return fail(400, synced.erreur);
  await recordAgencyJournal({
    staffId: actor.staffId,
    action: "update",
    entityType: options?.companyId ? "finance" : "client",
    entityId: options?.companyId || customerId,
    summary: `Pro forma MB3M ${synced.numero || "refusée"} pour ${row.number}, par ${actor.name}. Le PDF n’est pas refait.`.slice(0, 500),
    path: options?.companyId ? `/admin/societes/${options.companyId}` : `/admin/clients/${customerId}`,
    diff: { numero: row.number, numero_mb3m: synced.numero, envoye: false, imprime: false },
  });
  return { ok: true, data: { id: row.id, number: row.number, ...synced } };
}

async function groupedInvoiceTarget(admin: SupabaseClient, customerId: string, factureId?: string, numero?: string) {
  const { McpWriteError } = await import("@/lib/crm/mcp-write");
  const id = (factureId || "").trim();
  if (id) {
    if (!isUuid(id)) throw new McpWriteError("facture_id est l’identifiant de la facture groupée.");
    const head = await readGroupedHead(admin, id);
    if (!head.ok || !(await groupedInvoiceVisible(admin, customerId, head.data))) {
      throw new McpWriteError("Cette facture n’est pas sur cette fiche.");
    }
    return id;
  }
  const number = (numero || "").trim().toUpperCase();
  if (!/^FG-\d{4}-\d{4}$/.test(number)) throw new McpWriteError("Indiquez facture_id ou un numéro FG-AAAA-NNNN.");
  const found = await admin.from("crm_grouped_invoices").select("id, customer_id, company_id").eq("number", number).maybeSingle();
  const row = (found.error && missingDbColumn(found.error, "company_id")
    ? await admin.from("crm_grouped_invoices").select("id, customer_id").eq("number", number).maybeSingle()
    : found
  ).data as { id: string; customer_id: string; company_id?: string | null } | null;
  if (!row) throw new McpWriteError("Facture groupée introuvable.");
  if (!(await groupedInvoiceVisible(admin, customerId, row))) throw new McpWriteError("Cette facture n’est pas sur cette fiche.");
  return row.id;
}

export async function factureGroupee(args: {
  client_id?: string;
  dossiers?: string[];
  facture_id?: string;
  numero?: string;
  action?: string;
  confirmer?: boolean;
  accepter_lignes?: boolean;
  lignes?: { key?: string; libelle?: string }[];
}) {
  const { createServiceClient } = await import("@/lib/supabase/admin");
  const { currentMcpAccess } = await import("@/lib/crm/mcp-auth");
  const { McpWriteError } = await import("@/lib/crm/mcp-write");
  const clientId = (args.client_id || "").trim();
  if (!isUuid(clientId)) throw new McpWriteError("client_id est l’identifiant de la fiche.");
  const action =
    args.action === "retirer" || args.action === "restaurer" || args.action === "mb3m" || args.action === "complement"
      ? args.action
      : "generer";
  const access = currentMcpAccess();
  const actor = { staffId: access.staff?.id || null, name: access.staff?.name || "Jeton MCP" };
  const admin = createServiceClient();
  if (action === "complement") {
    const factureId = (args.facture_id || "").trim();
    if (!isUuid(factureId)) throw new McpWriteError("facture_id est l’identifiant de la facture d’origine.");
    const preview = await previewGroupedComplement(admin, clientId, factureId, args.lignes);
    if (!preview.ok) throw new McpWriteError(preview.error);
    if (args.confirmer !== true) {
      return {
        ...groupedPublicPreview(preview.data.document),
        origine: preview.data.originNumber,
        lignes: preview.data.deltas.map((line) => ({
          key: line.key,
          dossier: line.reference,
          libelle: line.label,
          montant: line.amount,
        })),
      };
    }
    const created = await generateGroupedComplement(admin, clientId, factureId, actor, args.lignes);
    if (!created.ok) throw new McpWriteError(created.error);
    return {
      ok: true,
      ecrit: true,
      envoye: false,
      pro_forma: true,
      numero: created.data.number,
      origine: preview.data.originNumber,
      numero_mb3m: created.data.numeroMb3m,
      erreur_mb3m: created.data.erreurMb3m,
      total: created.data.document.total,
      paye: created.data.document.paid,
      reste: created.data.document.balance,
      imprime: false,
    };
  }
  if (action === "mb3m") {
    const factureId = await groupedInvoiceTarget(admin, clientId, args.facture_id, args.numero);
    if (args.confirmer !== true) {
      const bookings = await orderedBookingIds(admin, factureId);
      if (!bookings.ok) throw new McpWriteError(bookings.error);
      const preview = await previewGroupedInvoice(admin, clientId, bookings.data);
      if (!preview.ok) throw new McpWriteError(preview.error);
      const caution = await groupedMb3mCaution(admin, factureId);
      return {
        ...groupedPublicPreview(preview.data.document),
        mb3m: false,
        message: `Aperçu. MB3M n’est pas appelé. confirmer true crée la pro forma sans refaire le PDF.${caution}`,
      };
    }
    let pushed;
    try {
      pushed = await pushGroupedInvoiceToMb3m(admin, clientId, factureId, actor, {
        acceptDropped: args.accepter_lignes === true,
      });
    } catch (error) {
      if (!(error instanceof Mb3mSendBlocked)) throw error;
      return {
        ok: false,
        ecrit: false,
        envoye: false,
        pro_forma: true,
        imprime: false,
        confirmation_requise: error.check.confirmation,
        bloque: error.check.bloque,
        message: error.message,
        lignes_non_envoyees: error.check.lignes,
        total_crm: error.check.totalCrm,
        total_envoye: error.check.totalEnvoye,
        ecart: error.check.ecart,
      };
    }
    if (!pushed.ok) throw new McpWriteError(pushed.error);
    return {
      ok: true,
      ecrit: true,
      envoye: false,
      pro_forma: true,
      imprime: false,
      numero: pushed.data.number,
      numero_mb3m: pushed.data.numero,
      erreur_mb3m: pushed.data.erreur,
      avertissement: pushed.data.avertissement,
      statut: pushed.data.statut,
      remplacee: pushed.data.remplacee,
      lignes: pushed.data.lignes,
    };
  }
  if (action !== "generer") {
    const factureId = (args.facture_id || "").trim();
    if (!isUuid(factureId)) throw new McpWriteError("facture_id est l’identifiant de la facture groupée.");
    if (args.confirmer !== true) {
      const caution = action === "retirer" ? await groupedMb3mCaution(admin, factureId) : "";
      return {
        apercu: true,
        ecrit: false,
        envoye: false,
        pro_forma: true,
        action,
        message:
          action === "retirer"
            ? `Le retrait masque les justificatifs. Le fichier reste, on peut restaurer.${caution}`
            : "La restauration remet les justificatifs, toujours masqués. Aucun message.",
      };
    }
    const result =
      action === "retirer"
        ? await removeGroupedInvoice(admin, clientId, factureId, actor)
        : await restoreGroupedInvoice(admin, clientId, factureId, actor);
    if (!result.ok) throw new McpWriteError(result.error);
    return { ok: true, ecrit: true, envoye: false, pro_forma: true, numero: result.data.number };
  }
  const existingId = (args.facture_id || "").trim();
  if (existingId && isUuid(existingId)) {
    const snap = await readInvoiceSnapshot(admin, existingId);
    if (snap.complementOf) {
      if (args.confirmer !== true) {
        const head = await readGroupedHead(admin, existingId);
        if (!head.ok) throw new McpWriteError(head.error);
        return {
          apercu: true,
          ecrit: false,
          envoye: false,
          pro_forma: true,
          numero: head.data.number,
          complement_de: snap.complementOf,
          message: "Aperçu. confirmer true régénère ce complément, garde son numéro et remplace sa pro forma MB3M si elle n’est pas imprimée.",
        };
      }
      const created = await regenerateGroupedComplement(admin, clientId, existingId, actor);
      if (!created.ok) throw new McpWriteError(created.error);
      return {
        ok: true,
        ecrit: true,
        envoye: false,
        pro_forma: true,
        numero: created.data.number,
        numero_mb3m: created.data.numeroMb3m,
        erreur_mb3m: created.data.erreurMb3m,
        total: created.data.document.total,
        imprime: false,
      };
    }
  }
  const tokens = (args.dossiers || []).map((value) => value.trim()).filter(Boolean);
  const ids: string[] = [];
  for (const token of tokens) {
    if (isUuid(token)) {
      ids.push(token);
      continue;
    }
    const found = await admin.from("crm_bookings").select("id").eq("reference", token).maybeSingle();
    const row = found.data as { id: string } | null;
    if (found.error || !row) throw new McpWriteError(`Dossier ${token} introuvable.`);
    ids.push(row.id);
  }
  const preview = await previewGroupedInvoice(admin, clientId, ids);
  if (!preview.ok) throw new McpWriteError(preview.error);
  if (args.confirmer !== true) return groupedPublicPreview(preview.data.document);
  const created = await generateGroupedInvoice(admin, clientId, ids, actor, args.facture_id);
  if (!created.ok) throw new McpWriteError(created.error);
  return {
    ok: true,
    ecrit: true,
    envoye: false,
    pro_forma: true,
    numero: created.data.number,
    numero_mb3m: created.data.numeroMb3m,
    erreur_mb3m: created.data.erreurMb3m,
    avertissement: created.data.avertissementMb3m,
    fichier: created.data.fichier,
    total: created.data.document.total,
    paye: created.data.document.paid,
    reste: created.data.document.balance,
    dossiers: created.data.document.sections.map((section) => section.reference),
    imprime: false,
  };
}

export async function factureSociete(args: {
  societe_id?: string;
  dossiers?: string[];
  facture_id?: string;
  numero?: string;
  action?: string;
  confirmer?: boolean;
  accepter_lignes?: boolean;
  lignes?: { key?: string; libelle?: string }[];
}) {
  const { createServiceClient } = await import("@/lib/supabase/admin");
  const { currentMcpAccess } = await import("@/lib/crm/mcp-auth");
  const { McpWriteError } = await import("@/lib/crm/mcp-write");
  const companyId = (args.societe_id || "").trim();
  if (!isUuid(companyId)) throw new McpWriteError("societe_id est l’identifiant de la société partagée.");
  const action =
    args.action === "retirer" || args.action === "restaurer" || args.action === "mb3m" || args.action === "complement"
      ? args.action
      : "generer";
  const access = currentMcpAccess();
  const actor = { staffId: access.staff?.id || null, name: access.staff?.name || "Jeton MCP" };
  const admin = createServiceClient();
  const owner = await companyInvoiceOwnerId(admin, companyId);
  if (!owner.ok) throw new McpWriteError(owner.error);
  if (action === "complement") {
    const factureId = (args.facture_id || "").trim();
    if (!isUuid(factureId)) throw new McpWriteError("facture_id est l’identifiant de la facture d’origine.");
    const preview = await previewGroupedComplement(admin, owner.data.ownerId, factureId, args.lignes, companyId);
    if (!preview.ok) throw new McpWriteError(preview.error);
    if (args.confirmer !== true) {
      return {
        ...groupedPublicPreview(preview.data.document),
        origine: preview.data.originNumber,
        lignes: preview.data.deltas.map((line) => ({
          key: line.key,
          dossier: line.reference,
          libelle: line.label,
          montant: line.amount,
        })),
      };
    }
    const created = await generateGroupedComplement(
      admin,
      owner.data.ownerId,
      factureId,
      actor,
      args.lignes,
      companyId
    );
    if (!created.ok) throw new McpWriteError(created.error);
    return {
      ok: true,
      ecrit: true,
      envoye: false,
      pro_forma: true,
      numero: created.data.number,
      origine: preview.data.originNumber,
      numero_mb3m: created.data.numeroMb3m,
      erreur_mb3m: created.data.erreurMb3m,
      total: created.data.document.total,
      paye: created.data.document.paid,
      reste: created.data.document.balance,
      imprime: false,
    };
  }
  if (action === "mb3m") {
    const factureId = await groupedInvoiceTarget(admin, owner.data.ownerId, args.facture_id, args.numero);
    if (args.confirmer !== true) {
      const bookings = await orderedBookingIds(admin, factureId);
      if (!bookings.ok) throw new McpWriteError(bookings.error);
      const preview = await previewCompanyInvoice(admin, companyId, bookings.data);
      if (!preview.ok) throw new McpWriteError(preview.error);
      const caution = await groupedMb3mCaution(admin, factureId);
      return {
        ...groupedPublicPreview(preview.data.document),
        mb3m: false,
        message: `Aperçu. MB3M n’est pas appelé. confirmer true crée la pro forma sans refaire le PDF.${caution}`,
      };
    }
    let pushed;
    try {
      pushed = await pushCompanyInvoiceToMb3m(admin, companyId, factureId, actor, {
        acceptDropped: args.accepter_lignes === true,
      });
    } catch (error) {
      if (!(error instanceof Mb3mSendBlocked)) throw error;
      return {
        ok: false,
        ecrit: false,
        envoye: false,
        pro_forma: true,
        imprime: false,
        confirmation_requise: error.check.confirmation,
        bloque: error.check.bloque,
        message: error.message,
        lignes_non_envoyees: error.check.lignes,
        total_crm: error.check.totalCrm,
        total_envoye: error.check.totalEnvoye,
        ecart: error.check.ecart,
      };
    }
    if (!pushed.ok) throw new McpWriteError(pushed.error);
    return {
      ok: true,
      ecrit: true,
      envoye: false,
      pro_forma: true,
      imprime: false,
      numero: pushed.data.number,
      numero_mb3m: pushed.data.numero,
      erreur_mb3m: pushed.data.erreur,
      avertissement: pushed.data.avertissement,
      statut: pushed.data.statut,
      remplacee: pushed.data.remplacee,
      lignes: pushed.data.lignes,
    };
  }
  if (action !== "generer") {
    const factureId = (args.facture_id || "").trim();
    if (!isUuid(factureId)) throw new McpWriteError("facture_id est l’identifiant de la facture société.");
    if (args.confirmer !== true) {
      const caution = action === "retirer" ? await groupedMb3mCaution(admin, factureId) : "";
      return {
        apercu: true,
        ecrit: false,
        envoye: false,
        pro_forma: true,
        action,
        message:
          action === "retirer"
            ? `Le retrait masque les justificatifs. Le fichier reste, on peut restaurer.${caution}`
            : "La restauration remet les justificatifs, toujours masqués. Aucun message.",
      };
    }
    const result =
      action === "retirer"
        ? await removeCompanyInvoice(admin, companyId, factureId, actor)
        : await restoreCompanyInvoice(admin, companyId, factureId, actor);
    if (!result.ok) throw new McpWriteError(result.error);
    return { ok: true, ecrit: true, envoye: false, pro_forma: true, numero: result.data.number };
  }
  const existingId = (args.facture_id || "").trim();
  if (existingId && isUuid(existingId)) {
    const snap = await readInvoiceSnapshot(admin, existingId);
    if (snap.complementOf) {
      if (args.confirmer !== true) {
        const head = await readGroupedHead(admin, existingId);
        if (!head.ok) throw new McpWriteError(head.error);
        return {
          apercu: true,
          ecrit: false,
          envoye: false,
          pro_forma: true,
          numero: head.data.number,
          complement_de: snap.complementOf,
          message: "Aperçu. confirmer true régénère ce complément, garde son numéro et remplace sa pro forma MB3M si elle n’est pas imprimée.",
        };
      }
      const created = await regenerateGroupedComplement(admin, owner.data.ownerId, existingId, actor, companyId);
      if (!created.ok) throw new McpWriteError(created.error);
      return {
        ok: true,
        ecrit: true,
        envoye: false,
        pro_forma: true,
        numero: created.data.number,
        numero_mb3m: created.data.numeroMb3m,
        erreur_mb3m: created.data.erreurMb3m,
        total: created.data.document.total,
        imprime: false,
      };
    }
  }
  const tokens = (args.dossiers || []).map((value) => value.trim()).filter(Boolean);
  const ids: string[] = [];
  for (const token of tokens) {
    if (isUuid(token)) {
      ids.push(token);
      continue;
    }
    const found = await admin.from("crm_bookings").select("id").eq("reference", token).maybeSingle();
    const row = found.data as { id: string } | null;
    if (found.error || !row) throw new McpWriteError(`Dossier ${token} introuvable.`);
    ids.push(row.id);
  }
  if (!ids.length) {
    const desk = await loadCompanyInvoiceDesk(admin, companyId);
    if (!desk.ok) throw new McpWriteError(desk.error);
    return {
      apercu: true,
      ecrit: false,
      envoye: false,
      societe: desk.data.payeur.label,
      encours: desk.data.encours,
      reste: desk.data.payeur.reste,
      dossiers: desk.data.payeur.dossiers.map((row) => ({
        id: row.id,
        reference: row.reference,
        titre: row.title,
        compte: row.compte,
        montant: row.montant,
      })),
      message: "Cochez au moins deux dossiers. Sans confirmer, rien n’est écrit.",
    };
  }
  const preview = await previewCompanyInvoice(admin, companyId, ids);
  if (!preview.ok) throw new McpWriteError(preview.error);
  if (args.confirmer !== true) return groupedPublicPreview(preview.data.document);
  const created = await generateCompanyInvoice(admin, companyId, ids, actor, args.facture_id);
  if (!created.ok) throw new McpWriteError(created.error);
  return {
    ok: true,
    ecrit: true,
    envoye: false,
    pro_forma: true,
    numero: created.data.number,
    numero_mb3m: created.data.numeroMb3m,
    erreur_mb3m: created.data.erreurMb3m,
    avertissement: created.data.avertissementMb3m,
    fichier: created.data.fichier,
    total: created.data.document.total,
    paye: created.data.document.paid,
    reste: created.data.document.balance,
    dossiers: created.data.document.sections.map((section) => section.reference),
    imprime: false,
  };
}

type SnapshotLine = ComplementBilledLine & { transactionId: string };

function snapshotFromDocument(document: GroupedInvoiceDocument, lines: ComplementDeltaLine[] | null): SnapshotLine[] {
  if (lines?.length) {
    return lines.map((line) => ({
      bookingId: line.bookingId,
      reference: line.reference,
      transactionId: line.transactionId,
      label: line.label,
      amount: line.amount,
    }));
  }
  return document.sections.flatMap((section) =>
    section.lines.map((line) => ({
      bookingId: section.bookingId,
      reference: section.reference,
      transactionId: "",
      label: line.label,
      amount: line.amount,
    }))
  );
}

async function writeInvoiceSnapshot(
  admin: SupabaseClient,
  invoiceId: string,
  snapshot: { complementOf?: string | null; lines: SnapshotLine[] }
) {
  const links = await admin.from("crm_grouped_invoice_bookings").select("document_id").eq("grouped_invoice_id", invoiceId);
  if (links.error) return;
  for (const link of (links.data || []) as { document_id: string | null }[]) {
    if (!link.document_id) continue;
    const current = await admin.from("crm_booking_documents").select("extracted").eq("id", link.document_id).maybeSingle();
    const extracted = withoutPieceArchive((current.data as { extracted?: unknown } | null)?.extracted) || {};
    extracted.facture_groupee_id = invoiceId;
    extracted.facture_lignes = snapshot.lines;
    if (snapshot.complementOf) extracted.complement_de = snapshot.complementOf;
    await admin.from("crm_booking_documents").update({ extracted }).eq("id", link.document_id);
  }
}

async function readInvoiceSnapshot(admin: SupabaseClient, invoiceId: string): Promise<{
  complementOf: string | null;
  lines: ComplementBilledLine[];
}> {
  const links = await admin.from("crm_grouped_invoice_bookings").select("document_id").eq("grouped_invoice_id", invoiceId);
  const documentId = ((links.data || []) as { document_id: string | null }[]).find((row) => row.document_id)?.document_id;
  if (!documentId) return { complementOf: null, lines: [] };
  const current = await admin.from("crm_booking_documents").select("extracted").eq("id", documentId).maybeSingle();
  const extracted = (current.data as { extracted?: Record<string, unknown> } | null)?.extracted || {};
  const raw = Array.isArray(extracted.facture_lignes) ? extracted.facture_lignes : [];
  const lines = raw.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as { bookingId?: unknown; label?: unknown; amount?: unknown; transactionId?: unknown; reference?: unknown };
    const bookingId = typeof item.bookingId === "string" ? item.bookingId : "";
    const label = typeof item.label === "string" ? item.label : "";
    const amount = Number(item.amount);
    if (!bookingId || !label || !Number.isFinite(amount)) return [];
    return [{
      bookingId,
      reference: typeof item.reference === "string" ? item.reference : undefined,
      transactionId: typeof item.transactionId === "string" ? item.transactionId : null,
      label,
      amount,
    }];
  });
  return {
    complementOf: typeof extracted.complement_de === "string" ? extracted.complement_de : null,
    lines,
  };
}

async function activeComplementSnapshots(
  admin: SupabaseClient,
  originNumber: string,
  bookingIds: string[],
  exceptInvoiceId?: string | null
) {
  const links = bookingIds.length
    ? await admin.from("crm_grouped_invoice_bookings").select("grouped_invoice_id, booking_id").in("booking_id", bookingIds)
    : { data: [], error: null };
  const invoiceIds = [...new Set(((links.data || []) as { grouped_invoice_id: string }[]).map((row) => row.grouped_invoice_id))];
  if (!invoiceIds.length) return [] as ComplementBilledLine[];
  const invoices = await admin.from("crm_grouped_invoices").select("id, number, removed_at").in("id", invoiceIds);
  const lines: ComplementBilledLine[] = [];
  for (const row of (invoices.data || []) as { id: string; removed_at: string | null }[]) {
    if (row.removed_at || row.id === exceptInvoiceId) continue;
    const snap = await readInvoiceSnapshot(admin, row.id);
    if (snap.complementOf === originNumber) lines.push(...snap.lines);
  }
  return lines;
}

export async function previewGroupedComplement(
  admin: SupabaseClient,
  customerId: string,
  originInvoiceId: string,
  edits?: { key?: string; libelle?: string }[] | null,
  companyId?: string | null,
  exceptInvoiceId?: string | null
): Promise<
  GroupedResult<{
    document: GroupedInvoiceDocument;
    sections: GroupedSectionInput[];
    deltas: ComplementDeltaLine[];
    originNumber: string;
    bookingIds: string[];
    payerKind: "company" | "personal";
    companyId: string | null;
    sharedCompanyId: string | null;
    dueDays: number | null;
    wire: InvoiceWire | null;
    outsideEu: boolean;
  }>
> {
  if (!isUuid(originInvoiceId)) return fail(400, "Facture introuvable.");
  const head = await readGroupedHead(admin, originInvoiceId);
  if (!head.ok) return head;
  if (!(await groupedInvoiceVisible(admin, customerId, head.data, companyId))) return fail(404, "Facture introuvable.");
  if (head.data.removed_at) return fail(400, "Cette pro forma est retirée.");
  const originSnap = await readInvoiceSnapshot(admin, originInvoiceId);
  if (originSnap.complementOf) return fail(400, "Le complément se fait depuis la facture d’origine.");
  const linked = await admin.from("crm_grouped_invoice_bookings").select("booking_id").eq("grouped_invoice_id", originInvoiceId);
  if (linked.error) return fail(400, asError(linked.error, "Les dossiers de la facture ne sont pas lisibles."));
  const bookingIds = ((linked.data || []) as { booking_id: string }[]).map((row) => row.booking_id).filter(Boolean);
  if (!bookingIds.length) return fail(400, "Cette facture n’a plus de dossier.");
  const loaded = await selectBookingRows(admin, (columns) => admin.from("crm_bookings").select(columns).in("id", bookingIds));
  if (loaded.error) return fail(400, "Les dossiers ne sont pas lisibles.");
  const bookings = (loaded.data || []) as BookingRow[];
  const origin = await admin
    .from("crm_grouped_invoices")
    .select("id, number, total_amount, created_at, customer_id, payer_kind, billing_company_id, company_id")
    .eq("id", originInvoiceId)
    .maybeSingle();
  if (origin.error || !origin.data) return fail(404, "Facture introuvable.");
  const originRow = origin.data as {
    number: string;
    total_amount: number | string;
    created_at: string;
    customer_id: string;
    payer_kind: string;
    billing_company_id: string | null;
    company_id?: string | null;
  };
  const [debitsRes, travelersRes] = await Promise.all([
    admin
      .from("crm_transactions")
      .select("id, booking_id, direction, kind, status, currency, amount, label, external_id, created_at, updated_at")
      .in("booking_id", bookingIds)
      .eq("direction", "debit")
      .eq("status", "posted"),
    admin.from("crm_booking_travelers").select("booking_id, first_name, last_name").in("booking_id", bookingIds),
  ]);
  if (debitsRes.error) return fail(400, asError(debitsRes.error, "Les lignes de vente ne sont pas lisibles."));
  const refs = new Map(bookings.map((row) => [row.id, row.reference]));
  const current: ComplementLedgerLine[] = ((debitsRes.data || []) as {
    id: string;
    booking_id: string;
    amount: number | string;
    label: string | null;
    created_at: string;
    updated_at?: string | null;
    currency?: string | null;
  }[])
    .filter((row) => ((row.currency || "EUR").trim().toUpperCase() || "EUR") === "EUR")
    .map((row) => ({
      bookingId: row.booking_id,
      reference: refs.get(row.booking_id) || "",
      transactionId: row.id,
      label: (row.label || "").trim() || "Prestation",
      amount: Number(row.amount) || 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at || row.created_at,
    }));
  const later = await activeComplementSnapshots(admin, originRow.number, bookingIds, exceptInvoiceId);
  const billed = [...originSnap.lines, ...later];
  const deltas = applyComplementLabels(
    complementDeltaLines({
      current,
      billed: billed.length ? billed : null,
      invoiceCreatedAt: originRow.created_at,
      invoiceTotal: Number(originRow.total_amount) || 0,
    }),
    edits
  );
  if (!deltas.length) return fail(400, "Aucune ligne nouvelle ou augmentée depuis cette facture.");
  const travelersOf = new Map<string, string[]>();
  for (const row of (travelersRes.data || []) as TravelerRow[]) {
    const name = travelerName(row);
    if (!name) continue;
    const list = travelersOf.get(row.booking_id) || [];
    list.push(name);
    travelersOf.set(row.booking_id, list);
  }
  const meta = new Map(
    bookings.map((booking) => [
      booking.id,
      {
        destination: (booking.title || "").trim() || (booking.destination || "").trim() || booking.reference,
        dates: datesOf(booking),
        travelers: travelersOf.get(booking.id) || [],
        commission: booking.agency_commission === true,
      },
    ])
  );
  const sections = complementSections(deltas, meta);
  const base = await previewGroupedInvoice(admin, customerId, bookingIds, new Date(), companyId || originRow.company_id);
  if (!base.ok) return base;
  const settings = { dueDays: base.data.dueDays, wire: base.data.wire };
  const document = groupedInvoiceDocument({
    number: "",
    billTo: base.data.document.billTo,
    payerLabel: base.data.document.payerLabel,
    sections,
    now: new Date(),
    dueDays: settings.dueDays,
    wire: settings.wire,
    outsideEu: base.data.outsideEu,
    walletCredits: [],
    schedulePayments: [],
    complementOf: complementReferenceNote(originRow.number),
  });
  return {
    ok: true,
    data: {
      document,
      sections,
      deltas,
      originNumber: originRow.number,
      bookingIds: [...new Set(deltas.map((line) => line.bookingId))],
      payerKind: base.data.payerKind,
      companyId: base.data.companyId,
      sharedCompanyId: base.data.sharedCompanyId,
      dueDays: base.data.dueDays,
      wire: base.data.wire,
      outsideEu: base.data.outsideEu,
    },
  };
}

export async function generateGroupedComplement(
  admin: SupabaseClient,
  customerId: string,
  originInvoiceId: string,
  actor: GroupedActor,
  edits?: { key?: string; libelle?: string }[] | null,
  companyId?: string | null
): Promise<
  GroupedResult<{
    id: string;
    number: string;
    fichier: string;
    document: GroupedInvoiceDocument;
    numeroMb3m: string | null;
    erreurMb3m: string | null;
    avertissementMb3m: string | null;
  }>
> {
  const preview = await previewGroupedComplement(admin, customerId, originInvoiceId, edits, companyId);
  if (!preview.ok) return preview;
  const now = new Date();
  const id = randomUUID();
  let number = "";
  try {
    number = nextGroupedNumber(await existingNumbers(admin, now.getFullYear()), now.getFullYear());
  } catch (error) {
    return fail(400, error instanceof Error ? error.message : GROUPED_INVOICE_SETUP);
  }
  const storagePath = `customers/${customerId}/factures-groupees/${id}.pdf`;
  const document = groupedInvoiceDocument({
    number,
    billTo: preview.data.document.billTo,
    payerLabel: preview.data.document.payerLabel,
    sections: preview.data.sections,
    now,
    dueDays: preview.data.dueDays,
    wire: preview.data.wire,
    outsideEu: preview.data.outsideEu,
    walletCredits: [],
    schedulePayments: [],
    complementOf: complementReferenceNote(preview.data.originNumber),
  });
  const pdf = await renderGroupedInvoicePdf(document);
  const bytes = Buffer.from(pdf);
  try {
    await uploadCrmFile(storagePath, bytes, "application/pdf", { upsert: true });
  } catch {
    return fail(400, "Le PDF n’a pas été enregistré.");
  }
  const payload = {
    customer_id: customerId,
    payer_kind: preview.data.payerKind,
    billing_company_id: preview.data.companyId,
    company_id: preview.data.sharedCompanyId,
    number,
    storage_path: storagePath,
    content_sha256: sha256(bytes),
    total_amount: document.total,
    paid_amount: 0,
    balance_amount: document.balance,
    currency: "EUR",
    removed_at: null,
    updated_at: now.toISOString(),
  };
  const inserted = await writeGroupedPayload(admin, "insert", id, {
    id,
    ...payload,
    created_by: actor.staffId,
    created_at: now.toISOString(),
  });
  if (inserted.error) return fail(400, asError(inserted.error, "La facture complémentaire n’a pas été enregistrée."));
  const attached = await attachDocuments(admin, id, preview.data.bookingIds, document.filename, storagePath);
  if (!attached.ok) {
    await admin.from("crm_grouped_invoices").update({ removed_at: now.toISOString() }).eq("id", id);
    return fail(400, attached.error);
  }
  await writeInvoiceSnapshot(admin, id, {
    complementOf: preview.data.originNumber,
    lines: snapshotFromDocument(document, preview.data.deltas),
  });
  let originCustomerUid: string | null = null;
  try {
    originCustomerUid = (await readGroupedMb3m(admin, originInvoiceId)).customerUid;
  } catch {
    originCustomerUid = null;
  }
  let mb3m: Mb3mSync;
  try {
    mb3m = await syncGroupedMb3m({
      customerId,
      invoiceId: id,
      number,
      bookingIds: preview.data.bookingIds,
      previous: { pieceNumber: null, folderId: null, customerUid: originCustomerUid },
      complement: true,
      complementLines: preview.data.deltas.map((line) => ({
        bookingId: line.bookingId,
        transactionId: line.transactionId,
        label: line.label,
        amount: line.amount,
      })),
    });
  } catch (error) {
    if (!(error instanceof Mb3mSendBlocked)) throw error;
    mb3m = {
      numero: null,
      erreur: error.message,
      avertissement: null,
      enregistre: false,
      remplacee: false,
      lignes: [],
    };
  }
  await recordAgencyJournal({
    staffId: actor.staffId,
    action: "create",
    entityType: companyId ? "finance" : "client",
    entityId: companyId || customerId,
    summary: `Facture complémentaire ${number} de ${preview.data.originNumber} préparée par ${actor.name}.`.slice(0, 500),
    path: companyId ? `/admin/societes/${companyId}` : `/admin/clients/${customerId}`,
    diff: { numero: number, origine: preview.data.originNumber, envoye: false, imprime: false },
  });
  return {
    ok: true,
    data: {
      id,
      number,
      fichier: `/api/files?path=${encodeURIComponent(storagePath)}`,
      document,
      numeroMb3m: mb3m.numero,
      erreurMb3m: mb3m.erreur,
      avertissementMb3m: mb3m.avertissement,
    },
  };
}

function overlayComplementLabels(
  deltas: ComplementDeltaLine[],
  snapshot: ComplementBilledLine[]
): ComplementDeltaLine[] {
  const kept = new Map(
    snapshot.flatMap((line) => {
      const id = (line.transactionId || "").trim();
      return id && line.label ? [[id, line.label] as const] : [];
    })
  );
  return deltas.map((line) => {
    const previous = kept.get(line.transactionId);
    if (!previous || previous === line.label) return line;
    if (/^Dépense · /.test(previous) && /^Dépense · /.test(line.label)) return line;
    return { ...line, label: previous };
  });
}

/** Refait le PDF et la pro forma MB3M d’un complément. L’origine et son numéro restent. */
export async function regenerateGroupedComplement(
  admin: SupabaseClient,
  customerId: string,
  complementInvoiceId: string,
  actor: GroupedActor,
  companyId?: string | null
): Promise<
  GroupedResult<{
    id: string;
    number: string;
    fichier: string;
    document: GroupedInvoiceDocument;
    numeroMb3m: string | null;
    erreurMb3m: string | null;
    avertissementMb3m: string | null;
  }>
> {
  if (!isUuid(complementInvoiceId)) return fail(400, "Facture introuvable.");
  const head = await readGroupedHead(admin, complementInvoiceId);
  if (!head.ok) return head;
  if (!(await groupedInvoiceVisible(admin, customerId, head.data, companyId))) return fail(404, "Facture introuvable.");
  if (head.data.removed_at) return fail(400, "Cette pro forma est retirée.");
  const snap = await readInvoiceSnapshot(admin, complementInvoiceId);
  if (!snap.complementOf) return fail(400, "Cette facture n’est pas un complément.");
  const origin = await admin.from("crm_grouped_invoices").select("id").eq("number", snap.complementOf).maybeSingle();
  const originId = ((origin.data as { id?: string } | null)?.id || "").trim();
  if (!originId) return fail(400, "La facture d’origine est introuvable.");
  const preview = await previewGroupedComplement(admin, customerId, originId, null, companyId, complementInvoiceId);
  if (!preview.ok) return preview;
  const deltas = overlayComplementLabels(preview.data.deltas, snap.lines);
  const sections = complementSections(
    deltas,
    new Map(
      preview.data.sections.map((section) => [
        section.bookingId,
        {
          destination: section.destination,
          dates: section.dates,
          travelers: section.travelers,
          commission: section.commission,
        },
      ])
    )
  );
  const now = new Date();
  const document = groupedInvoiceDocument({
    number: head.data.number,
    billTo: preview.data.document.billTo,
    payerLabel: preview.data.document.payerLabel,
    sections,
    now,
    dueDays: preview.data.dueDays,
    wire: preview.data.wire,
    outsideEu: preview.data.outsideEu,
    walletCredits: [],
    schedulePayments: [],
    complementOf: complementReferenceNote(preview.data.originNumber),
  });
  const pdf = await renderGroupedInvoicePdf(document);
  const bytes = Buffer.from(pdf);
  const storagePath = head.data.storage_path || `customers/${customerId}/factures-groupees/${complementInvoiceId}.pdf`;
  try {
    await uploadCrmFile(storagePath, bytes, "application/pdf", { upsert: true });
  } catch {
    return fail(400, "Le PDF n’a pas été enregistré.");
  }
  const guarded = await guardGroupedMb3m(admin, complementInvoiceId);
  if (!guarded.ok) return guarded;
  const updated = await writeGroupedPayload(admin, "update", complementInvoiceId, {
    customer_id: head.data.customer_id,
    payer_kind: preview.data.payerKind,
    billing_company_id: preview.data.companyId,
    company_id: preview.data.sharedCompanyId,
    number: head.data.number,
    storage_path: storagePath,
    content_sha256: sha256(bytes),
    total_amount: document.total,
    paid_amount: 0,
    balance_amount: document.balance,
    currency: "EUR",
    removed_at: null,
    updated_at: now.toISOString(),
  });
  if (updated.error) return fail(400, asError(updated.error, "La facture complémentaire n’a pas été mise à jour."));
  const syncedDocs = await syncDocuments(admin, complementInvoiceId, preview.data.bookingIds, document.filename, storagePath);
  if (!syncedDocs.ok) return fail(400, syncedDocs.error);
  await writeInvoiceSnapshot(admin, complementInvoiceId, {
    complementOf: preview.data.originNumber,
    lines: snapshotFromDocument(document, deltas),
  });
  let mb3m: Mb3mSync;
  try {
    mb3m = await syncGroupedMb3m({
      customerId,
      invoiceId: complementInvoiceId,
      number: head.data.number,
      bookingIds: preview.data.bookingIds,
      previous: {
        ...guarded.data,
        customerUid: guarded.data.customerUid || (await originMb3mCustomerUid(admin, preview.data.originNumber)),
      },
      complement: true,
      complementLines: deltas.map((line) => ({
        bookingId: line.bookingId,
        transactionId: line.transactionId,
        label: line.label,
        amount: line.amount,
      })),
    });
  } catch (error) {
    if (!(error instanceof Mb3mSendBlocked)) throw error;
    mb3m = {
      numero: guarded.data.pieceNumber,
      erreur: error.message,
      avertissement: null,
      enregistre: false,
      remplacee: false,
      lignes: [],
    };
  }
  await recordAgencyJournal({
    staffId: actor.staffId,
    action: "update",
    entityType: companyId ? "finance" : "client",
    entityId: companyId || customerId,
    summary: `Facture complémentaire ${head.data.number} régénérée par ${actor.name}. L’origine ${preview.data.originNumber} reste.`.slice(0, 500),
    path: companyId ? `/admin/societes/${companyId}` : `/admin/clients/${customerId}`,
    diff: { numero: head.data.number, origine: preview.data.originNumber, envoye: false, imprime: false },
  });
  return {
    ok: true,
    data: {
      id: complementInvoiceId,
      number: head.data.number,
      fichier: `/api/files?path=${encodeURIComponent(storagePath)}`,
      document,
      numeroMb3m: mb3m.numero,
      erreurMb3m: mb3m.erreur,
      avertissementMb3m: mb3m.avertissement,
    },
  };
}

export function groupedPublicPreview(document: GroupedInvoiceDocument) {
  return {
    apercu: true,
    ecrit: false,
    envoye: false,
    pro_forma: true,
    numero: document.number || null,
    complement_de: document.complementOf,
    payeur: document.payerLabel,
    sections: document.sections.map((section) => ({
      reference: section.reference,
      destination: section.destination,
      dates: section.dates,
      voyageurs: section.travelers,
      commission: section.commission,
      lignes: section.lines.map((line) => ({ libelle: line.label, montant: line.amount })),
      sous_total: section.subtotal,
      paye: section.paid,
      reste: section.balance,
    })),
    total: document.total,
    paye: document.paid,
    reste: document.balance,
    compte: document.walletPayments.map((row) => ({ libelle: row.label, montant: row.amount })),
    echeancier: (document.schedulePayments || []).map((row) => ({ libelle: row.label, montant: row.amount })),
    message: document.complementOf
      ? `${document.complementOf}. Seules les lignes ajoutées ou augmentées. Les paiements déjà imputés ne sont pas repris. Le PDF reste masqué. Aucun e-mail, aucun WhatsApp. Rien n’est imprimé.`
      : "Pro forma. Le PDF reste masqué sur chaque dossier. À la confirmation, une seule pièce pro forma MB3M est créée au nom du payeur. Aucun e-mail, aucun WhatsApp. Rien n’est imprimé.",
  };
}
