import { searchPattern } from "@/lib/crm/admin-list";
import { formatDateFr } from "@/lib/crm/dates";
import { isUuid } from "@/lib/crm/ids";
import { staffStayLabel } from "@/lib/crm/staff-stay";

export const HOTEL_DOSSIER_SEARCH_LIMIT = 20;

export type HotelDossierSearchRow = {
  id: string;
  reference: string;
  title: string | null;
  destination: string | null;
  start_date: string | null;
  status: string | null;
  visible_to_client: boolean | null;
  archived_at: string | null;
  customer_id: string;
  customer_name?: string | null;
};

export function hotelDossierSearchQuery(raw: string) {
  return (raw || "").replace(/\s+/g, " ").trim().slice(0, 60);
}

export function hotelDossierSearchPattern(raw: string) {
  return searchPattern(hotelDossierSearchQuery(raw));
}

/** Archivé ou annulé : hors liste. Les dossiers Non visible restent, c’est là que la proposition se pose. */
export function hotelDossierIsPickable(row: Pick<HotelDossierSearchRow, "archived_at" | "status" | "visible_to_client">) {
  if (row.archived_at) return false;
  const status = (row.status || "").trim().toLowerCase();
  if (status === "cancelled" || status === "canceled" || status === "annule" || status === "annulé") return false;
  return true;
}

export function hotelDossierPickLabel(row: HotelDossierSearchRow) {
  const place = (row.title || row.destination || "Voyage").trim() || "Voyage";
  const when = row.start_date ? formatDateFr(row.start_date) : "";
  const who = (row.customer_name || "").replace(/\s+/g, " ").trim();
  return [row.reference, who, place, when, staffStayLabel(row)].filter(Boolean).join(" · ");
}

export function hotelDossierSearchIds(ids: string[]) {
  return ids.filter((id) => isUuid(id)).slice(0, 40);
}
