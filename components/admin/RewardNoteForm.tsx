"use client";

import { FormEvent, useState } from "react";
import { pushActionNotice } from "@/components/crm/ActionNotice";

export function RewardNoteForm({ id, note }: { id: string; note: string }) {
  const [value, setValue] = useState(note);
  const [pending, setPending] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      const response = await fetch("/api/admin/inscriptions/parrainages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, note: value }),
      });
      if (!response.ok) {
        pushActionNotice("error", "La note n’a pas été enregistrée.");
        return;
      }
      pushActionNotice("ok", "Note enregistrée.");
    } catch {
      pushActionNotice("error", "Connexion interrompue. Réessayez.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-2 flex flex-wrap items-center gap-2">
      <input
        className="min-h-11 min-w-48 flex-1 rounded-xl border border-[var(--border)] px-3 py-2"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="Récompense, note libre"
        aria-label="Note de récompense"
        disabled={pending}
      />
      <button
        type="submit"
        disabled={pending}
        className="admin-tap inline-flex min-h-11 items-center rounded-full border border-[var(--border)] px-4 text-sm font-semibold disabled:opacity-50"
      >
        {pending ? "Enregistrement…" : "Enregistrer"}
      </button>
    </form>
  );
}
