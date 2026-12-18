"use client";

import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { BusyBar } from "@/components/crm/BusyBar";
import { isAbortError } from "@/lib/crm/admin-json";

/**
 * Lien public du voyage. Rien n’est envoyé.
 * Le jeton n’est montré qu’au moment de la création ou de la régénération.
 */
export function VoyageShareDialog({
  bookingId,
  onClose,
}: {
  bookingId: string;
  onClose: () => void;
}) {
  const titleId = useId();
  const [busy, setBusy] = useState<"load" | "create" | "revoke" | "idle">("load");
  const [actif, setActif] = useState(false);
  const [shareId, setShareId] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoked, setRevoked] = useState(false);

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

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(`/api/admin/bookings/${bookingId}/partage-voyage`, { signal: controller.signal });
        const json = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!res.ok) throw new Error(json.error || "Partage impossible.");
        setActif(json.actif === true);
        setShareId(typeof json.partage_id === "string" ? json.partage_id : null);
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(err instanceof Error ? err.message : "Partage impossible.");
      } finally {
        if (!controller.signal.aborted) setBusy("idle");
      }
    })();
    return () => controller.abort();
  }, [bookingId]);

  async function create(replace: boolean) {
    setBusy("create");
    setError(null);
    setCopied(false);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/partage-voyage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ regenerer: replace }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Partage impossible.");
      setUrl(typeof json.url === "string" ? json.url : null);
      setShareId(typeof json.partage_id === "string" ? json.partage_id : null);
      setActif(true);
      setRevoked(false);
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
      const res = await fetch(`/api/admin/bookings/${bookingId}/partage-voyage`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ partage_id: shareId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Désactivation impossible.");
      setRevoked(true);
      setActif(false);
      setUrl(null);
      setShareId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Désactivation impossible.");
    } finally {
      setBusy("idle");
    }
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setError(null);
    } catch {
      setCopied(false);
      setError("Sélectionnez le lien pour le copier.");
    }
  }

  if (typeof document === "undefined") return null;
  const working = busy !== "idle";

  return createPortal(
    <div
      className="admin-portal fixed inset-0 z-50 flex items-end justify-center bg-[#0b192c]/55 p-3 sm:items-center"
      onClick={() => {
        if (!working) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-[#e8e4dc] bg-white text-[#1a1c1a] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="bg-[#faf9f6] px-5 py-4">
          <p id={titleId} className="font-display text-lg font-bold text-[#0b192c]">
            Partager le voyage
          </p>
        </div>
        <div className="space-y-4 px-5 py-4">
          <p className="text-sm leading-relaxed text-[#3f3c36]">
            Lien public, en lecture seule. Il montre le voyage comme dans l’espace du client : prix, cartes et documents
            montrés. Aucun paiement, aucune modification, aucun accès au compte.
          </p>
          {working ? (
            <BusyBar
              label={busy === "revoke" ? "Désactivation…" : busy === "load" ? "Lecture du lien…" : "Préparation du lien…"}
            />
          ) : null}
          {url ? (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#5c584f]" htmlFor={`${titleId}-lien`}>
                Lien à copier
              </label>
              <input
                id={`${titleId}-lien`}
                readOnly
                value={url}
                onFocus={(event) => event.currentTarget.select()}
                className="w-full rounded-xl border border-[#e8e4dc] bg-[#faf9f6] px-3 py-2 text-sm text-[#0b192c]"
              />
            </div>
          ) : null}
          {actif && !url && !revoked ? (
            <p className="text-sm text-[#0b192c]">
              Un lien est déjà actif. Régénérez-le pour en obtenir un nouveau, ou désactivez-le.
            </p>
          ) : null}
          {revoked ? <p className="text-sm font-semibold text-[#0b192c]">Lien désactivé.</p> : null}
          {error ? (
            <p role="alert" className="text-sm text-[var(--admin-red)]">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={working}
              onClick={onClose}
              className="admin-tap inline-flex min-h-11 items-center justify-center rounded-full bg-white px-4 text-sm font-semibold text-[#0b192c] ring-1 ring-[#e8e4dc] disabled:opacity-50"
            >
              Fermer
            </button>
            {url ? (
              <button
                type="button"
                onClick={() => void copy()}
                className="admin-tap inline-flex min-h-11 items-center justify-center rounded-full bg-[#0b192c] px-4 text-sm font-semibold text-[#faf9f6]"
              >
                {copied ? "Lien copié" : "Copier le lien"}
              </button>
            ) : null}
            {actif && shareId ? (
              <button
                type="button"
                disabled={working}
                onClick={() => void revoke()}
                className="admin-tap inline-flex min-h-11 items-center justify-center rounded-full bg-white px-4 text-sm font-semibold text-[#0b192c] ring-1 ring-[#e8e4dc] disabled:opacity-50"
              >
                Désactiver
              </button>
            ) : null}
            {!url && !revoked && !actif ? (
              <button
                type="button"
                disabled={working}
                onClick={() => void create(false)}
                className="admin-tap inline-flex min-h-11 items-center justify-center rounded-full bg-[#0b192c] px-4 text-sm font-semibold text-[#faf9f6] disabled:opacity-50"
              >
                Créer le lien
              </button>
            ) : null}
            {actif && !revoked ? (
              <button
                type="button"
                disabled={working}
                onClick={() => void create(true)}
                className="admin-tap inline-flex min-h-11 items-center justify-center rounded-full bg-[#0b192c] px-4 text-sm font-semibold text-[#faf9f6] disabled:opacity-50"
              >
                Régénérer
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
