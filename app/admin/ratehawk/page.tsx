import { RatehawkDesk, type RatehawkOrder } from "@/components/admin/RatehawkDesk";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { CERTIFICATION_HOTELS } from "@/lib/crm/ratehawk/catalog";
import { certificationEnvironmentAllowed, safeConfig } from "@/lib/crm/ratehawk/config";
import { validateUserPhone } from "@/lib/crm/ratehawk/limits";
import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";

export const metadata = { title: "Ratehawk" };
export const dynamic = "force-dynamic";

const ORDER_COLUMNS =
  "partner_order_id, status, status_reason, hotel_name, hid, checkin, checkout, sell_amount, currency, environment";

export default async function AdminRatehawkPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { supabase, staff } = await requireStaffPage();
  const params = await searchParams;
  const hidRaw = Array.isArray(params.hid) ? params.hid[0] : params.hid;
  const arrivee = Array.isArray(params.arrivee) ? params.arrivee[0] : params.arrivee;
  const depart = Array.isArray(params.depart) ? params.depart[0] : params.depart;
  const hid = Number(hidRaw);
  const config = safeConfig();
  const cert = staff.role === "ratehawk_cert";
  if (cert && !certificationEnvironmentAllowed(config?.environment)) {
    return (
      <div>
        <PageEyebrow>Certification</PageEyebrow>
        <PageTitle title="Ratehawk" subtitle="La certification Ratehawk n’ouvre que le bac à sable." />
      </div>
    );
  }
  const { orders, mapped } = await loadRatehawkDesk(supabase, cert);

  return (
    <div>
      <PageEyebrow>{cert ? "Certification" : "Espace agence"}</PageEyebrow>
      <PageTitle
        title="Ratehawk"
        subtitle={
          cert
            ? "Recherche, pré-réservation, confirmation et annulation dans le bac à sable Emerging Travel."
            : "Bac à sable Emerging Travel. La recherche comparée, Little Emperors, RateHawk et Expedia, est dans Hôtels."
        }
      />
      {cert ? null : (
        <p className="mt-3 text-sm text-[#5c5348]">
          <Link className="underline" href="/admin/hotels">
            Ouvrir la barre Hôtels
          </Link>
        </p>
      )}
      <div className="mt-6">
        <RatehawkDesk
          configured={Boolean(config?.keyId && config.apiKey)}
          bookingReady={Boolean(config?.agencyEmail.includes("@"))}
          environment={config?.environment || "sandbox"}
          paymentType={config?.paymentType || "deposit"}
          priceIncreasePercent={config?.priceIncreasePercent ?? 10}
          marginPercent={config?.marginPercent ?? 0}
          orders={orders}
          mappedHotels={mapped}
          linkDossier={!cert}
          agencyPhone={config?.agencyPhone && !validateUserPhone(config.agencyPhone) ? config.agencyPhone.trim() : ""}
          initialHid={Number.isInteger(hid) && hid > 0 ? hid : null}
          initialCheckin={/^\d{4}-\d{2}-\d{2}$/.test(arrivee || "") ? arrivee : ""}
          initialCheckout={/^\d{4}-\d{2}-\d{2}$/.test(depart || "") ? depart : ""}
        />
      </div>
    </div>
  );
}

async function loadRatehawkDesk(reader: SupabaseClient, sandboxOnly: boolean) {
  let ordersQuery = reader
    .from("crm_ratehawk_bookings")
    .select(ORDER_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(40);
  if (sandboxOnly) ordersQuery = ordersQuery.eq("environment", "sandbox");
  const [{ data: orders }, { data: hotels }] = await Promise.all([
    ordersQuery,
    reader.from("crm_ratehawk_hotels").select("hid").in("hid", CERTIFICATION_HOTELS.map((hotel) => hotel.hid)),
  ]);
  return {
    orders: (orders || []) as RatehawkOrder[],
    mapped: (hotels || []).map((row) => Number(row.hid)),
  };
}
