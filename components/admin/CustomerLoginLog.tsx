import Link from "next/link";
import { Icon } from "@/components/crm/icons";
import { tellActivity, type StorySegment } from "@/lib/crm/activity-story";
import { isStripeSystemActivity } from "@/lib/crm/customer-activity";
import { formatCustomerLoginAt, loginMethodLabel } from "@/lib/crm/customer-login";
import type { CrmCustomerActivity, CrmCustomerLogin } from "@/lib/crm/types";

const VISIBLE = 8;

type Line = {
  id: string;
  at: string;
  action: string;
  summary: string;
  detail: string | null;
  path: string | null;
};

function activityLines(logins: CrmCustomerLogin[], activity: CrmCustomerActivity[]): Line[] {
  return [
    ...logins.map((login) => ({
      id: `login-${login.id}`,
      at: login.created_at,
      action: "login",
      summary: `Connexion · ${loginMethodLabel(login.method)}`,
      detail: null,
      path: null,
    })),
    ...activity.filter((row) => !isStripeSystemActivity(row)).map((row) => ({
      id: `act-${row.id}`,
      at: row.created_at,
      action: row.action,
      summary: row.summary,
      detail: row.detail,
      path: row.path,
    })),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

function ActivityItem({ line, name }: { line: Line; name: string }) {
  const when = formatCustomerLoginAt(line.at);
  const story = tellActivity({
    name,
    action: line.action,
    summary: line.summary,
    detail: line.detail,
    path: line.path,
  });
  return (
    <li className="flex items-baseline justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="break-words font-medium text-[var(--admin-navy)]">
          <StoryBits segments={story.segments} />
        </p>
        {story.changes.length ? (
          <ul className="mt-0.5 space-y-0.5 text-sm text-[var(--admin-navy)]/80">
            {story.changes.map((change) => (
              <li key={`${change.field}-${change.after}`} className="break-words">
                {change.field} : {change.before} → {change.after}
              </li>
            ))}
          </ul>
        ) : story.aside ? (
          <p className="break-words text-sm text-[var(--admin-navy)]/70">{story.aside}</p>
        ) : null}
      </div>
      <p className="shrink-0 text-xs text-muted first-letter:uppercase">{when}</p>
    </li>
  );
}

function StoryBits({ segments }: { segments: StorySegment[] }) {
  return (
    <>
      {segments.map((part, index) =>
        part.kind === "link" ? (
          <Link key={`${part.href}-${index}`} href={part.href} className="underline">
            {part.text}
          </Link>
        ) : (
          <span key={`${part.text}-${index}`}>{part.text}</span>
        )
      )}
    </>
  );
}

export function CustomerLoginLog({
  logins,
  activity = [],
  name = "Le client",
}: {
  logins: CrmCustomerLogin[];
  activity?: CrmCustomerActivity[];
  name?: string;
}) {
  const lines = activityLines(logins, activity);
  const recent = lines.slice(0, VISIBLE);
  const older = lines.slice(VISIBLE);
  const latest = lines[0];
  const latestWhen = latest ? formatCustomerLoginAt(latest.at) : "";
  return (
    <details className="admin-af-card group rounded-3xl">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden [&::marker]:content-none">
        <span className="min-w-0">
          <span className="block font-display text-lg font-bold text-[var(--admin-navy)]">Activité</span>
          {latest ? (
            <span className="mt-0.5 block break-words text-sm text-muted first-letter:uppercase">
              {tellActivity({ name, action: latest.action, summary: latest.summary, detail: latest.detail, path: latest.path }).text}
              {latestWhen ? ` · ${latestWhen}` : ""}
            </span>
          ) : (
            <span className="mt-0.5 block truncate text-sm text-muted">Aucune activité.</span>
          )}
        </span>
        <Icon name="expand_more" className="h-4 w-4 shrink-0 text-[var(--admin-navy)] transition-transform group-open:rotate-180" />
      </summary>
      {lines.length ? (
        <div className="border-t border-[var(--border)] px-5 pb-3">
          <ol className="divide-y divide-border text-sm">
            {recent.map((line) => (
              <ActivityItem key={line.id} line={line} name={name} />
            ))}
          </ol>
          {older.length ? (
            <details className="group/older mt-2">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--admin-navy)] [&::-webkit-details-marker]:hidden [&::marker]:content-none">
                <span>
                  {older.length === 1 ? "1 événement plus ancien" : `${older.length} événements plus anciens`}
                </span>
                <Icon name="expand_more" className="h-4 w-4 shrink-0 transition-transform group-open/older:rotate-180" />
              </summary>
              <ol className="divide-y divide-border text-sm">
                {older.map((line) => (
                  <ActivityItem key={line.id} line={line} name={name} />
                ))}
              </ol>
            </details>
          ) : null}
        </div>
      ) : (
        <p className="border-t border-[var(--border)] px-5 py-4 text-sm text-muted">
          Elle apparaîtra dès que le titulaire ouvrira l’espace ou y fera quelque chose.
        </p>
      )}
    </details>
  );
}
