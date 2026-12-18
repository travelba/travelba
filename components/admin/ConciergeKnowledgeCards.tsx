"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { pushActionNotice } from "@/components/crm/ActionNotice";
import { conciergeKindLabel } from "@/lib/crm/concierge-kind";

const KINDS = ["service", "tone", "conditions", "faq", "partner", "formality", "example"] as const;

export type KnowledgeCard = { id: string; kind: string; title: string; body: string };

const FIELD = "w-full rounded-2xl border border-[var(--border)] px-3 py-2 text-sm";

/** Cartes du savoir : lecture, modification, suppression. Rien ne part au client. */
export function ConciergeKnowledgeCards({ rows }: { rows: KnowledgeCard[] }) {
  if (!rows.length) return <p className="text-sm text-muted">Aucun texte pour l’instant.</p>;
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <KnowledgeCardRow key={row.id} row={row} />
      ))}
    </ul>
  );
}

function KnowledgeCardRow({ row }: { row: KnowledgeCard }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [kind, setKind] = useState(row.kind);
  const [title, setTitle] = useState(row.title);
  const [content, setContent] = useState(row.body);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/concierge/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, title, content }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        pushActionNotice("error", body?.error || "La modification n’a pas abouti.");
        return;
      }
      pushActionNotice("ok", "Texte mis à jour.");
      setEditing(false);
      router.refresh();
    } catch {
      pushActionNotice("error", "Connexion interrompue. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/concierge/${row.id}`, { method: "DELETE" });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        pushActionNotice("error", body?.error || "La suppression n’a pas abouti.");
        return;
      }
      pushActionNotice("ok", "Texte retiré.");
      router.refresh();
    } catch {
      pushActionNotice("error", "Connexion interrompue. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="admin-af-card rounded-3xl px-5 py-4">
      {editing ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <select value={kind} onChange={(event) => setKind(event.target.value)} aria-label="Type" className={FIELD}>
            {(KINDS as readonly string[]).includes(kind) ? null : <option value={kind}>{conciergeKindLabel(kind)}</option>}
            {KINDS.map((option) => (
              <option key={option} value={option}>
                {conciergeKindLabel(option)}
              </option>
            ))}
          </select>
          <input value={title} onChange={(event) => setTitle(event.target.value)} aria-label="Titre" className={FIELD} />
          <textarea value={content} onChange={(event) => setContent(event.target.value)} aria-label="Texte" rows={5} className={FIELD} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="admin-af-btn admin-tap min-h-10 rounded-full px-4 text-sm disabled:opacity-50">
              {busy ? "Enregistrement…" : "Enregistrer"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setKind(row.kind);
                setTitle(row.title);
                setContent(row.body);
              }}
              className="text-sm font-semibold text-[var(--admin-navy)]"
            >
              Annuler
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9e7e51]">
            {conciergeKindLabel(row.kind)} · {row.title}
          </p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--admin-navy)]">{row.body}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" onClick={() => setEditing(true)} className="text-sm font-semibold text-[var(--admin-navy)] underline-offset-2 hover:underline">
              Modifier
            </button>
            {confirming ? (
              <>
                <button type="button" disabled={busy} onClick={() => void remove()} className="text-sm font-semibold text-[var(--admin-red)]">
                  {busy ? "Suppression…" : "Confirmer la suppression"}
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="text-sm font-semibold text-muted">
                  Annuler
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setConfirming(true)} className="text-sm font-semibold text-[var(--admin-red)]">
                Supprimer
              </button>
            )}
          </div>
        </>
      )}
    </li>
  );
}
