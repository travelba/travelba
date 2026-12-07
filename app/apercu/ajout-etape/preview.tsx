"use client";

import { ServiceInsert } from "@/components/admin/ServiceInsert";
import { HiddenCardBadge } from "@/components/admin/HiddenCards";
import { StepAddDialog } from "@/components/admin/StepAddDialog";
import { Icon } from "@/components/crm/icons";
import { readingDoubts, type StepDraft } from "@/lib/crm/step-add";
import type { CrmBookingItem } from "@/lib/crm/types";

const TRAVELERS = [
  { id: "11111111-1111-4111-8111-111111111111", partyKey: "holder", name: "Camille Martin", first_name: "Camille", last_name: "Martin" },
  { id: "22222222-2222-4222-8222-222222222222", partyKey: "traveler:22222222-2222-4222-8222-222222222222", name: "Hugo Martin", first_name: "Hugo", last_name: "Martin" },
];

const HOTEL = {
  id: "33333333-3333-4333-8333-333333333333",
  booking_id: "apercu",
  kind: "hotel",
  title: "Fairmont Mayakoba",
  supplier: null,
  confirmation_ref: null,
  start_at: "2026-12-15",
  end_at: "2026-12-22",
  amount: 4700,
  include_in_ledger: false,
  sort_order: 1,
  details: { city: "Playa del Carmen", hotel_name: "Fairmont Mayakoba", price_mode: "avec" },
  visible_to_client: true,
  source_document_id: null,
  lifecycle: "active",
  created_at: "",
  updated_at: "",
} as CrmBookingItem;

const ANCHOR = {
  id: HOTEL.id,
  kind: "hotel",
  title: "Fairmont Mayakoba",
  city: "Playa del Carmen",
  start_at: HOTEL.start_at,
  end_at: HOTEL.end_at,
};

function flight(partial: Partial<StepDraft>): StepDraft {
  const draft: StepDraft = {
    key: partial.key || "vol",
    kind: "flight",
    title: partial.title || "Paris → Cancún",
    supplier: "Air France",
    confirmation_ref: "AB12CD",
    start_at: partial.start_at || "2026-12-22T18:40:00",
    end_at: partial.end_at || "2026-12-22T23:10:00",
    amount: null,
    details: {
      city_from: "Paris",
      city_to: "Cancún",
      from: "CDG",
      to: "CUN",
      cabin: "Affaires",
      passengers: [{ first_name: "Inès", last_name: "Bernard" }],
      needs_review: true,
      review_reason: "Le numéro de vol est coupé sur la capture.",
      document_amount: 4700,
      ...(partial.details || {}),
    },
    doubts: {},
    warnings: partial.warnings || ["Inès Bernard n’est pas sur le dossier."],
    duplicate: null,
    duplicateAction: "",
    partyKeys: ["holder", TRAVELERS[1].partyKey],
    sourceName: "capture-billet.png",
    sourcePath: null,
    verified: false,
    documentVisible: false,
  };
  draft.doubts = readingDoubts(draft);
  return draft;
}

const ALLER = flight({
  key: "aller",
  title: "Paris → Cancún",
  start_at: "2026-12-15T09:40:00",
  end_at: "2026-12-15T14:10:00",
  warnings: [],
  details: { flight_number: "AF 1782", needs_review: false, review_reason: "", passengers: [] },
});
const RETOUR = flight({
  key: "retour",
  title: "Cancún → Paris",
  start_at: "2026-12-22T18:40:00",
  details: { city_from: "Cancún", city_to: "Paris", from: "CUN", to: "CDG", flight_number: "" },
});

export function StepAddPreview({ scene }: { scene: string }) {
  return (
    <main className="admin-af min-h-screen bg-[#f4f1ea] px-3 py-4 sm:px-6">
      <div className="mx-auto max-w-xl">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Voyage</p>
        <h1 className="font-display text-2xl font-bold text-[var(--admin-navy)]">Fairmont Mayakoba</h1>
        <p className="mt-1 text-sm text-muted">15–22 déc. 2026 · Playa del Carmen</p>
        <section className="mt-4 rounded-3xl border border-[var(--border)] bg-white p-3 sm:p-4">
          <h2 className="font-display text-lg font-bold text-[var(--admin-navy)]">Étapes du voyage</h2>
          {scene === "boutons" || scene === "creee" ? (
            <>
              <ServiceInsert bookingId="apercu" travelers={TRAVELERS} homeCity="Paris" hotel={HOTEL} side="avant" preview />
              <HotelCard />
              <ServiceInsert bookingId="apercu" travelers={TRAVELERS} homeCity="Paris" hotel={HOTEL} side="apres" preview />
            </>
          ) : (
            <HotelCard />
          )}
          {scene === "creee" ? <CreatedCard /> : null}
        </section>
      </div>
      {scene === "types" ? (
        <StepAddDialog bookingId="apercu" travelers={TRAVELERS} anchor={ANCHOR} side="avant" homeCity="Paris" preview initial={{ stage: "types" }} onClose={() => undefined} />
      ) : null}
      {scene === "depot" ? (
        <StepAddDialog
          bookingId="apercu"
          travelers={TRAVELERS}
          anchor={ANCHOR}
          side="avant"
          homeCity="Paris"
          preview
          initial={{ stage: "types", files: [{ name: "capture-billet.png" }] }}
          onClose={() => undefined}
        />
      ) : null}
      {scene === "doute" ? (
        <StepAddDialog
          bookingId="apercu"
          travelers={TRAVELERS}
          anchor={ANCHOR}
          side="avant"
          homeCity="Paris"
          stayStart="2026-12-15"
          stayEnd="2026-12-22"
          existing={[
            { id: "44444444-4444-4444-8444-444444444444", kind: "flight", title: "Paris → Cancún", start_at: "2026-12-14T08:00:00", sort_order: 0 },
            { id: HOTEL.id, kind: "hotel", title: HOTEL.title, start_at: HOTEL.start_at, end_at: HOTEL.end_at, sort_order: 1 },
          ]}
          preview
          initial={{ stage: "form", kind: "flight", steps: [flight({ key: "doute" })], files: [{ name: "capture-billet.png" }], message: "Lecture incomplète : corrigez le champ surligné." }}
          onClose={() => undefined}
        />
      ) : null}
      {scene === "recap" ? (
        <StepAddDialog
          bookingId="apercu"
          travelers={TRAVELERS}
          anchor={ANCHOR}
          side="avant"
          homeCity="Paris"
          preview
          initial={{ stage: "recap", steps: [ALLER, RETOUR], files: [{ name: "billet-aller-retour.pdf" }] }}
          onClose={() => undefined}
        />
      ) : null}
    </main>
  );
}

function HotelCard() {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-white px-3 py-3">
      <div className="flex items-start gap-2">
        <Icon name="hotel" className="mt-0.5 h-4 w-4 text-[var(--admin-navy)]" />
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className="text-sm font-semibold text-[var(--admin-navy)]">Fairmont Mayakoba</span>
            <span className="text-sm font-semibold tabular-nums text-[var(--admin-navy)]">4 700,00 €</span>
          </span>
          <span className="mt-0.5 block text-xs font-semibold text-muted">15–22 déc.</span>
          <span className="block text-xs text-muted">Playa del Carmen</span>
        </span>
      </div>
    </div>
  );
}

function CreatedCard() {
  return (
    <div className="mt-2 rounded-2xl border border-dashed border-[#0B192C]/45 bg-[#F4F1EA] px-3 py-3">
      <div className="mb-2 flex justify-end">
        <HiddenCardBadge />
      </div>
      <div className="flex items-start gap-2 opacity-60">
        <Icon name="flight" className="mt-0.5 h-4 w-4 text-[var(--admin-navy)]" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[var(--admin-navy)]">Paris → Cancún</span>
          <span className="mt-0.5 block text-xs font-semibold text-muted">22 déc.</span>
          <span className="block text-xs text-muted">CDG → CUN</span>
        </span>
      </div>
      <div className="mt-3 border-t border-[var(--border)] pt-3">
        <p className="text-xs font-semibold text-accent">À vérifier</p>
        <p className="mt-1 text-xs text-muted">1 pièce</p>
        <p className="mt-2 rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-xs font-semibold text-[var(--admin-navy)]">capture-billet.png</p>
      </div>
    </div>
  );
}
