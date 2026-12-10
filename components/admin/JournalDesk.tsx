import Link from "next/link";
import { formatDateTimeFr } from "@/lib/crm/money";
import { ALERT_LABELS, type AlertKind } from "@/lib/crm/agency-access";
import { tellActivity, type ActivityRole } from "@/lib/crm/activity-story";
import {
  JOURNAL_ACTION_LABELS,
  JOURNAL_ACTIONS,
  JOURNAL_ENTITIES,
  JOURNAL_ENTITY_LABELS,
  STRIPE_SYSTEM_ACTOR,
  type JournalAction,
  type JournalEntity,
} from "@/lib/crm/agency-journal";

export type JournalRow = {
  seq: number;
  occurred_at: string;
  actor: string;
  action: JournalAction;
  entity_type: JournalEntity;
  entity_id: string | null;
  summary: string;
  role?: ActivityRole;
  changes?: { field: string; before: string; after: string }[];
  href?: string | null;
};

export type JournalAlert = {
  id: string;
  created_at: string;
  summary: string;
  kind: string;
  entity_type?: string | null;
  entity_id?: string | null;
};

const field = "admin-af-input text-sm";

export function JournalDesk({
  rows,
  alerts,
  agents,
  filters,
  canExport,
  chainIntact,
}: {
  rows: JournalRow[];
  alerts: JournalAlert[];
  agents: { id: string; name: string }[];
  filters: { agent: string; from: string; to: string; entity: string; action: string };
  canExport: boolean;
  chainIntact: boolean | null;
}) {
  const query = new URLSearchParams();
  if (filters.agent) query.set("agent", filters.agent);
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if (filters.entity) query.set("entity", filters.entity);
  if (filters.action) query.set("action", filters.action);
  const csv = new URLSearchParams(query);
  csv.set("format", "csv");

  return (
    <div className="mt-6 space-y-4">
      {alerts.length ? (
        <section className="rounded-2xl bg-[var(--admin-peach)] px-4 py-3 text-sm text-[var(--admin-navy)]">
          <p className="font-semibold">Alertes</p>
          <p className="text-xs text-muted">Pour information : rien n’a été bloqué.</p>
          <ul className="mt-2 space-y-1">
            {alerts.map((alert) => (
              <li key={alert.id}>
                {formatDateTimeFr(alert.created_at)} —{" "}
                <span className="font-semibold">{ALERT_LABELS[alert.kind as AlertKind] || alert.kind}</span> · {alert.summary}
                {alert.entity_type === "client" && alert.entity_id ? (
                  <>
                    {" "}
                    <Link href={`/admin/transactions/client/${alert.entity_id}`} className="font-semibold underline">
                      Transactions du client
                    </Link>
                  </>
                ) : null}
                {alert.entity_type === "booking" && alert.entity_id ? (
                  <>
                    {" "}
                    <Link href={`/admin/reservations/${alert.entity_id}`} className="font-semibold underline">
                      Ouvrir le dossier
                    </Link>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <form method="get" className="admin-af-card grid gap-3 rounded-2xl p-5 sm:grid-cols-2 lg:grid-cols-6">
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Agent
          <select name="agent" defaultValue={filters.agent} className={field}>
            <option value="">Tous</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Du
          <input type="date" name="from" defaultValue={filters.from} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Au
          <input type="date" name="to" defaultValue={filters.to} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Entité
          <select name="entity" defaultValue={filters.entity} className={field}>
            <option value="">Toutes</option>
            {JOURNAL_ENTITIES.map((entity) => (
              <option key={entity} value={entity}>
                {JOURNAL_ENTITY_LABELS[entity]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Action
          <select name="action" defaultValue={filters.action} className={field}>
            <option value="">Toutes</option>
            {JOURNAL_ACTIONS.map((action) => (
              <option key={action} value={action}>
                {JOURNAL_ACTION_LABELS[action]}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end gap-2">
          <button type="submit" className="admin-af-btn rounded-full px-4 py-2 text-sm">
            Filtrer
          </button>
          {canExport ? (
            <Link href={`/api/admin/journal?${csv.toString()}`} className="text-sm font-semibold text-[var(--admin-navy)] underline">
              CSV
            </Link>
          ) : null}
        </div>
      </form>
      {chainIntact === false ? (
        <p className="text-sm font-semibold text-[var(--admin-red)]">La chaîne du journal est interrompue.</p>
      ) : null}
      {chainIntact ? <p className="text-sm text-muted">Chaîne du journal intacte.</p> : null}
      <section className="admin-af-card overflow-hidden rounded-2xl">
        {rows.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted">Aucune action pour ces filtres.</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {rows.map((row) => (
              <li key={row.seq}>
                <JournalLine row={row} />
              </li>
            ))}
          </ul>
        )}
      </section>
      {rows.length > 1 ? <JournalPath rows={rows} /> : null}
    </div>
  );
}

function JournalLine({ row }: { row: JournalRow }) {
  const role: ActivityRole = row.role || (row.actor === STRIPE_SYSTEM_ACTOR ? "système" : "agent");
  const story = tellActivity({
    name: row.actor,
    action: row.action,
    summary: row.summary,
    context: { role, surface: "agence", changes: row.changes },
    clientHref: row.entity_type === "client" ? row.href : null,
    booking: row.entity_type === "dossier" && row.href ? { label: "le dossier", href: row.href } : null,
  });
  return (
    <div className="px-5 py-3 text-sm">
      <p className="break-words font-semibold leading-snug text-[var(--admin-navy)]">{story.text}</p>
      <p className="text-muted">
        {formatDateTimeFr(row.occurred_at)} · {JOURNAL_ACTION_LABELS[row.action]} · {JOURNAL_ENTITY_LABELS[row.entity_type]}
      </p>
      {story.text.includes(row.summary) ? null : <p className="mt-1 break-words">{row.summary}</p>}
      {story.changes.length ? (
        <ul className="mt-1 space-y-0.5">
          {story.changes.map((change) => (
            <li key={`${row.seq}-${change.field}`} className="break-words">
              {change.field} : {change.before} → {change.after}
            </li>
          ))}
        </ul>
      ) : null}
      {row.href ? (
        <Link href={row.href} className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold underline">
          {row.entity_type === "dossier" ? "Ouvrir le dossier" : row.entity_type === "client" ? "Ouvrir la fiche" : "Ouvrir"}
        </Link>
      ) : null}
    </div>
  );
}

function JournalPath({ rows }: { rows: JournalRow[] }) {
  const byActor = new Map<string, JournalRow[]>();
  for (const row of [...rows].reverse()) {
    const list = byActor.get(row.actor) || [];
    list.push(row);
    byActor.set(row.actor, list);
  }
  return (
    <details className="admin-af-card rounded-2xl">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-5 py-3 text-sm font-semibold text-[var(--admin-navy)] [&::-webkit-details-marker]:hidden">
        Parcours
        <span className="text-muted">Dans l’ordre</span>
      </summary>
      <div className="space-y-4 border-t border-[var(--border)] px-5 py-4">
        {[...byActor.entries()].map(([actor, list]) => (
          <section key={actor}>
            <h3 className="font-display text-sm font-bold text-[var(--admin-navy)]">{actor}</h3>
            <ol className="mt-2 space-y-3 border-l border-[var(--admin-gold)]/70 pl-4">
              {list.map((row) => (
                <li key={row.seq}>
                  <JournalLine row={row} />
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </details>
  );
}
