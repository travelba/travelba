"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { BusyBar } from "@/components/crm/BusyBar";
import { CustomerPickField } from "@/components/admin/CustomerPickField";
import { customerDeleteConfirmed } from "@/lib/crm/delete-confirm";
import type { PickableCustomer } from "@/lib/crm/customer-search";

/** Reprend cette fiche sur une autre, puis retire la source. Administrateurs. */
export function MergeCustomersButton({ customerId, name }: { customerId: string; name: string }) {
  const router = useRouter();
  const confirmId = useId();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<PickableCustomer | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [keptName, setKeptName] = useState("");
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = Boolean(target) && Boolean(keptName) && customerDeleteConfirmed(typed, keptName);

  async function preview(next: PickableCustomer) {
    setTarget(next);
    setLines([]);
    setKeptName("");
    setPreviewError(null);
    setTyped("");
    if (next.id === customerId) {
      setPreviewError("Choisissez une autre fiche.");
      return;
    }
    const response = await fetch(`/api/admin/clients/${customerId}/fusionner?cible=${encodeURIComponent(next.id)}`);
    const body = (await response.json().catch(() => null)) as { error?: string; lignes?: string[]; cible?: { nom?: string } } | null;
    if (!response.ok) {
      setPreviewError(body?.error || "Aperçu impossible.");
      return;
    }
    setKeptName(body?.cible?.nom || "");
    setLines(body?.lignes || []);
  }

  async function submit() {
    if (!target || !confirmed) return;
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/admin/clients/${target.id}/fusionner`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ doublon_id: customerId, confirmer: typed }),
    });
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!response.ok) {
      setError(body?.error || "Fusion impossible.");
      return;
    }
    router.push(`/admin/clients/${target.id}`);
    router.refresh();
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="admin-tap text-sm font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline"
      >
        Fusionner avec une autre fiche
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--admin-navy)]/40 p-4 sm:items-center" role="presentation">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="fusion-titre"
        className="max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto rounded-3xl bg-white p-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (confirmed) void submit();
        }}
      >
        <h2 id="fusion-titre" className="font-display text-lg font-bold text-[var(--admin-navy)]">
          Fusionner {name}
        </h2>
        <p className="text-sm text-muted">
          Les dossiers, accompagnants et mouvements de cette fiche passent sur la fiche choisie. {name} est ensuite retirée.
        </p>
        <CustomerPickField
          name="cible"
          label="Fiche conservée"
          selected={target}
          title="Choisir la fiche conservée"
          onPick={(customer) => void preview(customer)}
        />
        {previewError ? <p className="text-sm text-[var(--admin-red)]">{previewError}</p> : null}
        {target && target.id !== customerId && lines.length ? (
          <ul className="space-y-1 rounded-2xl bg-[var(--admin-sky)] px-4 py-3 text-sm text-[var(--admin-navy)]">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
        <label className="block text-sm" htmlFor={confirmId}>
          Nom complet de la fiche conservée
          <input
            id={confirmId}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            className="mt-1 w-full rounded-xl border border-[var(--border)] px-3 py-2"
            autoComplete="off"
          />
        </label>
        {error ? <p className="text-sm text-[var(--admin-red)]">{error}</p> : null}
        <BusyBar active={busy} label="Fusion…" />
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={!confirmed || busy}
            className="admin-tap rounded-full bg-[var(--admin-navy)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            Confirmer la fusion
          </button>
          <button type="button" onClick={() => setOpen(false)} className="text-sm font-semibold text-[var(--admin-navy)]">
            Annuler
          </button>
        </div>
      </form>
    </div>
  );
}
