"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { TrainRequestButton } from "@/components/admin/TrainRequestButton";
import { BusyBar } from "@/components/crm/BusyBar";
import { DateFrInput, Field, MoneyInput, fieldControlClass } from "@/components/crm/fields";
import { FlightBaggageFields } from "@/components/crm/FlightBaggageFields";
import { adminAction } from "@/lib/crm/admin-action";
import { serviceRequestPrefill } from "@/lib/crm/service-request";
import {
  STEP_ADD_LABEL,
  STEP_ADD_MANUAL,
  duplicateOf,
  manualStep,
  orderForNewSteps,
  outsideStayWarning,
  readingDoubts,
  stepTitle,
  type ExistingStep,
  type StepAddKind,
  type StepDraft,
  type StepNeighbor,
  type StepPlacement,
  type StepSide,
  type StepTraveler,
} from "@/lib/crm/step-add";
import type { StepReadResult } from "@/lib/crm/step-add";

export type StepAddScene = {
  stage: "types" | "form" | "recap";
  kind?: StepAddKind;
  files?: { name: string; error?: string | null }[];
  steps?: StepDraft[];
  message?: string;
};

type TravelerFace = StepTraveler & { id: string; name: string };

function splitStamp(value: string) {
  const date = (value || "").slice(0, 10);
  const time = (value || "").match(/T(\d{2}:\d{2})/)?.[1] || "";
  return { date, time };
}

function joinStamp(date: string, time: string) {
  if (!date) return "";
  return time ? `${date}T${time}:00` : date;
}

function doubtInput(active: boolean) {
  return active ? "bg-[var(--admin-peach)] ring-2 ring-accent" : "";
}

export function StepAddDialog({
  bookingId,
  travelers,
  anchor,
  side,
  homeCity = "",
  stayStart = null,
  stayEnd = null,
  existing = [],
  links = [],
  replaceItemId = null,
  preview = false,
  initial = null,
  onClose,
  onSaved,
}: {
  bookingId: string;
  travelers: TravelerFace[];
  anchor: StepNeighbor | null;
  side: StepSide;
  homeCity?: string;
  stayStart?: string | null;
  stayEnd?: string | null;
  existing?: ExistingStep[];
  links?: { id: string; label: string }[];
  replaceItemId?: string | null;
  preview?: boolean;
  initial?: StepAddScene | null;
  onClose: () => void;
  onSaved?: (notice: string) => void;
}) {
  const titleId = useId();
  const fileId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false
  );
  const partyKeys = travelers.map((traveler) => traveler.partyKey);
  const [stage, setStage] = useState<"types" | "form" | "recap">(initial?.stage || "types");
  const [kind, setKind] = useState<StepAddKind | null>(initial?.kind || initial?.steps?.[0]?.kind || null);
  const [steps, setSteps] = useState<StepDraft[]>(initial?.steps || []);
  const [active, setActive] = useState(0);
  const [paths, setPaths] = useState<string[]>([]);
  const [files, setFiles] = useState(initial?.files || []);
  const [message, setMessage] = useState(initial?.message || "");
  const [placement, setPlacement] = useState<StepPlacement>("clicked");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [askTrain, setAskTrain] = useState(false);
  const where = side === "avant" ? "avant" : side === "apres" ? "après" : "à la fin";
  const placeLabel = anchor?.title ? `${where} « ${anchor.title} »` : "à la fin du séjour";

  const closeRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    dialogRef.current?.focus();
  }, [stage]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("[data-fr-calendar]")) return;
      void closeRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function close() {
    if (busy) return;
    if (!preview && paths.length) {
      await adminAction(`/api/admin/bookings/${bookingId}/etapes`, { method: "DELETE", body: { paths } });
    }
    onClose();
  }

  useEffect(() => {
    closeRef.current = () => {
      void close();
    };
  });

  function openManual(next: StepAddKind) {
    const seed = manualStep({ kind: next, side, anchor, homeCity, partyKeys });
    setKind(next);
    setSteps([seed]);
    setActive(0);
    setStage("form");
    setError("");
  }

  async function readFiles(list: File[]) {
    if (!list.length) return;
    setError("");
    if (preview) {
      setFiles(list.map((file) => ({ name: file.name })));
      return;
    }
    setBusy(true);
    const form = new FormData();
    for (const file of list) form.append("file", file);
    const result = await adminAction<StepReadResult>(`/api/admin/bookings/${bookingId}/etapes/lecture`, {
      method: "POST",
      formData: form,
    });
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error || "Lecture impossible.");
      return;
    }
    const data = result.data;
    setPaths(data.paths || []);
    setFiles(data.files || []);
    setMessage(data.message || "");
    if (data.steps.length > 1) {
      setSteps(data.steps);
      setStage("recap");
      return;
    }
    if (data.steps.length === 1) {
      const step = data.steps[0];
      const warnings = [...step.warnings];
      if (kind && kind !== step.kind) warnings.push(`Le document ressemble à : ${STEP_ADD_LABEL[step.kind]}.`);
      setSteps([{ ...step, warnings }]);
      setKind(step.kind);
      setActive(0);
      setStage("form");
      return;
    }
    const fallback = kind || "other";
    setKind(fallback);
    setSteps([manualStep({ kind: fallback, side, anchor, homeCity, partyKeys })]);
    setStage("form");
  }

  function update(index: number, next: StepDraft) {
    const doubts = readingDoubts(next);
    if (next.doubts.lecture && next.details.needs_review === true) doubts.lecture = next.doubts.lecture;
    const stay = outsideStayWarning(next.start_at, next.end_at, stayStart, stayEnd);
    const warnings = next.warnings.filter((warning) => !warning.startsWith("La date ("));
    if (stay) warnings.push(stay);
    const hit = duplicateOf(existing, {
      kind: next.kind,
      title: stepTitle(next),
      supplier: next.supplier,
      confirmation_ref: next.confirmation_ref,
      start_at: next.start_at,
      end_at: next.end_at,
      details: next.details,
    });
    const sameDuplicate = hit?.id === next.duplicate?.id;
    const draft: StepDraft = {
      ...next,
      title: stepTitle(next) || next.title,
      doubts: next.verified ? {} : doubts,
      warnings,
      duplicate: hit,
      duplicateAction: sameDuplicate ? next.duplicateAction : "",
    };
    setSteps((rows) => rows.map((row, rowIndex) => (rowIndex === index ? draft : row)));
  }

  const current = steps[active] || steps[0];
  const position = current
    ? orderForNewSteps({
        existing,
        incoming: steps.map((step) => ({ key: step.key, kind: step.kind, start_at: step.start_at })),
        anchorId: anchor?.id || null,
        side,
        choice: placement,
        custom: false,
      })
    : null;

  async function confirm() {
    if (preview) {
      onSaved?.("Aperçu : rien n’est écrit.");
      onClose();
      return;
    }
    const pending = steps.find((step) => step.duplicate && !step.duplicateAction);
    if (pending) {
      setError("Choisissez : fusionner, remplacer, ou créer une étape à part.");
      setStage(steps.length > 1 ? "recap" : "form");
      return;
    }
    setBusy(true);
    setError("");
    const result = await adminAction<{ notice?: string }>(`/api/admin/bookings/${bookingId}/etapes`, {
      method: "POST",
      body: {
        placement: steps.length > 1 ? "chrono" : placement,
        anchorId: anchor?.id || null,
        side,
        replaceItemId,
        paths,
        steps,
      },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error || "L’étape n’a pas été ajoutée.");
      return;
    }
    setPaths([]);
    onSaved?.(result.data?.notice || "Étape ajoutée.");
    onClose();
  }

  const trainDefaults = anchor
    ? serviceRequestPrefill({
        kind: "train",
        side: side === "avant" ? "avant" : "apres",
        neighbor: {
          id: anchor.id,
          kind: anchor.kind,
          title: anchor.title,
          city: anchor.city,
          from: anchor.from,
          to: anchor.to,
          start: anchor.start_at,
          end: anchor.end_at,
        },
        homeCity,
      })
    : null;

  const node = (
    <div className="admin-portal fixed inset-0 z-50 flex items-end justify-center bg-[#0b192c]/55 p-3 sm:items-center">
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-[#e8e4dc] bg-white text-[#1a1c1a] shadow-2xl outline-none"
      >
        <div className="border-b border-[#e8e4dc] bg-[#faf9f6] px-5 py-4">
          <p id={titleId} className="font-display text-lg font-bold text-[#0b192c]">
            {replaceItemId ? "Remplacer le document" : "Ajouter une étape"}
          </p>
          <p className="mt-0.5 text-sm text-[#44474c]">{replaceItemId ? "La lecture remplit l’étape. L’ancienne pièce est détachée." : `Insertion ${placeLabel}.`}</p>
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <BusyBar active={busy} label="Lecture du document…" />
          {error ? (
            <p role="alert" className="rounded-2xl bg-[#f8e8e4] px-4 py-3 text-sm font-semibold text-[var(--admin-red)]">
              {error}
            </p>
          ) : null}
          {stage === "types" ? (
            <>
              <div role="radiogroup" aria-label="Type d’étape" className="grid grid-cols-2 gap-2">
                {STEP_ADD_MANUAL.map((option) => (
                  <button
                    key={option.kind}
                    type="button"
                    role="radio"
                    aria-checked={kind === option.kind}
                    onClick={() => openManual(option.kind)}
                    className="admin-tap rounded-2xl bg-[var(--admin-navy)] px-3 py-3 text-sm font-semibold text-white"
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <DropZone fileId={fileId} files={files} busy={busy} onFiles={(list) => void readFiles(list)} />
            </>
          ) : null}
          {stage === "recap" ? (
            <div className="space-y-3">
              <p className="text-sm text-[#44474c]">
                {steps.length} étapes lues. Chacune est rangée à sa date. Le même document est joint à chaque trajet.
              </p>
              <ul className="space-y-2">
                {steps.map((step, index) => (
                  <li key={step.key} className="rounded-2xl border border-[#e8e4dc] px-3 py-3">
                    <p className="text-sm font-semibold text-[#0b192c]">
                      {STEP_ADD_LABEL[step.kind]} · {step.title || "Sans titre"}
                    </p>
                    <p className="text-xs text-[#44474c]">{(step.start_at || "").slice(0, 10) || "Date à préciser"}</p>
                    {Object.keys(step.doubts).length ? <p className="mt-1 text-xs font-semibold text-accent">À vérifier</p> : null}
                    {step.warnings.map((warning) => (
                      <p key={warning} className="mt-1 text-xs font-semibold text-[var(--admin-navy)]">
                        {warning}
                      </p>
                    ))}
                    {step.duplicate ? (
                      <p className="mt-1 text-xs font-semibold text-[var(--admin-navy)]">Déjà au dossier : {step.duplicate.title}</p>
                    ) : null}
                    <button type="button" className="mt-2 text-xs font-semibold text-[var(--admin-navy)] underline" onClick={() => { setActive(index); setStage("form"); }}>
                      Corriger
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {stage === "form" && current ? (
            <StepForm
              step={current}
              links={links}
              travelers={travelers}
              files={files}
              fileId={`${fileId}-form`}
              busy={busy}
              message={message}
              positionDiffers={Boolean(position?.differs) && steps.length === 1 && !replaceItemId}
              placement={placement}
              onPlacement={setPlacement}
              onFiles={(list) => void readFiles(list)}
              onChange={(next) => update(active, next)}
              onAskTrain={current.kind === "rail" && trainDefaults ? () => setAskTrain(true) : null}
            />
          ) : null}
          {askTrain && trainDefaults ? (
            <TrainRequestButton
              bookingId={bookingId}
              travelers={travelers.map((traveler) => ({ id: traveler.id, name: traveler.name }))}
              defaults={trainDefaults}
              embedded
              startOpen
              preview={preview}
              anchorItemId={anchor?.id}
              anchorSide={side === "avant" ? "avant" : "apres"}
              onCancel={() => setAskTrain(false)}
              onDone={() => {
                setAskTrain(false);
                onClose();
              }}
            />
          ) : null}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-[#e8e4dc] px-5 py-4">
          {stage === "form" && steps.length > 1 ? (
            <button type="button" className="admin-tap h-11 rounded-full border border-[#e8e4dc] bg-white px-4 text-sm font-semibold" onClick={() => setStage("recap")}>
              Récapitulatif
            </button>
          ) : null}
          {stage !== "types" ? (
            <button type="button" className="admin-tap h-11 rounded-full border border-[#e8e4dc] bg-white px-4 text-sm font-semibold" onClick={() => setStage("types")}>
              Type
            </button>
          ) : null}
          <button type="button" className="admin-tap h-11 rounded-full border border-[#e8e4dc] bg-white px-4 text-sm font-semibold" onClick={() => void close()}>
            Annuler
          </button>
          {stage !== "types" ? (
            <button
              type="button"
              disabled={busy || !steps.length}
              onClick={() => void confirm()}
              className="admin-tap h-11 rounded-full bg-[var(--admin-navy)] px-4 text-sm font-semibold text-white disabled:opacity-40"
            >
              {replaceItemId ? "Remplacer" : steps.length > 1 ? `Ajouter les ${steps.length} étapes` : "Ajouter l’étape"}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );

  if (!mounted) return null;
  return createPortal(node, document.body);
}

function DropZone({
  fileId,
  files,
  busy,
  onFiles,
}: {
  fileId: string;
  files: { name: string; error?: string | null }[];
  busy: boolean;
  onFiles: (files: File[]) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        onFiles(Array.from(event.dataTransfer.files || []));
      }}
      className={`rounded-2xl border border-dashed px-4 py-4 ${over ? "border-[var(--admin-gold)] bg-[#f8f3eb]" : "border-[var(--admin-navy)] bg-[#faf9f6]"}`}
    >
      <label htmlFor={fileId} className="block cursor-pointer text-sm font-semibold text-[var(--admin-navy)]">
        Déposer un PDF, une image, une capture ou un e-mail .eml
        <span className="mt-1 block text-xs font-normal text-[#44474c]">Glisser-déposer, ou choisir un fichier. Plusieurs documents d’un coup.</span>
      </label>
      <input
        id={fileId}
        type="file"
        multiple
        disabled={busy}
        accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,.eml,image/*,application/pdf,message/rfc822"
        className="sr-only"
        aria-label="Documents de l’étape"
        onChange={(event) => {
          const list = Array.from(event.target.files || []);
          event.target.value = "";
          onFiles(list);
        }}
      />
      {files.length ? (
        <ul className="mt-3 space-y-1 text-xs text-[#0b192c]">
          {files.map((file) => (
            <li key={file.name}>
              {file.name}
              {file.error ? <span className="mt-0.5 block font-semibold text-accent">{file.error}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function StepForm({
  step,
  links,
  travelers,
  files,
  fileId,
  busy,
  message,
  positionDiffers,
  placement,
  onPlacement,
  onFiles,
  onChange,
  onAskTrain,
}: {
  step: StepDraft;
  links: { id: string; label: string }[];
  travelers: TravelerFace[];
  files: { name: string; error?: string | null }[];
  fileId: string;
  busy: boolean;
  message: string;
  positionDiffers: boolean;
  placement: StepPlacement;
  onPlacement: (next: StepPlacement) => void;
  onFiles: (files: File[]) => void;
  onChange: (next: StepDraft) => void;
  onAskTrain: (() => void) | null;
}) {
  const details = step.details || {};
  const doubts = step.verified ? {} : step.doubts;
  function setDetail(key: string, value: string) {
    onChange({ ...step, details: { ...details, [key]: value } });
  }
  function setWhen(key: "start_at" | "end_at", value: string) {
    onChange({ ...step, [key]: value });
  }
  const purchase = typeof details.document_amount === "number" ? details.document_amount : null;
  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">{STEP_ADD_LABEL[step.kind]}</p>
      {message ? <p className="text-sm font-semibold text-[var(--admin-navy)]">{message}</p> : null}
      {step.warnings.map((warning) => (
        <p key={warning} className="rounded-2xl bg-[#f8f3eb] px-3 py-2 text-sm font-semibold text-[var(--admin-navy)]">
          {warning}
        </p>
      ))}
      {doubts.lecture ? <p className="text-sm font-semibold text-accent">{doubts.lecture}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {step.kind === "flight" || step.kind === "rail" ? (
          <>
            <Field label={step.kind === "flight" ? "Compagnie" : "Opérateur"}>
              <input value={step.supplier} onChange={(event) => onChange({ ...step, supplier: event.target.value })} className={fieldControlClass} />
            </Field>
            <Field label={step.kind === "flight" ? "Numéro de vol" : "Numéro"} error={doubts.flight_number || doubts.train_number}>
              <input
                value={String(details[step.kind === "flight" ? "flight_number" : "train_number"] || "")}
                onChange={(event) => setDetail(step.kind === "flight" ? "flight_number" : "train_number", event.target.value)}
                className={`${fieldControlClass} ${doubtInput(Boolean(doubts.flight_number || doubts.train_number))}`}
              />
            </Field>
            <Field label={step.kind === "flight" ? "Départ" : "Gare de départ"} error={doubts.city_from}>
              <input value={String(details.city_from || "")} onChange={(event) => setDetail("city_from", event.target.value)} className={`${fieldControlClass} ${doubtInput(Boolean(doubts.city_from))}`} />
            </Field>
            <Field label={step.kind === "flight" ? "Arrivée" : "Gare d’arrivée"} error={doubts.city_to}>
              <input value={String(details.city_to || "")} onChange={(event) => setDetail("city_to", event.target.value)} className={`${fieldControlClass} ${doubtInput(Boolean(doubts.city_to))}`} />
            </Field>
            {step.kind === "flight" ? (
              <>
                <Field label="Aéroport départ">
                  <input value={String(details.from || "")} onChange={(event) => setDetail("from", event.target.value)} className={fieldControlClass} />
                </Field>
                <Field label="Aéroport arrivée">
                  <input value={String(details.to || "")} onChange={(event) => setDetail("to", event.target.value)} className={fieldControlClass} />
                </Field>
                <Field label="Terminal">
                  <input value={String(details.terminal || "")} onChange={(event) => setDetail("terminal", event.target.value)} className={fieldControlClass} />
                </Field>
              </>
            ) : (
              <>
                <Field label="Voiture">
                  <input value={String(details.voiture || "")} onChange={(event) => setDetail("voiture", event.target.value)} className={fieldControlClass} />
                </Field>
                <Field label="Place">
                  <input value={String(details.seat || "")} onChange={(event) => setDetail("seat", event.target.value)} className={fieldControlClass} />
                </Field>
              </>
            )}
            <Field label="Classe">
              <input value={String(details.cabin || "")} onChange={(event) => setDetail("cabin", event.target.value)} className={fieldControlClass} />
            </Field>
            {step.kind === "flight" ? (
              <FlightBaggageFields
                details={details}
                onChange={(next) => onChange({ ...step, details: next })}
              />
            ) : null}
            <Field label={step.kind === "flight" ? "PNR" : "Référence"}>
              <input value={step.confirmation_ref} onChange={(event) => onChange({ ...step, confirmation_ref: event.target.value })} className={fieldControlClass} />
            </Field>
          </>
        ) : null}
        {step.kind === "transfer" ? (
          <>
            <Field label="Prestataire">
              <input value={step.supplier} onChange={(event) => onChange({ ...step, supplier: event.target.value })} className={fieldControlClass} />
            </Field>
            <Field label="Véhicule">
              <input value={String(details.vehicle || "")} onChange={(event) => setDetail("vehicle", event.target.value)} className={fieldControlClass} />
            </Field>
            <Field label="Prise en charge" error={doubts.pickup}>
              <input value={String(details.pickup || "")} onChange={(event) => setDetail("pickup", event.target.value)} className={`${fieldControlClass} ${doubtInput(Boolean(doubts.pickup))}`} />
            </Field>
            <Field label="Dépose" error={doubts.dropoff}>
              <input value={String(details.dropoff || "")} onChange={(event) => setDetail("dropoff", event.target.value)} className={`${fieldControlClass} ${doubtInput(Boolean(doubts.dropoff))}`} />
            </Field>
            <Field label="Chauffeur">
              <input value={String(details.driver || "")} onChange={(event) => setDetail("driver", event.target.value)} className={fieldControlClass} />
            </Field>
            <Field label="Téléphone">
              <input value={String(details.phone || "")} onChange={(event) => setDetail("phone", event.target.value)} className={fieldControlClass} />
            </Field>
            {links.length ? (
              <Field label="Vol ou hôtel lié" className="sm:col-span-2">
                <select value={String(details.linked_item_id || "")} onChange={(event) => setDetail("linked_item_id", event.target.value)} className={fieldControlClass}>
                  <option value="">Aucun</option>
                  {links.map((link) => (
                    <option key={link.id} value={link.id}>
                      {link.label}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </>
        ) : null}
        {step.kind === "activity" ? (
          <>
            <Field label="Nom" error={doubts.title} className="sm:col-span-2">
              <input value={step.title} onChange={(event) => onChange({ ...step, title: event.target.value })} className={`${fieldControlClass} ${doubtInput(Boolean(doubts.title))}`} />
            </Field>
            <Field label="Lieu">
              <input value={String(details.city || "")} onChange={(event) => setDetail("city", event.target.value)} className={fieldControlClass} />
            </Field>
            <Field label="Durée">
              <input value={String(details.duration || "")} onChange={(event) => setDetail("duration", event.target.value)} className={fieldControlClass} />
            </Field>
            <Field label="Prestataire">
              <input value={step.supplier} onChange={(event) => onChange({ ...step, supplier: event.target.value })} className={fieldControlClass} />
            </Field>
            <Field label="Point de rendez-vous">
              <input value={String(details.meeting_point || "")} onChange={(event) => setDetail("meeting_point", event.target.value)} className={fieldControlClass} />
            </Field>
          </>
        ) : null}
        {step.kind === "hotel" ? (
          <>
            <Field label="Établissement" error={doubts.title} className="sm:col-span-2">
              <input
                value={String(details.hotel_name || step.title || "")}
                onChange={(event) => onChange({ ...step, title: event.target.value, details: { ...details, hotel_name: event.target.value } })}
                className={`${fieldControlClass} ${doubtInput(Boolean(doubts.title))}`}
              />
            </Field>
            <Field label="Ville">
              <input value={String(details.city || "")} onChange={(event) => setDetail("city", event.target.value)} className={fieldControlClass} />
            </Field>
            <Field label="Référence">
              <input value={step.confirmation_ref} onChange={(event) => onChange({ ...step, confirmation_ref: event.target.value })} className={fieldControlClass} />
            </Field>
            <Field label="Lien de pré-check-in" className="sm:col-span-2">
              <input
                value={String(details.precheckin_url || "")}
                onChange={(event) => setDetail("precheckin_url", event.target.value)}
                placeholder="https://"
                className={fieldControlClass}
              />
            </Field>
          </>
        ) : null}
        {step.kind === "other" ? (
          <>
            <Field label="Titre" error={doubts.title} className="sm:col-span-2">
              <input value={step.title} onChange={(event) => onChange({ ...step, title: event.target.value })} className={`${fieldControlClass} ${doubtInput(Boolean(doubts.title))}`} />
            </Field>
            <Field label="Lieu" className="sm:col-span-2">
              <input value={String(details.city || "")} onChange={(event) => setDetail("city", event.target.value)} className={fieldControlClass} />
            </Field>
            <Field label="Description" className="sm:col-span-2">
              <textarea value={String(details.notes || "")} onChange={(event) => setDetail("notes", event.target.value)} rows={3} className={fieldControlClass} />
            </Field>
          </>
        ) : null}
        <Field label={step.kind === "hotel" ? "Arrivée" : "Début"} error={doubts.start_at}>
          <Stamp value={step.start_at} doubt={Boolean(doubts.start_at)} onChange={(value) => setWhen("start_at", value)} />
        </Field>
        <Field label={step.kind === "hotel" ? "Départ" : "Fin"}>
          <Stamp value={step.end_at} onChange={(value) => setWhen("end_at", value)} />
        </Field>
        <Field label="Prix d’achat">
          <MoneyInput value={purchase} onChange={(amount) => onChange({ ...step, details: { ...details, document_amount: amount } })} />
        </Field>
        <Field label="Prix de vente">
          <MoneyInput value={step.amount} onChange={(amount) => onChange({ ...step, amount })} />
        </Field>
      </div>
      {travelers.length ? (
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-[var(--admin-navy)]">Passagers</legend>
          {travelers.map((traveler) => (
            <label key={traveler.partyKey} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={step.partyKeys.includes(traveler.partyKey)}
                onChange={(event) => {
                  const partyKeys = event.target.checked
                    ? [...step.partyKeys, traveler.partyKey]
                    : step.partyKeys.filter((key) => key !== traveler.partyKey);
                  onChange({ ...step, partyKeys });
                }}
              />
              {traveler.name}
            </label>
          ))}
        </fieldset>
      ) : null}
      {positionDiffers ? (
        <fieldset className="space-y-1 rounded-2xl bg-[#f8f3eb] px-3 py-3">
          <legend className="text-sm font-semibold text-[var(--admin-navy)]">La date ne correspond pas à l’emplacement cliqué.</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="placement" checked={placement === "clicked"} onChange={() => onPlacement("clicked")} />
            La laisser ici
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="placement" checked={placement === "chrono"} onChange={() => onPlacement("chrono")} />
            La ranger par date
          </label>
        </fieldset>
      ) : null}
      {step.duplicate ? (
        <fieldset className="space-y-2 rounded-2xl border border-[#e8e4dc] px-3 py-3">
          <legend className="text-sm font-semibold text-[var(--admin-navy)]">Déjà au dossier : {step.duplicate.title}</legend>
          <p className="text-sm text-[#44474c]">Même réservation ou même séjour. Fusionner complète la carte existante. Créer quand même est journalisé.</p>
          {(
            [
              ["merge", "Fusionner"],
              ["replace", "Remplacer"],
              ["create", "Créer quand même"],
            ] as const
          ).map(([action, label]) => (
            <label key={action} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={`duplicate-${step.key}`}
                checked={step.duplicateAction === action}
                onChange={() => onChange({ ...step, duplicateAction: action })}
              />
              {label}
            </label>
          ))}
        </fieldset>
      ) : null}
      {Object.keys(step.doubts).length ? (
        <label className="flex items-center gap-2 text-sm font-semibold text-[var(--admin-navy)]">
          <input type="checkbox" checked={step.verified} onChange={(event) => onChange({ ...step, verified: event.target.checked })} />
          La lecture est vérifiée
        </label>
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={step.documentVisible}
          onChange={(event) => onChange({ ...step, documentVisible: event.target.checked })}
        />
        Le client peut ouvrir la pièce
      </label>
      <p className="text-xs text-[#44474c]">L’étape reste cachée tant qu’elle n’est pas montrée. Une lecture non vérifiée le reste.</p>
      <DropZone fileId={fileId} files={files} busy={busy} onFiles={onFiles} />
      {onAskTrain ? (
        <button type="button" className="text-sm font-semibold text-[var(--admin-navy)] underline" onClick={onAskTrain}>
          Demander ce train au client
        </button>
      ) : null}
    </div>
  );
}

function Stamp({ value, onChange, doubt = false }: { value: string; onChange: (next: string) => void; doubt?: boolean }) {
  const { date, time } = splitStamp(value);
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
      <DateFrInput value={date} onChange={(next) => onChange(joinStamp(next, time))} className={`${fieldControlClass} ${doubtInput(doubt)}`} />
      <input
        type="time"
        lang="fr-FR"
        value={time}
        aria-label="Heure"
        onChange={(event) => onChange(joinStamp(date, event.target.value))}
        className={`${fieldControlClass} sm:w-[7.5rem] ${doubtInput(doubt)}`}
      />
    </div>
  );
}
