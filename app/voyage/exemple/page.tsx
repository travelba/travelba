import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ClientVoyageLecture } from "@/components/account/ClientVoyageLecture";
import { projectVoyageLecture } from "@/lib/crm/voyage-share";
import { siteConfig } from "@/lib/site";

export const metadata: Metadata = {
  title: `Voyage d’exemple — ${siteConfig.shortName}`,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const TOKEN = "exempleexempleexempleexempleexempleexemplex";
const BOOKING = "exemple-sejour-0000-0000-0000-000000000001";

/** Page d’exemple, hors production. Aucune lecture en base. */
export default function ExempleVoyagePage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  const projected = projectVoyageLecture({
    booking: {
      id: BOOKING,
      reference: "TB-EXEMPLE",
      title: "Marrakech",
      destination: "Marrakech",
      start_date: "2026-12-04",
      end_date: "2026-12-07",
      currency: "EUR",
      status: "confirmed",
      visible_to_client: true,
      prices_visible: true,
      notes_client: "Voyage d’exemple. Camille Morel et ce riad ne sont pas des clients de l’agence.",
      cover_image_path: null,
    },
    items: [
      {
        id: "exemple-vol",
        booking_id: BOOKING,
        kind: "flight",
        title: "Paris → Marrakech",
        confirmation_ref: "EX7PL1",
        start_at: "2026-12-04T10:30:00",
        end_at: "2026-12-04T13:45:00",
        amount: 420,
        visible_to_client: true,
        details: { city_from: "Paris", city_to: "Marrakech", from: "CDG", to: "RAK", flight_number: "AT 760" },
      },
      {
        id: "exemple-hotel",
        booking_id: BOOKING,
        kind: "hotel",
        title: "Riad de l’Exemple",
        start_at: "2026-12-04",
        end_at: "2026-12-07",
        amount: 2400,
        visible_to_client: true,
        details: { hotel_name: "Riad de l’Exemple", city: "Marrakech", guests: "Camille Morel" },
      },
      {
        id: "exemple-cache",
        booking_id: BOOKING,
        kind: "transfer",
        title: "Transfert non montré",
        start_at: "2026-12-04T15:00:00",
        amount: 90,
        visible_to_client: false,
      },
    ],
    docs: [],
    hidePrices: false,
    travelerCount: 1,
    agencyFeeRate: 0,
  });
  if (!projected.open) notFound();
  return <ClientVoyageLecture lecture={projected.lecture} token={TOKEN} />;
}
