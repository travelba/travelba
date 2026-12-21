import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { RatehawkThreeDsReturn } from "@/components/admin/RatehawkThreeDsReturn";
import { requireStaffPage } from "@/lib/crm/auth";

export const metadata = { title: "Paiement de l’hôtel" };
export const dynamic = "force-dynamic";

/** Retour de la banque après le 3D Secure. L’agence seulement. Le client ne passe pas ici. */
export default async function RatehawkThreeDsPage() {
  await requireStaffPage();

  return (
    <div>
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle title="Paiement de l’hôtel" subtitle="Confirmation après la banque." />
      <RatehawkThreeDsReturn />
    </div>
  );
}
