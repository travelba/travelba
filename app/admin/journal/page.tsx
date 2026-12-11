import { JournalDesk, type JournalAlert, type JournalRow } from "@/components/admin/JournalDesk";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import { staffAllows, requirePermissionPage } from "@/lib/crm/agency-guard";
import {
  JOURNAL_ACTIONS,
  JOURNAL_ENTITIES,
  STRIPE_SYSTEM_ACTOR,
  journalActorName,
  journalDiffLines,
  journalRowsMatch,
  type JournalAction,
  type JournalEntity,
} from "@/lib/crm/agency-journal";
import type { ActivityRole } from "@/lib/crm/activity-story";
import { isUuid } from "@/lib/crm/ids";
import { loadTicketDuplicateAlerts } from "@/lib/crm/ticket-duplicate-alerts";
import { createServiceClient } from "@/lib/supabase/admin";

export const metadata = { title: "Journal" };

function staffJournalRole(role: string | null | undefined): ActivityRole {
  if (role === "partner") return "partenaire";
  if (role === "systeme" || role === "system") return "système";
  return "agent";
}

function entityHref(entity: string, id: string | null) {
  if (!id) return null;
  if (entity === "dossier" || entity === "booking") return `/admin/reservations/${id}`;
  if (entity === "client") return `/admin/clients/${id}`;
  return null;
}

function pick(params: Record<string, string | string[] | undefined>, key: string) {
  const value = params[key];
  return typeof value === "string" ? value : "";
}

export default async function JournalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { staff } = await requirePermissionPage("view_journal");
  const params = await searchParams;
  const filters = {
    agent: pick(params, "agent"),
    from: pick(params, "from"),
    to: pick(params, "to"),
    entity: pick(params, "entity"),
    action: pick(params, "action"),
  };
  const admin = createServiceClient({ allowPreview: true });
  const { data: people } = await admin.from("crm_staff").select("id, full_name, role").order("full_name");
  const agents = ((people || []) as { id: string; full_name: string | null; role?: string | null }[]).map((row) => ({
    id: row.id,
    name: row.full_name || "Agence",
    role: staffJournalRole(row.role),
  }));
  const names = new Map(agents.map((agent) => [agent.id, agent.name]));
  const roles = new Map(agents.map((agent) => [agent.id, agent.role]));

  let query = admin
    .from("crm_agency_journal")
    .select("seq, occurred_at, staff_id, action, entity_type, entity_id, summary, diff, canonical, prev_hash, row_hash")
    .order("seq", { ascending: false })
    .limit(200);
  if (filters.agent && isUuid(filters.agent)) query = query.eq("staff_id", filters.agent);
  if (/^\d{4}-\d{2}-\d{2}$/.test(filters.from)) query = query.gte("occurred_at", `${filters.from}T00:00:00.000Z`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(filters.to)) query = query.lte("occurred_at", `${filters.to}T23:59:59.999Z`);
  if ((JOURNAL_ENTITIES as readonly string[]).includes(filters.entity)) query = query.eq("entity_type", filters.entity);
  if ((JOURNAL_ACTIONS as readonly string[]).includes(filters.action)) query = query.eq("action", filters.action);

  const { data, error } = await query;
  const stored = error
    ? []
    : ((data || []) as {
        seq: number;
        occurred_at: string;
        staff_id: string | null;
        action: JournalAction;
        entity_type: JournalEntity;
        entity_id: string | null;
        summary: string;
        diff?: unknown;
        canonical: string;
        prev_hash: string | null;
        row_hash: string;
      }[]);
  const rows: JournalRow[] = stored.map((row) => ({
    seq: row.seq,
    occurred_at: row.occurred_at,
    actor: journalActorName(row.staff_id, names.get(row.staff_id || ""), row.summary),
    action: row.action,
    entity_type: row.entity_type,
    entity_id: row.entity_id,
    summary: row.summary,
    role: row.staff_id ? roles.get(row.staff_id) || "agent" : journalActorName(null, "", row.summary) === STRIPE_SYSTEM_ACTOR ? "système" : "agent",
    changes: journalDiffLines(row.diff).map((line) => ({
      field: line.label,
      before: line.before || "—",
      after: line.after,
    })),
    href: entityHref(row.entity_type, row.entity_id),
  }));
  const chainIntact = stored.length ? await journalRowsMatch([...stored].reverse()) : null;
  let alerts: JournalAlert[] = [];
  if (!error) {
    const { data: alertRows } = await admin
      .from("crm_agency_alerts")
      .select("id, created_at, summary, kind, entity_type, entity_id")
      .is("read_at", null)
      .order("created_at", { ascending: false })
      .limit(20);
    alerts = (alertRows || []) as JournalAlert[];
    const tickets = await loadTicketDuplicateAlerts(admin);
    alerts = [
      ...alerts,
      ...tickets.map((row) => ({
        id: `ticket:${row.id}`,
        created_at: row.at,
        summary: row.reference
          ? `${row.reference} : possible doublon de billets.`
          : "Possible doublon de billets.",
        kind: "billet",
        entity_type: "booking",
        entity_id: row.bookingId,
      })),
    ];
  }

  return (
    <div>
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle title="Journal" subtitle="Qui a fait quoi. Les numéros de pièce et de carte n’y figurent pas." />
      <JournalDesk
        rows={rows}
        alerts={alerts}
        agents={agents}
        filters={filters}
        canExport={await staffAllows(staff, "export_data")}
        chainIntact={chainIntact}
      />
    </div>
  );
}
