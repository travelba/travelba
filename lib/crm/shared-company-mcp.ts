import "server-only";
import { createServiceClient } from "@/lib/supabase/admin";
import { recordAgencyJournal } from "@/lib/crm/agency-log";
import { currentMcpAccess } from "@/lib/crm/mcp-auth";
import { parseSharedRole } from "@/lib/crm/shared-company";
import { missingSharedTable, setSharedMember, staffCompanyViews } from "@/lib/crm/shared-company-store";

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

export type CreerSocieteMembre = { client_id?: string; role?: string };

/** Société partagée, avec ou sans SIRET. dry_run true par défaut : rien n’est écrit. */
export async function creerSocietePartagee(
  args: {
    nom?: string;
    siret?: string;
    lignes?: string[];
    membres?: CreerSocieteMembre[];
    dry_run?: boolean;
  },
  admin: Admin = createServiceClient()
) {
  const nom = (args.nom || "").trim();
  if (!nom) return { ok: false, message: "Indiquez le nom de la société." };
  const dryRun = args.dry_run !== false;
  const lignes = [...new Set((args.lignes || []).map((id) => id.trim()).filter(Boolean))];
  const membres = (args.membres || []).map((member) => ({
    client_id: (member.client_id || "").trim(),
    role: (member.role || "").trim(),
  }));
  const { data, error } = await admin.rpc("crm_creer_societe_partagee", {
    p_nom: nom,
    p_siret: (args.siret || "").trim() || null,
    p_lignes: lignes,
    p_membres: membres,
    p_dry_run: dryRun,
  });
  if (error) {
    const code = (error as { code?: string }).code || "";
    const message = (error as { message?: string }).message || "";
    if (missingSharedTable(error) || code === "42883" || code === "PGRST202" || /crm_creer_societe_partagee/i.test(message)) {
      return { ok: false, message: "La création de société partagée n’est pas en place." };
    }
    return { ok: false, message: "Écriture impossible." };
  }
  const result = (data ?? { ok: false, message: "Écriture impossible." }) as {
    ok?: boolean;
    apercu?: boolean;
    ecrit?: boolean;
    societe_id?: string | null;
    message?: string;
  };
  if (!dryRun && result.ok && result.ecrit) {
    const staffId = currentMcpAccess().staff?.id;
    if (staffId) {
      await recordAgencyJournal({
        staffId,
        action: "create",
        entityType: "finance",
        entityId: result.societe_id || null,
        summary: "Société partagée créée.",
        path: "/api/mcp",
      });
    }
  }
  return result;
}
