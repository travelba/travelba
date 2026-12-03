"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ProposedReviewRow } from "@/lib/crm/hotel-providers/desk-view";

export function HotelSupplierReview({ rows }: { rows: ProposedReviewRow[] }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");

  async function decide(id: string, decision: "confirm" | "reject") {
    setBusy(id);
    setNote("");
    try {
      const response = await fetch("/api/admin/hotels/rapprochements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, decision }),
      });
      const json = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setNote(json?.error || "Le rapprochement n’a pas été enregistré.");
        return;
      }
      router.refresh();
    } catch {
      setNote("Le rapprochement n’a pas été enregistré.");
    } finally {
      setBusy("");
    }
  }

  if (!rows.length) return <p className="mt-6 text-sm text-muted">Aucun rapprochement à valider.</p>;

  return (
    <div className="mt-6 space-y-4">
      {note ? <p className="text-sm text-[var(--admin-navy)]">{note}</p> : null}
      <ul className="space-y-4">
        {rows.map((row) => (
          <li key={row.id} className="rounded-2xl border border-[var(--border)] bg-white p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FicheCard fiche={row.left} />
              <FicheCard fiche={row.right} />
            </div>
            <p className="mt-3 text-xs text-muted">
              {row.method} · score {row.score} · {row.distance}
            </p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={busy === row.id}
                onClick={() => decide(row.id, "confirm")}
                className="rounded-full bg-[var(--admin-navy)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                Confirmer
              </button>
              <button
                type="button"
                disabled={busy === row.id}
                onClick={() => decide(row.id, "reject")}
                className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--admin-navy)] disabled:opacity-50"
              >
                Rejeter
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FicheCard({ fiche }: { fiche: ProposedReviewRow["left"] }) {
  return (
    <div className="rounded-xl bg-[#f7f6f3] p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{fiche.title}</p>
      <p className="mt-1 text-sm font-semibold text-[var(--admin-navy)]">{fiche.name}</p>
      <p className="text-sm text-[var(--admin-navy)]">{[fiche.address, fiche.city].filter(Boolean).join(", ") || "Adresse non renseignée"}</p>
      <p className="mt-1 text-xs text-muted">{fiche.gps}</p>
    </div>
  );
}
