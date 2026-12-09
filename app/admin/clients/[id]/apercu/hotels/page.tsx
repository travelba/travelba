import { redirect } from "next/navigation";
import { HotelPlatinum } from "@/components/account/HotelPlatinum";
import { AccountPage } from "@/components/account/AccountPage";
import { openClientPreview } from "@/lib/crm/client-preview-open";
import { previewShowsHotels } from "@/lib/crm/client-preview";
import { hotelBookingEnabled, showPlatinumScreen } from "@/lib/crm/hotel-access";
import { readHotelButtonVisibility, readPendingAccess } from "@/lib/crm/hotel-access-run";

export default async function ClientPreviewHotels({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { customer, basePath } = await openClientPreview(id);
  const visibility = await readHotelButtonVisibility();
  const enabled = hotelBookingEnabled(customer);
  if (!previewShowsHotels(customer, visibility)) redirect(basePath);
  if (showPlatinumScreen({ enabled, visibility })) {
    const pending = await readPendingAccess(customer.id);
    return <HotelPlatinum pending={Boolean(pending)} preview />;
  }
  return (
    <AccountPage>
      <div className="space-y-3">
        <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#8c7352]">Hôtels</p>
        <h1 className="font-display text-2xl font-bold text-[var(--admin-navy)]">Réserver un séjour</h1>
        <p className="text-sm leading-relaxed text-muted">
          Ce client a le même accès que dans son espace. La recherche et la réservation sont coupées dans cet aperçu.
        </p>
      </div>
    </AccountPage>
  );
}
