import Link from "next/link";
import { notFound } from "next/navigation";
import { HotelSupplierReview } from "@/components/admin/HotelSupplierReview";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { listProposedReviews } from "@/lib/crm/hotel-providers/review-store";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/unified-search";

export const metadata = { title: "Rapprochements" };
export const dynamic = "force-dynamic";
/** Paris : l’appel sortant RateHawk part d’ici. */
export const preferredRegion = "cdg1";

export default async function HotelMatchReviewPage() {
  await requireStaffPage();
  if (!unifiedHotelSearchEnabled()) notFound();
  const listed = await listProposedReviews();

  return (
    <div>
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle
        title="Rapprochements"
        subtitle="Liens douteux entre une fiche canonique et un fournisseur. Confirmer les relie. Rejeter laisse les deux fiches séparées."
        actions={
          <Link href="/admin/hotels/recherche" className="text-sm font-semibold text-[var(--admin-navy)]">
            Recherche hôtels
          </Link>
        }
      />
      {listed.ok ? <HotelSupplierReview rows={listed.rows} /> : <p className="mt-6 text-sm text-[var(--admin-navy)]">{listed.message}</p>}
    </div>
  );
}
