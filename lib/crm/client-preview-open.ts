import "server-only";

import { cache } from "react";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/lib/crm/auth";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { applyClientStayFace } from "@/lib/crm/client-stay-face";
import { loadClientCarnets } from "@/lib/crm/carnet-query";
import { clientBookingScope, clientTwinIds } from "@/lib/crm/company-peers";
import { clientHidesPrices, foreignPriceOwnerIds, stayHidesPrices } from "@/lib/crm/client-price-privacy";
import { hiddenPriceCustomerIds } from "@/lib/crm/client-price-privacy-load";
import {
  CLIENT_PREVIEW_JOURNAL_WINDOW_MS,
  CLIENT_PREVIEW_SUMMARY,
  clientPreviewAllowed,
  previewOpenShouldJournal,
  type PreviewActor,
} from "@/lib/crm/client-preview";
import { clientPreviewBasePath } from "@/lib/crm/client-preview-path";
import { isUuid } from "@/lib/crm/ids";
import { createServiceClient } from "@/lib/supabase/admin";
import type { CrmCustomer } from "@/lib/crm/types";

export type OpenedClientPreview = {
  customer: CrmCustomer;
  basePath: string;
  backHref: string;
};

/**
 * Ouvre l’aperçu pour un administrateur déjà connecté.
 * La session agence reste la session agence : aucun cookie client, aucun lien desk.
 */
export const openClientPreview = cache(async (customerId: string): Promise<OpenedClientPreview> => {
  const { staff } = await requireStaffPage();
  const actor: PreviewActor = { kind: "staff", role: staff.role };
  if (!isUuid(customerId) || !clientPreviewAllowed(actor)) notFound();

  const admin = createServiceClient();
  const { data } = await admin.from("crm_customers").select("*").eq("id", customerId).maybeSingle();
  const customer = (data as CrmCustomer | null) || null;
  if (!customer) notFound();

  const since = new Date(Date.now() - CLIENT_PREVIEW_JOURNAL_WINDOW_MS).toISOString();
  const recent = await admin
    .from("crm_agency_journal")
    .select("summary, occurred_at")
    .eq("staff_id", staff.id)
    .eq("entity_type", "client")
    .eq("entity_id", customer.id)
    .eq("action", "view")
    .gte("occurred_at", since)
    .limit(5);
  const rows = ((recent.data || []) as { summary?: string | null; occurred_at?: string | null }[]).map((row) => ({
    summary: row.summary,
    at: row.occurred_at,
  }));
  if (recent.error || previewOpenShouldJournal(rows)) {
    await recordAgencyJournal({
      staffId: staff.id,
      action: "view",
      entityType: "client",
      entityId: customer.id,
      summary: CLIENT_PREVIEW_SUMMARY,
      path: clientPreviewBasePath(customer.id),
      diff: { lecture_seule: true },
    });
  }

  return {
    customer,
    basePath: clientPreviewBasePath(customer.id),
    backHref: `/admin/clients/${customer.id}`,
  };
});

/** Même lecture que la liste de l’espace client : périmètre, jumeaux, cartes visibles, prix masqués. */
export async function loadPreviewCatalogue(customer: CrmCustomer) {
  const admin = createServiceClient();
  const [scope, twinIds] = await Promise.all([clientBookingScope(customer), clientTwinIds(customer.id)]);
  const { bookings, faces } = await loadClientCarnets(
    admin,
    customer.id,
    [...scope.ownerIds],
    customer.city,
    [...scope.travelerBookingIds]
  );
  const shown = bookings.map((booking) => applyClientStayFace(booking, faces[booking.id]));
  const viewerHides = clientHidesPrices(customer);
  const hiddenOwners = viewerHides
    ? new Set<string>()
    : await hiddenPriceCustomerIds(foreignPriceOwnerIds(customer.id, shown.map((row) => row.customer_id), twinIds));
  const hidesStay = (ownerId: string) => stayHidesPrices(customer, ownerId, hiddenOwners);
  return { shown, faces, viewerHides, hidesStay, scope };
}
