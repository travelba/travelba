"use client";

import { useState } from "react";
import Link from "next/link";
import { BookingPickDialog } from "@/components/admin/BookingPickDialog";
import { BusyBar } from "@/components/crm/BusyBar";
import { Field, fieldControlClass } from "@/components/crm/fields";

type LeRate = {
  source: string;
  roomName: string;
  jeton?: string | null;
  reservable?: boolean;
  reservationMotif?: string | null;
};

type Verified = {
  jeton: string;
  hotel: string;
  chambre: string;
  prix_net: string;
  devise: string;
  prix_change: boolean;
  annulation: string;
};

/**
 * Bouton Réserver d’un tarif Little Emperors, sur la recherche agence.
 * Le prix de vente est saisi. Aucune carte n’est demandée.
 */
export function LittleEmperorsBookingPanel({ rate }: { rate: LeRate }) {
  const [open, setOpen] = useState(false);
  const [dossier, setDossier] = useState("");
  const [dossierLabel, setDossierLabel] = useState("");
  const [pickDossier, setPickDossier] = useState(false);
  const [prenom, setPrenom] = useState("");
  const [nom, setNom] = useState("");
  const [prix, setPrix] = useState("");
  const [quote, setQuote] = useState<Verified | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [bookingId, setBookingId] = useState("");
  const [confirmation, setConfirmation] = useState("");

  if (rate.source !== "little_emperors") return null;
  if (!rate.reservable || !rate.jeton) {
    if (!rate.reservationMotif) return null;
    return (
      <button
        type="button"
        disabled
        className="inline-flex min-h-[44px] w-full items-center justify-center rounded-full border border-[var(--border)] px-3 py-2.5 text-sm text-[var(--admin-navy)]/75 md:min-h-0 md:w-auto md:py-1 md:text-xs md:text-muted"
        title={rate.reservationMotif}
      >
        Réserver
      </button>
    );
  }

  async function verify() {
    setBusy(true);
    setNote("");
    setQuote(null);
    setAccepted(false);
    try {
      const response = await fetch("/api/admin/hotels/little-emperors/verifier", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jeton: rate.jeton }),
      });
      const json = (await response.json().catch(() => null)) as (Verified & { error?: string }) | null;
      if (!response.ok || !json?.jeton) {
        setNote(json?.error || "La disponibilité n’a pas pu être vérifiée.");
        return;
      }
      setQuote(json);
      setNote(json.prix_change ? `Le prix net est passé à ${json.prix_net} ${json.devise}. Confirmez-le pour réserver.` : `Prix net ${json.prix_net} ${json.devise}.`);
    } catch {
      setNote("La disponibilité n’a pas pu être vérifiée.");
    } finally {
      setBusy(false);
    }
  }

  async function book() {
    if (!quote) return;
    setBusy(true);
    setNote("");
    try {
      const response = await fetch("/api/admin/hotels/little-emperors/reserver", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jeton: quote.jeton,
          dossier,
          prenom,
          nom,
          prix,
          prixAccepte: quote.prix_change ? accepted : true,
        }),
      });
      const json = (await response.json().catch(() => null)) as {
        error?: string;
        confirmation?: string;
        bookingId?: string;
        prix_vente?: number;
        avertissement?: string;
      } | null;
      if (!response.ok || !json?.confirmation) {
        setNote(json?.error || "La réservation a échoué.");
        return;
      }
      setConfirmation(json.confirmation);
      setBookingId(json.bookingId || "");
      setNote(
        json.avertissement
          ? json.avertissement
          : `Réservation ${json.confirmation}. Prix de vente ${json.prix_vente ?? prix} €. Le séjour reste caché.`
      );
    } catch {
      setNote("La réservation a échoué.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-2 md:w-auto">
      <button
        type="button"
        className="inline-flex min-h-[44px] w-full items-center justify-center rounded-full bg-[var(--admin-navy)] px-3 py-2.5 text-sm font-semibold text-white md:min-h-0 md:w-auto md:py-1 md:text-xs"
        onClick={() => setOpen((value) => !value)}
      >
        Réserver
      </button>
      {open ? (
        <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--paper)] p-3">
          <p className="text-xs text-muted">
            {rate.roomName}. Le prix de vente se saisit à la main. Aucune carte n’est demandée ni enregistrée. Le séjour reste caché.
          </p>
          {dossier ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-white px-3 py-2">
              <span className="min-w-0 truncate text-sm font-semibold text-[var(--admin-navy)]">{dossierLabel || dossier}</span>
              <button
                type="button"
                className="shrink-0 text-xs font-semibold underline"
                onClick={() => {
                  setDossier("");
                  setDossierLabel("");
                }}
              >
                Retirer
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="admin-tap inline-flex min-h-10 items-center rounded-full border border-[var(--admin-navy)] px-3 text-xs font-semibold text-[var(--admin-navy)]"
              onClick={() => setPickDossier(true)}
            >
              Choisir le dossier
            </button>
          )}
          <BookingPickDialog
            open={pickDossier}
            onClose={() => setPickDossier(false)}
            onSelect={(booking) => {
              setDossier(booking.reference);
              setDossierLabel(booking.label);
              setPickDossier(false);
            }}
          />
          <div className="grid grid-cols-2 gap-2">
            <input className={fieldControlClass} placeholder="Prénom" value={prenom} onChange={(event) => setPrenom(event.target.value)} />
            <input className={fieldControlClass} placeholder="Nom" value={nom} onChange={(event) => setNom(event.target.value)} />
          </div>
          <Field label="Prix de vente" hint="Saisi à la main, en euros. Le prix net n’est pas recopié.">
            <input
              className={fieldControlClass}
              inputMode="decimal"
              placeholder="0,00"
              value={prix}
              onChange={(event) => setPrix(event.target.value)}
            />
          </Field>
          {quote?.annulation ? <p className="text-xs text-muted">{quote.annulation}</p> : null}
          {quote?.prix_change ? (
            <label className="flex items-start gap-2 text-sm text-[var(--admin-navy)]">
              <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />
              <span>Je confirme le nouveau prix net {quote.prix_net} {quote.devise}.</span>
            </label>
          ) : null}
          {confirmation ? (
            <div className="rounded-xl border border-[var(--admin-gold)]/50 bg-[#f6f1e8] px-3 py-2 text-sm text-[var(--admin-navy)]" role="status">
              <p>Confirmation {confirmation}</p>
              {note ? <p className="mt-1">{note}</p> : null}
              {bookingId ? (
                <Link href={`/admin/reservations/${bookingId}`} className="mt-2 inline-flex font-semibold underline underline-offset-2">
                  Ouvrir le dossier →
                </Link>
              ) : null}
            </div>
          ) : note ? (
            <p className="text-sm text-[var(--admin-navy)]">{note}</p>
          ) : null}
          <div className="flex gap-2">
            <button type="button" disabled={busy} className="rounded-full border border-[var(--admin-navy)] px-3 py-1 text-xs font-semibold" onClick={() => void verify()}>
              Vérifier
            </button>
            <button
              type="button"
              disabled={busy || !quote || (quote.prix_change && !accepted)}
              className="rounded-full bg-[var(--admin-navy)] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
              onClick={() => void book()}
            >
              Confirmer
            </button>
          </div>
          {busy ? <BusyBar active label="Réservation…" /> : null}
        </div>
      ) : null}
    </div>
  );
}
