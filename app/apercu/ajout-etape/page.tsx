import { notFound } from "next/navigation";
import { StepAddPreview } from "@/app/apercu/ajout-etape/preview";
import { exampleSessionEnabled } from "@/lib/crm/example-session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Aperçu ajout d’étape", robots: { index: false, follow: false } };

export default async function ApercuAjoutEtapePage({
  searchParams,
}: {
  searchParams: Promise<{ scene?: string }>;
}) {
  if (!exampleSessionEnabled()) notFound();
  const { scene } = await searchParams;
  return <StepAddPreview scene={scene || "boutons"} />;
}
