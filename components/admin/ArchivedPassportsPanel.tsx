"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { countryName, resolveNationality } from "@/lib/crm/countries";
import { documentExpiryStatus } from "@/lib/crm/identity";
import { formatDateFr } from "@/lib/crm/money";
import type { CrmTravelDocument } from "@/lib/crm/types";
import { BusyBar } from "@/components/crm/BusyBar";

export function ArchivedPassportsPanel({
  customerId,
  documents,
  holderName,
  companionNames,
}: {
  customerId: string;
  documents: CrmTravelDocument[];
  holderName: string;
  companionNames: Record<string, string>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function restore(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch("/api/admin/travel-documents/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, customer_id: customerId }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(body?.error || "Restauration impossible");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Restauration impossible");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="admin-af-card rounded-3xl px-5 py-4">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span>
          <span className="block font-display text-lg font-bold text-[var(--admin-navy)]">Archivés</span>
          <span className="mt-0.5 block text-sm text-muted">
            {documents.length
              ? `${documents.length} passeport${documents.length > 1 ? "s" : ""} archivé${documents.length > 1 ? "s" : ""}`
              : "Aucun passeport archivé"}
          </span>
        </span>
        <span className="text-sm font-semibold text-[var(--admin-navy)]">{open ? "Masquer" : "Afficher"}</span>
      </button>
      {open ? (
        <div className="mt-3 border-t border-[var(--border)] pt-3">
          <BusyBar active={Boolean(busyId)} label="Restauration…" />
          {error ? <p className="mb-2 text-sm text-accent">{error}</p> : null}
          {documents.length ? (
            <ul className="divide-y divide-border text-sm">
              {documents.map((doc) => {
                const holder = doc.companion_id ? companionNames[doc.companion_id] || "Accompagnateur" : holderName;
                const nationality = countryName(resolveNationality(doc.nationality)) || "Nationalité à vérifier";
                const expiry = documentExpiryStatus(doc.expires_on);
                return (
                  <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <span>
                      <span className="block font-semibold text-[var(--admin-navy)]">{holder}</span>
                      <span className="block text-muted">
                        {nationality}
                        {doc.expires_on ? ` · expire le ${formatDateFr(doc.expires_on)}` : ""}
                        {expiry.label === "Expiré" ? " · Expiré" : ""}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => void restore(doc.id)}
                      className="inline-flex min-h-10 items-center rounded-full border border-[var(--border)] px-4 text-sm font-semibold text-[var(--admin-navy)]"
                    >
                      Restaurer
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted">Les passeports archivés restent ici. Rien n’est supprimé.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
