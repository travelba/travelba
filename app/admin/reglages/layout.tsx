import { ReglagesTabs } from "@/components/admin/ReglagesTabs";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { navAllows } from "@/lib/crm/agency-guard";
import { exampleSessionEnabled } from "@/lib/crm/example-session";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/search-flag";

export default async function ReglagesLayout({ children }: { children: React.ReactNode }) {
  const { staff } = await requireStaffPage();

  return (
    <div>
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle
        title="Réglages"
        subtitle="Agence, facturation, messages au client et correspondances hôtels."
      />
      <ReglagesTabs
        admin={staff.role === "admin"}
        showExample={exampleSessionEnabled()}
        allows={await navAllows(staff)}
        unifiedHotelSearch={unifiedHotelSearchEnabled()}
      />
      {children}
    </div>
  );
}
