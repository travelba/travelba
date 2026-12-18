"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { isAbortError, readAdminJson } from "@/lib/crm/admin-json";
import { hotelPhotoSourceLabel, isStoredHotelPhoto } from "@/lib/crm/hotel-photos";

type Contact = { email: string | null; phone: string | null; email_status: "a_verifier" | "verifie" | null };

type Fiche = {
  nom: string;
  ville: string;
  pays: string;
  adresse: string | null;
  site: string | null;
  description: string | null;
  heure_arrivee: string | null;
  heure_depart: string | null;
  contacts: { reception: Contact; reservations: Contact; concierge: Contact };
  photos: { chemin: string; url: string; legende: string; source?: string }[];
  sources: string[];
  raison_photos?: string;
  statut: "auto" | "verified";
  statut_libelle: string;
};

const ROLES = [
  ["reception", "Réception"],
  ["reservations", "Réservations"],
  ["concierge", "Concierge"],
] as const;

export function HotelDirectoryFiche({
  bookingId,
  itemId,
  revision,
}: {
  bookingId: string;
  itemId: string;
  revision: number;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fiche, setFiche] = useState<Fiche | null>(null);
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/admin/bookings/${bookingId}/hotel-fiche?itemId=${encodeURIComponent(itemId)}`, {
      signal: controller.signal,
    })
      .then((res) => readAdminJson<{ fiche?: Fiche | null; message?: string }>(res, "La fiche hôtel n’a pas pu être lue."))
      .then((read) => {
        if (controller.signal.aborted) return;
        if (!read.ok) {
          setFiche(null);
          setMissing(true);
          setNote(read.error);
          return;
        }
        setFiche(read.data.fiche || null);
        setMissing(!read.data.fiche);
        setNote(read.data.message || "");
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setMissing(true);
      });
    return () => controller.abort();
  }, [bookingId, itemId, revision]);

  async function relancer() {
    if (busy) return;
    setBusy(true);
    setNote("");
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/hotel-web`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId }),
      });
      const payload = (await res.json().catch(() => null)) as { error?: string; fiche?: Fiche | null; message?: string } | null;
      if (!res.ok) {
        setNote(payload?.error || "La recherche n’a pas abouti.");
        return;
      }
      if (payload?.fiche) setFiche(payload.fiche);
      else {
        const again = await fetch(`/api/admin/bookings/${bookingId}/hotel-fiche?itemId=${encodeURIComponent(itemId)}`);
        const fresh = (await again.json().catch(() => null)) as { fiche?: Fiche | null } | null;
        if (fresh?.fiche) setFiche(fresh.fiche);
      }
      setNote(payload?.message || "Recherche terminée. Aucun message n’est envoyé.");
      router.refresh();
    } catch {
      setNote("La recherche n’a pas abouti.");
    } finally {
      setBusy(false);
    }
  }

  async function ajouter(file: File) {
    if (busy) return;
    setBusy(true);
    setNote("");
    try {
      const body = new FormData();
      body.set("itemId", itemId);
      body.set("action", "ajouter");
      body.set("fichier", file);
      const res = await fetch(`/api/admin/bookings/${bookingId}/hotel-fiche`, { method: "POST", body });
      const payload = (await res.json().catch(() => null)) as { fiche?: Fiche; message?: string; error?: string } | null;
      if (!res.ok || !payload?.fiche) {
        setNote(payload?.error || "La photo n’a pas été ajoutée.");
        return;
      }
      setFiche(payload.fiche);
      setNote(payload.message || "Photo ajoutée. Aucun message n’est envoyé.");
      router.refresh();
    } catch {
      setNote("La photo n’a pas été ajoutée.");
    } finally {
      setBusy(false);
    }
  }

  async function valider() {
    if (busy || !fiche || fiche.statut === "verified") return;
    setBusy(true);
    setNote("");
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/hotel-fiche`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId, action: "valider" }),
      });
      const payload = (await res.json().catch(() => null)) as { fiche?: Fiche; message?: string; error?: string; avertissement?: string | null } | null;
      if (!res.ok || !payload?.fiche) {
        setNote(payload?.error || "La fiche n’a pas été validée.");
        return;
      }
      setFiche(payload.fiche);
      setNote(payload.avertissement ? payload.message || payload.avertissement : payload.message || "Fiche validée. Aucun message n’est envoyé.");
      router.refresh();
    } catch {
      setNote("La fiche n’a pas été validée.");
    } finally {
      setBusy(false);
    }
  }

  if (missing && !fiche) {
    return <p className="text-xs text-muted">Pas encore de fiche pour cet hôtel. La recherche en crée une.</p>;
  }
  if (!fiche) return null;
  const verified = fiche.statut === "verified";
  return (
    <section className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--admin-cream,#f7f4ef)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--admin-gold)]">Fiche hôtel</p>
        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--admin-navy)] ring-1 ring-[var(--border)]">
          {fiche.statut_libelle}
        </span>
      </div>
      {fiche.description ? <p className="text-sm text-[var(--admin-navy)]">{fiche.description}</p> : null}
      {fiche.adresse || fiche.site || fiche.heure_arrivee || fiche.heure_depart ? (
        <p className="text-xs text-muted">
          {[fiche.adresse, fiche.site, fiche.heure_arrivee ? `Arrivée ${fiche.heure_arrivee}` : "", fiche.heure_depart ? `Départ ${fiche.heure_depart}` : ""]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
      {fiche.photos.length ? (
        <div>
          <div className="flex gap-2 overflow-x-auto" aria-label={`Photos de ${fiche.nom}`}>
            {fiche.photos.filter((photo) => isStoredHotelPhoto(photo.url)).map((photo) => (
              <div key={photo.chemin || photo.url} className="relative h-28 w-40 shrink-0 overflow-hidden rounded-xl">
                <Image
                  src={photo.url}
                  alt={photo.legende || fiche.nom}
                  fill
                  sizes="160px"
                  className="object-cover"
                />
              </div>
            ))}
          </div>
          {hotelPhotoSourceLabel(fiche.photos.find((photo) => photo.source)?.source || "") ? (
            <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-muted">
              Photos · {hotelPhotoSourceLabel(fiche.photos.find((photo) => photo.source)?.source || "")}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2 rounded-xl border border-dashed border-[var(--accent,#b45309)] bg-white px-3 py-2" role="alert">
          <p className="text-xs font-semibold text-accent">
            {verified ? "Fiche vérifiée, sans photo. " : ""}
            {fiche.raison_photos || "Aucune photo n’a pu être rattachée."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="admin-tap inline-flex h-11 items-center justify-center rounded-full bg-[var(--admin-navy)] px-3 text-xs font-semibold text-white disabled:opacity-40 lg:h-8"
              disabled={busy}
              onClick={() => void relancer()}
            >
              Relancer la recherche
            </button>
            <button
              type="button"
              className="admin-tap inline-flex h-11 items-center justify-center rounded-full border border-[var(--border)] bg-white px-3 text-xs font-semibold text-[var(--admin-navy)] disabled:opacity-40 lg:h-8"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              Ajouter une photo
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void ajouter(file);
              }}
            />
          </div>
        </div>
      )}
      <ul className="space-y-1 text-sm text-[var(--admin-navy)]">
        {ROLES.map(([role, label]) => {
          const contact = fiche.contacts[role];
          if (!contact.email && !contact.phone) return null;
          return (
            <li key={role}>
              <span className="font-semibold">{label}</span>
              {contact.email ? ` · ${contact.email}` : ""}
              {contact.phone ? ` · ${contact.phone}` : ""}
              {contact.email ? (
                <span className="ml-2 text-[10px] font-bold uppercase tracking-wide text-muted">
                  {contact.email_status === "verifie" ? "Vérifié" : "À vérifier"}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {fiche.sources.length ? (
        <ul className="space-y-0.5 text-xs text-muted">
          {fiche.sources.map((source) => (
            <li key={source} className="truncate">
              <a href={source} className="underline" target="_blank" rel="noreferrer">
                {source}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="admin-tap inline-flex h-11 items-center justify-center rounded-full bg-[var(--admin-navy)] px-3 text-xs font-semibold text-white disabled:opacity-40 lg:h-8"
          disabled={busy || verified}
          onClick={() => void valider()}
        >
          Valider la fiche
        </button>
        <p className={note.includes("sans photo") ? "text-xs font-semibold text-accent" : "text-xs text-muted"}>{note || "Aucun message n’est envoyé."}</p>
      </div>
    </section>
  );
}
