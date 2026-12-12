import Link from "next/link";
import { EmptyState } from "@/components/crm/ui";
import type { CoherenceFinding, CoherenceReport } from "@/lib/crm/coherence";
import { formatDateFr } from "@/lib/crm/money";
import { dossierFaceLabel } from "@/lib/crm/dossier-status";

function countLabel(report: CoherenceReport) {
  if (!report.findings.length) return "Rien à signaler";
  const parts = [];
  if (report.critique) parts.push(`${report.critique} critique${report.critique > 1 ? "s" : ""}`);
  if (report.aVerifier) parts.push(`${report.aVerifier} à vérifier`);
  return parts.join(" · ");
}

function FindingList({ findings }: { findings: CoherenceFinding[] }) {
  return (
    <ul className="space-y-2">
      {findings.map((row) => (
        <li key={`${row.code}-${row.detail}`} className="flex gap-3 text-sm">
          <span
            className={`mt-0.5 inline-flex h-fit shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${
              row.severity === "critique"
                ? "bg-[var(--admin-navy)] text-white"
                : "bg-[#f8f3eb] text-[var(--admin-navy)] ring-1 ring-[var(--admin-gold)]"
            }`}
          >
            {row.severity === "critique" ? "Critique" : "À vérifier"}
          </span>
          <span>
            <span className="font-semibold text-[var(--admin-navy)]">{row.titre}. </span>
            <span className="text-[var(--admin-navy)]">{row.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Bloc de la fiche dossier. */
export function CoherenceBlock({ report }: { report: CoherenceReport | null }) {
  return (
    <section aria-label="Contrôle du dossier" className="rounded-3xl border border-[var(--border)] bg-white px-5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold text-[var(--admin-navy)]">Contrôle</h2>
        {report?.sous48h && report.visible ? (
          <span className="inline-flex rounded-full bg-[var(--admin-navy)] px-2.5 py-0.5 text-xs font-semibold text-white">
            Départ sous 48 h
          </span>
        ) : null}
        {report ? (
          <span className="text-sm text-muted">{countLabel(report)}</span>
        ) : (
          <span className="text-sm text-muted">Le contrôle n’a pas pu être lu.</span>
        )}
        <Link href="/admin/reservations?vue=controle" className="ml-auto text-sm font-semibold text-[var(--admin-navy)] underline">
          Départs à contrôler
        </Link>
      </div>
      {report?.findings.length ? (
        <div className="mt-3">
          <FindingList findings={report.findings} />
        </div>
      ) : report ? (
        <p className="mt-2 text-sm text-muted">Dates, voyageurs, passeports, cartes, prix et encaissements sont cohérents.</p>
      ) : null}
    </section>
  );
}

/** Liste des dossiers qui ont au moins un écart, Visible et sous 48 h en tête. */
export function CoherenceList({
  reports,
  jours,
  tronque,
  indisponible = false,
}: {
  reports: CoherenceReport[];
  jours: number;
  tronque: boolean;
  indisponible?: boolean;
}) {
  return (
    <section aria-label="Dossiers à contrôler" className="space-y-4">
      <p className="max-w-3xl text-sm text-muted">
        Départs des {jours} prochains jours. Les séjours Visible qui partent sous 48 h sont en tête. Le contrôle lit les
        dossiers ensemble, sans recalculer la comptabilité un par un.
      </p>
      {indisponible ? <p className="text-sm font-semibold text-[var(--admin-navy)]">Le contrôle n’a pas pu être lu.</p> : null}
      {tronque ? (
        <p className="text-sm font-semibold text-[var(--admin-navy)]">
          La liste s’arrête aux 60 prochains départs de la fenêtre.
        </p>
      ) : null}
      {!indisponible && reports.length > 0 ? (
        <ul className="space-y-3">
          {reports.map((report) => (
            <li key={report.bookingId} className="rounded-3xl border border-[var(--border)] bg-white px-5 py-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <Link href={`/admin/reservations/${report.bookingId}`} className="font-semibold text-[var(--admin-navy)] underline">
                  {report.reference}
                </Link>
                <span className="text-[var(--admin-navy)]">{report.title}</span>
                <span className="text-sm text-muted">
                  {report.startDate ? formatDateFr(report.startDate) : "Date à confirmer"}
                </span>
                <span className="text-sm font-semibold text-[var(--admin-navy)]">
                  {dossierFaceLabel({ status: report.visible ? "confirmed" : "draft", visible_to_client: report.visible })}
                </span>
                {report.visible && report.sous48h ? (
                  <span className="inline-flex rounded-full bg-[var(--admin-navy)] px-2.5 py-0.5 text-xs font-semibold text-white">
                    Sous 48 h
                  </span>
                ) : null}
                <span className="text-sm text-muted">{countLabel(report)}</span>
              </div>
              <div className="mt-3">
                <FindingList findings={report.findings.slice(0, 4)} />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {!indisponible && reports.length === 0 ? (
        <EmptyState title="Rien à signaler" description="Aucun écart sur les départs de cette fenêtre." />
      ) : null}
    </section>
  );
}
