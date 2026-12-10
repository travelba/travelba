"use client";

import { useState } from "react";
import { StepAddDialog, type StepAddScene } from "@/components/admin/StepAddDialog";
import { manualStep, type ExistingStep, type StepNeighbor, type StepSide } from "@/lib/crm/step-add";
import type { CrmBookingItem } from "@/lib/crm/types";

function neighborOf(item: CrmBookingItem): StepNeighbor {
  const details = item.details || {};
  const text = (key: string) => (typeof details[key] === "string" ? details[key] : "");
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    city: text("city") || text("hotel_name"),
    from: text("city_from"),
    to: text("city_to"),
    start_at: item.start_at,
    end_at: item.end_at,
  };
}

/** Bouton d’ajout, juste avant ou juste après une étape. */
export function ServiceInsert({
  bookingId,
  travelers,
  homeCity = "",
  hotel,
  side,
  preview = false,
  startOpen = false,
  startPicker = false,
  onOpen,
}: {
  bookingId: string;
  travelers: { id: string; name: string }[];
  homeCity?: string;
  hotel: CrmBookingItem;
  side: StepSide;
  preview?: boolean;
  startOpen?: boolean;
  startPicker?: boolean;
  onOpen?: () => void;
}) {
  const anchor = neighborOf(hotel);
  const faces = travelers.map((traveler) => {
    const [first, ...rest] = traveler.name.split(" ");
    return { id: traveler.id, partyKey: "holder", name: traveler.name, first_name: first || traveler.name, last_name: rest.join(" ") };
  });
  const scene: StepAddScene | null = startOpen
    ? { stage: "form", kind: "rail", steps: [manualStep({ kind: "rail", side, anchor, homeCity, partyKeys: ["holder"] })] }
    : startPicker
      ? { stage: "types" }
      : null;
  const [open, setOpen] = useState(Boolean(preview && scene));
  const where = side === "avant" ? "avant cette étape" : "après cette étape";

  return (
    <>
      <button
        type="button"
        aria-label={`Ajouter une étape ${where}`}
        onClick={() => (onOpen ? onOpen() : setOpen(true))}
        className="admin-tap my-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--admin-navy)] bg-[#faf9f6] px-4 py-3 text-sm font-semibold text-[var(--admin-navy)]"
      >
        <span aria-hidden className="text-xl leading-none">+</span>
        Ajouter une étape
      </button>
      {open && !onOpen ? (
        <StepAddDialog
          bookingId={bookingId}
          travelers={faces}
          anchor={anchor}
          side={side}
          homeCity={homeCity}
          existing={[] as ExistingStep[]}
          preview={preview}
          initial={scene}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
