import { notFound } from "next/navigation";
import { UnifiedHotelSearch } from "@/components/admin/UnifiedHotelSearch";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/unified-search";

export const metadata = { title: "Recherche hôtels" };
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";

export default async function UnifiedHotelSearchPage() {
  await requireStaffPage();
  if (!unifiedHotelSearchEnabled()) notFound();

  return (
    <div className="pb-[calc(7rem+env(safe-area-inset-bottom))] lg:pb-0">
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle
        title="Recherche hôtels"
        subtitle="Chaque hôtel une fois, avec le prix net fournisseur et la commission."
      />
      <UnifiedHotelSearch />
    </div>
  );
}
