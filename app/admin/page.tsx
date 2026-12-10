import { Suspense } from "react";
import { requireStaffPage } from "@/lib/crm/auth";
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

  return (
    <div className="space-y-6">
      <div>
        <PageEyebrow>Espace agence</PageEyebrow>
        <PageTitle title="Accueil" subtitle={`Bonjour ${staffFirst}, ${formatDateFr(today)}.`} />
      </div>

      <Suspense fallback={<BlockSkeleton label="À faire aujourd’hui" />}>
        <AccueilTodo today={today} />
      </Suspense>

      <Suspense fallback={<BlockSkeleton label="La semaine" />}>
        <AccueilWeek today={today} />
      </Suspense>

      <Suspense fallback={<BlockSkeleton label="Argent" />}>
        <AccueilMoney />
      </Suspense>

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
