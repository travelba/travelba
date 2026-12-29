import type { SupabaseClient } from "@supabase/supabase-js";
import { twinIdsOf } from "./customer-twins";
import { activeTravelDocuments } from "./passport-archive";
import { visibleFamilyCompanions, visibleFamilyDocuments } from "./travel-kind";
import type { CrmCompanion, CrmTravelDocument } from "./types";

/** La fiche et ses conjoints liés. La fiche seule si le jumelage n’est pas en place. */
export async function familyCustomerIds(admin: SupabaseClient, customerId: string) {
  try {
    const twins = await twinIdsOf(admin, customerId);
    return [...new Set([customerId, ...twins].filter(Boolean))];
  } catch {
    return [customerId];
  }
}

/**
 * Passeports et pièces d’identité du foyer.
 * Les voyageurs de la fiche liée n’entrent que s’ils sont perso, une fois travel_kind en base.
 * Lecture service role, après contrôle d’accès.
 */
export async function loadFamilyVault(admin: SupabaseClient, customerId: string) {
  const ids = await familyCustomerIds(admin, customerId);
  const [documents, companions] = await Promise.all([
    admin.from("crm_travel_documents").select("*").in("customer_id", ids),
    admin.from("crm_travel_companions").select("*").in("customer_id", ids).order("last_name"),
  ]);
  const companionRows = ((companions.error ? [] : companions.data) || []) as CrmCompanion[];
  const documentRows = ((documents.error ? [] : documents.data) || []) as CrmTravelDocument[];
  const visibleCompanions = visibleFamilyCompanions(companionRows, customerId);
  return {
    ids,
    documents: activeTravelDocuments(visibleFamilyDocuments(documentRows, companionRows, customerId)),
    companions: visibleCompanions,
  };
}
