import { notFound } from "next/navigation";
import { exampleSessionEnabled } from "@/lib/crm/example-session";
import { StatementPreview } from "./preview";

export const dynamic = "force-dynamic";
export const metadata = { title: "Aperçu relevés", robots: { index: false, follow: false } };

export default function StatementPreviewPage() {
  if (!exampleSessionEnabled()) notFound();
  return (
    <main className="admin-af min-h-screen bg-[#F4F1EA] px-4 py-8">
      <StatementPreview />
    </main>
  );
}
