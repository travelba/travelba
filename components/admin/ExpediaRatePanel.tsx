"use client";

import { useMemo, useState } from "react";
import { BookingPickDialog } from "@/components/admin/BookingPickDialog";
import { BusyBar } from "@/components/crm/BusyBar";
import { fieldControlClass } from "@/components/crm/fields";
import type { ExpediaDeskCore, ExpediaDeskView, ExpediaMoneyLine } from "@/lib/crm/expedia/desk";
import {
  EXPEDIA_AGENT_ACCEPT_FR,
  EXPEDIA_BED_NOTE_FR,
  EXPEDIA_HOTEL_COLLECT_FR,
  EXPEDIA_PACKAGE_ACCEPT_FR,
  EXPEDIA_TAX_LEGAL_FR,
  expediaAgentTermsUrl,
} from "@/lib/crm/expedia/legal";

type ConfirmationRoom = { chambre: string; hold: string };

type Confirmation = {
  itineraryId: string;
  hotel: string;
  room: string;
  bed: string | null;
  checkIn: string;
  checkOut: string;
  desk: ExpediaDeskCore;
  transport: ExpediaMoneyLine | null;
  rooms: ConfirmationRoom[];
};

function money(value: string | null | undefined, currency: string) {
  if (!value) return "—";
  return `${value} ${currency}`;
}

function feeText(fee: ExpediaDeskView["propertyFees"][number]) {
  const request = fee.request ? `${fee.request.value} ${fee.request.currency} (devise demandée)` : "";
  const local = fee.local ? `${fee.local.value} ${fee.local.currency} (devise de l’hôtel)` : "";
  return [request, local].filter(Boolean).join(" · ");
}

export function ExpediaBreakdown({
  desk,
  transport,
}: {
  desk: ExpediaDeskCore;
  transport?: ExpediaMoneyLine | null;
}) {
  const hotelAndTransport =
    desk.packageRate && transport
      ? transport.currency === desk.currency
        ? sumLabel(desk.totalText, transport.value, desk.currency)
        : null
      : null;
  return (
    <div className="space-y-2 text-sm text-[var(--admin-navy)]">
      {desk.packageRate ? (
        <p className="text-xs font-bold uppercase tracking-wide text-[var(--admin-gold,#C5A880)]">package</p>
      ) : null}
      <p className="font-display text-lg font-bold">{money(desk.totalText, desk.currency)}</p>
      <p>Chambre : {money(desk.roomText, desk.currency)}</p>
      <div>
        <p>Taxes et frais : {money(desk.taxesText, desk.currency)}</p>
        {desk.taxesText ? <p className="mt-1 text-xs leading-5 text-muted">{EXPEDIA_TAX_LEGAL_FR}</p> : null}
      </div>
      {desk.salesTax ? <p>Taxe de vente : {money(desk.salesTax.value, desk.salesTax.currency)}</p> : null}
      <p>À payer maintenant : {money(desk.payNowText, desk.currency)}</p>
      <p>À payer à l’hôtel : {money(desk.payLaterText, desk.currency)}</p>
      {desk.propertyFees.length ? (
        <ul className="space-y-1">
          {desk.propertyFees.map((fee, index) => (
            <li key={`${fee.label}-${index}`}>
              {fee.label} : {feeText(fee)}
            </li>
          ))}
        </ul>
      ) : null}
      {desk.depositPolicy ? (
        <div>
          <p>{desk.depositPolicy}</p>
          <ul>
            {desk.deposits.map((row, index) => (
              <li key={`${row.value}-${index}`}>
                {row.value} {row.currency}
                {row.due ? ` — dû le ${row.due}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {desk.packageRate ? (
        <div>
          <p>Hôtel : {money(desk.totalText, desk.currency)}</p>
          <p>Transport : {transport ? money(transport.value, transport.currency) : "à relier au dossier"}</p>
          {hotelAndTransport ? <p className="font-semibold">Total hôtel et transport : {hotelAndTransport}</p> : null}
          {transport && transport.currency !== desk.currency ? (
            <p className="text-xs text-muted">Le transport n’est pas dans la devise de l’hôtel. Aucun cours n’est appliqué.</p>
          ) : null}
        </div>
      ) : null}
      {desk.merchant === "property" ? <p>{EXPEDIA_HOTEL_COLLECT_FR}</p> : null}
    </div>
  );
}

function exactCents(value: string) {
  const match = /^(\d+)\.(\d{2})$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number(match[2]);
}

function sumLabel(left: string, right: string, currency: string) {
  const a = exactCents(left);
  const b = exactCents(right);
  if (a == null || b == null) return "";
  const total = a + b;
  return `${Math.trunc(total / 100)}.${String(total % 100).padStart(2, "0")} ${currency}`;
}

export function ExpediaStay({ stay }: { stay: ExpediaDeskView["stay"] }) {
  const rows = [
    ["Arrivée", stay.checkinInstructions],
    ["Consigne particulière", stay.checkinSpecial],
    ["Départ", stay.checkout],
    ["Frais", stay.fees],
    ["Conditions", stay.policies],
  ].filter((row) => row[1]);
  if (!rows.length) return <p className="text-sm text-muted">Expedia n’a pas renvoyé de consigne d’arrivée.</p>;
  return (
    <div className="space-y-1 text-sm text-[var(--admin-navy)]">
      {rows.map((row) => (
        <p key={row[0]}>
          <span className="font-semibold">{row[0]}.</span> {row[1]}
        </p>
      ))}
    </div>
  );
}

export function ExpediaRatePanel({
  desk,
  hotel,
  checkIn,
  checkOut,
  rateKey,
}: {
  desk: ExpediaDeskView;
  hotel: string;
  checkIn: string;
  checkOut: string;
  rateKey: string;
}) {
  const beds = desk.beds;
  const [bedId, setBedId] = useState(beds.length === 1 ? beds[0].id : "");
  const [open, setOpen] = useState(false);
  const [dossier, setDossier] = useState("");
  const [dossierLabel, setDossierLabel] = useState("");
  const [pickDossier, setPickDossier] = useState(false);
  const [prenom, setPrenom] = useState("");
  const [nom, setNom] = useState("");
  const [email, setEmail] = useState("");
  const [terms, setTerms] = useState(false);
  const [packageAccepted, setPackageAccepted] = useState(false);
  const [transport, setTransport] = useState<ExpediaMoneyLine | null>(null);
  const [transportNote, setTransportNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [emailHtml, setEmailHtml] = useState("");
  const [cancelNote, setCancelNote] = useState("");
  const selected = beds.find((bed) => bed.id === bedId) || null;
  const termsUrl = useMemo(() => expediaAgentTermsUrl(), []);
  const ready = Boolean(selected?.hold) && terms && (!desk.packageRate || packageAccepted) && prenom.trim() && nom.trim() && email.trim();

  async function linkTransport(reference: string) {
    setTransport(null);
    setTransportNote("");
    if (!desk.packageRate || !reference) return;
    const response = await fetch("/api/admin/hotels/expedia/transport", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reference, currency: desk.currency }),
    });
    const json = (await response.json().catch(() => null)) as { transport?: ExpediaMoneyLine | null; error?: string; message?: string } | null;
    if (!response.ok) {
      setTransportNote(json?.error || "Le transport du dossier n’a pas pu être lu.");
      return;
    }
    setTransport(json?.transport || null);
    setTransportNote(json?.transport ? "" : json?.message || "Ce dossier n’a pas de transport dans cette devise.");
  }

  async function book() {
    if (!selected?.hold) return;
    setBusy(true);
    setNote("");
    try {
      const response = await fetch("/api/admin/hotels/expedia/reserver", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hold: selected.hold,
          agentTerms: terms,
          packageAccepted,
          prenom,
          nom,
          email,
          dossier,
        }),
      });
      const json = (await response.json().catch(() => null)) as { error?: string; confirmation?: Confirmation; emailHtml?: string } | null;
      if (!response.ok || !json?.confirmation) {
        setNote(json?.error || "La réservation n’a pas abouti.");
        return;
      }
      setConfirmation(json.confirmation);
      setEmailHtml(typeof json.emailHtml === "string" ? json.emailHtml : "");
    } catch {
      setNote("La réservation n’a pas abouti.");
    } finally {
      setBusy(false);
    }
  }

  async function cancel(holds: string[], toutes: boolean) {
    setBusy(true);
    setCancelNote("");
    try {
      const response = await fetch("/api/admin/hotels/expedia/annuler", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ holds, toutes }),
      });
      const json = (await response.json().catch(() => null)) as {
        error?: string;
        chambres?: { chambre: string; ok: boolean }[];
        toutes?: boolean;
      } | null;
      if (!response.ok || !json?.chambres) {
        setCancelNote(json?.error || "L’annulation n’a pas abouti.");
        return;
      }
      const lines = json.chambres.map((row) => `${row.chambre} : ${row.ok ? "annulée" : "échec"}`);
      setCancelNote(lines.join(" · "));
    } catch {
      setCancelNote("L’annulation n’a pas abouti.");
    } finally {
      setBusy(false);
    }
  }

  if (confirmation) {
    return (
      <section className="space-y-3 rounded-xl border border-[var(--admin-gold)]/50 bg-[#f6f1e8] p-3" aria-label="Confirmation de réservation">
        <p className="text-xs font-bold uppercase tracking-wide text-[var(--admin-navy)]">Confirmation {confirmation.itineraryId}</p>
        <p className="font-semibold text-[var(--admin-navy)]">
          {confirmation.hotel} · {confirmation.room}
        </p>
        <p className="text-sm text-[var(--admin-navy)]">
          Du {confirmation.checkIn} au {confirmation.checkOut}.
          {confirmation.bed ? ` Lit demandé : ${confirmation.bed}.` : ""}
        </p>
        <ExpediaBreakdown desk={confirmation.desk} transport={confirmation.transport} />
        <div className="rounded-lg border border-[var(--admin-navy)] bg-white p-2">
          <p className="text-sm font-semibold text-[var(--admin-navy)]">{confirmation.desk.refundable ? "Conditions d’annulation" : "Non remboursable"}</p>
          <p className="text-sm text-[var(--admin-navy)]">{confirmation.desk.cancellation}</p>
        </div>
        <ExpediaStay stay={confirmation.desk.stay} />
        {emailHtml ? (
          <details>
            <summary className="cursor-pointer text-sm font-semibold">Aperçu de l’e-mail</summary>
            <div className="mt-2 rounded-lg bg-white p-3 text-sm" dangerouslySetInnerHTML={{ __html: emailHtml }} />
          </details>
        ) : null}
        {confirmation.rooms.length ? (
          <div className="space-y-2">
            <p className="text-xs text-muted">Chaque chambre s’annule par son propre lien.</p>
            {confirmation.rooms.map((room) => (
              <button
                key={room.hold}
                type="button"
                disabled={busy}
                className="mr-2 rounded-full border border-[var(--admin-navy)] px-3 py-1 text-xs font-semibold"
                onClick={() => void cancel([room.hold], false)}
              >
                Annuler {room.chambre}
              </button>
            ))}
            {confirmation.rooms.length > 1 ? (
              <button
                type="button"
                disabled={busy}
                className="rounded-full bg-[var(--admin-navy)] px-3 py-1 text-xs font-semibold text-white"
                onClick={() => void cancel(confirmation.rooms.map((room) => room.hold), true)}
              >
                Annuler toutes les chambres
              </button>
            ) : null}
          </div>
        ) : null}
        {cancelNote ? <p className="text-sm text-[var(--admin-navy)]">{cancelNote}</p> : null}
        {busy ? <BusyBar active label="Annulation…" /> : null}
      </section>
    );
  }

  return (
    <div className="space-y-2">
      <ExpediaBreakdown desk={desk} transport={transport} />
      <ExpediaStay stay={desk.stay} />
      {beds.length ? (
        <div className="space-y-1">
          {beds.map((bed) => (
            <label key={bed.id} className="flex items-start gap-2 text-sm text-[var(--admin-navy)]">
              {beds.length > 1 ? (
                <input type="radio" name={`lit-${rateKey}`} checked={bedId === bed.id} onChange={() => setBedId(bed.id)} />
              ) : null}
              <span>{bed.description}</span>
            </label>
          ))}
          {beds.length > 1 ? <p className="text-xs text-muted">{EXPEDIA_BED_NOTE_FR}</p> : null}
        </div>
      ) : null}
      <button type="button" className="rounded-full bg-[var(--admin-navy)] px-3 py-1 text-xs font-semibold text-white" onClick={() => setOpen((value) => !value)}>
        Réserver
      </button>
      {open ? (
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--paper)] p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{desk.profileLabel}</p>
          <div className="rounded-lg border border-[var(--admin-navy)] bg-white p-2">
            <p className="text-sm font-semibold text-[var(--admin-navy)]">{desk.refundable ? "Conditions d’annulation" : "Non remboursable"}</p>
            <p className="text-sm text-[var(--admin-navy)]">{desk.cancellation}</p>
          </div>
          {dossier ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-white px-3 py-2">
              <span className="min-w-0 truncate text-sm font-semibold">{dossierLabel || dossier}</span>
              <button
                type="button"
                className="text-xs font-semibold underline"
                onClick={() => {
                  setDossier("");
                  setDossierLabel("");
                  setTransport(null);
                  setTransportNote("");
                }}
              >
                Retirer
              </button>
            </div>
          ) : (
            <button type="button" className="text-xs font-semibold underline" onClick={() => setPickDossier(true)}>
              Relier un dossier
            </button>
          )}
          <BookingPickDialog
            open={pickDossier}
            onClose={() => setPickDossier(false)}
            onSelect={(booking) => {
              setDossier(booking.reference);
              setDossierLabel(booking.label);
              setPickDossier(false);
              void linkTransport(booking.reference);
            }}
          />
          {transportNote ? <p className="text-sm">{transportNote}</p> : null}
          <div className="grid grid-cols-2 gap-2">
            <input className={fieldControlClass} placeholder="Prénom" value={prenom} onChange={(event) => setPrenom(event.target.value)} />
            <input className={fieldControlClass} placeholder="Nom" value={nom} onChange={(event) => setNom(event.target.value)} />
          </div>
          <input className={fieldControlClass} placeholder="E-mail @travelba.fr" value={email} onChange={(event) => setEmail(event.target.value)} />
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={terms} onChange={(event) => setTerms(event.target.checked)} />
            <span>
              {EXPEDIA_AGENT_ACCEPT_FR}{" "}
              <a href={termsUrl} target="_blank" rel="noopener noreferrer" className="underline">
                Lire les conditions
              </a>
            </span>
          </label>
          {desk.packageRate ? (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={packageAccepted} onChange={(event) => setPackageAccepted(event.target.checked)} />
              <span>{EXPEDIA_PACKAGE_ACCEPT_FR}</span>
            </label>
          ) : null}
          {!selected?.hold ? <p className="text-sm">Ce tarif ne peut pas être réservé depuis cet écran.</p> : null}
          {note ? <p className="text-sm">{note}</p> : null}
          <button type="button" disabled={busy || !ready} className="rounded-full bg-[var(--admin-navy)] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50" onClick={() => void book()}>
            Confirmer la réservation
          </button>
          <p className="text-xs text-muted">
            {hotel} · {checkIn} → {checkOut}
          </p>
          {busy ? <BusyBar active label="Réservation…" /> : null}
        </div>
      ) : null}
    </div>
  );
}
