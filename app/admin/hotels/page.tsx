import Link from "next/link";
import { HotelCompareDesk } from "@/components/admin/HotelCompareDesk";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { expediaSearchEnabled } from "@/lib/crm/expedia/config";
import { EXPEDIA_AGENT_TERMS_URL } from "@/lib/crm/expedia/legal";

export const metadata = { title: "Hôtels" };
export const dynamic = "force-dynamic";

export default async function AdminHotelSearchPage() {
  await requireStaffPage();
  const expediaEnabled = expediaSearchEnabled();
  return (
    <div>
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle
        title="Hôtels"
        subtitle="La recherche est en haut. Little Emperors, RateHawk et le partenaire, côte à côte."
      />
      <p className="mt-3 text-sm text-[#5c5348]">
        Les agents acceptent les{" "}
        <a className="underline" href={EXPEDIA_AGENT_TERMS_URL}>
          conditions agents
        </a>{" "}
        avant chaque réservation. Le type de lit est une demande, soumise à disponibilité. L’historique est dans les{" "}
        <Link href="/admin/hotels/dossiers" className="underline">dossiers</Link>.
      </p>
      <div className="mt-6">
        <HotelCompareDesk expediaEnabled={expediaEnabled} />
      </div>
    </div>
  );
}
