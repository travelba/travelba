"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Icon } from "@/components/crm/icons";
import {
  ACTIVITY_KIND_LABELS,
  ACTIVITY_KINDS,
  activitySessions,
  groupConsultations,
  tellActivity,
  type ActivityKind,
  type StorySegment,
} from "@/lib/crm/activity-story";
import { addIsoDays } from "@/lib/crm/dates";
import {
  filterHotelActivityFeed,
  type ClientActivityEvent,
  type ClientActivityGroup,
  type ClientActivityRow,
} from "@/lib/crm/client-activity-feed";

type Period = "recent" | "aujourd'hui" | "hier" | "sept";
type Vue = "journal" | "session";

/** Connexions et visites de l’espace client, sur le tableau de bord agence. */
export function ClientActivity({
  groups,
  today,
  initialOpen = [],
  collapsed = false,
  initialVue = "journal",
}: {
  groups: ClientActivityGroup[];
  /** Jour civil à Paris (`yyyy-mm-dd`). Seuls aujourd’hui et hier sont ouverts. */
  today: string;
  initialOpen?: string[];
  /** Replié au premier rendu : le titre et le compteur du jour restent, le détail s’ouvre au clic. */
  collapsed?: boolean;
  initialVue?: Vue;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(initialOpen.map((id) => [id, true]))
  );
  const [expanded, setExpanded] = useState(!collapsed);
  const [filtre, setFiltre] = useState<"tout" | "hotels">("tout");
  const [personne, setPersonne] = useState("");
  const [dossier, setDossier] = useState("");
  const [kind, setKind] = useState<"" | ActivityKind>("");
  const [periode, setPeriode] = useState<Period>("recent");
  const [vue, setVue] = useState<Vue>(initialVue);
  const base = filtre === "hotels" ? filterHotelActivityFeed(groups) : groups;
  const shown = useMemo(
    () => filterActivity(base, { personne, dossier, kind, periode, today }),
    [base, personne, dossier, kind, periode, today]
  );
  const yesterday = addIsoDays(today, -1);
  const recent = shown.filter((group) => group.day === today || group.day === yesterday);
  const older = shown.filter((group) => group.day !== today && group.day !== yesterday);
  const todayCount = recent.find((group) => group.day === today)?.rows.length || 0;
  const narrowed = periode !== "recent";

  return (
    <section aria-labelledby="activite-clients-titre">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="activite-clients-titre" className="font-display text-lg font-bold text-[var(--admin-navy)]">
          Activité clients
        </h2>
        {todayCount ? (
          <p className="text-sm font-semibold text-[var(--admin-gold-dark)]">
            {todayCount === 1 ? "1 aujourd’hui" : `${todayCount} aujourd’hui`}
          </p>
        ) : null}
        {collapsed ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls="activite-clients-detail"
            onClick={() => setExpanded((value) => !value)}
            className="admin-tap ml-auto inline-flex items-center gap-1 text-sm font-semibold text-[var(--admin-navy)] underline"
          >
            {expanded ? "Replier" : "Voir"}
            <Icon name="expand_more" className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} />
          </button>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-muted">
        {filtre === "hotels"
          ? "Recherches et gestes dans Hôtels, aujourd’hui et hier."
          : "Connexions et visites de l’espace client, aujourd’hui et hier."}
      </p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filtrer l’activité">
        {(
          [
            ["tout", "Tout"],
            ["hotels", "Recherches hôtels"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filtre === key}
            onClick={() => setFiltre(key)}
            className={`min-h-11 rounded-full px-4 text-sm font-semibold ${
              filtre === key
                ? "bg-[var(--admin-navy)] text-white"
                : "bg-white text-[var(--admin-navy)] ring-1 ring-[#e5e0d4]"
            }`}
          >
            {label}
          </button>
        ))}
        {(
          [
            ["journal", "Journal"],
            ["session", "Session"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={vue === key}
            onClick={() => setVue(key)}
            className={`min-h-11 rounded-full px-4 text-sm font-semibold ${
              vue === key
                ? "bg-[var(--admin-navy)] text-white"
                : "bg-white text-[var(--admin-navy)] ring-1 ring-[#e5e0d4]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Personne
          <input
            value={personne}
            onChange={(event) => setPersonne(event.target.value)}
            placeholder="Nom"
            className="min-h-11 rounded-xl border border-[#e5e0d4] bg-white px-3 text-sm font-medium text-[var(--admin-navy)]"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Dossier
          <input
            value={dossier}
            onChange={(event) => setDossier(event.target.value)}
            placeholder="Référence ou séjour"
            className="min-h-11 rounded-xl border border-[#e5e0d4] bg-white px-3 text-sm font-medium text-[var(--admin-navy)]"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Type d’action
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value as "" | ActivityKind)}
            className="min-h-11 rounded-xl border border-[#e5e0d4] bg-white px-3 text-sm font-medium text-[var(--admin-navy)]"
          >
            <option value="">Tous</option>
            {ACTIVITY_KINDS.map((item) => (
              <option key={item} value={item}>
                {ACTIVITY_KIND_LABELS[item]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Période
          <select
            value={periode}
            onChange={(event) => setPeriode(event.target.value as Period)}
            className="min-h-11 rounded-xl border border-[#e5e0d4] bg-white px-3 text-sm font-medium text-[var(--admin-navy)]"
          >
            <option value="recent">Aujourd’hui et hier</option>
            <option value="aujourd'hui">Aujourd’hui</option>
            <option value="hier">Hier</option>
            <option value="sept">7 jours</option>
          </select>
        </label>
      </div>

      <div id="activite-clients-detail" hidden={!expanded}>
        {vue === "session" ? (
          <SessionBoard groups={shown} />
        ) : shown.length && (narrowed ? shown : recent).length ? (
          <div className="mt-3 overflow-hidden rounded-2xl border border-[#e5e0d4] bg-white">
            <ActivityDays groups={narrowed ? shown : recent} open={open} setOpen={setOpen} />
            {!narrowed && older.length ? <OlderActivity groups={older} open={open} setOpen={setOpen} hotels={filtre === "hotels"} /> : null}
          </div>
        ) : (
          <>
            <div className="mt-3 rounded-2xl border border-[var(--admin-gold)]/30 bg-[#f8f4ed] px-5 py-8">
              <p className="font-display text-base font-bold text-[var(--admin-navy)]">
                {filtre === "hotels" ? "Aucune recherche hôtel" : personne || dossier || kind ? "Aucun geste" : "Aucune connexion"}
              </p>
              <p className="mt-1 max-w-md text-sm leading-relaxed text-muted">
                {filtre === "hotels"
                  ? "Aucune recherche hôtel aujourd’hui ni hier."
                  : personne || dossier || kind
                    ? "Aucun geste pour ces filtres."
                    : "Aucune connexion aujourd’hui ni hier."}
              </p>
            </div>
            {!narrowed ? <OlderActivity groups={older} open={open} setOpen={setOpen} bare hotels={filtre === "hotels"} /> : null}
          </>
        )}
      </div>
    </section>
  );
}

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

function filterActivity(
  groups: ClientActivityGroup[],
  filters: { personne: string; dossier: string; kind: "" | ActivityKind; periode: Period; today: string }
) {
  const person = fold(filters.personne.trim());
  const folder = fold(filters.dossier.trim());
  const yesterday = addIsoDays(filters.today, -1);
  const next: ClientActivityGroup[] = [];
  for (const group of groups) {
    if (filters.periode === "aujourd'hui" && group.day !== filters.today) continue;
    if (filters.periode === "hier" && group.day !== yesterday) continue;
    const rows: ClientActivityRow[] = [];
    for (const row of group.rows) {
      if (person && !fold(row.name).includes(person)) continue;
      const events = row.events.filter((event) => {
        if (filters.kind) {
          const story = tellActivity({
            name: row.name,
            action: event.action,
            summary: event.summary || event.text,
            detail: event.detail,
            path: event.path,
          });
          if (story.kind !== filters.kind) return false;
        }
        if (!folder) return true;
        const blob = fold(
          [event.summary, event.text, event.detail || "", event.bookingLabel || "", ...row.dossiers.map((item) => item.label)].join(" ")
        );
        return blob.includes(folder);
      });
      if (!events.length) continue;
      const dossiers = folder
        ? row.dossiers.filter((item) => fold(item.label).includes(folder) || events.some((event) => event.bookingId === item.id))
        : row.dossiers;
      rows.push({ ...row, events, dossiers });
    }
    if (rows.length) next.push({ ...group, rows });
  }
  return next;
}

function OlderActivity({
  groups,
  open,
  setOpen,
  bare = false,
  hotels = false,
}: {
  groups: ClientActivityGroup[];
  open: Record<string, boolean>;
  setOpen: (value: Record<string, boolean> | ((current: Record<string, boolean>) => Record<string, boolean>)) => void;
  bare?: boolean;
  hotels?: boolean;
}) {
  return (
    <details className={bare ? "group/more mt-3" : "group/more border-t border-[#e5e0d4]"}>
      <summary
        className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-[var(--admin-navy)] [&::-webkit-details-marker]:hidden [&::marker]:content-none ${
          bare
            ? "rounded-2xl border border-[#e5e0d4] bg-white px-4 py-3"
            : "bg-[#f8f4ed] px-4 py-3"
        }`}
      >
        <span className="group-open/more:hidden">Voir plus</span>
        <span className="hidden group-open/more:inline">Voir moins</span>
        <Icon name="expand_more" className="h-4 w-4 shrink-0 transition-transform group-open/more:rotate-180" />
      </summary>
      {groups.length ? (
        <div className={bare ? "mt-3 overflow-hidden rounded-2xl border border-[#e5e0d4] bg-white" : ""}>
          <ActivityDays groups={groups} open={open} setOpen={setOpen} />
        </div>
      ) : (
        <p className="px-4 py-3 text-sm text-muted">
          {hotels ? "Aucune recherche hôtel les jours précédents." : "Aucune connexion les jours précédents."}
        </p>
      )}
    </details>
  );
}

function ActivityDays({
  groups,
  open,
  setOpen,
}: {
  groups: ClientActivityGroup[];
  open: Record<string, boolean>;
  setOpen: (value: Record<string, boolean> | ((current: Record<string, boolean>) => Record<string, boolean>)) => void;
}) {
  return (
    <>
      {groups.map((group) => (
        <section
          key={group.day}
          aria-labelledby={`activite-jour-${group.day}`}
          className="border-t border-[#e5e0d4] first:border-t-0"
        >
          <h3
            id={`activite-jour-${group.day}`}
            className="bg-[#f8f4ed] px-4 py-3 font-display text-sm font-bold text-[var(--admin-navy)]"
          >
            <span className="text-[var(--admin-gold-dark)]">{group.label}</span>
          </h3>
          <ul className="divide-y divide-[#efeae0]">
            {group.rows.map((row) => (
              <ActivityRow key={row.id} row={row} open={Boolean(open[row.id])} setOpen={setOpen} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function ActivityRow({
  row,
  open,
  setOpen,
}: {
  row: ClientActivityRow;
  open: boolean;
  setOpen: (value: Record<string, boolean> | ((current: Record<string, boolean>) => Record<string, boolean>)) => void;
}) {
  const panelId = `activite-detail-${row.id}`;
  const lines = groupConsultations(row.events);
  return (
    <li>
      <div className="px-4 pt-4">
        <Link
          href={row.href}
          className="block break-words font-display text-base font-bold leading-snug text-[var(--admin-navy)] hover:text-[var(--admin-lagoon)]"
        >
          {row.name}
        </Link>
        <button
          type="button"
          className="mt-1 flex min-h-11 w-full items-center gap-3 text-left"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((current) => ({ ...current, [row.id]: !current[row.id] }))}
        >
          <span className="min-w-0 flex-1 break-words text-sm leading-snug text-muted">{row.meta}</span>
          <span className="sr-only">{open ? "Masquer le détail" : "Afficher le détail"}</span>
          <Icon
            name="expand_more"
            className={`h-5 w-5 shrink-0 text-[var(--admin-navy)] transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
      </div>
      {row.dossiers.length ? (
        <ul className="flex flex-wrap gap-1.5 px-4 pb-4">
          {row.dossiers.map((dossier) => (
            <li key={dossier.id} className="max-w-full">
              <Link
                href={dossier.href}
                className="inline-block max-w-full break-words rounded-full bg-[#f8f4ed] px-2.5 py-1 text-xs font-semibold leading-snug text-[var(--admin-navy)] ring-1 ring-[var(--admin-gold)]/40"
              >
                {dossier.label}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="h-3" />
      )}
      {open ? (
        <div id={panelId} className="border-t border-[#efeae0] bg-[#fbfaf7] px-4 py-4">
          {lines.length ? (
            <ol className="ml-1 space-y-4 border-l border-[var(--admin-gold)]/70 pl-4">
              {lines.map((line) => (
                <StoryLine key={line.ids[0]} row={row} event={line} count={line.count} times={line.times} />
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted">Aucun geste enregistré pour cette journée.</p>
          )}
        </div>
      ) : null}
    </li>
  );
}

function StoryLine({
  row,
  event,
  count,
  times,
}: {
  row: ClientActivityRow;
  event: ClientActivityEvent;
  count: number;
  times: string[];
}) {
  const story = tellActivity({
    name: row.name,
    action: event.action,
    summary: event.summary || event.text,
    detail: event.detail,
    path: event.path,
    clientHref: row.href,
    booking:
      event.bookingHref && event.bookingLabel ? { label: event.bookingLabel, href: event.bookingHref } : null,
    count,
    times,
  });
  return (
    <li data-activity-line={story.kind}>
      <p className="text-xs font-semibold tabular-nums text-[var(--admin-gold-dark)]">
        {count > 1 ? times.join(", ") : event.time}
      </p>
      <p className="mt-0.5 break-words text-sm font-medium leading-snug text-[var(--admin-navy)]">
        <StoryText segments={story.segments} />
      </p>
      {story.changes.length ? (
        <ul className="mt-1 space-y-0.5 text-sm leading-snug text-[var(--admin-navy)]">
          {story.changes.map((change) => (
            <li key={`${change.field}-${change.before}-${change.after}`} className="break-words">
              {change.field} : {change.before} → {change.after}
            </li>
          ))}
        </ul>
      ) : null}
      {story.aside ? <p className="mt-0.5 break-words text-sm leading-snug text-muted">{story.aside}</p> : null}
    </li>
  );
}

function StoryText({ segments }: { segments: StorySegment[] }) {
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

function SessionBoard({ groups }: { groups: ClientActivityGroup[] }) {
  const people = sessionPeople(groups);
  if (!people.length) {
    return <p className="mt-3 text-sm text-muted">Aucun parcours pour ces filtres.</p>;
  }
  return (
    <div className="mt-3 space-y-3">
      {people.map((person) => (
        <section key={person.href} className="overflow-hidden rounded-2xl border border-[#e5e0d4] bg-white">
          <h3 className="bg-[#f8f4ed] px-4 py-3 font-display text-sm font-bold text-[var(--admin-navy)]">
            <Link href={person.href} className="underline">
              {person.name}
            </Link>
          </h3>
          <div className="space-y-4 px-4 py-4">
            {person.sessions.map((session) => (
              <div key={session.id}>
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--admin-gold-dark)]">{session.title}</p>
                <ol className="ml-1 mt-2 space-y-4 border-l border-[var(--admin-gold)]/70 pl-4">
                  {groupConsultations(session.events).map((line) => (
                    <StoryLine key={line.ids[0]} row={person.row} event={line} count={line.count} times={line.times} />
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function sessionPeople(groups: ClientActivityGroup[]) {
  const order = [...groups].sort((a, b) => a.day.localeCompare(b.day));
  const people = new Map<string, { name: string; href: string; row: ClientActivityRow; events: ClientActivityEvent[] }>();
  for (const group of order) {
    for (const row of group.rows) {
      const current = people.get(row.href) || { name: row.name, href: row.href, row, events: [] };
      current.events.push(...row.events);
      people.set(row.href, current);
    }
  }
  return [...people.values()].map((person) => ({
    ...person,
    sessions: activitySessions(person.events),
  }));
}
