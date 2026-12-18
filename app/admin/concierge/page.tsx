import { requireStaffPage } from "@/lib/crm/auth";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { ConciergeKnowledgeCards } from "@/components/admin/ConciergeKnowledgeCards";
import { ConciergeKnowledgeDesk } from "@/components/admin/ConciergeKnowledgeDesk";
import { ConciergeSubnav } from "@/components/admin/ConciergeSubnav";

export const metadata = { title: "Concierge" };

type Row = { id: string; kind: string; title: string; body: string };

export default async function ConciergeKnowledgePage() {
  const { supabase } = await requireStaffPage();
  const loaded = await supabase
    .from("crm_concierge_knowledge")
    .select("id, kind, title, body")
    .eq("published", true)
    .order("kind")
    .limit(80);
  const pendingMigration = Boolean(loaded.error);
  const rows = (pendingMigration ? [] : loaded.data || []) as Row[];

  return (
    <div className="space-y-6">
      <div>
        <PageEyebrow>Espace agence</PageEyebrow>
        <PageTitle
          title="Savoir Concierge"
          subtitle="Services, ton, conditions, questions, partenaires, formalités. Les exemples importés règlent la voix, pas les faits."
        />
      </div>
      <ConciergeSubnav active="savoir" />
      <ConciergeKnowledgeCards rows={rows} />
      <ConciergeKnowledgeDesk pendingMigration={pendingMigration} />
    </div>
  );
}
