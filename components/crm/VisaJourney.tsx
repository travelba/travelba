"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useVisiblePoll } from "@/components/crm/useVisiblePoll";
import { PAGE_POLL_MS } from "@/lib/crm/page-poll";
import { CLIENT_PREVIEW_NOTE, useClientPreview } from "@/components/account/client-preview";
import { BusyBar } from "@/components/crm/BusyBar";
import { FormalityCard } from "@/components/crm/FormalityCard";
import { travelerDisplayName } from "@/lib/crm/trip-documents";
import type { VisaCorridor } from "@/lib/crm/visa-fees";
import {
  agencyLaunchReady,
  astraFillsCountry,
  confirmBlockMessage,
  frenchPassportCount,
  journeyStarted,
  visaConfirmationCopy,
  type ClientVisaStep,
  type EstaAnswers,
} from "@/lib/crm/visa-flow";
import type { FormalityEntry, FrenchPassportTrip } from "@/lib/crm/visa-trip";
import type { VisaTravelerRow } from "@/lib/crm/visa-traveler";
import type { CrmBookingTraveler, CrmTravelDocument } from "@/lib/crm/types";

type VisaRequest = {
  country: string;
  step?: ClientVisaStep | null;
  status?: string | null;
  accepted_at?: string | null;
  launched_by_name?: string | null;
  traveler_ids?: string[] | null;
};

const EMPTY: EstaAnswers = {
  usAddress: "",
  employment: "",
  countriesVisited: "",
  priorRefusal: "",
};

function isCorridor(iso: string): iso is VisaCorridor {
  return iso === "IL" || iso === "US" || iso === "GB";
}

async function readError(res: Response) {
  const json = (await res.json().catch(() => null)) as { error?: string; issues?: { message?: string }[] } | null;
  return json?.error || json?.issues?.find((row) => row.message)?.message || "La demande n’a pas pu partir.";
}

export function VisaJourney({
  variant = "client",
  bookingId,
  reference,
  trip,
  requests,
  travelers,
  documents,
  pliantReady: _pliantReady = false,
  showReceived: _showReceived = true,
  proposed = false,
  settled = [],
  returnOn = null,
  travelerStatuses = [],
}: {
  variant?: "admin" | "client";
  bookingId: string;
  reference: string;
  trip: FrenchPassportTrip;
  requests: VisaRequest[];
  travelers: CrmBookingTraveler[];
  documents: CrmTravelDocument[];
  visaBooked: boolean;
  pliantReady?: boolean;
  /** Faux : le séjour client place les visas reçus dans le bloc suivant. */
  showReceived?: boolean;
  /** Vrai : l’agence propose la formalité. Sinon seule une demande déjà acceptée reste. */
  proposed?: boolean;
  /** Pays dont l’ESTA ou l’ETA couvre déjà tout le séjour. */
  settled?: string[];
  returnOn?: string | null;
  travelerStatuses?: VisaTravelerRow[];
}) {
  const router = useRouter();
  const preview = useClientPreview();
  const [answers, setAnswers] = useState<Record<string, EstaAnswers>>({});
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function patchAnswer(country: string, key: keyof EstaAnswers, value: string) {
    setAnswers((prev) => ({
      ...prev,
      [country]: { ...EMPTY, ...prev[country], [key]: value },
    }));
  }

  const corridors = trip.entries.filter((entry) => isCorridor(entry.iso));
  const others = [...trip.entries.filter((entry) => !isCorridor(entry.iso)), ...trip.unknownCountries];
  const liveIsrael = corridors.some((entry) => {
    if (entry.iso !== "IL") return false;
    const request = requests.find((row) => row.country === "IL");
    if (!journeyStarted(request)) return false;
    return request?.step === "preparation" || request?.step === "remplissage";
  });

  useVisiblePoll(() => router.refresh(), PAGE_POLL_MS.visaJourney, liveIsrael);

  function fields(iso: string) {
    return answers[iso] || EMPTY;
  }

  function selection(country: string) {
    return picked[country] ?? travelers.map((row) => row.id);
  }

  function toggleTraveler(country: string, id: string) {
    const current = selection(country);
    const next = current.includes(id) ? current.filter((row) => row !== id) : [...current, id];
    setPicked((prev) => ({ ...prev, [country]: next }));
  }

  async function confirm(entry: FormalityEntry & { iso: VisaCorridor }) {
    const country = entry.iso;
    const current = fields(country);
    const ids = selection(country);
    if (!agencyLaunchReady(country, current)) return;
    if (travelers.length && ids.length < 1) return;
    if (preview) {
      setError(CLIENT_PREVIEW_NOTE);
      return;
    }
    setBusy(country);
    setError(null);
    const visaUrl =
      variant === "admin" ? `/api/admin/bookings/${bookingId}/visa` : `/api/client/bookings/${reference}/visa`;
    const payload =
      variant === "admin"
        ? { action: "lancer", country, answers: current, confirm: true, travelerIds: ids }
        : { country, answers: current, confirm: true, travelerIds: ids };
    const res = await fetch(visaUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    setBusy(null);
    if (!res.ok) {
      setError(await readError(res));
      return;
    }
    setConfirming(null);
    router.refresh();
  }

  return (
    <section className="space-y-4">
      {corridors.map((entry) => {
        const country = entry.iso as VisaCorridor;
        const request = requests.find((row) => row.country === country);
        const started = journeyStarted(request);
        const countrySettled = settled.includes(country);
        const offerCard = variant !== "admin" && ((proposed && !countrySettled) || started);
        const agencyLaunch = variant === "admin" && !started && !countrySettled;
        if (!offerCard && !agencyLaunch && !(variant === "admin" && started)) return null;
        const current = fields(country);
        const ready = agencyLaunchReady(country, current);
        const chosen = selection(country);
        const count = travelers.length ? chosen.length : Math.max(1, trip.passengers || 1);
        const open = confirming === country;
        if (variant === "client" && !started && travelers.length === 0) {
          return (
            <article
              key={country}
              className="overflow-hidden rounded-2xl bg-[#0B192C] px-4 py-4 text-[#faf9f6] shadow-[0_8px_22px_rgba(11,25,44,0.14)]"
            >
              <p className="text-[10px] font-semibold tracking-[0.14em] text-[#C5A880] uppercase">
                {entry.formality || "Formalité"}
              </p>
              <h2 className="font-display mt-1 text-base leading-none font-semibold">{entry.name}</h2>
              <p className="mt-3 text-sm leading-snug text-[#faf9f6]/85">
                Le site de l’État, si vous déposez la demande vous-même. Ou nous la prenons.
                {astraFillsCountry(country) ? " Le formulaire se remplit ensuite, sans que vous restiez devant l’écran." : ""}
              </p>
              {country === "US" ? (
                <div className="mt-3 grid gap-3">
                  <StartField label="Adresse du séjour aux États-Unis" value={current.usAddress} onChange={(value) => patchAnswer("US", "usAddress", value)} />
                  <StartField label="Emploi" value={current.employment} onChange={(value) => patchAnswer("US", "employment", value)} />
                  <StartField label="Pays visités" value={current.countriesVisited} onChange={(value) => patchAnswer("US", "countriesVisited", value)} />
                  <StartField label="Refus de visa antérieur" value={current.priorRefusal} onChange={(value) => patchAnswer("US", "priorRefusal", value)} />
                </div>
              ) : null}
              {country === "GB" ? (
                <div className="mt-3">
                  <StartField label="Refus de visa antérieur" value={current.priorRefusal} onChange={(value) => patchAnswer("GB", "priorRefusal", value)} />
                </div>
              ) : null}
              {open ? (
                <div className="mt-3 space-y-3">
                  <p className="text-sm leading-snug">{visaConfirmationCopy({ travelers: count, country })}</p>
                  <button
                    type="button"
                    disabled={busy !== null || !ready}
                    onClick={() => void confirm(entry as FormalityEntry & { iso: VisaCorridor })}
                    className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-[#C5A880] px-4 text-sm font-semibold text-[#0B192C] disabled:opacity-50"
                  >
                    {busy === country ? "Demande en cours…" : "Confirmer"}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setConfirming(null)}
                    className="inline-flex min-h-11 w-full items-center justify-center text-sm font-semibold text-[#faf9f6]/80"
                  >
                    Pas maintenant
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy !== null || !ready}
                  onClick={() => {
                    setError(null);
                    setConfirming(country);
                  }}
                  className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-full bg-[#C5A880] px-4 text-sm font-semibold text-[#0B192C] disabled:opacity-50"
                >
                  L’agence s’en charge
                </button>
              )}
              {entry.applyUrl ? (
                <a
                  href={entry.applyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 flex min-h-11 items-center justify-center text-sm font-semibold text-[#faf9f6]"
                >
                  Lien officiel
                </a>
              ) : null}
            </article>
          );
        }
        if (agencyLaunch) {
          return (
            <AgencyLaunchCard
              key={country}
              entry={entry}
              country={country}
              open={open}
              busy={busy === country}
              locked={busy !== null}
              ready={ready}
              error={open ? error : null}
              gapNote={
                open && !ready
                  ? confirmBlockMessage(
                      country === "GB" ? "antécédent de refus manquant" : "questionnaire ESTA incomplet",
                      country,
                      current
                    )
                  : null
              }
              passportNote={
                frenchPassportCount(documents) < 1 ? confirmBlockMessage("passeport français manquant") : null
              }
              quote={visaConfirmationCopy({ travelers: count, country })}
              travelers={travelers}
              chosen={chosen}
              answers={current}
              onAnswer={(key, value) => patchAnswer(country, key, value)}
              onToggle={(id) => toggleTraveler(country, id)}
              onOpen={() => {
                setError(null);
                setConfirming(country);
              }}
              onClose={() => setConfirming(null)}
              onConfirm={() => void confirm(entry as FormalityEntry & { iso: VisaCorridor })}
            />
          );
        }
        return (
          <div key={country} className="space-y-2">
            <FormalityCard
              variant={variant}
              bookingId={bookingId}
              reference={reference}
              country={country}
              countryName={entry.name}
              returnOn={returnOn}
              request={request}
              travelers={travelers}
              documents={documents}
              statuses={travelerStatuses}
              answers={current}
              onAnswer={(key, value) => patchAnswer(country, key, value)}
            />
            {variant === "admin" && request?.launched_by_name ? (
              <p className="text-xs text-[#C5A880]">Lancée pour le client par {request.launched_by_name}.</p>
            ) : null}
            {astraFillsCountry(country) && started && (request?.step === "preparation" || request?.step === "remplissage") ? (
              <p className="sr-only">Le formulaire se remplit ensuite.</p>
            ) : null}
          </div>
        );
      })}

      {(variant === "admin" || proposed) &&
        others
          .filter((entry) => variant === "admin" || (proposed && !settled.includes(entry.iso)))
          .map((entry) => (
        <div key={entry.iso} className="rounded-[1.35rem] bg-white px-4 py-4 text-sm text-[var(--admin-navy)]">
          <p>
            <span className="font-semibold">{entry.name}</span>
            {entry.formality ? ` — ${entry.formality}` : " — formalité non identifiée"}
          </p>
          {entry.applyUrl ? (
            <a
              href={entry.applyUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex h-10 items-center rounded-full bg-[var(--surface-2)] px-4 text-sm font-semibold ring-1 ring-[#e5e3dc]"
            >
              Lien officiel
            </a>
          ) : null}
        </div>
      ))}

      {trip.unknownIatas.map((code) => (
        <p key={code} className="text-sm text-[var(--admin-navy)]">
          Aéroport {code} non reconnu.
        </p>
      ))}

      {(variant === "admin" || proposed) &&
      !trip.needsFormality &&
      !trip.unknownIatas.length &&
      !trip.unknownCountries.length ? (
        <p className="rounded-[1.35rem] bg-white px-4 py-4 text-sm text-[var(--admin-navy)]">
          Aucune formalité identifiée pour un passeport français sur ces vols.
        </p>
      ) : null}

      {error ? <p className="text-sm text-red-700">{error}</p> : null}
    </section>
  );
}

function AgencyLaunchCard({
  entry,
  country,
  open,
  busy,
  locked,
  ready,
  error,
  gapNote,
  passportNote,
  quote,
  travelers,
  chosen,
  answers,
  onAnswer,
  onToggle,
  onOpen,
  onClose,
  onConfirm,
}: {
  entry: FormalityEntry;
  country: VisaCorridor;
  open: boolean;
  busy: boolean;
  locked: boolean;
  ready: boolean;
  error: string | null;
  gapNote: string | null;
  passportNote: string | null;
  quote: string;
  travelers: CrmBookingTraveler[];
  chosen: string[];
  answers: EstaAnswers;
  onAnswer: (key: keyof EstaAnswers, value: string) => void;
  onToggle: (id: string) => void;
  onOpen: () => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const canConfirm = ready && !passportNote && (travelers.length === 0 || chosen.length > 0);
  return (
    <article className="rounded-2xl bg-[#faf9f6] px-4 py-4 text-[var(--admin-navy)] ring-1 ring-[#e5e3dc]">
      <p className="text-[10px] font-semibold tracking-[0.14em] text-[#C5A880] uppercase">
        {entry.formality || "Formalité"}
      </p>
      <h3 className="font-display mt-1 text-base font-semibold">{entry.name}</h3>
      {open ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm leading-snug">
            Les réponses sont celles du formulaire client. Le prix apparaît ici, avant la confirmation.
          </p>
          {country === "US" ? (
            <div className="grid gap-3">
              <AdminField label="Adresse du séjour aux États-Unis" value={answers.usAddress} onChange={(value) => onAnswer("usAddress", value)} />
              <AdminField label="Emploi" value={answers.employment} onChange={(value) => onAnswer("employment", value)} />
              <AdminField label="Pays visités" value={answers.countriesVisited} onChange={(value) => onAnswer("countriesVisited", value)} />
              <AdminField label="Refus de visa antérieur" value={answers.priorRefusal} onChange={(value) => onAnswer("priorRefusal", value)} />
            </div>
          ) : null}
          {country === "GB" ? (
            <AdminField label="Refus de visa antérieur" value={answers.priorRefusal} onChange={(value) => onAnswer("priorRefusal", value)} />
          ) : null}
          <p className="text-sm leading-snug">{quote}</p>
          {travelers.length ? (
            <ul className="space-y-2">
              {travelers.map((traveler) => (
                <li key={traveler.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={chosen.includes(traveler.id)}
                      onChange={() => onToggle(traveler.id)}
                      className="h-4 w-4 accent-[#0B192C]"
                    />
                    {travelerDisplayName(traveler)}
                  </label>
                </li>
              ))}
            </ul>
          ) : null}
          <button
            type="button"
            disabled={locked || !canConfirm}
            onClick={onConfirm}
            className="inline-flex h-10 w-full items-center justify-center rounded-full bg-[#0B192C] px-4 text-sm font-semibold text-[#faf9f6] disabled:opacity-50"
          >
            {busy ? "Demande en cours…" : "Confirmer"}
          </button>
          <button
            type="button"
            disabled={locked}
            onClick={onClose}
            className="inline-flex h-10 w-full items-center justify-center rounded-full text-sm font-semibold text-[var(--admin-navy)]"
          >
            Pas maintenant
          </button>
          <BusyBar active={busy} label="Demande en cours…" />
          {gapNote ? <p className="text-sm text-red-700">{gapNote}</p> : null}
          {passportNote ? <p className="text-sm text-red-700">{passportNote}</p> : null}
          {error ? <p className="text-sm text-red-700">{error}</p> : null}
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <p className="text-sm leading-snug">Le client n’a pas confirmé. Vous pouvez lancer la demande à sa place.</p>
          <button
            type="button"
            disabled={locked}
            onClick={onOpen}
            className="inline-flex h-10 w-full items-center justify-center rounded-full bg-[#C5A880] px-4 text-sm font-semibold text-[#0B192C] disabled:opacity-50"
          >
            Lancer la demande pour le client
          </button>
        </div>
      )}
    </article>
  );
}

function StartField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1.5 text-xs font-semibold text-[#C5A880]">
      {label}
      <input
        className="min-h-11 rounded-2xl border border-[#C5A880]/35 bg-white/5 px-3 text-sm font-normal text-[#faf9f6] outline-none"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function AdminField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1.5 text-xs font-semibold text-[var(--admin-navy)]">
      {label}
      <input
        className="rounded-2xl border border-[#e5e3dc] bg-white px-3 py-3 text-sm font-normal text-[var(--admin-navy)] outline-none"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

