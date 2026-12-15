import type { SupabaseClient } from "@supabase/supabase-js";
import { familyCustomerIds } from "@/lib/crm/family-vault";
import { pieceFin } from "@/lib/crm/fiche-vers-accompagnant";
import { McpReadError } from "@/lib/crm/mcp-passport";
import { createServiceClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDENTITY = ["passport", "id_card"] as const;

type DocRow = {
  id: string;
  customer_id?: string | null;
  companion_id: string | null;
  doc_type: string | null;
  number: string | null;
  issuing_country: string | null;
  issued_on: string | null;
  expires_on: string | null;
  storage_path: string | null;
};

type CompanionRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
};

function day(value: string | null) {
  const trimmed = (value || "").trim();
  return trimmed ? trimmed.slice(0, 10) : null;
}

function typeLabel(value: string | null) {
  return value === "id_card" ? "carte_identite" : "passeport";
}

/**
 * Liste les pièces d’identité de la fiche et de ses accompagnants.
 * document_id sert à supprimer_piece_client. Le numéro complet n’est pas renvoyé.
 */
export async function lirePiecesClient(input: Record<string, unknown>, admin?: SupabaseClient) {
  const clientId = typeof input.client_id === "string" ? input.client_id.trim() : "";
  if (!UUID.test(clientId)) throw new McpReadError("Client invalide.");
  const db = admin || createServiceClient();
  const { data: customer, error: customerError } = await db
    .from("crm_customers")
    .select("id, first_name, last_name")
    .eq("id", clientId)
    .maybeSingle();
  if (customerError || !customer) throw new McpReadError("Client introuvable.");
  const holder = customer as { id: string; first_name: string | null; last_name: string | null };
  const familyIds = await familyCustomerIds(db, clientId);
  const [{ data: docs, error: docError }, { data: companions, error: companionError }, { data: people }] = await Promise.all([
    db
      .from("crm_travel_documents")
      .select("id, companion_id, doc_type, number, issuing_country, issued_on, expires_on, storage_path, customer_id")
      .in("customer_id", familyIds)
      .in("doc_type", [...IDENTITY]),
    db.from("crm_travel_companions").select("id, first_name, last_name").in("customer_id", familyIds),
    db.from("crm_customers").select("id, first_name, last_name").in("id", familyIds),
  ]);
  if (docError || companionError) throw new McpReadError("Lecture impossible.");
  const byCompanion = new Map(((companions || []) as CompanionRow[]).map((row) => [row.id, row]));
  const byCustomer = new Map(
    ((people || []) as { id: string; first_name: string | null; last_name: string | null }[]).map((row) => [row.id, row])
  );
  const pieces = ((docs || []) as DocRow[])
    .map((doc) => {
      const companion = doc.companion_id ? byCompanion.get(doc.companion_id) : null;
      const person = companion || (doc.customer_id ? byCustomer.get(doc.customer_id) : null) || holder;
      return {
        document_id: doc.id,
        compagnon_id: doc.companion_id,
        titulaire: !doc.companion_id && doc.customer_id === clientId,
        prenom: person?.first_name || null,
        nom: person?.last_name || null,
        type: typeLabel(doc.doc_type),
        pays: (doc.issuing_country || "").trim() || null,
        fin: pieceFin(doc.number),
        expire_le: day(doc.expires_on),
        delivrance: day(doc.issued_on),
        a_un_scan: Boolean(doc.storage_path),
      };
    })
    .sort((a, b) => Number(b.titulaire) - Number(a.titulaire) || a.type.localeCompare(b.type) || a.document_id.localeCompare(b.document_id));
  return { client_id: clientId, pieces };
}
