"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ExpediaFacts } from "@/components/hotel/ExpediaFacts";
import { PageEyebrow, PageTitle } from "@/components/crm/ui";
import type { StayFacts } from "@/lib/crm/expedia/facts";
import { formatMoney } from "@/lib/crm/money";

type Stored = {
  itineraryId: string;
  hotel: string;
  total: string;
  currency: string;
  cancellation: string;
  email: string;
  emailSent: boolean;
  facts?: StayFacts;
  dossier?: string;
};

function readConfirmation() {
  try {
    return sessionStorage.getItem("tba-expedia-confirmation") || "";
  } catch {
    return "";
  }
}

export default function HotelConfirmationPage() {
  const raw = useSyncExternalStore(() => () => {}, readConfirmation, () => "");
  let row: Stored | null = null;
  if (raw) {
    try {
      row = JSON.parse(raw) as Stored;
    } catch {
      row = null;
    }
  }
  const total = row ? formatMoney(Number(row.total) || 0, row.currency || "EUR") : "";
  return (
    <div data-expedia-confirmation-page="1">
      <PageEyebrow>Espace agence</PageEyebrow>
      <PageTitle title="Confirmation" subtitle="La réservation d’essai est enregistrée. Rien n’est une réservation réelle." />
      {row ? (
        <section className="mt-4 rounded-2xl border border-[#e5e3dc] bg-white p-4 text-sm text-[#0B192C]">
          <p className="font-semibold">{row.hotel}</p>
          <p>Dossier fournisseur {row.itineraryId}</p>
          <p>Total {total}</p>
          {row.facts ? <ExpediaFacts audience="agent" facts={row.facts} /> : null}
          <p>{row.cancellation}</p>
          <p>La réservation est garantie. L’hôtel débitera la carte, à l’arrivée, au départ, ou peu après la réservation si le tarif n’est pas remboursable.</p>
          <p>
            {row.dossier
              ? `Rattachée au dossier ${row.dossier}. Le transport de ce dossier s’ajoute au total de l’hôtel.`
              : "Aucun dossier client n’est rattaché. Le total affiché est celui de l’hôtel."}
          </p>
          <p>{row.emailSent ? `E-mail envoyé à ${row.email}.` : "L’e-mail n’est pas parti."} Support : reservations@travelba.fr.</p>
        </section>
      ) : (
        <p className="mt-4 text-sm text-[#5c5348]">Ouvrez cette page juste après une réservation d’essai.</p>
      )}
      <p className="mt-4 text-sm">
        <Link href="/admin/hotels" className="underline">Retour à la recherche</Link>
        {" · "}
        <Link href="/admin/hotels/dossiers" className="underline">Dossiers</Link>
      </p>
    </div>
  );
}
