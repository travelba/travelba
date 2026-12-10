import { HotelCompareDesk } from "@/components/admin/HotelCompareDesk";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { expediaSearchEnabled } from "@/lib/crm/expedia/config";
import { EXPEDIA_AGENT_TERMS_URL } from "@/lib/crm/expedia/legal";

export const metadata = { title: "Hôtels" };
export const dynamic = "force-dynamic";

export default async function AdminHotelSearchPage() {
  const ctx = await requireStaffPage();
  const expediaEnabled = expediaSearchEnabled();
  const loaded = await ctx.supabase
    .from("crm_expedia_itineraries")
    .select("itinerary_id, profile_id, status, total_cents, currency")
    .order("created_at", { ascending: false })
    .limit(8);
  const confirmations = (loaded.error ? [] : loaded.data || []) as Array<{
    itinerary_id: string | null;
    profile_id: string;
    status: string;
    total_cents: number | null;
    currency: string | null;
  }>;
  return (
    <div>
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle
        title="Hôtels"
        subtitle="Une barre. Little Emperors, RateHawk et Expedia, côte à côte. RateHawk part si son accès est ouvert."
      />
      <p className="mt-3 text-sm text-[#5c5348]">
        Les agents acceptent les{" "}
        <a className="underline" href={EXPEDIA_AGENT_TERMS_URL}>
          conditions agents
        </a>{" "}
        avant une réservation Expedia. Le type de lit n’est pas garanti. Support : reservations@travelba.fr.
      </p>
      {confirmations.length ? (
        <section className="mt-4 rounded-2xl border border-[#e5e3dc] bg-white p-4" data-expedia-confirmation="1">
          <h2 className="text-sm font-semibold text-[#0B192C]">Confirmation</h2>
          <ul className="mt-2 space-y-1 text-sm text-[#3d3428]">
            {confirmations.map((row) => (
              <li key={`${row.profile_id}-${row.itinerary_id}`}>
                Itinerary ID {row.itinerary_id || "—"} · profil {row.profile_id} · {row.status}
                {row.total_cents != null ? ` · ${(row.total_cents / 100).toFixed(2)} ${row.currency || "EUR"}` : ""}
                {" · "}reservations@travelba.fr
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="mt-6">
        <HotelCompareDesk expediaEnabled={expediaEnabled} />
      </div>
    </div>
  );
}
