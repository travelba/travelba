import { notFound } from "next/navigation";
import { CreditCompanyPreview } from "@/app/apercu/credit-societe/preview";
import { exampleSessionEnabled } from "@/lib/crm/example-session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Aperçu crédit société", robots: { index: false, follow: false } };

export default function CreditCompanyPreviewPage() {
  if (!exampleSessionEnabled()) notFound();
  return (
    <main className="admin-af min-h-screen bg-[#F4F1EA] px-4 py-8">
      <CreditCompanyPreview />
    </main>
  );
}
