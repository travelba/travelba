"use client";

import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { BusyBar } from "@/components/crm/BusyBar";
import { formatDateTimeFr } from "@/lib/crm/money";

/**
 * Lien interne du dossier. Rien n’est envoyé.
 * Le choix des coûts est figé à la création du lien.
 * Le parent ne monte le dialogue qu’à l’ouverture : l’état repart de zéro.
 */
export function InternalShareDialog({
  bookingId,
  onClose,
}: {
  bookingId: string;
  onClose: () => void;
}) {
  const titleId = useId();
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const [avecCouts, setAvecCouts] = useState(false);
  const [busy, setBusy] = useState<"idle" | "create" | "revoke">("idle");
  const [url, setUrl] = useState<string | null>(null);
  const [shareId, setShareId] = useState<string | null>(null);
  const [expires, setExpires] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoked, setRevoked] = useState(false);

  async function createLink() {
    setBusy("create");
    setError(null);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/partage-interne`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avec_couts: avecCouts }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Partage impossible.");
      setUrl(typeof json.url === "string" ? json.url : null);
      setShareId(typeof json.partage_id === "string" ? json.partage_id : null);
      setExpires(typeof json.expire_le === "string" ? json.expire_le : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Partage impossible.");
    } finally {
      setBusy("idle");
    }
  }

  async function revoke() {
    if (!shareId) return;
    setBusy("revoke");
    setError(null);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/partage-interne`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ partage_id: shareId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Révocation impossible.");
      setRevoked(true);
      setUrl(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Révocation impossible.");
    } finally {
      setBusy("idle");
    }
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
      setError("Copiez le lien à la main.");
    }
  }

  if (typeof document === "undefined") return null;
  const until = expires ? formatDateTimeFr(expires) : "";

  return createPortal(
    <div
      className="admin-portal fixed inset-0 z-50 flex items-end justify-center bg-[#0b192c]/55 p-3 sm:items-center"
      onClick={() => {
        if (busy === "idle") onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-md overflow-hidden rounded-3xl border border-[#e8e4dc] bg-white text-[#1a1c1a] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="bg-[#faf9f6] px-5 py-4">
          <p id={titleId} className="font-display text-lg font-bold text-[#0b192c]">
            Partager en interne
          </p>
        </div>
        <div className="space-y-4 px-5 py-4">
          <p className="text-sm leading-relaxed text-[#3f3c36]">
            Lien en lecture seule pour un collègue. Rien n’est envoyé. Le client ne voit pas ce séjour, et le dossier
            reste tel quel.
          </p>
          {busy !== "idle" ? <BusyBar label={busy === "revoke" ? "Révocation…" : "Préparation du lien…"} /> : null}
          {url ? (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#5c584f]" htmlFor={`${titleId}-lien`}>
                Lien · valable jusqu’au {until}
                {avecCouts ? " · coûts et marges inclus" : ""}
              </label>
              <input
                id={`${titleId}-lien`}
                readOnly
                value={url}
                className="w-full rounded-xl border border-[#e8e4dc] bg-[#faf9f6] px-3 py-2 text-sm text-[#0b192c]"
              />
            </div>
          ) : null}
          {revoked ? <p className="text-sm font-semibold text-[#0b192c]">Lien révoqué.</p> : null}
          {!url && !revoked ? (
            <label className="flex items-start gap-3 text-sm text-[#0b192c]">
              <input
                type="checkbox"
                className="mt-1"
                checked={avecCouts}
                disabled={busy !== "idle"}
                onChange={(event) => setAvecCouts(event.target.checked)}
              />
              <span>
                <span className="font-semibold">Inclure les coûts et marges</span>
                <span className="mt-0.5 block text-xs text-[#5c584f]">Décoché : le lien ne montre que les prix de vente.</span>
              </span>
            </label>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-[var(--admin-red)]">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={busy !== "idle"}
              onClick={onClose}
              className="admin-tap inline-flex min-h-11 items-center justify-center rounded-full bg-white px-4 text-sm font-semibold text-[#0b192c] ring-1 ring-[#e8e4dc] disabled:opacity-50"
            >
              Fermer
            </button>
            {url ? (
              <button
                type="button"
                onClick={() => void copy()}
                className="admin-tap inline-flex min-h-11 items-center justify-center rounded-full bg-white px-4 text-sm font-semibold text-[#0b192c] ring-1 ring-[#e8e4dc]"
              >
                {copied ? "Lien copié" : "Copier le lien"}
              </button>
            ) : null}
            {url && shareId ? (
              <button
                type="button"
                disabled={busy !== "idle"}
                onClick={() => void revoke()}
                className="admin-tap inline-flex min-h-11 items-center justify-center rounded-full bg-white px-4 text-sm font-semibold text-[#0b192c] ring-1 ring-[#e8e4dc] disabled:opacity-50"
              >
                Révoquer
              </button>
            ) : null}
            {!url && !revoked ? (
              <button
                type="button"
                disabled={busy !== "idle"}
                onClick={() => void createLink()}
                className="admin-tap inline-flex min-h-11 items-center justify-center rounded-full bg-[#0b192c] px-4 text-sm font-semibold text-[#faf9f6] disabled:opacity-50"
              >
                Créer le lien
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
