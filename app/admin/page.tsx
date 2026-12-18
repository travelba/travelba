import Link from "next/link";
import { Suspense } from "react";
import { requireStaffPage } from "@/lib/crm/auth";
import { roleAllows } from "@/lib/crm/agency-access";
import { loadPermissionMatrix, staffAllows } from "@/lib/crm/agency-guard";
import { unifiedHotelSearchEnabled } from "@/lib/crm/hotel-providers/search-flag";
import { formatDateFr } from "@/lib/crm/money";
import { stayToday } from "@/lib/crm/stay-moment";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { siteConfig } from "@/lib/site";
import { AccueilActivity, AccueilMoney, AccueilTodo, AccueilWeek } from "./accueil-blocks";

/** Même segment que le layout : le modèle de titre ne s’applique pas ici. */
export const metadata = { title: { absolute: `Accueil — ${siteConfig.shortName}` } };

export default async function AdminHomePage() {
  const { staff } = await requireStaffPage();
  const today = stayToday();
  const staffFirst = (staff.full_name || "l’agence").split(" ")[0];
  const matrix = await loadPermissionMatrix();
  const canCreate = roleAllows(staff.role, "create_dossiers", matrix);
  const canFinances = await staffAllows(staff, "view_finances");
  const narrow = staff.role === "partner" || staff.role === "ratehawk_cert";
  const hotelHref = unifiedHotelSearchEnabled() ? "/admin/hotels/recherche" : "/admin/ratehawk";
  const quick = (
    <>
      {canCreate ? (
        <Link href="/admin/reservations/nouveau" className="admin-af-btn-accent admin-tap inline-flex min-h-10 items-center rounded-full px-4 text-sm">
          + Nouveau dossier
        </Link>
      ) : null}
      {canCreate ? (
        <Link href="/admin/clients?nouveau=1" className="admin-af-btn admin-tap inline-flex min-h-10 items-center rounded-full px-4 text-sm">
          + Nouveau client
        </Link>
      ) : null}
      {narrow ? null : (
        <Link
          href={hotelHref}
          className="admin-tap inline-flex min-h-10 items-center rounded-full border border-[var(--border)] bg-white px-4 text-sm font-semibold text-[var(--admin-navy)]"
        >
          Recherche hôtels
        </Link>
      )}
    </>
  );

  return (
    <div className="space-y-6">
      <div>
        <PageEyebrow>Espace agence</PageEyebrow>
        <PageTitle
          title="Accueil"
          subtitle={`Bonjour ${staffFirst}, ${formatDateFr(today)}.`}
          actions={canCreate || !narrow ? quick : undefined}
        />
      </div>

      <Suspense fallback={<BlockSkeleton label="À faire aujourd’hui" />}>
        <AccueilTodo today={today} />
      </Suspense>

      <Suspense fallback={<BlockSkeleton label="La semaine" />}>
        <AccueilWeek today={today} />
      </Suspense>

      {canFinances ? (
        <Suspense fallback={<BlockSkeleton label="Argent" />}>
          <AccueilMoney />
        </Suspense>
      ) : null}

      <Suspense fallback={<BlockSkeleton label="Activité clients" />}>
        <AccueilActivity today={today} />
      </Suspense>
    </div>
  );
}

function BlockSkeleton({ label }: { label: string }) {
  return (
    <section aria-busy="true" aria-label={label} className="space-y-3">
      <div className="h-6 w-40 animate-pulse rounded bg-[#0B192C]/10" />
      <div className="h-24 animate-pulse rounded-2xl bg-[#0B192C]/10" />
    </section>
  );
}
