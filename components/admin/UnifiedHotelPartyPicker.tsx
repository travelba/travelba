"use client";

import { useEffect, useId } from "react";
import { createPortal } from "react-dom";
import { Field, fieldControlClass } from "@/components/crm/fields";
import { Icon } from "@/components/crm/icons";
import type { SearchRoomDraft } from "@/lib/crm/hotel-providers/desk-view";

function emptyRoom(): SearchRoomDraft {
  return { adults: 2, ages: [] };
}

export function partySummary(rooms: SearchRoomDraft[]) {
  const adults = rooms.reduce((sum, room) => sum + room.adults, 0);
  const children = rooms.reduce((sum, room) => sum + room.ages.length, 0);
  const people = children
    ? `${adults} ad. · ${children} enf.`
    : adults > 1
      ? `${adults} adultes`
      : "1 adulte";
  const roomLabel = rooms.length > 1 ? `${rooms.length} chambres` : "1 chambre";
  const guestLine = children
    ? `${adults > 1 ? `${adults} adultes` : "1 adulte"}, ${children > 1 ? `${children} enfants` : "1 enfant"}`
    : adults > 1
      ? `${adults} adultes`
      : "1 adulte";
  return { adults, children, people, roomLabel, guestLine };
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex w-full items-center justify-between gap-3">
      <span className="text-sm font-medium text-[var(--admin-navy)]">{label}</span>
      <span className="flex items-center gap-3">
        <button
          type="button"
          aria-label={`Retirer ${label.toLocaleLowerCase("fr")}`}
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
          className="grid h-11 w-11 place-items-center rounded-full text-lg text-[var(--admin-navy)] shadow-[inset_0_0_0_1px_rgba(11,25,44,0.14)] disabled:opacity-30"
        >
          −
        </button>
        <span className="w-4 text-center text-lg font-semibold text-[var(--admin-navy)]">{value}</span>
        <button
          type="button"
          aria-label={`Ajouter ${label.toLocaleLowerCase("fr")}`}
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className="grid h-11 w-11 place-items-center rounded-full text-lg text-[var(--admin-navy)] shadow-[inset_0_0_0_1px_rgba(11,25,44,0.14)] disabled:opacity-30"
        >
          +
        </button>
      </span>
    </div>
  );
}

export function UnifiedHotelPartyPicker({
  open,
  rooms,
  onChange,
  onClose,
}: {
  open: boolean;
  rooms: SearchRoomDraft[];
  onChange: (rooms: SearchRoomDraft[]) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const summary = partySummary(rooms);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  function patchRoom(index: number, next: SearchRoomDraft) {
    onChange(rooms.map((room, at) => (at === index ? next : room)));
  }

  function resizeRooms(count: number) {
    if (count === rooms.length) return;
    if (count < rooms.length) onChange(rooms.slice(0, count));
    else onChange([...rooms, ...Array.from({ length: count - rooms.length }, emptyRoom)]);
  }

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-x-0 top-0 z-[35] flex items-end justify-center bg-[#0B192C]/45 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:inset-0 lg:items-center lg:p-6"
      data-admin-hotel-party-sheet="1"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white px-5 pb-4 pt-4 lg:max-h-[85dvh] lg:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <p id={titleId} className="font-display text-[1.2rem] font-semibold text-[var(--admin-navy)]">
            Voyageurs et chambres
          </p>
          <button type="button" aria-label="Fermer" onClick={onClose} className="grid h-11 w-11 place-items-center text-[var(--admin-navy)]">
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>
        <Field label="Chambres" hint="De 1 à 8. Les adultes et les enfants se règlent pour chaque chambre.">
          <Stepper label="Nombre de chambres" value={rooms.length} min={1} max={8} onChange={resizeRooms} />
        </Field>
        <div className="mt-5 space-y-5">
          {rooms.map((room, index) => (
            <div key={index} className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-base font-semibold text-[var(--admin-navy)]">Chambre {index + 1}</p>
                {rooms.length > 1 ? (
                  <button
                    type="button"
                    className="text-sm font-semibold text-[var(--admin-gold-dark)]"
                    onClick={() => onChange(rooms.filter((_, at) => at !== index))}
                  >
                    Retirer
                  </button>
                ) : null}
              </div>
              <p className="sr-only">Adultes par chambre</p>
              <Stepper
                label="Adultes"
                value={room.adults}
                min={1}
                max={8}
                onChange={(adults) => patchRoom(index, { ...room, adults })}
              />
              <Stepper
                label="Enfants"
                value={room.ages.length}
                min={0}
                max={6}
                onChange={(count) =>
                  patchRoom(index, {
                    ...room,
                    ages: count > room.ages.length ? [...room.ages, ...Array.from({ length: count - room.ages.length }, () => 8)] : room.ages.slice(0, count),
                  })
                }
              />
              {room.ages.map((age, childIndex) => (
                <label key={childIndex} className="flex items-center justify-between gap-3 text-sm text-[var(--admin-navy)]">
                  <span>Âge, enfant {childIndex + 1}</span>
                  <select
                    value={age}
                    aria-label={`Âge, enfant ${childIndex + 1}, chambre ${index + 1}`}
                    onChange={(event) => {
                      const ages = room.ages.slice();
                      ages[childIndex] = Number(event.target.value);
                      patchRoom(index, { ...room, ages });
                    }}
                    className={`${fieldControlClass} w-36`}
                  >
                    {Array.from({ length: 18 }, (_, value) => (
                      <option key={value} value={value}>
                        {value === 0 ? "Moins d’un an" : `${value} ans`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          ))}
        </div>
        {rooms.length < 8 ? (
          <button
            type="button"
            className="mt-5 block w-full text-right text-sm font-semibold underline text-[var(--admin-navy)]"
            onClick={() => resizeRooms(rooms.length + 1)}
          >
            Ajouter une chambre
          </button>
        ) : null}
        <p className="mt-4 text-center text-sm text-muted">
          {summary.roomLabel} | {summary.guestLine}
        </p>
        <button
          type="button"
          className="mt-3 flex h-12 w-[calc(100%-4.25rem)] items-center justify-center rounded-xl bg-[var(--admin-navy)] font-semibold text-white lg:w-full"
          onClick={onClose}
        >
          Confirmer les voyageurs
        </button>
      </div>
    </div>,
    document.body
  );
}
