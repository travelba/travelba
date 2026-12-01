"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export type HotelLinkReviewRow = {
  id: string;
  left: string;
  right: string;
  score: number;
  method: string;
};

export function HotelLinkReview({ rows }: { rows: HotelLinkReviewRow[] }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");

  async function decide(id: string, decision: "confirm" | "reject") {
    setBusy(id);
    setNote("");
    try {
      const response = await fetch("/api/admin/hotel-links", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, decision }),
      });
      const json = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setNote(json?.error || "Le lien n’a pas été enregistré.");
        return;
      }
      router.refresh();
    } catch {
      setNote("Le lien n’a pas été enregistré.");
    } finally {
      setBusy("");
    }
  }

  if (!rows.length) {
    return <p className="mt-6 text-sm text-muted">Aucun lien en attente.</p>;
  }

  return (
    <div className="mt-6">
      {note ? <p className="mb-3 text-sm text-[var(--admin-navy)]">{note}</p> : null}
      <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-[var(--admin-navy)]">{row.left}</p>
              <p className="text-sm text-[var(--admin-navy)]">{row.right}</p>
              <p className="mt-1 text-xs text-muted">
                {row.method} · {row.score}
              </p>
            </div>
            <div className="flex gap-2">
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
                Refuser
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
