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
  traveler_ids: ["leo", "noa", "ines"],
};

export default function ExempleFormalitesPage() {
  return (
    <div className="mx-auto max-w-lg px-1 py-8">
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
      />
    </div>
  );
}
