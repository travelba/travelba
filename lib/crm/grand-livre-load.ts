import { filesForLedgerTransaction, looseInvoiceFiles, type LedgerDocument, type LedgerItemLink, type LedgerPieceLink } from "@/lib/crm/ledger-files";
import { CUSTOMER_NAME_SELECT, CUSTOMER_PICK_SELECT, type CustomerNameRow, type PickableCustomer } from "@/lib/crm/customer-search";
import type { FilePreviewModel } from "@/lib/crm/preview-files";
import type { CrmBillingCompany, CrmTransaction } from "@/lib/crm/types";
import type { SupabaseClient } from "@supabase/supabase-js";

export type GrandLivreCompany = Pick<CrmBillingCompany, "id" | "customer_id" | "company_name" | "funding" | "sort_order">;

export type GrandLivreBooking = {
  id: string;
  reference: string;
  label: string;
};

export type GrandLivreData = {
  credits: CrmTransaction[];
  debits: CrmTransaction[];
  names: CustomerNameRow[];
  companies: GrandLivreCompany[];
  payer: PickableCustomer | null;
  booking: GrandLivreBooking | null;
  files: Record<string, FilePreviewModel[]>;
  looseFiles: FilePreviewModel[];
};

const COMPANY_SELECT = "id, customer_id, company_name, funding, sort_order";

/**
 * Même lecture que Argent › Grand livre.
 * Sans dossier : encaissements (virement et carte) et dépenses postées, comme la page.
 * Avec dossier : toutes les écritures de ce dossier, débits et crédits, quelle que soit la source.
 */
export async function loadGrandLivre(
  supabase: SupabaseClient,
  options?: { bookingId?: string }
): Promise<GrandLivreData> {
  const bookingId = (options?.bookingId || "").trim();
  const booking = bookingId ? await loadBooking(supabase, bookingId) : null;
  const creditsQuery = supabase.from("crm_transactions").select("*").eq("direction", "credit").order("occurred_on", { ascending: false });
  const debitsQuery = supabase.from("crm_transactions").select("*").eq("direction", "debit").order("occurred_on", { ascending: false });
  const scopedCredits = booking ? creditsQuery.eq("booking_id", booking.id).limit(100) : creditsQuery.in("kind", ["transfer", "card_payment"]).limit(200);
  const scopedDebits = booking
    ? debitsQuery.eq("booking_id", booking.id).limit(100)
    : debitsQuery.eq("status", "posted").limit(80);
  const companyIds = booking ? [booking.customer_id, booking.billing_customer_id].filter(Boolean) : [];
  const companiesQuery = booking
    ? supabase.from("crm_billing_companies").select(COMPANY_SELECT).in("customer_id", companyIds.length ? companyIds : ["00000000-0000-0000-0000-000000000000"])
    : supabase.from("crm_billing_companies").select(COMPANY_SELECT);

  const [{ data: transactions }, { data: expenses }, { data: billingCompanies }] = await Promise.all([
    scopedCredits,
    scopedDebits,
    companiesQuery,
  ]);
  const credits = (transactions || []) as CrmTransaction[];
  const debits = (expenses || []) as CrmTransaction[];
  const customerIds = [
    ...new Set(
      [...credits, ...debits]
        .map((row) => row.customer_id)
        .concat(booking?.billing_customer_id || "", booking?.customer_id || "")
        .filter(Boolean)
    ),
  ];
  const payerId = booking?.billing_customer_id || booking?.customer_id || "";
  const [customers, payer, documents, items, pieces] = await Promise.all([
    customerIds.length
      ? supabase.from("crm_customers").select(CUSTOMER_NAME_SELECT).in("id", customerIds)
      : Promise.resolve({ data: [] as CustomerNameRow[] }),
    payerId ? loadPayer(supabase, payerId) : Promise.resolve(null),
    booking ? loadDocuments(supabase, booking.id) : Promise.resolve([]),
    booking ? loadItems(supabase, booking.id) : Promise.resolve([]),
    booking ? loadPieces([...credits, ...debits].map((row) => row.id)) : Promise.resolve([]),
  ]);
  const names = (customers.data || []) as CustomerNameRow[];
  const files: Record<string, FilePreviewModel[]> = {};
  const used = new Set<string>();
  for (const row of [...credits, ...debits]) {
    const list = filesForLedgerTransaction({
      transactionId: row.id,
      externalId: row.external_id,
      receipt: {
        path: row.receipt_storage_path,
        fileName: row.receipt_file_name,
        mimeType: row.receipt_mime_type,
      },
      documents,
      items,
      pieces,
      reference: booking?.reference,
    });
    if (list.length) files[row.id] = list;
    for (const file of list) used.add(file.id);
  }
  const looseFiles = booking
    ? looseInvoiceFiles({ documents, usedIds: [...used], reference: booking.reference })
    : [];

  return {
    credits,
    debits,
    names,
    companies: (billingCompanies || []) as GrandLivreCompany[],
    payer,
    booking,
    files,
    looseFiles,
  };
}

async function loadBooking(supabase: SupabaseClient, bookingId: string): Promise<GrandLivreBooking & { customer_id: string; billing_customer_id: string | null } | null> {
  const { data } = await supabase
    .from("crm_bookings")
    .select("id, reference, title, destination, customer_id, billing_customer_id")
    .eq("id", bookingId)
    .maybeSingle();
  const row = data as {
    id: string;
    reference: string | null;
    title: string | null;
    destination: string | null;
    customer_id: string;
    billing_customer_id: string | null;
  } | null;
  if (!row) return null;
  return {
    id: row.id,
    reference: row.reference || "",
    label: [row.reference, row.title || row.destination || "Séjour"].filter(Boolean).join(" · "),
    customer_id: row.customer_id,
    billing_customer_id: row.billing_customer_id,
  };
}

async function loadDocuments(supabase: SupabaseClient, bookingId: string): Promise<LedgerDocument[]> {
  const { data } = await supabase
    .from("crm_booking_documents")
    .select("id, booking_item_id, kind, file_name, mime_type, storage_path")
    .eq("booking_id", bookingId);
  return (data || []) as LedgerDocument[];
}

async function loadItems(supabase: SupabaseClient, bookingId: string): Promise<LedgerItemLink[]> {
  const { data } = await supabase.from("crm_booking_items").select("id, source_document_id").eq("booking_id", bookingId);
  return (data || []) as LedgerItemLink[];
}

async function loadPieces(transactionIds: string[]): Promise<LedgerPieceLink[]> {
  const ids = [...new Set(transactionIds.filter(Boolean))];
  if (!ids.length) return [];
  try {
    const { mb3mPieceLinksFor } = await import("@/lib/crm/mb3m-invoice");
    const links = await mb3mPieceLinksFor(ids, { preview: true });
    return [...links.entries()].map(([id, link]) => ({
      transactionIds: [id],
      label: link.text,
      href: link.href,
    }));
  } catch (error) {
    console.error("[grand-livre]", error instanceof Error ? error.message : "facture");
    return [];
  }
}

async function loadPayer(supabase: SupabaseClient, customerId: string): Promise<PickableCustomer | null> {
  const { data } = await supabase.from("crm_customers").select(CUSTOMER_PICK_SELECT).eq("id", customerId).maybeSingle();
  return (data as PickableCustomer | null) || null;
}
