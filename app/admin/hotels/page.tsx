import { HotelCompareDesk } from "@/components/admin/HotelCompareDesk";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { expediaSearchEnabled } from "@/lib/crm/expedia/config";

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
        subtitle="Une barre. Little Emperors, RateHawk et Expedia, côte à côte. RateHawk part si son accès est ouvert."
      />
      <p className="mt-3 text-sm text-[#5c5348]">
        Les agents acceptent les{" "}
        <a className="underline" href="https://developers.expediagroup.com/rapid/setup/agent-terms-links">
          conditions agents
        </a>{" "}
        avant une réservation Expedia. Le type de lit n’est pas garanti. Support : reservations@travelba.fr.
      </p>
      <div className="mt-6">
        <HotelCompareDesk expediaEnabled={expediaEnabled} />
      </div>
    </div>
  );
}
