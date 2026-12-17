import Link from "next/link";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { requireStaffPage } from "@/lib/crm/auth";
import { agentMayBook } from "@/lib/crm/expedia/profiles";
import { formatMoney } from "@/lib/crm/money";

export const metadata = { title: "Dossiers d’essai" };
export const dynamic = "force-dynamic";

function statut(value: string) {
  if (value === "cancelled") return "Annulée";
  if (value === "booked") return "Confirmée";
  return "En cours";
}

export default async function HotelTrialDossiersPage() {
  const ctx = await requireStaffPage();
  const loaded = await ctx.supabase
    .from("crm_expedia_itineraries")
    .select("itinerary_id, profile_id, status, total_cents, currency, created_at")
    .order("created_at", { ascending: false })
    .limit(40);
  const rows = (loaded.error ? [] : loaded.data || []) as Array<{
    itinerary_id: string | null;
    profile_id: string;
    status: string;
    total_cents: number | null;
    currency: string | null;
    created_at: string;
  }>;
  return (
    <div>
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle title="Dossiers" subtitle="Réservations d’essai. L’historique n’est plus sur la recherche." />
      <p className="mt-3 text-sm">
        <Link href="/admin/hotels" className="underline">
          Retour à la recherche
        </Link>
      </p>
      <ul className="mt-4 space-y-2">
        {rows.map((row) => {
          const site = !agentMayBook(row.profile_id);
          return (
            <li key={`${row.profile_id}-${row.itinerary_id}-${row.created_at}`} className="rounded-2xl border border-[#e5e3dc] bg-white p-4 text-sm text-[#0B192C]">
              <p>Dossier fournisseur {row.itinerary_id || "—"} · {statut(row.status)}</p>
              <p className="text-[#5c5348]">
                {row.total_cents != null ? formatMoney(row.total_cents / 100, row.currency || "EUR") : "Montant non indiqué"}
                {site ? " · Essai site voyageur, l’agence ne réserve pas sur ce profil" : ""}
              </p>
            </li>
          );
        })}
      </ul>
      {rows.length ? null : <p className="mt-4 text-sm text-[#5c5348]">Aucune réservation d’essai.</p>}
    </div>
  );
}
