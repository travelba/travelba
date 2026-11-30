import "server-only";
import { createServiceClient } from "@/lib/supabase/admin";
import { parseSharedRole } from "@/lib/crm/shared-company";
import { setSharedMember, staffCompanyViews } from "@/lib/crm/shared-company-store";

type Admin = ReturnType<typeof createServiceClient>;

function present(companies: Awaited<ReturnType<typeof staffCompanyViews>>) {
  return companies.map((company) => ({
    id: company.id,
    raison_sociale: company.legalName,
    siret: company.siret,
    rib: company.ibanLast4 ? `····${company.ibanLast4}` : null,
    mandat: company.mandateLabel,
    encours: company.encours,
    devise: company.currency,
    membres: company.members.map((member) => ({
      id: member.customerId,
      nom: member.name,
      role: member.role,
      parti: member.left,
      depenses: member.expenses,
    })),
  }));
}

export async function sharedCompaniesOf(admin: Admin, customerId: string) {
  try {
    return present(await staffCompanyViews(admin, customerId));
  } catch {
    return [];
  }
}

/** Gestion des membres. Le nom n’est jamais une clé. Aucun IBAN complet. */
export async function gererSocietePartagee(
  args: {
    societe_id?: string;
    client_id?: string;
    nom?: string;
    role?: string;
    action?: string;
    plafond?: number;
    confirmer?: boolean;
  },
  admin: Admin = createServiceClient()
) {
  const action = args.action === "ajouter" || args.action === "role" || args.action === "depart" ? args.action : "lire";
  const companyId = (args.societe_id || "").trim();
  if (action === "lire") {
    if (!companyId) return { message: "Indiquez societe_id." };
    let holder = (args.client_id || "").trim();
    if (!holder) {
      const { data, error } = await admin.from("crm_company_members").select("customer_id").eq("company_id", companyId).limit(1);
      if (error || !data?.length) return { introuvable: true };
      holder = String((data[0] as { customer_id?: string }).customer_id || "");
    }
    if (!holder) return { introuvable: true };
    const views = present(await staffCompanyViews(admin, holder));
    return { societes: views.filter((company) => company.id === companyId) };
  }
  if (!companyId) return { message: "Indiquez societe_id." };
  if (args.nom && !args.client_id) {
    return { message: "Indiquez l’identifiant de la fiche. Un homonyme ne se rattache pas par le nom." };
  }
  const role = parseSharedRole(args.role);
  if (!args.confirmer) {
    return {
      apercu: true,
      message: "Aucun changement. confirmer true écrit. Le rattachement se fait par l’identifiant de fiche.",
      action,
      societe_id: companyId,
      client_id: args.client_id || null,
      role: role || (action === "ajouter" ? "membre" : null),
    };
  }
  const wrote = await setSharedMember(admin, {
    companyId,
    customerId: args.client_id,
    name: args.nom,
    role: role || undefined,
    action,
    spendingCap: args.plafond,
  });
  if (!wrote.ok) return { message: wrote.error };
  return { message: wrote.message, societes: present(await staffCompanyViews(admin, args.client_id || "")) };
}
