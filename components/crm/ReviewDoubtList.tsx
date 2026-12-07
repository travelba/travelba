"use client";

import { Icon } from "@/components/crm/icons";
import type { ReviewFinding, ReviewField } from "@/lib/crm/review-doubt";

export type ReviewDoubtRow = {
  key: string;
  itemId?: string;
  label: string;
  findings: ReviewFinding[];
};

function FieldLine({ field }: { field: ReviewField }) {
  return (
    <div className="min-w-0">
      <p className="font-semibold text-[var(--admin-navy)]">{field.label}</p>
      {field.value ? (
        <p className="break-words text-[var(--admin-navy)]">
          {field.value_label ? <span className="text-muted">{field.value_label} : </span> : <span className="text-muted">Valeur lue : </span>}
          {field.value}
        </p>
      ) : null}
      {field.alternative ? (
        <p className="break-words text-[var(--admin-navy)]">
          {field.alternative_label ? (
            <span className="text-muted">{field.alternative_label} : </span>
          ) : (
            <span className="text-muted">Autre valeur : </span>
          )}
          {field.alternative}
        </p>
      ) : null}
    </div>
  );
}

function FindingBody({ finding }: { finding: ReviewFinding }) {
  const source = finding.source;
  const urls = source?.urls?.length ? source.urls : source?.url ? [source.url] : [];
  return (
    <div className="space-y-2 border-t border-[var(--border)] pt-2 text-sm text-[var(--admin-navy)]">
      <p>
        <span className="font-semibold">Raison. </span>
        {finding.reason}
      </p>
      {finding.fields.length ? (
        <div className="space-y-2">
          <p className="font-semibold">Champs</p>
          {finding.fields.map((field) => (
            <FieldLine key={`${finding.code}-${field.key}`} field={field} />
          ))}
        </div>
      ) : (
        <p>Aucun champ n’est cité. La carte entière est concernée.</p>
      )}
      {source ? (
        <div className="space-y-1">
          <p className="font-semibold">Source</p>
          {source.file ? <p className="break-words">Fichier : {source.file}</p> : null}
          {source.page ? <p>Page {source.page}</p> : null}
          {source.excerpt ? (
            <p className="break-words border-l-2 border-[var(--admin-gold)] pl-2 text-[var(--admin-navy)]">{source.excerpt}</p>
          ) : null}
          {urls.map((url) => (
            <a key={url} href={url} target="_blank" rel="noreferrer" className="block break-all underline">
              {url}
            </a>
          ))}
        </div>
      ) : (
        <p>Aucune source n’a été enregistrée.</p>
      )}
      <p>
        <span className="font-semibold">Action. </span>
        {finding.action}
      </p>
    </div>
  );
}

export function ReviewDoubtList({
  rows,
  onValidate,
  onValidateAll,
  onOpen,
  busy = false,
}: {
  rows: ReviewDoubtRow[];
  onValidate?: (itemId: string) => void;
  /** Lève le marqueur de toutes les cartes listées. Absent : pas de bouton (relecture avant enregistrement). */
  onValidateAll?: () => void;
  onOpen?: (itemId: string) => void;
  busy?: boolean;
}) {
  if (!rows.length) return null;
  return (
    <section aria-labelledby="review-doubt-title" className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id="review-doubt-title" className="font-semibold text-[var(--admin-navy)]">
          Lecture douteuse
        </p>
        {onValidateAll ? (
          <button
            type="button"
            disabled={busy}
            onClick={onValidateAll}
            className="admin-tap inline-flex h-11 items-center rounded-full border border-accent/40 bg-white px-3 text-xs font-semibold text-[var(--admin-navy)] disabled:opacity-40 lg:h-8"
          >
            Tout valider
          </button>
        ) : null}
      </div>
      <div className="space-y-2">
        {rows.map((row) => (
          <details key={row.key} className="group rounded-2xl bg-[var(--admin-peach)] px-3 py-2">
            <summary className="flex cursor-pointer list-none items-start gap-2 [&::-webkit-details-marker]:hidden">
              <Icon
                name="expand_more"
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--admin-navy)] transition group-open:rotate-180 motion-reduce:transition-none"
              />
              <span className="min-w-0">
                <span className="font-semibold text-[var(--admin-navy)]">{row.label}</span>
                <span className="mt-0.5 block break-words text-[var(--admin-navy)]">
                  {row.findings.map((finding) => finding.reason).join(" ")}
                </span>
              </span>
            </summary>
            <div className="mt-2 space-y-3 pl-6">
              {row.findings.map((finding) => (
                <FindingBody key={finding.code} finding={finding} />
              ))}
              {row.itemId && (onOpen || onValidate) ? (
                <div className="flex flex-wrap gap-2">
                  {onOpen ? (
                    <button
                      type="button"
                      onClick={() => onOpen(row.itemId || "")}
                      className="admin-tap inline-flex h-11 items-center rounded-full bg-white px-3 text-xs font-semibold text-[var(--admin-navy)] ring-1 ring-[var(--border)] lg:h-8"
                    >
                      Ouvrir la carte
                    </button>
                  ) : null}
                  {onValidate ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onValidate(row.itemId || "")}
                      className="admin-tap inline-flex h-11 items-center rounded-full bg-[var(--admin-navy)] px-3 text-xs font-semibold text-white disabled:opacity-40 lg:h-8"
                    >
                      Valider
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
