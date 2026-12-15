import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ensureCustomerForUser } from "@/lib/crm/auth";
import { readVerifiedUser } from "@/lib/crm/verified-user";
import { CompanionsManager } from "@/components/account/CompanionsManager";
import { AccountPage } from "@/components/account/AccountPage";
import { loadFamilyVault } from "@/lib/crm/family-vault";
import { shownPersonName } from "@/lib/crm/identity";
import { createServiceClient } from "@/lib/supabase/admin";

export default async function CompanionsPage() {
  const supabase = await createClient();
  const user = await readVerifiedUser(supabase);
  if (!user) redirect("/connexion");
  const customer = await ensureCustomerForUser(user);
  if (!customer) redirect("/connexion");
  const vault = await loadFamilyVault(createServiceClient(), customer.id);
  const own = vault.companions.filter((row) => row.customer_id === customer.id);
  const linked = vault.companions.filter((row) => row.customer_id !== customer.id);

  return (
    <AccountPage motion="fade">
    <div className="space-y-4">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Foyer</p>
        <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--admin-navy)]">Voyageurs</h2>
      </div>
      <CompanionsManager companions={own} documents={vault.documents} />
      {linked.length ? (
        <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">Foyer lié</p>
          <ul className="mt-2 space-y-1 text-sm text-[var(--admin-navy)]">
            {linked.map((row) => (
              <li key={row.id}>
                {shownPersonName(row)}
                {row.relationship ? <span className="text-muted"> · {row.relationship}</span> : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">Ces voyageurs se choisissent sur le séjour. Leurs pièces sont dans le coffre.</p>
        </section>
      ) : null}
    </div>
    </AccountPage>
  );
}
