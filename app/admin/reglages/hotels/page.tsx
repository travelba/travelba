import { HotelButtonSetting } from "@/components/admin/HotelButtonSetting";
import { HotelAutoSettings } from "@/components/admin/HotelAutoSettings";
import { HotelPlatinum } from "@/components/account/HotelPlatinum";
import { requireAdminPage } from "@/lib/crm/auth";
import { HOTEL_BUTTON_AUTHORIZED, HOTEL_BUTTON_EVERYONE } from "@/lib/crm/hotel-access";
import { readHotelButtonVisibility } from "@/lib/crm/hotel-access-run";
import { HOTEL_AUTO_CHARGE_MAX_CENTS } from "@/lib/crm/hotel-auto";
import { loadHotelAutoSettings } from "@/lib/crm/hotel-auto-run";
import { readHotelRefundEnabled } from "@/lib/crm/hotel-refund-run";
import { createServiceClient } from "@/lib/supabase/admin";

export const metadata = { title: "Accès Hôtels" };

export default async function HotelAccessSettingsPage() {
  const { staff } = await requireAdminPage();
  if (staff.role !== "admin") {
    return (
      <div>
        <h2 className="mt-6 font-display text-lg font-bold text-[var(--admin-navy)]">Accès Hôtels</h2>
        <p className="mt-1 text-sm text-muted">Réservé aux administrateurs.</p>
      </div>
    );
  }
  const visibility = await readHotelButtonVisibility();
  const admin = createServiceClient();
  const auto = await loadHotelAutoSettings(admin).catch(() => null);
  const refundEnabled = await readHotelRefundEnabled(admin).catch(() => false);
  return (
    <div>
      <h2 className="mt-6 font-display text-lg font-bold text-[var(--admin-navy)]">Accès Hôtels</h2>
      <p className="mt-1 text-sm text-muted">
        Le bouton doré. Au déploiement, seuls les clients dont l’accès est activé le voient.
      </p>
      <HotelButtonSetting value={visibility} />
      <HotelAutoSettings
        payRequest={auto?.payRequest === true}
        chargeEnabled={auto?.chargeEnabled === true}
        maxEuros={(auto?.chargeMaxCents || HOTEL_AUTO_CHARGE_MAX_CENTS) / 100}
        refundEnabled={refundEnabled === true}
      />
      <p className="mt-8 text-sm text-muted">
        Aperçu de l’écran {visibility === HOTEL_BUTTON_EVERYONE ? "ouvert à tous" : "réservé aux clients autorisés"}. Ce
        réglage en production reste « {visibility === HOTEL_BUTTON_AUTHORIZED ? "Clients autorisés seulement" : "Tous les clients"} ».
        L’aperçu n’enregistre rien.
      </p>
      <div className="mt-4 grid gap-6 lg:grid-cols-2">
        <div className="relative h-[640px] overflow-hidden rounded-3xl border border-[#e5e3dc] bg-[#f4efe6]" style={{ transform: "translateZ(0)" }}>
          <HotelPlatinum pending={false} preview />
        </div>
        <div className="relative h-[640px] overflow-hidden rounded-3xl border border-[#e5e3dc] bg-[#f4efe6]" style={{ transform: "translateZ(0)" }}>
          <HotelPlatinum pending preview />
        </div>
      </div>
      <p className="sr-only">{visibility === HOTEL_BUTTON_EVERYONE ? "Tous les clients" : "Clients autorisés seulement"}</p>
    </div>
  );
}
