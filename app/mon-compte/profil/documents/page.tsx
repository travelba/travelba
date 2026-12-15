import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ensureCustomerForUser } from "@/lib/crm/auth";
import { readVerifiedUser } from "@/lib/crm/verified-user";
import { DocumentsManager } from "@/components/account/DocumentsManager";
import { RememberEspace } from "@/components/account/RememberEspace";
import { AccountPage } from "@/components/account/AccountPage";
import { clientVaultDocuments } from "@/lib/crm/trip-documents";
import { loadFamilyVault } from "@/lib/crm/family-vault";
import { createServiceClient } from "@/lib/supabase/admin";

export default async function DocumentsPage() {
  const supabase = await createClient();
  const user = await readVerifiedUser(supabase);
  if (!user) redirect("/connexion");
  const customer = await ensureCustomerForUser(user);
  if (!customer) redirect("/connexion");
  const [vault, { data: stays }] = await Promise.all([
    loadFamilyVault(createServiceClient(), customer.id),
    supabase.from("crm_bookings").select("id").eq("visible_to_client", true),
  ]);

  const rows = vault.documents;
  const visibleBookingIds = ((stays || []) as { id: string }[]).map((row) => row.id);

  return (
    <AccountPage motion="fade">
    <RememberEspace
      userId={customer.id}
      documents={clientVaultDocuments(rows, new Set(visibleBookingIds)).map((doc) => ({
        id: doc.id,
        name: doc.file_name || "Pièce",
        type: doc.doc_type,
      }))}
    />
    <div className="space-y-4">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Coffre</p>
        <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--admin-navy)]">Pièces</h2>
      </div>
      <DocumentsManager
        documents={rows}
        companions={vault.companions}
        holder={{ first_name: customer.first_name, last_name: customer.last_name }}
        visibleBookingIds={visibleBookingIds}
      />
    </div>
    </AccountPage>
  );
}
