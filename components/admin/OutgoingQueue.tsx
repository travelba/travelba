"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { OutgoingRow } from "@/components/admin/OutgoingAttach";
import { formatMoney } from "@/lib/crm/money";
import { safePointBody, safePointLabel, safePointLines, safePointTotal } from "@/lib/crm/safe-point";
import type { OutgoingLine } from "@/lib/crm/trip-costs";

/** File des sorties à rattacher : d’abord celles qui ont une proposition, puis les autres. */
export function OutgoingQueue({ lines }: { lines: OutgoingLine[] }) {
  if (!lines.length) {
    return <p className="mt-4 text-sm text-muted">Toutes les sorties sont rattachées à un voyage ou hors voyage.</p>;
  }
  const proposed = lines.filter((line) => line.suggestions.length > 0);
  const others = lines.filter((line) => line.suggestions.length === 0);
  const sure = safePointLines(lines);
  return (
    <div className="mt-3 space-y-6">
      {sure.length ? <BulkPoint lines={sure} /> : null}
      {proposed.length ? (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Avec une proposition</h3>
          <ul className="mt-1">
            {proposed.map((line) => (
              <OutgoingRow key={`${line.source}:${line.id}`} line={line} />
            ))}
          </ul>
        </div>
      ) : null}
      {others.length ? (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Sans proposition</h3>
          <ul className="mt-1">
            {others.map((line) => (
              <OutgoingRow key={`${line.source}:${line.id}`} line={line} />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function BulkPoint({ lines }: { lines: OutgoingLine[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = safePointTotal(lines);
  const label = safePointLabel(lines.length);

  async function pointAll() {
    setBusy(true);
    setError(null);
    let done = 0;
    for (const line of lines) {
      const body = safePointBody(line);
      if (!body) continue;
      try {
        const response = await fetch("/api/admin/comptabilite", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = (await response.json().catch(() => null)) as { error?: string } | null;
        if (!response.ok) {
          setError(
            done
              ? `${done} pointée${done > 1 ? "s" : ""}. ${json?.error || "Le pointage s’est arrêté."}`
              : json?.error || "Le pointage n’a pas abouti."
          );
          setBusy(false);
          if (done) router.refresh();
          return;
        }
        done += 1;
      } catch {
        setError("Connexion interrompue. Réessayez.");
        setBusy(false);
        if (done) router.refresh();
        return;
      }
    }
    setBusy(false);
    setOpen(false);
    router.refresh();
  }

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-white px-4 py-3">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="admin-af-btn admin-tap rounded-full px-4 py-2 text-sm disabled:opacity-50"
      >
        {label}
      </button>
      {open ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-[var(--admin-navy)]">
            Pointer {lines.length} sortie{lines.length > 1 ? "s" : ""} sûre{lines.length > 1 ? "s" : ""}, pour {formatMoney(total)} ?
            Les sorties ambiguës ou sans proposition ne sont pas touchées.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void pointAll()}
              className="admin-tap rounded-full bg-[var(--admin-navy)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Pointage…" : "Confirmer le pointage"}
            </button>
            <button type="button" disabled={busy} onClick={() => setOpen(false)} className="text-sm font-semibold text-[var(--admin-navy)]">
              Annuler
            </button>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-[var(--admin-red)]">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
