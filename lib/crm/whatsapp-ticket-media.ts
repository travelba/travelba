import type { SupabaseClient } from "@supabase/supabase-js";
import { ticketDocumentId } from "./whatsapp-attachment";

type MediaRow = {
  media_path?: string | null;
  payload?: unknown;
};

/** Ancien envoi de billet : le PDF est dans payload.document_id, media_path était vide. */
export async function fillTicketMediaPaths<T extends MediaRow>(admin: SupabaseClient, rows: T[]): Promise<T[]> {
  const missing = rows.filter((row) => !row.media_path && ticketDocumentId(row.payload));
  if (!missing.length) return rows;
  const ids = [...new Set(missing.map((row) => ticketDocumentId(row.payload)).filter((id): id is string => Boolean(id)))];
  const { data } = await admin.from("crm_booking_documents").select("id, storage_path, file_name").in("id", ids);
  const byId = new Map(
    ((data || []) as { id: string; storage_path?: string | null; file_name?: string | null }[]).map((row) => [row.id, row])
  );
  return rows.map((row) => {
    if (row.media_path) return row;
    const documentId = ticketDocumentId(row.payload);
    const doc = documentId ? byId.get(documentId) : null;
    const path = (doc?.storage_path || "").trim();
    if (!path) return row;
    return { ...row, media_path: path };
  });
}
