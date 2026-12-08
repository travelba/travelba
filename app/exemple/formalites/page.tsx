import { FormalityCard } from "@/components/crm/FormalityCard";
import type { CrmBookingTraveler, CrmTravelDocument } from "@/lib/crm/types";

export const dynamic = "force-dynamic";

const bookingId = "exemple-formalites";
const travelers = [
  { id: "ada", booking_id: bookingId, companion_id: null, is_account_holder: true, first_name: "Ada", last_name: "Martin", created_at: "2026-12-01" },
  { id: "leo", booking_id: bookingId, companion_id: "c-leo", is_account_holder: false, first_name: "Léo", last_name: "Martin", created_at: "2026-12-01" },
  { id: "noa", booking_id: bookingId, companion_id: "c-noa", is_account_holder: false, first_name: "Noa", last_name: "Martin", created_at: "2026-12-01" },
  { id: "ines", booking_id: bookingId, companion_id: "c-ines", is_account_holder: false, first_name: "Inès", last_name: "Martin", created_at: "2026-12-01" },
] as CrmBookingTraveler[];

function eta(id: string, travelerId: string): CrmTravelDocument {
  return {
    id,
    customer_id: "exemple",
    companion_id: travelers.find((row) => row.id === travelerId)?.companion_id || null,
    booking_id: bookingId,
    traveler_id: travelerId,
    doc_type: "eta",
    number: null,
    issuing_country: "IL",
    issued_on: null,
    expires_on: "2027-06-01",
    first_name: travelers.find((row) => row.id === travelerId)?.first_name || null,
    last_name: "Martin",
    birth_date: null,
    nationality: null,
    sex: null,
    place_of_birth: null,
    authority: null,
    personal_number: null,
    storage_path: `bookings/${bookingId}/${travelerId}.pdf`,
    file_name: "eta.pdf",
    mime_type: "application/pdf",
    created_at: "2026-12-01",
    updated_at: "2026-12-01",
  };
}

function passport(travelerId: string): CrmTravelDocument {
  const traveler = travelers.find((row) => row.id === travelerId);
  return {
    ...eta(`pass-${travelerId}`, travelerId),
    doc_type: "passport",
    issuing_country: "FR",
    number: "ok",
    storage_path: null,
    expires_on: "2030-01-01",
    companion_id: traveler?.companion_id || null,
    first_name: traveler?.first_name || null,
  };
}

const documents = [
  ...travelers.map((row) => passport(row.id)),
  eta("doc-noa", "noa"),
  eta("doc-ines", "ines"),
];

const request = {
  country: "IL",
  step: "preparation" as const,
  status: "en_cours",
  accepted_at: "2026-12-01T10:00:00.000Z",
  traveler_ids: ["noa", "ines"],
};

export default function ExempleFormalitesPage() {
  return (
    <div className="mx-auto grid max-w-lg gap-8 px-1 py-6">
      <section className="space-y-3">
        <h1 className="font-display text-lg font-semibold text-[#0B192C]">Avant — un seul pourcentage</h1>
        <p className="text-sm text-[#0B192C]/70">
          Deux autorisations sur quatre voyageurs affichaient 100 % et deux boutons identiques.
        </p>
        <article className="rounded-2xl bg-[#0B192C] px-4 py-4 text-[#faf9f6]">
          <p className="text-[10px] font-semibold tracking-[0.14em] text-[#C5A880] uppercase">ETA-IL</p>
          <div className="mt-3 flex items-center gap-3">
            <p className="font-display text-2xl font-semibold">
              100<span className="text-sm text-[#C5A880]">%</span>
            </p>
            <p className="text-sm">Votre autorisation est prête.</p>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="inline-flex h-9 items-center rounded-full bg-[#C5A880] px-3 text-xs font-semibold text-[#0B192C]">
              Ouvrir l’autorisation
            </span>
            <span className="inline-flex h-9 items-center rounded-full bg-[#C5A880] px-3 text-xs font-semibold text-[#0B192C]">
              Ouvrir l’autorisation
            </span>
          </div>
        </article>
      </section>
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[#0B192C]">Après — espace client</h2>
        <FormalityCard
          variant="client"
          bookingId={bookingId}
          reference="EXEMPLE"
          country="IL"
          countryName="Israël"
          returnOn="2026-12-20"
          request={request}
          travelers={travelers}
          documents={documents}
          statuses={[
            {
              traveler_id: "noa",
              country: "IL",
              status: "en_cours",
              sent_at: "2026-12-01T10:00:00.000Z",
              relaunch_count: 0,
            },
          ]}
        />
      </section>
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[#0B192C]">Fiche dossier — statut par voyageur</h2>
        <FormalityCard
          variant="admin"
          bookingId={bookingId}
          reference="EXEMPLE"
          country="IL"
          countryName="Israël"
          returnOn="2026-12-20"
          request={request}
          travelers={travelers}
          documents={documents}
          statuses={[
            {
              traveler_id: "noa",
              country: "IL",
              status: "pret",
              sent_at: "2026-12-01T10:00:00.000Z",
              relaunch_count: 1,
              relaunched_by: "client",
              external_ref_last4: "4412",
            },
          ]}
        />
      </section>
    </div>
  );
}
