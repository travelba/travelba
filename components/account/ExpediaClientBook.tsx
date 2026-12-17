"use client";

import { useState, type FormEvent } from "react";
import type { ClientCompareRate } from "@/lib/crm/hotel-search";
import { EXPEDIA_CUSTOMER_TERMS_URL } from "@/lib/crm/expedia/legal";

type Booked = {
  itineraryId: string;
  hotel: string;
  total: string;
  currency: string;
  cancellation: string;
  annuler: string | null;
  email: string;
  emailSent: boolean;
};

/** Réservation Expedia de test. Le nom du fournisseur est sur le tarif. */
export function ExpediaClientBook({
  rate,
  firstName,
  lastName,
  accountEmail = "",
  onClose,
}: {
  rate: ClientCompareRate & { hold?: string };
  firstName: string;
  lastName: string;
  accountEmail?: string;
  onClose: () => void;
}) {
  const [prenom, setPrenom] = useState(firstName);
  const [nom, setNom] = useState(lastName);
  const [emailVoyageur, setEmailVoyageur] = useState(accountEmail);
  const [telephone, setTelephone] = useState("");
  const [pays, setPays] = useState("FR");
  const [codePostal, setCodePostal] = useState("92300");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [booked, setBooked] = useState<Booked | null>(null);

  async function reserve(event: FormEvent) {
    event.preventDefault();
    if (!rate.hold) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/client/hotels/expedia", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "reserver",
          hold: rate.hold,
          prenom,
          nom,
          email: emailVoyageur,
          telephone,
          pays,
          codePostal,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.itineraryId) {
        setError(typeof payload?.error === "string" ? payload.error : "La réservation n’a pas abouti.");
        return;
      }
      setBooked({
        itineraryId: payload.itineraryId,
        hotel: payload.hotel || rate.label,
        total: payload.total || "",
        currency: payload.currency || rate.currency,
        cancellation: payload.cancellation || rate.cancellation,
        annuler: payload.annuler || null,
        email: payload.email || emailVoyageur,
        emailSent: Boolean(payload.emailSent),
      });
    } finally {
      setBusy(false);
    }
  }

  async function cancelStay() {
    if (!booked?.annuler) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/client/hotels/expedia", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "annuler", hold: booked.annuler }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setError(typeof payload?.error === "string" ? payload.error : "L’annulation n’a pas abouti.");
        return;
      }
      setBooked({ ...booked, annuler: null, cancellation: "Annulée." });
    } finally {
      setBusy(false);
    }
  }

  if (booked) {
    return (
      <section className="rounded-2xl border border-[#e5e3dc] bg-white p-4" data-expedia-client="confirmation">
        <h2 className="text-sm font-semibold text-[#0B192C]">Confirmation</h2>
        <p className="mt-2 text-sm text-[#0B192C]">{booked.hotel}</p>
        <p className="text-sm text-[#0B192C]">Dossier fournisseur {booked.itineraryId}</p>
        <p className="text-sm text-[#0B192C]">
          {booked.total} {booked.currency}
        </p>
        <p className="mt-1 text-sm text-[#3d3428]">{booked.cancellation}</p>
        <p className="mt-1 text-sm text-[#0B192C]">La réservation est garantie. L’hôtel débitera la carte à l’arrivée ou au départ, ou peu après la réservation si le tarif n’est pas remboursable.</p>
        <p className="mt-1 text-sm text-[#5c5348]">
          {booked.emailSent
            ? `E-mail envoyé à ${booked.email}.`
            : "L’e-mail n’est pas parti. Sur ce Preview, il part quand RESEND_PREVIEW_API_KEY est posée."}
        </p>
        {booked.annuler ? (
          <button type="button" onClick={() => void cancelStay()} disabled={busy} className="mt-3 h-10 rounded-full border border-[#0B192C] px-4 text-sm font-semibold text-[#0B192C]">
            Annuler
          </button>
        ) : null}
        {error ? <p className="mt-2 text-sm text-[#0B192C]">{error}</p> : null}
        <button type="button" onClick={onClose} className="mt-3 block text-sm text-[#5c5348] underline">
          Fermer
        </button>
      </section>
    );
  }

  return (
    <form onSubmit={(event) => void reserve(event)} className="rounded-2xl border border-[#e5e3dc] bg-white p-4" data-expedia-client="form">
      <h2 className="text-sm font-semibold text-[#0B192C]">Réserver — Expedia</h2>
      <p className="mt-1 text-sm text-[#5c5348]">
        L’hôtel débite la carte à l’arrivée ou au départ. Pour un tarif non remboursable, le débit peut intervenir peu après la réservation. Aucun numéro de carte n’est saisi ici. En confirmant, vous acceptez les{" "}
        <a className="underline" href={EXPEDIA_CUSTOMER_TERMS_URL} target="_blank" rel="noreferrer">
          conditions du fournisseur
        </a>
        .
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          Prénom
          <input value={prenom} onChange={(event) => setPrenom(event.target.value)} required className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
        </label>
        <label className="text-sm">
          Nom
          <input value={nom} onChange={(event) => setNom(event.target.value)} required className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
        </label>
        <label className="text-sm sm:col-span-2">
          E-mail du voyageur
          <input type="email" value={emailVoyageur} onChange={(event) => setEmailVoyageur(event.target.value)} required className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
        </label>
        <label className="text-sm">
          Téléphone
          <input value={telephone} onChange={(event) => setTelephone(event.target.value)} required className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" data-expedia-phone="1" />
        </label>
        <label className="text-sm">
          Pays
          <input value={pays} onChange={(event) => setPays(event.target.value.toUpperCase().slice(0, 2))} required maxLength={2} className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
        </label>
        <label className="text-sm sm:col-span-2">
          Code postal
          <input value={codePostal} onChange={(event) => setCodePostal(event.target.value)} required className="mt-1 h-11 w-full rounded-xl border border-[#e5e3dc] px-3" />
        </label>
      </div>
      {error ? <p className="mt-2 text-sm text-[#0B192C]">{error}</p> : null}
      <div className="mt-3 flex items-center gap-3">
        <button type="submit" disabled={busy} className="h-11 rounded-full bg-[#0B192C] px-5 text-sm font-semibold text-[#C5A880] disabled:opacity-60">
          {busy ? "Réservation…" : "Confirmer la réservation"}
        </button>
        <button type="button" onClick={onClose} className="text-sm text-[#5c5348] underline">
          Fermer
        </button>
      </div>
    </form>
  );
}
