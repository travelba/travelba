"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CLIENT_PREVIEW_NOTE, useClientPreview } from "@/components/account/client-preview";
import { BusyBar } from "@/components/crm/BusyBar";
import { Icon } from "@/components/crm/icons";
import { FileOpenLink } from "@/components/crm/FileOpen";
import { TripVisaUploads } from "@/components/crm/TripVisaUploads";
import { todayIsoDate } from "@/lib/crm/money";
import { documentMatchesTraveler, travelerDisplayName } from "@/lib/crm/trip-documents";
import { officialVisaApplyUrl } from "@/lib/crm/visa-fr";
import {
  agencyLaunchReady,
  confirmBlockMessage,
  formalityName,
  visaConfirmationCopy,
  type ClientVisaStep,
  type EstaAnswers,
} from "@/lib/crm/visa-flow";
import type { VisaCorridor } from "@/lib/crm/visa-fees";
import {
  buildFormalityBoard,
  formalityCountCopy,
  TRAVELER_FORMALITY_STATUSES,
  travelerNeedsPortalFill,
  type TravelerFormalityStatus,
  type VisaTravelerRow,
} from "@/lib/crm/visa-traveler";
import type { CrmBookingTraveler, CrmTravelDocument } from "@/lib/crm/types";

type VisaRequest = {
  country: string;
  step?: ClientVisaStep | null;
  status?: string | null;
  accepted_at?: string | null;
  traveler_ids?: string[] | null;
};

const EMPTY: EstaAnswers = { usAddress: "", employment: "", countriesVisited: "", priorRefusal: "" };

const STATUS_OPTIONS: { value: TravelerFormalityStatus; label: string }[] = [
  { value: "non_demande", label: "Pas demandée" },
  { value: "en_cours", label: "En cours" },
  { value: "pret", label: "Prête" },
  { value: "refuse", label: "Refusée" },
  { value: "expire", label: "Expirée" },
  { value: "document_manquant", label: "Passeport manquant" },
];

function givenName(traveler: CrmBookingTraveler) {
  const first = (traveler.first_name || "").trim().split(/\s+/)[0];
  return first || travelerDisplayName(traveler).split(" ")[0] || "voyageur";
}

function hasFrenchPassport(traveler: CrmBookingTraveler, documents: CrmTravelDocument[]) {
  return documents.some(
    (doc) => doc.doc_type === "passport" && doc.issuing_country === "FR" && Boolean(doc.number) && documentMatchesTraveler(doc, traveler)
  );
}

function ProgressRing({ value }: { value: number }) {
  const radius = 28;
  const turn = 2 * Math.PI * radius;
  const offset = turn - (Math.max(0, Math.min(100, value)) / 100) * turn;
  return (
    <svg viewBox="0 0 72 72" className="h-16 w-16" aria-hidden>
      <circle cx="36" cy="36" r={radius} fill="none" stroke="rgba(250,249,246,0.14)" strokeWidth="3" />
      <circle
        cx="36"
        cy="36"
        r={radius}
        fill="none"
        stroke="#C5A880"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={turn}
        strokeDashoffset={offset}
        transform="rotate(-90 36 36)"
      />
    </svg>
  );
}

async function readError(res: Response) {
  const json = (await res.json().catch(() => null)) as { error?: string } | null;
  return json?.error || "La demande n’a pas pu partir.";
}

export function FormalityCard({
  variant,
  bookingId,
  reference,
  country,
  countryName,
  returnOn,
  request,
  travelers,
  documents,
  statuses = [],
  answers,
  onAnswer,
}: {
  variant: "admin" | "client";
  bookingId: string;
  reference: string;
  country: VisaCorridor;
  countryName: string;
  returnOn?: string | null;
  request?: VisaRequest | null;
  travelers: CrmBookingTraveler[];
  documents: CrmTravelDocument[];
  statuses?: VisaTravelerRow[];
  answers?: EstaAnswers;
  onAnswer?: (key: keyof EstaAnswers, value: string) => void;
}) {
  const router = useRouter();
  const preview = useClientPreview();
  const [openId, setOpenId] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { status: TravelerFormalityStatus; sentOn: string; reason: string; ref: string }>>({});
  const today = todayIsoDate();
  const board = buildFormalityBoard({
    travelers: travelers.map((traveler) => ({
      id: traveler.id,
      firstName: givenName(traveler),
      hasPassport: hasFrenchPassport(traveler, documents),
    })),
    country,
    on: today,
    returnOn: returnOn || null,
    bookingId,
    documents,
    request: request
      ? {
          accepted: Boolean(request.accepted_at),
          travelerIds: request.traveler_ids || [],
          status: request.status,
          acceptedAt: request.accepted_at,
        }
      : null,
    stored: statuses.filter((row) => row.country === country),
  });
  const current = answers || EMPTY;
  const ready = agencyLaunchReady(country, current);
  const endpoint = variant === "admin" ? `/api/admin/bookings/${bookingId}/visa` : `/api/client/bookings/${reference}/visa`;

  function draftFor(travelerId: string, status: TravelerFormalityStatus) {
    const stored = statuses.find((row) => row.traveler_id === travelerId && row.country === country);
    return (
      drafts[travelerId] || {
        status,
        sentOn: (stored?.sent_at || "").slice(0, 10),
        reason: stored?.refusal_reason || "",
        ref: stored?.external_ref_last4 || "",
      }
    );
  }

  function openConfirm(travelerId: string) {
    setError(null);
    setPicked([travelerId]);
    setOpenId(travelerId);
  }

  async function confirm() {
    if (preview) {
      setError(CLIENT_PREVIEW_NOTE);
      return;
    }
    if (!picked.length) return;
    setBusy(country);
    setError(null);
    const payload =
      variant === "admin"
        ? { action: "lancer", country, answers: current, confirm: true, travelerIds: picked }
        : {
            country,
            answers: current,
            confirm: true,
            travelerIds: picked,
            remplirIds: board.rows
              .filter((row) =>
                travelerNeedsPortalFill({
                  country,
                  status: row.status,
                  fillState: row.fillState,
                  sentAt: row.storedSentAt,
                  updatedAt: row.updatedAt,
                })
              )
              .map((row) => row.travelerId),
          };
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    setBusy(null);
    if (!res.ok) {
      setError(await readError(res));
      return;
    }
    setOpenId(null);
    router.refresh();
  }

  async function relaunch(travelerId: string) {
    if (preview) {
      setError(CLIENT_PREVIEW_NOTE);
      return;
    }
    setBusy(travelerId);
    setError(null);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "relancer", country, travelerId }),
    });
    setBusy(null);
    if (!res.ok) {
      setError(await readError(res));
      return;
    }
    router.refresh();
  }

  async function fillUnfilled(travelerIds: string[]) {
    if (preview) {
      setError(CLIENT_PREVIEW_NOTE);
      return;
    }
    if (!travelerIds.length) return;
    setBusy(country);
    setError(null);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "remplir", country, travelerIds }),
    });
    setBusy(null);
    if (!res.ok) {
      setError(await readError(res));
      return;
    }
    router.refresh();
  }

  async function saveStatus(travelerId: string, status: TravelerFormalityStatus) {
    if (preview) {
      setError(CLIENT_PREVIEW_NOTE);
      return;
    }
    const draft = draftFor(travelerId, status);
    setBusy(travelerId);
    setError(null);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "statut_voyageur",
        country,
        travelerId,
        status: draft.status,
        sentOn: draft.sentOn,
        refusalReason: draft.reason,
        externalRef: draft.ref,
      }),
    });
    setBusy(null);
    if (!res.ok) {
      setError(await readError(res));
      return;
    }
    router.refresh();
  }

  const missing = board.rows.filter((row) => row.action === "demander");
  const unfilled = board.rows.filter((row) =>
    travelerNeedsPortalFill({
      country,
      status: row.status,
      fillState: row.fillState,
      sentAt: row.storedSentAt,
      updatedAt: row.updatedAt,
    })
  );
  const groupMissing = missing.length > 1;
  const count = picked.length || 1;
  const quote = visaConfirmationCopy({ travelers: count, country });
  const gap =
    country === "GB" && !ready
      ? confirmBlockMessage("antécédent de refus manquant", country, current)
      : country === "US" && !ready
        ? confirmBlockMessage("questionnaire ESTA incomplet", country, current)
        : null;

  if (variant === "client") {
    const confirmOpen = Boolean(openId);
    const names = new Map(travelers.map((traveler) => [traveler.id, personName(traveler)]));
    return (
      <article className="rounded-[1.35rem] bg-white px-5 py-6 text-[var(--admin-navy)] ring-1 ring-[#e5e3dc]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold">Visas {countryName}</h2>
            <p className="mt-0.5 text-sm text-muted">{formalityName(country)}</p>
          </div>
          <p className="pt-1 text-sm font-medium">{formalityCountCopy(board.ready, board.total)}</p>
        </div>
        <div
          className="mt-3 h-1 overflow-hidden rounded-full bg-[var(--admin-sky)]"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={board.percent}
          aria-label={formalityCountCopy(board.ready, board.total)}
        >
          <div className="h-full rounded-full bg-[var(--admin-gold)]" style={{ width: `${board.percent}%` }} />
        </div>
        <div className="mt-4 hidden grid-cols-[minmax(0,1.15fr)_6.5rem_minmax(0,1.2fr)_auto] gap-3 px-1 text-[11px] font-semibold tracking-wide text-muted uppercase min-[480px]:grid">
          <span>Voyageur</span>
          <span>Statut</span>
          <span>Détail</span>
          <span className="text-right">Action</span>
        </div>
        <ul className="mt-1 border-t border-[#e5e3dc]">
          {board.rows.map((row) => {
            const showAsk = row.action === "demander" && !groupMissing;
            return (
              <li
                key={row.travelerId}
                className="grid grid-cols-1 items-center gap-2 border-b border-[#e5e3dc] py-3.5 min-[480px]:grid-cols-[minmax(0,1.15fr)_6.5rem_minmax(0,1.2fr)_auto] min-[480px]:gap-3"
              >
                <div className="flex items-center justify-between gap-3 min-[480px]:contents">
                  <span className="min-w-0 truncate text-sm font-medium">{names.get(row.travelerId) || row.firstName}</span>
                  <StatusPill status={row.status} />
                </div>
                <p className="text-sm text-muted">{clientDetail(row, country)}</p>
                <div className="justify-self-end">
                  <ClientAction
                    row={row}
                    busy={busy !== null}
                    showAsk={showAsk}
                    onAsk={() => openConfirm(row.travelerId)}
                    onRedo={() => openConfirm(row.travelerId)}
                    onRelaunch={() => void relaunch(row.travelerId)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
        {(groupMissing || unfilled.length > 0) && !confirmOpen ? (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => {
              setError(null);
              if (!missing.length) {
                void fillUnfilled(unfilled.map((row) => row.travelerId));
                return;
              }
              setPicked(missing.map((row) => row.travelerId));
              setOpenId("groupe");
            }}
            className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-full bg-[var(--admin-navy)] px-4 text-sm font-semibold text-[#faf9f6] disabled:opacity-50"
          >
            {missing.length ? "Demander pour les voyageurs manquants" : "Relancer le remplissage"}
          </button>
        ) : null}
        {confirmOpen ? (
          <div className="mt-8 space-y-4 border-t border-[#e5e3dc] pt-6">
            {country === "US" ? (
              <div className="grid gap-3">
                <QuietField label="Adresse du séjour aux États-Unis" value={current.usAddress} onChange={(value) => onAnswer?.("usAddress", value)} />
                <QuietField label="Emploi" value={current.employment} onChange={(value) => onAnswer?.("employment", value)} />
                <QuietField label="Pays visités" value={current.countriesVisited} onChange={(value) => onAnswer?.("countriesVisited", value)} />
                <QuietField label="Refus de visa antérieur" value={current.priorRefusal} onChange={(value) => onAnswer?.("priorRefusal", value)} />
              </div>
            ) : null}
            {country === "GB" ? (
              <QuietField label="Refus de visa antérieur" value={current.priorRefusal} onChange={(value) => onAnswer?.("priorRefusal", value)} />
            ) : null}
            <p className="text-sm leading-relaxed">{quote}</p>
            <ul className="space-y-2">
              {travelers.map((traveler) => (
                <li key={traveler.id}>
                  <label className="flex min-h-11 items-center gap-3 text-sm">
                    <input
                      type="checkbox"
                      checked={picked.includes(traveler.id)}
                      onChange={() =>
                        setPicked((prev) =>
                          prev.includes(traveler.id) ? prev.filter((id) => id !== traveler.id) : [...prev, traveler.id]
                        )
                      }
                      className="h-4 w-4 accent-[var(--admin-navy)]"
                    />
                    {personName(traveler)}
                  </label>
                </li>
              ))}
            </ul>
            <button
              type="button"
              disabled={busy !== null || !ready || picked.length < 1}
              onClick={() => void confirm()}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-[var(--admin-navy)] px-4 text-sm font-semibold text-[#faf9f6] disabled:opacity-50"
            >
              {busy === country ? "Demande en cours…" : "Confirmer"}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => setOpenId(null)}
              className="inline-flex min-h-11 w-full items-center justify-center text-sm text-muted"
            >
              Pas maintenant
            </button>
            {gap ? <p className="text-sm text-red-700">{gap}</p> : null}
          </div>
        ) : null}
        <BusyBar active={busy !== null} label="Demande en cours…" />
        {error ? <p className="mt-4 text-sm text-red-700">{error}</p> : null}
        <details className="mt-10">
          <summary className="cursor-pointer text-sm text-muted">J’ai déjà une autorisation</summary>
          <div className="mt-4">
            <TripVisaUploads
              variant="client"
              bookingId={bookingId}
              reference={reference}
              travelers={travelers}
              documents={documents}
              entries={[{ iso: country, name: countryName }]}
              hideTitle
              hideList
              quiet
            />
          </div>
        </details>
        <a
          href={officialVisaApplyUrl(country) || "#"}
          target="_blank"
          rel="noreferrer"
          className="mt-4 inline-flex text-sm text-muted underline underline-offset-4"
        >
          Lien officiel
        </a>
      </article>
    );
  }

  return (
    <article className="overflow-hidden rounded-2xl bg-[#0B192C] text-[#faf9f6] shadow-[0_8px_22px_rgba(11,25,44,0.14)]">
      <div className="px-4 py-4">
        <p className="text-[10px] font-semibold tracking-[0.14em] text-[#C5A880] uppercase">Formalités {countryName}</p>
        <p className="mt-1 text-sm font-semibold">{formalityName(country)}</p>
        <div className="mt-3 flex items-center gap-3">
          <div className="relative shrink-0">
            <ProgressRing value={board.percent} />
            <div className="absolute inset-0 flex items-center justify-center">
              <p className="font-display text-base leading-none font-semibold tabular-nums">
                {board.percent}
                <span className="text-[10px] font-medium text-[#C5A880]">%</span>
              </p>
            </div>
          </div>
          <p
            className="text-sm font-semibold leading-snug"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={board.percent}
            aria-label={`${board.headline}, ${board.percent} pour cent`}
          >
            {board.headline}
          </p>
        </div>
        <ul className="mt-4 space-y-3">
          {board.rows.map((row) => {
            const draft = draftFor(row.travelerId, row.status);
            return (
              <li key={row.travelerId} className="rounded-xl bg-white/[0.04] p-3 ring-1 ring-white/10">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold">{row.firstName}</p>
                  <span className="rounded-full bg-[#C5A880]/15 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-[#C5A880] uppercase">
                    {row.label}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-snug text-[#faf9f6]/75">{row.phrase}</p>
                <p className="mt-1 text-[11px] text-[#C5A880]">
                  {row.sentAt ? `Envoyée le ${row.sentAt.slice(0, 10)}. ` : ""}
                  {row.relaunchCount
                    ? `${row.relaunchCount} relance${row.relaunchCount > 1 ? "s" : ""}${row.relaunchedBy === "client" ? ", par le client" : row.relaunchedBy === "agence" ? ", par l’agence" : ""}.`
                    : "Aucune relance."}
                  {row.externalRefLast4 ? ` Réf. ····${row.externalRefLast4}.` : ""}
                </p>
                <div className="mt-3 grid gap-2">
                    <label className="grid gap-1 text-[11px] font-semibold text-[#C5A880]">
                      Statut
                      <select
                        value={draft.status}
                        onChange={(event) => {
                          const status = event.target.value as TravelerFormalityStatus;
                          if (!(TRAVELER_FORMALITY_STATUSES as readonly string[]).includes(status)) return;
                          setDrafts((prev) => ({ ...prev, [row.travelerId]: { ...draft, status } }));
                        }}
                        className="min-h-11 rounded-xl border border-white/15 bg-[#0B192C] px-3 text-sm font-normal text-[#faf9f6]"
                      >
                        {STATUS_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grid gap-1 text-[11px] font-semibold text-[#C5A880]">
                      Envoyée le
                      <input
                        type="date"
                        value={draft.sentOn}
                        onChange={(event) => setDrafts((prev) => ({ ...prev, [row.travelerId]: { ...draft, sentOn: event.target.value } }))}
                        className="min-h-11 rounded-xl border border-white/15 bg-[#0B192C] px-3 text-sm font-normal text-[#faf9f6]"
                      />
                    </label>
                    <label className="grid gap-1 text-[11px] font-semibold text-[#C5A880]">
                      Référence, 4 derniers caractères
                      <input
                        value={draft.ref}
                        maxLength={4}
                        onChange={(event) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [row.travelerId]: { ...draft, ref: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(-4) },
                          }))
                        }
                        className="min-h-11 rounded-xl border border-white/15 bg-[#0B192C] px-3 text-sm font-normal text-[#faf9f6]"
                      />
                    </label>
                    {draft.status === "refuse" ? (
                      <label className="grid gap-1 text-[11px] font-semibold text-[#C5A880]">
                        Motif du refus
                        <input
                          value={draft.reason}
                          onChange={(event) => setDrafts((prev) => ({ ...prev, [row.travelerId]: { ...draft, reason: event.target.value } }))}
                          className="min-h-11 rounded-xl border border-white/15 bg-[#0B192C] px-3 text-sm font-normal text-[#faf9f6]"
                        />
                      </label>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void saveStatus(row.travelerId, draft.status)}
                      className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-[#C5A880] px-4 text-sm font-semibold text-[#0B192C] disabled:opacity-50"
                    >
                      {busy === row.travelerId ? "Enregistrement…" : "Enregistrer le statut"}
                    </button>
                  </div>
              </li>
            );
          })}
        </ul>
        <BusyBar active={busy !== null} label="Demande en cours…" tone="light" />
        {error ? <p className="mt-2 text-sm text-[#f3c7c7]">{error}</p> : null}
        <details className="mt-4 rounded-xl bg-white/[0.04] p-3 ring-1 ring-white/10">
          <summary className="cursor-pointer text-sm font-semibold text-[#C5A880]">J’ai déjà une autorisation</summary>
          <div className="mt-3 text-[#0B192C]">
            <TripVisaUploads
              variant={variant}
              bookingId={bookingId}
              reference={reference}
              travelers={travelers}
              documents={documents}
              entries={[{ iso: country, name: countryName }]}
              hideTitle
              hideList
            />
          </div>
        </details>
        <a
          href={officialVisaApplyUrl(country) || "#"}
          target="_blank"
          rel="noreferrer"
          className="mt-3 flex min-h-11 items-center justify-center rounded-full text-sm font-semibold text-[#faf9f6] ring-1 ring-white/25"
        >
          Lien officiel
        </a>
      </div>
    </article>
  );
}

function personName(traveler: CrmBookingTraveler) {
  const name = [traveler.first_name, traveler.last_name].filter((part) => part?.trim()).join(" ").trim();
  return name || travelerDisplayName(traveler);
}

function numericDate(value: string, withYear: boolean) {
  const iso = value.slice(0, 10);
  const [year, month, day] = iso.split("-");
  if (!year || !month || !day) return "";
  return withYear ? `${day}/${month}/${year}` : `${Number(day)}/${month}`;
}

function clientDetail(
  row: {
    status: TravelerFormalityStatus;
    validUntil: string | null;
    sentAt: string | null;
    fillState: string | null;
    fillStale?: boolean;
    storedSentAt: string | null;
  },
  country: string
) {
  if (row.status === "pret" && row.validUntil) return `Valable jusqu’au ${numericDate(row.validUntil, true)}`;
  if (row.status === "pret") return "Autorisation prête";
  if (row.status === "en_cours" && country === "IL") {
    if (row.fillState === "pret") return "Formulaire prêt";
    if (row.fillStale || row.fillState === "bloque") return "Remplissage bloqué";
    if (row.fillState === "en_cours") return "Remplissage en cours";
    if (row.fillState === "a_lancer" || !row.storedSentAt) return "Remplissage à lancer";
  }
  if (row.status === "en_cours" && row.sentAt) return `Envoyée le ${numericDate(row.sentAt, false)}`;
  if (row.status === "en_cours") return "Demande en cours";
  if (row.status === "refuse") return "Demande refusée";
  if (row.status === "expire") return "Expire avant le retour";
  if (row.status === "document_manquant") return "Passeport manquant";
  return "Pas encore demandée";
}

const CLIENT_PILL: Record<TravelerFormalityStatus, { label: string; icon: string; className: string }> = {
  pret: { label: "Prêt", icon: "check", className: "bg-[var(--admin-navy)] text-[var(--aura-surface)]" },
  en_cours: { label: "En cours", icon: "timer", className: "bg-[var(--admin-peach)] text-[var(--admin-navy)]" },
  non_demande: { label: "Manque", icon: "close", className: "bg-transparent text-[var(--admin-navy)] ring-1 ring-[var(--admin-gold)]" },
  document_manquant: { label: "Manque", icon: "close", className: "bg-transparent text-[var(--admin-navy)] ring-1 ring-[var(--admin-gold)]" },
  refuse: { label: "Refusé", icon: "close", className: "bg-transparent text-[var(--admin-navy)] ring-1 ring-[var(--admin-gold)]" },
  expire: { label: "Expiré", icon: "event", className: "bg-[var(--surface-2)] text-[var(--muted)]" },
};

function StatusPill({ status }: { status: TravelerFormalityStatus }) {
  const pill = CLIENT_PILL[status];
  return (
    <span className={`inline-flex h-6 w-fit items-center gap-1 rounded-full px-2 text-[11px] font-semibold ${pill.className}`}>
      <Icon name={pill.icon} className="h-3 w-3" strokeWidth={2.25} />
      {pill.label}
    </span>
  );
}

function ClientAction({
  row,
  busy,
  showAsk,
  onAsk,
  onRedo,
  onRelaunch,
}: {
  row: { action: string | null; button: string | null; filePath: string | null };
  busy: boolean;
  showAsk: boolean;
  onAsk: () => void;
  onRedo: () => void;
  onRelaunch: () => void;
}) {
  const className =
    "inline-flex h-9 shrink-0 items-center justify-center rounded-full px-3 text-xs font-semibold text-[var(--admin-navy)] ring-1 ring-[#e5e3dc] disabled:opacity-50";
  if (row.action === "ouvrir" && row.filePath) {
    return (
      <FileOpenLink path={row.filePath} className={className}>
        {row.button}
      </FileOpenLink>
    );
  }
  if (row.action === "passeport") {
    return (
      <Link href="/mon-compte/profil/documents" className={className}>
        Ajouter le passeport
      </Link>
    );
  }
  if (row.action === "relancer") {
    return (
      <button type="button" disabled={busy} onClick={onRelaunch} className={className}>
        Relancer
      </button>
    );
  }
  if (showAsk) {
    return (
      <button type="button" disabled={busy} onClick={onAsk} className={className}>
        Demander
      </button>
    );
  }
  if (row.action === "refaire" || row.action === "renouveler") {
    return (
      <button type="button" disabled={busy} onClick={onRedo} className={className}>
        Refaire
      </button>
    );
  }
  return null;
}

function QuietField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="grid gap-1.5 text-xs text-muted">
      {label}
      <input
        className="min-h-11 rounded-2xl border border-[#e5e3dc] bg-white px-3 text-sm text-[var(--admin-navy)] outline-none"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

