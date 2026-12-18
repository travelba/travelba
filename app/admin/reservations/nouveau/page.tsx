import Link from "next/link";
import { NewBookingForm } from "@/components/admin/NewBookingForm";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { CUSTOMER_PICK_SELECT, type PickableCustomer } from "@/lib/crm/customer-search";
import { aiGatewayConfigured } from "@/lib/crm/ingest-types";

/** Cible unique du bouton « Nouveau dossier » : dropzone PDF / photos, « Saisir à la main » dedans (D-11). */
export const metadata = { title: "Nouveau dossier" };

const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function NewBookingPage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  const { supabase } = await requireStaffPage();
  const { client } = await searchParams;
  const clientId = (client || "").trim();
  let initialCustomer: PickableCustomer | null = null;
  if (CLIENT_ID.test(clientId)) {
    const { data } = await supabase.from("crm_customers").select(CUSTOMER_PICK_SELECT).eq("id", clientId).maybeSingle();
    if (data) initialCustomer = data as PickableCustomer;
  }

  return (
    <div>
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle
        title="Nouveau dossier"
        subtitle="Déposez les confirmations (PDF, photos) : les cartes se remplissent, vous relisez, puis Créer le dossier le crée en préparation. Sans document, Saisir à la main ouvre une carte vide. Le client ne voit rien avant Montrer au client."
        actions={
          <Link href="/admin/reservations" className="text-sm font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline">
            ← Dossiers
          </Link>
        }
      />
      <div className="mt-6">
        <NewBookingForm aiConfigured={aiGatewayConfigured()} initialCustomer={initialCustomer} />
      </div>
    </div>
  );
}
